/**
 * Persistent resume checkpoint for a desktop-owned data job. The job token and
 * the step-up token are NEVER written here — they live only in main-process
 * memory for the life of the lease. This file holds only the non-secret
 * position needed to resume after a restart: which job, which tables, the last
 * keyset cursor of each, and the client's running attestation counts.
 *
 * Writes are serialized and atomic (temp file + rename), and a corrupt file is
 * refused rather than discarded: silently dropping a checkpoint would make a
 * resumed export re-read everything from the start.
 */
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';

export type JobKind = 'export' | 'import';
export const JOB_STAGES = ['rows', 'media', 'finish', 'upload', 'preview', 'apply', 'revert'] as const;
export type JobStage = (typeof JOB_STAGES)[number];

const JOB_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const DEVICE_LABEL_MAX = 128;
const CURSOR_MAX = 4096; // matches the DB CHECK on tenant_data_jobs.cursor
const TABLE_NAME = /^[A-Za-z0-9_]{1,64}$/;
const TABLES_MAX = 256;

export interface TableProgress {
  /** null once the table is fully read; a non-null cursor means it was interrupted mid-table. */
  readonly cursor: string | null;
  readonly rows: number;
  readonly bytes: number;
  /** Shard paths (relative to the package staging dir) for a COMPLETED table, so a resume can reuse their bytes. */
  readonly shards: readonly string[];
  /** Per-shard row counts, aligned with `shards`, needed to rebuild the manifest on resume. */
  readonly shardRows: readonly number[];
}

/** Engine metadata needed to build a consistent manifest, captured when the job starts and persisted for resume. */
export interface JobMeta {
  readonly schemaFingerprint: string;
  readonly serverVersion: string;
}

export interface JobCheckpoint {
  readonly jobId: string;
  readonly kind: JobKind;
  /** Import only: the package this job was created for, so a later start can
   *  tell resuming the same package from reusing the job for a different one.
   *  Absent on export checkpoints and on import checkpoints written before
   *  this field existed (unknown identity: never resumed). */
  readonly packageId?: string;
  /** Origin of the server the job was created on. A job id only names a job
   *  on that server: resuming it against another origin could mix this
   *  checkpoint's progress into an unrelated job, and a definitive refusal
   *  from the wrong server must not clear it. Absent on checkpoints written
   *  before this field existed (unknown identity: never resumed). */
  readonly serverOrigin?: string;
  readonly deviceLabel: string;
  readonly snapshotAt: number;
  readonly stage: JobStage;
  readonly tables: Record<string, TableProgress>;
  readonly counts: { readonly rows: number; readonly media: number };
  readonly bytes: number;
  readonly meta: JobMeta;
  readonly updatedAt: number;
}

export interface StateFs {
  mkdir(path: string, options?: { recursive?: boolean; mode?: number }): Promise<unknown>;
  lstat(path: string): Promise<{ isSymbolicLink(): boolean }>;
  readFile(path: string): Promise<Buffer>;
  writeFile(path: string, data: Buffer, options?: { mode?: number; flag?: string }): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  unlink(path: string): Promise<void>;
}

export interface DataPackageStateHost {
  load(): Promise<JobCheckpoint | null>;
  save(checkpoint: JobCheckpoint): Promise<void>;
  clear(): Promise<void>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const nonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const timestamp = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

/** A bare http(s) origin exactly as `new URL(...).origin` renders it: no path, query, fragment or credentials. */
function isOrigin(value: unknown): value is string {
  // No length cap: the request path accepts any origin `new URL` parses
  // (a maximal DNS name plus scheme and port already exceeds 256 chars),
  // and a cap here would fail checkpoint persistence after the job was
  // created on that server.
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch { return false; }
}

function keysExactly(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  const set = new Set(allowed);
  return Object.keys(value).every((k) => set.has(k));
}

/** Strict validation of an untrusted on-disk checkpoint; returns a typed value or null. */
function parseCheckpoint(value: unknown): JobCheckpoint | null {
  if (!isObject(value) || !keysExactly(value, ['jobId', 'kind', 'packageId', 'serverOrigin', 'deviceLabel', 'snapshotAt', 'stage', 'tables', 'counts', 'bytes', 'meta', 'updatedAt'])) return null;
  if (typeof value.jobId !== 'string' || !JOB_ID.test(value.jobId)) return null;
  if (value.kind !== 'export' && value.kind !== 'import') return null;
  if (value.packageId !== undefined
      && (typeof value.packageId !== 'string'
        || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.packageId))) return null;
  if (value.serverOrigin !== undefined && !isOrigin(value.serverOrigin)) return null;
  if (typeof value.deviceLabel !== 'string' || value.deviceLabel.length === 0 || value.deviceLabel.length > DEVICE_LABEL_MAX) return null;
  if (!timestamp(value.snapshotAt) || !timestamp(value.updatedAt)) return null;
  if (typeof value.stage !== 'string' || !(JOB_STAGES as readonly string[]).includes(value.stage)) return null;
  if (!nonNegInt(value.bytes) || !isObject(value.counts)) return null;
  if (!keysExactly(value.counts, ['rows', 'media']) || !nonNegInt(value.counts.rows) || !nonNegInt(value.counts.media)) return null;
  // meta is engine-supplied but untrusted on disk: only hex fingerprint / safe version strings.
  if (!isObject(value.meta) || !keysExactly(value.meta, ['schemaFingerprint', 'serverVersion'])) return null;
  const meta = value.meta as Record<string, unknown>;
  if (typeof meta.schemaFingerprint !== 'string' || !/^[0-9a-f]{0,64}$/.test(meta.schemaFingerprint)) return null;
  if (typeof meta.serverVersion !== 'string' || !/^[A-Za-z0-9_.+-]{0,64}$/.test(meta.serverVersion)) return null;
  if (!isObject(value.tables) || Object.keys(value.tables).length > TABLES_MAX) return null;
  const tables: Record<string, TableProgress> = Object.create(null) as Record<string, TableProgress>;
  for (const [name, raw] of Object.entries(value.tables)) {
    if (!TABLE_NAME.test(name) || !isObject(raw) || !keysExactly(raw, ['cursor', 'rows', 'bytes', 'shards', 'shardRows'])) return null;
    if (raw.cursor !== null && (typeof raw.cursor !== 'string' || raw.cursor.length > CURSOR_MAX)) return null;
    if (!nonNegInt(raw.rows) || !nonNegInt(raw.bytes)) return null;
    if (!Array.isArray(raw.shards) || raw.shards.length > 4096 || !raw.shards.every((s) => typeof s === 'string' && /^[A-Za-z0-9_./-]{1,256}$/.test(s) && !s.includes('..'))) return null;
    if (!Array.isArray(raw.shardRows) || raw.shardRows.length !== (raw.shards as unknown[]).length || !raw.shardRows.every(nonNegInt)) return null;
    tables[name] = { cursor: raw.cursor as string | null, rows: raw.rows, bytes: raw.bytes, shards: raw.shards as string[], shardRows: raw.shardRows as number[] };
  }
  return {
    jobId: value.jobId, kind: value.kind,
    ...(value.packageId !== undefined ? { packageId: value.packageId as string } : {}),
    ...(value.serverOrigin !== undefined ? { serverOrigin: value.serverOrigin as string } : {}),
    deviceLabel: value.deviceLabel,
    snapshotAt: value.snapshotAt, stage: value.stage as JobStage,
    tables, counts: { rows: value.counts.rows, media: value.counts.media },
    bytes: value.bytes, meta: { schemaFingerprint: meta.schemaFingerprint, serverVersion: meta.serverVersion },
    updatedAt: value.updatedAt,
  };
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

export function createDataPackageStateHost(deps: { fs: StateFs; file: string; now: () => number }): DataPackageStateHost {
  let pending = Promise.resolve();
  const serialized = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = pending.then(operation);
    pending = result.then(() => undefined, () => undefined);
    return result;
  };

  async function rejectSymlink(): Promise<void> {
    let stats: { isSymbolicLink(): boolean };
    try { stats = await deps.fs.lstat(deps.file); }
    catch (error) { if (isMissing(error)) return; throw error; }
    if (stats.isSymbolicLink()) throw new Error('state-symlink');
  }

  return {
    load: () => serialized(async () => {
      await rejectSymlink();
      let bytes: Buffer;
      try { bytes = await deps.fs.readFile(deps.file); }
      catch (error) { if (isMissing(error)) return null; throw error; }
      let parsed: unknown;
      try { parsed = JSON.parse(bytes.toString('utf8')); } catch { throw new Error('state-unreadable'); }
      const checkpoint = parseCheckpoint(parsed);
      if (checkpoint === null) throw new Error('state-unreadable');
      return checkpoint;
    }),
    save: (checkpoint) => serialized(async () => {
      await rejectSymlink();
      // updatedAt is always stamped by the host, never trusted from the caller.
      const stamped: JobCheckpoint = { ...checkpoint, updatedAt: deps.now() };
      // Parse to a freshly rebuilt object and write THAT. Writing the caller's
      // object directly would let a hidden `toJSON`/getter smuggle a field
      // (potentially a token) into the file even though validation passed.
      const clean = parseCheckpoint(stamped);
      if (clean === null) throw new Error('state-unreadable');
      await deps.fs.mkdir(dirname(deps.file), { recursive: true, mode: 0o700 });
      const temporary = `${deps.file}.${process.pid}.${randomUUID()}.tmp`;
      try {
        await deps.fs.writeFile(temporary, Buffer.from(JSON.stringify(clean), 'utf8'), { mode: 0o600, flag: 'wx' });
        await deps.fs.rename(temporary, deps.file);
      } catch (error) {
        await deps.fs.unlink(temporary).catch(() => {});
        throw error;
      }
    }),
    clear: () => serialized(async () => {
      await rejectSymlink();
      await deps.fs.unlink(deps.file).catch((error) => { if (!isMissing(error)) throw error; });
    }),
  };
}

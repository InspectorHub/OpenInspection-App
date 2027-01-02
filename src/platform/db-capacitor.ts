import { CapacitorSQLite, SQLiteConnection } from '@capacitor-community/sqlite';
import { Capacitor } from '@capacitor/core';
import { createDb, type Db, type DbOptions } from './db';
import { assertSchemaShape, CURRENT_SCHEMA_VERSION, DbKeyLostError, type DbUpgrade, SchemaTooNewError, toUpgradeStatements } from './schema';

/** The platforms the adapter distinguishes; anything that is not Android or iOS is `web`. */
export type DbPlatform = 'android' | 'ios' | 'web';

export interface DbChanges {
  changes?: { changes?: number; lastId?: number };
}

/** The subset of `SQLiteDBConnection` the adapter uses. */
export interface SqliteDbConnectionLike {
  open(): Promise<void>;
  execute(statements: string, transaction?: boolean): Promise<DbChanges>;
  query(statement: string, values?: unknown[]): Promise<{ values?: unknown[] }>;
  run(statement: string, values?: unknown[], transaction?: boolean): Promise<DbChanges>;
  beginTransaction(): Promise<DbChanges>;
  commitTransaction(): Promise<DbChanges>;
  rollbackTransaction(): Promise<DbChanges>;
  isTransactionActive(): Promise<{ result?: boolean }>;
}

/** The subset of `SQLiteConnection` the adapter uses. */
export interface SqliteConnectionLike {
  isSecretStored(): Promise<{ result?: boolean }>;
  isDatabase(database: string): Promise<{ result?: boolean }>;
  setEncryptionSecret(passphrase: string): Promise<void>;
  checkConnectionsConsistency(): Promise<{ result?: boolean }>;
  isConnection(database: string, readonly: boolean): Promise<{ result?: boolean }>;
  retrieveConnection(database: string, readonly: boolean): Promise<SqliteDbConnectionLike>;
  createConnection(
    database: string,
    encrypted: boolean,
    mode: string,
    version: number,
    readonly: boolean,
  ): Promise<SqliteDbConnectionLike>;
  addUpgradeStatement(database: string, upgrade: DbUpgrade[]): Promise<void>;
  closeConnection(database: string, readonly: boolean): Promise<void>;
}

export interface OpenCapacitorDbOptions extends DbOptions {
  name: string;
  /** Latest schema version; must be at least the highest `toVersion` in `upgrades`. */
  version: number;
  /** Versioned migration statements, registered before the connection is created. */
  upgrades: DbUpgrade[];
  /** Decides how BLOB parameters are encoded for the plugin's native side. */
  platform: DbPlatform;
  /** Injectable for tests. Defaults to 32 random bytes as hex. */
  generateSecret?: () => string;
}

export function randomHex32(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Opens (creating on first launch) the encrypted database and returns a `Db`.
 * The plugin manages the encryption key itself; this only provisions it once.
 * Throws `SchemaTooNewError` (after closing the connection) when the stored
 * schema version is higher than `version`, and `SchemaDriftError` (also after
 * closing it) when a version 1 database lacks columns the code reads.
 */
export async function openCapacitorDb(
  sqlite: SqliteConnectionLike,
  options: OpenCapacitorDbOptions,
): Promise<Db> {
  const { name, version, upgrades } = options;
  const highest = Math.max(0, ...upgrades.map((u) => u.toVersion));
  if (version < highest) {
    throw new Error(
      `Schema version ${String(version)} is lower than the highest upgrade version ${String(highest)}`,
    );
  }

  const stored = await sqlite.isSecretStored();
  if (!stored.result) {
    if ((await sqlite.isDatabase(name)).result) throw new DbKeyLostError();
    await sqlite.setEncryptionSecret((options.generateSecret ?? randomHex32)());
  }

  await sqlite.checkConnectionsConsistency();
  if (upgrades.length > 0) {
    await sqlite.addUpgradeStatement(name, upgrades);
  }

  const existing = await sqlite.isConnection(name, false);
  const conn = existing.result
    ? await sqlite.retrieveConnection(name, false)
    : await sqlite.createConnection(name, true, 'secret', version, false);
  await conn.open();
  const storedVersion = await readUserVersion(conn);
  if (storedVersion > version) {
    await sqlite.closeConnection(name, false).catch(() => undefined);
    throw new SchemaTooNewError(storedVersion, version);
  }
  const db = wrapConnection(conn, options.platform, options);
  // Version 1 was edited in place while the app was unreleased: a development database still on the first draft
  // says version 1 but lacks columns. Probe the shape once, for that version only, and stop with a readable error.
  if (storedVersion === 1) {
    try {
      await assertSchemaShape(db);
    } catch (error) {
      await sqlite.closeConnection(name, false).catch(() => undefined);
      throw error;
    }
  }
  return db;
}

async function readUserVersion(conn: SqliteDbConnectionLike): Promise<number> {
  const res = await conn.query('PRAGMA user_version');
  const row = (res.values ?? [])[0] as { user_version?: number } | undefined;
  return row?.user_version ?? 0;
}

/** Closes the named connection through the real plugin; a connection that is not open is not an error. */
export async function closeRealCapacitorDb(name: string): Promise<void> {
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  if (!(await sqlite.isConnection(name, false)).result) return;
  await sqlite.closeConnection(name, false);
}

/** Thin real-plugin wiring; everything above is unit-tested with fakes. */
export function openRealCapacitorDb(
  options: Omit<OpenCapacitorDbOptions, 'platform' | 'version' | 'upgrades'> &
    Partial<Pick<OpenCapacitorDbOptions, 'version' | 'upgrades'>>,
): Promise<Db> {
  return openCapacitorDb(new SQLiteConnection(CapacitorSQLite), {
    version: CURRENT_SCHEMA_VERSION,
    upgrades: toUpgradeStatements(),
    ...options,
    platform: toDbPlatform(Capacitor.getPlatform()),
  });
}

function toDbPlatform(platform: string): DbPlatform {
  return platform === 'android' || platform === 'ios' ? platform : 'web';
}

export function wrapConnection(conn: SqliteDbConnectionLike, platform: DbPlatform, options?: DbOptions): Db {
  const ops = (inTransaction: boolean): Pick<Db, 'execute' | 'query' | 'run'> => ({
    execute: async (sql) => {
      // Never the plugin's implicit transaction: inside a manual transaction
      // it would nest, and outside one it makes maintenance statements
      // (PRAGMA, VACUUM during clear-local-data) fail. Callers that need
      // atomicity use transaction(), whose BEGIN is already active here.
      await conn.execute(sql, false);
    },
    query: async <T>(sql: string, params?: unknown[]) => {
      const res = await conn.query(sql, encodeParams(params, platform));
      return (res.values ?? []).map(decodeRow) as T[];
    },
    run: async (sql, params) => {
      const res = await conn.run(sql, encodeParams(params, platform), inTransaction ? false : undefined);
      const lastId = res.changes?.lastId;
      const changes = res.changes?.changes ?? 0;
      return lastId !== undefined && lastId > 0 ? { changes, lastId } : { changes };
    },
  });

  return createDb({
    statements: ops,
    begin: async () => {
      await conn.beginTransaction();
    },
    commit: async () => {
      await conn.commitTransaction();
    },
    // Plugin issue #700: a failed run() may already have rolled back a
    // transaction it did not start, so a failed rollback only poisons the
    // connection when the plugin still reports a transaction as open.
    rollback: async () => {
      await conn.rollbackTransaction();
    },
    hasOpenTransaction: async () => (await conn.isTransactionActive()).result === true,
  }, options);
}

/**
 * BLOB parameters cross the bridge in a platform-specific shape, taken from the
 * plugin's native sources. Android (UtilsSQLite.java) accepts the JSON of a Node
 * Buffer, `{type: 'Buffer', data: number[]}`. iOS (CapacitorSQLite.swift, `run`)
 * only accepts a dictionary whose every value is an Int, keyed by byte index, and
 * throws "Error in reading buffer" for anything else. On web there is no
 * supported BLOB path in this adapter, so a BLOB parameter throws rather than
 * guessing a shape.
 */
export function encodeParams(params: unknown[] | undefined, platform: DbPlatform): unknown[] | undefined {
  if (!params) return undefined;
  return params.map((p) => {
    if (p instanceof Uint8Array) return encodeBlob(p, platform);
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p;
  });
}

function encodeBlob(bytes: Uint8Array, platform: DbPlatform): unknown {
  if (platform === 'android') return { type: 'Buffer', data: Array.from(bytes) };
  if (platform === 'ios') return Object.fromEntries(Array.from(bytes, (byte, index) => [String(index), byte]));
  throw new Error('BLOB parameters are not supported on platform web');
}

/** The plugin returns BLOB columns as plain number arrays. */
export function decodeRow(row: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row as Record<string, unknown>)) {
    out[key] = isByteArray(value) ? Uint8Array.from(value) : value;
  }
  return out;
}

function isByteArray(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 255)
  );
}

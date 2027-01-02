import { describe, expect, it, vi } from 'vitest';
import { join } from 'node:path';
import { startExportFromRenderer, type ExportHostDeps, type StartExportRequest } from './host';
import type { RawResponse } from './http';
import type { DataPackageStateHost, JobCheckpoint } from './state';
import type { ExportFs } from './types';

const ORIGIN = 'https://engine.test';

function memState(initial: JobCheckpoint | null = null): DataPackageStateHost & { cleared: boolean; clearCalls: number; current: JobCheckpoint | null } {
  return {
    cleared: false, clearCalls: 0, current: initial,
    async load() { return this.current; },
    async save(c) { this.current = c; },
    async clear() { this.clearCalls++; this.cleared = true; this.current = null; },
  };
}
function memFs(): ExportFs & { removed: string[]; files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    removed: [], files,
    async mkdir() {},
    async writeFile(p, d) { files.set(p, Uint8Array.from(d)); },
    async readFile(p) { const v = files.get(p); if (!v) throw new Error('missing'); return v; },
    async rename(o, n) { const v = files.get(o); if (!v) throw new Error('missing'); files.delete(o); files.set(n, v); },
    async rm(p) {
      this.removed.push(p);
      const norm = (s: string) => s.replace(/\\/g, '/');
      for (const key of [...files.keys()]) if (norm(key) === norm(p) || norm(key).startsWith(`${norm(p)}/`)) files.delete(key);
    },
  };
}
const raw = (status: number, json: unknown, url: string): RawResponse => ({
  status, url,
  headers: { get: () => null },
  body: new TextEncoder().encode(JSON.stringify(json)).buffer as ArrayBuffer,
});

function fakeTransport(log: string[] = []): NonNullable<ExportHostDeps['transport']> {
  return async (req) => {
    const u = new URL(req.url);
    log.push(`${req.method} ${u.pathname}`);
    if (u.pathname === '/api/auth/step-up') return raw(200, { success: true, data: { token: 'step-token', action: 'data-export-start', expiresAt: 'x' } }, req.url);
    if (u.pathname.endsWith('/jobs') && req.method === 'POST') return raw(200, { success: true, data: { jobId: 'job-1', jobToken: 'jt', snapshotAt: 1700000000000, schemaFingerprint: 'a'.repeat(64), serverVersion: '2.6.0' } }, req.url);
    if (u.pathname.endsWith('/tables')) return raw(200, { success: true, data: [{ table: 'inspections', columns: ['id'], keyset: ['id'], maxPageRows: 2, maxPageBytes: 4096 }] }, req.url);
    if (u.pathname.endsWith('/rows')) {
      const after = u.searchParams.get('after');
      const rows = after === null ? [{ id: 1 }] : [];
      return raw(200, { success: true, data: { rows, next: null, bytes: 0, rowsScanned: rows.length } }, req.url);
    }
    if (u.pathname.endsWith('/media')) return raw(200, { success: true, data: { objects: [], cursor: null, truncated: false } }, req.url);
    if (u.pathname.endsWith('/heartbeat')) return raw(200, { success: true, data: { jobToken: 'jt-hb', leaseExpiresAt: 'x' } }, req.url);
    if (u.pathname.endsWith('/abort')) return raw(200, { success: true }, req.url);
    if (u.pathname.endsWith('/complete')) return raw(200, { success: true }, req.url);
    throw new Error('unexpected ' + u.pathname);
  };
}

function deps(over: Partial<ExportHostDeps> = {}): ExportHostDeps {
  return {
    state: memState(), files: memFs(), baseDir: '/out', now: () => 1700000000000,
    sleep: async () => {}, log: () => {}, onProgress: async () => {},
    redact: (s) => s, transport: fakeTransport(), ...over,
  };
}

const req: StartExportRequest = {
  serverUrl: ORIGIN, bearer: 'bearer-secret', stepUpPassword: 'pw', deviceLabel: 'D',
  clientKind: 'desktop-windows',
};

describe('startExportFromRenderer', () => {
  it('obtains a step-up token, runs the export and reports progress', async () => {
    const progress: string[] = [];
    const d = deps({ onProgress: async (p) => { progress.push(p.stage); } });
    const result = await startExportFromRenderer(d, req);
    expect(result.selfCheck.ok).toBe(true);
    expect(result.rows).toBe(1);
    expect(progress).toContain('rows');
    expect(progress).toContain('verifying');
  });

  it('refuses a server URL with a path or wrong scheme', async () => {
    await expect(startExportFromRenderer(deps(), { ...req, serverUrl: `${ORIGIN}/evil` })).rejects.toThrow('invalid-server-url');
    await expect(startExportFromRenderer(deps(), { ...req, serverUrl: 'ftp://engine.test' })).rejects.toThrow();
  });

  it('fails closed when step-up does not return a native token', async () => {
    const d = deps({ transport: async (r) => {
      const u = new URL(r.url);
      if (u.pathname === '/api/auth/step-up') return raw(200, { success: true, data: { action: 'data-export-start' } }, r.url); // no token (browser path)
      return fakeTransport()(r);
    } });
    await expect(startExportFromRenderer(d, req)).rejects.toThrow('step-up-token');
  });

  it('cancelling mid-export aborts the job, removes its staging directory and clears the checkpoint', async () => {
    const log: string[] = [];
    const state = memState();
    const files = memFs();
    const controller = new AbortController();
    const d = deps({
      state, files, signal: controller.signal, transport: fakeTransport(log),
      onProgress: async (p) => { if (p.table) controller.abort(); },
    });
    await expect(startExportFromRenderer(d, req)).rejects.toThrow('cancelled');
    expect(log.some((l) => l.endsWith('/abort'))).toBe(true);
    // Plaintext staging does not outlive the cancelled job.
    expect(files.removed).toEqual([join('/out', 'job-1')]);
    expect(state.cleared).toBe(true);
  });

  it('cancelling while resume is in flight preserves the checkpoint instead of stranding the lease', async () => {
    const existing: JobCheckpoint = {
      jobId: 'job-old', kind: 'export', serverOrigin: ORIGIN, deviceLabel: 'D', snapshotAt: 1700000000000,
      stage: 'rows', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
      meta: { schemaFingerprint: 'a'.repeat(64), serverVersion: '2.6.0' }, updatedAt: 1700000000000,
    };
    const log: string[] = [];
    const state = memState(existing);
    const files = memFs();
    const controller = new AbortController();
    const inner = fakeTransport(log);
    const d = deps({
      state, files, signal: controller.signal,
      transport: async (r) => {
        if (new URL(r.url).pathname.endsWith('/resume')) {
          log.push('POST resume-in-flight');
          // Settles only when the job signal aborts the request.
          return new Promise<RawResponse>((_resolve, reject) => {
            r.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          });
        }
        return inner(r);
      },
    });
    const pending = startExportFromRenderer(d, req);
    await vi.waitFor(() => expect(log).toContain('POST resume-in-flight'));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
    // No token was received, so no abort could be sent — and the only
    // record of the possibly-leased job (plus its staging) survives for
    // the next start to resume.
    expect(log.some((l) => l.endsWith('/abort'))).toBe(false);
    expect(state.cleared).toBe(false);
    expect(state.current).toEqual(existing);
    expect(files.removed).toEqual([]);
  });

  it('a checkpoint-clear failure after completion preserves the package and reports success', async () => {
    const log: string[] = [];
    const files = memFs();
    const state = memState();
    const d = deps({
      files, transport: fakeTransport(log),
      state: {
        load: () => state.load(),
        save: (c) => state.save(c),
        clear: async () => { throw new Error('locked'); },
      },
    });
    const result = await startExportFromRenderer(d, req);
    expect(result.selfCheck.ok).toBe(true);
    expect(log.some((l) => l.endsWith('/complete'))).toBe(true);
    // Post-completion cleanup failure is not an export failure: no abort,
    // and the assembled package directory is not removed.
    expect(log.some((l) => l.endsWith('/abort'))).toBe(false);
    expect(files.removed).toEqual([]);
  });

  it('refusing to start over an import checkpoint leaves it and its staging untouched', async () => {
    const existing: JobCheckpoint = {
      jobId: 'job-import', kind: 'import', packageId: '123e4567-e89b-12d3-a456-426614174000',
      deviceLabel: 'D', snapshotAt: 1700000000000,
      stage: 'apply', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
      meta: { schemaFingerprint: '', serverVersion: '' }, updatedAt: 1700000000000,
    };
    const log: string[] = [];
    const state = memState(existing);
    const files = memFs();
    // Seed the import job's staging so preservation is observable in bytes,
    // not only in the absence of an rm call.
    const stagingPath = join('/out', 'job-import', 'data', 'contacts.ndjson');
    const stagingBytes = new TextEncoder().encode('{"id":"c1"}\n');
    files.files.set(stagingPath, stagingBytes);
    const d = deps({ state, files, transport: fakeTransport(log) });
    await expect(startExportFromRenderer(d, req)).rejects.toThrow('checkpoint-kind-mismatch');
    expect(state.current).toEqual(existing);
    expect(state.cleared).toBe(false);
    expect(state.clearCalls).toBe(0);
    expect(files.removed).toEqual([]);
    expect(files.files.get(stagingPath)).toEqual(stagingBytes);
    expect(log.some((l) => l.endsWith('/abort'))).toBe(false);
    expect(log.some((l) => l.endsWith('/jobs'))).toBe(false);
  });

  it('a definitive resume refusal clears the checkpoint and staging so retry can start fresh', async () => {
    const existing: JobCheckpoint = {
      jobId: 'job-old', kind: 'export', serverOrigin: ORIGIN, deviceLabel: 'D', snapshotAt: 1700000000000,
      stage: 'rows', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
      meta: { schemaFingerprint: 'a'.repeat(64), serverVersion: '2.6.0' }, updatedAt: 1700000000000,
    };
    for (const [status, code] of [[404, 'NOT_FOUND'], [409, 'JOB_LEASE_EXPIRED']] as const) {
      const log: string[] = [];
      const state = memState(existing);
      const files = memFs();
      files.files.set(join('/out', 'job-old', 'data', 'inspections.ndjson'), new TextEncoder().encode('{"id":1}\n'));
      const inner = fakeTransport(log);
      const d = deps({
        state, files,
        transport: async (r) => {
          if (new URL(r.url).pathname.endsWith('/resume')) {
            log.push('POST resume');
            return raw(status, { success: false, error: { code, message: 'gone' } }, r.url);
          }
          return inner(r);
        },
      });
      await expect(startExportFromRenderer(d, req)).rejects.toMatchObject({ status, serverCode: code });
      // No token was minted, yet the dead job no longer blocks retries:
      // checkpoint cleared, staging removed, no abort sent to a gone job.
      expect(state.clearCalls).toBe(1);
      expect(state.current).toBeNull();
      expect(files.removed).toEqual([join('/out', 'job-old')]);
      expect(files.files.size).toBe(0);
      expect(log.some((l) => l.endsWith('/abort'))).toBe(false);
    }
  });

  it('a transient resume refusal preserves the checkpoint and staging', async () => {
    const existing: JobCheckpoint = {
      jobId: 'job-old', kind: 'export', serverOrigin: ORIGIN, deviceLabel: 'D', snapshotAt: 1700000000000,
      stage: 'rows', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
      meta: { schemaFingerprint: 'a'.repeat(64), serverVersion: '2.6.0' }, updatedAt: 1700000000000,
    };
    const state = memState(existing);
    const files = memFs();
    const stagingPath = join('/out', 'job-old', 'data', 'inspections.ndjson');
    const stagingBytes = new TextEncoder().encode('{"id":1}\n');
    files.files.set(stagingPath, stagingBytes);
    const inner = fakeTransport();
    const d = deps({
      state, files,
      transport: async (r) => {
        if (new URL(r.url).pathname.endsWith('/resume')) {
          return raw(409, { success: false, error: { code: 'JOB_LEASE_HELD', message: 'held' } }, r.url);
        }
        return inner(r);
      },
    });
    await expect(startExportFromRenderer(d, req)).rejects.toMatchObject({ status: 409, serverCode: 'JOB_LEASE_HELD' });
    // Another device holds the lease until its TTL: recoverable, so the
    // checkpoint and its staging shards survive for the next start.
    expect(state.clearCalls).toBe(0);
    expect(state.current).toEqual(existing);
    expect(files.removed).toEqual([]);
    expect(files.files.get(stagingPath)).toEqual(stagingBytes);
  });

  it('a non-cancellation failure whose lease release fails preserves checkpoint and staging', async () => {
    const log: string[] = [];
    const state = memState();
    const files = memFs();
    const inner = fakeTransport(log);
    const d = deps({
      state, files,
      transport: async (r) => {
        const p = new URL(r.url).pathname;
        if (p.endsWith('/tables')) return raw(400, { success: false, error: { code: 'BAD_REQUEST', message: 'x' } }, r.url);
        if (p.endsWith('/abort')) { log.push('POST abort'); return raw(400, { success: false, error: { code: 'BAD_REQUEST', message: 'x' } }, r.url); }
        return inner(r);
      },
    });
    await expect(startExportFromRenderer(d, req)).rejects.toMatchObject({ status: 400 });
    expect(log).toContain('POST abort'); // release was attempted and failed
    // The job may still be live and resumable: its checkpoint and staging
    // are the only record of that progress, so neither is deleted.
    expect(state.clearCalls).toBe(0);
    expect(state.current).toMatchObject({ jobId: 'job-1', kind: 'export', serverOrigin: ORIGIN });
    expect(files.removed).toEqual([]);
  });

  it('a non-cancellation failure whose lease release succeeds clears checkpoint and staging', async () => {
    const state = memState();
    const files = memFs();
    const inner = fakeTransport();
    const d = deps({
      state, files,
      transport: async (r) => {
        if (new URL(r.url).pathname.endsWith('/tables')) {
          return raw(400, { success: false, error: { code: 'BAD_REQUEST', message: 'x' } }, r.url);
        }
        return inner(r); // abort answers 200
      },
    });
    await expect(startExportFromRenderer(d, req)).rejects.toMatchObject({ status: 400 });
    expect(state.clearCalls).toBe(1);
    expect(state.current).toBeNull();
    expect(files.removed).toEqual([join('/out', 'job-1')]);
  });

  it('cancellation still clears checkpoint and staging when the lease release fails', async () => {
    const state = memState();
    const files = memFs();
    const controller = new AbortController();
    const inner = fakeTransport();
    const d = deps({
      state, files, signal: controller.signal,
      onProgress: async (p) => { if (p.table) controller.abort(); },
      transport: async (r) => {
        if (new URL(r.url).pathname.endsWith('/abort')) {
          return raw(400, { success: false, error: { code: 'BAD_REQUEST', message: 'x' } }, r.url);
        }
        return inner(r);
      },
    });
    await expect(startExportFromRenderer(d, req)).rejects.toThrow('cancelled');
    // The user's cancellation stands even though the abort request failed:
    // plaintext staging does not outlive it and the lease expires on TTL.
    expect(state.clearCalls).toBe(1);
    expect(files.removed).toEqual([join('/out', 'job-1')]);
  });

  it('never writes the password or bearer into log lines', async () => {
    const lines: string[] = [];
    // Identity redactor on purpose: the property under test is that no log
    // line ever CONTAINS a secret, not that a redactor happens to hide it.
    const d = deps({ log: (l) => lines.push(l), redact: (s) => s });
    await startExportFromRenderer(d, req);
    const all = lines.join('\n');
    expect(all).not.toContain('pw');
    expect(all).not.toContain('bearer-secret');
    expect(all).not.toContain('step-token');
  });
});

import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import {
  FORMAT_VERSION, ROOT_VOLUME_NAME, dataFileName, generateChecksums,
  serializeManifest, sha256Hex, type ChecksumEntry, type Manifest,
} from '@inspectorhub/data-package';
import { runImport, runRevert, type ImportRunnerDeps } from './importer';
import { dataPackageEndpoints } from './config';
import type { DataPackageStateHost, JobCheckpoint } from './state';
import { DataPackageHttpError, type DataPackageHttp, type DataPackageResponse } from './http';

const ORIGIN = 'https://engine.test';
const EP = dataPackageEndpoints(ORIGIN);
const ok = (json: unknown): DataPackageResponse => ({ status: 200, text: JSON.stringify(json), json, budget: null, retryAfterMs: null });

async function makePackage(): Promise<Uint8Array> {
    const dataPath = dataFileName('contacts', 1);
    const dataText = '{"id":"c1","tenant_id":"src","name":"A"}\n';
    const dataBytes = strToU8(dataText);
    const mediaText = '';
    const manifest: Manifest = {
        formatVersion: FORMAT_VERSION, schemaVersion: '0013_import_id_map', columnFingerprint: 'a'.repeat(64),
        engineVersion: '2.6.0', packageId: '123e4567-e89b-12d3-a456-426614174000',
        exportedAt: '2026-01-01T00:00:00.000Z', sourceMode: 'standalone', sourceTenantId: 'src',
        sourceHost: null, encryption: null, counts: { contacts: 1 },
        media: { count: 0, index: { path: 'media/index.ndjson', bytes: 0, sha256: await sha256Hex(strToU8(mediaText)) } },
        files: [{ path: dataPath, volume: ROOT_VOLUME_NAME, rows: 1, bytes: dataBytes.length, sha256: await sha256Hex(dataBytes) }],
        volumes: [], excluded: [],
    };
    const checksums: ChecksumEntry[] = [
        { path: 'media/index.ndjson', sha256: manifest.media.index.sha256 },
        ...manifest.files.map((f) => ({ path: f.path, sha256: f.sha256 })),
    ];
    return zipSync({
        'manifest.json': serializeManifest(manifest),
        'checksums.sha256': strToU8(generateChecksums(checksums)),
        'media/index.ndjson': strToU8(mediaText),
        [dataPath]: dataBytes,
    });
}

function memState(initial: JobCheckpoint | null = null): DataPackageStateHost & { saved: JobCheckpoint[]; cleared: boolean; clearCalls: number } {
    // Stateful like the real host: save replaces the checkpoint and clear
    // removes it, so a retry after a clear really starts from no checkpoint.
    let current = initial;
    return {
        saved: [], cleared: false, clearCalls: 0,
        async load() { return current; },
        async save(checkpoint) { this.saved.push(checkpoint); current = checkpoint; },
        async clear() { this.clearCalls++; this.cleared = true; current = null; },
    };
}

function fakeHttp(log: string[]): DataPackageHttp {
    return {
        async request(req) {
            const p = new URL(req.url).pathname;
            log.push(`${req.method} ${p}`);
            if (p === '/api/admin/data-package/jobs' && req.method === 'POST') {
                return ok({ success: true, data: { jobId: 'job-1', jobToken: 'tok-1' } });
            }
            if (p.endsWith('/import/preflight')) return ok({ success: true, data: { ok: true, reasons: [], advisories: [], estimate: {} } });
            if (p.endsWith('/import/plan')) return ok({ success: true, data: { tiers: [['contacts']] } });
            if (p.endsWith('/import/batches')) {
                const body = JSON.parse(String(req.body)) as { table: string; rows: unknown[] };
                return ok({ success: true, data: { created: { [body.table]: body.rows.length }, skipped: {}, rejected: [] } });
            }
            if (p.endsWith('/import/archive')) return ok({ success: true, data: { ok: true, verdict: { problems: [] } } });
            if (p.endsWith('/complete')) return ok({ success: true, data: {} });
            if (p.endsWith('/abort')) return ok({ success: true, data: {} });
            if (p.endsWith('/resume')) return ok({ success: true, data: { jobToken: 'tok-2' } });
            if (p.endsWith('/revert/step')) {
                const n = log.filter((l) => l.includes('/revert/step')).length;
                return ok({ success: true, data: { done: n >= 2, processed: 1, deleted: {}, kept: [], mediaDeleted: 0, errors: [] } });
            }
            throw new Error('unexpected ' + p);
        },
    };
}

async function deps(over: Partial<ImportRunnerDeps> = {}, log: string[] = []): Promise<ImportRunnerDeps> {
    const pkg = await makePackage();
    const http = over.http ?? fakeHttp(log);
    return {
        http,
        // Default cleanup delegates to the job http fake so existing abort
        // assertions observe it; tests for signal independence override it.
        cleanupHttp: () => http,
        endpoints: EP, bearer: 'bearer-secret', state: memState(),
        now: () => 1700000000000, sleep: async () => {}, log: () => {},
        readPackage: async () => pkg, readVolume: async () => undefined,
        stepUp: async (action) => `stepup-${action}`,
        ...over,
    };
}

describe('runImport', () => {
    it('verifies locally then applies the plan tier by tier and completes', async () => {
        const log: string[] = [];
        const result = await runImport(await deps({}, log), {
            deviceLabel: 'desk-1', clientKind: 'windows',
        });
        expect(result.jobId).toBe('job-1');
        expect(result.applied.contacts).toBe(1);
        expect(result.rejected).toEqual([]);
        expect(result.mediaUploaded).toBe(0);
        expect(result.archiveOk).toBe(false); // fixture has no esign files
        expect(result.preview.counts).toEqual({ contacts: 1 });
        expect(log.some((l) => l.includes('/import/preflight'))).toBe(true);
        expect(log.some((l) => l.includes('/import/batches'))).toBe(true);
        expect(log.some((l) => l.includes('/complete'))).toBe(true);
        // preflight and plan come before batches; complete comes last
        expect(log.indexOf(log.find((l) => l.includes('/complete'))!)).toBeGreaterThan(
            log.indexOf(log.find((l) => l.includes('/import/batches'))!),
        );
    });

    it('mints a fresh, action-scoped step-up token for each privileged call', async () => {
        const minted: string[] = [];
        let n = 0;
        const d = await deps({}, []);
        const d2: ImportRunnerDeps = {
            ...d,
            stepUp: async (action) => { const t = `${action}-${++n}`; minted.push(t); return t; },
        };
        await runImport(d2, { deviceLabel: 'desk-1', clientKind: 'windows' });
        // create-job uses data-export-start; batches/media/archive each use a
        // DISTINCT data-import-apply token (engine tokens are single-use).
        expect(minted[0]).toBe('data-export-start-1');
        expect(minted.filter((t) => t.startsWith('data-import-apply-')).length).toBeGreaterThan(0);
        expect(new Set(minted).size).toBe(minted.length); // no token reused
    });

    it('refuses a package that fails local verification before any request', async () => {
        const log: string[] = [];
        await expect(runImport(await deps({ readPackage: async () => strToU8('garbage') }, log), {
            deviceLabel: 'desk-1', clientKind: 'windows',
        })).rejects.toThrow(/package-invalid/);
        expect(log).toHaveLength(0);
    });

    it('resumes an existing import job via the resume endpoint', async () => {
        const existing: JobCheckpoint = {
            jobId: 'job-old', kind: 'import', packageId: '123e4567-e89b-12d3-a456-426614174000',
            serverOrigin: ORIGIN, deviceLabel: 'desk-1', snapshotAt: 0,
            stage: 'apply', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
            meta: { schemaFingerprint: '', serverVersion: '' }, updatedAt: 0,
        };
        const log: string[] = [];
        const d = await deps({ state: memState(existing) }, log);
        const result = await runImport(d, { deviceLabel: 'desk-1', clientKind: 'windows' });
        expect(result.jobId).toBe('job-old');
        expect(log.some((l) => l.includes('/resume'))).toBe(true);
        // No job creation: the only POST to the bare .../jobs path is absent.
        expect(log.some((l) => l === 'POST /api/admin/data-package/jobs')).toBe(false);
    });

    it('creates a fresh job instead of reusing a checkpoint for a different package', async () => {
        const existing: JobCheckpoint = {
            jobId: 'job-old', kind: 'import', packageId: '123e4567-e89b-12d3-a456-426614174999',
            deviceLabel: 'desk-1', snapshotAt: 0,
            stage: 'apply', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
            meta: { schemaFingerprint: '', serverVersion: '' }, updatedAt: 0,
        };
        const log: string[] = [];
        const state = memState(existing);
        const result = await runImport(await deps({ state }, log), { deviceLabel: 'desk-1', clientKind: 'windows' });
        expect(result.jobId).toBe('job-1'); // newly created, not job-old
        expect(log.some((l) => l.includes('/resume'))).toBe(false);
        expect(log.some((l) => l === 'POST /api/admin/data-package/jobs')).toBe(true);
        // The replacement checkpoint records this package's and server's identity.
        expect(state.saved[0]).toMatchObject({
            jobId: 'job-1', packageId: '123e4567-e89b-12d3-a456-426614174000', serverOrigin: ORIGIN,
        });
    });

    it('creates a fresh job for a legacy checkpoint with no package identity', async () => {
        const existing: JobCheckpoint = {
            jobId: 'job-old', kind: 'import', deviceLabel: 'desk-1', snapshotAt: 0,
            stage: 'apply', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
            meta: { schemaFingerprint: '', serverVersion: '' }, updatedAt: 0,
        };
        const log: string[] = [];
        const result = await runImport(await deps({ state: memState(existing) }, log), {
            deviceLabel: 'desk-1', clientKind: 'windows',
        });
        expect(result.jobId).toBe('job-1');
        expect(log.some((l) => l.includes('/resume'))).toBe(false);
    });

    it('refuses to start over a recoverable export checkpoint instead of overwriting it', async () => {
        const existing: JobCheckpoint = {
            jobId: 'job-export', kind: 'export', deviceLabel: 'desk-1', snapshotAt: 0,
            stage: 'rows', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
            meta: { schemaFingerprint: 'a'.repeat(64), serverVersion: '2.6.0' }, updatedAt: 0,
        };
        const log: string[] = [];
        const state = memState(existing);
        await expect(runImport(await deps({ state }, log), {
            deviceLabel: 'desk-1', clientKind: 'windows',
        })).rejects.toThrow('checkpoint-kind-mismatch');
        expect(log).toHaveLength(0); // no job created or resumed
        expect(state.saved).toEqual([]);
        expect(state.cleared).toBe(false);
    });

    it('a checkpoint-clear failure after completion does not fail the import', async () => {
        const state = memState();
        let clearCalled = false;
        const d = await deps({
            state: {
                load: () => state.load(),
                save: (c) => state.save(c),
                clear: async () => { clearCalled = true; throw new Error('locked'); },
            },
        }, []);
        const result = await runImport(d, { deviceLabel: 'desk-1', clientKind: 'windows' });
        expect(result.applied.contacts).toBe(1);
        // The clear really was attempted (and its failure swallowed), not
        // silently skipped on the completion path.
        expect(clearCalled).toBe(true);
    });

    it('aborts a just-created job when its checkpoint cannot be written', async () => {
        const log: string[] = [];
        const state = memState();
        const d = await deps({
            state: {
                load: () => state.load(),
                save: async () => { throw new Error('disk full'); },
                clear: () => state.clear(),
            },
        }, log);
        await expect(runImport(d, { deviceLabel: 'desk-1', clientKind: 'windows' })).rejects.toThrow('disk full');
        // The server job was created but nothing persisted its identity:
        // it is aborted instead of stranding its lease, and no row applied.
        expect(log).toContain('POST /api/admin/data-package/jobs/job-1/abort');
        expect(log.some((l) => l.includes('/import/batches'))).toBe(false);
    });

    it('cancellation during the failed checkpoint save does not skip the cleanup abort', async () => {
        const controller = new AbortController();
        const log: string[] = [];
        const inner = fakeHttp(log);
        const cleanupPaths: string[] = [];
        const cleanupSignals: AbortSignal[] = [];
        const state = memState();
        const d = await deps({
            signal: controller.signal,
            state: {
                load: () => state.load(),
                async save() { controller.abort(); throw new Error('disk full'); },
                clear: () => state.clear(),
            },
            // The job client refuses once the job is cancelled, as the real one does.
            http: {
                async request(req) {
                    if (controller.signal.aborted) throw new Error('cancelled');
                    return inner.request(req);
                },
            },
            cleanupHttp: (signal) => {
                cleanupSignals.push(signal);
                return {
                    async request(req) {
                        cleanupPaths.push(`${req.method} ${new URL(req.url).pathname}`);
                        return inner.request(req);
                    },
                };
            },
        }, log);
        await expect(runImport(d, { deviceLabel: 'desk-1', clientKind: 'windows' })).rejects.toThrow('disk full');
        // The abort still went out, on the cleanup client's own (unaborted)
        // signal, even though the job itself was cancelled.
        expect(cleanupPaths).toEqual(['POST /api/admin/data-package/jobs/job-1/abort']);
        expect(cleanupSignals).toHaveLength(1);
        expect(cleanupSignals[0]).not.toBe(controller.signal);
        expect(cleanupSignals[0]!.aborted).toBe(false);
        expect(log.some((l) => l.includes('/import/batches'))).toBe(false);
    });

    it('does not abort a resumed job when the checkpoint rewrite fails', async () => {
        const existing: JobCheckpoint = {
            jobId: 'job-old', kind: 'import', packageId: '123e4567-e89b-12d3-a456-426614174000',
            serverOrigin: ORIGIN, deviceLabel: 'desk-1', snapshotAt: 0,
            stage: 'apply', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
            meta: { schemaFingerprint: '', serverVersion: '' }, updatedAt: 0,
        };
        const log: string[] = [];
        const state = memState(existing);
        const d = await deps({
            state: {
                load: () => state.load(),
                save: async () => { throw new Error('disk full'); },
                clear: () => state.clear(),
            },
        }, log);
        await expect(runImport(d, { deviceLabel: 'desk-1', clientKind: 'windows' })).rejects.toThrow('disk full');
        // The previous checkpoint still names this job, so it stays
        // resumable/revertible: no abort, no clear.
        expect(log.some((l) => l.includes('/abort'))).toBe(false);
        expect(state.clearCalls).toBe(0);
    });

    it('creates a fresh job instead of resuming a checkpoint bound to another server', async () => {
        const existing: JobCheckpoint = {
            jobId: 'job-old', kind: 'import', packageId: '123e4567-e89b-12d3-a456-426614174000',
            serverOrigin: 'https://other.test', deviceLabel: 'desk-1', snapshotAt: 0,
            stage: 'apply', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
            meta: { schemaFingerprint: '', serverVersion: '' }, updatedAt: 0,
        };
        const log: string[] = [];
        const state = memState(existing);
        const result = await runImport(await deps({ state }, log), { deviceLabel: 'desk-1', clientKind: 'windows' });
        expect(result.jobId).toBe('job-1');
        expect(log.some((l) => l.includes('/resume'))).toBe(false);
        expect(state.saved[0]).toMatchObject({ jobId: 'job-1', serverOrigin: ORIGIN });
    });

    it('clears the checkpoint on a definitive resume refusal so retry creates a fresh job', async () => {
        const existing: JobCheckpoint = {
            jobId: 'job-old', kind: 'import', packageId: '123e4567-e89b-12d3-a456-426614174000',
            serverOrigin: ORIGIN, deviceLabel: 'desk-1', snapshotAt: 0,
            stage: 'apply', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
            meta: { schemaFingerprint: '', serverVersion: '' }, updatedAt: 0,
        };
        for (const refusal of [
            new DataPackageHttpError('server', { status: 404, serverCode: 'NOT_FOUND' }),
            new DataPackageHttpError('server', { status: 409, serverCode: 'JOB_LEASE_EXPIRED' }),
        ]) {
            const state = memState(existing);
            const log: string[] = [];
            const inner = fakeHttp(log);
            const d = await deps({
                state,
                http: {
                    async request(req) {
                        if (new URL(req.url).pathname.endsWith('/resume')) throw refusal;
                        return inner.request(req);
                    },
                },
            }, log);
            await expect(runImport(d, { deviceLabel: 'desk-1', clientKind: 'windows' })).rejects.toBe(refusal);
            expect(state.clearCalls).toBe(1);
            expect(state.cleared).toBe(true);
            // The retry the clear exists for: with the checkpoint actually
            // gone, a second import creates a fresh job instead of
            // resuming (and being refused for) the dead one again.
            log.length = 0;
            const result = await runImport(d, { deviceLabel: 'desk-1', clientKind: 'windows' });
            expect(result.jobId).toBe('job-1'); // newly created, not job-old
            expect(log.some((l) => l.includes('/resume'))).toBe(false);
            expect(log).toContain('POST /api/admin/data-package/jobs');
            expect(state.saved.at(-1)).toMatchObject({ jobId: 'job-1', serverOrigin: ORIGIN });
        }
    });

    it('keeps the checkpoint on a transient resume refusal', async () => {
        const existing: JobCheckpoint = {
            jobId: 'job-old', kind: 'import', packageId: '123e4567-e89b-12d3-a456-426614174000',
            serverOrigin: ORIGIN, deviceLabel: 'desk-1', snapshotAt: 0,
            stage: 'apply', tables: {}, counts: { rows: 0, media: 0 }, bytes: 0,
            meta: { schemaFingerprint: '', serverVersion: '' }, updatedAt: 0,
        };
        for (const refusal of [
            new DataPackageHttpError('server', { status: 409, serverCode: 'JOB_LEASE_HELD' }),
            new DataPackageHttpError('auth', { status: 401 }),
            new DataPackageHttpError('network'),
        ]) {
            const state = memState(existing);
            const inner = fakeHttp([]);
            const d = await deps({
                state,
                http: {
                    async request(req) {
                        if (new URL(req.url).pathname.endsWith('/resume')) throw refusal;
                        return inner.request(req);
                    },
                },
            }, []);
            await expect(runImport(d, { deviceLabel: 'desk-1', clientKind: 'windows' })).rejects.toBe(refusal);
            // Lease held elsewhere / auth / network may succeed later: the
            // partial import stays resumable.
            expect(state.clearCalls).toBe(0);
            expect(state.cleared).toBe(false);
        }
    });
});

describe('runImport cancellation', () => {
    it('a progress callback rejection stops the import instead of being discarded', async () => {
        const log: string[] = [];
        await expect(runImport(await deps({}, log), {
            deviceLabel: 'desk-1', clientKind: 'windows',
            onProgress: async () => { throw new Error('cancelled'); },
        })).rejects.toThrow('cancelled');
        expect(log.some((l) => l.includes('/complete'))).toBe(false);
    });

    it('aborting the job signal during apply stops before completion', async () => {
        const log: string[] = [];
        const controller = new AbortController();
        const d = await deps({ signal: controller.signal }, log);
        await expect(runImport(d, {
            deviceLabel: 'desk-1', clientKind: 'windows',
            onProgress: async () => { controller.abort(); },
        })).rejects.toThrow('cancelled');
        expect(log.some((l) => l.includes('/complete'))).toBe(false);
    });

    it('cancelling after batches applied leaves a checkpoint so the partial import stays recoverable', async () => {
        const log: string[] = [];
        const state = memState();
        const controller = new AbortController();
        const d = await deps({ signal: controller.signal, state }, log);
        await expect(runImport(d, {
            deviceLabel: 'desk-1', clientKind: 'windows',
            // Rows are already applied when this progress event fires.
            onProgress: async () => { controller.abort(); },
        })).rejects.toThrow('cancelled');
        expect(log.some((l) => l.includes('/import/batches'))).toBe(true);
        // The job identity was persisted before the batches and is not
        // cleared on cancellation, so a later run can resume or revert it
        // instead of stranding the applied rows.
        expect(state.saved).toHaveLength(1);
        expect(state.saved[0]).toMatchObject({ jobId: 'job-1', kind: 'import', stage: 'apply' });
        expect(state.cleared).toBe(false);
        // No automatic revert: deleting applied rows stays an explicit,
        // warned owner action.
        expect(log.some((l) => l.includes('/revert/step'))).toBe(false);
    });

    it('an already-aborted signal makes no request', async () => {
        const log: string[] = [];
        const controller = new AbortController();
        controller.abort();
        await expect(runImport(await deps({ signal: controller.signal }, log), {
            deviceLabel: 'desk-1', clientKind: 'windows',
        })).rejects.toThrow('cancelled');
        expect(log).toHaveLength(0);
    });
});

describe('runRevert', () => {
    it('loops until done, minting a fresh step-up token each step', async () => {
        const log: string[] = [];
        const d = await deps({}, log);
        let issued = 0;
        const result = await runRevert(d, 'job-1', 'tok-1', async () => `step-${++issued}`);
        expect(result.done).toBe(true);
        expect(result.step).toBe(2);
        expect(issued).toBe(2);
        expect(log.filter((l) => l.includes('/revert/step'))).toHaveLength(2);
    });

    it('aborting the job signal stops the loop before the next step', async () => {
        const log: string[] = [];
        const controller = new AbortController();
        const d = await deps({ signal: controller.signal }, log);
        const inner = d.http;
        const wrapped: ImportRunnerDeps = {
            ...d,
            http: {
                async request(req) {
                    const res = await inner.request(req);
                    controller.abort(); // cancellation lands after the first step
                    return res;
                },
            },
        };
        let issued = 0;
        await expect(runRevert(wrapped, 'job-1', 'tok-1', async () => `step-${++issued}`))
            .rejects.toThrow('cancelled');
        expect(log.filter((l) => l.includes('/revert/step'))).toHaveLength(1);
        expect(issued).toBe(1); // no token minted for a step that never runs
    });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlockedGuard } from '../offline/blocked';
import { enqueue, listOutbox } from '../offline/outbox';
import { createManualClock } from '../platform/clock';
import type { Db } from '../platform/db';
import { createSqlJsDb } from '../platform/db-sqljs';
import { migrate } from '../platform/schema';
import { createExecutor, type CommandDeps } from './commands';
import { createAfterWrite } from './after-write';
import { createEditorLoader } from './editor-data';
import { hasQueuedWrites } from './queued-writes';
import { MESSAGES, isNeedsConnection } from './messages';
import { ALL_COMMANDS, LOCAL_TYPES } from './test-support/all-commands';
import { reply, scriptedApi, type ScriptedApi } from './test-support/scripted-api';
import { ALICE, envelope, seedPackage } from './test-support/seed-package';

let db: Db;
let api: ScriptedApi;
let online: boolean;
let afterWrite: ReturnType<typeof vi.fn<(id: string) => Promise<boolean>>>;
let stale: string[];
const clock = createManualClock(1000);

function deps(over: Partial<CommandDeps> = {}): CommandDeps {
  const load = createEditorLoader({ db, account: ALICE, isBlocked: createBlockedGuard(db) });
  return {
    isBlocked: createBlockedGuard(db),
    isOnline: () => online,
    enqueue: (op, input) => enqueue({ db, clock }, op, input, { account: ALICE }),
    api,
    signedAtMs: () => 5000,
    hasQueuedWrites: (id) => hasQueuedWrites(db, ALICE, id),
    unsentPhotos: () => Promise.resolve('none'),
    afterWrite,
    onCacheStale: (id) => stale.push(id),
    loadScope: async (id, scope) => (await load(id, scope)).results,
    ...over,
  };
}

const run = (cmd: Parameters<ReturnType<typeof createExecutor>>[1], id = 'i1', opts?: { idempotencyKey?: string }) => createExecutor(deps())(id, cmd, opts);
const queuedRows = () => listOutbox(db, {});

beforeEach(async () => {
  db = await createSqlJsDb();
  await migrate(db, 0);
  await seedPackage(db, 'i1');
  await seedPackage(db, 'i2', { skipGlobals: true });
  api = scriptedApi();
  online = false;
  afterWrite = vi.fn((_id: string) => Promise.resolve(true));
  stale = [];
});

describe('execute: offline', () => {
  const remote = ALL_COMMANDS.filter((cmd) => !LOCAL_TYPES.includes(cmd.type));
  /** The five writes the outbox carries: queued offline instead of refused. */
  const queuedOffline = ['save-pca-narrative', 'save-property-facts', 'sign-inspector', 'save-statutory-details', 'set-cover'] as const;
  const refused = remote.filter((cmd) => !(queuedOffline as readonly string[]).includes(cmd.type));

  it.each(refused.map((cmd) => [cmd.type + ('op' in cmd ? `:${cmd.op}` : ''), cmd] as const))('%s needs a connection, sends nothing and queues nothing', async (_name, cmd) => {
    const result = await run(cmd);
    expect(result.ok).toBe(false);
    expect(result.error).toBe(MESSAGES.needsConnection);
    expect(result.error).not.toBe('needs_connection');
    expect(isNeedsConnection(result)).toBe(true);
    expect(api.calls).toHaveLength(0);
    expect(await queuedRows()).toHaveLength(0);
  });

  it('autofill answers with no facts and the request-failed reason the panel reads', async () => {
    const result = await run({ type: 'autofill-property-facts', addressString: '12 Test Street' });
    expect(result.data).toEqual({ facts: null, reason: 'REQUEST_FAILED' });
  });

  it('control: the same commands are sent once the device is online', async () => {
    online = true;
    for (const cmd of remote) await run(cmd);
    expect(api.calls.length).toBeGreaterThanOrEqual(remote.length);
  });
});

describe('execute: offline queueable writes', () => {
  it.each([
    ['save-pca-narrative', { type: 'save-pca-narrative', key: 'purpose', value: 'New purpose.' } as const, 'inspection.pca-narrative', { inspectionId: 'i1', key: 'purpose', value: 'New purpose.' }],
    ['save-property-facts', { type: 'save-property-facts', payload: { yearBuilt: 1990 } } as const, 'inspection.property-facts', { inspectionId: 'i1', facts: { yearBuilt: 1990 } }],
    ['save-statutory-details', { type: 'save-statutory-details', payload: { ownerName: 'Dana' } } as const, 'inspection.statutory-details', { inspectionId: 'i1', details: { ownerName: 'Dana' } }],
    ['set-cover', { type: 'set-cover', coverPhotoId: 'photo-key' } as const, 'inspection.cover', { inspectionId: 'i1', coverPhotoId: 'photo-key' }],
  ])('%s is queued offline, sends nothing and answers ok', async (_name, cmd, op, payload) => {
    expect((await run(cmd)).ok).toBe(true);
    expect(api.calls).toHaveLength(0);
    const rows = await queuedRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.op).toBe(op);
    expect(JSON.parse(rows[0]?.payload ?? '{}')).toEqual(payload);
  });

  it('sign-inspector is queued with the time it was signed, not the time it replays', async () => {
    expect((await run({ type: 'sign-inspector', signatureBase64: 'x'.repeat(200) })).ok).toBe(true);
    expect(api.calls).toHaveLength(0);
    const rows = await queuedRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.op).toBe('inspection.inspector-signature');
    expect(JSON.parse(rows[0]?.payload ?? '{}')).toEqual({ inspectionId: 'i1', signatureBase64: 'x'.repeat(200), signedAt: 5000 });
  });

  it('an empty signature is a no-op that answers ok and queues nothing', async () => {
    expect(await run({ type: 'sign-inspector', signatureBase64: '' })).toEqual({ ok: true });
    expect(api.calls).toHaveLength(0);
    expect(await queuedRows()).toHaveLength(0);
  });

  it('an empty narrative key is refused, and a key the registry does not know needs a connection', async () => {
    expect(await run({ type: 'save-pca-narrative', key: '', value: 'x' })).toEqual({ ok: false });
    expect(await run({ type: 'save-pca-narrative', key: 'nope', value: 'x' })).toEqual({ ok: false, error: MESSAGES.needsConnection });
    expect(api.calls).toHaveLength(0);
    expect(await queuedRows()).toHaveLength(0);
  });

  it('a change with a key outside the registry still needs a connection, and an empty change is a no-op', async () => {
    expect(await run({ type: 'save-property-facts', payload: { nope: 1 } })).toEqual({ ok: false, error: MESSAGES.needsConnection });
    // An unknown key: the type forbids it, so the cast stands in for a caller that built the payload by hand.
    expect(await run({ type: 'save-statutory-details', payload: { nope: 'x' } as never })).toEqual({ ok: false, error: MESSAGES.needsConnection });
    expect(await run({ type: 'save-property-facts', payload: {} })).toEqual({ ok: true });
    expect(await run({ type: 'save-statutory-details', payload: {} })).toEqual({ ok: true });
    expect(api.calls).toHaveLength(0);
    expect(await queuedRows()).toHaveLength(0);
  });

  it('clearing the cover queues a null, not an empty string', async () => {
    expect((await run({ type: 'set-cover', coverPhotoId: '' })).ok).toBe(true);
    const rows = await queuedRows();
    expect(rows).toHaveLength(1);
    expect(JSON.parse(rows[0]?.payload ?? '{}')).toEqual({ inspectionId: 'i1', coverPhotoId: null });
  });

  it('online behind a write that is still queued, the write queues instead of jumping it', async () => {
    await run({ type: 'complete' });
    online = true;
    expect((await run({ type: 'save-property-facts', payload: { yearBuilt: 1990 } })).ok).toBe(true);
    expect(api.calls).toHaveLength(0);
    const rows = await queuedRows();
    expect(rows.map((row) => row.op)).toEqual(['inspection.complete', 'inspection.property-facts']);
  });

  it('control: online with nothing queued, the write is sent', async () => {
    online = true;
    expect((await run({ type: 'save-property-facts', payload: { yearBuilt: 1990 } })).ok).toBe(true);
    expect(api.calls).toHaveLength(1);
    expect(await queuedRows()).toHaveLength(0);
  });
});

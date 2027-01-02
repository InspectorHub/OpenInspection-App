import { describe, expect, it } from 'vitest';
import { accountKey } from '../offline/outbox';
import type { Db } from '../platform/db';
import { clearLocalData } from '../offline/clear-local-data';
import { createMemoryFiles } from '../app/test-support/memory-files';
import { MESSAGES } from './messages';
import { createPrefs, DEFAULT_INSPECTION_PREFS } from './resources-library';
import { resourceWorld, type ResourceWorld } from './test-support/resource-world';
import { reply } from './test-support/scripted-api';
import { ALICE, BOB } from './test-support/seed-package';

const ROUTE = '/api/tenant/inspection-prefs';
const keyOf = (account: typeof ALICE): string => `inspection_prefs:${accountKey(account)}`;

interface Stored {
  prefs: Record<string, unknown> | null;
  pending: Record<string, unknown>;
}

async function stored(db: Db, account: typeof ALICE = ALICE): Promise<Stored | null> {
  const rows = await db.query<{ value: string }>('SELECT value FROM device_state WHERE key = ?', [keyOf(account)]);
  const row = rows[0];
  return row === undefined ? null : (JSON.parse(row.value) as Stored);
}

/** A restart: the same database, a new prefs object with no memory of its own. */
const restart = (w: ResourceWorld) => createPrefs(w.deps);

describe('prefs persistence: the last value read survives', () => {
  it('the built-in default is keyboard, the same as the web editor and the server (a company that never changed it)', () => {
    expect(DEFAULT_INSPECTION_PREFS.autoAdvance).toBe('keyboard');
  });

  it('after a failed load the persisted company value is used, not the built-in default', async () => {
    const w = await resourceWorld({ answers: [reply(200, { autoAdvance: 'off' }), reply(500)] });
    expect((await createPrefs(w.deps).load()).autoAdvance).toBe('off');
    // control: the default is something else, so "off" can only have come from the stored copy
    expect(DEFAULT_INSPECTION_PREFS.autoAdvance).not.toBe('off');
    expect((await restart(w).load()).autoAdvance).toBe('off');
    expect(w.api.calls).toHaveLength(2);
  });

  it('offline after a cold start the persisted value is used and nothing is requested', async () => {
    const w = await resourceWorld({ answers: [reply(200, { autoAdvance: 'always', pinnedTagIds: ['t1'] })] });
    await createPrefs(w.deps).load();
    w.state.online = false;
    expect(await restart(w).load()).toEqual({ ...DEFAULT_INSPECTION_PREFS, autoAdvance: 'always', pinnedTagIds: ['t1'] });
    expect(w.api.calls).toHaveLength(1);
  });

  it('first ever load: offline and failed both answer the default (control: a stored value would win)', async () => {
    const off = await resourceWorld({ online: false });
    expect(await restart(off).load()).toEqual(DEFAULT_INSPECTION_PREFS);
    const failed = await resourceWorld({ answers: [reply(500)] });
    expect(await restart(failed).load()).toEqual(DEFAULT_INSPECTION_PREFS);
    expect(await stored(failed.db)).toBeNull();
  });

  it('an online load overwrites the stored copy', async () => {
    const w = await resourceWorld({ answers: [reply(200, { autoAdvance: 'off' }), reply(200, { autoAdvance: 'keyboard' })] });
    await createPrefs(w.deps).load();
    expect((await stored(w.db))?.prefs?.autoAdvance).toBe('off');
    expect((await restart(w).load()).autoAdvance).toBe('keyboard');
    w.state.online = false;
    expect((await restart(w).load()).autoAdvance).toBe('keyboard');
  });

  it('one account never reads another account\'s copy', async () => {
    const w = await resourceWorld({ answers: [reply(200, { autoAdvance: 'off' })] });
    await createPrefs(w.deps).load();
    w.state.online = false;
    const bob = createPrefs({ ...w.deps, account: BOB });
    expect(await bob.load()).toEqual(DEFAULT_INSPECTION_PREFS);
    // control: alice still has hers
    expect((await createPrefs(w.deps).load()).autoAdvance).toBe('off');
    await bob.patch({ autoAdvance: 'keyboard' });
    expect((await createPrefs(w.deps).load()).autoAdvance).toBe('off');
    expect((await stored(w.db, BOB))?.pending).toEqual({ autoAdvance: 'keyboard' });
    expect((await stored(w.db, ALICE))?.pending).toEqual({});
  });

  it('an unreadable stored value counts as nothing stored', async () => {
    const w = await resourceWorld({ online: false });
    await w.db.run('INSERT INTO device_state (key, value) VALUES (?, ?)', [keyOf(ALICE), '{not json']);
    expect(await restart(w).load()).toEqual(DEFAULT_INSPECTION_PREFS);
    await w.db.run('UPDATE device_state SET value = ? WHERE key = ?', [JSON.stringify({ prefs: { autoAdvance: 'off' }, pending: {} }), keyOf(ALICE)]);
    expect((await restart(w).load()).autoAdvance).toBe('off');
  });
});

describe('prefs persistence: a change made offline', () => {
  it('returns ok with the merged preferences at once, sends nothing, and records only the changed field as pending', async () => {
    const w = await resourceWorld({ online: false });
    const prefs = createPrefs(w.deps);
    expect(await prefs.patch({ autoAdvance: 'keyboard' })).toEqual({ ok: true, data: { ...DEFAULT_INSPECTION_PREFS, autoAdvance: 'keyboard' } });
    expect(w.api.calls).toHaveLength(0);
    expect((await stored(w.db))?.pending).toEqual({ autoAdvance: 'keyboard' });
    // survives a restart
    expect((await restart(w).load()).autoAdvance).toBe('keyboard');
    // a second field joins the pending set; the first stays
    await prefs.patch({ cloneDefault: 'rating' });
    expect((await stored(w.db))?.pending).toEqual({ autoAdvance: 'keyboard', cloneDefault: 'rating' });
    // the last write to one field wins
    await prefs.patch({ autoAdvance: 'off' });
    expect((await stored(w.db))?.pending).toEqual({ autoAdvance: 'off', cloneDefault: 'rating' });
  });

  it('sits on top of the persisted company value, not the default', async () => {
    const w = await resourceWorld({ answers: [reply(200, { autoAdvance: 'off', pinnedTagIds: ['t1'] })] });
    await createPrefs(w.deps).load();
    w.state.online = false;
    const result = await restart(w).patch({ cloneDefault: 'rating' });
    expect(result).toEqual({ ok: true, data: { ...DEFAULT_INSPECTION_PREFS, autoAdvance: 'off', pinnedTagIds: ['t1'], cloneDefault: 'rating' } });
  });

  it('a request that cannot be answered (no connection, a lost answer, a server error) is also kept as pending', async () => {
    for (const answer of [{ kind: 'problem', problem: 'offline' } as const, { kind: 'problem', problem: 'unknown' } as const, reply(503)]) {
      const w = await resourceWorld({ answers: [answer] });
      expect(await createPrefs(w.deps).patch({ autoAdvance: 'off' })).toEqual({ ok: true, data: { ...DEFAULT_INSPECTION_PREFS, autoAdvance: 'off' } });
      expect((await stored(w.db))?.pending).toEqual({ autoAdvance: 'off' });
    }
  });

  it('a refusal online is still a refusal and keeps nothing (control: the unreachable cases above keep it)', async () => {
    const w = await resourceWorld({ answers: [reply(403), reply(422)] });
    const prefs = createPrefs(w.deps);
    expect(await prefs.patch({ agentRepairAccess: 'off' })).toEqual({ ok: false, error: MESSAGES.forbidden });
    expect(await prefs.patch({ autoAdvance: 'off' })).toEqual({ ok: false, error: MESSAGES.prefsNotSaved });
    expect((await stored(w.db))?.pending ?? {}).toEqual({});
  });

  it('a value that is not a valid preference is refused, not kept and not reported as saved', async () => {
    const w = await resourceWorld({ online: false });
    const result = await createPrefs(w.deps).patch({ autoAdvance: 'sideways' } as never);
    expect(result.ok).toBe(false);
    expect((await stored(w.db))?.pending ?? {}).toEqual({});
    expect(w.api.calls).toHaveLength(0);
  });

  it('a change answered 204 with no recognisable preferences is not counted as sent, and replaces the older waiting value', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(503), reply(204), reply(200, { autoAdvance: 'always' })] });
    const prefs = createPrefs(w.deps);
    await prefs.patch({ autoAdvance: 'off' });
    expect((await stored(w.db))?.pending).toEqual({ autoAdvance: 'off' });
    w.state.online = true;
    const result = await prefs.patch({ autoAdvance: 'always' }); // the older send fails with 503; the newer gets a bodyless 204
    expect(result.ok).toBe(true);
    // Not proven sent, so the newer value stays pending — and the stale 'off' is gone, never sent over it.
    expect((await stored(w.db))?.pending).toEqual({ autoAdvance: 'always' });
    await prefs.flush();
    expect(w.api.calls.filter((c) => c.method === 'PATCH').map((c) => c.json)).toEqual([{ autoAdvance: 'off' }, { autoAdvance: 'always' }, { autoAdvance: 'always' }]);
    expect((await stored(w.db))?.pending).toEqual({});
  });

  it('a captive-portal 200 with no preference fields keeps the pending change on flush and on patch', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(200, {}), reply(200, { login: 'sign in' }), reply(200, { autoAdvance: 'off' })] });
    const prefs = createPrefs(w.deps);
    await prefs.patch({ autoAdvance: 'off' });
    w.state.online = true;
    await prefs.flush(); // 200 {}: not the server accepting the change
    expect((await stored(w.db))?.pending).toEqual({ autoAdvance: 'off' });
    const result = await prefs.patch({ autoAdvance: 'off' }); // flush inside patch gets the login page, the patch itself a real answer
    expect(result.ok).toBe(true);
    expect((await stored(w.db))?.pending).toEqual({});
    expect((await stored(w.db))?.prefs?.autoAdvance).toBe('off');
    // And a direct patch answered by the portal alone is kept pending, not reported sent.
    const portal = await resourceWorld({ answers: [reply(200, {})] });
    expect((await createPrefs(portal.deps).patch({ autoAdvance: 'off' })).ok).toBe(true);
    expect((await stored(portal.db))?.pending).toEqual({ autoAdvance: 'off' });
  });

  it('a 200 that carries some other preference, an invalid value, or the old value does not clear the pending change', async () => {
    // Each answer is recognisable preferences, so the old one-field check counted it as sent; none of them proves
    // the patched field landed.
    for (const answer of [{ cloneDefault: 'rating' }, { autoAdvance: 'sideways' }, { autoAdvance: 'keyboard' }]) {
      const w = await resourceWorld({ online: false, answers: [reply(200, answer)] });
      const prefs = createPrefs(w.deps);
      await prefs.patch({ autoAdvance: 'off' });
      w.state.online = true;
      await prefs.flush();
      expect((await stored(w.db))?.pending, JSON.stringify(answer)).toEqual({ autoAdvance: 'off' });
      expect((await prefs.peek()).prefs.autoAdvance).toBe('off');
    }
    // A direct patch answered the same way is kept pending too, not reported sent.
    const direct = await resourceWorld({ answers: [reply(200, { cloneDefault: 'rating' })] });
    expect((await createPrefs(direct.deps).patch({ autoAdvance: 'off' })).ok).toBe(true);
    expect((await stored(direct.db))?.pending).toEqual({ autoAdvance: 'off' });
  });

  it('every sent field must come back: a two-field change answered with one field stays pending whole', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(200, { autoAdvance: 'off' }), reply(200, { autoAdvance: 'off', cloneDefault: 'rating' })] });
    const prefs = createPrefs(w.deps);
    await prefs.patch({ autoAdvance: 'off', cloneDefault: 'rating' });
    w.state.online = true;
    await prefs.flush();
    expect((await stored(w.db))?.pending).toEqual({ autoAdvance: 'off', cloneDefault: 'rating' });
    await prefs.flush();
    expect((await stored(w.db))?.pending).toEqual({});
  });

  it('a partial answer that proves the change does not reset the stored fields it omits', async () => {
    const w = await resourceWorld({ answers: [reply(200, { autoAdvance: 'always', pinnedTagIds: ['t1'] }), reply(200, { cloneDefault: 'rating' })] });
    const prefs = createPrefs(w.deps);
    await prefs.load();
    expect((await prefs.patch({ cloneDefault: 'rating' })).ok).toBe(true);
    expect((await stored(w.db))?.pending).toEqual({});
    w.state.online = false;
    expect(await restart(w).load()).toEqual({ ...DEFAULT_INSPECTION_PREFS, autoAdvance: 'always', pinnedTagIds: ['t1'], cloneDefault: 'rating' });
  });

  it('a read answered 200 with an object that carries no preference does not replace the stored copy with the defaults', async () => {
    const w = await resourceWorld({ answers: [reply(200, { autoAdvance: 'off' }), reply(200, {})] });
    expect((await createPrefs(w.deps).load()).autoAdvance).toBe('off');
    expect((await restart(w).load()).autoAdvance).toBe('off');
    expect((await stored(w.db))?.prefs?.autoAdvance).toBe('off');
  });
});

describe('prefs persistence: sending the pending change', () => {
  it('flush sends only the changed fields once the connection is back, then clears the pending change', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(200, { autoAdvance: 'keyboard' })] });
    const prefs = createPrefs(w.deps);
    await prefs.patch({ autoAdvance: 'keyboard' });
    await prefs.flush();
    expect(w.api.calls).toHaveLength(0); // control: still offline, nothing went out
    w.state.online = true;
    await prefs.flush();
    expect(w.api.calls).toHaveLength(1);
    expect(w.api.calls[0]).toMatchObject({ method: 'PATCH', path: ROUTE, json: { autoAdvance: 'keyboard' } });
    expect((await stored(w.db))?.pending).toEqual({});
    expect((await stored(w.db))?.prefs?.autoAdvance).toBe('keyboard');
    await prefs.flush();
    expect(w.api.calls).toHaveLength(1); // nothing left to send
  });

  it('load sends the pending change before it reads, and adopts what the server then says', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(200, { autoAdvance: 'off' }), reply(200, { autoAdvance: 'off', pinnedTagIds: ['x'] })] });
    await createPrefs(w.deps).patch({ autoAdvance: 'off' });
    w.state.online = true;
    const loaded = await restart(w).load();
    expect(w.api.calls.map((c) => c.method)).toEqual(['PATCH', 'GET']);
    expect(loaded).toEqual({ ...DEFAULT_INSPECTION_PREFS, autoAdvance: 'off', pinnedTagIds: ['x'] });
    expect((await stored(w.db))?.pending).toEqual({});
  });

  it('a transient failure keeps the pending change and the device keeps showing it', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(503), { kind: 'problem', problem: 'offline' }] });
    const prefs = createPrefs(w.deps);
    await prefs.patch({ autoAdvance: 'off' });
    w.state.online = true;
    await prefs.flush();
    expect((await stored(w.db))?.pending).toEqual({ autoAdvance: 'off' });
    expect((await prefs.load()).autoAdvance).toBe('off');
  });

  it('a permanent refusal drops the pending change, and the next load adopts the server value', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(403), reply(200, { autoAdvance: 'always' })] });
    const prefs = createPrefs(w.deps);
    await prefs.patch({ autoAdvance: 'off' });
    expect((await prefs.load()).autoAdvance).toBe('off'); // control: while pending the device shows its own value
    w.state.online = true;
    const loaded = await prefs.load();
    expect(w.api.calls.map((c) => c.method)).toEqual(['PATCH', 'GET']);
    expect(loaded.autoAdvance).toBe('always');
    expect((await stored(w.db))?.pending).toEqual({});
    w.state.online = false;
    expect((await restart(w).load()).autoAdvance).toBe('always');
    expect(w.api.calls).toHaveLength(2); // the refused change was not sent again
  });

  it('an unauthorised answer (401) is not a verdict on the change: it stays pending', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(401)] });
    const prefs = createPrefs(w.deps);
    await prefs.patch({ autoAdvance: 'off' });
    w.state.online = true;
    await prefs.flush();
    expect((await stored(w.db))?.pending).toEqual({ autoAdvance: 'off' });
  });

  it('an online change first sends an older pending one; the newer value for the same field wins', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(200, { autoAdvance: 'off' }), reply(200, { autoAdvance: 'keyboard' })] });
    const prefs = createPrefs(w.deps);
    await prefs.patch({ autoAdvance: 'off' });
    w.state.online = true;
    const result = await prefs.patch({ autoAdvance: 'keyboard' });
    expect(w.api.calls.map((c) => c.json)).toEqual([{ autoAdvance: 'off' }, { autoAdvance: 'keyboard' }]);
    expect(result).toEqual({ ok: true, data: { ...DEFAULT_INSPECTION_PREFS, autoAdvance: 'keyboard' } });
    expect((await stored(w.db))?.pending).toEqual({});
  });

  it('an online change is cached from the answer the server gave', async () => {
    const w = await resourceWorld({ answers: [reply(200, { autoAdvance: 'keyboard' })] });
    await createPrefs(w.deps).patch({ autoAdvance: 'keyboard' });
    w.state.online = false;
    expect((await restart(w).load()).autoAdvance).toBe('keyboard');
  });

  it('read reports whether a change is waiting', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(200, { autoAdvance: 'off' })] });
    const prefs = createPrefs(w.deps);
    expect((await prefs.read()).pending).toBe(false);
    await prefs.patch({ autoAdvance: 'off' });
    expect(await prefs.read()).toEqual({ prefs: { ...DEFAULT_INSPECTION_PREFS, autoAdvance: 'off' }, pending: true });
    w.state.online = true;
    await prefs.flush();
    expect((await prefs.read()).pending).toBe(false);
  });
});

describe('prefs persistence: structured values compare by content, not key order', () => {
  it('a GET answering reportLinkTtl with reversed keys is adopted and stored', async () => {
    const w = await resourceWorld({ answers: [reply(200, { reportLinkTtl: { unit: 'months', count: 3 } })] });
    expect((await createPrefs(w.deps).load()).reportLinkTtl).toEqual({ count: 3, unit: 'months' });
    expect((await stored(w.db))?.prefs?.reportLinkTtl).toEqual({ count: 3, unit: 'months' });
    w.state.online = false;
    expect((await restart(w).load()).reportLinkTtl).toEqual({ count: 3, unit: 'months' });
  });

  it('a PATCH answered with reversed keys proves the change landed and clears pending', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(200, { reportLinkTtl: { unit: 'months', count: 3 } })] });
    const prefs = createPrefs(w.deps);
    await prefs.patch({ reportLinkTtl: { count: 3, unit: 'months' } });
    expect((await stored(w.db))?.pending).toEqual({ reportLinkTtl: { count: 3, unit: 'months' } });
    w.state.online = true;
    await prefs.flush();
    expect((await stored(w.db))?.pending).toEqual({});
    expect((await stored(w.db))?.prefs?.reportLinkTtl).toEqual({ count: 3, unit: 'months' });
  });

  it('a direct online PATCH answered with reversed keys is sent, not kept pending', async () => {
    const w = await resourceWorld({ answers: [reply(200, { reportLinkTtl: { unit: 'years', count: 2 } })] });
    const result = await createPrefs(w.deps).patch({ reportLinkTtl: { count: 2, unit: 'years' } });
    expect(result).toEqual({ ok: true, data: { ...DEFAULT_INSPECTION_PREFS, reportLinkTtl: { count: 2, unit: 'years' } } });
    expect((await stored(w.db))?.pending).toEqual({});
  });

  it('a sent -0 is proven by the server answering 0, as JSON normalises it', async () => {
    const w = await resourceWorld({ answers: [reply(200, { autoAdvanceDelayMs: 0 })] });
    const result = await createPrefs(w.deps).patch({ autoAdvanceDelayMs: -0 });
    expect(result.ok).toBe(true);
    // The answer's 0 is the same value as the sent -0, so the change counts
    // as sent instead of staying pending and resending forever.
    expect((await stored(w.db))?.pending).toEqual({});
    expect((await stored(w.db))?.prefs?.autoAdvanceDelayMs).toBe(0);
  });

  it('a different structured value still does not prove the change landed (control)', async () => {
    const w = await resourceWorld({ online: false, answers: [reply(200, { reportLinkTtl: { unit: 'months', count: 4 } })] });
    const prefs = createPrefs(w.deps);
    await prefs.patch({ reportLinkTtl: { count: 3, unit: 'months' } });
    w.state.online = true;
    await prefs.flush();
    expect((await stored(w.db))?.pending).toEqual({ reportLinkTtl: { count: 3, unit: 'months' } });
  });
});

describe('prefs persistence: clear local data', () => {
  it('removes the stored copy and the pending change (control: they were there)', async () => {
    const w = await resourceWorld({ online: false });
    await createPrefs(w.deps).patch({ autoAdvance: 'off' });
    expect(await stored(w.db)).not.toBeNull();
    await clearLocalData(w.db, createMemoryFiles(), 1);
    expect(await stored(w.db)).toBeNull();
    expect(await restart(w).load()).toEqual(DEFAULT_INSPECTION_PREFS);
  });
});

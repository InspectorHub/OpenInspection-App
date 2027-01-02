import { describe, expect, it } from 'vitest';
import { MESSAGES } from './messages';
import { createAiAssist, createEquipmentCheck, createPublishReadiness, createVersionHistory } from './resources-misc';
import { resourceWorld } from './test-support/resource-world';
import { reply } from './test-support/scripted-api';

describe('publish readiness', () => {
  const verdict = { ready: false, blockingDefects: [{ sectionId: 's', itemId: 'i', itemLabel: 'Roof' }], warningDefects: [] };

  it('answers the engine verdict as it is', async () => {
    const w = await resourceWorld({ answers: [reply(200, verdict)] });
    expect(await createPublishReadiness(w.deps).check('i1')).toEqual(verdict);
    expect(w.api.calls[0]).toMatchObject({ method: 'GET', path: '/api/inspections/i1/publish-readiness' });
  });

  it('carries the summary check through, and drops a malformed one instead of answering it as clean', async () => {
    const summaryCheck = {
      pending: [{ itemId: 'roof', sectionId: 's_general', label: 'Roof', kind: 'missing', categoryName: '', excluded: false }],
      ignored: [],
      pendingCount: 1,
      ignoredCount: 0,
    };
    const withCheck = await resourceWorld({ answers: [reply(200, { ...verdict, summaryCheck })] });
    expect(await createPublishReadiness(withCheck.deps).check('i1')).toEqual({ ...verdict, summaryCheck });
    const broken = await resourceWorld({ answers: [reply(200, { ...verdict, summaryCheck: { pending: 'x' } })] });
    expect(await createPublishReadiness(broken.deps).check('i1')).toEqual(verdict);
    const empty = await resourceWorld({ answers: [reply(200, { ...verdict, summaryCheck: {} })] });
    expect(await createPublishReadiness(empty.deps).check('i1')).toEqual(verdict);
  });

  it('cannot be made: null, so the editor goes on to the publish dialog (offline, blocked, refused, unreadable)', async () => {
    const off = await resourceWorld({ online: false });
    expect(await createPublishReadiness(off.deps).check('i1')).toBeNull();
    expect(off.api.calls).toHaveLength(0);
    const blocked = await resourceWorld({ answers: [reply(200, verdict)] });
    blocked.state.blocked.add('i1');
    expect(await createPublishReadiness(blocked.deps).check('i1')).toBeNull();
    expect(blocked.api.calls).toHaveLength(0);
    const refused = await resourceWorld({ answers: [reply(500)] });
    expect(await createPublishReadiness(refused.deps).check('i1')).toBeNull();
    const odd = await resourceWorld({ answers: [reply(200, { ready: 'yes' })] });
    expect(await createPublishReadiness(odd.deps).check('i1')).toBeNull();
  });
});

describe('version history', () => {
  it('list reads the snapshot entries and drops what is not one', async () => {
    const w = await resourceWorld({ answers: [reply(200, [{ seq: 3, atMs: 10, byUserId: 'u1', reason: 'manual' }, { seq: 2, atMs: 9, byUserId: null, reason: 'weird' }, { nope: 1 }])] });
    expect(await createVersionHistory(w.deps).list('i1')).toEqual({ ok: true, data: [{ seq: 3, atMs: 10, byUserId: 'u1', reason: 'manual' }, { seq: 2, atMs: 9, byUserId: null }] });
    expect(w.api.calls[0]).toMatchObject({ method: 'GET', path: '/api/inspections/i1/collab/snapshots' });
  });

  it('get reads one version projection; a missing projection is not ok', async () => {
    const w = await resourceWorld({ answers: [reply(200, { projection: { 'k:s:i': { rating: 'good' } } }), reply(200, {})] });
    const history = createVersionHistory(w.deps);
    expect(await history.get('i1', 3)).toEqual({ ok: true, data: { projection: { 'k:s:i': { rating: 'good' } } } });
    expect(w.api.calls[0]?.path).toBe('/api/inspections/i1/collab/snapshots/3');
    expect((await history.get('i1', 4)).ok).toBe(false);
    expect((await history.get('i1', -1)).error).toBe(MESSAGES.invalidValue);
    expect((await history.get('i1', 1.5)).error).toBe(MESSAGES.invalidValue);
  });

  it('restore and capture post to the collab routes; a refusal carries the fixed sentence', async () => {
    const w = await resourceWorld({ answers: [reply(200), reply(409, { error: 'That version is gone.' }), reply(500), reply(200)] });
    const history = createVersionHistory(w.deps);
    expect(await history.restore('i1', 2)).toEqual({ ok: true });
    expect(w.api.calls[0]).toMatchObject({ method: 'POST', path: '/api/inspections/i1/collab/restore', json: { seq: 2 } });
    expect(await history.restore('i1', 2)).toEqual({ ok: false, error: MESSAGES.requestFailed });
    expect(await history.capture('i1')).toEqual({ ok: false, error: MESSAGES.requestFailed });
    expect(await history.capture('i1')).toEqual({ ok: true });
    expect(w.api.calls[3]).toMatchObject({ method: 'POST', path: '/api/inspections/i1/collab/snapshots' });
  });

  it('restore and capture check what they are given before any request', async () => {
    const w = await resourceWorld();
    const history = createVersionHistory(w.deps);
    for (const seq of [-1, 1.5, Number.NaN]) expect(await history.restore('i1', seq), String(seq)).toEqual({ ok: false, error: MESSAGES.invalidValue });
    expect(await history.restore('../x', 1)).toEqual({ ok: false, error: MESSAGES.invalidValue });
    expect(await history.capture('..')).toEqual({ ok: false, error: MESSAGES.invalidValue });
    expect(w.api.calls).toHaveLength(0);
  });

  it('offline and blocked: every member answers a sentence and sends nothing', async () => {
    const w = await resourceWorld({ online: false });
    const history = createVersionHistory(w.deps);
    for (const result of [await history.list('i1'), await history.get('i1', 1), await history.restore('i1', 1), await history.capture('i1')]) {
      expect(result).toEqual({ ok: false, error: MESSAGES.needsConnection });
    }
    w.state.online = true;
    w.state.blocked.add('i1');
    expect(await history.capture('i1')).toEqual({ ok: false, error: MESSAGES.blocked });
    expect(w.api.calls).toHaveLength(0);
  });
});

describe('AI assist', () => {
  it('assist sends the trimmed text and context and needs both the text and the call id back', async () => {
    const w = await resourceWorld({ answers: [reply(200, { data: { text: 'Better words', aiCallId: 'call-1' } }), reply(200, { data: { text: 'No id' } })] });
    const ai = createAiAssist(w.deps);
    expect(await ai.run({ intent: 'assist', payload: { text: '  rough note ', context: ' Roof ' } })).toEqual({ ok: true, intent: 'assist', text: 'Better words', aiCallId: 'call-1' });
    expect(w.api.calls[0]).toMatchObject({ method: 'POST', path: '/api/ai/comment-assist', json: { text: 'rough note', context: 'Roof' } });
    expect(await ai.run({ intent: 'assist', payload: { text: 'again' } })).toEqual({ ok: false, error: MESSAGES.aiUnavailable });
    expect(w.api.calls[1]?.json).toEqual({ text: 'again' });
  });

  it('review records the person who read the output, and only a success answer counts', async () => {
    const w = await resourceWorld({ answers: [reply(200), reply(500, { error: { message: 'Review refused.' } })] });
    const ai = createAiAssist(w.deps);
    expect(await ai.run({ intent: 'review', payload: { artifactId: 'a1', aiCallId: 'call-1' } })).toEqual({ ok: true, intent: 'review' });
    expect(w.api.calls[0]).toMatchObject({ method: 'POST', path: '/api/ai/reviews', json: { artifactType: 'inspection_result', artifactId: 'a1', aiCallId: 'call-1' } });
    expect(await ai.run({ intent: 'review', payload: { artifactId: 'a1', aiCallId: 'call-1' } })).toEqual({ ok: false, error: MESSAGES.aiUnavailable });
  });

  it('a NOT_FOUND from either AI endpoint reads as AI unavailable, never as a missing inspection; a 403 still reads as forbidden', async () => {
    const gone = reply(404, { error: { code: 'NOT_FOUND', message: 'no such call' } });
    const w = await resourceWorld({ answers: [gone, gone, reply(403, { error: { code: 'NOT_FOUND' } })] });
    const ai = createAiAssist(w.deps);
    expect(await ai.run({ intent: 'assist', payload: { text: 'x' } })).toEqual({ ok: false, error: MESSAGES.aiUnavailable });
    expect(await ai.run({ intent: 'review', payload: { artifactId: 'a1', aiCallId: 'call-1' } })).toEqual({ ok: false, error: MESSAGES.aiUnavailable });
    expect(await ai.run({ intent: 'assist', payload: { text: 'x' } })).toEqual({ ok: false, error: MESSAGES.forbidden });
  });

  it('an empty text or ids send nothing; offline says it needs a connection; an unreachable server is a sentence', async () => {
    const w = await resourceWorld({ answers: [{ kind: 'problem', problem: 'unknown' }] });
    const ai = createAiAssist(w.deps);
    expect(await ai.run({ intent: 'assist', payload: { text: '   ' } })).toEqual({ ok: false, error: MESSAGES.aiUnavailable });
    expect(await ai.run({ intent: 'review', payload: { artifactId: '', aiCallId: 'c' } })).toEqual({ ok: false, error: MESSAGES.aiUnavailable });
    expect(w.api.calls).toHaveLength(0);
    expect(await ai.run({ intent: 'assist', payload: { text: 'x' } })).toEqual({ ok: false, error: MESSAGES.outcomeUnknown });
    w.state.online = false;
    expect(await ai.run({ intent: 'assist', payload: { text: 'x' } })).toEqual({ ok: false, error: MESSAGES.needsConnection });
    expect(w.api.calls).toHaveLength(1);
  });
});

describe('equipment recall check', () => {
  const input = { brand: 'Acme', model: 'WH-50', serial: 'S123', equipmentType: 'water_heater', manufactureYear: 2020 };
  const notice = {
    id: 'cpsc:1',
    number: '26-101',
    title: 'Acme Water Heaters Recalled',
    date: '2026-01-15',
    hazard: 'Fire hazard',
    remedy: 'Stop using it',
    url: 'https://www.cpsc.gov/Recalls/2026/acme',
    match: 'model',
  };

  it('posts the nameplate to the recall-check route and answers the house envelope verdict', async () => {
    const w = await resourceWorld({ answers: [reply(200, { success: true, data: { tier: 'recall', dataAsOf: '2026-12-29', stale: false, notices: [notice] } })] });
    expect(await createEquipmentCheck(w.deps).run(input)).toEqual({ ok: true, tier: 'recall', dataAsOf: '2026-12-29', stale: false, notices: [notice] });
    expect(w.api.calls[0]).toMatchObject({ method: 'POST', path: '/api/equipment/recall-check', json: input, timeoutMs: 10_000 });
  });

  it('accepts a notice whose number, date and url are null, as the API schema allows', async () => {
    const bare = { ...notice, number: null, date: null, url: null, hazard: null, remedy: null };
    const w = await resourceWorld({ answers: [reply(200, { success: true, data: { tier: 'possible', dataAsOf: null, stale: true, notices: [bare] } })] });
    expect(await createEquipmentCheck(w.deps).run(input)).toEqual({
      ok: true,
      tier: 'possible',
      dataAsOf: null,
      stale: true,
      notices: [{ id: 'cpsc:1', number: null, title: notice.title, date: null, url: null, match: 'model' }],
    });
  });

  it('reads an absent or empty nullable notice field as null, and accepts a bare result envelope', async () => {
    const rest = { id: notice.id, title: notice.title, hazard: notice.hazard, remedy: notice.remedy, match: notice.match };
    const w = await resourceWorld({
      answers: [
        reply(200, { ok: true, tier: 'recall', dataAsOf: '2026-12-29', stale: false, notices: [{ ...rest, number: '', date: '' }] }),
      ],
    });
    expect(await createEquipmentCheck(w.deps).run(input)).toEqual({
      ok: true,
      tier: 'recall',
      dataAsOf: '2026-12-29',
      stale: false,
      notices: [{ id: 'cpsc:1', number: null, title: notice.title, date: null, hazard: notice.hazard, remedy: notice.remedy, url: null, match: 'model' }],
    });
  });

  it('fails closed on a malformed conclusion instead of quoting half of it', async () => {
    const bodies: unknown[] = [
      { success: true, data: { tier: 'safe', dataAsOf: '2026-12-29', stale: false, notices: [] } },
      { success: true, data: { tier: 'recall', dataAsOf: '2026-12-29', stale: false, notices: [{ id: 'cpsc:1' }] } },
      { success: true, data: { tier: 'none', dataAsOf: 42, stale: false, notices: [] } },
      { success: true, data: { tier: 'none', stale: false, notices: [] } },
      // A match tier carries its supporting notices; without one it is not a quotable conclusion.
      { success: true, data: { tier: 'recall', dataAsOf: null, stale: false, notices: [] } },
      { success: true, data: { tier: 'possible', dataAsOf: '2026-12-29', stale: false, notices: [] } },
      // Contradictory envelopes: an explicit failure marker rejects the reply.
      { success: true, data: { ok: false, tier: 'none', dataAsOf: '2026-12-29', stale: false, notices: [] } },
      { success: false, data: { ok: true, tier: 'none', dataAsOf: '2026-12-29', stale: false, notices: [] } },
      // `none` with a matching notice, or without a data date, contradicts itself.
      { success: true, data: { tier: 'none', dataAsOf: '2026-12-29', stale: false, notices: [notice] } },
      { success: true, data: { tier: 'none', dataAsOf: null, stale: false, notices: [] } },
      // A nullable notice field carrying the wrong type is not a complete answer either.
      { success: true, data: { tier: 'recall', dataAsOf: '2026-12-29', stale: false, notices: [{ ...notice, number: 26101 }] } },
      { success: true, data: { tier: 'recall', dataAsOf: '2026-12-29', stale: false, notices: [{ ...notice, url: ['https://example.invalid'] }] } },
      // A data date the panel would print must be a real ISO date or datetime, not any string: the server
      // sends the last-sync timestamp, and a garbage or impossible date is not a quotable conclusion.
      { success: true, data: { tier: 'none', dataAsOf: 'not-a-date', stale: false, notices: [] } },
      { success: true, data: { tier: 'none', dataAsOf: '2026-02-30', stale: false, notices: [] } },
      { success: true, data: { tier: 'none', dataAsOf: '2026-13-01', stale: false, notices: [] } },
      { success: true, data: { tier: 'none', dataAsOf: '', stale: false, notices: [] } },
      { success: true, data: { tier: 'none', dataAsOf: '2026-12-29T25:00:00Z', stale: false, notices: [] } },
      // The same for a notice date, which the panel prints beside the recall number.
      { success: true, data: { tier: 'recall', dataAsOf: '2026-12-29', stale: false, notices: [{ ...notice, date: '15/01/2026' }] } },
      { success: true, data: { tier: 'recall', dataAsOf: '2026-12-29', stale: false, notices: [{ ...notice, date: '2026-02-30' }] } },
      // And for a notice url, which the panel offers as a link: only an http(s) address is quotable.
      { success: true, data: { tier: 'recall', dataAsOf: '2026-12-29', stale: false, notices: [{ ...notice, url: 'javascript:alert(1)' }] } },
      { success: true, data: { tier: 'recall', dataAsOf: '2026-12-29', stale: false, notices: [{ ...notice, url: 'not a url' }] } },
      'not json at all',
    ];
    const w = await resourceWorld({ answers: bodies.map((body) => reply(200, body)) });
    const check = createEquipmentCheck(w.deps);
    for (const body of bodies) expect(await check.run(input), JSON.stringify(body)).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
  });

  it('accepts the ISO timestamp the server sends as the data date, with a zone or a date alone', async () => {
    const w = await resourceWorld({
      answers: [
        reply(200, { success: true, data: { tier: 'none', dataAsOf: '2026-12-29T04:05:06.789Z', stale: false, notices: [] } }),
        reply(200, { success: true, data: { tier: 'none', dataAsOf: '2026-12-29T04:05:06+02:00', stale: false, notices: [] } }),
        reply(200, { success: true, data: { tier: 'none', dataAsOf: '2026-02-28', stale: false, notices: [] } }),
      ],
    });
    const check = createEquipmentCheck(w.deps);
    expect(await check.run(input)).toEqual({ ok: true, tier: 'none', dataAsOf: '2026-12-29T04:05:06.789Z', stale: false, notices: [] });
    expect(await check.run(input)).toEqual({ ok: true, tier: 'none', dataAsOf: '2026-12-29T04:05:06+02:00', stale: false, notices: [] });
    expect(await check.run(input)).toEqual({ ok: true, tier: 'none', dataAsOf: '2026-02-28', stale: false, notices: [] });
  });

  it('answers the fixed recall sentence for a refusal envelope, never the server-written text', async () => {
    const w = await resourceWorld({
      answers: [
        // The house failure envelope: the error sits beside `success`, not inside `data`.
        reply(200, { success: false, error: { code: 'RECALL_UNAVAILABLE', message: 'The recall library is warming up.' } }),
        reply(200, { success: false, error: 'The recall library is warming up.', data: { ok: true, tier: 'none', dataAsOf: '2026-12-29', stale: false, notices: [] } }),
        reply(200, { success: false, error: { code: 'RECALL_UNAVAILABLE', message: 'Outer sentence.' }, data: { ok: false, error: 'Inner sentence.' } }),
      ],
    });
    const check = createEquipmentCheck(w.deps);
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
  });

  it('answers the fixed recall sentence for an inner refusal too', async () => {
    const w = await resourceWorld({
      answers: [
        reply(200, { success: true, data: { ok: false, error: 'Inner refusal.' } }),
        reply(200, { ok: false, error: 'Bare refusal.' }),
        reply(200, { ok: false, error: { code: 'RECALL_UNAVAILABLE', message: 'Bare object refusal.' } }),
      ],
    });
    const check = createEquipmentCheck(w.deps);
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
  });

  it('offline sends and queues nothing and says it needs a connection; an empty brand or model sends nothing', async () => {
    const w = await resourceWorld({ online: false });
    const check = createEquipmentCheck(w.deps);
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.needsConnection });
    w.state.online = true;
    expect(await check.run({ brand: ' ', model: 'WH-50' })).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
    expect(await check.run({ brand: 'Acme', model: '' })).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
    expect(w.api.calls).toHaveLength(0);
  });

  it('a lost answer, a refusal and a server without the route each read as a sentence, never a throw', async () => {
    const w = await resourceWorld({
      answers: [
        { kind: 'problem', problem: 'unknown' },
        { kind: 'problem', problem: 'auth' },
        reply(403, {}),
        reply(500, { error: 'Recall data is not ready.' }),
        // An older engine has no recall-check route: unavailable, not its not-found sentence.
        reply(404, { error: 'Not found' }),
      ],
    });
    const check = createEquipmentCheck(w.deps);
    // Read-only despite the POST: a timeout is unavailable, never "may or may not have been saved".
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.sessionExpired });
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.forbidden });
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
    // Even the API layer throwing is a sentence, never a rejection.
    w.api.send = () => Promise.reject(new Error('boom'));
    expect(await check.run(input)).toEqual({ ok: false, error: MESSAGES.recallUnavailable });
  });
});

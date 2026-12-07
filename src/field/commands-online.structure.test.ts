import { describe, expect, it } from 'vitest';
import type { FieldCommand } from '@inspectorhub/field-ui';
import type { ApiOutcome, ApiProblem } from './api-client';
import { executeOnline, type OnlineCommand } from './commands-online';
import { MESSAGES } from './messages';
import { COMMANDS_BY_TYPE } from './test-support/all-commands';
import { formFields, reply, scriptedApi } from './test-support/scripted-api';

const problem = (p: ApiProblem): ApiOutcome => ({ kind: 'problem', problem: p });

async function send(cmd: FieldCommand, answers: ApiOutcome[] = [], key?: string) {
  const api = scriptedApi(...answers);
  const sleeps: number[] = [];
  const result = await executeOnline({ api, signedAtMs: () => 777, sleep: (ms) => (sleeps.push(ms), Promise.resolve()) }, 'i1', cmd as OnlineCommand, key);
  return { api, result, sleeps };
}

const only = (type: FieldCommand['type'], index = 0): FieldCommand => {
  const cmd = COMMANDS_BY_TYPE[type][index];
  if (cmd === undefined) throw new Error(`no fixture for ${type}`);
  return cmd;
};


describe('online: structure', () => {
  it('restructure saves the snapshot, then asks live sessions to converge', async () => {
    const { api, result } = await send(only('restructure'));
    expect(result).toEqual({ ok: true });
    expect(api.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['PATCH /api/inspections/i1/template-snapshot', 'POST /api/inspections/i1/collab/restructure']);
  });

  it('control: without collab there is no convergence request', async () => {
    const { api } = await send({ type: 'restructure', snapshot: { schemaVersion: 2, sections: [] }, collab: false });
    expect(api.calls).toHaveLength(1);
  });

  it('a refused convergence is told, without a retry; collab switched off (501) is tolerated', async () => {
    const refused = await send(only('restructure'), [reply(200), reply(403)]);
    expect(refused.result).toEqual({ ok: false, error: MESSAGES.syncNotConverged });
    expect(refused.api.calls).toHaveLength(2);
    expect(refused.sleeps).toEqual([]);
    expect((await send(only('restructure'), [reply(200), reply(501)])).result).toEqual({ ok: true });
  });

  it('a convergence step that could not be completed at all says so, whatever stopped it — unless it was transient', async () => {
    // A sign-in, a lock or an old app cannot be retried into working.
    for (const kind of ['auth', 'upgrade', 'locked'] as const) {
      const failed = await send(only('restructure'), [reply(200), problem(kind)]);
      expect(failed.result, kind).toEqual({ ok: false, error: MESSAGES.syncNotConverged });
      expect(failed.api.calls).toHaveLength(2);
      expect(failed.sleeps).toEqual([]);
    }
    // No answer at all is tried again in place, with a wait, and a later answer converges.
    for (const kind of ['offline', 'unknown'] as const) {
      const retried = await send(only('restructure'), [reply(200), problem(kind)]);
      expect(retried.result, kind).toEqual({ ok: true });
      expect(retried.api.calls).toHaveLength(3);
      expect(retried.sleeps).toEqual([2000]);
    }
    expect((await send(only('restructure'), [reply(200), reply(200)])).result).toEqual({ ok: true });
  });

  it('a transient server error is tried again, and one that survives the retries is told', async () => {
    const retried = await send(only('restructure'), [reply(200), reply(503)]);
    expect(retried.result).toEqual({ ok: true });
    expect(retried.api.calls).toHaveLength(3);
    expect(retried.sleeps).toEqual([2000]);
    const failed = await send(only('restructure'), [reply(200), problem('unknown'), reply(500), problem('offline')]);
    expect(failed.result).toEqual({ ok: false, error: MESSAGES.syncNotConverged });
    expect(failed.api.calls).toHaveLength(4);
    expect(failed.sleeps).toEqual([2000, 5000]);
  });

  it('a snapshot the server refused is a failure, not a silent success', async () => {
    const { api, result } = await send(only('restructure'), [reply(422)]);
    expect(result).toEqual({ ok: false, error: MESSAGES.structureNotSaved });
    expect(api.calls).toHaveLength(1);
  });

  it('save-structure-template new forks a template, with the default name when blank', async () => {
    const named = await send(only('save-structure-template', 0));
    expect(named.api.calls[0]).toMatchObject({ method: 'POST', path: '/api/inspections/templates', json: { name: 'Mine' } });
    const blank = await send({ type: 'save-structure-template', mode: 'new', snapshot: { schemaVersion: 2, sections: [] }, name: '  ' });
    expect(blank.api.calls[0]?.json).toMatchObject({ name: 'Custom Template' });
  });

  it('save-structure-template back reads the source name, then updates the source in place', async () => {
    const { api, result } = await send(only('save-structure-template', 1), [reply(200, { data: { template: { id: 'tpl-1', name: ' Source ' } } })]);
    expect(result.ok).toBe(true);
    expect(api.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['GET /api/inspections/templates/tpl-1', 'PUT /api/inspections/templates/tpl-1']);
    expect(api.calls[1]?.json).toMatchObject({ name: 'Source' });
  });

  it('save-structure-template back refuses a template id the URL parser would resolve away, without a request', async () => {
    const snapshot = { schemaVersion: 2 as const, sections: [] };
    for (const templateId of ['..', '%2e%2e', 'a/b']) {
      const { api, result } = await send({ type: 'save-structure-template', mode: 'back', snapshot, templateId });
      expect(result, templateId).toEqual({ ok: false, error: MESSAGES.invalidValue });
      expect(api.calls).toHaveLength(0);
    }
  });

  it('save-structure-template back never renames the source: no id, unreadable source and a nameless one all fail before the PUT', async () => {
    const snapshot = { schemaVersion: 2 as const, sections: [] };
    const noId = await send({ type: 'save-structure-template', mode: 'back', snapshot, templateId: '' });
    expect(noId.result).toEqual({ ok: false, error: MESSAGES.noSourceTemplate });
    expect(noId.api.calls).toHaveLength(0);
    const unreadable = await send(only('save-structure-template', 1), [reply(404)]);
    expect(unreadable.result).toEqual({ ok: false, error: MESSAGES.sourceTemplateUnreadable });
    const nameless = await send(only('save-structure-template', 1), [reply(200, { data: { template: { id: 'tpl-1', name: ' ' } } })]);
    expect(nameless.result).toEqual({ ok: false, error: MESSAGES.sourceTemplateUnnamed });
    for (const r of [unreadable, nameless]) expect(r.api.calls.map((c) => c.method)).toEqual(['GET']);
  });
});
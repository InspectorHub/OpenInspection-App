import { describe, expect, it } from 'vitest';
import { plain, refusalSentence } from './commands-shared';
import { MESSAGES } from './messages';

describe('refusalSentence', () => {
  it('never carries server-written text, however long or hostile', () => {
    const hostile = `secret ${'x'.repeat(5000)} \u202Eevil\u0007`;
    for (const json of [
      { error: hostile },
      { error: { code: 'SOME_CODE', message: hostile } },
      { message: hostile },
      { error: { code: hostile } },
    ]) {
      const sentence = refusalSentence(json, 500, MESSAGES.requestFailed);
      expect(sentence).toBe(MESSAGES.requestFailed);
      expect(sentence).not.toContain('secret');
    }
  });

  it('maps known codes and a forbidden status to their fixed sentences', () => {
    expect(refusalSentence({ error: { code: 'REPORT_PUBLISHED', message: 'x' } }, 409, MESSAGES.publishFailed)).toBe(
      MESSAGES.reportPublished,
    );
    expect(refusalSentence({ error: { code: 'RECALL_UNAVAILABLE' } }, 500, MESSAGES.requestFailed)).toBe(
      MESSAGES.recallUnavailable,
    );
    expect(refusalSentence({ error: { message: 'no' } }, 403, MESSAGES.requestFailed)).toBe(MESSAGES.forbidden);
  });

  it('a generic NOT_FOUND keeps the caller fallback: what was missing is the caller knowledge, not the code', () => {
    const notFound = { error: { code: 'NOT_FOUND', message: 'gone' } };
    expect(refusalSentence(notFound, 404, MESSAGES.aiUnavailable)).toBe(MESSAGES.aiUnavailable);
    expect(refusalSentence(notFound, 404, MESSAGES.instanceNotRecorded)).toBe(MESSAGES.instanceNotRecorded);
    expect(refusalSentence(notFound, 404, MESSAGES.requestFailed)).toBe(MESSAGES.requestFailed);
    // A forbidden answer still wins over the fallback, whatever code rides with it.
    expect(refusalSentence(notFound, 403, MESSAGES.aiUnavailable)).toBe(MESSAGES.forbidden);
  });

  it('plain carries the fixed fallback sentence, or a bare refusal without one', () => {
    const outcome = { kind: 'response', status: 422, json: { error: { message: 'No slot named g1.' } } } as const;
    expect(plain(outcome, MESSAGES.instanceNotRecorded)).toEqual({ ok: false, error: MESSAGES.instanceNotRecorded });
    // The statutory-form 404 (no form on the inspection) reads as the instance sentence, not as a missing inspection.
    const noForm = { kind: 'response', status: 404, json: { error: { code: 'NOT_FOUND', message: 'no form' } } } as const;
    expect(plain(noForm, MESSAGES.instanceNotRecorded)).toEqual({ ok: false, error: MESSAGES.instanceNotRecorded });
    expect(plain(outcome)).toEqual({ ok: false });
    expect(plain({ kind: 'response', status: 403, json: {} })).toEqual({ ok: false, error: MESSAGES.forbidden });
  });
});

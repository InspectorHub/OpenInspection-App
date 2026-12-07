import { describe, expect, it } from 'vitest';
import { answerText, PROGRESS_NOTE, progressCounts, progressElapsed, progressRetries } from './copy';

describe('the answer shown in the details', () => {
  it('names the status and code of the answer, or says there was none', () => {
    expect(answerText({ status: 404, code: 'NOT_FOUND' })).toBe('404 NOT_FOUND');
    expect(answerText({ status: 409 })).toBe('409');
    expect(answerText({})).toBeNull();
  });

  it('never carries a text-direction control from the server', () => {
    expect(answerText({ status: 404, code: `NOT${String.fromCharCode(0x202e)}FOUND` })).toBe('404 NOTFOUND');
  });
});

describe('the progress words', () => {
  it('say what is safe in plain words', () => {
    expect(PROGRESS_NOTE).toMatch(/Closing the app is safe/);
    expect(PROGRESS_NOTE).toMatch(/importing it again is safe/);
    expect(progressCounts(3, 1)).toBe('3 imported so far, 1 not imported');
  });

  it('count the elapsed time in minutes and seconds, never backwards', () => {
    expect(progressElapsed(0)).toBe('Elapsed 0:00');
    expect(progressElapsed(7000)).toBe('Elapsed 0:07');
    expect(progressElapsed(65_000)).toBe('Elapsed 1:05');
    expect(progressElapsed(12 * 60_000 + 34_000)).toBe('Elapsed 12:34');
    expect(progressElapsed(-500)).toBe('Elapsed 0:00');
  });

  it('name requests sent again after no answer, in the singular and the plural', () => {
    expect(progressRetries(1)).toBe('1 request got no answer and was sent again');
    expect(progressRetries(3)).toBe('3 requests got no answer and were sent again');
  });
});

import { describe, expect, it } from 'vitest';
import { MEDIA_ERROR_CODES, MediaError, type MediaErrorCode } from '../media/errors';
import { classifyMediaFailure, isStoreTrouble, refusedFileResult } from './media-failure';

/**
 * Every media error code, classified once for the photo, derivative and video paths. The whole classification,
 * code included: callers word the refusal from `code`, so `UNSUPPORTED_TYPE` carrying `TOO_LARGE` would show the
 * size sentence for a type refusal while a kind-only check still passed.
 */
const EXPECTED: Record<MediaErrorCode, ReturnType<typeof classifyMediaFailure>> = {
  INVALID_ID: { kind: 'other', code: 'INVALID_ID' },
  INVALID_RECORD: { kind: 'other', code: 'INVALID_RECORD' },
  UNSUPPORTED_TYPE: { kind: 'refused-file', code: 'UNSUPPORTED_TYPE' },
  EMPTY: { kind: 'other', code: 'EMPTY' },
  TOO_LARGE: { kind: 'refused-file', code: 'TOO_LARGE' },
  READ_FAILED: { kind: 'other', code: 'READ_FAILED' },
  WRITE_FAILED: { kind: 'store-trouble', code: 'WRITE_FAILED' },
  DB_FAILED: { kind: 'store-trouble', code: 'DB_FAILED' },
  CONFLICT: { kind: 'other', code: 'CONFLICT' },
  DELETE_FAILED: { kind: 'other', code: 'DELETE_FAILED' },
  DOC_BUSY: { kind: 'other', code: 'DOC_BUSY' },
  DOC_FAILED: { kind: 'other', code: 'DOC_FAILED' },
  TOO_LONG: { kind: 'other', code: 'TOO_LONG' },
  DISK_FULL: { kind: 'disk-full' },
  BLOCKED: { kind: 'blocked' },
};

describe('classifyMediaFailure', () => {
  it.each(MEDIA_ERROR_CODES)('%s is classified whole, code included', (code) => {
    expect(classifyMediaFailure(new MediaError(code))).toEqual(EXPECTED[code]);
  });

  it('a throw that is not a media error is other, with no code', () => {
    expect(classifyMediaFailure(new Error('boom'))).toEqual({ kind: 'other', code: null });
    expect(classifyMediaFailure('nope')).toEqual({ kind: 'other', code: null });
  });

  it('store trouble is exactly write, database and disk-full failures', () => {
    for (const code of MEDIA_ERROR_CODES) {
      expect(isStoreTrouble(new MediaError(code)), code).toBe(
        code === 'WRITE_FAILED' || code === 'DB_FAILED' || code === 'DISK_FULL',
      );
    }
    expect(isStoreTrouble(new Error('boom'))).toBe(false);
  });

  it('the refused-file result carries the stable code and permanent flag', () => {
    expect(refusedFileResult('TOO_LARGE')).toEqual({ ok: false, error: 'TOO_LARGE', permanent: true });
    expect(refusedFileResult('UNSUPPORTED_TYPE')).toEqual({ ok: false, error: 'UNSUPPORTED_TYPE', permanent: true });
  });
});

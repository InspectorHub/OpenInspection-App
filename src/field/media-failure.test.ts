import { describe, expect, it } from 'vitest';
import { MEDIA_ERROR_CODES, MediaError, type MediaErrorCode } from '../media/errors';
import { classifyMediaFailure, isStoreTrouble, refusedFileResult } from './media-failure';

/** Every media error code, classified once for the photo, derivative and video paths. */
const EXPECTED: Record<MediaErrorCode, string> = {
  INVALID_ID: 'other',
  INVALID_RECORD: 'other',
  UNSUPPORTED_TYPE: 'refused-file',
  EMPTY: 'other',
  TOO_LARGE: 'refused-file',
  READ_FAILED: 'other',
  WRITE_FAILED: 'store-trouble',
  DB_FAILED: 'store-trouble',
  CONFLICT: 'other',
  DELETE_FAILED: 'other',
  DOC_BUSY: 'other',
  DOC_FAILED: 'other',
  TOO_LONG: 'other',
  DISK_FULL: 'disk-full',
  BLOCKED: 'blocked',
};

describe('classifyMediaFailure', () => {
  it.each(MEDIA_ERROR_CODES)('%s is %s', (code) => {
    expect(classifyMediaFailure(new MediaError(code)).kind).toBe(EXPECTED[code]);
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

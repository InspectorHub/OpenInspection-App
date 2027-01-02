import { isMediaError, type MediaErrorCode } from '../media/errors';

/**
 * The one classification of a device-store media failure, shared by the
 * photo, crop/annotation and video paths. Callers map the kind to their
 * own copy and result shape; the policy — which refusals are permanent,
 * which failures are disk/database trouble rather than the file's fault —
 * lives only here.
 */
export type MediaFailure =
  /** The file itself was refused; retrying the same bytes can never succeed. */
  | { kind: 'refused-file'; code: 'TOO_LARGE' | 'UNSUPPORTED_TYPE' }
  /** The inspection is being removed from this device. */
  | { kind: 'blocked' }
  /** The device is out of space. */
  | { kind: 'disk-full' }
  /** Disk or database trouble: about the device, not the file. Nothing is kept. */
  | { kind: 'store-trouble'; code: MediaErrorCode }
  /** Anything else, including a throw that is not a media error at all. */
  | { kind: 'other'; code: MediaErrorCode | null };

export function classifyMediaFailure(error: unknown): MediaFailure {
  if (!isMediaError(error)) return { kind: 'other', code: null };
  switch (error.code) {
    case 'TOO_LARGE':
    case 'UNSUPPORTED_TYPE':
      return { kind: 'refused-file', code: error.code };
    case 'BLOCKED':
      return { kind: 'blocked' };
    case 'DISK_FULL':
      return { kind: 'disk-full' };
    case 'WRITE_FAILED':
    case 'DB_FAILED':
      return { kind: 'store-trouble', code: error.code };
    default:
      return { kind: 'other', code: error.code };
  }
}

/**
 * True for disk/database trouble (including a full disk): the failure is
 * the device's, so the foreground send is the only chance and nothing is
 * kept waiting.
 */
export function isStoreTrouble(error: unknown): boolean {
  const failure = classifyMediaFailure(error);
  return failure.kind === 'store-trouble' || failure.kind === 'disk-full';
}

/** The permanent refusal result the editor words from the stable code. */
export function refusedFileResult(code: 'TOO_LARGE' | 'UNSUPPORTED_TYPE'): { ok: false; error: string; permanent: true } {
  return { ok: false, error: code, permanent: true };
}

import type { CommandResult } from '@inspectorhub/field-ui';
import type { ApiOutcome, ApiProblem } from './api-client';
import { MESSAGES, failure, needsConnectionResult } from './messages';

export type Rec = Record<string, unknown>;

export const isRec = (value: unknown): value is Rec => typeof value === 'object' && value !== null && !Array.isArray(value);

export const isSuccess = (status: number): boolean => status >= 200 && status < 300;

/** The error code the API's idempotency middleware answers with (HTTP 409) for a repeat that arrives while the first is still running. */
const IN_FLIGHT_CODE = 'IDEMPOTENCY_IN_FLIGHT';

/**
 * `unknownOutcome` is the sentence for a write that went out and lost its answer. The publish has its own: it carries
 * no idempotency key, so doing it again can create a second revision.
 */
export function problemResult(problem: ApiProblem, unknownOutcome: string = MESSAGES.outcomeUnknown): CommandResult<unknown> {
  switch (problem) {
    case 'offline':
      return needsConnectionResult();
    case 'unknown':
      return failure(unknownOutcome);
    case 'locked':
      return failure(MESSAGES.deviceLocked);
    case 'upgrade':
      return failure(MESSAGES.upgradeRequired);
    case 'server_too_old':
      return failure(MESSAGES.serverTooOld);
    case 'auth':
      return failure(MESSAGES.sessionExpired);
  }
}

/**
 * The fixed sentence for a server refusal, chosen by its error code and
 * status only. Server-written message text never reaches the screen: it is
 * unbounded, unlocalized, and may carry detail the inspector must not see.
 * An unrecognised code or status gets the caller's fallback sentence. A generic code such as `NOT_FOUND` is
 * unrecognised here on purpose: what was not found (an inspection, a statutory form, an AI call) is the caller's
 * knowledge, so its fallback names the operation instead of guessing at the missing thing.
 */
export function refusalSentence(json: unknown, status: number, fallback: string): string {
  const code = isRec(json) && isRec(json.error) && typeof json.error.code === 'string' ? json.error.code : null;
  switch (code) {
    case 'REPORT_PUBLISHED':
      return MESSAGES.reportPublished;
    case 'RECALL_UNAVAILABLE':
      return MESSAGES.recallUnavailable;
    default:
      break;
  }
  if (status === 403) return MESSAGES.forbidden;
  return fallback;
}

/** The `data` of a success envelope, or undefined. */
export function bodyData(json: unknown): Rec | undefined {
  return isRec(json) && isRec(json.data) ? json.data : undefined;
}

/** A repeat of a keyed write that the server is still processing: the write may still land. */
function stillSavingResult(): CommandResult<unknown> {
  return { ok: false, error: MESSAGES.stillSaving, inProgress: true };
}

function isInFlight(outcome: { status: number; json: unknown }): boolean {
  return outcome.status === 409 && isRec(outcome.json) && isRec(outcome.json.error) && outcome.json.error.code === IN_FLIGHT_CODE;
}

/**
 * The plain reading of one request: success is `ok`, a problem is its sentence, a refusal is `ok: false`. A refusal
 * carries a fixed sentence only when the caller names a fallback for it; otherwise it is a bare refusal the editor
 * words itself. Server-written text is never carried.
 */
export function plain(outcome: ApiOutcome, fallback?: string): CommandResult<unknown> {
  if (outcome.kind === 'problem') return problemResult(outcome.problem);
  if (isSuccess(outcome.status)) return { ok: true };
  if (isInFlight(outcome)) return stillSavingResult();
  if (fallback !== undefined) return failure(refusalSentence(outcome.json, outcome.status, fallback));
  return outcome.status === 403 ? failure(MESSAGES.forbidden) : { ok: false };
}

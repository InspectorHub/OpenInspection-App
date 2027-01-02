import type { AiAssistInput, AiAssistResult, CommandResult, EquipmentRecallNotice, EquipmentRecallResult, FieldResources, VersionSnapshotContent, VersionSnapshotEntry } from '@inspectorhub/field-ui';
import { apiPath } from './api-client';
import { bodyData, isRec, isSuccess, problemResult, refusalSentence } from './commands-shared';
import { MESSAGES, blockedOf, failureOf, needsConnectionResult } from './messages';
import { asList, readBody, writeFailure, type PublishReadiness, type ResourceDeps } from './resources-shared';

/**
 * The online-only members: the publish pre-flight, the stored versions of the report content, AI writing
 * assistance, and the equipment recall check. Offline, a read answers its "could not read" shape and a write answers
 * the "needs a connection" sentence; none of them rejects.
 */

function readiness(json: unknown): PublishReadiness | null {
  if (!isRec(json) || typeof json.ready !== 'boolean' || !Array.isArray(json.blockingDefects)) return null;
  const verdict: PublishReadiness = { ready: json.ready, blockingDefects: json.blockingDefects as PublishReadiness['blockingDefects'] };
  if (Array.isArray(json.warningDefects)) verdict.warningDefects = json.warningDefects as PublishReadiness['blockingDefects'];
  if (isSummaryCheck(json.summaryCheck)) verdict.summaryCheck = json.summaryCheck;
  return verdict;
}

/**
 * The summary check the readiness endpoint computed. Absent means "not computed", never "clean", so a
 * malformed value is dropped rather than answered as an empty check.
 */
function isSummaryCheck(value: unknown): value is NonNullable<PublishReadiness['summaryCheck']> {
  return isRec(value) && Array.isArray(value.pending) && Array.isArray(value.ignored) && typeof value.pendingCount === 'number' && typeof value.ignoredCount === 'number';
}

export function createPublishReadiness(deps: ResourceDeps): NonNullable<FieldResources['publishReadiness']> {
  return {
    // A check that cannot be made is null, and the editor goes on to the publish dialog: a flaky pre-flight must not block publishing.
    check: async (inspectionId) => {
      try {
        if (!deps.isOnline() || (await deps.isBlocked(inspectionId))) return null;
        const body = await readBody(deps.api, { method: 'GET', path: apiPath(inspectionId, 'publish-readiness') });
        return body === null ? null : readiness(body.json);
      } catch {
        return null;
      }
    },
  };
}

function snapshotEntries(value: unknown): VersionSnapshotEntry[] {
  const out: VersionSnapshotEntry[] = [];
  for (const entry of asList(value)) {
    if (!isRec(entry) || typeof entry.seq !== 'number' || typeof entry.atMs !== 'number') continue;
    const snap: VersionSnapshotEntry = { seq: entry.seq, atMs: entry.atMs, byUserId: typeof entry.byUserId === 'string' ? entry.byUserId : null };
    if (entry.reason === 'periodic' || entry.reason === 'manual' || entry.reason === 'connect') snap.reason = entry.reason;
    out.push(snap);
  }
  return out;
}

export function createVersionHistory(deps: ResourceDeps): NonNullable<FieldResources['versionHistory']> {
  /** Runs a request for one inspection; a blocked one, no connection and a bad name each answer without a request. */
  async function guarded<T>(inspectionId: string, work: () => Promise<CommandResult<T>>): Promise<CommandResult<T>> {
    try {
      if (await deps.isBlocked(inspectionId)) return blockedOf();
      if (!deps.isOnline()) return needsConnectionResult();
      return await work();
    } catch (error) {
      return failureOf(error instanceof RangeError ? MESSAGES.invalidValue : MESSAGES.requestFailed);
    }
  }
  return {
    list: (inspectionId) =>
      guarded(inspectionId, async () => {
        const body = await readBody(deps.api, { method: 'GET', path: apiPath(inspectionId, 'collab', 'snapshots') });
        return body === null ? failureOf(MESSAGES.requestFailed) : { ok: true, data: snapshotEntries(body.json) };
      }),
    get: (inspectionId, seq) =>
      guarded(inspectionId, async () => {
        if (!Number.isInteger(seq) || seq < 0) return failureOf(MESSAGES.invalidValue);
        const body = await readBody(deps.api, { method: 'GET', path: apiPath(inspectionId, 'collab', 'snapshots', String(seq)) });
        const projection = body !== null && isRec(body.json) ? body.json.projection : undefined;
        return isRec(projection) ? { ok: true, data: { projection: projection as VersionSnapshotContent['projection'] } } : failureOf(MESSAGES.requestFailed);
      }),
    restore: (inspectionId, seq) =>
      guarded(inspectionId, async () => {
        if (!Number.isInteger(seq) || seq < 0) return failureOf(MESSAGES.invalidValue);
        const outcome = await deps.api.send({ method: 'POST', path: apiPath(inspectionId, 'collab', 'restore'), json: { seq } });
        if (outcome.kind === 'response' && isSuccess(outcome.status)) return { ok: true };
        if (outcome.kind === 'response') return failureOf(refusalSentence(outcome.json, outcome.status, MESSAGES.requestFailed));
        return failureOf(problemResult(outcome.problem).error ?? MESSAGES.requestFailed);
      }),
    capture: (inspectionId) =>
      guarded(inspectionId, async () => {
        const outcome = await deps.api.send({ method: 'POST', path: apiPath(inspectionId, 'collab', 'snapshots') });
        return outcome.kind === 'response' && isSuccess(outcome.status) ? { ok: true } : writeFailure(outcome, MESSAGES.requestFailed);
      }),
  };
}

const unavailable = (error: string = MESSAGES.aiUnavailable): AiAssistResult => ({ ok: false, error });

export function createAiAssist(deps: ResourceDeps): NonNullable<FieldResources['aiAssist']> {
  async function assist(input: Extract<AiAssistInput, { intent: 'assist' }>): Promise<AiAssistResult> {
    const body = input.payload.text.trim();
    if (body === '') return unavailable();
    const context = (input.payload.context ?? '').trim();
    const outcome = await deps.api.send({ method: 'POST', path: '/api/ai/comment-assist', json: { text: body, ...(context === '' ? {} : { context }) } });
    if (outcome.kind === 'problem') return unavailable(problemResult(outcome.problem).error);
    if (!isSuccess(outcome.status)) return unavailable(refusalSentence(outcome.json, outcome.status, MESSAGES.aiUnavailable));
    const data = bodyData(outcome.json);
    // Both or neither: a suggestion without its call id could never be reviewed, so it is not offered.
    return typeof data?.text === 'string' && data.text !== '' && typeof data.aiCallId === 'string' && data.aiCallId !== ''
      ? { ok: true, intent: 'assist', text: data.text, aiCallId: data.aiCallId }
      : unavailable();
  }

  async function review(input: Extract<AiAssistInput, { intent: 'review' }>): Promise<AiAssistResult> {
    const artifactId = input.payload.artifactId.trim();
    const aiCallId = input.payload.aiCallId.trim();
    if (artifactId === '' || aiCallId === '') return unavailable();
    const outcome = await deps.api.send({ method: 'POST', path: '/api/ai/reviews', json: { artifactType: 'inspection_result', artifactId, aiCallId } });
    // The review is what lets assisted text into a note: only a success answer counts.
    if (outcome.kind === 'problem') return unavailable(problemResult(outcome.problem).error);
    return isSuccess(outcome.status) ? { ok: true, intent: 'review' } : unavailable(refusalSentence(outcome.json, outcome.status, MESSAGES.aiUnavailable));
  }

  return {
    run: async (input) => {
      if (!deps.isOnline()) return unavailable(MESSAGES.needsConnection);
      try {
        return input.intent === 'assist' ? await assist(input) : await review(input);
      } catch {
        return unavailable();
      }
    },
  };
}

const recallUnavailable = (error: string = MESSAGES.recallUnavailable): EquipmentRecallResult => ({ ok: false, error });

const RECALL_TIERS = ['recall', 'possible', 'none', 'quiet', 'unavailable'] as const;
const RECALL_MATCHES = ['model', 'model_family', 'brand'] as const;

const nonEmptyText = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/**
 * A nullable notice field: a non-empty string, or null when the source carries none (absent and empty read the
 * same). `undefined` marks a wrong-typed value, which fails the whole reply closed.
 */
function nullableText(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === '') return null;
  return typeof value === 'string' ? value : undefined;
}

/**
 * An ISO date or datetime naming a real calendar day: the server sends the data date as its last-sync
 * timestamp and a notice date as YYYY-MM-DD, and the panel prints the day either way. A string that merely
 * looks date-shaped (2026-02-30, a 25th hour) is not a date the inspector may quote.
 */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|([+-]\d{2}):(\d{2}))?)?$/;

function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parts = ISO_DATE.exec(value);
  if (!parts) return false;
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false;
  const within = (part: string | undefined, max: number) => part === undefined || Number(part) <= max;
  return within(parts[4], 23) && within(parts[5], 59) && within(parts[6], 59) && within(parts[7]?.slice(1), 23) && within(parts[8], 59);
}

/** The canonical notice address the panel offers as a link: http(s) only, never another scheme. */
function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function recallNotice(value: unknown): EquipmentRecallNotice | null {
  if (!isRec(value)) return null;
  const id = nonEmptyText(value.id);
  const number = nullableText(value.number);
  const title = nonEmptyText(value.title);
  const date = nullableText(value.date);
  const url = nullableText(value.url);
  const match = RECALL_MATCHES.find((m) => m === value.match);
  if (!id || number === undefined || !title || date === undefined || url === undefined || !match) return null;
  if (date !== null && !isIsoDate(date)) return null;
  if (url !== null && !isHttpUrl(url)) return null;
  const hazard = nonEmptyText(value.hazard);
  const remedy = nonEmptyText(value.remedy);
  return { id, number, title, date, ...(hazard ? { hazard } : {}), ...(remedy ? { remedy } : {}), url, match };
}

/**
 * The recall verdict in a reply, or the unavailable sentence. A reply is answered `ok: true` only when its JSON has
 * the full result shape — a known tier, a data date or null, a stale flag, and notices that each carry the fields the
 * panel prints. A notice's number, date and url are nullable in the API contract (a synced notice may carry none of
 * them), so null there is a complete answer, not a malformed one; a date or url that is present must still be a
 * real ISO date and an http(s) address, as must the data date. Anything else fails closed: a half-read recall
 * conclusion is worse than none, because the inspector may quote it.
 */
function recallVerdict(body: unknown): EquipmentRecallResult {
  // The route answers the house envelope { success, data }; a bare { ok: true, ... } result, and a { data }
  // envelope around one, are also accepted so the host does not break if the route changes envelope.
  const payload = isRec(body) && isRec(body.data) && !('tier' in body) ? body.data : body;
  // A refusal carries the fixed sentence for its code, read from the outer
  // envelope first (where the house failure envelope writes the code) and
  // then the inner result. Server-written message text is never shown.
  const fail = (): EquipmentRecallResult =>
    recallUnavailable(refusalSentence(body, 200, refusalSentence(payload, 200, MESSAGES.recallUnavailable)));
  if (!isRec(payload)) return fail();
  const envelopeOk = isRec(body) && body.success === true && payload === body.data;
  // An explicit failure marker in either envelope rejects the reply, even when the other marker says success:
  // a contradictory answer is not a conclusion the inspector may quote.
  if ((isRec(body) && body.success === false) || payload.ok === false) return fail();
  if (payload.ok !== true && !envelopeOk) return fail();
  const tier = RECALL_TIERS.find((t) => t === payload.tier);
  if (!tier || typeof payload.stale !== 'boolean' || !Array.isArray(payload.notices)) return fail();
  const dataAsOf = payload.dataAsOf;
  if (dataAsOf !== null && !isIsoDate(dataAsOf)) return fail();
  // Tier and notices must agree, or the verdict is not a conclusion the inspector may quote: a match tier
  // carries its supporting notices (the panel would auto-add a recall comment on it), and `none` means no
  // matching notice was found in data as of a known date (an undated `none` would let the panel date the
  // comment by the check instead of by the data).
  if ((tier === 'recall' || tier === 'possible') && payload.notices.length === 0) return fail();
  if (tier === 'none' && (payload.notices.length > 0 || dataAsOf === null)) return fail();
  const notices: EquipmentRecallNotice[] = [];
  for (const raw of payload.notices) {
    const notice = recallNotice(raw);
    if (!notice) return fail();
    notices.push(notice);
  }
  return { ok: true, tier, dataAsOf, stale: payload.stale, notices };
}

/**
 * The equipment recall check over `POST /api/equipment/recall-check`, through the app's authenticated API layer
 * (pinned origin, Bearer token), like AI assistance. The member is always present, so the panel can show its
 * disabled button and needs-connection note offline while the serial age decode beside it keeps working; `run`
 * itself refuses offline without sending or queueing anything. It never rejects.
 */
export function createEquipmentCheck(deps: ResourceDeps): NonNullable<FieldResources['equipmentCheck']> {
  return {
    run: async (input) => {
      try {
        if (!deps.isOnline()) return recallUnavailable(MESSAGES.needsConnection);
        if (input.brand.trim() === '' || input.model.trim() === '') return recallUnavailable();
        // Read-only despite the POST (the nameplate travels in the body), so a lost answer is simply unavailable,
        // never the "may or may not have been saved" sentence a write gets. The bound matches the panel's own
        // waiting limit, so the request does not outlive the check it answers.
        const outcome = await deps.api.send({ method: 'POST', path: '/api/equipment/recall-check', json: input, timeoutMs: 10_000 });
        if (outcome.kind === 'problem') return recallUnavailable(problemResult(outcome.problem, MESSAGES.recallUnavailable).error);
        if (!isSuccess(outcome.status)) {
          // A server without the route yet (an older engine) reads as unavailable, not as its own not-found sentence.
          if (outcome.status === 404 || outcome.status === 405 || outcome.status === 501) return recallUnavailable();
          return recallUnavailable(refusalSentence(outcome.json, outcome.status, MESSAGES.recallUnavailable));
        }
        return recallVerdict(outcome.json);
      } catch {
        return recallUnavailable();
      }
    },
  };
}

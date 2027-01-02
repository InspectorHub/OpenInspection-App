import { loadIdentity, writeDeviceState } from '../auth/server-config';
import { accountKey } from '../offline/outbox';
import { SerialQueue, type Db } from '../platform/db';
import type { KeyValue } from '../platform/kv';
import type { HubDetail, ScheduleEntry } from './api';

/**
 * The workbench read cache: the last good answer for a schedule range or an
 * inspection detail, kept so the screen can show it — labelled with when it
 * was saved — when the server cannot be reached. It is a read cache only;
 * nothing is ever written back from it.
 *
 * The answers carry client names, emails, phone numbers and addresses, so
 * they live in the encrypted local database (`device_state` rows under the
 * `hub_cache:` prefix), keyed by account as well as origin: a second account
 * on the same device can never read the first account's copy, sign-out
 * removes that account's rows for the origin, and clear-local-data wipes
 * them with the rest of `device_state`. The tokenised payment link is stripped before a detail
 * is stored, so no usable pay link ever rests on the device.
 */
export interface CachedRead<T> {
  savedAt: number;
  value: T;
}

/**
 * The account and server a load belongs to, resolved when the load starts.
 * A load captures its scope before asking the server and passes it back for
 * the read or write that finishes the load, so an account switch in between
 * can never file one account's answer under the next account: the scope,
 * not whoever is signed in when the answer lands, decides the row.
 *
 * `generation` is the origin's clear count when the scope was captured.
 * Clearing an origin (sign-out) bumps it, which retires every scope
 * captured before the clear: a load still in flight at sign-out cannot
 * recreate a row the clear removed when its answer finally lands. A load
 * started after the clear captures the new generation and writes normally.
 */
export interface HubCacheScope {
  readonly account: string;
  readonly origin: string;
  readonly generation: number;
}

export interface HubReadCache {
  /** The signed-in account's scope for `origin`, or null when nobody is signed in. Never rejects. */
  scope(origin: string): Promise<HubCacheScope | null>;
  /**
   * The saved answer under `scope`, or null. A scope retired by a clear of
   * its origin reads as null even when the read started before the clear:
   * the generation is checked again after the stored row is fetched, so a
   * sign-out that lands mid-read cannot hand the cleared answer back.
   */
  read<T>(key: string, validate: (value: unknown) => value is T, scope: HubCacheScope | null): Promise<CachedRead<T> | null>;
  /**
   * Saves an answer under `scope`. Writes run one at a time in call order,
   * and both the scope's generation and `stillCurrent` are asked again when
   * the write actually runs: a load superseded (or unmounted) while its
   * write waited, or retired by a sign-out clear of its origin, is dropped
   * instead of landing after the newer copy or recreating a cleared row.
   */
  write<T>(key: string, value: T, now: number, scope: HubCacheScope | null, stillCurrent?: () => boolean): Promise<void>;
  /**
   * Removes the signed-in account's saved answers for one server
   * (sign-out) and retires every scope captured for it so far, so an
   * in-flight load cannot write its answer back afterwards. Only that
   * account's rows go: another account that used the same server on this
   * device keeps its copy, which only it can read. When no identity is
   * stored the account cannot be named, so every account's rows for the
   * server are removed rather than leaving the departing account's copy
   * behind. The retirement happens when the clear starts, before the
   * queued deletion runs. Every matching row is attempted; if any
   * deletion fails the promise rejects with the first failure once the
   * rest have been attempted, and the caller decides what that means.
   */
  clearForOrigin(origin: string): Promise<void>;
  /**
   * The same for several servers at once (clear-local-data, where the
   * remembered registrations are uncapped): every origin's scopes are
   * retired when the clear starts, and the stored rows are scanned once
   * for the whole set instead of once per origin.
   */
  clearForOrigins(origins: readonly string[]): Promise<void>;
}

const PREFIX = 'hub_cache:';

function parseCached<T>(raw: string | null, validate: (value: unknown) => value is T): CachedRead<T> | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { savedAt, value } = parsed as { savedAt?: unknown; value?: unknown };
    if (typeof savedAt !== 'number' || !validate(value)) return null;
    return { savedAt, value };
  } catch {
    return null;
  }
}

/** The detail as it may rest on the device: same answer, no tokenised pay link. */
function stripPayUrl(detail: HubDetail): HubDetail {
  if (detail.invoice === null || detail.invoice.payUrl === null) return detail;
  return { ...detail, invoice: { ...detail.invoice, payUrl: null } };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isStringOrNull = (value: unknown): boolean => typeof value === 'string' || value === null;
const isNumberOrNull = (value: unknown): boolean =>
  (typeof value === 'number' && Number.isFinite(value)) || value === null;
const isFiniteNumber = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value);

/** A stored schedule answer is only shown when every entry still has the shape the screen renders. */
export function isScheduleEntries(value: unknown): value is ScheduleEntry[] {
  return (
    Array.isArray(value) &&
    value.every(
      (entry) =>
        isRecord(entry) &&
        typeof entry.id === 'string' &&
        typeof entry.address === 'string' &&
        isStringOrNull(entry.clientName) &&
        typeof entry.status === 'string' &&
        typeof entry.date === 'string' &&
        isNumberOrNull(entry.publishedVersionNumber) &&
        isNumberOrNull(entry.startMs) &&
        typeof entry.rawDate === 'string' &&
        isStringOrNull(entry.inspectorId) &&
        isStringOrNull(entry.inspectorName),
    )
  );
}

/** A stored detail answer is only shown when it still has the complete shape the screen renders. */
export function isHubDetail(value: unknown): value is HubDetail {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.address === 'string' &&
    isStringOrNull(value.clientName) &&
    isStringOrNull(value.clientEmail) &&
    isStringOrNull(value.clientPhone) &&
    typeof value.status === 'string' &&
    typeof value.reportStatus === 'string' &&
    isStringOrNull(value.date) &&
    isStringOrNull(value.inspectorName) &&
    isStringOrNull(value.inspectorId) &&
    (value.invoice === null ||
      (isRecord(value.invoice) &&
        typeof value.invoice.id === 'string' &&
        typeof value.invoice.status === 'string' &&
        isFiniteNumber(value.invoice.amountCents) &&
        isNumberOrNull(value.invoice.amountPaidCents) &&
        typeof value.invoice.currency === 'string' &&
        isStringOrNull(value.invoice.payUrl) &&
        isStringOrNull(value.invoice.payUrlUnavailable))) &&
    Array.isArray(value.services) &&
    value.services.every(
      (service) => isRecord(service) && typeof service.id === 'string' && typeof service.name === 'string',
    ) &&
    typeof value.paymentStatus === 'string' &&
    typeof value.paymentRequired === 'boolean' &&
    typeof value.agreementRequired === 'boolean' &&
    (typeof value.agreementSigned === 'boolean' || value.agreementSigned === null) &&
    typeof value.publishReady === 'boolean' &&
    isFiniteNumber(value.publishBlockingCount) &&
    Array.isArray(value.reports) &&
    value.reports.every(
      (report) =>
        isRecord(report) &&
        typeof report.id === 'string' &&
        typeof report.title === 'string' &&
        typeof report.status === 'string' &&
        isStringOrNull(report.publishedAt),
    )
  );
}

export async function readCache<T>(
  cache: HubReadCache,
  key: string,
  validate: (value: unknown) => value is T,
  scope: HubCacheScope | null,
): Promise<CachedRead<T> | null> {
  return cache.read(key, validate, scope);
}

export async function writeCache<T>(
  cache: HubReadCache,
  key: string,
  value: T,
  now: number,
  scope: HubCacheScope | null,
  stillCurrent?: () => boolean,
): Promise<void> {
  await cache.write(key, value, now, scope, stillCurrent);
}

/**
 * The origin as one dot-free key segment. A raw origin contains dots, so a
 * prefix test on it also matches a longer origin (`https://a.co` inside
 * `https://a.co.uk`); encoded, the segment compares exactly.
 */
const encodeOrigin = (origin: string): string => encodeURIComponent(origin).replaceAll('.', '%2E');

export function scheduleCacheKey(origin: string, dateFrom: string, dateTo: string): string {
  return `hub.schedule.${encodeOrigin(origin)}.${dateFrom}.${dateTo}`;
}

export function detailCacheKey(origin: string, inspectionId: string): string {
  return `hub.detail.${encodeOrigin(origin)}.${inspectionId}`;
}

/**
 * The bare cache key inside a stored row key: `hub_cache:<account>:<key>`,
 * where the account is `<encoded tenant>:<encoded user>` (encoding escapes
 * every colon, so the first two colons after the prefix bound it). A bare
 * key — the form loads pass around — is returned unchanged. Parsing the
 * account segment off first means the origin test below is anchored at the
 * start of the key and can never match text inside an account name.
 */
function bareKey(key: string): string {
  if (!key.startsWith(PREFIX)) return key;
  const scoped = key.match(/^hub_cache:[^:]+:[^:]+:(.*)$/);
  return scoped?.[1] ?? key;
}

/**
 * Whether a stored key (scoped or bare, current or legacy raw-origin form)
 * belongs to exactly `origin`. Legacy schedule keys end in two dates, which
 * bounds the raw origin; a legacy detail key's remainder must be a single
 * dot-free id, so a longer origin is never mistaken for this one.
 */
function keyBelongsToOrigin(key: string, origin: string): boolean {
  const bare = bareKey(key);
  const encoded = `.${encodeOrigin(origin)}.`;
  if (bare.startsWith(`hub.schedule${encoded}`) || bare.startsWith(`hub.detail${encoded}`)) return true;
  const schedule = bare.match(/^hub\.schedule\.(.+)\.(\d{4}-\d{2}-\d{2})\.(\d{4}-\d{2}-\d{2})$/);
  if (schedule !== null) return schedule[1] === origin;
  const detail = bare.match(/^hub\.detail\.(.+)\.([^.]+)$/);
  return detail !== null && detail[1] === origin;
}

/**
 * Per-origin clear counts. A scope carries the count it captured; clearing
 * an origin bumps its count, retiring every earlier scope for that origin
 * (and only that origin) without touching loads for other servers.
 */
function createGenerationTracker(): {
  current(origin: string): number;
  invalidate(origin: string): void;
  isCurrent(scope: HubCacheScope): boolean;
} {
  const generations = new Map<string, number>();
  return {
    current: (origin) => generations.get(origin) ?? 0,
    invalidate: (origin) => generations.set(origin, (generations.get(origin) ?? 0) + 1),
    isCurrent: (scope) => (generations.get(scope.origin) ?? 0) === scope.generation,
  };
}

/**
 * Whether a write under `scope` may still land: the scope must not have
 * been retired by a clear of its origin, and the key must actually belong
 * to that origin, so a mismatched key can never slip past the clear that
 * was meant to retire it.
 */
function writeMayLand(
  tracker: ReturnType<typeof createGenerationTracker>,
  key: string,
  scope: HubCacheScope | null,
): scope is HubCacheScope {
  return scope !== null && tracker.isCurrent(scope) && keyBelongsToOrigin(key, scope.origin);
}

/**
 * The production cache, in the encrypted database. `scope()` reads the
 * account from the stored identity once, when a load starts; the load's
 * read and write then use that scope, so a copy is only ever visible to
 * the account that saved it even if the account changes mid-load. With
 * nobody signed in the scope is null and nothing is read or kept. Writes
 * and sign-out clears share one queue, in call order, and a clear retires
 * the origin's captured scopes the moment it starts, so neither a write
 * queued before the clear nor a load still in flight when sign-out began
 * can recreate a row the clear removed.
 */
export function createHubReadCache(db: Db): HubReadCache {
  const queue = new SerialQueue();
  const tracker = createGenerationTracker();
  const scopedKey = (key: string, scope: HubCacheScope): string => `${PREFIX}${scope.account}:${key}`;
  // `account` resolves to the one account whose rows go (sign-out), or
  // null for every account (clear-local-data, or sign-out with no stored
  // identity to name the departing account).
  const clearRows = (origins: readonly string[], account: Promise<string | null> | null): Promise<void> => {
    // Retire captured scopes now, not when the queued deletion runs: a
    // write queued ahead of the deletion is then dropped at run time,
    // and a load that only finishes after the clear is dropped too. A
    // write already running finishes first (same queue), and the
    // deletion behind it removes its row.
    const unique = [...new Set(origins)];
    for (const origin of unique) tracker.invalidate(origin);
    return queue.run(async () => {
      const onlyAccount = account === null ? null : await account;
      // One scan for the whole set: the remembered registrations a
      // clear enumerates are uncapped, so scanning per origin would
      // repeat this full listing for every server ever signed in to.
      const rows = await db.query<{ key: string }>(
        'SELECT key FROM device_state WHERE substr(key, 1, ?) = ?',
        [PREFIX.length, PREFIX],
      );
      // A failed deletion must not stop the rest: every matching row is
      // attempted, and the first failure is rethrown once the scan is
      // done so the caller decides what it means (sign-out and
      // clear-local-data both swallow it — the rows stay account-keyed
      // and unreadable to anyone else, and the wipe deletes them anyway).
      let failure: { error: unknown } | null = null;
      for (const { key } of rows) {
        // The scoped key is hub_cache:<account>:hub.<kind>.<encoded origin>.<rest>.
        // Sign-out names its account, so another account's rows for the
        // same server survive; the prefix test is exact, never a substring
        // search that an account name could spoof.
        if (onlyAccount !== null && !key.startsWith(`${PREFIX}${onlyAccount}:`)) continue;
        if (!unique.some((origin) => keyBelongsToOrigin(key, origin))) continue;
        try {
          await db.run('DELETE FROM device_state WHERE key = ?', [key]);
        } catch (error) {
          failure ??= { error };
        }
      }
      if (failure !== null) throw failure.error;
    });
  };
  return {
    async scope(origin) {
      // Capture the generation before the identity read: a clear that
      // starts while that read is pending must retire this scope too,
      // not hand the signed-out session the post-clear generation.
      const generation = tracker.current(origin);
      const identity = await loadIdentity(db).catch(() => null);
      return identity === null ? null : { account: accountKey(identity), origin, generation };
    },
    async read(key, validate, scope) {
      try {
        if (scope === null || !tracker.isCurrent(scope) || !keyBelongsToOrigin(key, scope.origin)) return null;
        const rows = await db.query<{ value: string }>('SELECT value FROM device_state WHERE key = ?', [scopedKey(key, scope)]);
        // The clear may have landed while the row was being fetched; a
        // retired scope must not return the answer it removed.
        if (!tracker.isCurrent(scope)) return null;
        return parseCached(rows[0]?.value ?? null, validate);
      } catch {
        return null;
      }
    },
    write(key, value, now, scope, stillCurrent) {
      return queue.run(async () => {
        try {
          if (!writeMayLand(tracker, key, scope) || (stillCurrent !== undefined && !stillCurrent())) return;
          const stored = isHubDetail(value) ? stripPayUrl(value) : value;
          await writeDeviceState(db, scopedKey(key, scope), JSON.stringify({ savedAt: now, value: stored }));
        } catch {
          // A cache that cannot be written only means the next offline open has
          // nothing saved to show; the live answer already reached the screen.
        }
      });
    },
    clearForOrigin: (origin) =>
      // Name the departing account now, while its identity is still the
      // stored one; the scope retirement inside clearRows is immediate
      // and does not wait for this read.
      // A failed identity read rejects the clear instead of widening it
      // to every account: only a successful "nobody signed in" (null)
      // takes the delete-everything fallback.
      clearRows(
        [origin],
        loadIdentity(db).then((identity) => (identity === null ? null : accountKey(identity))),
      ),
    clearForOrigins: (origins) => clearRows(origins, null),
  };
}

/**
 * An in-memory cache for tests. One fake account, keys kept bare so tests
 * can name them; the write queue and the still-current check behave as in
 * production.
 */
export function createMemoryHubReadCache(): HubReadCache & { entries(): Record<string, string> } {
  const map = new Map<string, string>();
  const queue = new SerialQueue();
  const tracker = createGenerationTracker();
  const clearForOrigins = (origins: readonly string[]): Promise<void> => {
    const unique = [...new Set(origins)];
    for (const origin of unique) tracker.invalidate(origin);
    return queue.run(async () => {
      for (const key of [...map.keys()]) {
        if (unique.some((origin) => keyBelongsToOrigin(key, origin))) map.delete(key);
      }
    });
  };
  return {
    scope: (origin) => Promise.resolve({ account: 'memory', origin, generation: tracker.current(origin) }),
    // Answered a microtask later, with the generation checked then, so a
    // clear that lands after the read started retires it as in production.
    read: (key, validate, scope) =>
      Promise.resolve().then(() =>
        scope === null || !tracker.isCurrent(scope) || !keyBelongsToOrigin(key, scope.origin)
          ? null
          : parseCached(map.get(key) ?? null, validate),
      ),
    write: (key, value, now, scope, stillCurrent) =>
      queue.run(async () => {
        if (!writeMayLand(tracker, key, scope) || (stillCurrent !== undefined && !stillCurrent())) return;
        const stored = isHubDetail(value) ? stripPayUrl(value) : value;
        map.set(key, JSON.stringify({ savedAt: now, value: stored }));
      }),
    clearForOrigin: (origin) => clearForOrigins([origin]),
    clearForOrigins,
    entries: () => Object.fromEntries(map),
  };
}

/**
 * Older builds kept these answers in the non-secret key-value store under
 * `hub.*` keys. Nothing reads them any more; remove them wherever the store
 * can be reached (launch, sign-out, clear) so no client data rests there.
 */
export async function purgeLegacyHubCache(kv: KeyValue): Promise<void> {
  try {
    for (const key of await kv.keys()) {
      if (key.startsWith('hub.schedule.') || key.startsWith('hub.detail.')) await kv.remove(key);
    }
  } catch {
    // Best-effort: a store that cannot be listed is retried on the next launch.
  }
}

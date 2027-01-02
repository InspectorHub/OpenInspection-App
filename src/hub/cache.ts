import { loadIdentity, writeDeviceState } from '../auth/server-config';
import { accountKey } from '../offline/outbox';
import type { Db } from '../platform/db';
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
 * removes the origin's rows, and clear-local-data wipes them with the rest
 * of `device_state`. The tokenised payment link is stripped before a detail
 * is stored, so no usable pay link ever rests on the device.
 */
export interface CachedRead<T> {
  savedAt: number;
  value: T;
}

export interface HubReadCache {
  read<T>(key: string, validate: (value: unknown) => value is T): Promise<CachedRead<T> | null>;
  write<T>(key: string, value: T, now: number): Promise<void>;
  /** Removes every saved answer for one server (sign-out). Best-effort. */
  clearForOrigin(origin: string): Promise<void>;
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
export function stripPayUrl(detail: HubDetail): HubDetail {
  if (detail.invoice === null || detail.invoice.payUrl === null) return detail;
  return { ...detail, invoice: { ...detail.invoice, payUrl: null } };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isStringOrNull = (value: unknown): boolean => typeof value === 'string' || value === null;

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
        isStringOrNull(entry.rawDate),
    )
  );
}

/** A stored detail answer is only shown when it still has the shape the screen renders. */
export function isHubDetail(value: unknown): value is HubDetail {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.address === 'string' &&
    isStringOrNull(value.clientName) &&
    isStringOrNull(value.clientEmail) &&
    isStringOrNull(value.clientPhone) &&
    typeof value.status === 'string' &&
    Array.isArray(value.services) &&
    Array.isArray(value.reports) &&
    (value.invoice === null || isRecord(value.invoice))
  );
}

export async function readCache<T>(
  cache: HubReadCache,
  key: string,
  validate: (value: unknown) => value is T,
): Promise<CachedRead<T> | null> {
  return cache.read(key, validate);
}

export async function writeCache<T>(cache: HubReadCache, key: string, value: T, now: number): Promise<void> {
  await cache.write(key, value, now);
}

export function scheduleCacheKey(origin: string, dateFrom: string, dateTo: string): string {
  return `hub.schedule.${origin}.${dateFrom}.${dateTo}`;
}

export function detailCacheKey(origin: string, inspectionId: string): string {
  return `hub.detail.${origin}.${inspectionId}`;
}

/**
 * The production cache, in the encrypted database. The account is read from
 * the stored identity on every operation, so a copy is only ever visible to
 * the account that saved it; with nobody signed in nothing is read or kept.
 */
export function createHubReadCache(db: Db): HubReadCache {
  async function scopedKey(key: string): Promise<string | null> {
    const identity = await loadIdentity(db).catch(() => null);
    if (identity === null) return null;
    return `${PREFIX}${accountKey(identity)}:${key}`;
  }
  return {
    async read(key, validate) {
      try {
        const scoped = await scopedKey(key);
        if (scoped === null) return null;
        const rows = await db.query<{ value: string }>('SELECT value FROM device_state WHERE key = ?', [scoped]);
        return parseCached(rows[0]?.value ?? null, validate);
      } catch {
        return null;
      }
    },
    async write(key, value, now) {
      try {
        const scoped = await scopedKey(key);
        if (scoped === null) return;
        const stored = isHubDetail(value) ? stripPayUrl(value) : value;
        await writeDeviceState(db, scoped, JSON.stringify({ savedAt: now, value: stored }));
      } catch {
        // A cache that cannot be written only means the next offline open has
        // nothing saved to show; the live answer already reached the screen.
      }
    },
    async clearForOrigin(origin) {
      try {
        const rows = await db.query<{ key: string }>(
          'SELECT key FROM device_state WHERE substr(key, 1, ?) = ?',
          [PREFIX.length, PREFIX],
        );
        for (const { key } of rows) {
          // The scoped key is hub_cache:<account>:hub.<kind>.<origin>.<rest>.
          if (key.includes(`.${origin}.`)) await db.run('DELETE FROM device_state WHERE key = ?', [key]);
        }
      } catch {
        // Best-effort: the rows stay account-keyed and unreadable to anyone else.
      }
    },
  };
}

/** An in-memory cache for tests. */
export function createMemoryHubReadCache(): HubReadCache & { entries(): Record<string, string> } {
  const map = new Map<string, string>();
  return {
    read: (key, validate) => Promise.resolve(parseCached(map.get(key) ?? null, validate)),
    write: (key, value, now) => {
      const stored = isHubDetail(value) ? stripPayUrl(value) : value;
      map.set(key, JSON.stringify({ savedAt: now, value: stored }));
      return Promise.resolve();
    },
    clearForOrigin: (origin) => {
      for (const key of [...map.keys()]) if (key.includes(`.${origin}.`)) map.delete(key);
      return Promise.resolve();
    },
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

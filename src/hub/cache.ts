import type { KeyValue } from '../platform/kv';

/**
 * The workbench read cache: the last good answer for a schedule range or an
 * inspection detail, kept in the device key-value store so the screen can
 * show it — labelled with when it was saved — when the server cannot be
 * reached. It is a read cache only; nothing is ever written back from it.
 */
export interface CachedRead<T> {
  savedAt: number;
  value: T;
}

export async function readCache<T>(kv: KeyValue, key: string): Promise<CachedRead<T> | null> {
  try {
    const raw = await kv.get(key);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { savedAt, value } = parsed as { savedAt?: unknown; value?: unknown };
    if (typeof savedAt !== 'number' || value === undefined) return null;
    return { savedAt, value: value as T };
  } catch {
    return null;
  }
}

export async function writeCache<T>(kv: KeyValue, key: string, value: T, now: number): Promise<void> {
  try {
    await kv.set(key, JSON.stringify({ savedAt: now, value }));
  } catch {
    // A cache that cannot be written only means the next offline open has
    // nothing saved to show; the live answer already reached the screen.
  }
}

export function scheduleCacheKey(origin: string, dateFrom: string, dateTo: string): string {
  return `hub.schedule.${origin}.${dateFrom}.${dateTo}`;
}

export function detailCacheKey(origin: string, inspectionId: string): string {
  return `hub.detail.${origin}.${inspectionId}`;
}

import type { Db } from '../platform/db';
import { parseServerUrl, writeDeviceState } from './server-config';

/** How many previously connected servers the setup screen offers. */
export const MAX_SERVER_HISTORY = 5;

/**
 * The servers this device has connected to, most recent first. The stored `server_url` (the latest
 * connection, written even before history existed) leads when it is not already listed. Anything
 * that is not a parseable origin is dropped, never offered: the list is read-only UI, and a damaged
 * row must not become a choice.
 */
export async function loadServerHistory(db: Db): Promise<string[]> {
  const rows = await db.query<{ key: string; value: string }>("SELECT key, value FROM device_state WHERE key IN ('server_url', 'server_history')");
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (value: string | undefined): void => {
    if (value === undefined) return;
    try {
      const origin = parseServerUrl(value);
      if (!seen.has(origin)) {
        seen.add(origin);
        out.push(origin);
      }
    } catch {
      // A damaged entry is skipped, not offered.
    }
  };
  add(byKey.get('server_url'));
  let saved: unknown;
  try {
    saved = JSON.parse(byKey.get('server_history') ?? '[]') as unknown;
  } catch {
    saved = undefined;
  }
  if (Array.isArray(saved)) for (const entry of saved) if (typeof entry === 'string') add(entry);
  return out.slice(0, MAX_SERVER_HISTORY);
}

/** Records a successful connection: the origin moves to the front of the history, capped. */
export async function recordServerConnected(db: Db, origin: string): Promise<void> {
  const history = await loadServerHistory(db);
  const next = [origin, ...history.filter((entry) => entry !== origin)].slice(0, MAX_SERVER_HISTORY);
  await writeDeviceState(db, 'server_history', JSON.stringify(next));
}

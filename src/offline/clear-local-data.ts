import type { Db } from '../platform/db';
import { sweepStaleExports } from '../export/sweep';
import { MEDIA_DIRECTORY, MEDIA_FILE_PATTERN, PHOTO_CACHE_DIRECTORY } from '../media/sweep';
import { removeAllUploaderTempFiles } from '../media/uploader-temp';
import type { Files } from '../platform/files';
import { DEVICE_STATE_KEY_PREFIXES, type DeviceStateKey } from '../platform/schema';
import { purgeLegacyHubCache } from '../hub/cache';
import type { KeyValue } from '../platform/kv';

/**
 * The `device_state` keys that survive a clear, so the person can sign in again to the same server
 * from the same installation:
 * - `server_url`: which server to sign in to.
 * - `device_id`: this installation's identity.
 * - `install_marker`: tells the first-launch check that this is not a fresh install; without it the
 *   next launch would treat the device as new and wipe the secure store.
 * - every `client_id:<origin>` registration: the OAuth client registered with that server.
 *
 * Everything else goes: who was signed in (`user_id`, `tenant_id`, `role`, `tenant_name`), the
 * verification and clock marks, the offline limit, `sync_days`, and `locked_reason` (so a revocation
 * ends with the data it protected).
 */
export const DEVICE_STATE_SURVIVORS = ['server_url', 'device_id', 'install_marker'] as const satisfies readonly DeviceStateKey[];
// Named, not "every declared family": a family added for an account's own data (`tag_rejected:`) must go with the clear.
export const DEVICE_STATE_SURVIVOR_PREFIXES = ['client_id:'] as const satisfies readonly (typeof DEVICE_STATE_KEY_PREFIXES)[number][];

export interface ClearResult {
  filesRemoved: number;
  /** Stored paths of media files that could not be removed (or were already missing). Their rows are gone either way. */
  filesFailed: string[];
}

/**
 * Permanently removes this device's local data: Yjs updates, media (rows and native files), the
 * write queue, the resource cache, the work package, and `device_state` except the survivors above.
 * The caller has already asked the person to confirm; nothing else in the app calls this.
 *
 * Export archives in the cache and unreferenced media files are removed as well. Files go first and each failure is recorded rather than thrown, so one stuck file cannot keep the
 * rest on the device. Then one statement per table, each atomic by itself, data tables first and
 * `device_state` last: a failure part-way leaves the lock marks in place and a second run finishes
 * the job (repeating is harmless).
 */
/** Stores outside the database and media files that a clear must also reach. */
export interface ClearExtras {
  /** Non-secret store: legacy hub read-cache entries are removed from it. */
  kv?: KeyValue;
  /** The gallery-copy opt-in, reset so the next account does not inherit it. */
  gallerySetting?: { reset(): Promise<void> };
  /** Desktop only: data-package staging and database migration backups, which live outside the ports. */
  clearDesktopData?: () => Promise<void>;
}

export async function clearLocalData(
  db: Db,
  files: Pick<Files, 'remove' | 'list' | 'listCache' | 'removeCache'>,
  nowMs: number,
  extras: ClearExtras = {},
): Promise<ClearResult> {
  const media = await db.query<{ path: string }>('SELECT path FROM media');
  let filesRemoved = 0;
  const filesFailed: string[] = [];
  for (const { path } of media) {
    try {
      await files.remove(path);
      filesRemoved += 1;
    } catch {
      filesFailed.push(path);
    }
  }

  // Files the store wrote that no row points at (a crash between the file and its row) go too, whatever their age: the rows are
  // being deleted, so nothing can claim them any more. Only names the store writes are touched.
  try {
    for (const entry of await files.list(MEDIA_DIRECTORY)) {
      if (!MEDIA_FILE_PATTERN.test(entry.name)) continue;
      const path = `${MEDIA_DIRECTORY}/${entry.name}`;
      if (filesFailed.includes(path)) continue;
      try {
        await files.remove(path);
        filesRemoved += 1;
      } catch {
        filesFailed.push(path);
      }
    }
  } catch {
    // A directory that cannot be listed leaves its files to the orphan sweep of a later start.
  }

  // The cached copies of server photos: files under `photo-cache/` (nothing in `media`'s pattern), then their rows below.
  try {
    for (const entry of await files.list(PHOTO_CACHE_DIRECTORY)) {
      try {
        await files.remove(`${PHOTO_CACHE_DIRECTORY}/${entry.name}`);
        filesRemoved += 1;
      } catch {
        filesFailed.push(`${PHOTO_CACHE_DIRECTORY}/${entry.name}`);
      }
    }
  } catch {
    // A directory that cannot be listed keeps its copies of server photos; they hold nothing that is not on the server.
  }

  // Deleted rows must not linger in the freelist or the write-ahead log:
  // secure_delete zeroes freed pages as the deletes below run.
  await db.execute('PRAGMA secure_delete = ON').catch(() => undefined);
  for (const table of ['ydoc_updates', 'ydoc_sync', 'restore_backups', 'media', 'outbox', 'resource_cache', 'item_tags', 'photo_cache', 'work_package', 'lease'] as const) {
    await db.run(`DELETE FROM ${table}`);
  }

  const keep = DEVICE_STATE_SURVIVORS.map(() => '?').join(', ');
  const prefixTests = DEVICE_STATE_SURVIVOR_PREFIXES.map(() => 'AND substr(key, 1, ?) <> ?').join(' ');
  const params: unknown[] = [...DEVICE_STATE_SURVIVORS];
  for (const prefix of DEVICE_STATE_SURVIVOR_PREFIXES) params.push(prefix.length, prefix);
  await db.run(`DELETE FROM device_state WHERE key NOT IN (${keep}) ${prefixTests}`, params);

  // Rebuild the file so no deleted page survives, and truncate the log.
  await db.execute('PRAGMA wal_checkpoint(TRUNCATE)').catch(() => undefined);
  await db.execute('VACUUM').catch(() => undefined);
  await db.execute('PRAGMA wal_checkpoint(TRUNCATE)').catch(() => undefined);

  // Stores the database wipe cannot reach: legacy hub-cache entries in the
  // non-secret store, the gallery-copy opt-in, and (desktop) the
  // data-package staging directory and migration backups.
  if (extras.kv !== undefined) await purgeLegacyHubCache(extras.kv);
  await extras.gallerySetting?.reset().catch(() => undefined);
  await extras.clearDesktopData?.().catch(() => undefined);

  // An export archive holds customers' data in the clear: none stays after a clear, whatever its age.
  await sweepStaleExports(files, nowMs, 0);
  // The upload plugin's body copies hold photos in the clear too, and a force-stopped upload leaves one behind.
  await removeAllUploaderTempFiles(files);

  return { filesRemoved, filesFailed };
}

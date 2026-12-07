import type { Db } from '../platform/db';

/**
 * How many things on this device have not reached the server: media still to upload (queued, in
 * flight, or failed) plus queued write operations (waiting, or failed and holding the queue) plus tag changes the server
 * has not been told about (`item_tags` rows that are not `synced`; they are not in the queue, so they would otherwise be
 * missed here and in every warning built on this count, such as signing out or clearing the device).
 *
 * Outbox rows in the `orphaned` state are NOT counted here: their inspection is gone or no longer assigned,
 * so they are not uploadable. `countOrphanedOutbox` counts them, and a screen shows that number on its own line.
 */
export async function countWaitingUploads(db: Db): Promise<number> {
  const rows = await db.query<{ n: number }>(
    `SELECT
       (SELECT COUNT(*) FROM media WHERE state IN ('pending', 'uploading', 'failed'))
       + (SELECT COUNT(*) FROM outbox WHERE state IN ('pending', 'failed'))
       + (SELECT COUNT(*) FROM item_tags WHERE state <> 'synced') AS n`,
  );
  return rows[0]?.n ?? 0;
}

/** Queued writes that will never be sent because their inspection is deleted or no longer assigned to this person. */
export async function countOrphanedOutbox(db: Db): Promise<number> {
  const rows = await db.query<{ n: number }>("SELECT COUNT(*) AS n FROM outbox WHERE state = 'orphaned'");
  return rows[0]?.n ?? 0;
}

export interface WaitingMedia {
  photos: number;
  videos: number;
}
/**
 * Photos and clips of one inspection that have not reached the server yet: the editor's status area names them for the
 * inspection open now, so a photo with no entry in the document — a defect photo — is still confirmed as captured until
 * the reconciler attaches it and the row goes. Crops and annotations are edits of a photo, not photos waiting of their
 * own, so they are not counted.
 */
export async function countWaitingMedia(db: Db, inspectionId: string): Promise<WaitingMedia> {
  const rows = await db.query<{ kind: string; n: number }>(
    `SELECT kind, COUNT(*) AS n FROM media WHERE inspection_id = ? AND state IN ('pending', 'uploading', 'failed') AND kind IN ('photo', 'video') GROUP BY kind`,
    [inspectionId],
  );
  const counts: WaitingMedia = { photos: 0, videos: 0 };
  for (const row of rows) {
    if (row.kind === 'photo') counts.photos = row.n;
    else if (row.kind === 'video') counts.videos = row.n;
  }
  return counts;
}

export interface QueueSplit {
  /** Never tried, or in flight: media and writes still to go, plus tag changes the server has not been told about. */
  waiting: number;
  /** Tried and failed: the last attempt did not go through. The uploader and the replayer still retry these by themselves, but something is already wrong with them. */
  needsAttention: number;
}

/**
 * The queue split into waiting and needs-attention, the same split the work list's "Needs attention" panel draws: a row
 * whose last attempt failed is needs-attention, everything else still to go is waiting. The two add up to
 * `countWaitingUploads`. The panel lists a failed photo only once its attempts are used up; the chip names it as soon as
 * it has failed once, so a photo failing forever does not sit in "waiting" with no distinguishing signal.
 */
export async function countQueueSplit(db: Db): Promise<QueueSplit> {
  const rows = await db.query<{ waiting: number; needsAttention: number }>(
    `SELECT
       (SELECT COUNT(*) FROM media WHERE state IN ('pending', 'uploading'))
       + (SELECT COUNT(*) FROM outbox WHERE state = 'pending')
       + (SELECT COUNT(*) FROM item_tags WHERE state <> 'synced') AS waiting,
       (SELECT COUNT(*) FROM media WHERE state = 'failed')
       + (SELECT COUNT(*) FROM outbox WHERE state = 'failed') AS needsAttention`,
  );
  return { waiting: rows[0]?.waiting ?? 0, needsAttention: rows[0]?.needsAttention ?? 0 };
}

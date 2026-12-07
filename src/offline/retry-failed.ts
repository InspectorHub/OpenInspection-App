import type { OfflineStack } from '../app/offline-stack';
import type { Db } from '../platform/db';

export interface RetryAllDeps {
  replayer: OfflineStack['replayer'];
  uploader: OfflineStack['uploader'];
  mediaReconciler: OfflineStack['mediaReconciler'];
  userActions: OfflineStack['userActions'];
}

/**
 * Retries every failed upload on this device that a retry can still send: each failed photo or clip goes back to
 * pending, each failed queued change is re-queued, and the media drain is woken. Queued changes no inspection can be
 * matched to are left alone: the work list's repair panel discards those, it never retries them. Rows that changed
 * meanwhile (uploaded, started) are left alone. Returns how many were moved back.
 */
export async function retryAllFailed(db: Db, deps: RetryAllDeps): Promise<{ retried: number }> {
  const unattributable = await deps.userActions.listUnattributableOutbox();
  const skip = new Set(unattributable.rows.map((row) => row.idempotencyKey));
  const media = await db.query<{ pending_id: string }>("SELECT pending_id FROM media WHERE state = 'failed'");
  const outbox = await db.query<{ idempotency_key: string }>("SELECT idempotency_key FROM outbox WHERE state = 'failed'");
  let retried = 0;
  for (const row of media) {
    if (await deps.uploader.retry(row.pending_id)) retried += 1;
  }
  for (const row of outbox) {
    if (skip.has(row.idempotency_key)) continue;
    if (await deps.replayer.retry(row.idempotency_key)) retried += 1;
  }
  if (retried > 0) deps.mediaReconciler.trigger();
  return { retried };
}

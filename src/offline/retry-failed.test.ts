import { describe, expect, it, vi } from 'vitest';
import { retryAllFailed } from './retry-failed';
import { createListWorld, seedMedia, seedPkg, seedQueued, type ListWorld } from '../ui/test-support/worklist-world';
import { at } from '../ui/test-support/worklist-world';

async function seedFailed(w: ListWorld): Promise<void> {
  await seedPkg(w.db, { id: 'a', scheduledAt: at(0) });
  await seedMedia(w.db, 'm1', 'a', 'failed');
  await seedQueued(w.db, { key: 'k1', seq: 1, inspectionId: 'a', state: 'failed', error: 'validation_failed' });
  // No inspection to match: the repair panel's row, never retried.
  await seedQueued(w.db, { key: 'u1', seq: 2, inspectionId: null, state: 'failed', error: 'rejected', payload: '{"client":"Pat Example"}' });
}

describe('retryAllFailed', () => {
  it('retries each failed photo and each failed change it can still send, skips the repair rows, and wakes the drain', async () => {
    const w = await createListWorld();
    await seedFailed(w);
    const uploaderRetry = vi.spyOn(w.stack.uploader, 'retry').mockResolvedValue(true);
    const replayerRetry = vi.spyOn(w.stack.replayer, 'retry').mockResolvedValue(true);
    const trigger = vi.spyOn(w.stack.mediaReconciler, 'trigger').mockImplementation(() => undefined);
    expect(await retryAllFailed(w.db, w.stack)).toEqual({ retried: 2 });
    expect(uploaderRetry).toHaveBeenCalledExactlyOnceWith('m1');
    expect(replayerRetry).toHaveBeenCalledExactlyOnceWith('k1');
    expect(replayerRetry).not.toHaveBeenCalledWith('u1');
    expect(trigger).toHaveBeenCalledTimes(1);
  });

  it('with nothing failed nothing is retried and the drain is not woken', async () => {
    const w = await createListWorld();
    await seedPkg(w.db, { id: 'a', scheduledAt: at(0) });
    await seedMedia(w.db, 'm1', 'a', 'pending');
    const uploaderRetry = vi.spyOn(w.stack.uploader, 'retry').mockResolvedValue(true);
    const replayerRetry = vi.spyOn(w.stack.replayer, 'retry').mockResolvedValue(true);
    const trigger = vi.spyOn(w.stack.mediaReconciler, 'trigger').mockImplementation(() => undefined);
    expect(await retryAllFailed(w.db, w.stack)).toEqual({ retried: 0 });
    expect(uploaderRetry).not.toHaveBeenCalled();
    expect(replayerRetry).not.toHaveBeenCalled();
    expect(trigger).not.toHaveBeenCalled();
  });

  it('a row that changed meanwhile is left alone and counts for nothing', async () => {
    const w = await createListWorld();
    await seedFailed(w);
    vi.spyOn(w.stack.uploader, 'retry').mockResolvedValue(false);
    vi.spyOn(w.stack.replayer, 'retry').mockResolvedValue(false);
    const trigger = vi.spyOn(w.stack.mediaReconciler, 'trigger').mockImplementation(() => undefined);
    expect(await retryAllFailed(w.db, w.stack)).toEqual({ retried: 0 });
    expect(trigger).not.toHaveBeenCalled();
  });
});

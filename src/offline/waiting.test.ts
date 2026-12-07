import { describe, expect, it } from 'vitest';
import { countQueueSplit, countWaitingMedia, countWaitingUploads } from './waiting';
import { createListWorld, seedMedia, seedQueued } from '../ui/test-support/worklist-world';

async function seedVideo(db: Awaited<ReturnType<typeof createListWorld>>['db'], id: string, inspectionId: string, state: 'pending' | 'uploaded'): Promise<void> {
  await db.run('INSERT INTO media (pending_id, inspection_id, kind, path, content_type, meta, state, attempts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
    id,
    inspectionId,
    'video',
    `media/${id}.mp4`,
    'video/mp4',
    '{}',
    state,
    0,
    1,
  ]);
}

async function seedCrop(db: Awaited<ReturnType<typeof createListWorld>>['db'], id: string, inspectionId: string): Promise<void> {
  await db.run('INSERT INTO media (pending_id, inspection_id, kind, path, content_type, meta, state, attempts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
    id,
    inspectionId,
    'crop',
    `media/${id}.jpg`,
    'image/jpeg',
    '{}',
    'pending',
    0,
    1,
  ]);
}

describe('countWaitingMedia', () => {
  it('counts waiting photos and clips of one inspection, by kind', async () => {
    const { db } = await createListWorld();
    await seedMedia(db, 'p1', 'a', 'pending');
    await seedMedia(db, 'p2', 'a', 'failed');
    await seedMedia(db, 'p3', 'a', 'uploading');
    await seedVideo(db, 'v1', 'a', 'pending');
    await seedMedia(db, 'other', 'b', 'pending');
    await seedMedia(db, 'done', 'a', 'uploaded');
    await seedCrop(db, 'c1', 'a');
    expect(await countWaitingMedia(db, 'a')).toEqual({ photos: 3, videos: 1 });
    expect(await countWaitingMedia(db, 'b')).toEqual({ photos: 1, videos: 0 });
    expect(await countWaitingMedia(db, 'none')).toEqual({ photos: 0, videos: 0 });
  });

  it('agrees with the device-wide count on a device with one inspection', async () => {
    const { db } = await createListWorld();
    await seedMedia(db, 'p1', 'a', 'pending');
    await seedVideo(db, 'v1', 'a', 'pending');
    expect(await countWaitingUploads(db)).toBe(2);
    expect(await countWaitingMedia(db, 'a')).toEqual({ photos: 1, videos: 1 });
  });
});

describe('countQueueSplit', () => {
  it('splits waiting from needs-attention, and the two add up to the device-wide count', async () => {
    const { db } = await createListWorld();
    await seedMedia(db, 'p1', 'a', 'pending');
    await seedMedia(db, 'p2', 'a', 'uploading');
    await seedMedia(db, 'f1', 'a', 'failed');
    await seedMedia(db, 'done', 'a', 'uploaded');
    await seedQueued(db, { key: 'k1', seq: 1, inspectionId: 'a', state: 'pending' });
    await seedQueued(db, { key: 'k2', seq: 2, inspectionId: 'a', state: 'failed', error: 'validation_failed' });
    expect(await countQueueSplit(db)).toEqual({ waiting: 3, needsAttention: 2 });
    expect(await countWaitingUploads(db)).toBe(5);
  });

  it('control: with nothing failed the split is all waiting', async () => {
    const { db } = await createListWorld();
    expect(await countQueueSplit(db)).toEqual({ waiting: 0, needsAttention: 0 });
  });
});

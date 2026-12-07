import { describe, expect, it } from 'vitest';
import { countWaitingMedia, countWaitingUploads } from './waiting';
import { createListWorld, seedMedia } from '../ui/test-support/worklist-world';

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

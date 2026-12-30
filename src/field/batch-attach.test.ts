import { readFileSync } from 'node:fs';
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import type { PendingMediaRecord } from '@inspectorhub/field-ui';
import { INSPECTION, photoRecord } from '../media/test-support/fakes';
import { resolvePendingInDoc } from '../media/pending-doc';
import { photosOf, seedPhotos } from './test-support/doc-seed';
import { createUploaderWorld, type UploaderWorld } from './test-support/uploader-world';

/**
 * Batch-attach check. It models the editor's batch hook (`usePhotoBatchUpload`: four workers over the app's uploader,
 * then `attachPhotoBatch`: one `addPhotoToItem` per returned key AFTER the whole batch settled, which upserts by `key` and
 * pushes at the end, then `findings.orderPhotoBatch`) on top of the app's real uploader, store, background uploader and
 * pending-entry code.
 *
 * THIS IS A MODEL. field-ui 0.7.0 does not export `orderPhotoBatch`, `attachPhotoBatch` or `usePhotoBatchUpload`, so
 * `orderPhotoBatch` below is a hand copy of `src/shared/photo-batch-order.ts` of 0.7.0. The version pin at the bottom forces a
 * re-read of that function whenever the package changes.
 */
const FK = '_default:s1:i1';
const CONCURRENCY = 4;

type Photo = Extract<PendingMediaRecord, { kind: 'photo' }>;
type Named = { key: string } | { pendingId: string };

async function runBatch(w: UploaderWorld, records: Photo[]): Promise<{ keys: string[]; results: Array<{ ok: boolean; kept?: boolean; key?: string }> }> {
  const uploader = w.factory(INSPECTION, w.doc);
  const results: Array<{ ok: boolean; kept?: boolean; key?: string }> = new Array(records.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next;
      next += 1;
      const rec = records[index];
      if (rec === undefined) return;
      const out = await uploader.upload(rec);
      results[index] = out.ok ? { ok: true, key: out.key } : { ok: false, kept: out.kept === true };
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, records.length) }, () => worker()));
  return { keys: results.flatMap((r) => (r.ok && r.key !== undefined ? [r.key] : [])), results };
}

const itemPhotos = (doc: Y.Doc): Y.Array<unknown> => (doc.getMap<unknown>('results').get(FK) as Y.Map<unknown>).get('photos') as Y.Array<unknown>;

/** `addPhotoToItem` of the editor package: upsert by `key`, at the end. */
function attach(doc: Y.Doc, keys: string[]): void {
  const photos = itemPhotos(doc);
  for (const key of keys) {
    doc.transact(() => {
      const existing = photos.toArray().find((el) => el instanceof Y.Map && el.get('key') === key);
      if (existing === undefined) {
        const el = new Y.Map<unknown>();
        el.set('key', key);
        photos.push([el]);
      }
    });
  }
}

/**
 * Re-read against field-ui 0.7.0 (2026-11-02, a diff of the two dist/index.js): `orderPhotoBatch` and `attachPhotoBatch` are unchanged. What
 * 0.7.0 adds here is a `source` ('camera' | 'library' | 'burst') carried in the batch and in each upload's meta; it does not take part in the
 * ordering, so the model below leaves it out. The editor also no longer blocks adding a photo while an upload is running.
 *
 * Re-read against field-ui 0.9.0 (2026-11-07, a diff of the sources of field-ui-v0.8.0 and field-ui-v0.9.0): neither function appears in the diff.
 * (Re-read against 0.8.0, 2026-11-05: neither was touched either.) The release is the
 * published-report lock: the publish dialog and flow, the read-only editor, the live-document close handling and one comment in photo-name.
 *
 * Re-read against field-ui 0.10.1 (2026-11-15, a diff of the sources of field-ui-v0.9.0 and field-ui-v0.10.1): orderPhotoBatch and attachPhotoBatch
 * are byte-identical (neither appears in the diff); the photo-batch ordering is unchanged.
 *
 * Re-read against field-ui 0.11.0 (2026-11-28, a diff of the sources of field-ui-v0.10.1 and field-ui-v0.11.0): orderPhotoBatch and attachPhotoBatch
 * are byte-identical (neither appears in the diff); the photo-batch ordering is unchanged. (offline-photo-batch.ts gained a defect target, which
 * routes a defect photo's pending entry to the defect row; the item-photo ordering this model covers is untouched.)
 *
 * Re-read against field-ui 0.12.0 (2026-11-29, a diff of the sources of field-ui-v0.11.0 and field-ui-v0.12.0): orderPhotoBatch and attachPhotoBatch
 * are byte-identical (neither appears in the diff); the photo-batch ordering is unchanged.
 *
 * Re-read against field-ui 0.12.1 (2026-11-29, a diff of the sources of field-ui-v0.12.0 and field-ui-v0.12.1): orderPhotoBatch and attachPhotoBatch
 * are byte-identical (neither appears in the diff); the photo-batch ordering is unchanged.
 *
 * Re-read against field-ui 0.13.0 (2026-12-06, a diff of the sources of field-ui-v0.12.1 and field-ui-v0.13.0): orderPhotoBatch and attachPhotoBatch
 * are byte-identical (neither file appears in the diff); the photo-batch ordering is unchanged.
 */
/** Hand copy of field-ui 0.7.0 `orderPhotoBatch`: put the named entries into the slots they already occupy, in selection order. */
function orderPhotoBatch(doc: Y.Doc, selection: Named[]): void {
  const arr = itemPhotos(doc);
  const matches = (el: Y.Map<unknown>, n: Named): boolean => ('key' in n ? el.get('key') === n.key : n.pendingId !== '' && el.get('pendingId') === n.pendingId);
  const elements: Y.Map<unknown>[] = [];
  const slots: number[] = [];
  for (const name of selection) {
    for (let i = 0; i < arr.length; i++) {
      const el = arr.get(i);
      if (!(el instanceof Y.Map) || slots.includes(i) || !matches(el, name)) continue;
      slots.push(i);
      elements.push(el);
      break;
    }
  }
  slots.sort((x, y) => x - y);
  const moves = slots.filter((slot, n) => arr.get(slot) !== elements[n]);
  if (moves.length === 0) return;
  doc.transact(() => {
    const copies = new Map<number, Record<string, unknown>>();
    for (const slot of moves) copies.set(slot, (elements[slots.indexOf(slot)] as Y.Map<unknown>).toJSON() as Record<string, unknown>);
    for (const slot of moves) {
      const el = new Y.Map<unknown>();
      for (const [k, v] of Object.entries(copies.get(slot) as Record<string, unknown>)) if (v !== undefined) el.set(k, v);
      arr.delete(slot, 1);
      arr.insert(slot, [el]);
    }
  });
}

/**
 * `attachPhotoBatch` of 0.7.0: attach the keys, then order the whole selection (successes by key, kept ones by pendingId).
 * Since 0.6.2 the ordering step runs even when no file succeeded (0.6.1 returned early when there were no keys); it is skipped
 * only for an empty selection.
 */
function attachBatch(doc: Y.Doc, batch: { keys: string[]; results: Array<{ ok: boolean; kept?: boolean; key?: string }> }, records: Photo[]): void {
  attach(doc, batch.keys);
  const selection = batch.results.flatMap((r, i): Named[] => (r.ok && r.key !== undefined ? [{ key: r.key }] : r.kept === true ? [{ pendingId: (records[i] as Photo).pendingId }] : []));
  if (selection.length > 0) orderPhotoBatch(doc, selection);
}

const records = (n: number): Photo[] => Array.from({ length: n }, (_, i) => ({ ...photoRecord(`batch-${i + 1}`, { seed: i + 10 }) }));

describe('a five-photo selection', () => {
  it('adds five entries when every upload succeeds', async () => {
    const w = await createUploaderWorld();
    seedPhotos(w.doc, FK, []);
    const recs = records(5);
    attachBatch(w.doc, await runBatch(w, recs), recs);
    expect(photosOf(w.doc, FK)).toHaveLength(5);
  });
});

describe('a selection where some uploads fail and are kept', () => {
  const idOf = (entry: Record<string, unknown>): string => (typeof entry.pendingId === 'string' ? entry.pendingId : String(entry.key).split('/').pop()?.replace(/\.jpg$/, '') ?? '');

  it('keeps every selected photo in SELECTION order, so the first photo stays first', async () => {
    const w = await createUploaderWorld();
    seedPhotos(w.doc, FK, []);
    // The first photo uploads; the second and third fail on the way (kept); the rest upload. Every entry is written before its
    // upload starts, so all five sit in selection order from the beginning and a success swaps its entry in place.
    w.plugin.script = [{ kind: 'complete' }, { kind: 'fail' }, { kind: 'fail' }, { kind: 'complete' }, { kind: 'complete' }];
    const recs = records(5);
    const batch = await runBatch(w, recs);
    expect(batch.results.filter((r) => r.ok)).toHaveLength(3);
    // Before ordering: with the entry written first, the 0.6.0 defect (kept entries ahead of late-attached successes) does not arise.
    attach(w.doc, batch.keys);
    expect(photosOf(w.doc, FK).map(idOf)).toEqual(['batch-1', 'batch-2', 'batch-3', 'batch-4', 'batch-5']);
    orderPhotoBatch(w.doc, batch.results.flatMap((r, i): Named[] => (r.ok && r.key !== undefined ? [{ key: r.key }] : [{ pendingId: (recs[i] as Photo).pendingId }])));
    const entries = photosOf(w.doc, FK);
    expect(entries).toHaveLength(5);
    expect(entries.map(idOf)).toEqual(['batch-1', 'batch-2', 'batch-3', 'batch-4', 'batch-5']);
  });

  // 0.16.0 (2026-12-18): re-read the field-ui-v0.14.1..v0.16.0 dist; orderPhotoBatch and attachPhotoBatch are byte-identical.
  // 0.18.0 (2026-12-26): re-read the v0.16.0..v0.18.0 dist; orderPhotoBatch and attachPhotoBatch are byte-identical (same SHA-256).
  // 0.18.1 (2026-12-27): re-read the v0.18.0..v0.18.1 dist via scripts/field-ui-upgrade.mjs; all six tracked helpers byte-identical.
  // 0.19.0 (2026-12-29) and 0.20.0 (2026-12-30): re-read via scripts/field-ui-upgrade.mjs; all six tracked helpers byte-identical.
  it('is modelled on field-ui 0.20.0; re-read photo-batch-order and attachPhotoBatch when the version changes', () => {
    const manifest = JSON.parse(readFileSync('node_modules/@inspectorhub/field-ui/package.json', 'utf8')) as { version: string };
    expect(manifest.version, 'field-ui changed: re-read orderPhotoBatch / attachPhotoBatch in its dist and update the model in this file').toBe('0.20.0');
  });
});

describe('a selection where EVERY upload fails and is kept', () => {
  const idOf = (entry: Record<string, unknown>): string => (typeof entry.pendingId === 'string' ? entry.pendingId : '');

  it('keeps all five in selection order although the pending entries were written in completion order', async () => {
    const w = await createUploaderWorld();
    seedPhotos(w.doc, FK, []);
    w.plugin.script = Array.from({ length: 5 }, () => ({ kind: 'fail' as const }));
    const recs = records(5);
    const uploader = w.factory(INSPECTION, w.doc);
    // Hold every upload at a gate and release them in the order 3, 1, 5, 2, 4, waiting for each to finish before the next.
    const gates = recs.map(() => {
      let open: () => void = () => undefined;
      const promise = new Promise<void>((resolve) => {
        open = resolve;
      });
      return { promise, open };
    });
    const runs = recs.map(async (rec, i) => {
      await (gates[i] as { promise: Promise<void> }).promise;
      const out = await uploader.upload(rec);
      return out.ok ? { ok: true as const, key: out.key } : { ok: false as const, kept: out.kept === true };
    });
    const finished: Array<{ ok: boolean; kept?: boolean; key?: string }> = new Array(5);
    for (const i of [2, 0, 4, 1, 3]) {
      (gates[i] as { open: () => void }).open();
      finished[i] = await (runs[i] as Promise<{ ok: boolean; kept?: boolean; key?: string }>);
    }
    const batch = { keys: [] as string[], results: finished };
    expect(batch.results.every((r) => !r.ok && r.kept === true)).toBe(true);
    // The bare attach has nothing to attach and leaves the entries in completion order.
    attach(w.doc, batch.keys);
    expect(photosOf(w.doc, FK).map(idOf)).toEqual(['batch-3', 'batch-1', 'batch-5', 'batch-2', 'batch-4']);
    attachBatch(w.doc, batch, recs);
    expect(photosOf(w.doc, FK).map(idOf)).toEqual(['batch-1', 'batch-2', 'batch-3', 'batch-4', 'batch-5']);
  });
});

describe('the kept photos of a selection are resolved later', () => {
  it('turns each pending entry into its real key in place, so all five stay and nothing is added twice', async () => {
    const w = await createUploaderWorld();
    seedPhotos(w.doc, FK, []);
    w.plugin.script = [{ kind: 'complete' }, { kind: 'fail' }, { kind: 'fail' }, { kind: 'complete' }, { kind: 'complete' }];
    const recs = records(5);
    const batch = await runBatch(w, recs);
    attachBatch(w.doc, batch, recs);
    for (const id of ['batch-2', 'batch-3']) {
      expect(resolvePendingInDoc(w.doc, id, `tenant-1/inspections/${INSPECTION}/photos/${id}.jpg`)).toBe('resolved');
    }
    const entries = photosOf(w.doc, FK);
    expect(entries).toHaveLength(5);
    expect(entries.every((e) => typeof e.key === 'string' && e.key !== '' && e.pendingId === undefined)).toBe(true);
  });
});

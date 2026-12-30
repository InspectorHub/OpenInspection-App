import { readFileSync } from 'node:fs';
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { appendPendingPhoto, type FieldDataSource, type FieldHostSlots, type FieldUrls, type MediaFileResult, type MediaUploader, type PendingMediaRecord, type PhotoSize } from '@inspectorhub/field-ui';
import type { ReactNode } from 'react';
import { MAX_MEDIA_BYTES } from '../media/media-types';
import { INSPECTION, photoRecord } from '../media/test-support/fakes';
import { appendPendingInDoc } from '../media/pending-doc-append';
import { photosOf } from './test-support/doc-seed';
import { reply, scriptedApi } from './test-support/scripted-api';
import { world } from './test-support/data-source-world';
import { createUploaderWorld } from './test-support/uploader-world';
import { createPhotoUrls, createMemoryPhotoIndex } from './photo-urls';
import type { PhotoCache } from './photo-cache';

/**
 * The host-facing surface of @inspectorhub/field-ui that this app depends on, pinned in one place so that an upgrade of
 * the package fails here, loudly, instead of in a device test.
 *
 * Two kinds of check. The `Assert<...>` aliases below are COMPILE-TIME: `npm run typecheck` fails when the shipped types
 * drift from what the app's adapters are written against. The `it` blocks are RUNTIME: they run the app's real adapters
 * and compare them with what the package's own code does.
 *
 * What this does NOT prove: it never mounts the editor, so it cannot show that the editor still CALLS these adapters the
 * way it did (when it asks for `thumb`, how it words a refusal on screen). `photoRefusal` is internal to the package and
 * not exported; its limits (10 MiB, the sniffed image types) are observable here only through the app's own refusal.
 */

// ── compile-time assertions ─────────────────────────────────────────────────────────────────────────────────────────
type Assert<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

export type PhotoSizeIsThreeValues = Assert<Equal<PhotoSize, 'thumb' | 'view' | 'original'>>;
export type PhotoUrlShape = Assert<Equal<FieldUrls['photo'], (inspectionId: string, key: string, size?: PhotoSize) => string>>;
export type SubscribeShape = Assert<Equal<FieldUrls['subscribe'], ((listener: () => void) => () => void) | undefined>>;
export type RenderStatusShape = Assert<Equal<FieldHostSlots['renderStatus'], (() => ReactNode) | undefined>>;
export type UploadOutcomeShape = Assert<
  Equal<
    Awaited<ReturnType<MediaUploader['upload']>>,
    { ok: true; key: string; result?: MediaFileResult } | { ok: false; error: string; kept?: true; permanent?: true }
  >
>;
export type FileResultRefusalFields = Assert<Equal<Pick<MediaFileResult, 'kept' | 'permanent'>, { kept?: boolean; permanent?: boolean }>>;
export type PendingEntryFields = Assert<Equal<Extract<PendingMediaRecord, { kind: 'photo' }>['pendingId'], string>>;
// The app's slot object (EditorScreen) must stay a valid FieldHostSlots, and so must one that adds the status slot.
export const appSlots: FieldHostSlots = { humanCheck: 'not-required' };
export const appSlotsWithStatus: FieldHostSlots = { humanCheck: 'not-required', renderStatus: () => null };

// 0.9.0 (2026-11-07): re-read by a diff of the sources of field-ui-v0.8.0 and field-ui-v0.9.0. appendPendingPhoto, appendPhoto, upsertElement
// and the photo-batch ordering were not touched (none of them appears in the diff). FieldUrls moved to its own file, word for word, and gained
// one OPTIONAL member, tagLibrary; PhotoSize is unchanged. The changes are the editor opening on an item with Previous / Next, the bottom bars
// and sheets that end at --keyboard-height, input keyboard attributes, the tag row and picker, the photo studio layout and the shared Button.
// (0.8.0, 2026-11-05: the publish dialog and flow, the read-only editor and the live-document close handling; the same four were untouched.)
// 0.10.1 (2026-11-15): re-read by a diff of the sources of field-ui-v0.9.0 and field-ui-v0.10.1. appendPendingPhoto, appendPhoto, pushPendingPhoto,
// upsertElement, orderPhotoBatch and attachPhotoBatch are byte-identical (none appears in the diff); the photo-batch ordering is unchanged. The only
// source change that reaches the app is DEFAULT_INSPECTION_PREFS: autoAdvance 'always' -> 'keyboard', agentRepairAccess 'readwrite' -> 'read', and
// reportLinkTtl 'never' -> a count/unit object -- which is the behaviour the app keeps a local copy of and asserts ('keyboard'). The dist was split:
// the editor UI strings moved out of index.js into a chunk file, which the maestro-flows text-origin check now reads as well.
// 0.11.0 (2026-11-28): re-read by a diff of the sources of field-ui-v0.10.1 and field-ui-v0.11.0. appendPendingPhoto, appendPhoto, pushPendingPhoto,
// upsertElement, orderPhotoBatch, attachPhotoBatch, FieldUrls and DEFAULT_INSPECTION_PREFS are untouched (none appears in the diff); the dist regex
// check in uploader-write-ahead.test.ts still matches the installed dist. The one results-binding.ts change is the defect-photo dedup, which dedups
// pending entries by pendingId instead of by their empty key -- the app's resolveDefectInDoc only ever appends resolved keys, so it does not apply
// there. The changes that reach the app are the settings sheet's removal from FieldResources (the app's settings-sheet resource and its tests are
// gone) and three optional additions the app does not send: EditorData's courtesy-translation fields and the publish command's translateTo.
// 0.12.1 (2026-11-29): re-read by a diff of the sources of field-ui-v0.12.0 and field-ui-v0.12.1 (7 files: this fix's notice clear plus #536's
// pre-sync queue). appendPendingPhoto, appendPhoto, pushPendingPhoto, upsertElement, orderPhotoBatch, attachPhotoBatch, FieldUrls and
// DEFAULT_INSPECTION_PREFS are untouched (none appears in the diff). The changes that reach the app are one optional addition in data-source.ts,
// the connector's clearDiscardedBackup (wired in the next commit: the notice calls it once the person has decided, so one resolution clears
// both notices), and #536's pre-sync queue in useFindings (edits typed before the first sync lands now queue instead of being lost — a
// behaviour fix with no visual change, so the plain-editor baselines are unaffected).
// 0.13.0 (2026-12-06): re-read by a diff of the sources of field-ui-v0.12.1 and field-ui-v0.13.0 (the rating-model scheme, 117 files).
// appendPendingPhoto, appendPhoto, pushPendingPhoto, upsertElement, orderPhotoBatch and attachPhotoBatch are byte-identical (the files were
// split — results-binding.ts into results-binding-photos.ts, results-doc.ts into results-doc-photos.ts / results-doc-core.ts — and upsertElement
// only gained `export`); FieldUrls, DEFAULT_INSPECTION_PREFS and photoRefusal are untouched (none appears in the diff), and data-source.ts is
// untouched. The changes that reach the app are two optional additions: `drivesSummary?: boolean` on a defect category (data-source-types.ts)
// and `summaryCheck?: SummaryCheckResult` on PublishReadiness (shared/types.ts) — the latter is what the app's readiness() now carries through.
// The defect-photo dedup comment moved files with unchanged wording; the app's resolveDefectInDoc only ever appends resolved keys, so it does
// not apply there.
// 0.14.1 (2026-12-10): re-read the field-ui-v0.13.0..v0.14.1 source diff against every file named in REREAD below.
// appendPendingPhoto, appendPhoto, pushPendingPhoto, upsertElement, orderPhotoBatch and attachPhotoBatch are unchanged;
// FieldUrls, DEFAULT_INSPECTION_PREFS, photoRefusal and data-source.ts are untouched. The changes that reach the app are
// additions: `countPendingPhotos`, `viewWaitingUploads` host slot, and the publish-flow refusal fixes (#49/#50/#51).
// 0.16.0 (2026-12-18): re-read the field-ui-v0.14.1..v0.16.0 dist of both published packages. appendPendingPhoto,
// appendPhoto, pushPendingPhoto, upsertElement, orderPhotoBatch, attachPhotoBatch, findElementByKey, assignFields and
// getOrCreateArray are byte-identical, and index.d.ts is unchanged (PhotoSize, FieldUrls and the host slots are the same).
// The changes that reach the app are the on-site agreement signing feature and the agent booking-link fix; none of the
// photo/upload batch behaviour this file models was touched.
// 0.18.0 (2026-12-26): re-read the published dist of v0.16.0 and v0.18.0 against every file named in REREAD below.
// appendPendingPhoto, appendPhoto, pushPendingPhoto, upsertElement, orderPhotoBatch, attachPhotoBatch, findElementByKey,
// assignFields and getOrCreateArray are byte-identical (same SHA-256), and index.d.ts still exposes the same PhotoSize,
// FieldUrls and host slots. The change that reaches the app is the publish dialog: editor_publish_just_publish
// ("Just publish") is gone, and the submit button now reads hub_publish_submit ("Publish report"); the golden Maestro
// flows were updated with it.
// 0.18.1 (2026-12-27): re-read the v0.18.0..v0.18.1 source diff (shared-ui Modal, field-ui PublishModal and tests).
// The publish dialog now passes closeOnBackdropClick={false} so a backdrop tap cannot discard the amendment draft;
// no photo/upload helper, public type or rendered layout changed.
// 0.19.0 (2026-12-29): re-read via scripts/field-ui-upgrade.mjs; the six tracked helpers are byte-identical and the
// only modelled change is DEFAULT_INSPECTION_PREFS gaining mobileRatingMode 'speed' (the List rating switch).
// 0.20.0 (2026-12-30): re-read via scripts/field-ui-upgrade.mjs; the six tracked helpers and
// DEFAULT_INSPECTION_PREFS are byte-identical. The change that reaches the app is the equipment panel and its
// optional equipmentCheck resource, wired in resources-misc.ts.
const PINNED = '0.20.0';
const REREAD = `@inspectorhub/field-ui is no longer ${PINNED}. Before bumping the pin, re-read: this file, src/field/batch-attach.test.ts (it has its own pin and models the photo-batch ordering of field-ui), src/field/uploader-refusal.test.ts, src/media/pending-doc-append.ts against the package's appendPendingPhoto, and src/field/photo-urls.ts against FieldUrls. Then update PINNED here and in batch-attach.test.ts after re-reading.`;

describe('the installed @inspectorhub/field-ui', () => {
  it(`is exactly ${PINNED}`, () => {
    const pkg = JSON.parse(readFileSync(new URL('../../node_modules/@inspectorhub/field-ui/package.json', import.meta.url), 'utf8')) as { version: string };
    expect(pkg.version, REREAD).toBe(PINNED);
  });

  it('exports appendPhoto and pushPendingPhoto, the by-key and by-pendingId upserts that are public API since 0.7.0 (the save-to-gallery phases build on them)', async () => {
    const api = await import('@inspectorhub/field-ui');
    expect(typeof api.appendPhoto).toBe('function');
    expect(typeof api.pushPendingPhoto).toBe('function');
    expect(typeof api.appendPendingPhoto).toBe('function'); // the one this app's pending-doc-append is checked against below
  });
});

describe('urls: photo and subscribe', () => {
  it('createPhotoUrls answers a string for every PhotoSize and for no size at all', () => {
    const photo: FieldUrls['photo'] = createPhotoUrls({ tenantId: 't1', index: createMemoryPhotoIndex() });
    const key = `t1/inspections/${INSPECTION}/photos/p1.jpg`;
    const sizes: Array<PhotoSize | undefined> = ['thumb', 'view', 'original', undefined];
    for (const size of sizes) expect(typeof photo(INSPECTION, key, size)).toBe('string');
  });

  it('with a photo cache the data source forwards the size hint (the original when none) and subscribe returns the cache\'s unsubscribe', async () => {
    const asked: Array<PhotoSize> = [];
    const heard: Array<() => void> = [];
    const unsubscribe = (): void => undefined;
    const photoCache: PhotoCache = {
      lookup: (_inspectionId, _key, size) => (asked.push(size), `https://localhost/_capacitor_file_/${size}.jpg`),
      subscribe: (listener) => (heard.push(listener), unsubscribe),
      warm: () => Promise.resolve(),
      prime: () => Promise.resolve([]),
      sweepOrphans: () => Promise.resolve(0),
      dispose: () => undefined,
      purgeInspection: () => Promise.resolve(),
    };
    const w = await world({ photoCache });
    const source: FieldDataSource = w.source;
    const key = `tenant-1/inspections/${INSPECTION}/photos/p1.jpg`;
    for (const size of ['thumb', 'view', 'original'] as const) expect(source.urls.photo(INSPECTION, key, size)).toContain(size);
    source.urls.photo(INSPECTION, key);
    expect(asked).toEqual(['thumb', 'view', 'original', 'original']);
    const listener = (): void => undefined;
    expect(source.urls.subscribe).toBeDefined();
    expect(source.urls.subscribe?.(listener)).toBe(unsubscribe);
    expect(heard).toEqual([listener]);
  });
});

describe('the upload host contract', () => {
  const sized = (bytes: number): Blob => new Blob([new Uint8Array(bytes).fill(7)], { type: 'image/jpeg' });
  const photo = (pendingId: string, blob: Blob): PendingMediaRecord => ({ ...photoRecord(pendingId), blob });

  it('a file the host refuses outright answers ok:false, a stable code and permanent:true, and is never kept', async () => {
    const w = await createUploaderWorld({ api: scriptedApi(reply(200, { data: { key: 'k' } })) });
    const text = new Blob([new TextEncoder().encode('this is just some text, not a picture at all')], { type: 'text/plain' });
    const outcome = await w.factory(INSPECTION, null).upload(photo('p1', text));
    expect(outcome).toStrictEqual({ ok: false, error: 'UNSUPPORTED_TYPE', permanent: true });
    const big = await w.factory(INSPECTION, null).upload(photo('p2', sized(MAX_MEDIA_BYTES + 1)));
    expect(big).toMatchObject({ ok: false, error: 'TOO_LARGE', permanent: true });
    expect(big).not.toHaveProperty('kept');
  });

  it('the pending entry the app appends is the one the package appends', () => {
    const key = '_default:s1:i1';
    const mine = new Y.Doc();
    const theirs = new Y.Doc();
    expect(appendPendingInDoc(mine, key, 'i1', 'pend-1')).toBe('appended');
    appendPendingPhoto(theirs, key, 'pend-1');
    expect(photosOf(mine, key)).toEqual(photosOf(theirs, key));
    expect(photosOf(theirs, key)).toEqual([{ key: '', pendingUpload: true, pendingId: 'pend-1', pendingKind: 'photo', mediaType: 'photo' }]);
  });
});

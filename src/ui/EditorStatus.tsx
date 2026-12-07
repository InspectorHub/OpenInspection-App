import { useState, useSyncExternalStore } from 'react';
import type { StackStatus } from '../app/offline-stack';
import type { ReadableStore } from '../app/stack-store';
import type { TimerPort } from '../collab/timers';
import type { QueueSplit } from '../offline/waiting';
import type { Db } from '../platform/db';
import type { Network } from '../platform/network';
import { useActionLatch } from './latch';
import { useQueueSplit, useWaitingMedia } from './use-waiting-count';
import { COLLAB_ISSUE_CHIP_TEXT, EDITS_NOT_SAVED_TEXT, SERVER_UNREACHABLE_CHIP_TEXT, SYNC_PAUSED_TEXT, UPDATE_REQUIRED_TITLE } from './worklist/copy';
import { useOnline } from './worklist/useOnline';

type Tone = 'bad' | 'watch' | 'muted';

const TONES: Record<Tone, string> = {
  bad: 'bg-ih-bad-bg text-ih-bad-fg',
  watch: 'bg-ih-watch-bg text-ih-watch-fg',
  muted: 'bg-ih-bg-muted text-ih-fg-2',
};

/**
 * The fixed line for the state, or null when all is well. Most serious first: edits not stored, an app version the server refuses,
 * sync paused, a sign-in the session needs, no connection, a server that does not answer, trouble with live collaboration, the queue.
 * No connection comes before the last two on purpose: with no link, "can't reach the server" and a failed live socket are
 * expected and add nothing, and the work list likewise hides the unreachable line while offline. The chip's short wording lives
 * next to the work list's longer lines in `worklist/copy`. The queue is split: rows still to go are "waiting", rows whose last
 * attempt failed are "needs attention", so a photo failing forever does not sit in "waiting" with no distinguishing signal.
 */
export function editorStatusLine(online: boolean | null, split: QueueSplit | null, status: Pick<StackStatus, 'auth' | 'editsNotSaved' | 'upgrade' | 'syncPaused' | 'serverUnreachable' | 'collabIssue'>): { text: string; tone: Tone } | null {
  const waiting = split?.waiting ?? 0;
  const attention = split?.needsAttention ?? 0;
  const parts: string[] = [];
  if (waiting > 0) parts.push(`${String(waiting)} waiting`);
  if (attention > 0) parts.push(attention === 1 ? '1 needs attention' : `${String(attention)} need attention`);
  const queue = parts.length === 0 ? null : `${parts.join(' · ')} on this device`;
  if (status.editsNotSaved) return { text: EDITS_NOT_SAVED_TEXT, tone: 'bad' };
  if (status.upgrade) return { text: UPDATE_REQUIRED_TITLE, tone: 'bad' };
  if (status.syncPaused) return { text: SYNC_PAUSED_TEXT, tone: 'watch' };
  if (status.auth) return { text: 'Sign in again', tone: 'watch' };
  if (online === false) return { text: queue === null ? 'Offline' : `Offline · ${queue}`, tone: 'muted' };
  if (status.serverUnreachable) return { text: SERVER_UNREACHABLE_CHIP_TEXT, tone: 'watch' };
  if (status.collabIssue) return { text: COLLAB_ISSUE_CHIP_TEXT, tone: 'watch' };
  if (queue !== null) return { text: queue, tone: 'watch' };
  return null;
}

export interface EditorStatusProps {
  db: Db;
  status: ReadableStore<StackStatus>;
  /** The inspection open now: its photos and clips still to upload are named on their own line. Without it only the device's queue is shown. */
  inspectionId?: string;
  /** Retries every failed upload on this device. Without it there is no Retry: the work list's panel is the only way. */
  onRetry?(): Promise<void>;
  /** Link state source. Without one the page's own online and offline events are used. */
  network?: Pick<Network, 'online' | 'onChange'> | undefined;
  timers?: TimerPort | undefined;
}

/** "1 photo waiting", "2 photos waiting · 1 video waiting", or null when nothing of this inspection is waiting. */
export function waitingMediaText(photos: number, videos: number): string | null {
  const parts: string[] = [];
  if (photos > 0) parts.push(photos === 1 ? '1 photo waiting' : `${String(photos)} photos waiting`);
  if (videos > 0) parts.push(videos === 1 ? '1 video waiting' : `${String(videos)} videos waiting`);
  return parts.length === 0 ? null : parts.join(' · ');
}

/**
 * A small, information-only chip for the editor header: offline, things waiting on this device, or a problem that needs the person. It
 * renders nothing when all is well. It is not a control (there is nothing to press here). The count is the whole device's
 * queue, read at the same pace as the work list's. The photos and clips of the inspection open now are named on their own
 * line beside it: a defect photo has no entry in the document, so this line is the only confirmation it was captured, and
 * it stays until the reconciler attaches the key and the row goes. That line is plain text, not a second live region: the
 * chip is the one status the screen reader announces.
 */
export function EditorStatus({ db, status, inspectionId, onRetry, network, timers }: EditorStatusProps) {
  const stackStatus = useSyncExternalStore(status.subscribe, status.get);
  const online = useOnline(network);
  const split = useQueueSplit(db, timers === undefined ? {} : { timers });
  const media = useWaitingMedia(db, inspectionId, timers === undefined ? {} : { timers });
  const line = editorStatusLine(online, split, stackStatus);
  const mediaText = media === null ? null : waitingMediaText(media.photos, media.videos);
  const [retrying, setRetrying] = useState(false);
  const latch = useActionLatch();
  const needsAttention = split?.needsAttention ?? 0;
  // The Retry is offered exactly when the queue line is showing: no state that outranks the queue, and something failed.
  const queueOutranked =
    stackStatus.editsNotSaved || stackStatus.upgrade || stackStatus.syncPaused || stackStatus.auth || (online !== false && (stackStatus.serverUnreachable || stackStatus.collabIssue));
  const showRetry = onRetry !== undefined && needsAttention > 0 && !queueOutranked;
  if (line === null && mediaText === null) return null;
  return (
    <>
      {line !== null && (
        <span role="status" className={`inline-flex max-w-[16rem] shrink-0 items-center rounded-ih-pill px-2 py-0.5 text-xs font-bold ${TONES[line.tone]}`}>
          {line.text}
        </span>
      )}
      {mediaText !== null && <span className={`inline-flex max-w-[16rem] shrink-0 items-center rounded-ih-pill px-2 py-0.5 text-xs font-bold ${TONES.watch}`}>{mediaText}</span>}
      {showRetry && (
        <button
          type="button"
          disabled={retrying}
          className="shrink-0 px-1 py-0.5 text-xs font-semibold underline disabled:opacity-50"
          onClick={() =>
            void latch(async () => {
              setRetrying(true);
              try {
                await onRetry();
              } catch {
                // The counts stay: the failed uploads are still there, and the person can try again.
              }
              setRetrying(false);
            })
          }
        >
          {retrying ? 'Retrying…' : 'Retry uploads'}
        </button>
      )}
    </>
  );
}

import * as Y from 'yjs';
import type { Doc } from 'yjs';
import type { Http } from '../auth/http';
import { safeClientHeaders } from '../auth/client-headers';
import { loadIdentity, writeDeviceState, type StoredIdentity } from '../auth/server-config';
import type { TokenManager } from '../auth/tokens';
import { CollabIssue, createCollabConnector, isValidInspectionId, resultsDocName, type CollabStatus, type NativeCollabConnector, type RestoreBackupNotice, type SocketFactory } from '../collab/connector';
import { deleteRestoreBackup, listRestoreBackups, readRestoreBackup } from '../collab/restore-backup';
import { SqlitePersistence } from '../collab/y-sqlite';
import { realTimers, type TimerPort } from '../collab/timers';
import { createApiClient } from '../field/api-client';
import { recordRejected } from '../field/item-tags-notice';
import { createItemTagSync } from '../field/item-tags-sync';
import type { PrefsStore } from '../field/prefs-store';
import { createPrefs } from '../field/resources-library';
import { createDeferredResolveVideo, type DeferredResolveVideo } from '../field/video-adapter';
import { createNativeUploader, type NativeUploader } from '../media/native-uploader';
import { createDefectResolver, createWithDoc, createPendingResolver, type WithDoc } from '../media/pending-doc';
import { MediaError } from '../media/errors';
import { createMediaReconciler, type MediaReconciler } from '../media/reconcile';
import { createMediaStore, type MediaStore } from '../media/store';
import { sweepOrphanFiles } from '../media/sweep';
import { sweepUploaderTempFiles } from '../media/uploader-temp';
import { createVideoStrategy, type ResolveVideo } from '../media/video';
import { createBlockedGuard } from '../offline/blocked';
import { createOtherAccountGuard } from '../offline/package-owner';
import { evaluateLock } from '../offline/lock';
import { loadLockState } from '../offline/lock-state';
import type { AppStatePort } from '../offline/lock-monitor';
import { enqueue, OutboxError, type Account, type OutboxRow } from '../offline/outbox';
import { resumePurges } from '../offline/purge';
import { decideReconcile, type ReconcilePlan } from '../offline/reconcile-decision';
import { executeReconcilePlan } from '../offline/reconcile-execute';
import { createReconciler, isReconcileUnsupported, type ReconcileOutcome, type ReconcileReason, type Reconciler } from '../offline/reconciler';
import { createReplayer, type Replayer } from '../offline/replay';
import type { CommandRegistry } from '../offline/registry';
import { discardMedia, discardOutboxRow, listUnattributableOutbox, removeFromDevice, type UserActionDeps } from '../offline/user-actions';
import { createSessionProbe, createVisibleClient } from '../offline/visible-client';
import { createWorkPackageRefresher, type WorkPackageRefresher } from '../offline/work-package';
import type { Clock } from '../platform/clock';
import type { Db } from '../platform/db';
import type { Files } from '../platform/files';
import type { Network } from '../platform/network';
import type { UploaderPluginLike } from '../platform/uploader';
import { createDiagnosticRing } from './diagnostics';
import { createRefreshAfterReplay } from './refresh-after-replay';
import { createStore, type ReadableStore } from './stack-store';
import { observeServerContact } from './server-reach';
import type { TimingCode } from './timings';

/** The orphan and temp-file sweeps run at most this often, however many times a stack is built. */
export const SWEEP_MIN_INTERVAL_MS = 6 * 3_600_000;
/** The `device_state` key that remembers when the orphan-file sweep last completed. */
export const SWEEP_KEY = 'media_sweep_at';
/** The key of the uploader temp-copy sweep. Apart from the orphan sweep, because that one is skipped while a row says `uploading` (after a crash one always does). */
export const TEMP_SWEEP_KEY = 'media_temp_sweep_at';
/** A sweep that has not answered by then is abandoned (its result ignored) and the start sequence goes on without it. */
export const SWEEP_TIMEOUT_MS = 10_000;
/** The first replay run found the shared lease held by someone else: wait this long, then ask again. */
export const LAUNCH_LEASE_WAIT_MS = 2_500;
/** How many times the start sequence waits for the lease before it goes on anyway. */
export const LAUNCH_LEASE_MAX_WAITS = 5;
/** With `deferLaunchUntilPainted`: the longest the start sequence waits for the work list's first paint before it goes on anyway. */
export const LAUNCH_PAINT_CAP_MS = 3_000;

/** What the interface can show about the offline machinery. Booleans and fixed codes only. */
export interface StackStatus {
  /** A flow was refused by the server's sign-in check: the person must sign in again. Cleared by the next accepted token. */
  auth: boolean;
  /** The latest contact with the server got no answer (no connection, or none in time) while nothing was refused. Cleared by the next answer. */
  serverUnreachable: boolean;
  /** The server answered but sync cannot go on (an unusable answer to the token request), or this device's own storage failed. Never both this and `serverUnreachable`. Cleared by the next real success or an unlock. */
  syncPaused: boolean;
  /** The server refuses this app version. Stays until the stack ends (the app has to be updated). */
  upgrade: boolean;
  /** A document could not be stored: the person must be told their edits are not being saved. Sticky until the stack ends. */
  editsNotSaved: boolean;
  /** The collaboration itself failed (a socket that would not open, a frame or callback that broke); the stored document is fine. Cleared by the next synced document. */
  collabIssue: boolean;
  /** The status code of the latest reconcile outcome (`never` before the first). */
  reconcile: ReconcileOutcome['status'];
}

/** Fixed codes the stack reports about failures it swallowed. Never an error object, an id, a path or a url. */
export type StackDiagnostic = 'replay_error' | 'refresh_error' | 'reconcile_error' | 'uploader_error' | 'media_error' | 'collab_error' | 'doc_error' | 'proof_error' | 'sweep_failed' | 'sweep_timeout' | 'tags_error' | 'start_failed' | 'factory_failed';

export type EditorEvent = { kind: 'purging' | 'quarantined' | 'unquarantined'; inspectionId: string };

/** What the editor (Task 9) supplies. Without it nothing is open in an editor and no live document is available. */
export interface EditorPorts {
  /** True while the editor has the inspection open. Defaults to "the connector holds a live connection for it". */
  isOpenInEditor?(inspectionId: string): boolean | Promise<boolean>;
  /** The live document of the open inspection, or null when the host cannot hand it out (the photo step then waits: `DOC_BUSY`). */
  liveDoc?(inspectionId: string): Doc | null;
}

/** Both grey lines off: nothing is known to be wrong with the server contact. */
const NO_GREY_LINE = { serverUnreachable: false, syncPaused: false } as const;

export interface OfflineStackDeps {
  db: Db;
  files: Files;
  /** The authenticated wrapper: pinned origin, no redirects. */
  http: Http;
  tokens: Pick<TokenManager, 'getAccessToken' | 'checkSession'>;
  /** The stored, canonical server origin. */
  origin: string;
  /** The stored identity this stack was built for. Every flow re-reads the stored identity and stops acting when it differs. */
  identity: StoredIdentity;
  /** `X-Client-*` headers; anything else is dropped. */
  clientHeaders: Record<string, string>;
  clock: Clock;
  network: Network;
  appState?: AppStatePort;
  uploaderPlugin: UploaderPluginLike;
  openSocket: SocketFactory;
  allowInsecureHttp?: boolean;
  timers?: TimerPort;
  /** Calls the listener when the device goes from locked to unlocked (`createUnlockEmitter`). */
  onUnlocked?: (listener: () => void) => () => void;
  /** Calls the listener after the server accepted this device (`AppServices.onTokenVerified`). */
  onTokenVerified?: (listener: () => void) => () => void;
  /** True when locked, expired, clock-locked or revoked. Defaults to the stored lock state, read without writing; a throw counts as locked. */
  isLocked?: () => boolean | Promise<boolean>;
  registry?: CommandRegistry;
  editor?: EditorPorts;
  /**
   * The document step for clips, when the caller supplies one directly (tests). Omitted: the stack builds a deferred
   * step (`field/video-adapter.ts`) that answers `missing` — file and row kept, asked again later — until the editor
   * binds the real one through `OfflineStack.resolveVideo`.
   */
  resolveVideo?: ResolveVideo;
  /** Every status the connector reports, after the stack has taken what it needs from it. */
  onCollabStatus?: (inspectionId: string, status: CollabStatus) => void;
  onDiagnostic?: (code: StackDiagnostic) => void;
  /** A measured duration, under a fixed code. Never receives anything else. A throw is ignored. */
  onTiming?: (code: TimingCode, ms: number) => void;
  /**
   * Holds the start sequence (the sweeps, the first replay, the reconcile, the refresher) back until the work list has painted
   * its first snapshot (`markListPainted`) or `LAUNCH_PAINT_CAP_MS` has passed, so the list's own reads do not queue behind them
   * on the single database connection. Only the moment the sequence begins moves; its order and what it does are unchanged.
   */
  deferLaunchUntilPainted?: boolean;
  /**
   * True while the server speaks an older contract than this app needs. Every flow that talks to the server (replay, refresh,
   * reconcile, uploads, collaboration) then behaves as if the device were locked, and resumes by itself when this turns false;
   * everything that only touches the device (the outbox, the media store, the documents, the user actions) is unaffected.
   * Omitted: never too old. An unknown answer must be reported as false.
   */
  serverTooOld?: ReadableStore<boolean>;
  /**
   * Looks at the server's contract: asked when the start sequence begins, and only while the device is online (a request to find
   * out is never made offline), and again on the offline-to-online edge while `compatKnown()` says no answer has arrived yet
   * (one look at a time, no polling). The replay, reconcile and refresh wait for the first look (a bounded time); the sweeps
   * do not, and the media uploader starts when both are done. Anything it throws or rejects is ignored.
   */
  beforeLaunch?: () => Promise<void>;
  /** True once a compat answer for this server has been received. Without it the online edge asks for nothing. */
  compatKnown?: () => boolean;
  /**
   * Whether the server is known to have the check for removed inspections: false skips that check before any request (see
   * `ReconcileDeps.reconcileSupported`). True or null runs it.
   */
  reconcileSupported?: () => boolean | null;
  /** The check for removed inspections was refused as unsupported by the server itself (it has no such route). */
  onReconcileUnsupported?: () => void;
  /** Test knobs for the shared lease and the jitter. */
  tuning?: { random?: () => number; leaseTtlMs?: number; newToken?: () => string };
}

export interface ReconcilerHandle {
  trigger(reason: ReconcileReason): void;
  onNeedsReconcile(inspectionId: string): void;
  readonly last: ReconcileOutcome;
  /** Settles when no reconcile flow is running or queued. Optional only so test doubles need not supply it; the real stack always does. */
  idle?(): Promise<void>;
}

export interface BoundUserActions {
  removeFromDevice: (inspectionId: string, options: Parameters<typeof removeFromDevice>[2]) => ReturnType<typeof removeFromDevice>;
  discardMedia: (pendingId: string, options: { confirmed: true }) => ReturnType<typeof discardMedia>;
  discardOutboxRow: (idempotencyKey: string, options: { confirmed: true }) => ReturnType<typeof discardOutboxRow>;
  listUnattributableOutbox: () => Promise<Awaited<ReturnType<typeof listUnattributableOutbox>>>;
}

export type RestoreBackupOutcome =
  | { ok: true }
  | {
      ok: false;
      /** `missing`: no copy was saved for this inspection. `not-stored`: the copy could not be confirmed in the stored rows, so it was kept for another try. `blocked`: the inspection is being removed. `failed`: anything else. */
      reason: 'missing' | 'not-stored' | 'blocked' | 'failed';
    };

export interface OfflineStack {
  readonly db: Db;
  /** The account this stack works for. */
  readonly account: Account;
  readonly status: ReadableStore<StackStatus>;
  /**
   * Copies a version restore set aside, one per inspection, that the person has not dealt with yet. A copy the
   * person restores or discards leaves the list; a copy saved before this stack started is loaded into it at start,
   * so the notice survives an app restart.
   */
  readonly restoreNotices: ReadableStore<readonly RestoreBackupNotice[]>;
  /**
   * Puts a set-aside copy back into the inspection's document: the ratings, notes and defects the restore dropped
   * merge back in, and the copy is deleted once its content is confirmed in the stored rows. The media reconciler is
   * then asked to look again, so the pending photo entries that came back get their uploaded photos attached.
   */
  restoreBackup(inspectionId: string): Promise<RestoreBackupOutcome>;
  /**
   * Deletes a set-aside copy the person chose not to restore. True when the copy is gone (or there never was one);
   * false when the row could not be deleted, in which case the notice stays.
   */
  discardRestoreBackup(inspectionId: string): Promise<boolean>;
  readonly replayer: Replayer;
  readonly refresher: WorkPackageRefresher;
  readonly reconciler: ReconcilerHandle;
  readonly mediaReconciler: MediaReconciler;
  readonly uploader: NativeUploader;
  readonly store: MediaStore;
  /** Runs a function against the results document of an inspection, live or short-lived; rejects with `BLOCKED` for a blocked inspection. */
  readonly withDoc: WithDoc;
  /** The collaboration connector. Connections opened through it are destroyed when the stack stops. */
  readonly connector: NativeCollabConnector;
  readonly userActions: BoundUserActions;
  /** The company's editor preferences as this device holds them, and the sender of a change made offline (`field/prefs-store.ts`). */
  readonly prefs: PrefsStore;
  /**
   * The deferred document step for clips the media reconciler was built with. The editor screen hands it to the local
   * data source, which binds the real step (the one that can tell a finalized clip from a kept local copy); until
   * then it answers `missing`, so no clip file or row is deleted. Optional only so test doubles need not supply it;
   * the real stack always does.
   */
  readonly resolveVideo?: DeferredResolveVideo;
  /** True while the server speaks an older contract than this app needs. For the data source and the api client of the editor. */
  serverTooOld(): boolean;
  /** The answer every flow that talks to the server is given: locked, stopped, or the server too old. */
  syncBlocked(): Promise<boolean>;
  /** True when the offline lock holds or the stack has stopped; the server being too old is NOT in it (`serverTooOld`). */
  locked(): Promise<boolean>;
  /** Queues one write for this account and wakes the replayer. Rejects like `enqueue`, and after `stop()`. */
  enqueue(op: string, input: unknown): Promise<OutboxRow>;
  /**
   * The plan the latest reconcile decision returned, exactly that object (it is frozen and branded: never copy it), or
   * null when the latest decision made none. Pass it as `plan` to `userActions.removeFromDevice`.
   */
  lastPlan(): ReconcilePlan | null;
  /** The latest fixed diagnostic codes this stack reported, oldest first (a small ring). Codes only: never an id, a path or a url. */
  recentDiagnostics(): readonly StackDiagnostic[];
  /** The editor's side of the purge and the quarantine: it must unmount the inspection on `purging` and `quarantined`. */
  onEditorEvent(listener: (event: EditorEvent) => void): () => void;
  /** The work list painted its first snapshot: lets a deferred start sequence begin. Idempotent; harmless after `stop()`. */
  markListPainted(): void;
  /** Idempotent. Does nothing while the device is locked; the first unlock starts it. */
  start(): void;
  /** Terminal and idempotent. Stops every flow, removes every listener and timer, destroys open connections. */
  stop(): Promise<void>;
  /** Settles when the start sequence has launched everything it is going to (or found the stack stopped or locked). */
  settled(): Promise<void>;
  /** Settles when no replay, refresh, reconcile or media run is in progress or queued. */
  idle(): Promise<void>;
  isStopped(): boolean;
}

const CLIENT_HEADER = /^x-client-/i;

function clientHeadersOnly(headers: Record<string, string>): Record<string, string> {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(safeClientHeaders(headers))) if (CLIENT_HEADER.test(name.trim())) kept[name] = value;
  return kept;
}

function parseSweepAt(value: string | undefined): number | null {
  if (value === undefined || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * Builds the whole offline machinery for ONE signed-in session (one origin, one account) from real adapters supplied
 * through `deps`: the outbox replayer, the work-package refresher, the reconcile pipeline, the media store, uploader and
 * reconciler, the collaboration connector, and the user actions. One blocked guard is created here and handed to every
 * module that requires it; one clock, one lock check and one lease name are shared.
 *
 * Nothing runs at construction (no request, no timer, no listener). `start()` starts the flows in this order:
 *  1. the sweeps (orphan files, uploader temp copies) run at once but hold nothing up: after `SWEEP_TIMEOUT_MS` a sweep that has
 *     not answered is abandoned. The media uploader/reconciler (own table, no lease) starts when they are done or abandoned;
 *  2. the replayer, and WAIT for its first run, also when that run was turned away by the lease (a bounded number of retries):
 *     local writes reach the server before anything else decides about them;
 *  3. the reconciler (finishes stopped purges, then asks the server what is still visible), and wait for its first flow. No
 *     trigger reaches it before this point: an accepted token or a refused write cannot start a flow ahead of the replayer;
 *  4. the refresher. A successful refresh triggers the reconciler again (`refresh`).
 * Replay, reconcile and refresh share the `sync` lease, so they never overlap; a flow that finds it held asks again soon.
 *
 * Fail-closed: the account is re-read from the stored identity on every use and a different one means "no account"; a
 * lock check that throws means locked; `stop()` is terminal, and every flow's lock check answers "locked" from then on.
 */
export function createOfflineStack(deps: OfflineStackDeps): OfflineStack {
  const { db, files, origin, clock, network, appState } = deps;
  const bound: Account = { tenantId: deps.identity.tenantId, userId: deps.identity.userId };
  const clientHeaders = clientHeadersOnly(deps.clientHeaders);
  const insecure = deps.allowInsecureHttp === undefined ? {} : { allowInsecureHttp: deps.allowInsecureHttp };
  const lease = { ...(deps.tuning?.leaseTtlMs === undefined ? {} : { leaseTtlMs: deps.tuning.leaseTtlMs }), ...(deps.tuning?.newToken === undefined ? {} : { newToken: deps.tuning.newToken }) };
  const random = deps.tuning?.random === undefined ? {} : { random: deps.tuning.random };
  const timers = deps.timers === undefined ? {} : { timers: deps.timers };
  const registry = deps.registry === undefined ? {} : { registry: deps.registry };
  // Flows resume on an unlock, and also when a server that was too old stops being so.
  const resumeListeners = new Set<() => void>();
  const subscribeUnlocked = (listener: () => void): (() => void) => {
    const off = deps.onUnlocked?.(listener) ?? (() => undefined);
    resumeListeners.add(listener);
    return () => {
      off();
      resumeListeners.delete(listener);
    };
  };

  let stopped = false;
  let started = false;
  let launched = false;
  /** Set right after `reconcile.start()`. Before it no trigger may reach the reconciler: its first flow must follow the first replay. */
  let reconcileStarted = false;
  /**
   * Set right after `media.start()`, which launch holds back until the contract look and the sweeps are done.
   * Before it no wake may reach the media reconciler either: its `trigger` does not check whether it has
   * started, so an early wake (an editor opening, a photo stored, a backup restored) would start pending
   * uploads before the server is known to be new enough and before the temp sweep has run. A held-back
   * missing-recheck is not lost either: it is remembered in `pendingMissingRecheck` and performed as soon
   * as media starts, because a run that already happened before startup (a manual retry) may have put a
   * clip in the missing backoff that the first startup run would otherwise respect.
   */
  let mediaStarted = false;
  /** A resolver bound before media startup asked for the missing backoff to be forgotten; do it at startup. */
  let pendingMissingRecheck = false;
  let painted = false;
  let markPainted: () => void = () => undefined;
  const listPainted = new Promise<void>((resolve) => {
    markPainted = () => {
      painted = true;
      resolve();
    };
  });
  let chain: Promise<void> = Promise.resolve();
  let latestPlan: ReconcilePlan | null = null;
  let stopping: Promise<void> | null = null;
  const teardown: (() => void)[] = [];
  const timerPort = deps.timers ?? realTimers;
  /** The waits of the start sequence: `stop()` ends every one of them. */
  const releases = new Set<() => void>();
  const diagnosticRing = createDiagnosticRing<StackDiagnostic>();
  const handles = new Set<{ destroy(): void }>();
  const editorListeners = new Set<(event: EditorEvent) => void>();
  const status = createStore<StackStatus>({ auth: false, serverUnreachable: false, syncPaused: false, upgrade: false, editsNotSaved: false, collabIssue: false, reconcile: 'never' });
  /**
   * Copies a version restore set aside that the person has not dealt with yet. The list is the whole value, replaced
   * on every change, so a removal cannot leave a stale entry behind (a `patch` merge would).
   */
  const restoreNoticesState = createStore<{ list: readonly RestoreBackupNotice[] }>({ list: [] });
  const restoreNotices: ReadableStore<readonly RestoreBackupNotice[]> = {
    get: () => restoreNoticesState.get().list,
    subscribe: (listener) => restoreNoticesState.subscribe(listener),
  };
  function noteRestoreBackup(notice: RestoreBackupNotice): void {
    if (stopped) return;
    const list = restoreNoticesState.get().list.filter((n) => n.inspectionId !== notice.inspectionId);
    restoreNoticesState.patch({ list: [...list, notice] });
  }
  function unnoteRestoreBackup(inspectionId: string): void {
    const list = restoreNoticesState.get().list.filter((n) => n.inspectionId !== inspectionId);
    if (list.length !== restoreNoticesState.get().list.length) restoreNoticesState.patch({ list });
  }
  /** Copies saved before this stack started, so the notice survives an app restart. Best-effort: a failed read leaves the rows for the next start. */
  async function loadRestoreNotices(): Promise<void> {
    if (stopped) return;
    try {
      const saved = await listRestoreBackups(db);
      if (stopped) return;
      restoreNoticesState.patch({
        list: saved
          .filter((backup) => backup.docName.startsWith('results-'))
          .map((backup) => ({ inspectionId: backup.docName.slice('results-'.length), backedUpAt: backup.createdAt })),
      });
    } catch {
      report('collab_error')();
    }
  }
  // Every server contact reports whether the server answered, so a refused connection is told apart from a refused sign-in.
  const { http, tokens } = observeServerContact(deps.http, deps.tokens, { reached: () => status.patch(NO_GREY_LINE), unreachable: () => status.patch({ serverUnreachable: true, syncPaused: false }), paused: () => status.patch({ serverUnreachable: false, syncPaused: true }) });

  function report(code: StackDiagnostic): () => void {
    return () => {
      diagnosticRing.push(code);
      try {
        deps.onDiagnostic?.(code);
      } catch {
        // A failing reporter must not change what the stack does.
      }
    };
  }

  // The lock: the stored state, read without writing. Anything that cannot be read is locked.
  const isLocked = deps.isLocked ?? (async (): Promise<boolean> => evaluateLock(await loadLockState(db), clock.now()).locked);
  async function lockedNow(): Promise<boolean> {
    try {
      return (await isLocked()) !== false;
    } catch {
      return true;
    }
  }

  // What every flow is handed as its lock check: the real one, and "locked" for good once the stack has stopped, so nothing that
  // was waiting for an answer (a ticket, a destination url) can start work after the session ended.
  const stackLocked = async (): Promise<boolean> => stopped || (await isLocked()) !== false;
  // What the flows that talk to the server are handed: the same answer, and also "locked" while the server is too old.
  // Local work (the user actions, the purge, the documents) keeps `stackLocked`: it needs no server.
  // A native upload that is already in flight when the server turns out to be too old is not cancelled: the platform owns it and
  // it finishes or fails on its own; what stops is every request that would START after the answer.
  const syncBlocked = async (): Promise<boolean> => (await stackLocked()) || deps.serverTooOld?.get() === true;

  // The account: the stored identity, and only while it is the one this stack was built for.
  async function account(): Promise<Account | null> {
    if (stopped) return null;
    const stored = await loadIdentity(db);
    return stored !== null && stored.tenantId === bound.tenantId && stored.userId === bound.userId ? bound : null;
  }

  // ONE guard for every module that asks for one.
  const isBlocked = createBlockedGuard(db);

  const connector = createCollabConnector({
    db,
    http,
    tokens,
    network,
    origin,
    ...insecure,
    isLocked: syncBlocked,
    openSocket: deps.openSocket,
    ...timers,
    ...random,
    clock,
    isBlocked,
    // Only a failure to store the document means "your edits are not being saved". The collaboration failing (a socket, a
    // frame, a callback) is a separate, non-sticky signal: the document on the device is intact.
    onError: (error) => {
      if (error instanceof CollabIssue) status.patch({ collabIssue: true });
      else status.patch({ editsNotSaved: true });
      report('collab_error')();
    },
    onProofError: report('proof_error'),
    onRestoreBackup: (notice) => noteRestoreBackup(notice),
    // The editor's notice resolved the same loss through the connector: the banner goes with it.
    onRestoreBackupCleared: (inspectionId) => unnoteRestoreBackup(inspectionId),
    onStatus: (inspectionId, collabStatus) => {
      if (collabStatus === 'storage_failed') status.patch({ editsNotSaved: true });
      else if (collabStatus === 'synced') status.patch({ collabIssue: false });
      else if (collabStatus === 'signed_out' || collabStatus === 'auth_rejected') status.patch({ auth: true });
      else if (collabStatus === 'upgrade_required') status.patch({ upgrade: true });
      deps.onCollabStatus?.(inspectionId, collabStatus);
    },
  });

  const deferredResolveVideo = createDeferredResolveVideo();
  if (deps.resolveVideo !== undefined) deferredResolveVideo.bind(deps.resolveVideo);
  let mediaReconciler: MediaReconciler | null = null;
  let reconcilerCore: Reconciler | null = null;

  const store = createMediaStore({
    db,
    files,
    isBlocked,
    onStored: () => {
      if (mediaStarted) mediaReconciler?.recheckMissing();
    },
  });
  const uploader = createNativeUploader({
    store,
    http,
    tokens,
    plugin: deps.uploaderPlugin,
    origin,
    ...insecure,
    isLocked: syncBlocked,
    clientHeaders,
    clock,
    ...timers,
    ...random,
    video: createVideoStrategy(),
    onRetry: () => {
      if (mediaStarted) mediaReconciler?.trigger();
    },
    onError: report('uploader_error'),
    isBlocked,
  });
  const withDoc = createWithDoc({
    db,
    docs: { isOpen: (inspectionId) => connector.isOpen(inspectionId), liveDoc: (inspectionId) => deps.editor?.liveDoc?.(inspectionId) ?? null },
    isBlocked,
    ...timers,
    onError: report('doc_error'),
  });
  const media = createMediaReconciler({
    store,
    uploader,
    resolvePending: createPendingResolver({ withDoc }),
    resolveDefectPhoto: createDefectResolver({ withDoc }),
    isOtherAccount: createOtherAccountGuard(db, account),
    resolveVideo: deferredResolveVideo.resolveVideo,
    isLocked: syncBlocked,
    onUnlocked: subscribeUnlocked,
    network,
    ...(appState === undefined ? {} : { appState }),
    clock,
    isBlocked,
    ...timers,
    ...random,
    onError: report('media_error'),
    onHalt: (code) => {
      if (code === 'AUTH') status.patch({ auth: true });
      else if (code === 'UPGRADE') status.patch({ upgrade: true });
    },
  });
  mediaReconciler = media;

  const replay = createReplayer({
    db,
    http,
    tokens,
    origin,
    ...registry,
    clientHeaders,
    ...insecure,
    account,
    isLocked: syncBlocked,
    onUnlocked: subscribeUnlocked,
    network,
    ...(appState === undefined ? {} : { appState }),
    clock,
    ...timers,
    ...random,
    ...lease,
    onNeedsReconcile: (inspectionId) => {
      // Before the reconciler has started, its first flow (which follows the first replay) covers this write.
      if (reconcileStarted) reconcilerCore?.onNeedsReconcile(inspectionId);
    },
    // What the server holds changed: the cached copy the editor reads is refreshed, for those inspections only.
    onInspectionsSent: (inspectionIds) => {
      // Until the start sequence has launched the refresher, its own full refresh follows the first replay and covers these.
      if (!refresherLaunched) return;
      const pending = refreshAfterReplay(inspectionIds);
      afterReplay.add(pending);
      void pending.finally(() => afterReplay.delete(pending));
    },
    isBlocked,
    onHalt: (reason) => {
      if (reason === 'auth') status.patch({ auth: true });
      else if (reason === 'upgrade') status.patch({ upgrade: true });
    },
    onError: report('replay_error'),
  });

  let refresherLaunched = false;
  const afterReplay = new Set<Promise<void>>();
  const refreshAfterReplay = createRefreshAfterReplay({ refresher: { refreshInspection: (id) => refresher.refreshInspection(id) }, settle: async () => {
      await refresher.idle();
      await reconcile.idle();
    }, isStopped: () => stopped });

  const refresher = createWorkPackageRefresher({
    db,
    http,
    tokens,
    origin,
    clientHeaders,
    ...insecure,
    account,
    isLocked: syncBlocked,
    onUnlocked: subscribeUnlocked,
    network,
    ...(appState === undefined ? {} : { appState }),
    clock,
    ...timers,
    ...random,
    ...lease,
    onHalt: (reason) => {
      if (reason === 'auth') status.patch({ auth: true });
      else status.patch({ upgrade: true });
    },
    onSummary: (summary) => {
      // A run that did its work (not halted, not turned away by another flow) may have changed what the server shows.
      if (summary.halted === null && !summary.leaseBusy) triggerReconcile('refresh');
    },
    onError: report('refresh_error'),
  });

  // The editor's side of the purge and the quarantine, and the purge's own dependencies.
  const emitEditor = (event: EditorEvent): void => {
    for (const listener of [...editorListeners]) {
      try {
        listener(event);
      } catch {
        // A failing listener must not change the purge or the quarantine.
      }
    }
  };
  const purgeDeps = {
    db,
    files,
    connector,
    uploader,
    isBlocked,
    isOpenInEditor: (inspectionId: string): boolean | Promise<boolean> => (deps.editor?.isOpenInEditor ? deps.editor.isOpenInEditor(inspectionId) : connector.isOpen(inspectionId)),
    onPurging: (inspectionId: string): void => emitEditor({ kind: 'purging', inspectionId }),
    ...registry,
  };
  const executeDeps = {
    ...purgeDeps,
    clock,
    account,
    isLocked: stackLocked,
    onQuarantined: (inspectionId: string): void => emitEditor({ kind: 'quarantined', inspectionId }),
    onUnquarantined: (inspectionId: string): void => {
      emitEditor({ kind: 'unquarantined', inspectionId });
      if (mediaStarted) media.trigger();
      replay.trigger();
    },
    ...lease,
  };
  const visible = createVisibleClient({ http, tokens, origin, ...insecure, clientHeaders });
  const session = createSessionProbe({ http, tokens, origin, ...insecure });

  const reconcile = createReconciler({
    decide: async () => {
      const result = await decideReconcile({ db, clock, account, isLocked: syncBlocked, visible, session, ...registry, ...lease, ...(deps.reconcileSupported === undefined ? {} : { reconcileSupported: deps.reconcileSupported }) });
      // Only the newest decision's plan is kept: an older plan must not outlive the answer that replaced it, nor the stack.
      latestPlan = result.kind === 'plan' && !stopped ? result : null;
      return result;
    },
    execute: (plan) => executeReconcilePlan(executeDeps, plan),
    resumePurges: () => resumePurges({ ...purgeDeps, clock, account, isLocked: stackLocked, ...lease }),
    isLocked: syncBlocked,
    onUnlocked: subscribeUnlocked,
    network,
    ...(appState === undefined ? {} : { appState }),
    clock,
    ...timers,
    ...random,
    onOutcome: (outcome) => {
      if (isReconcileUnsupported(outcome)) {
        try {
          deps.onReconcileUnsupported?.();
        } catch {
          // A failing reporter changes nothing about the outcome.
        }
      }
      status.patch({
        reconcile: outcome.status,
        ...(outcome.status === 'auth' ? { auth: true } : {}),
        ...(outcome.status === 'halt' && outcome.reason === 'upgrade_required' ? { upgrade: true } : {}),
      });
    },
    onError: report('reconcile_error'),
  });
  reconcilerCore = reconcile;

  // User actions refuse once the stack has stopped, in addition to the real lock.
  const actionDeps: UserActionDeps = { ...purgeDeps, clock, account, isLocked: stackLocked, ...lease };
  const userActions: BoundUserActions = {
    removeFromDevice: (inspectionId, options) => removeFromDevice(actionDeps, inspectionId, options),
    discardMedia: (pendingId, options) => discardMedia(actionDeps, pendingId, options),
    discardOutboxRow: (idempotencyKey, options) => discardOutboxRow(actionDeps, idempotencyKey, options),
    listUnattributableOutbox: async () => {
      const who = await account();
      return who === null ? { rows: [], foreign: 0 } : listUnattributableOutbox(db, who);
    },
  };

  // The tags a person put on checklist items are kept on the device as rows with a state, not in the outbox (`item-tags-sync.ts`),
  // and this is what sends them when no editor is open. It follows the replayer's triggers and gates: it starts after the first
  // replay, runs again on the network returning, the app coming to the front, an unlock (or a server that was too old no longer
  // being so) and a confirmed sign-in, and sends nothing while the stack has stopped, the device is locked or the server too old
  // (the api client's gate and `syncBlocked`), the account is not the stored one (signed out, data cleared), or the device is
  // offline. An inspection that is blocked (being removed) is skipped row by row. Runs one at a time; a trigger during a run
  // makes one more run after it. A failure here is reported and changes nothing else.
  let tagsOnline = false;
  const tagSync = createItemTagSync({
    api: createApiClient({
      http,
      tokens,
      origin,
      clientHeaders,
      gate: async () => !(await stackLocked()),
      serverTooOld: () => deps.serverTooOld?.get() === true,
    }),
    db,
    account: bound,
    isOnline: () => tagsOnline,
    isBlocked,
    now: () => clock.now(),
    // No editor is here to say so: the count is kept until the next editor open tells the person (`item-tags-notice.ts`).
    onRejected: (count) => {
      void recordRejected(db, bound, count).catch(report('tags_error'));
    },
  });
  // The company's editor preferences: a change made without a connection is sent by the same triggers, in the same run.
  let linkOnline = false;
  let linkStamp = 0; // bumped by every network event, so a slow first answer cannot overwrite a newer one
  const prefsStore = createPrefs({
    api: createApiClient({
      http,
      tokens,
      origin,
      clientHeaders,
      gate: async () => !(await stackLocked()),
      serverTooOld: () => deps.serverTooOld?.get() === true,
    }),
    db,
    account: bound,
    isOnline: () => linkOnline,
  });
  let tagsStarted = false;
  let tagRun: Promise<void> | null = null;
  let tagAgain = false;

  async function flushTagsOnce(): Promise<void> {
    try {
      if (stopped || (await syncBlocked())) return;
      if ((await account()) === null) return;
      tagsOnline = await network.online().catch(() => false);
      if (!tagsOnline) return;
      linkOnline = true;
      try {
        await tagSync.flush();
      } catch {
        report('tags_error')();
      }
      // The waiting preference change is sent whether or not the tag flush succeeded: neither blocks the other.
      try {
        await prefsStore.flush();
      } catch {
        report('tags_error')();
      }
    } catch {
      report('tags_error')();
    }
  }

  function triggerTags(): void {
    if (stopped || !tagsStarted) return;
    if (tagRun !== null) {
      tagAgain = true;
      return;
    }
    const run = (async (): Promise<void> => {
      do {
        tagAgain = false;
        await flushTagsOnce();
      } while (tagAgain && !stopped);
    })().finally(() => {
      tagRun = null;
    });
    tagRun = run;
  }

  function tagsIdle(): Promise<void> {
    return tagRun ?? Promise.resolve();
  }

  /** Called once by the start sequence, after the first replay. */
  function startTags(): void {
    if (stopped || tagsStarted) return;
    tagsStarted = true;
    // The preferences' link flag follows the network from here on (before the start nothing listens or asks).
    const asked = linkStamp;
    void network.online().then(
      (online) => {
        if (linkStamp === asked) linkOnline = online;
      },
      () => undefined,
    );
    teardown.push(
      network.onChange((online) => {
        linkStamp += 1;
        linkOnline = online;
        if (online) triggerTags();
      }),
    );
    if (appState) {
      teardown.push(
        appState.onChange((active) => {
          if (active) triggerTags();
        }),
      );
    }
    teardown.push(subscribeUnlocked(triggerTags));
    triggerTags();
  }

  const trackedConnector: NativeCollabConnector = {
    ...connector,
    connect: (inspectionId, opts) => {
      if (stopped) throw new Error('The offline stack has stopped');
      const handle = connector.connect(inspectionId, opts);
      // The caller's own destroy() ends the tracking: the set holds only what stop() still has to close.
      const tracked: typeof handle = {
        get doc() {
          return handle.doc;
        },
        persistenceSynced: handle.persistenceSynced,
        synced: () => handle.synced(),
        // #478 — the editor's recovery notice reads the latest discard live through this (field-ui's
        // useResultsDoc snapshots `discarded()` on every change publish). Without the forward the notice
        // never shows in the editor, even though the banner does: the tracked handle is the only handle
        // the editor ever sees.
        discarded: () => handle.discarded?.(),
        destroy: () => {
          handles.delete(tracked);
          handle.destroy();
        },
      };
      handles.add(tracked);
      return tracked;
    },
  };

  /** Every reconcile trigger of the stack goes through here: none reaches the reconciler before its first flow has been started. */
  function triggerReconcile(reason: ReconcileReason): void {
    if (reconcileStarted) reconcile.trigger(reason);
  }

  /** A pause that `stop()` ends early. */
  function pause(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let handle: unknown = null;
      const release = (): void => {
        timerPort.clearTimeout(handle);
        releases.delete(release);
        resolve();
      };
      try {
        handle = timerPort.setTimeout(release, ms);
      } catch {
        resolve();
        return;
      }
      releases.add(release);
    });
  }

  async function stampDue(key: string, now: number): Promise<boolean> {
    let last: number | null = null;
    try {
      last = parseSweepAt((await db.query<{ value: string }>('SELECT value FROM device_state WHERE key = ?', [key]))[0]?.value);
    } catch {
      report('sweep_failed')();
    }
    // A stamp in the future is a clock that was set back: it proves nothing, so the sweep runs.
    return !(last !== null && last <= now && now - last < SWEEP_MIN_INTERVAL_MS);
  }

  async function writeStamp(key: string, now: number): Promise<void> {
    try {
      await writeDeviceState(db, key, String(Math.trunc(now)));
    } catch {
      report('sweep_failed')();
    }
  }

  /**
   * The sweeps, each at most once per `SWEEP_MIN_INTERVAL_MS` however often a stack is built. Each has its own stamp: the temp
   * sweep is skipped while a row says `uploading` (after a crash one does), which must not make the orphan sweep repeat.
   * `live()` turns false when the stack stops or the sweep is abandoned; a sweep that is no longer live writes nothing.
   */
  async function sweepOnce(live: () => boolean): Promise<void> {
    const now = clock.now();
    if (await stampDue(SWEEP_KEY, now)) {
      let complete = true;
      try {
        await sweepOrphanFiles({ db, files, clock });
      } catch {
        complete = false;
        report('sweep_failed')();
      }
      if (complete && live()) await writeStamp(SWEEP_KEY, now);
    }
    if (!live()) return;
    if (await stampDue(TEMP_SWEEP_KEY, now)) {
      let complete = true;
      try {
        const temp = await sweepUploaderTempFiles({
          files,
          clock,
          db,
          // The uploader of this stack has not started; an upload an earlier session left running shows as an `uploading` row.
          isUploading: async () => (await store.listRows({ states: ['uploading'], limit: 1 })).length > 0,
        });
        if (temp.skipped !== undefined) complete = false;
      } catch {
        complete = false;
        report('sweep_failed')();
      }
      if (complete && live()) await writeStamp(TEMP_SWEEP_KEY, now);
    }
  }

  /** Runs the sweeps and settles when they are done, abandoned (`SWEEP_TIMEOUT_MS`) or the stack stopped. Never rejects. */
  async function runSweeps(): Promise<void> {
    let abandoned = false;
    let cancelTimeout: () => void = () => undefined;
    const work = sweepOnce(() => !stopped && !abandoned).catch(report('sweep_failed'));
    const timeout = new Promise<void>((resolve) => {
      let handle: unknown = null;
      const release = (): void => {
        timerPort.clearTimeout(handle);
        releases.delete(release);
        resolve();
      };
      try {
        handle = timerPort.setTimeout(() => {
          abandoned = true;
          report('sweep_timeout')();
          release();
        }, SWEEP_TIMEOUT_MS);
      } catch {
        // No timer could be set: the sweeps are waited for on their own.
        return;
      }
      releases.add(release);
      cancelTimeout = release;
    });
    await Promise.race([work, timeout]);
    cancelTimeout();
  }

  /**
   * Starts the replayer and waits for its first run. A run turned away by the lease (another holder) is asked again after a
   * short wait, a bounded number of times, so the reconciler's first flow never gets ahead of the first replay.
   */
  async function firstReplay(): Promise<void> {
    replay.start();
    let result = await replay.replay();
    for (let waits = 0; result.leaseBusy && waits < LAUNCH_LEASE_MAX_WAITS && !stopped; waits += 1) {
      await pause(LAUNCH_LEASE_WAIT_MS);
      if (stopped) return;
      result = await replay.replay();
    }
    await replay.idle();
  }

  /** Waits for the paint, the cap or `stop()`, whichever comes first. The cap timer never outlives the wait. */
  function untilPaintedOrCap(): Promise<void> {
    return new Promise<void>((resolve) => {
      let handle: unknown = null;
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        timerPort.clearTimeout(handle);
        releases.delete(finish);
        resolve();
      };
      try {
        handle = timerPort.setTimeout(finish, LAUNCH_PAINT_CAP_MS);
      } catch {
        // No timer could be set: do not wait at all rather than risk waiting for ever.
        resolve();
        return;
      }
      releases.add(finish);
      void listPainted.then(finish);
    });
  }

  /** One look at the server's contract at a time; anything that asks while one is running shares it. Never rejects. */
  let contractLook: Promise<void> | null = null;
  function lookAtContract(): Promise<void> {
    if (contractLook !== null) return contractLook;
    const beforeLaunch = deps.beforeLaunch;
    if (beforeLaunch === undefined) return Promise.resolve();
    const look = (async (): Promise<void> => {
      if (!(await network.online().catch(() => false))) return;
      await Promise.resolve()
        .then(beforeLaunch)
        .catch(() => undefined);
    })().finally(() => {
      contractLook = null;
    });
    contractLook = look;
    return look;
  }

  async function launch(): Promise<void> {
    if (launched || stopped) return;
    launched = true;
    if (deps.deferLaunchUntilPainted === true && !painted) {
      const waitedFrom = clock.now();
      await untilPaintedOrCap();
      if (stopped) return;
      try {
        deps.onTiming?.('launch_wait_ms', Math.max(0, clock.now() - waitedFrom));
      } catch {
        // A failing reporter must not change what the stack does.
      }
    }
    // The look at the server's contract and the sweeps run side by side: the sweeps are local and wait for nobody. Every flow that
    // talks to the server waits for the look (at most its own timeout), and so does the uploader, which also waits for the sweeps.
    const lookedAt = lookAtContract();
    // The sweeps hold nothing up but the uploader, which must not start while the temp sweep looks for copies of finished uploads.
    const mediaUp = Promise.all([runSweeps(), lookedAt]).then(() => {
      if (stopped) return;
      media.start();
      mediaStarted = true;
      if (pendingMissingRecheck) {
        pendingMissingRecheck = false;
        media.recheckMissing();
      }
    });
    await lookedAt;
    if (stopped) return;
    await firstReplay();
    if (stopped) return;
    // Not waited for: a tag that is not on the server yet blocks the automatic clean-up of its inspection (`unsent.ts`), so the
    // reconciler need not follow it, and a slow server must not hold the reconcile and the refresh back.
    startTags();
    reconcile.start();
    reconcileStarted = true;
    await reconcile.idle();
    if (stopped) return;
    refresher.start();
    refresherLaunched = true;
    await mediaUp;
  }

  function enqueueLaunch(): void {
    chain = chain.then(launch).catch(report('start_failed'));
  }

  async function begin(): Promise<void> {
    // `start(); stop();` in one tick: nothing is subscribed that nobody would ever unsubscribe.
    if (stopped) return;
    teardown.push(
      subscribeUnlocked(() => {
        if (stopped) return;
        connector.onLockChange();
        if (!launched) enqueueLaunch();
      }),
    );
    if (deps.beforeLaunch !== undefined) {
      // A cold start that was offline or timed out knows nothing about the server. Unknown means allowed, by design, so nothing is
      // blocked meanwhile; the first time the link comes back, and again only while still unknown, the server is asked.
      teardown.push(
        network.onChange((online) => {
          if (online && !stopped && deps.compatKnown?.() === false) void lookAtContract();
        }),
      );
    }
    if (deps.serverTooOld) {
      const contract = deps.serverTooOld;
      teardown.push(
        contract.subscribe(() => {
          if (stopped) return;
          // Too old: a connection that is open ends at once. No longer too old: every flow that waited for it asks again,
          // the connector included: a connection halted as locked stays halted until it is told to re-evaluate, so
          // without this an open editor would stay offline until a network change, an unlock or a reopen.
          connector.onLockChange();
          if (!contract.get()) for (const resume of [...resumeListeners]) resume();
        }),
      );
    }
    if (deps.onTokenVerified) {
      teardown.push(
        deps.onTokenVerified(() => {
          if (stopped) return;
          // A genuine refresh or a confirmed session: the server answered and gave a token, whichever http it went through.
          status.patch({ auth: false, ...NO_GREY_LINE });
          // Before the start sequence has reached the reconciler, its own first flow covers this.
          triggerReconcile('token');
          // A run of uploads halted for the sign-in resumes at once instead of waiting for its slow timer.
          if (mediaStarted) media.trigger();
          triggerTags();
        }),
      );
    }
    if (stopped || (await lockedNow())) return;
    // A line that was true before the device locked is not known to be true after it unlocks. (A stack that starts locked has no line.)
    if (deps.onUnlocked) teardown.push(deps.onUnlocked(() => status.patch(NO_GREY_LINE)));
    connector.onLockChange();
    enqueueLaunch();
  }

  /**
   * True when the stored rows of `docName` hold every struct `backup` carries. Read back from the table, not from a
   * live document: the copy must be durable before its row is deleted, and a live document can hold an update its
   * persistence has not stored yet. Retried a few times for the live path, whose write lands just after the apply.
   */
  async function storedCoversBackup(docName: string, backup: Uint8Array): Promise<boolean> {
    const wanted = Y.decodeStateVector(Y.encodeStateVectorFromUpdate(backup));
    for (let attempt = 0; attempt < 4; attempt += 1) {
      if (stopped) return false;
      if (attempt > 0) await pause(100);
      const scratch = new Y.Doc();
      const reader = new SqlitePersistence(db, docName, scratch, { timers: timerPort });
      let readFailed = false;
      try {
        await reader.whenSynced;
      } catch {
        readFailed = true;
      }
      let covered = false;
      if (!readFailed) {
        const stored = Y.decodeStateVector(Y.encodeStateVector(scratch));
        covered = [...wanted].every(([client, clock]) => (stored.get(client) ?? 0) >= clock);
      }
      await reader.destroy().catch(() => undefined);
      scratch.destroy();
      if (covered) return true;
    }
    return false;
  }

  async function restoreBackup(inspectionId: string): Promise<RestoreBackupOutcome> {
    if (stopped || !isValidInspectionId(inspectionId)) return { ok: false, reason: 'failed' };
    const docName = resultsDocName(inspectionId);
    let backup;
    try {
      backup = await readRestoreBackup(db, docName);
    } catch {
      return { ok: false, reason: 'failed' };
    }
    if (backup === null) {
      unnoteRestoreBackup(inspectionId);
      return { ok: false, reason: 'missing' };
    }
    try {
      await withDoc(inspectionId, (doc) => {
        Y.applyUpdate(doc, backup.data);
      });
    } catch (error) {
      if (error instanceof MediaError && error.code === 'BLOCKED') return { ok: false, reason: 'blocked' };
      return { ok: false, reason: 'failed' };
    }
    // The copy stays until its content is confirmed in the stored rows: deleting it first would lose both on a crash.
    if (!(await storedCoversBackup(docName, backup.data))) return { ok: false, reason: 'not-stored' };
    try {
      await deleteRestoreBackup(db, docName);
    } catch {
      return { ok: false, reason: 'failed' };
    }
    unnoteRestoreBackup(inspectionId);
    // The editor's notice may still name this copy on a live connection: its connection forgets the discard, so
    // the notice does not come back on the next editor open. Best-effort: the copy is already restored and the
    // banner already gone, so a failure here loses nothing.
    try {
      await connector.clearDiscardedBackup?.(inspectionId);
    } catch {
      // The slot is already deleted; the live discard, if any, stays until the next open.
    }
    // The pending photo entries are back in the document: the uploads the reconciler kept waiting can attach now.
    if (mediaStarted) media.recheckMissing();
    return { ok: true };
  }

  async function discardRestoreBackup(inspectionId: string): Promise<boolean> {
    if (!isValidInspectionId(inspectionId)) return false;
    try {
      await deleteRestoreBackup(db, resultsDocName(inspectionId));
    } catch {
      return false;
    }
    unnoteRestoreBackup(inspectionId);
    // As in restoreBackup: a live connection forgets the discard, so the editor's notice does not come back.
    try {
      await connector.clearDiscardedBackup?.(inspectionId);
    } catch {
      // The slot is already deleted; the live discard, if any, stays until the next open.
    }
    return true;
  }

  async function enqueueAndTrigger(op: string, input: unknown): Promise<OutboxRow> {
    const who = await account();
    if (who === null) throw new OutboxError('invalid_account');
    const row = await enqueue({ db, clock, ...registry }, op, input, { account: who });
    replay.trigger();
    return row;
  }

  function stop(): Promise<void> {
    if (stopping !== null) return stopping;
    stopped = true;
    latestPlan = null;
    tagsStarted = false;
    for (const off of teardown.splice(0)) off();
    for (const release of [...releases]) release();
    replay.stop();
    refresher.stop();
    reconcile.stop();
    media.stop();
    for (const handle of [...handles]) {
      try {
        handle.destroy();
      } catch {
        // Already gone.
      }
    }
    handles.clear();
    editorListeners.clear();
    stopping = uploader.dispose().catch(report('uploader_error'));
    return stopping;
  }

  // Binding the real document step (the editor opening) also wakes the reconciler: a clip that answered `missing`
  // while unbound is in a growing backoff, and without this its cleanup would wait that out for no reason. The
  // resolver always binds; before media startup the wake itself waits (see `mediaStarted`), but the recheck is
  // remembered and performed at startup, so a backoff a pre-start run already recorded is not left stale.
  const editorResolveVideo: DeferredResolveVideo = {
    resolveVideo: deferredResolveVideo.resolveVideo,
    bind: (resolve) => {
      deferredResolveVideo.bind(resolve);
      if (!mediaStarted) {
        pendingMissingRecheck = true;
        return;
      }
      media.recheckMissing();
      media.trigger();
    },
  };

  return {
    db,
    account: bound,
    status,
    restoreNotices,
    restoreBackup,
    discardRestoreBackup,
    replayer: replay,
    refresher,
    withDoc,
    reconciler: {
      trigger: triggerReconcile,
      onNeedsReconcile: (inspectionId) => {
        if (reconcileStarted) reconcile.onNeedsReconcile(inspectionId);
      },
      get last() {
        return reconcile.last;
      },
      idle: () => reconcile.idle(),
    },
    mediaReconciler: media,
    uploader,
    store,
    connector: trackedConnector,
    userActions,
    prefs: prefsStore,
    resolveVideo: editorResolveVideo,
    enqueue: enqueueAndTrigger,
    serverTooOld: () => deps.serverTooOld?.get() === true,
    syncBlocked,
    locked: stackLocked,
    lastPlan: () => (stopped ? null : latestPlan),
    recentDiagnostics: () => diagnosticRing.recent(),
    onEditorEvent: (listener) => {
      editorListeners.add(listener);
      return () => {
        editorListeners.delete(listener);
      };
    },
    markListPainted: () => {
      markPainted();
    },
    start: () => {
      if (started || stopped) return;
      started = true;
      void loadRestoreNotices();
      chain = chain.then(begin).catch(report('start_failed'));
    },
    stop,
    settled: async () => {
      let seen: Promise<void>;
      do {
        seen = chain;
        await seen;
      } while (seen !== chain);
    },
    // In the order the work hands over: a finished refresh wakes the reconciler, a refused write wakes it too.
    idle: async () => {
      await replay.idle();
      await Promise.all([...afterReplay]);
      await refresher.idle();
      await reconcile.idle();
      await media.idle();
      await tagsIdle();
    },
    isStopped: () => stopped,
  };
}

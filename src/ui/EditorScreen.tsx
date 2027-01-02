import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { FieldDataSourceProvider, FieldEditor, escapeWillBeHandled, setFieldLocale, type EditorData, type FieldDataSource, type FieldHostSlots } from '@inspectorhub/field-ui';
import { clientPolicy } from '../app/client-state';
import type { AppServices } from '../app/compose';
import { appDiagnostics } from '../app/diagnostics';
import { editorPorts } from '../app/editor-ports';
import type { OfflineStack } from '../app/offline-stack';
import { useClientState } from '../app/use-client-state';
import { realTimers, type TimerPort } from '../collab/timers';
import { createAfterWrite } from '../field/after-write';
import { createApiClient } from '../field/api-client';
import { EditorLoadError, NO_REPORT_LOCK, loadReportLock, type ReportLock } from '../field/editor-data';
import { editorRegistry, type EditorRegistry } from '../field/editor-registry';
import { createLocalDataSource, type LocalStack } from '../field/local-data-source';
import { MESSAGES } from '../field/messages';
import { openNetworkFlag } from '../field/network-flag';
import { reopenReport, type ReopenOutcome } from '../field/reopen-report';
import { createPhotoCache, type PhotoCache } from '../field/photo-cache';
import { createUploadedCopyReader } from '../field/photo-urls';
import { loadSessionInfo } from '../field/session-info';
import type { Network } from '../platform/network';
import { createGalleryCopier } from '../field/gallery-copy';
import { retryAllFailed } from '../offline/retry-failed';
import { useToasts } from './EditorToasts';
import { editorObserver } from './editor-observer';
import { EditorStatus } from './EditorStatus';
import { BackLink, Body, Heading, Notice, Screen } from './kit';
import { LANGUAGE_KV_KEY, fieldLocaleFor } from './appearance';
import { PublishedReportBanner } from './PublishedReportBanner';
import { RestoreBackupNotice } from './RestoreBackupNotice';
import { useOnline } from './worklist/useOnline';
import { useBackHandler } from './use-back-handler';

/** What the editor screen reads of the app's services. */
export type EditorServices = Pick<AppServices, 'http' | 'tokens' | 'files' | 'clock' | 'platform' | 'appVersion' | 'openExternal' | 'clientState' | 'decodeImage' | 'photoGallery' | 'gallerySetting'> & {
  /** The device key-value store, for the saved language. Optional so older test fakes keep working; absent means English. */
  kv?: AppServices['kv'];
};

/**
 * The exact slice of the live offline stack the editor screen and its data
 * source read. `OfflineStack` satisfies it; the screen no longer demands the
 * whole stack (outbox, sync, collab, purge, ...) just to forward a few ports.
 */
export type EditorStack = Omit<LocalStack, 'uploader' | 'mediaReconciler' | 'serverTooOld'> & Pick<OfflineStack,
  'uploader' | 'mediaReconciler' | 'serverTooOld' | 'status' | 'locked' | 'replayer' | 'userActions'
  | 'onEditorEvent' | 'resolveVideo' | 'restoreNotices' | 'restoreBackup' | 'discardRestoreBackup'>;

export interface EditorScreenProps {
  services: EditorServices;
  /** The slice of the live offline stack the signed-in session's editor uses. */
  stack: EditorStack;
  /** The stored, canonical server origin. */
  origin: string;
  inspectionId: string;
  /** Leaves the editor for the work list. */
  onExit(): void;
  /** Link state for the editor's own online checks, supplied by the shell. */
  network: Network;
  timers?: TimerPort;
  registry?: EditorRegistry;
}

/**
 * The app has no human-verification step, by the owner's decision: it publishes as a signed-in inspector on an authenticated
 * session, not an anonymous surface, and the server decides what the Bearer token may publish. The slot is written down on
 * purpose; leaving it out would refuse every publish.
 */
/**
 * Shown while a required update turns editing off. The editor itself is then read-only (`readOnly` on `FieldEditor`: no document
 * writes, no host writes, write controls hidden); the data source also refuses commands, uploads and media saves as defence in depth.
 */
export const READ_ONLY_NOTICE = 'Some actions are turned off until you update the app. You can still read this inspection.';


type Phase = { kind: 'loading' } | { kind: 'ready'; source: FieldDataSource; data: EditorData; lock: ReportLock } | { kind: 'failed'; message: string };

/**
 * The banner of a published report, as the editor's slot shows it. It holds the state of the "Edit and republish" request itself:
 * on success the whole editor session starts again so it reads the report as the server now has it.
 */
function ReopenBanner({ lockRef, serverLocked, openPublish, reopen, onReopened, network }: {
  lockRef: MutableRefObject<ReportLock>;
  serverLocked: boolean;
  openPublish(): void;
  reopen: MutableRefObject<(() => Promise<ReopenOutcome>) | null>;
  onReopened(): void;
  network: Network;
}) {
  const online = useOnline(network) !== false;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The last attempt opened the report on the server but the device has not received the update yet: offer Check again. */
  const [stale, setStale] = useState(false);
  const editAgain = (): void => {
    const run = reopen.current;
    if (run === null || busy) return;
    setBusy(true);
    setError(null);
    setStale(false);
    void run().then(
      (outcome) => {
        setBusy(false);
        if (!outcome.ok) setError(outcome.error);
        else if (!outcome.cacheCurrent) {
          setError(MESSAGES.reopenNotCurrent);
          setStale(true);
        } else onReopened();
      },
      () => {
        setBusy(false);
        setError(MESSAGES.reopenFailed);
      },
    );
  };
  return <PublishedReportBanner lock={lockRef.current} serverLocked={serverLocked} online={online} busy={busy} error={error} onCheckAgain={stale ? editAgain : undefined} onEditAgain={editAgain} onPublish={openPublish} />;
}

const messageOf = (error: unknown): string => (error instanceof EditorLoadError ? error.message : MESSAGES.unavailable);

/**
 * The inspection editor of field-ui over the device's own data source. Android's back key closes the editor's open dialogs
 * first, then leaves for the work list (the app leaves only from the list). The screen restarts from a clean mount when the
 * editor asks for it, and leaves by itself when its inspection is removed or put in quarantine.
 */
export function EditorScreen(props: EditorScreenProps) {
  const [epoch, setEpoch] = useState(0);
  return <EditorSession key={epoch} {...props} onRestart={() => setEpoch((n) => n + 1)} />;
}

/** The cache folder is swept for orphans once per run of the app, not at every editor open. */
let orphansSwept = false;

function EditorSession({ services, stack, origin, inspectionId, onExit, onRestart, network, timers = realTimers, registry = editorRegistry }: EditorScreenProps & { onRestart(): void }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  /** True while the open-refresh is running: the loading line names the wait instead of the generic opening line. */
  const [checking, setChecking] = useState(false);
  const toasts = useToasts(timers);
  const state = useClientState(services.clientState);
  const canEdit = clientPolicy(state, origin).canEdit;
  const leave = useRef(onExit);
  leave.current = onExit;
  const notify = useRef(toasts.push);
  notify.current = toasts.push;
  const restart = useRef(onRestart);
  restart.current = onRestart;
  // The report's lock as of the last load, and the "Edit and republish" request (set once the session has an api client).
  const lockRef = useRef<ReportLock>(NO_REPORT_LOCK);
  const reopen = useRef<(() => Promise<ReopenOutcome>) | null>(null);
  // One slot object per session, so the editor does not see a new one on every render. The status chip reads its own state.
  const slots = useMemo<FieldHostSlots>(
    () => ({
      humanCheck: 'not-required',
      renderStatus: () => <EditorStatus db={stack.db} status={stack.status} inspectionId={inspectionId} onRetry={() => retryAllFailed(stack.db, stack).then(() => undefined)} network={network} timers={timers} />,
      renderPublishBanner: ({ openPublish, locked }) => (
        <ReopenBanner lockRef={lockRef} serverLocked={locked} openPublish={openPublish} reopen={reopen} onReopened={() => restart.current()} network={network} />
      ),
      // #51 — the publish-refused dialog's "View waiting uploads" action leaves the editor for the work
      // list, where the Needs attention summary and its Review button already live (WorkList.tsx:257).
      // Read through a ref so the slot keeps its identity when the exit handler changes.
      viewWaitingUploads: () => leave.current(),
    }),
    [stack, inspectionId, network, timers],
  );

  // The back chain sends Escape first. If an editor layer will still answer one, the press is theirs and stays on this page;
  // otherwise it leaves. (A layer that is open but does not answer Escape does not trap the person.)
  useBackHandler(() => {
    if (escapeWillBeHandled()) return true;
    leave.current();
    return true;
  });

  // The editor speaks the language chosen in Settings. Its catalogue is pinned
  // here, where the package is already loaded, so the shell never pulls the
  // editor chunk in just to set a locale.
  const kv = services.kv;
  useEffect(() => {
    let live = true;
    void (async () => {
      const saved = kv === undefined ? null : await kv.get(LANGUAGE_KV_KEY).catch(() => null);
      if (live) setFieldLocale(fieldLocaleFor(saved === 'es' ? 'es' : 'en'));
    })();
    return () => {
      live = false;
    };
  }, [kv]);

  useEffect(() => {
    let live = true;
    let photoCache: PhotoCache | undefined;
    const release = registry.register(inspectionId);
    const flag = openNetworkFlag(network, { timers });
    const observation = editorObserver.current()?.({ isOnline: flag.isOnline, hasLiveDoc: () => registry.liveDoc(inspectionId) !== null, readOnly: !canEdit });
    const stopEvents = stack.onEditorEvent((event) => {
      if (event.inspectionId === inspectionId && event.kind !== 'unquarantined') leave.current();
    });
    void (async () => {
      try {
        const session = await loadSessionInfo(stack.db, stack.account);
        const ports = editorPorts(services, stack, origin);
        const api = createApiClient({
          http: services.http,
          tokens: services.tokens,
          origin,
          clientHeaders: { 'X-Client-Platform': services.platform, 'X-Client-Version': services.appVersion },
          gate: ports.api.gate,
          serverTooOld: ports.api.serverTooOld,
        });
        // Copies of server photos, so a thumbnail whose file left the device still shows (and shows offline once seen).
        photoCache = createPhotoCache({
          db: stack.db,
          files: services.files,
          api,
          account: stack.account,
          network: flag,
          clock: services.clock,
          timers,
          localCopy: createUploadedCopyReader(stack.store, services.files),
        });
        // "Edit and republish": the server opens the report, then this inspection is downloaded again like after any online write.
        const afterWrite = createAfterWrite({ refresher: stack.refresher, settle: () => stack.idle(), timers });
        reopen.current = () => reopenReport({ api, isOnline: flag.isOnline, afterWrite }, inspectionId);
        if (!live) photoCache.dispose();
        else if (!orphansSwept) {
          // Once per run of the app: files a crash left without a row.
          orphansSwept = true;
          void photoCache.sweepOrphans();
        }
        const source: FieldDataSource = createLocalDataSource({
          stack,
          // Binds the stack reconciler's deferred document step for clips to the real one built here, so a
          // finalized clip's local file and row are cleaned up instead of being kept as `missing` forever.
          ...(stack.resolveVideo === undefined ? {} : { resolveVideo: stack.resolveVideo }),
          api,
          photoCache,
          isClosed: () => !live,
          files: services.files,
          ...(services.decodeImage === undefined ? {} : { decodeImage: services.decodeImage }),
          network: flag,
          registry,
          session,
          origin,
          canEdit: ports.canEdit,
          onDiagnostic: (code) => {
            appDiagnostics.push(code);
            if (import.meta.env.DEV) console.info('[photo-diagnostic]', code);
          },
          copyToGallery: createGalleryCopier({ setting: services.gallerySetting, gallery: services.photoGallery }),
          platform: services.platform,
          signedAtMs: () => services.clock.now(),
          clock: services.clock,
          timers,
          notify: (message, variant, options) => {
            observation?.notified(message, variant);
            notify.current(message, variant, options);
          },
          openExternal: services.openExternal,
          onExit: () => leave.current(),
          onReload: () => {
            source.load(inspectionId).then(
              async (data) => {
                const lock = await loadReportLock({ db: stack.db, account: stack.account }, inspectionId);
                if (live) setPhase({ kind: 'ready', source, data, lock });
              },
              (error: unknown) => {
                if (live) setPhase({ kind: 'failed', message: messageOf(error) });
              },
            );
          },
          onCheckingForUpdates: (id, checking) => {
            if (live && id === inspectionId) setChecking(checking);
          },
          onRestart: () => restart.current(),
        });
        observation?.attach(source);
        const data = await source.load(inspectionId);
        const lock = await loadReportLock({ db: stack.db, account: stack.account }, inspectionId);
        if (live) setPhase({ kind: 'ready', source, data, lock });
      } catch (error) {
        if (live) setPhase({ kind: 'failed', message: messageOf(error) });
      }
    })();
    return () => {
      live = false;
      // Drops downloads still in flight so they cannot write after the editor is left or the account is signed out.
      photoCache?.dispose();
      stopEvents();
      flag.dispose();
      observation?.dispose();
      release();
    };
  }, [services, stack, origin, inspectionId, network, timers, registry]);

  if (phase.kind === 'loading') {
    return (
      <Screen>
        <div role="status" aria-busy="true">
          <Body>{checking ? 'Checking for updates…' : 'Opening the inspection…'}</Body>
        </div>
      </Screen>
    );
  }
  if (phase.kind === 'failed') {
    return (
      <Screen>
        <BackLink label="Work list" ariaLabel="Back to work list" onClick={() => leave.current()} />
        <Heading>Inspection</Heading>
        <Notice tone="bad">{phase.message}</Notice>
      </Screen>
    );
  }
  // A published report opens for reading only, whatever the account may do: the server refuses every content write until it is reopened.
  lockRef.current = phase.lock;
  const readOnly = !canEdit || phase.lock.contentLocked;
  return (
    <>
      {!canEdit && (
        <div className="px-4 pt-[max(0.5rem,var(--safe-area-inset-top,env(safe-area-inset-top,0px)))]">
          <Notice tone="watch">{READ_ONLY_NOTICE}</Notice>
        </div>
      )}
      <RestoreBackupNotice
        stack={stack}
        inspectionId={inspectionId}
        editorDiscarded={() => editorRegistry.getHandle(inspectionId)?.discarded?.()}
      />
      <FieldDataSourceProvider dataSource={phase.source} slots={slots}>
        <FieldEditor data={phase.data} readOnly={readOnly} />
      </FieldDataSourceProvider>
      {toasts.view}
    </>
  );
}

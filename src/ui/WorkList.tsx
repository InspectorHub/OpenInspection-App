import { FORMAT_LOCALE } from '../platform/format-locale';
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import { realTimers, type TimerPort } from '../collab/timers';
import { setPinned } from '../offline/pins';
import type { Network } from '../platform/network';
import { DialogFocusFallback } from './ConfirmDialog';
import { Button, INPUT_CLASSES, Notice } from './kit';
import { useActionLatch } from './latch';
import type { RefreshProgress } from '../offline/work-package';
import { LOAD_FAILED, PIN_REFUSED, REFRESH_HALT_TEXT, REFRESH_THREW_TEXT, DOWNLOAD_ONE_BUSY, DOWNLOAD_ONE_FAILED, downloadEtaMs, failedDownloadLines, pinRefusalText, refreshSummaryText } from './worklist/copy';
import { FailedItemsPanel } from './worklist/FailedItemsPanel';
import { GROUP_ORDER, GROUP_TITLES, rowMatchesQuery, type GroupKey } from './worklist/format';
import { InspectionRow } from './worklist/InspectionRow';
import { useWorkListModel, type WorkListRow, type WorkListSnapshot, type WorkListStack } from './worklist/model';
import { QuarantineSummary } from './worklist/QuarantineBanner';
import { ReconcileStatus } from './worklist/ReconcileStatus';
import { RemoveDialog } from './worklist/RemoveDialog';
import { RepairPanel } from './worklist/RepairPanel';
import { RowBoundary } from './worklist/RowBoundary';
import { StatusStrip } from './worklist/StatusStrip';
import { useWaitingCount, WAITING_POLL_MS } from './use-waiting-count';
import { useOnline } from './worklist/useOnline';
import { connectionChip } from './worklist/connection';
import { usePullToRefresh } from './worklist/usePullToRefresh';
import { WorkListHeader } from './worklist/WorkListHeader';

export const DEFAULT_POLL_MS = 5000;

export interface WorkListProps {
  stack: WorkListStack;
  /** The editor opens here (Task 9). The default does nothing. A quarantined or removing row never calls it. */
  onOpenInspection?: (inspectionId: string) => void;
  /**
   * Offers an export on quarantined rows, with the responsibility wording. Without it no export is offered. `SignedIn` supplies it
   * and opens the export of that one inspection.
   */
  onExport?: (inspectionId: string) => void;
  /** Opens the export of everything on the device, from the header. Without it the header offers none. */
  onExportAll?: () => void;
  /** Link state. Without it the page's own online and offline events are used. */
  network?: Pick<Network, 'online' | 'onChange'>;
  now?: () => number;
  /** The language of the relative and calendar wording. Defaults to the interface language (`FORMAT_LOCALE`), never the device's. */
  locale?: string;
  /** How often the list is read again while the page is visible. 0 turns the interval off. */
  pollMs?: number;
  /** The timers that end a short-lived note. Defaults to the real ones. */
  timers?: TimerPort;
  /** Opens the inspection detail page from a row. Without it rows offer no Details button. */
  onOpenDetail?: (inspectionId: string) => void;
  /** Opens Settings, from a button in the header. Without it the header offers none. */
  onSettings?: () => void;
  /** The header's Settings button, so focus can return to it. */
  settingsRef?: Ref<HTMLButtonElement>;
  /** Shown right under the page heading, so that notices with their own headings come after the first-level one. */
  notices?: ReactNode;
  /** Opens the sign-in screen when the session was lost. Without it the "Sign in again" notice is text only. */
  onSignInAgain?: () => void;
  /** Where the page was scrolled to when the list was last left. Applied once, after the first ready snapshot has rendered. */
  restoreScrollY?: number;
  /** Receives each ready snapshot so the shell can render an overview from the same single read. */
  onSnapshot?: (snapshot: WorkListSnapshot) => void;
}

function Skeleton() {
  return (
    <div role="status" aria-label="Loading your work list" aria-busy="true" className="flex flex-col gap-3">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-24 rounded-ih-card bg-ih-bg-muted motion-safe:animate-pulse" />
      ))}
    </div>
  );
}

function Group({ group, rows, children }: { group: GroupKey; rows: readonly WorkListRow[]; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={id} className="font-ih-display text-base font-bold text-ih-fg-2">
          {GROUP_TITLES[group]}
        </h2>
        <span className="text-sm text-ih-fg-3">{rows.length}</span>
      </div>
      <ul className="flex flex-col gap-3">{children}</ul>
    </section>
  );
}

/**
 * The home of a signed-in device: today's work, what is on the device, and what has not reached the server. Everything
 * shown is read from the database through the stack; the screen remembers only what it is in the middle of doing.
 */
export function WorkList({ stack, onOpenInspection, onExport, onExportAll, network, now = Date.now, locale, pollMs = DEFAULT_POLL_MS, timers = realTimers, notices, onSettings, settingsRef, onSignInAgain, restoreScrollY = 0, onOpenDetail, onSnapshot }: WorkListProps) {
  const language = locale ?? FORMAT_LOCALE;
  const model = useWorkListModel(stack, { now, pollMs });
  // The same poll Settings uses. The reconciler and the uploader publish no change signal, so when the device-wide waiting count
  // moves (a photo was uploaded, a write was sent) the list reads again instead of waiting for its own, slower, interval.
  const waiting = useWaitingCount(stack.db, { pollMs: pollMs > 0 ? WAITING_POLL_MS : 0, timers });
  const lastWaiting = useRef<number | null>(null);
  const reloadList = model.reload;
  useEffect(() => {
    const before = lastWaiting.current;
    lastWaiting.current = waiting;
    if (before !== null && waiting !== null && before !== waiting) void reloadList();
  }, [waiting, reloadList]);
  const status = useSyncExternalStore(stack.status.subscribe, stack.status.get);
  const online = useOnline(network);
  const latch = useActionLatch();
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<RefreshProgress | null>(null);
  const downloadStartedAt = useRef(0);
  const [summary, setSummary] = useState<string | null>(null);
  const [failedLines, setFailedLines] = useState<string[]>([]);
  const [downloadingOne, setDownloadingOne] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [removing, setRemoving] = useState<WorkListRow | null>(null);
  const [query, setQuery] = useState('');
  const searchId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const repairRef = useRef<HTMLHeadingElement>(null);
  const failedRef = useRef<HTMLHeadingElement>(null);
  const quarantineRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<Element | null>(null);

  const snapshot = model.state.snapshot;

  // The skeleton is shorter than the list, so the position is applied only once real rows are in the page, and only once: the
  // list is read again every few seconds and a person who has scrolled since must not be pulled back.
  const restored = useRef(false);
  const ready = model.state.phase === 'ready';
  useEffect(() => {
    if (ready && snapshot !== null && onSnapshot) onSnapshot(snapshot);
  }, [ready, snapshot, onSnapshot]);
  useLayoutEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    if (restoreScrollY > 0) window.scrollTo(0, restoreScrollY);
  }, [ready, restoreScrollY]);

  async function download(): Promise<void> {
    setDownloading(true);
    setProgress(null);
    setFailedLines([]);
    setSummary(null);
    setNote(null);
    downloadStartedAt.current = now();
    try {
      const result = await stack.refresher.refresh({ reason: 'manual', onProgress: (p) => setProgress(p) });
      setSummary(refreshSummaryText(result));
      const titles = new Map((snapshot?.rows ?? []).map((r) => [r.id, r.title]));
      const names = result.failedIds.map((id) => titles.get(id) ?? null).filter((t): t is string => t !== null);
      setFailedLines(failedDownloadLines(names, result.failed));
    } catch {
      setSummary(REFRESH_THREW_TEXT);
    } finally {
      setDownloading(false);
      setProgress(null);
      await model.reload();
    }
  }

  async function downloadOne(row: WorkListRow): Promise<void> {
    setNote(null);
    setDownloadingOne(row.id);
    try {
      const outcome = await stack.refresher.refreshInspection(row.id);
      if (outcome.kind === 'failed') setNote(DOWNLOAD_ONE_FAILED);
      else if (outcome.kind === 'busy') setNote(DOWNLOAD_ONE_BUSY);
      else if (outcome.kind === 'halted') setNote(REFRESH_HALT_TEXT[outcome.reason]);
    } catch {
      setNote(DOWNLOAD_ONE_FAILED);
    } finally {
      setDownloadingOne(null);
      await model.reload();
    }
  }

  // Pulling the page down is the same download as the button, through the same latch.
  usePullToRefresh(() => void latch(download), !downloading);

  async function togglePin(row: WorkListRow): Promise<void> {
    setNote(null);
    try {
      const outcome = await setPinned(stack.db, stack.account, row.id, !row.pinned);
      if (!outcome.ok) setNote(pinRefusalText(outcome.reason));
    } catch {
      setNote(PIN_REFUSED);
    }
    await model.reload();
  }

  function review(): void {
    const heading = repairRef.current;
    if (heading === null) return;
    if (typeof heading.scrollIntoView === 'function') heading.scrollIntoView({ block: 'start' });
    heading.focus();
  }

  /**
   * The attention summary's Review: the first panel below the list that has anything in it — the failed items, then the
   * repair panel — or the quarantine summary above the list when only removed inspections need attention.
   */
  function reviewAttention(): void {
    const failed = snapshot !== null && (snapshot.failedOutbox.length > 0 || snapshot.failedMedia.length > 0) ? failedRef.current : null;
    const repair = snapshot !== null && snapshot.repair.rows.length > 0 ? repairRef.current : null;
    const target = failed ?? repair ?? quarantineRef.current;
    if (target === null) return;
    if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' });
    if (target instanceof HTMLElement) target.focus();
  }

  function closeRemove(): void {
    setRemoving(null);
    const opener = trigger.current;
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    else headingRef.current?.focus();
  }

  const rows = snapshot?.rows ?? [];
  const quarantined = rows.filter((r) => r.blocked === 'quarantined').length;
  /** Everything below the list that needs a look, plus the removed inspections: the summary above the list counts them together. */
  const attention = quarantined + (snapshot?.failedOutbox.length ?? 0) + (snapshot?.failedMedia.length ?? 0) + (snapshot?.repair.rows.length ?? 0);
  /** The rows the search leaves: the groups below are built from these, so an empty search shows the whole list. */
  const visibleRows = rows.filter((row) => rowMatchesQuery(row, query));

  return (
    <DialogFocusFallback value={headingRef}>
      <div className="flex flex-col gap-4">
        <WorkListHeader
          updatedAt={snapshot?.updatedAt ?? null}
          now={now()}
          locale={language}
          chip={connectionChip(online, status)}
          downloading={downloading}
          progress={progress}
          etaMs={progress === null ? null : downloadEtaMs(downloadStartedAt.current, progress.done, progress.total, now())}
          failedLines={failedLines}
          summary={summary}
          onDownload={() => void latch(download)}
          onExport={onExportAll}
          headingRef={headingRef}
          onSettings={onSettings}
          settingsRef={settingsRef}
        />
        {notices}
        <StatusStrip status={status} online={online} onSignInAgain={onSignInAgain} />
        {snapshot !== null && (
          <ReconcileStatus
            outcome={snapshot.reconcile}
            now={now()}
            locale={language}
            onCheck={() => stack.reconciler.trigger('manual')}
            canRun={online !== false && snapshot.reconcile.status !== 'never'}
            timers={timers}
            onReview={snapshot.repair.rows.length > 0 ? review : null}
          />
        )}
        <div ref={quarantineRef}>
          <QuarantineSummary count={quarantined} company={snapshot?.company ?? null} exportOffered={onExport !== undefined} />
        </div>
        {snapshot !== null && attention > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="status" className="text-base text-ih-fg-1">
              {attention === 1 ? '1 item needs attention.' : `${String(attention)} items need attention.`}
            </p>
            <Button variant="quiet" onClick={reviewAttention}>
              Review
            </Button>
          </div>
        )}
        {note !== null && <Notice tone="info">{note}</Notice>}
  
        {model.state.phase === 'loading' && <Skeleton />}
        {model.state.phase === 'error' && (
          <div className="flex flex-col gap-3">
            <Notice tone="bad">{LOAD_FAILED}</Notice>
            <Button variant="secondary" onClick={() => void model.retry()}>
              Try again
            </Button>
          </div>
        )}
        {snapshot !== null && rows.length === 0 && <p className="text-base leading-relaxed text-ih-fg-2">No inspections downloaded yet. Connect to the internet and tap Download today&apos;s work.</p>}
        {snapshot !== null && rows.length > 0 && (
          <div className="flex flex-col gap-2">
            <label htmlFor={searchId} className="text-base font-semibold text-ih-fg-1">
              Search inspections
            </label>
            <input
              id={searchId}
              type="search"
              placeholder="Search by address or inspection id"
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              className={INPUT_CLASSES}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        )}
        {snapshot !== null && rows.length > 0 && visibleRows.length === 0 && (
          <p className="text-base leading-relaxed text-ih-fg-2">No inspections match &ldquo;{query.trim()}&rdquo;.</p>
        )}
        {GROUP_ORDER.map((group) => {
          const inGroup = visibleRows.filter((r) => r.group === group);
          if (inGroup.length === 0) return null;
          return (
            <Group key={group} group={group} rows={inGroup}>
              {inGroup.map((row) => (
                <RowBoundary key={row.id}>
                  <InspectionRow
                    row={row}
                    locale={language}
                    onOpen={(r) => onOpenInspection?.(r.id)}
                    onTogglePin={(r) => void latch(() => togglePin(r))}
                    onDownloadOne={(r) => void latch(() => downloadOne(r))}
                    downloadBusy={downloadingOne === row.id}
                    onRemove={(r) => {
                      trigger.current = document.activeElement;
                      setRemoving(r);
                    }}
                    onExport={onExport}
                    onOpenDetail={onOpenDetail === undefined ? undefined : (r) => onOpenDetail(r.id)}
                  />
                </RowBoundary>
              ))}
            </Group>
          );
        })}
  
        {snapshot !== null && <FailedItemsPanel stack={stack} rows={rows} outbox={snapshot.failedOutbox} media={snapshot.failedMedia} now={now} reload={model.reload} notify={setNote} headingRef={failedRef} />}
        {snapshot !== null && (
          <RepairPanel
            stack={stack}
            rows={snapshot.repair.rows}
            foreign={snapshot.repair.foreign}
            orphanMedia={snapshot.repair.orphanMedia}
            foreignMedia={snapshot.repair.foreignMedia}
            reload={model.reload}
            headingRef={repairRef}
          />
        )}
  
        {removing !== null && (
          <RemoveDialog
            stack={stack}
            row={removing}
            now={now}
            reload={model.reload}
            onClose={closeRemove}
            onUnavailable={(message) => {
              setRemoving(null);
              setNote(message);
              headingRef.current?.focus();
            }}
            onRemoved={() => {
              setRemoving(null);
              setNote('Removed from this device.');
              headingRef.current?.focus();
              void model.reload();
            }}
          />
        )}
      </div>
    </DialogFocusFallback>
  );
}

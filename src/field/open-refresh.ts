import type { NotifyOptions, NotifyVariant } from '@inspectorhub/field-ui';
import type { TimerPort } from '../collab/timers';
import type { IsBlocked } from '../offline/blocked';
import { readPackageRow } from '../offline/package-targets';
import type { WorkPackageRefresher } from '../offline/work-package';
import type { Clock } from '../platform/clock';
import type { Db } from '../platform/db';
import { createAfterWrite } from './after-write';
import { MESSAGES } from './messages';
import type { NetworkFlag } from './network-flag';

/** A cached inspection refreshed more recently than this is opened as it is. */
export const OPEN_REFRESH_MIN_AGE_MS = 60_000;
/** The longest the editor waits for the refresh that opening it asks for. */
export const OPEN_REFRESH_MAX_WAIT_MS = 3000;

export interface OpenRefreshDeps {
  refresher: Pick<WorkPackageRefresher, 'refreshInspection'>;
  /** Settles when the flows that take the lease (the full refresh, the reconcile) are idle. */
  idle(): Promise<void>;
  timers: TimerPort;
  clock: Clock;
  db: Db;
  network: Pick<NetworkFlag, 'isOnline' | 'onOnlineChange'> & Partial<Pick<NetworkFlag, 'ready'>>;
  isBlocked: IsBlocked;
  /** Reports a failure the editor never sees. */
  report(error: unknown): void;
  /** Sends a message to the editor's toast host. */
  say(message: string, variant: NotifyVariant, options?: NotifyOptions): void;
  /** Re-reads the editor data. */
  onReload(): void;
  /** True once the editor that owns this refresh has been left. */
  isClosed?(): boolean;
  /** Called while the refresh is running, and again when the wait ends. */
  onCheckingForUpdates?(inspectionId: string, checking: boolean): void;
}

/**
 * The editor opens from the cache, and a cached row can be older than a change made elsewhere (the inspection switched
 * to per-unit on the web). So the first load of each open refreshes that one inspection when its copy is old and the
 * device is online, waiting at most a few seconds: a refresh that has not come back by then finishes on its own and
 * the next open reads it. Every outcome other than "refreshed" opens the cached copy, quietly; the refresher itself
 * refuses while the app is locked, the account is not signed in, or the inspection is blocked. A refresh that
 * finishes late and did change the copy says so, with a Reload the inspector taps when ready (never an automatic
 * reload mid-edit); a late refresh that changed nothing, and one that lands after the editor was left, stay quiet.
 */
export function createOpenRefresh(deps: OpenRefreshDeps): (inspectionId: string) => Promise<void> {
  const afterOpen = createAfterWrite({
    refresher: deps.refresher,
    settle: () => deps.idle(),
    timers: deps.timers,
    timeoutMs: OPEN_REFRESH_MAX_WAIT_MS,
    onLate: (_inspectionId, refreshed) => {
      if (!refreshed || deps.isClosed?.() === true) return;
      deps.say(MESSAGES.openRefreshUpdated, 'info', { durationMs: 15_000, action: { label: 'Reload', run: () => deps.onReload() } });
    },
  });
  const askedOnOpen = new Set<string>();
  return async (inspectionId: string): Promise<void> => {
    if (askedOnOpen.has(inspectionId)) return;
    try {
      // The connection flag reads "offline" until its first answer arrives (the plugin call is asynchronous, and the flag
      // gives up on it after a few seconds), so wait for that answer; asking at once would skip the refresh on a slow answer.
      await deps.network.ready;
      if (!deps.network.isOnline() || (await deps.isBlocked(inspectionId))) return;
      const row = await readPackageRow(deps.db, inspectionId);
      // A copy stamped in the future (the clock moved back) is not "fresh": only an age within [0, min) is.
      const age = row === null ? 0 : deps.clock.now() - row.refreshed_at;
      if (row === null || (age >= 0 && age < OPEN_REFRESH_MIN_AGE_MS)) return;
      // Asked once per open: remembered only when a request is really made, so a skipped check can be made again.
      if (askedOnOpen.has(inspectionId)) return;
      askedOnOpen.add(inspectionId);
      try {
        deps.onCheckingForUpdates?.(inspectionId, true);
      } catch (error) {
        deps.report(error);
      }
      try {
        await afterOpen(inspectionId);
      } finally {
        try {
          deps.onCheckingForUpdates?.(inspectionId, false);
        } catch (error) {
          deps.report(error);
        }
      }
    } catch (error) {
      deps.report(error);
    }
  };
}

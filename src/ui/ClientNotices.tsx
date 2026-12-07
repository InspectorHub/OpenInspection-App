import { useEffect, useState } from 'react';
import { clientPolicy, factsFor } from '../app/client-state';
import type { AppServices } from '../app/compose';
import type { DesktopSettingsPort } from '../desktop/updater-port';
import { useClientState } from '../app/use-client-state';
import { lockDaysRemaining } from '../offline/lock';
import { loadLockState } from '../offline/lock-state';
import { useExpiryNotice } from './BuildExpiry';
import { ReconcileUnsupported } from './ReconcileUnsupported';
import { ServerTooOld } from './ServerTooOld';
import { TestflightExpiry } from './TestflightExpiry';
import { UpdateRecommended } from './UpdateRecommended';
import { UpgradeRequired } from './UpgradeRequired';

export interface ClientNoticesProps {
  services: AppServices;
  /** The server this session belongs to. Facts about any other server are ignored. */
  origin: string;
  locale?: string;
  desktop?: DesktopSettingsPort;
}

/**
 * Whole days until the offline lock lands, or null when it cannot be dated or the read failed. Read once when the
 * notices mount: the work list is short-lived, and the lock monitor re-evaluates every minute while it is shown.
 */
function useLockDaysRemaining(services: AppServices): number | null {
  const [days, setDays] = useState<number | null>(null);
  useEffect(() => {
    let current = true;
    loadLockState(services.db).then(
      (input) => {
        if (current) setDays(lockDaysRemaining(input.lastVerifiedAt, input.offlineMaxDays, services.clock.now()));
      },
      () => {
        if (current) setDays(null);
      },
    );
    return () => {
      current = false;
    };
  }, [services.db, services.clock]);
  return days;
}

/**
 * What the client has learned about the server and about its own build, as the notices above the work. Renders nothing when there
 * is none. These panels have second-level headings: put this component after the screen's own first-level heading.
 */
export function ClientNotices({ services, origin, locale, desktop }: ClientNoticesProps) {
  const state = useClientState(services.clientState);
  const expiry = useExpiryNotice(services);
  const facts = factsFor(state, origin);
  const policy = clientPolicy(state, origin);
  const showUpdateRequired = !policy.canEdit;
  const showServerTooOld = !policy.canSync;
  const showRecommended = facts.bannerVisible && policy.canEdit;
  const showReconcile = facts.reconcileNoticeVisible;
  const lockDays = useLockDaysRemaining(services);
  // The lock warning belongs on the work list only in the last day: any earlier and it is noise above every job.
  // A lock that has already landed shows nothing here — the lock screen is showing instead.
  const showLockWarning = lockDays !== null && lockDays >= 0 && lockDays <= 1;
  if (!showUpdateRequired && !showServerTooOld && !showRecommended && !showReconcile && expiry === null && !showLockWarning) return null;
  return (
    <div className="flex flex-col gap-3">
      {showLockWarning && (
        <p role="status" className="rounded-ih-card bg-ih-watch-bg px-3 py-2 text-sm font-bold text-ih-watch-fg">
          {lockDays === 0
            ? 'This device locks today. Sign in while you have a connection to keep working offline.'
            : 'This device locks in 1 day. Sign in while you have a connection to keep working offline.'}
        </p>
      )}
      {showUpdateRequired && <UpgradeRequired platform={services.platform} downloadUrl={facts.downloadUrl} openExternal={services.openExternal} desktop={desktop} />}
      {showServerTooOld && <ServerTooOld />}
      {showRecommended && <UpdateRecommended platform={services.platform} downloadUrl={facts.downloadUrl} openExternal={services.openExternal} onDismiss={() => services.clientState.dismissBanner(origin)} desktop={desktop} />}
      {expiry !== null && <TestflightExpiry notice={expiry} {...(locale === undefined ? {} : { locale })} />}
      {showReconcile && <ReconcileUnsupported onDismiss={() => services.clientState.dismissReconcileNotice(origin)} />}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import type { AppServices } from '../app/compose';
import { countAtRisk, type AtRisk } from '../offline/at-risk';
import { clearLocalData } from '../offline/clear-local-data';
import type { LockReason } from '../offline/lock';
import { loadTenantName, lastSessionServerTime, type LockOutcome } from '../offline/lock-state';
import { verifyOnline } from '../offline/verify-online';
import { countWaitingUploads } from '../offline/waiting';
import { atRiskLines, COUNT_UNKNOWN } from './ClearLocalDataControl';
import { ConfirmDialog } from './ConfirmDialog';
import { BuildExpiry } from './BuildExpiry';
import { Body, Button, Heading, Notice, Screen } from './kit';
import { useActionLatch } from './latch';
import { SignOutControl } from './SignOutControl';
import { unregisterPushDevice } from '../app/sign-out';

export interface LockedProps {
  services: AppServices;
  origin: string;
  reason: LockReason;
  /** The lock was evaluated again (after "Verify online"): unlocked, or locked for this or another reason. */
  onOutcome(outcome: LockOutcome): void;
  /** The person chose to sign in again, or the server refused the session while verifying. Local data is untouched. */
  onSignInRequired(): void;
  /** Local data was cleared; the person can sign in again to the same server. */
  onCleared(): void;
  /**
   * Hands the unsent data to the export. The button is shown only when this is supplied, so the screen
   * never offers an action the app cannot perform.
   */
  onExport?(): void;
  /** The person signed out from the lock screen. Local data is untouched. The button is shown only when this is supplied. */
  onSignedOut?(): void;
}

const HEADINGS: Record<LockReason, string> = {
  expired: 'Verification needed',
  clock: 'Check your date and time',
  revoked: 'This device can no longer upload',
};

const FALLBACK_COMPANY = 'your company';

const CLEAR_DESCRIPTION =
  'This permanently removes the inspections, photos and changes that have not been uploaded from this device. This cannot be undone.';

const SECOND_DESCRIPTION = 'These items exist only on this device. Once removed they cannot be recovered. Export them first if you may need them.';

const CLOCK_STILL_BEHIND =
  'Your date or time still looks wrong to the app or the server. Correct them in your device settings, then verify again.';

/**
 * The server answered the verification but gave no date and time to check the clock against, so
 * verifying cannot re-anchor the reference and cannot unlock the device — whatever the clock says.
 * Say so plainly instead of repeating "verify again": the only way out is to export the unsent
 * data and clear local data. (When the server did give a time and it disagreed with the clock, the
 * clock really is still wrong and CLOCK_STILL_BEHIND applies instead.)
 */
const CLOCK_NO_SERVER_TIME =
  'Verifying could not unlock this device: the server gave no date and time to check the clock against. Correct the date and time in your device settings and try again — or, if they are already right, export your unsent data and clear local data to sign in again.';

function reasonText(reason: LockReason, company: string): string {
  switch (reason) {
    case 'expired':
      return 'This device has been offline longer than your company allows. Connect to the internet and verify to keep working. Nothing on this device has been deleted.';
    case 'clock':
      return 'The date or time on this device does not match what the app has already seen. Correct them in your device settings (automatic date and time works best). Until the clock is right the app stays locked. Once it is right, verifying online can then re-check it when the server supports it. Nothing on this device has been deleted.';
    case 'revoked':
      return `This data belongs to ${company}. Export it and give it to your company, or clear it from this device.`;
  }
}

/** "1 item" / "3 items". */
function items(count: number): string {
  return `${String(count)} ${count === 1 ? 'item' : 'items'}`;
}

/**
 * Shown instead of the work screens when the offline period, the clock or a revocation says the local
 * data must stay closed. It offers only what is true for the reason: verifying online (expired, clock),
 * exporting (when the app can), and clearing the device. Nothing here deletes anything on its own.
 */
export function Locked({ services, origin, reason, onOutcome, onSignInRequired, onCleared, onExport, onSignedOut }: LockedProps) {
  const [waiting, setWaiting] = useState<number | null>(null);
  const [company, setCompany] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [step, setStep] = useState<'closed' | 'first' | 'second'>('closed');
  /** What the count found when the first question was confirmed; null when the count failed. */
  const [risk, setRisk] = useState<AtRisk | null>(null);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [leftover, setLeftover] = useState<number | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const latch = useActionLatch();

  useEffect(() => {
    let current = true;
    void Promise.all([countWaitingUploads(services.db), loadTenantName(services.db)]).then(
      ([count, name]) => {
        if (!current) return;
        setWaiting(count);
        setCompany(name);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [services.db, reason]);

  async function verify(): Promise<void> {
    setNotice(null);
    setVerifying(true);
    try {
      const result = await verifyOnline(services, origin);
      switch (result.kind) {
        case 'unlocked':
          onOutcome({ locked: false });
          return;
        case 'locked':
          if (result.reason === 'clock') setNotice(lastSessionServerTime() === 'none' ? CLOCK_NO_SERVER_TIME : CLOCK_STILL_BEHIND);
          onOutcome({ locked: true, reason: result.reason });
          break;
        case 'sign_in_required':
          onSignInRequired();
          return;
        case 'retry':
          setNotice(result.cause === 'offline' ? 'Could not reach the server. Check your connection and try again.' : 'The server could not verify this device right now. Try again in a moment.');
          break;
      }
    } catch {
      setNotice('Verification did not finish. Try again.');
    }
    setVerifying(false);
  }

  /**
   * The first confirmation. What would be lost is counted right now; when anything has not reached the server (or the count
   * cannot be made) the person is asked a second time with the count in front of them, and nothing is removed yet.
   */
  async function advance(): Promise<void> {
    setClearError(null);
    setClearing(true);
    let fresh: AtRisk | null = null;
    try {
      fresh = await countAtRisk(services.db);
    } catch {
      fresh = null;
    }
    if (fresh === null || fresh.total > 0) {
      setRisk(fresh);
      setStep('second');
      setClearing(false);
      return;
    }
    await clear();
  }

  async function clear(): Promise<void> {
    setClearError(null);
    setClearing(true);
    try {
      // As in Settings' clear: push unregisters first, while the sign-in can
      // still prove itself (best-effort — a revoked device may be refused).
      await unregisterPushDevice(services, [origin]);
      const result = await clearLocalData(services.db, services.files, services.clock.now());
      await services.tokens.signOut(origin).catch(() => undefined);
      if (result.filesFailed.length > 0) {
        setStep('closed');
        setLeftover(result.filesFailed.length);
        setClearing(false);
        return;
      }
      onCleared();
    } catch {
      setClearError('Local data could not be cleared. Try again.');
      setClearing(false);
    }
  }

  function closeDialog(): void {
    setStep('closed');
    setClearError(null);
    trigger.current?.focus();
  }

  if (leftover !== null) {
    return (
      <Screen>
        <Heading>Local data cleared</Heading>
        <Notice tone="watch">{`${items(leftover)} could not be removed from this device's storage. The records are gone, but ${leftover === 1 ? 'a photo file' : 'some photo files'} may remain until the app is uninstalled.`}</Notice>
        <Button onClick={onCleared}>Continue</Button>
      </Screen>
    );
  }

  const canVerify = reason !== 'revoked';
  /**
   * The export button. On a revoked device it goes first and primary: export is the action that
   * matters there, because signing in again may only repeat the refusal. Everywhere else it stays
   * second and secondary. It is shown only when the screen was given an export to hand the data to.
   */
  const exportButton =
    onExport === undefined ? null : (
      <Button variant={reason === 'revoked' ? 'primary' : 'secondary'} disabled={verifying} onClick={onExport}>
        Export unsent data
      </Button>
    );
  return (
    <Screen>
      <Heading>{HEADINGS[reason]}</Heading>
      <BuildExpiry services={services} />
      <Body>{reasonText(reason, company ?? FALLBACK_COMPANY)}</Body>
      {waiting !== null && (
        <p data-testid="waiting-count" className="text-base font-semibold text-ih-fg-1">
          {reason === 'revoked' ? `${items(waiting)} on this device ${waiting === 1 ? 'was' : 'were'} not uploaded` : `${items(waiting)} waiting to upload`}
        </p>
      )}
      {reason === 'revoked' && (
        <Body>
          The app can&apos;t tell whether your access was removed, your password changed, or your role changed. If this was a mistake, sign in again with the same
          account to keep working with this data.
        </Body>
      )}
      {notice && <Notice tone="bad">{notice}</Notice>}
      {reason === 'revoked' && <Body>Export your unsent work first — you may not be able to sign back in.</Body>}
      <div className="flex flex-col gap-3">
        {reason === 'revoked' && exportButton}
        {reason === 'revoked' && (
          <Button
            variant="secondary"
            disabled={verifying}
            onClick={() =>
              void latch(() => {
                try {
                  onSignInRequired();
                } catch {
                  setNotice('Could not open sign-in. Try again.');
                }
                return Promise.resolve();
              })
            }
          >
            Sign in again
          </Button>
        )}
        {canVerify && (
          <Button busy={verifying} onClick={() => void latch(verify)}>
            Verify online
          </Button>
        )}
        {reason !== 'revoked' && exportButton}
        <Button ref={trigger} variant="secondary" disabled={verifying} onClick={() => setStep('first')}>
          Clear local data
        </Button>
        {onSignedOut && <SignOutControl services={services} origin={origin} onSignedOut={onSignedOut} />}
      </div>
      {step === 'first' && (
        <ConfirmDialog
          title="Clear local data?"
          description={CLEAR_DESCRIPTION}
          confirmLabel="Clear local data"
          busy={clearing}
          error={clearError}
          onConfirm={() => void latch(advance)}
          onCancel={closeDialog}
        />
      )}
      {step === 'second' && (
        <ConfirmDialog
          title={risk === null ? 'Delete data that may not be uploaded?' : `Delete ${items(risk.total)} that ${risk.total === 1 ? 'is' : 'are'} not uploaded?`}
          description={SECOND_DESCRIPTION}
          details={
            risk === null ? (
              <Notice tone="watch">{COUNT_UNKNOWN}</Notice>
            ) : (
              <ul data-testid="at-risk" className="list-disc pl-5 text-base font-semibold text-ih-fg-1">
                {atRiskLines(risk).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )
          }
          confirmLabel="Delete everything"
          cancelLabel="Keep my data"
          destructive
          busy={clearing}
          error={clearError}
          onConfirm={() => void latch(clear)}
          onCancel={closeDialog}
        />
      )}
    </Screen>
  );
}

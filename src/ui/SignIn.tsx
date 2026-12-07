import { useEffect, useState } from 'react';
import type { CompatNotice } from '../app/compat-notice';
import type { AppServices } from '../app/compose';
import { PENDING_LOGIN_TTL_MS } from '../auth/auth-session';
import { isAuthError, type IdentityMismatch } from '../auth/errors';
import type { SignInResult } from '../auth/pkce-login';
import { realTimers, type TimerPort } from '../collab/timers';
import type { Network } from '../platform/network';
import { useOnline } from './worklist/useOnline';
import { BuildExpiry } from './BuildExpiry';
import { IdentityMismatchPanel } from './IdentityMismatchPanel';
import { BackLink, Body, Button, Heading, Notice, Screen } from './kit';
import { useActionLatch } from './latch';
import { messageFor, NOTICE_MESSAGES } from './messages';
import { useUpdateLink } from './update-link';
import { useBackHandler } from './use-back-handler';

export interface SignInProps {
  services: AppServices;
  origin: string;
  /** The server ended the session. Local data is untouched and the text says so. */
  relogin: boolean;
  notices: CompatNotice[];
  /** The server's update address, when setup read one just now; omitted where no fresh compat was read (relogin, lock). Only the update-required notice uses it. */
  downloadUrl?: string | null;
  onSignedIn(result: SignInResult): void;
  onChangeServer(): void;
  /** True while a clear of the device's data (offered after a sign-in as a different account) runs, as in Settings. */
  onWiping?(wiping: boolean): void;
  /** Present when this screen was reached from the lock screen: returns to it, with the lock evaluated again. */
  onBack?(): void;
  /** Link state. Without it the page's own online and offline events are used. */
  network?: Pick<Network, 'online' | 'onChange'>;
  /** The timers behind the sign-in countdown. Defaults to the real ones. */
  timers?: TimerPort;
}

/** Signing in needs a connection, and the local work is safe meanwhile: shown before the browser opens when there is no link, and in the relogin copy. */
const OFFLINE_SIGN_IN = 'You need an internet connection to sign in — your work on this device is safe until then.';

/** "10:00", "9:59", "0:00": whole seconds left, never below zero. */
export function formatSignInCountdown(msRemaining: number): string {
  const totalSeconds = Math.max(0, Math.ceil(msRemaining / 1000));
  return `${String(Math.floor(totalSeconds / 60))}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

export function SignIn({ services, origin, relogin, notices, downloadUrl, onSignedIn, onChangeServer, onWiping, onBack, network, timers = realTimers }: SignInProps) {
  const { flow } = services;
  const updateLink = useUpdateLink(downloadUrl ?? null, services.openExternal);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the account that signed in is not the one whose data is on this device: the panel replaces the one-line error.
  const [mismatch, setMismatch] = useState<IdentityMismatch | null>(null);
  const [cleared, setCleared] = useState(false);
  const [browserClosed, setBrowserClosed] = useState(false);
  /** Link state, or null until it is known: an unknown link never blocks a sign-in. */
  const online = useOnline(network);
  /** When the waiting sign-in expires (the login session's own time limit); null while idle. */
  const [deadline, setDeadline] = useState<number | null>(null);
  /** The clock reading the countdown was last rendered from; re-read once a second while waiting. */
  const [nowMs, setNowMs] = useState(() => services.clock.now());
  const latch = useActionLatch();

  // The same Back as the button: reached from the lock screen, back returns to it. While a login page is open the press is
  // used up (the sign-in is cancelled with its own button), so it can never leave the app in the middle of a sign-in.
  useBackHandler(() => {
    if (busy) return true;
    if (!onBack) return false;
    onBack();
    return true;
  });

  useEffect(() => {
    if (!busy) return undefined;
    return flow.onBrowserClosed(() => setBrowserClosed(true));
  }, [busy, flow]);

  // The countdown ticks once a second while a sign-in is waiting, from the same clock the app
  // reads everywhere else. No live region: a value that changes every second would spam a screen reader.
  useEffect(() => {
    if (deadline === null) return undefined;
    const handle = timers.setTimeout(() => setNowMs(services.clock.now()), 1000);
    return () => timers.clearTimeout(handle);
  }, [deadline, nowMs, services.clock, timers]);

  async function signIn(): Promise<void> {
    setError(null);
    setMismatch(null);
    setBrowserClosed(false);
    // No link, no browser: opening the sign-in page offline fails in the browser and reports a generic failure.
    if (online === false) {
      setError(OFFLINE_SIGN_IN);
      return;
    }
    setDeadline(services.clock.now() + PENDING_LOGIN_TTL_MS);
    setBusy(true);
    try {
      const result = await flow.signIn(origin);
      setDeadline(null);
      onSignedIn(result);
    } catch (err) {
      // A cancel is the person's own choice: back to the button, with nothing to explain.
      if (isAuthError(err) && err.code === 'identity_mismatch' && err.mismatch) setMismatch(err.mismatch);
      else if (!(isAuthError(err) && err.code === 'sign_in_cancelled')) setError(messageFor(err));
      setDeadline(null);
      setBusy(false);
    }
  }

  return (
    <Screen>
      {onBack && !busy && <BackLink label="Lock screen" ariaLabel="Back to lock screen" onClick={onBack} />}
      <Heading>{relogin ? 'Sign in again' : 'Sign in'}</Heading>
      <BuildExpiry services={services} />
      <Body>
        {relogin
          ? `Your session on this server ended. The inspections and photos saved on this device are kept; signing in again picks up where you left off. ${OFFLINE_SIGN_IN}`
          : 'You will sign in on a page from your server, then come back here.'}
      </Body>
      <p data-testid="server-origin" className="break-all font-ih-mono text-sm text-ih-fg-3">
        {origin}
      </p>
      {notices.map((notice) => (
        <Notice key={notice} tone="watch">
          {NOTICE_MESSAGES[notice]}
          {notice === 'update_required' &&
            (updateLink.href !== null ? (
              <>
                {' '}
                <button type="button" className="font-semibold underline" onClick={updateLink.open}>
                  {services.platform === 'ios' ? 'Open TestFlight' : 'Download update'}
                </button>
                {updateLink.failed && <span role="alert"> The update link could not be opened. Try again, or ask your administrator.</span>}
              </>
            ) : (
              <span> {services.platform === 'ios' ? 'Open the TestFlight app to install the latest build.' : 'Ask your administrator for the latest version of the app.'}</span>
            ))}
        </Notice>
      ))}
      {cleared && <Notice tone="info">This device&apos;s data was removed. Sign in to start fresh with this account.</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}
      {mismatch && !busy && (
        <IdentityMismatchPanel
          services={services}
          origin={origin}
          mismatch={mismatch}
          onKeep={() => setMismatch(null)}
          onCleared={() => {
            setMismatch(null);
            setCleared(true);
          }}
          {...(onWiping ? { onWiping } : {})}
        />
      )}
      {busy && browserClosed && <Notice tone="info">The sign-in page was closed. If you did not finish signing in, tap Cancel and try again.</Notice>}
      {busy && deadline !== null && (
        <>
          <p data-testid="sign-in-countdown" className="text-base font-semibold text-ih-fg-1">
            Sign-in expires in {formatSignInCountdown(deadline - nowMs)}
          </p>
          <Body>
            Finish signing in on the page that just opened, and keep this app open until it completes. If the sign-in page is closed, or this app is closed
            before it finishes, the sign-in can&apos;t complete — tap Cancel and try again.
          </Body>
        </>
      )}
      <div className="flex flex-col gap-3">
        {busy ? (
          <>
            <Button busy>
              Waiting for sign-in
            </Button>
            <Button variant="secondary" onClick={() => flow.cancel()}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            {/* The panel has its own two ways forward; a second "Sign in" under it would repeat the attempt that was just refused. */}
            {!mismatch && <Button onClick={() => void latch(signIn)}>Sign in</Button>}
            <Button variant="quiet" onClick={onChangeServer}>
              Use a different server
            </Button>
          </>
        )}
      </div>
    </Screen>
  );
}

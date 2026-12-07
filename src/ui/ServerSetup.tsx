import { useEffect, useId, useState, type FormEvent } from 'react';
import { compatNotices, type CompatNotice } from '../app/compat-notice';
import type { AppServices } from '../app/compose';
import { connectToServer } from '../app/connect';
import { isAuthError } from '../auth/errors';
import { parseServerUrl } from '../auth/server-config';
import { loadServerHistory } from '../auth/server-history';
import { DevDiagnostics } from './dev-diagnostics';
import { BuildExpiry } from './BuildExpiry';
import { BackLink, Body, Button, Heading, INPUT_CLASSES, Notice, Screen } from './kit';
import { useActionLatch } from './latch';
import { messageFor, NATIVE_LOGIN_HELP } from './messages';
import { useBackHandler } from './use-back-handler';

/** The hosted service's engine address (APP_BASE_URL of the engine's SaaS deployment). */
export const DEFAULT_SERVER_URL = 'https://app.inspectorhub.io';

export interface ServerSetupProps {
  services: AppServices;
  /** The server's update address rides along: the sign-in screen links it when an update is required. Null when the server gave none. */
  onConnected(origin: string, notices: CompatNotice[], downloadUrl: string | null): void;
  initialUrl?: string;
  /** Set when boot found a stored address that no longer parses: the field shows it, with this notice instead of a blank field. */
  invalidStored?: boolean;
  /** Set when the person reached this screen from sign-in: the way back to it. A first-run setup has nothing to go back to. */
  onBack?(): void;
  /**
   * Lets a test turn the development-only switch off. The switch (plain http to a non-loopback host:
   * an emulator alias, a LAN address) is also gated on the build's own DEV flag, which
   * the bundler replaces with a constant, so a release build contains neither the control nor the option.
   */
  devHttpSwitch?: boolean;
}

type Step = { kind: 'edit' } | { kind: 'confirm'; origin: string; busy: boolean };

export function ServerSetup({ services, onConnected, onBack, initialUrl = DEFAULT_SERVER_URL, invalidStored = false, devHttpSwitch = true }: ServerSetupProps) {
  const showHttpSwitch = import.meta.env.DEV && devHttpSwitch;
  const inputId = useId();
  const errorId = useId();
  const [url, setUrl] = useState(initialUrl);
  const [allowHttp, setAllowHttp] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'edit' });
  const [error, setError] = useState<string | null>(null);
  const [nativeUnavailable, setNativeUnavailable] = useState(false);
  /** Servers this device has connected to before, most recent first; null while loading, empty when none. */
  const [history, setHistory] = useState<string[] | null>(null);
  const latch = useActionLatch();

  useEffect(() => {
    let current = true;
    void loadServerHistory(services.db).then(
      (entries) => {
        if (current) setHistory(entries);
      },
      () => {
        if (current) setHistory([]);
      },
    );
    return () => {
      current = false;
    };
  }, [services.db]);

  // Back from the address check returns to the address, like "Change address"; while connecting it is used up and does nothing.
  // From the address itself, back returns to sign-in when that is where the person came from.
  useBackHandler(() => {
    if (step.kind !== 'confirm') {
      if (!onBack) return false;
      onBack();
      return true;
    }
    if (!step.busy) setStep({ kind: 'edit' });
    return true;
  });

  function review(event: FormEvent): void {
    event.preventDefault();
    try {
      const origin = parseServerUrl(url, { allowInsecureHttp: showHttpSwitch && allowHttp });
      setError(null);
      setStep({ kind: 'confirm', origin, busy: false });
    } catch (err) {
      setError(messageFor(err, 'invalid_server_url'));
    }
  }

  async function connect(origin: string): Promise<void> {
    setError(null);
    setNativeUnavailable(false);
    setStep({ kind: 'confirm', origin, busy: true });
    try {
      const compat = await connectToServer(services, origin);
      onConnected(origin, compatNotices(compat, services.appVersion), compat.downloadUrl);
    } catch (err) {
      setError(messageFor(err, 'server_unreachable'));
      setNativeUnavailable(isAuthError(err) && err.code === 'native_login_unavailable');
      setStep({ kind: 'confirm', origin, busy: false });
    }
  }

  if (step.kind === 'confirm') {
    const { origin, busy } = step;
    return (
      <Screen>
        <Heading>Connect to this server?</Heading>
        <div className="rounded-ih-card border border-ih-border-strong bg-ih-bg-muted px-4 py-3">
          <p data-testid="canonical-origin" className="break-all font-ih-mono text-lg text-ih-fg-1">
            {origin}
          </p>
        </div>
        <Body>Check that this is the address your company gave you. You will sign in on this server.</Body>
        {error && <Notice tone="bad">{error}</Notice>}
        {nativeUnavailable && <Notice tone="info">{NATIVE_LOGIN_HELP}</Notice>}
        <div className="flex flex-col gap-3">
          <Button busy={busy} onClick={() => void latch(() => connect(origin))}>
            {busy ? 'Connecting' : 'Connect'}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => setStep({ kind: 'edit' })}>
            Change address
          </Button>
        </div>
      </Screen>
    );
  }

  return (
    <Screen>
      {onBack && <BackLink label="Sign in" ariaLabel="Back to sign in" onClick={onBack} />}
      <Heading>Choose your server</Heading>
      <BuildExpiry services={services} />
      {invalidStored && <Notice tone="watch">This saved address isn&apos;t valid any more. Check it and try again.</Notice>}
      <form className="flex flex-col gap-4" onSubmit={review} noValidate>
        <div className="flex flex-col gap-2">
          <label htmlFor={inputId} className="text-base font-semibold text-ih-fg-1">
            Server address
          </label>
          <input
            id={inputId}
            type="url"
            inputMode="url"
            enterKeyHint="go"
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="url"
            spellCheck={false}
            placeholder="https://app.example.com"
            className={INPUT_CLASSES}
            value={url}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setUrl(event.target.value);
              setError(null);
            }}
          />
        </div>
        {showHttpSwitch && (
          <label className="flex min-h-11 items-center gap-3 text-base text-ih-fg-2">
            <input type="checkbox" className="size-5 accent-ih-primary" checked={allowHttp} onChange={(event) => setAllowHttp(event.target.checked)} />
            Allow plain http (development only)
          </label>
        )}
        {error && (
          <div id={errorId}>
            <Notice tone="bad">{error}</Notice>
          </div>
        )}
        <Button type="submit">Continue</Button>
      </form>
      {history !== null && history.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-base font-semibold text-ih-fg-1">Previously used</p>
          <div className="flex flex-col gap-3">
            {history.map((entry) => (
              <Button
                key={entry}
                variant="secondary"
                onClick={() => {
                  // Entries are origins the device already connected to, so they go straight to the check step.
                  setUrl(entry);
                  setError(null);
                  setStep({ kind: 'confirm', origin: entry, busy: false });
                }}
              >
                <span className="break-all font-ih-mono text-sm">{entry}</span>
              </Button>
            ))}
          </div>
        </div>
      )}
      <DevDiagnostics services={services} origin={null} />
    </Screen>
  );
}

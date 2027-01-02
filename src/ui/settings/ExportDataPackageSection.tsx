/**
 * Electron-only Settings section for the tenant data-package export (A-3).
 * The web app never renders this. The main process owns the export; this panel
 * collects the step-up password, starts the run, and shows progress/result from
 * the `dataPackage` event stream. No bytes and no secrets pass through the UI
 * state: the bearer is fetched on demand and handed to the main process for the
 * one run, and the step-up password is never stored after submit.
 */
import { useEffect, useRef, useState } from 'react';
import { FORMAT_LOCALE } from '../../platform/format-locale';
import { getDesktopBridge } from '../../desktop/bridge';
import type { DataPackageExportEvent, DataPackageProgressView, DataPackageResultView } from '../../../electron/shared/ipc-contract.ts';
import { Button, INPUT_CLASSES } from '../kit';
import { useShellStrings, type ShellStrings } from '../shell-strings';

export interface ExportDataPackageSectionProps {
  readonly origin: string;
  /** Live native owner bearer, fetched at submit time (never cached here). */
  readonly getBearer: () => Promise<string | null>;
  readonly deviceLabel: string;
  readonly clientKind: string;
}

type Phase = 'idle' | 'prompting' | 'running' | 'done' | 'error';

/** A main-process error code is never shown as written; each known code gets its fixed sentence. */
function exportErrorText(code: string, strings: ShellStrings): string {
  switch (code) {
    case 'step-up-failed':
      return strings.packagePasswordNotAccepted;
    case 'busy':
      return strings.packageJobBusy;
    case 'not-signed-in':
      return strings.packageExportSignInRequired;
    default:
      return strings.packageExportFailed;
  }
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The closed IPC code a bridge rejection carries, when it carries one. */
function rejectionCode(error: unknown): string | undefined {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? (error as { code: unknown }).code
    : undefined;
  return typeof code === 'string' ? code : undefined;
}

export function ExportDataPackageSection(props: ExportDataPackageSectionProps) {
  const strings = useShellStrings();
  const [phase, setPhase] = useState<Phase>('idle');
  const [password, setPassword] = useState('');
  const [progress, setProgress] = useState<DataPackageProgressView | null>(null);
  // Estimate arrives only on the first progress event; keep it in its own state
  // so subsequent progress updates do not wipe the preview from the screen.
  const [estimate, setEstimate] = useState<DataPackageProgressView['estimate']>(undefined);
  const [result, setResult] = useState<DataPackageResultView | null>(null);
  // The code, not the sentence: the sentence is derived from the current
  // shell strings at render, so switching language rewords a shown error.
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = getDesktopBridge().dataPackage.onEvent((event: DataPackageExportEvent) => {
        if (!alive.current) return;
        if (event.kind === 'progress') {
          setProgress(event.progress);
          if (event.progress.estimate) setEstimate(event.progress.estimate);
        }
        else if (event.kind === 'done') { setResult(event.result); setAcknowledged(false); setPhase('done'); }
        else { setErrorCode(event.code); setPhase('error'); }
      });
    } catch {
      // Not inside the desktop client (e.g. a Capacitor build); section is inert.
    }
    return () => { alive.current = false; unsubscribe?.(); };
  }, []);

  const submit = async (): Promise<void> => {
    const secret = password;
    // Clear the secret from component state before any await — a rejected token
    // fetch must not leave the password sitting in the input. The previous
    // attempt's error code goes too, so this attempt cannot re-show it.
    setPassword('');
    setErrorCode(null);
    try {
      const bearer = await props.getBearer();
      if (!bearer || secret.length === 0) {
        if (alive.current) { setErrorCode('not-signed-in'); setPhase('error'); }
        return;
      }
      setProgress(null);
      setEstimate(undefined);
      setResult(null);
      setErrorCode(null);
      setPhase('running');
      await getDesktopBridge().dataPackage.startExport({
        serverUrl: props.origin, bearer, stepUpPassword: secret,
        deviceLabel: props.deviceLabel, clientKind: props.clientKind,
      });
    } catch (error) {
      if (!alive.current) return;
      // A job failure also emits its specific error event, which sets the
      // code; keep whatever it set. The job gate refusing a second job
      // rejects as `busy` before the handler runs and no event follows,
      // so the busy sentence has to come from the rejection itself.
      if (rejectionCode(error) === 'busy') setErrorCode('busy');
      setPhase('error');
    }
  };

  const cancel = async (): Promise<void> => {
    try { await getDesktopBridge().dataPackage.cancelExport(); } catch { /* already finished */ }
  };
  const pause = async (): Promise<void> => {
    try { await getDesktopBridge().dataPackage.pauseExport(); } catch { /* already finished */ }
  };
  const resume = async (): Promise<void> => {
    try { await getDesktopBridge().dataPackage.resumeExport(); } catch { /* already finished */ }
  };

  return (
    <section aria-labelledby="dp-export-heading" className="flex flex-col gap-3">
      <h2 id="dp-export-heading" className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">
        Complete data package
      </h2>
      <p className="text-sm text-ih-fg-2">
        Export everything for this company — including photos, signed records and reports — into this app's data
        folder on this computer. The file is plaintext and contains personal information, so move it somewhere
        secure and delete the copy here; clearing local data removes it.
      </p>

      {phase === 'idle' && <Button onClick={() => setPhase('prompting')}>Start export</Button>}

      {phase === 'prompting' && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label htmlFor="dp-step-up" className="text-sm text-ih-fg-2">Re-enter your password to confirm</label>
          <input
            id="dp-step-up"
            type="password"
            autoComplete="current-password"
            className={INPUT_CLASSES}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div className="flex gap-2">
            <Button type="submit">Confirm</Button>
            <Button variant="secondary" onClick={() => { setPhase('idle'); setPassword(''); }}>Cancel</Button>
          </div>
        </form>
      )}

      {phase === 'running' && (
        <div role="status" className="flex flex-col gap-2">
          {estimate && (
            <p className="text-sm text-ih-fg-2">
              Estimated: {estimate.rows.toLocaleString(FORMAT_LOCALE)} rows,
              {' '}{Math.round(estimate.bytes / 1024 / 1024).toLocaleString(FORMAT_LOCALE)} MB,
              {' '}about {estimate.days} day{estimate.days === 1 ? '' : 's'}.
            </p>
          )}
          <p className="text-sm text-ih-fg-2">
            {progress?.paused ? 'Paused.' : progress
              ? `${progress.rows.toLocaleString(FORMAT_LOCALE)} rows, ${progress.media} media processed`
              : 'Preparing…'}
          </p>
          <div className="flex gap-2">
            {progress?.paused
              ? <Button onClick={() => void resume()}>Resume export</Button>
              : <Button variant="secondary" onClick={() => void pause()}>Pause export</Button>}
            <Button variant="secondary" onClick={() => void cancel()}>Cancel export</Button>
          </div>
        </div>
      )}

      {phase === 'done' && result && (
        <div role="status" className="flex flex-col gap-2 text-sm text-ih-fg-2">
          <p>Export complete.</p>
          <p className="break-all">Folder: {result.outputDir}</p>
          <p className="break-all">Manifest SHA-256: {result.manifestSha256}</p>
          <p>{count(result.rows, 'row', 'rows')}, {count(result.media, 'media file', 'media files')}, {count(result.excluded.length, 'item', 'items')} excluded.</p>
          {result.excluded.length > 0 && (
            <div className="flex flex-col gap-1">
              <p>Review the items that could not be included:</p>
              <ul className="list-disc pl-5">
                {result.excluded.map((item, i) => (
                  <li key={i}>{item.table}: could not be included</li>
                ))}
              </ul>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                />
                I understand these items are not in the export.
              </label>
            </div>
          )}
          {/* Until the owner acknowledges excluded items, render Done as a
              muted secondary button so the disabled state is visually obvious
              (a primary button at 60% opacity still looks enabled). */}
          <Button
            variant={result.excluded.length > 0 && !acknowledged ? 'secondary' : 'primary'}
            disabled={result.excluded.length > 0 && !acknowledged}
            onClick={() => setPhase('idle')}
          >
            Done
          </Button>
        </div>
      )}

      {phase === 'error' && (
        <div role="alert" className="flex flex-col gap-2">
          <p className="text-sm text-ih-bad-fg">{errorCode === null ? strings.packageExportFailed : exportErrorText(errorCode, strings)}</p>
          <Button onClick={() => setPhase('prompting')}>Try again</Button>
        </div>
      )}
    </section>
  );
}

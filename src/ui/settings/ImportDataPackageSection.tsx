/**
 * Electron-only Settings section for the tenant data-package import (A-7).
 * The web app never renders this. The main process opens the package, verifies
 * it locally, and drives the engine; this panel only collects a local file
 * path, a re-entered password, and shows progress/result from the import event
 * stream. No package bytes and no secrets pass through UI state.
 *
 * Revert is irreversible: before starting it the owner must confirm in a
 * destructive dialog that ALL imported rows will be deleted, including any
 * edited since the import.
 */
import { useEffect, useRef, useState } from 'react';
import { getDesktopBridge } from '../../desktop/bridge';
import type {
  DataPackageImportEvent, DataPackageImportResultView, DataPackageProgressView,
} from '../../../electron/shared/ipc-contract.ts';
import { ConfirmDialog } from '../ConfirmDialog';
import { Button, INPUT_CLASSES } from '../kit';
import { useShellStrings, type ShellStrings } from '../shell-strings';

export interface ImportDataPackageSectionProps {
  readonly origin: string;
  readonly getBearer: () => Promise<string | null>;
  readonly deviceLabel: string;
  readonly clientKind: string;
}

type Phase = 'idle' | 'prompting' | 'running' | 'done' | 'error';

/** Copy pinned by tests; keep reason strings short and free of markup. */
const IMPORT_INTRO = 'Restore a data package from another workspace into this one. The file is read on this computer and verified before anything is sent.';
export const REVERT_TITLE = 'Undo this import permanently?';
export const REVERT_DESCRIPTION = 'This deletes every row and photo the import created, including anything you changed since the import. It cannot be undone.';
const REVERT_CONFIRM = 'Delete imported data';

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function countsOf(result: DataPackageImportResultView | null): string {
  if (!result) return '';
  const tables = Object.keys(result.counts).length;
  const applied = Object.values(result.applied).reduce((a, b) => a + b, 0);
  const rejected = result.rejected.length;
  return `${count(applied, 'row', 'rows')} across ${count(tables, 'table', 'tables')}, ${count(result.mediaUploaded, 'photo', 'photos')}; ${count(rejected, 'row', 'rows')} rejected.`;
}

/** A main-process or server error code is never shown as written; each known code gets its fixed sentence. */
function importErrorText(code: string, strings: ShellStrings): string {
  switch (code) {
    case 'step-up-failed':
      return strings.packagePasswordNotAccepted;
    case 'no-file':
      return strings.packageImportNoFile;
    case 'could-not-pick-file':
      return strings.packageImportCouldNotPickFile;
    case 'not-signed-in':
      return strings.packageImportSignInRequired;
    case 'revert-failed':
      return strings.packageImportRevertFailed;
    case 'busy':
      return strings.packageJobBusy;
    default:
      return strings.packageImportFailed;
  }
}

/** The closed IPC code a bridge rejection carries, when it carries one. */
function rejectionCode(error: unknown): string | undefined {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? (error as { code: unknown }).code
    : undefined;
  return typeof code === 'string' ? code : undefined;
}

export function ImportDataPackageSection(props: ImportDataPackageSectionProps) {
  const strings = useShellStrings();
  const [phase, setPhase] = useState<Phase>('idle');
  const [filePath, setFilePath] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [progress, setProgress] = useState<DataPackageProgressView | null>(null);
  const [result, setResult] = useState<DataPackageImportResultView | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [revertOpen, setRevertOpen] = useState(false);
  const [revertBusy, setRevertBusy] = useState(false);
  const [revertError, setRevertError] = useState<string | null>(null);
  const alive = useRef(true);
  /**
   * Which operation a terminal event belongs to. Events carry no operation
   * identity, and main emits the specific error event before the IPC call
   * rejects — but the two travel on different channels, so the rejection
   * can be handled first and the event arrive late, even after a retry has
   * started. Each operation therefore gets an id: the one in flight is
   * `activeOp`, and an operation whose call rejected before its error
   * event was seen leaves its kind in `staleErrors`. Events arrive in
   * emission order, so the next error event after a stale entry is that
   * earlier operation's: it is drained (shown only if nothing newer is
   * running) instead of being consumed by the retry.
   *
   * Not every rejection has an event behind it: the job gate refusing a
   * second job rejects as `busy` before the handler runs, and a refused
   * call (validation, sender check) likewise emits nothing. Only a job
   * failure — `internal`, or a rejection carrying no closed code — has
   * its error event in flight, so only that queues a stale entry.
   */
  const opSeq = useRef(0);
  const activeOp = useRef<{ id: number; kind: 'import' | 'revert' } | null>(null);
  const staleErrors = useRef<Array<'import' | 'revert'>>([]);
  /**
   * Starts an operation and answers whether it is still the active one,
   * or null when one is already in flight: a repeated Confirm (or a
   * dialog re-enabled by its busy watchdog) must not start a competing
   * operation or overwrite the ownership of the one running, including
   * while its bearer lookup is still pending.
   */
  const beginOp = (kind: 'import' | 'revert'): (() => boolean) | null => {
    if (activeOp.current !== null) return null;
    opSeq.current += 1;
    const id = opSeq.current;
    activeOp.current = { id, kind };
    return () => activeOp.current?.id === id;
  };
  /**
   * The operation's call rejected. `null`: its error event was already
   * consumed (or a retry owns the panel now) — touch nothing. `busy`: the
   * job gate refused it and no event follows — show the busy sentence.
   * `no-event`: refused before the handler ran — the generic sentence is
   * final. `awaiting-event`: a job failure whose specific error event may
   * still arrive — queue it as stale for the handler above to drain, and
   * show the generic sentence until it lands.
   */
  const rejectOp = (
    isActive: () => boolean,
    kind: 'import' | 'revert',
    error: unknown,
  ): 'busy' | 'no-event' | 'awaiting-event' | null => {
    if (!isActive()) return null;
    activeOp.current = null;
    const code = rejectionCode(error);
    if (code === 'busy') return 'busy';
    if (code !== undefined && code !== 'internal') return 'no-event';
    staleErrors.current.push(kind);
    return 'awaiting-event';
  };
  /** A success event proves any queued stale error of its kind never left main (it would have arrived first). */
  const dropStale = (kind: 'import' | 'revert'): void => {
    const index = staleErrors.current.indexOf(kind);
    if (index !== -1) staleErrors.current.splice(index, 1);
  };

  useEffect(() => {
    alive.current = true;
    let unsubscribe: (() => void) | undefined;
    try {
      unsubscribe = getDesktopBridge().dataPackage.onImportEvent((event: DataPackageImportEvent) => {
        if (!alive.current) return;
        if (event.kind === 'progress') setProgress(event.progress);
        else if (event.kind === 'done') {
          if (activeOp.current?.kind === 'import') activeOp.current = null;
          dropStale('import');
          setResult(event.result); setPhase('done');
        } else if (event.kind === 'error') {
          // The specific sentence (e.g. wrong password) is shown where the
          // action was started; the IPC rejection that follows must not
          // overwrite it with the generic one (see the catches below).
          const staleKind = staleErrors.current.shift();
          if (staleKind !== undefined) {
            // An earlier operation's late error. While a retry runs it is
            // simply drained; with nothing running it still replaces the
            // generic sentence its rejection left behind.
            if (activeOp.current === null) {
              if (staleKind === 'revert') setRevertError(importErrorText(event.code, strings));
              else { setError(importErrorText(event.code, strings)); setPhase('error'); }
            }
          } else if (activeOp.current?.kind === 'revert') {
            activeOp.current = null;
            setRevertBusy(false);
            setRevertError(importErrorText(event.code, strings));
          } else {
            if (activeOp.current?.kind === 'import') activeOp.current = null;
            setError(importErrorText(event.code, strings));
            setPhase('error');
          }
        } else if (event.kind === 'reverted') {
          if (activeOp.current?.kind === 'revert') activeOp.current = null;
          dropStale('revert');
          setRevertBusy(false); setRevertOpen(false); setResult(null);
          setFilePath(null); setPassword(''); setProgress(null); setPhase('idle');
        }
      });
    } catch {
      // Not inside the desktop client; section is inert.
    }
    return () => { alive.current = false; unsubscribe?.(); };
  }, [strings]);

  const chooseFile = async (): Promise<void> => {
    try {
      const picked = await getDesktopBridge().dialogs.pickPackage();
      if (picked) { setFilePath(picked); setError(''); }
    } catch {
      setError(importErrorText('could-not-pick-file', strings));
    }
  };

  const submit = async (): Promise<void> => {
    if (!filePath) { setError(importErrorText('no-file', strings)); setPhase('error'); return; }
    // Registered (and busy) before the bearer lookup, so a repeated
    // Confirm or Enter while it is pending cannot start a second import.
    const isActive = beginOp('import');
    if (isActive === null) return;
    const secret = password;
    setStarting(true);
    let bearer: string | null;
    try {
      bearer = await props.getBearer();
    } catch {
      // Cleared outside the active check: an error event consumed during
      // the lookup already settled the panel and retired this operation,
      // but nothing else clears `starting`, and the retry it offers would
      // stay busy forever. No retry can have started meanwhile — the busy
      // Confirm and disabled input block it until this clears.
      setStarting(false);
      if (isActive()) {
        activeOp.current = null;
        setError(importErrorText('import-failed', strings));
        setPhase('error');
      }
      return;
    }
    // An error event consumed during the lookup already settled the panel.
    if (!isActive()) { setStarting(false); return; }
    if (!bearer) {
      activeOp.current = null;
      setStarting(false);
      setError(importErrorText('not-signed-in', strings)); setPhase('error'); return;
    }
    setStarting(false);
    setPhase('running');
    setProgress(null);
    setError('');
    try {
      await getDesktopBridge().dataPackage.startImport({
        serverUrl: props.origin, bearer, stepUpPassword: secret,
        deviceLabel: props.deviceLabel, clientKind: props.clientKind, packagePath: filePath,
      });
      // Keep the password in memory (the input is already unmounted by the
      // phase change) so a subsequent revert can mint its own step-up token.
    } catch (error) {
      const outcome = rejectOp(isActive, 'import', error);
      // Null: the specific error event already showed its sentence.
      if (outcome === null) return;
      // Busy: the job gate refused the import and no event follows.
      // Otherwise main emits the specific error event before rethrowing;
      // only fall back to the generic sentence when no specific one was
      // shown. If the event is still in flight it replaces the generic
      // sentence when it lands (see the stale-error drain above).
      setError((current) => (outcome === 'busy'
        ? importErrorText('busy', strings)
        : current !== '' ? current : importErrorText('import-failed', strings)));
      setPhase('error');
    }
  };

  const confirmRevert = async (): Promise<void> => {
    // Registered (and busy) before the bearer read, so a second confirm
    // cannot start a competing operation while the first is starting.
    const isActive = beginOp('revert');
    if (isActive === null) return;
    const secret = password;
    setRevertBusy(true);
    setRevertError(null);
    let bearer: string | null;
    try {
      bearer = await props.getBearer();
    } catch {
      // A rejected lookup must not leave the dialog busy with no way back.
      if (isActive()) {
        activeOp.current = null;
        setRevertBusy(false);
        setRevertError(importErrorText('revert-failed', strings));
      }
      return;
    }
    // An error event consumed during the lookup already settled the dialog.
    if (!isActive()) return;
    if (!bearer) {
      activeOp.current = null;
      setRevertBusy(false);
      setRevertError(importErrorText('not-signed-in', strings));
      return;
    }
    try {
      await getDesktopBridge().dataPackage.revertImport({
        serverUrl: props.origin, bearer, stepUpPassword: secret,
        deviceLabel: props.deviceLabel, clientKind: props.clientKind,
        packagePath: filePath ?? '',
      });
      // The 'reverted' event closes the dialog and resets the panel.
    } catch (error) {
      const outcome = rejectOp(isActive, 'revert', error);
      // Null: the specific error event already settled the dialog (or a
      // retry owns it now) — its busy state is not this call's to clear.
      if (outcome === null) return;
      setRevertBusy(false);
      // Busy: the job gate refused the revert and no event follows.
      // Otherwise, as in submit: keep the specific error event's sentence
      // if one came; if it is still in flight it lands in the dialog when
      // it arrives, unless a retry has started, in which case it is
      // drained as stale.
      setRevertError((current) => (outcome === 'busy'
        ? importErrorText('busy', strings)
        : current ?? importErrorText('revert-failed', strings)));
    }
  };

  return (
    <section className="flex flex-col gap-3 rounded-ih-card border border-ih-border p-4">
      <h2 className="font-ih-display text-lg">Restore a data package</h2>
      <p className="text-sm text-ih-fg-2">{IMPORT_INTRO}</p>

      {phase === 'idle' && (
        <div className="flex flex-col gap-2">
          <Button variant="secondary" onClick={() => void chooseFile()}>
            {filePath ? 'Choose a different file' : 'Choose package file'}
          </Button>
          {filePath && <p className="break-all text-sm text-ih-fg-3">{filePath}</p>}
          <Button disabled={!filePath} onClick={() => setPhase('prompting')}>Start import</Button>
        </div>
      )}

      {phase === 'prompting' && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <label htmlFor="import-step-up" className="text-sm text-ih-fg-2">Re-enter your password to confirm</label>
          <input
            id="import-step-up" type="password" autoComplete="current-password"
            className={INPUT_CLASSES} value={password} disabled={starting}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div className="flex gap-2">
            <Button type="submit" busy={starting}>Confirm</Button>
            <Button variant="secondary" busy={starting} onClick={() => { setPhase('idle'); setPassword(''); }}>Cancel</Button>
          </div>
        </form>
      )}

      {phase === 'running' && (
        <div role="status" className="flex flex-col gap-2">
          <p className="text-sm text-ih-fg-2">
            {progress?.paused ? 'Paused.' : progress
              ? `${progress.doneTables} of ${progress.totalTables} tables, ${progress.rows} rows`
              : 'Verifying the package…'}
          </p>
        </div>
      )}

      {phase === 'done' && result && (
        <div role="status" className="flex flex-col gap-2 text-sm text-ih-fg-2">
          <p>Import complete. {countsOf(result)}</p>
          {result.rejected.length > 0 && (
            <ul className="list-disc pl-5">
              {result.rejected.slice(0, 10).map((r, i) => (
                <li key={i}>{r.table}: a row could not be imported</li>
              ))}
            </ul>
          )}
          {result.excluded.length > 0 && (
            <p>{count(result.excluded.length, 'item was', 'items were')} not imported. Review them before deleting the package.</p>
          )}
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setPhase('idle')}>Done</Button>
            <Button variant="danger" onClick={() => { setRevertError(null); setRevertOpen(true); }}>Undo import</Button>
          </div>
        </div>
      )}

      {phase === 'error' && (
        <div role="alert" className="flex flex-col gap-2">
          <p className="text-sm text-ih-bad-fg">{error || 'The import could not be completed. Try again.'}</p>
          <Button onClick={() => setPhase('prompting')}>Try again</Button>
        </div>
      )}

      {revertOpen && (
        <ConfirmDialog
          title={REVERT_TITLE}
          description={REVERT_DESCRIPTION}
          confirmLabel={REVERT_CONFIRM}
          destructive
          busy={revertBusy}
          error={revertError}
          details={<p className="text-sm text-ih-fg-2">{countsOf(result)}</p>}
          onConfirm={() => void confirmRevert()}
          onCancel={() => { if (!revertBusy) setRevertOpen(false); }}
        />
      )}
    </section>
  );
}

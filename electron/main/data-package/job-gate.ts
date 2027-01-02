/**
 * Coordinates data-package jobs (export, import, revert) with clearing the
 * staging directory for clear-local-data. A clear that deleted staging
 * while a job was still writing it could be undone by that job recreating
 * plaintext package files after the clear returned, so clearing blocks new
 * jobs, requests cancellation, and waits for every active job to settle
 * before the wipe runs. Jobs also run one at a time: they share the
 * staging directory and the cancellation flags.
 *
 * Each job gets its own abort signal. Cancellation (a clear, or the user
 * cancelling) aborts it, and the job's HTTP client, retry sleeps and loops
 * observe the signal, so a job parked in a long Retry-After sleep or a
 * media/revert loop still settles promptly instead of holding the clear
 * (and the wipe) hostage.
 *
 * A refusal rejects with the closed IPC code `busy`, not a plain error:
 * the job never started, so no error event follows, and the renderer must
 * be able to tell that apart from a job failure (which emits its error
 * event, then rejects as `internal`).
 */
import { IpcError } from '../../shared/ipc-contract.ts';

export interface DataPackageJobGate {
  /** Runs one job with its abort signal; rejects while a clear is in progress or another job is active. */
  run<T>(job: (signal: AbortSignal) => Promise<T>): Promise<T>;
  /** Aborts the active job, if any (the user pressed cancel). */
  cancelActive(): void;
  /** Cancels and awaits active jobs, then wipes, holding new jobs out until done. */
  clear(cancel: () => void, wipe: () => Promise<void>): Promise<void>;
}

export function createDataPackageJobGate(): DataPackageJobGate {
  let active: { promise: Promise<unknown>; controller: AbortController } | null = null;
  let clearing = false;
  return {
    async run<T>(job: (signal: AbortSignal) => Promise<T>): Promise<T> {
      if (clearing) throw new IpcError('busy');
      if (active !== null) throw new IpcError('busy');
      const controller = new AbortController();
      const running = job(controller.signal);
      const entry = { promise: running, controller };
      active = entry;
      try {
        return await running;
      } finally {
        if (active === entry) active = null;
      }
    },
    cancelActive(): void {
      active?.controller.abort();
    },
    async clear(cancel: () => void, wipe: () => Promise<void>): Promise<void> {
      if (clearing) throw new IpcError('busy');
      clearing = true;
      try {
        cancel();
        active?.controller.abort();
        // Cancellation is observed at request/loop boundaries, so the job
        // may still write after it is requested: wait for it to settle,
        // whatever its outcome, before deleting anything.
        await active?.promise.catch(() => undefined);
        await wipe();
      } finally {
        clearing = false;
      }
    },
  };
}

/**
 * Coordinates data-package jobs (export, import, revert) with clearing the
 * staging directory for clear-local-data. A clear that deleted staging
 * while a job was still writing it could be undone by that job recreating
 * plaintext package files after the clear returned, so clearing blocks new
 * jobs, requests cancellation, and waits for every active job to settle
 * before the wipe runs. Jobs also run one at a time: they share the
 * staging directory and the cancellation flags.
 */
export interface DataPackageJobGate {
  /** Runs one job; rejects while a clear is in progress or another job is active. */
  run<T>(job: () => Promise<T>): Promise<T>;
  /** Cancels and awaits active jobs, then wipes, holding new jobs out until done. */
  clear(cancel: () => void, wipe: () => Promise<void>): Promise<void>;
}

export function createDataPackageJobGate(): DataPackageJobGate {
  let active: Promise<unknown> | null = null;
  let clearing = false;
  return {
    async run<T>(job: () => Promise<T>): Promise<T> {
      if (clearing) throw new Error('data-package-clearing');
      if (active !== null) throw new Error('data-package-busy');
      const running = job();
      active = running;
      try {
        return await running;
      } finally {
        if (active === running) active = null;
      }
    },
    async clear(cancel: () => void, wipe: () => Promise<void>): Promise<void> {
      if (clearing) throw new Error('data-package-clearing');
      clearing = true;
      try {
        cancel();
        // Cancellation is only observed at progress boundaries, so the job
        // may still write after it is requested: wait for it to settle,
        // whatever its outcome, before deleting anything.
        await active?.catch(() => undefined);
        await wipe();
      } finally {
        clearing = false;
      }
    },
  };
}

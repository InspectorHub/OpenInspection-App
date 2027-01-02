import { describe, expect, it, vi } from 'vitest';
import { IpcError } from '../../shared/ipc-contract.ts';
import { createDataPackageJobGate } from './job-gate';

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
};

describe('createDataPackageJobGate', () => {
  it('clear cancels and awaits the active job before wiping, and holds new jobs out', async () => {
    const gate = createDataPackageJobGate();
    const job = deferred();
    const order: string[] = [];
    const running = gate.run(async () => { await job.promise; order.push('job-settled'); });
    const clearing = gate.clear(
      () => order.push('cancel'),
      async () => { order.push('wipe'); },
    );
    await expect(gate.run(async () => {})).rejects.toMatchObject({ code: 'busy' });
    job.resolve();
    await Promise.all([running, clearing]);
    expect(order).toEqual(['cancel', 'job-settled', 'wipe']);
    await expect(gate.run(async () => 'after')).resolves.toBe('after');
  });

  it('clear aborts the active job signal, and the wipe waits for it to settle', async () => {
    const gate = createDataPackageJobGate();
    const order: string[] = [];
    const running = gate.run((signal) => new Promise<void>((_resolve, reject) => {
      signal.addEventListener('abort', () => { order.push('aborted'); reject(new Error('cancelled')); }, { once: true });
    }));
    const clearing = gate.clear(() => order.push('cancel'), async () => { order.push('wipe'); });
    await expect(running).rejects.toThrow('cancelled');
    await clearing;
    expect(order).toEqual(['cancel', 'aborted', 'wipe']);
  });

  it('cancelActive aborts only the active job; the next job gets a fresh signal', async () => {
    const gate = createDataPackageJobGate();
    const running = gate.run((signal) => new Promise<void>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
    }));
    gate.cancelActive();
    await expect(running).rejects.toThrow('cancelled');
    await expect(gate.run(async (signal) => signal.aborted)).resolves.toBe(false);
    gate.cancelActive(); // no active job: a no-op, not an error
  });

  it('a failed job does not block the wipe, and jobs do not overlap', async () => {
    const gate = createDataPackageJobGate();
    const job = deferred();
    const running = gate.run(async () => { await job.promise; throw new Error('export failed'); });
    // The refusal is the closed IPC `busy` code: the job never started, so
    // no error event follows and the renderer tells it apart that way.
    const refusal = await gate.run(async () => {}).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(IpcError);
    expect((refusal as IpcError).code).toBe('busy');
    const wipe = vi.fn(async () => {});
    const clearing = gate.clear(() => {}, wipe);
    job.resolve();
    await expect(running).rejects.toThrow('export failed');
    await clearing;
    expect(wipe).toHaveBeenCalledTimes(1);
  });
});

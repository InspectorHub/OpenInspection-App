import { useEffect, useState } from 'react';
import { realTimers, type TimerPort } from '../collab/timers';
import { countQueueSplit, countWaitingMedia, countWaitingUploads, type QueueSplit, type WaitingMedia } from '../offline/waiting';
import type { Db } from '../platform/db';

export const WAITING_POLL_MS = 3000;

/**
 * How many things on this device have not reached the server, read again every few seconds while the caller is mounted. One read
 * at a time and one timer at a time; nothing is left running after unmount. A read that fails keeps the last number. `pollMs` of 0 reads once and schedules nothing. Null until
 * the first read has answered.
 */
export function useWaitingCount(db: Db, options: { pollMs?: number; timers?: TimerPort } = {}): number | null {
  const [count, setCount] = useState<number | null>(null);
  const pollMs = options.pollMs ?? WAITING_POLL_MS;
  const timers = options.timers ?? realTimers;
  useEffect(() => {
    let active = true;
    let handle: unknown = null;
    async function tick(): Promise<void> {
      try {
        const next = await countWaitingUploads(db);
        if (active) setCount(next);
      } catch {
        // Keep the last number.
      }
      if (active && pollMs > 0) handle = timers.setTimeout(() => void tick(), pollMs);
    }
    void tick();
    return () => {
      active = false;
      if (handle !== null) timers.clearTimeout(handle);
    };
  }, [db, pollMs, timers]);
  return count;
}

/**
 * The same read, for one inspection's photos and clips: what the editor's status area names for the inspection open
 * now. Without an inspection there is nothing to name. Null until the first read has answered.
 */
export function useWaitingMedia(db: Db, inspectionId: string | undefined, options: { pollMs?: number; timers?: TimerPort } = {}): WaitingMedia | null {
  const [media, setMedia] = useState<WaitingMedia | null>(null);
  const pollMs = options.pollMs ?? WAITING_POLL_MS;
  const timers = options.timers ?? realTimers;
  useEffect(() => {
    if (inspectionId === undefined) return undefined;
    const id = inspectionId;
    let active = true;
    let handle: unknown = null;
    async function tick(): Promise<void> {
      try {
        const next = await countWaitingMedia(db, id);
        if (active) setMedia(next);
      } catch {
        // Keep the last number.
      }
      if (active && pollMs > 0) handle = timers.setTimeout(() => void tick(), pollMs);
    }
    void tick();
    return () => {
      active = false;
      if (handle !== null) timers.clearTimeout(handle);
    };
  }, [db, inspectionId, pollMs, timers]);
  return media;
}

/**
 * The queue split into waiting and needs-attention, read again every few seconds while the caller is mounted. One read
 * at a time and one timer at a time; nothing is left running after unmount. A read that fails keeps the last numbers.
 * `pollMs` of 0 reads once and schedules nothing. Null until the first read has answered.
 */
export function useQueueSplit(db: Db, options: { pollMs?: number; timers?: TimerPort } = {}): QueueSplit | null {
  const [split, setSplit] = useState<QueueSplit | null>(null);
  const pollMs = options.pollMs ?? WAITING_POLL_MS;
  const timers = options.timers ?? realTimers;
  useEffect(() => {
    let active = true;
    let handle: unknown = null;
    async function tick(): Promise<void> {
      try {
        const next = await countQueueSplit(db);
        if (active) setSplit(next);
      } catch {
        // Keep the last numbers.
      }
      if (active && pollMs > 0) handle = timers.setTimeout(() => void tick(), pollMs);
    }
    void tick();
    return () => {
      active = false;
      if (handle !== null) timers.clearTimeout(handle);
    };
  }, [db, pollMs, timers]);
  return split;
}

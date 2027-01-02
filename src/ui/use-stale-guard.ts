import { useCallback, useEffect, useRef } from 'react';

/**
 * The stale-result guard every parameterized hub load shares. `begin()`
 * starts a load and answers whether that load is still the latest one;
 * a newer `begin()`, an `invalidate()`, or unmounting makes every older
 * answer stale, so a slow reply for a previous search, range, thread or
 * inspection can never paint over the current one.
 */
export interface StaleGuard {
  /** Starts a load; the returned predicate is true only while it is the newest. */
  begin(): () => boolean;
  /** Makes every load started so far stale (the surface closed or switched). */
  invalidate(): void;
}

export function useStaleGuard(): StaleGuard {
  const sequence = useRef(0);
  useEffect(
    () => () => {
      sequence.current += 1;
    },
    [],
  );
  const begin = useCallback((): (() => boolean) => {
    sequence.current += 1;
    const mine = sequence.current;
    return () => sequence.current === mine;
  }, []);
  const invalidate = useCallback((): void => {
    sequence.current += 1;
  }, []);
  return { begin, invalidate };
}

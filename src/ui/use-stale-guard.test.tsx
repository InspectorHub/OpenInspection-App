// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useStaleGuard } from './use-stale-guard';

describe('useStaleGuard', () => {
  it('only the newest load is current; invalidate and unmount stale everything', () => {
    const { result, unmount } = renderHook(() => useStaleGuard());
    const first = result.current.begin();
    expect(first()).toBe(true);
    const second = result.current.begin();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
    act(() => result.current.invalidate());
    expect(second()).toBe(false);
    const third = result.current.begin();
    expect(third()).toBe(true);
    unmount();
    expect(third()).toBe(false);
  });
});

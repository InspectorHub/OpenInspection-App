// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useSignedInNavigation } from './use-signed-in-navigation';

describe('useSignedInNavigation applyRoute', () => {
  it('a messages route with no contact opens the inbox, not the previous conversation', () => {
    const { result } = renderHook(() => useSignedInNavigation());
    act(() => result.current.applyRoute({ kind: 'messages', contactId: 'c1' }));
    expect(result.current.tab).toBe('messages');
    expect(result.current.messageContactId).toBe('c1');
    act(() => result.current.applyRoute({ kind: 'messages', contactId: null }));
    expect(result.current.tab).toBe('messages');
    expect(result.current.messageContactId).toBeNull();
  });
});

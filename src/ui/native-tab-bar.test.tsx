// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nativeTabs, useNativeTabBar, type NativeTabBarPluginLike } from './native-tab-bar';

const labels = { work: 'Work', calendar: 'Calendar', messages: 'Messages', more: 'More' };

afterEach(() => {
  document.querySelectorAll('capacitor-native-tabs').forEach((el) => el.remove());
});

describe('nativeTabs', () => {
  it('maps labels and badges (icons live on the DOM elements)', () => {
    expect(nativeTabs(labels, { messages: 3, more: 120 })).toEqual([
      { id: 'work', title: 'Work' },
      { id: 'calendar', title: 'Calendar' },
      { id: 'messages', title: 'Messages', badge: '3' },
      { id: 'more', title: 'More', badge: '99+' },
    ]);
  });
});

describe('useNativeTabBar', () => {
  it('shows, syncs selection and forwards taps', async () => {
    const held: { listener: ((e: { id: string }) => void) | null } = { listener: null };
    const plugin: NativeTabBarPluginLike = {
      setTabs: vi.fn(),
      show: vi.fn(),
      hide: vi.fn(),
      selectTabById: vi.fn(),
      addListener: vi.fn((_event, fn) => {
        held.listener = fn;
        return { remove: () => { held.listener = null; } };
      }),
    };
    const onSelect = vi.fn();
    const { result } = renderHook(() =>
      useNativeTabBar({ enabled: true, visible: true, current: 'work', labels, badges: {}, onSelect, load: async () => plugin }),
    );
    await waitFor(() => expect(result.current).toBe(true));
    await waitFor(() => expect(plugin.show).toHaveBeenCalled());
    expect(plugin.setTabs).toHaveBeenCalledWith(expect.objectContaining({ selectedTabId: 'work' }));
    held.listener?.({ id: 'calendar' });
    expect(onSelect).toHaveBeenCalledWith('calendar');
  });

  it('hides the bar when not visible', async () => {
    const plugin: NativeTabBarPluginLike = {
      setTabs: vi.fn(),
      show: vi.fn(),
      hide: vi.fn(),
      selectTabById: vi.fn(),
      addListener: vi.fn(() => ({ remove: () => undefined })),
    };
    renderHook(() =>
      useNativeTabBar({ enabled: true, visible: false, current: 'work', labels, onSelect: vi.fn(), load: async () => plugin }),
    );
    await waitFor(() => expect(plugin.hide).toHaveBeenCalled());
  });

  it('falls back to the web bar when a setTabs/show synchronization fails', async () => {
    const plugin: NativeTabBarPluginLike = {
      setTabs: vi.fn(() => {
        throw new Error('native side gone');
      }),
      show: vi.fn(),
      hide: vi.fn(),
      selectTabById: vi.fn(),
      addListener: vi.fn(() => ({ remove: () => undefined })),
    };
    const { result } = renderHook(() =>
      useNativeTabBar({ enabled: true, visible: true, current: 'work', labels, onSelect: vi.fn(), load: async () => plugin }),
    );
    await waitFor(() => expect(plugin.setTabs).toHaveBeenCalled());
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('falls back to the web bar when the plugin fails', async () => {
    const { result } = renderHook(() =>
      useNativeTabBar({
        enabled: true,
        visible: true,
        current: 'work',
        labels,
        onSelect: vi.fn(),
        load: async () => {
          throw new Error('unimplemented');
        },
      }),
    );
    await waitFor(() => expect(result.current).toBe(false));
  });
});

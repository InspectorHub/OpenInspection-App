// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { nativeTabs, useNativeTabBar, type NativeTabBarPluginLike } from './native-tab-bar';

const labels = { work: 'Work', calendar: 'Calendar', messages: 'Messages', more: 'More' };

describe('nativeTabs', () => {
  it('maps icons, labels and badges', () => {
    expect(nativeTabs(labels, { messages: 3, more: 120 })).toEqual([
      { id: 'work', title: 'Work', systemImage: 'clipboard.fill' },
      { id: 'calendar', title: 'Calendar', systemImage: 'calendar' },
      { id: 'messages', title: 'Messages', systemImage: 'message.fill', badge: '3' },
      { id: 'more', title: 'More', systemImage: 'ellipsis.circle.fill', badge: '99+' },
    ]);
  });
});

describe('useNativeTabBar', () => {
  it('shows, syncs selection and forwards taps', async () => {
    const listener = vi.fn();
    const plugin: NativeTabBarPluginLike = {
      setTabs: vi.fn(async () => undefined),
      show: vi.fn(async () => undefined),
      hide: vi.fn(async () => undefined),
      selectTabById: vi.fn(async () => undefined),
      addListener: vi.fn(async (_event, fn) => {
        listener.mockImplementation(fn);
        return { remove: async () => undefined };
      }),
    };
    const onSelect = vi.fn();
    const { result } = renderHook(() =>
      useNativeTabBar({ enabled: true, visible: true, current: 'work', labels, badges: {}, onSelect, load: async () => plugin }),
    );
    await waitFor(() => expect(result.current).toBe(true));
    await waitFor(() => expect(plugin.show).toHaveBeenCalled());
    expect(plugin.setTabs).toHaveBeenCalledWith(expect.objectContaining({ selectedTabId: 'work' }));
    listener({ id: 'calendar' });
    expect(onSelect).toHaveBeenCalledWith('calendar');
  });

  it('falls back to the web bar when the plugin fails', async () => {
    const { result } = renderHook(() =>
      useNativeTabBar({
        enabled: true,
        visible: true,
        current: 'work',
        labels,
        badges: {},
        onSelect: vi.fn(),
        load: async () => {
          throw new Error('unimplemented');
        },
      }),
    );
    await waitFor(() => expect(result.current).toBe(false));
  });
});

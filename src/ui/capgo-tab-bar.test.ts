// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

type TabbarCall = { hidden?: boolean; selectedId?: string; tabs: { id: string; title?: string; badge?: string | number; icon?: { android?: { resource?: string } } }[]; style?: unknown };
const configure = vi.fn(async (_options?: unknown) => ({}));
const setTabbar = vi.fn(async (_options?: TabbarCall) => ({}));
const addListener = vi.fn(async (_event?: unknown, _fn?: unknown) => ({ remove: vi.fn() }));

vi.mock('@capgo/capacitor-native-navigation', () => ({
  NativeNavigation: { configure, setTabbar, addListener },
}));

const cap = globalThis as unknown as { Capacitor?: { getPlatform?: () => string } };

import { loadCapgoTabBar } from './capgo-tab-bar';

describe('loadCapgoTabBar', () => {
  beforeEach(() => {
    configure.mockClear();
    setTabbar.mockClear();
    addListener.mockClear();
    cap.Capacitor = { getPlatform: () => 'android' };
  });

  it('is Android-only', async () => {
    cap.Capacitor = { getPlatform: () => 'ios' };
    await expect(loadCapgoTabBar()).rejects.toThrow(/Android-only/);
    expect(configure).not.toHaveBeenCalled();
  });

  it('configures css insets and renders tabs with Android drawables', async () => {
    const controller = await loadCapgoTabBar();
    expect(configure).toHaveBeenCalledWith({ contentInsetMode: 'css', platformStyle: 'android' });

    controller.setTabs({
      tabs: [
        { id: 'work', title: 'Work' },
        { id: 'messages', title: 'Messages', badge: '3' },
      ],
      selectedTabId: 'work',
    });
    expect(setTabbar).toHaveBeenCalled();
    const opts = setTabbar.mock.calls[0]![0] as TabbarCall;
    expect(opts.selectedId).toBe('work');
    expect(opts.tabs[0]!.icon?.android?.resource).toBe('ic_tab_work');
    expect(opts.tabs[1]!.badge).toBe('3');
    // No shape override: the default floating capsule is intentional.
    expect(opts.style).toBeUndefined();
  });

  it('forwards tabSelect to the registered listener', async () => {
    const controller = await loadCapgoTabBar();
    const listener = vi.fn();
    controller.addListener('tabSelected', listener);
    const tabSelect = addListener.mock.calls[0]![1] as (e: { id: string }) => void;
    tabSelect({ id: 'calendar' });
    expect(listener).toHaveBeenCalledWith({ id: 'calendar' });
  });

  it('show/hide/selectTabById re-render the bar', async () => {
    const controller = await loadCapgoTabBar();
    controller.setTabs({ tabs: [{ id: 'work', title: 'Work' }], selectedTabId: 'work' });
    setTabbar.mockClear();
    controller.hide();
    expect((setTabbar.mock.calls[0]![0] as TabbarCall).hidden).toBe(true);
    controller.show();
    expect((setTabbar.mock.calls[1]![0] as TabbarCall).hidden).toBe(false);
    controller.selectTabById({ id: 'more' });
    expect((setTabbar.mock.calls[2]![0] as TabbarCall).selectedId).toBe('more');
  });
});

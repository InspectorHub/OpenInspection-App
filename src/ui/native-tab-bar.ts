import { useEffect, useRef, useState } from 'react';
import type { WorkbenchTab } from './TabBar';

/**
 * The iOS native tab bar (Liquid Glass on iOS 26, classic UITabBar before),
 * via @capawesome/capacitor-tab-bar. Android, Windows and web keep the web
 * TabBar. If the plugin is missing or fails, the caller falls back to the
 * web bar — navigation must never disappear.
 */

export interface NativeTabBarPluginLike {
  setTabs(options: {
    tabs: { id: string; title: string; systemImage: string; badge?: string }[];
    selectedTabId?: string;
  }): Promise<void>;
  show(): Promise<void>;
  hide(): Promise<void>;
  selectTabById(options: { id: string }): Promise<void>;
  addListener(
    eventName: 'tabSelected',
    listener: (event: { id: string }) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

const SYSTEM_IMAGES: Record<WorkbenchTab, string> = {
  work: 'clipboard.fill',
  calendar: 'calendar',
  messages: 'message.fill',
  more: 'ellipsis.circle.fill',
};

export function nativeTabs(
  labels: Record<WorkbenchTab, string>,
  badges: Partial<Record<WorkbenchTab, number>>,
) {
  return (Object.keys(SYSTEM_IMAGES) as WorkbenchTab[]).map((tab) => {
    const count = badges[tab] ?? 0;
    return {
      id: tab,
      title: labels[tab],
      systemImage: SYSTEM_IMAGES[tab],
      ...(count > 0 ? { badge: count > 99 ? '99+' : String(count) } : {}),
    };
  });
}

async function loadPlugin(): Promise<NativeTabBarPluginLike> {
  const module = await import('@capawesome/capacitor-tab-bar');
  return module.TabBar as unknown as NativeTabBarPluginLike;
}

/**
 * Drives the native bar from React state. Returns true while the native bar
 * is the one on screen, so the caller hides the web bar then.
 */
export function useNativeTabBar({
  enabled,
  visible,
  current,
  labels,
  badges,
  onSelect,
  load = loadPlugin,
}: {
  enabled: boolean;
  visible: boolean;
  current: WorkbenchTab;
  labels: Record<WorkbenchTab, string>;
  badges: Partial<Record<WorkbenchTab, number>>;
  onSelect(tab: WorkbenchTab): void;
  load?: () => Promise<NativeTabBarPluginLike>;
}): boolean {
  const [active, setActive] = useState(false);
  const pluginRef = useRef<NativeTabBarPluginLike | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const labelsKey = JSON.stringify(labels);
  const badgesKey = JSON.stringify(badges);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let listener: { remove(): Promise<void> } | undefined;
    void (async () => {
      try {
        const plugin = await load();
        if (cancelled) return;
        pluginRef.current = plugin;
        listener = await plugin.addListener('tabSelected', (event) => {
          if (event.id in SYSTEM_IMAGES) onSelectRef.current(event.id as WorkbenchTab);
        });
        if (!cancelled) setActive(true);
      } catch {
        if (!cancelled) setActive(false);
      }
    })();
    return () => {
      cancelled = true;
      void listener?.remove().catch(() => undefined);
      void pluginRef.current?.hide().catch(() => undefined);
      pluginRef.current = null;
    };
    // load is a stable seam for tests; the bar is set up once per enable.
  }, [enabled]);

  useEffect(() => {
    const plugin = pluginRef.current;
    if (!enabled || !active || plugin === null) return;
    void (async () => {
      try {
        await plugin.setTabs({
          tabs: nativeTabs(JSON.parse(labelsKey) as Record<WorkbenchTab, string>, JSON.parse(badgesKey) as Partial<Record<WorkbenchTab, number>>),
          selectedTabId: current,
        });
        if (visible) await plugin.show();
        else await plugin.hide();
      } catch {
        setActive(false);
      }
    })();
  }, [enabled, active, visible, current, labelsKey, badgesKey]);

  return enabled && active;
}

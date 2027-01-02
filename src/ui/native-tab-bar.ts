import { useEffect, useRef, useState } from 'react';
import type { WorkbenchTab } from './TabBar';

/**
 * Detect a real native platform without importing @capacitor/core: the desktop
 * renderer must not pull any Capacitor module into its graph. Capacitor installs
 * itself on `window` at startup on native platforms.
 */
function isNativePlatform(): boolean {
  const cap = (globalThis as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return cap?.isNativePlatform?.() ?? false;
}

/**
 * Native tab bar for iOS (UIKit / Liquid Glass) via @capacitor/native-tabs;
 * Android uses the capgo adapter in capgo-tab-bar.ts instead. The plugin is
 * a Web Component: we mount one
 * <capacitor-native-tabs> at the document root, outside React's #root, and
 * keep it in sync with the workbench state. Other platforms (and any failure)
 * fall back to the web TabBar so navigation never disappears.
 */

export interface NativeTabBarPluginLike {
  setTabs(options: {
    tabs: { id: string; title: string; badge?: string }[];
    selectedTabId?: string;
  }): void;
  show(): void;
  hide(): void;
  selectTabById(options: { id: string }): void;
  addListener(
    eventName: 'tabSelected',
    listener: (event: { id: string }) => void,
  ): { remove(): void };
}

/** Icon mapping: preset for the web fallback, SF Symbol for iOS, drawable for Android. */
const TAB_ICONS: Record<WorkbenchTab, { web: string; ios: string; android: string; androidSelected: string }> = {
  work: { web: 'home', ios: 'clipboard.fill', android: 'ic_tab_work', androidSelected: 'ic_tab_work_filled' },
  calendar: { web: 'more', ios: 'calendar', android: 'ic_tab_calendar', androidSelected: 'ic_tab_calendar_filled' },
  messages: { web: 'more', ios: 'message.fill', android: 'ic_tab_messages', androidSelected: 'ic_tab_messages_filled' },
  more: { web: 'more', ios: 'ellipsis.circle.fill', android: 'ic_tab_more', androidSelected: 'ic_tab_more_filled' },
};

export function nativeTabs(
  labels: Record<WorkbenchTab, string>,
  badges: Partial<Record<WorkbenchTab, number>>,
) {
  return (Object.keys(TAB_ICONS) as WorkbenchTab[]).map((tab) => {
    const count = badges[tab] ?? 0;
    return {
      id: tab,
      title: labels[tab],
      ...(count > 0 ? { badge: count > 99 ? '99+' : String(count) } : {}),
    };
  });
}

function createDomController(): NativeTabBarPluginLike {
  const bar = document.createElement('capacitor-native-tabs');
  // Keep all four labels visible. Material 3's default `auto` hides the label
  // on unselected tabs and lifts the selected icon, which reads as the buttons
  // jumping up and down on selection. `always` keeps every icon stationary.
  bar.setAttribute('label-visibility', 'always');
  const items = new Map<WorkbenchTab, HTMLElement>();
  let listener: ((e: { id: string }) => void) | null = null;
  const onTabChange = (event: Event) => {
    const value = (event as CustomEvent<{ value?: string }>).detail?.value;
    if (value && listener) listener({ id: value });
  };
  bar.addEventListener('tabchange', onTabChange);
  // Some Android builds emit only `tabpress` (finger down) and never the
  // following `tabchange` (finger up). Treat the press as the choice too: the
  // workbench select is idempotent, so a later tabchange is harmless.
  bar.addEventListener('tabpress', onTabChange);

  return {
    setTabs(options) {
      // Build children once, then keep label/badge in sync.
      for (const tab of options.tabs) {
        const id = tab.id as WorkbenchTab;
        let item = items.get(id);
        if (!item) {
          item = document.createElement('capacitor-native-tab');
          const icons = TAB_ICONS[id];
          item.setAttribute('value', id);
          item.setAttribute('icon', icons.web);
          item.setAttribute('ios-symbol', icons.ios);
          item.setAttribute('ios-selected-symbol', icons.ios);
          item.setAttribute('android-drawable', icons.android);
          item.setAttribute('android-selected-drawable', icons.androidSelected);
          bar.appendChild(item);
          items.set(id, item);
        }
        item.setAttribute('label', tab.title);
        if (tab.badge) item.setAttribute('badge', tab.badge);
        else item.removeAttribute('badge');
      }
      if (options.selectedTabId) bar.setAttribute('value', options.selectedTabId);
      if (!bar.isConnected) document.body.appendChild(bar);
    },
    show() {
      bar.removeAttribute('hidden');
      bar.style.display = '';
      if (!bar.isConnected) document.body.appendChild(bar);
    },
    hide() {
      // The native bar is drawn by the plugin above the WebView and does not
      // follow the element's hidden/display state on iOS: it stayed on screen
      // over the editor and took taps meant for sheet buttons. Removing the
      // element is what actually takes the native bar down; show() reattaches.
      bar.remove();
    },
    selectTabById(options) {
      bar.setAttribute('value', options.id);
    },
    addListener(_eventName, fn) {
      listener = fn;
      return { remove: () => { listener = null; } };
    },
  };
}

async function loadPlugin(): Promise<NativeTabBarPluginLike> {
  // The native bar only exists on a real device. In a browser/jsdom the Web
  // Component upgrades to its web fallback but there is no native bar behind
  // it — reject so the caller keeps the app's own web TabBar instead.
  if (!isNativePlatform()) throw new Error('native tab bar unavailable in a browser');
  // The plugin registers its Web Components as a module side effect. A static
  // entry import can be tree-shaken (the package declares no sideEffects), so
  // import it dynamically here to guarantee registration before we create the
  // element. A dynamic import is a runtime call and is never shaken away.
  if (!customElements.get('capacitor-native-tabs')) {
    await import('@capacitor/native-tabs');
  }
  return createDomController();
}

// Refcount: StrictMode double-mounts effects; only clean up the DOM bar when
// the last hook leaves so a transient unmount does not flash the web bar.
let refCount = 0;

/**
 * Drives the native bar from React state. Returns true while the native bar is
 * the one on screen, so the caller hides the web bar then.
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
  badges?: Partial<Record<WorkbenchTab, number>>;
  onSelect(tab: WorkbenchTab): void;
  load?: () => Promise<NativeTabBarPluginLike>;
}): boolean {
  const [active, setActive] = useState(false);
  const controllerRef = useRef<NativeTabBarPluginLike | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const loadRef = useRef(load);
  loadRef.current = load;
  const labelsKey = JSON.stringify(labels);
  const badgesKey = JSON.stringify(badges ?? {});

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      try {
        const controller = await loadRef.current();
        if (cancelled) return;
        controllerRef.current = controller;
        refCount += 1;
        controller.addListener('tabSelected', (event) => {
          if (event.id in TAB_ICONS) onSelectRef.current(event.id as WorkbenchTab);
        });
        if (!cancelled) setActive(true);
      } catch {
        if (!cancelled) setActive(false);
      }
    })();
    return () => {
      cancelled = true;
      refCount -= 1;
      if (refCount <= 0) {
        refCount = 0;
        document.querySelectorAll('capacitor-native-tabs').forEach((el) => el.remove());
      }
      controllerRef.current = null;
    };
  }, [enabled]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!enabled || !active || controller === null) return;
    try {
      controller.setTabs({
        tabs: nativeTabs(JSON.parse(labelsKey) as Record<WorkbenchTab, string>, JSON.parse(badgesKey) as Partial<Record<WorkbenchTab, number>>),
        selectedTabId: current,
      });
      if (visible) controller.show();
      else controller.hide();
    } catch {
      // A synchronization failure deactivates the native bar like a load
      // failure does, so the caller renders the web bar instead of leaving
      // navigation hidden behind a bar that no longer answers.
      setActive(false);
    }
  }, [enabled, active, visible, current, labelsKey, badgesKey]);

  return enabled && active;
}

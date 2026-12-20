import type { NativeTabBarPluginLike } from './native-tab-bar';
import type { WorkbenchTab } from './TabBar';

/**
 * Validation adapter: drive @capgo/capacitor-native-navigation's Material 3
 * bottom bar through the same NativeTabBarPluginLike interface the iOS
 * @capacitor/native-tabs adapter uses. Only loaded on Android; iOS keeps its
 * own Liquid Glass native tabs untouched.
 *
 * The key difference from @capacitor/native-tabs: capgo draws the native bar
 * as a real bottom view and reports insets to the WebView (contentInsetMode
 * 'css'), so the WebView owns the touches on page content instead of an
 * interactive native island swallowing them at pointer-down.
 */

const ANDROID_ICONS: Record<WorkbenchTab, string> = {
  work: 'ic_tab_work',
  calendar: 'ic_tab_calendar',
  messages: 'ic_tab_messages',
  more: 'ic_tab_more',
};
const ANDROID_ICONS_SELECTED: Record<WorkbenchTab, string> = {
  work: 'ic_tab_work_filled',
  calendar: 'ic_tab_calendar_filled',
  messages: 'ic_tab_messages_filled',
  more: 'ic_tab_more_filled',
};

export async function loadCapgoTabBar(): Promise<NativeTabBarPluginLike> {
  const cap = (globalThis as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
  if (cap?.getPlatform?.() !== 'android') {
    throw new Error('capgo tab bar is Android-only in this validation');
  }

  // Dynamic import keeps Capacitor out of the desktop renderer's module graph.
  const { NativeNavigation } = await import('@capgo/capacitor-native-navigation');
  await NativeNavigation.configure({ contentInsetMode: 'css', platformStyle: 'android' });

  let listener: ((e: { id: string }) => void) | null = null;
  await NativeNavigation.addListener('tabSelect', (event) => {
    if (listener) listener({ id: event.id });
  });

  let tabs: { id: string; title: string; badge?: string }[] = [];
  let selectedId: string | undefined;
  let visible = true;

  const render = (): void => {
    void NativeNavigation.setTabbar({
      hidden: !visible,
      selectedId,
      // Keep the plugin's default 'floating' capsule. Its 'curve' shape is a
      // full-width bar but forces a raised centre button (the middle tab loses
      // its label), which is not a standard Material 3 bottom navigation bar.
      // Floating keeps all four labels visible and matches the iOS bar's feel.
      // Keep every label visible so icons don't jump when the tab changes,
      // matching the existing Android bar's label-visibility="always".
      labelVisibilityMode: 'labeled',
      tabs: tabs.map((tab) => {
        const id = tab.id as WorkbenchTab;
        return {
          id: tab.id,
          title: tab.title,
          ...(tab.badge ? { badge: tab.badge } : {}),
          icon: { android: { resource: ANDROID_ICONS[id] } },
          selectedIcon: { android: { resource: ANDROID_ICONS_SELECTED[id] } },
        };
      }),
    });
  };

  return {
    setTabs(options) {
      tabs = options.tabs;
      selectedId = options.selectedTabId;
      render();
    },
    show() {
      visible = true;
      render();
    },
    hide() {
      visible = false;
      render();
    },
    selectTabById(options) {
      selectedId = options.id;
      render();
    },
    addListener(_eventName, fn) {
      listener = fn;
      return { remove: () => { listener = null; } };
    },
  };
}

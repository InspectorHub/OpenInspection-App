import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppServices } from '../app/compose';
import type { HubApi } from '../hub/api';
import type { WorkbenchTab } from './TabBar';
import type { MoreSurface } from './use-signed-in-navigation';

/**
 * Session-scoped state of the signed-in shell: the unread badges and profile
 * email shown in the chrome, their refresh triggers, and push registration.
 * Kept apart from navigation (`useSignedInNavigation`) and task surfaces
 * (`useSignedInTasks`) so the shell composes three independent state slices.
 */
export function useSignedInSession(deps: {
  services: AppServices;
  hubApi: HubApi;
  origin: string;
  tab: WorkbenchTab;
  moreSurface: MoreSurface | null;
}) {
  const { services, hubApi, origin, tab, moreSurface } = deps;
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [profileEmail, setProfileEmail] = useState<string | null>(null);

  const refreshUnread = useMemo(
    () => () => {
      void hubApi.unreadMessageCount().then(setUnreadMessages, () => undefined);
      void hubApi.unreadNotificationCount().then(setUnreadNotifications, () => undefined);
      void hubApi.getProfile().then((p) => setProfileEmail(p.email), () => undefined);
    },
    [hubApi],
  );
  // Unread badges refresh when the session is verified and when the person
  // moves between tabs — never on the first paint, so opening the app
  // offline from a stored token makes no network call of its own.
  const firstTab = useRef(true);
  useEffect(() => {
    if (firstTab.current) {
      firstTab.current = false;
      return;
    }
    refreshUnread();
  }, [refreshUnread, tab, moreSurface]);
  useEffect(() => services.onTokenVerified(refreshUnread), [services, refreshUnread]);

  // Push: register this device with the workspace when the notification
  // permission is granted (the ask and Settings call this back), so a token
  // the system rotated — or a permission just given — reaches the server
  // without waiting for the next sign-in. Registration never prompts; a
  // server without push credentials answers that nothing will arrive, and
  // that answer (or a failure) is the status Settings shows. The shell also
  // subscribes registerPush to onTokenVerified alongside its tap listener.
  const registerPush = useCallback((): void => {
    const platform = services.platform;
    if (!services.push.supported || platform === 'windows') return;
    void services.push.start((token) => hubApi.registerPushDevice(platform, token), origin);
  }, [services, hubApi, origin]);

  return { unreadMessages, unreadNotifications, profileEmail, refreshUnread, registerPush };
}

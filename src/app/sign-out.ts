import type { AppServices } from './compose';
import { loadServerHistory } from '../auth/server-history';
import { sweepStaleExports } from '../export/sweep';
import { createHubApi } from '../hub/api';
import { purgeLegacyHubCache } from '../hub/cache';
import { clearLocalData, type ClearResult } from '../offline/clear-local-data';

export type PushUnregisterServices = Pick<AppServices, 'tokens'> &
  Partial<Pick<AppServices, 'push' | 'http' | 'platform' | 'appVersion'>>;

/**
 * Unregisters this device for push and stops the push port, while the
 * sign-in can still prove itself: a signed-out (or wiped) phone must stop
 * hearing about the workspace. The token comes from the live registration
 * or, after a restart where no fresh registration has completed, from the
 * remembered one — including the origin it was registered to, which may
 * differ from the origin being left. Best-effort throughout: offline, the
 * server keeps a token that its own cleanup drops when the provider
 * reports it dead or another sign-in takes it over, and neither sign-out
 * nor a clear is ever held up by it. Either way the port is stopped and
 * the remembered token forgotten, so the next account inherits neither
 * the token nor a queued tap.
 */
export async function unregisterPushDevice(services: PushUnregisterServices, origins: readonly string[]): Promise<void> {
  const push = services.push;
  if (push === undefined) return;
  try {
    const persisted = await push.persistedToken().catch(() => null);
    const token = push.currentToken() ?? persisted?.token ?? null;
    if (token !== null && services.http !== undefined) {
      const targets = [...new Set([...origins, ...(persisted?.origin != null ? [persisted.origin] : [])])];
      for (const target of targets) {
        try {
          const api = createHubApi({
            http: services.http,
            tokens: services.tokens,
            origin: target,
            clientHeaders: {
              'X-Client-Platform': services.platform ?? 'android',
              'X-Client-Version': services.appVersion ?? '',
            },
          });
          await api.unregisterPushDevice(token);
        } catch {
          // See above: never blocks sign-out or a clear.
        }
      }
    }
  } finally {
    await push.stop().catch(() => undefined);
    await push.forgetPersistedToken().catch(() => undefined);
  }
}

/**
 * Signs this device out of a server: the sign-in is removed and nothing else. The inspections, photos and anything not yet
 * uploaded stay; an export archive holds customers' data in the clear, so none is left behind. The caller's screen decides
 * where the person goes next: the sign-in screen after Sign out, the server setup after Change server.
 *
 * The device's push registration goes first (`unregisterPushDevice`), while
 * the sign-in can still prove itself.
 */
export async function signOutDevice(
  services: Pick<AppServices, 'tokens' | 'files' | 'clock'> &
    Partial<Pick<AppServices, 'push' | 'http' | 'platform' | 'appVersion' | 'hubCache' | 'kv'>>,
  origin: string,
): Promise<void> {
  await unregisterPushDevice(services, [origin]);
  await services.tokens.signOut(origin);
  // Saved workbench answers belong to the account that just left: none of
  // them stays for whoever signs in next on this device.
  await services.hubCache?.clearForOrigin(origin).catch(() => undefined);
  if (services.kv !== undefined) await purgeLegacyHubCache(services.kv);
  await sweepStaleExports(services.files, services.clock.now(), 0);
}

/**
 * Clear-local-data, whole: every store the wipe must reach, and every
 * sign-in it must end. Refresh tokens are kept per server and the server
 * history remembers up to five, so signing out only the current server
 * would leave other servers' grants alive — and undiscoverable once the
 * history itself is wiped. Every origin in the history (plus the ones the
 * caller names: the current server and the server the data came from) is
 * signed out here, which revokes and removes each grant. Push unregisters
 * first, while a sign-in can still prove itself.
 */
export async function clearDeviceData(
  services: Pick<AppServices, 'db' | 'files' | 'tokens' | 'clock'> &
    Partial<Pick<AppServices, 'push' | 'http' | 'platform' | 'appVersion' | 'kv' | 'gallerySetting' | 'clearDesktopData'>>,
  origins: readonly string[],
): Promise<ClearResult> {
  const history = await loadServerHistory(services.db).catch(() => [] as string[]);
  const everyOrigin = [...new Set([...origins, ...history])];
  await unregisterPushDevice(services, everyOrigin);
  const result = await clearLocalData(services.db, services.files, services.clock.now(), {
    kv: services.kv,
    gallerySetting: services.gallerySetting,
    clearDesktopData: services.clearDesktopData,
  });
  for (const origin of everyOrigin) {
    await services.tokens.signOut(origin).catch(() => undefined);
  }
  return result;
}

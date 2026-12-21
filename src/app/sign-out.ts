import type { AppServices } from './compose';
import { sweepStaleExports } from '../export/sweep';
import { createHubApi } from '../hub/api';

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
    Partial<Pick<AppServices, 'push' | 'http' | 'platform' | 'appVersion'>>,
  origin: string,
): Promise<void> {
  await unregisterPushDevice(services, [origin]);
  await services.tokens.signOut(origin);
  await sweepStaleExports(services.files, services.clock.now(), 0);
}

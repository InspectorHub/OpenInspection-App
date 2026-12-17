import type { AppServices } from './compose';
import { sweepStaleExports } from '../export/sweep';
import { createHubApi } from '../hub/api';

/**
 * Signs this device out of a server: the sign-in is removed and nothing else. The inspections, photos and anything not yet
 * uploaded stay; an export archive holds customers' data in the clear, so none is left behind. The caller's screen decides
 * where the person goes next: the sign-in screen after Sign out, the server setup after Change server.
 *
 * The device's push registration goes first, while the sign-in can still
 * prove itself: a signed-out phone must stop hearing about the workspace.
 * Best-effort — offline, the server keeps a token that its own cleanup
 * drops when the provider reports it dead or another sign-in takes it over,
 * and sign-out is never held up by it.
 */
export async function signOutDevice(
  services: Pick<AppServices, 'tokens' | 'files' | 'clock'> &
    Partial<Pick<AppServices, 'push' | 'http' | 'platform' | 'appVersion'>>,
  origin: string,
): Promise<void> {
  const token = services.push?.currentToken() ?? null;
  if (token !== null && services.http !== undefined) {
    try {
      const api = createHubApi({
        http: services.http,
        tokens: services.tokens,
        origin,
        clientHeaders: {
          'X-Client-Platform': services.platform ?? 'android',
          'X-Client-Version': services.appVersion ?? '',
        },
      });
      await api.unregisterPushDevice(token);
    } catch {
      // See above: never blocks sign-out.
    }
  }
  await services.tokens.signOut(origin);
  await sweepStaleExports(services.files, services.clock.now(), 0);
}

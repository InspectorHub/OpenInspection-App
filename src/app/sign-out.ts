import type { AppServices } from './compose';
import { sweepStaleExports } from '../export/sweep';

/**
 * Signs this device out of a server: the sign-in is removed and nothing else. The inspections, photos and anything not yet
 * uploaded stay; an export archive holds customers' data in the clear, so none is left behind. The caller's screen decides
 * where the person goes next: the sign-in screen after Sign out, the server setup after Change server.
 */
export async function signOutDevice(services: Pick<AppServices, 'tokens' | 'files' | 'clock'>, origin: string): Promise<void> {
  await services.tokens.signOut(origin);
  await sweepStaleExports(services.files, services.clock.now(), 0);
}

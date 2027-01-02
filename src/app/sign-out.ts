import type { AppServices } from './compose';
import { loadServerHistory } from '../auth/server-history';
import { sweepStaleExports } from '../export/sweep';
import { createHubApi } from '../hub/api';
import { purgeLegacyHubCache } from '../hub/cache';
import { clearLocalData, ClearIncompleteError, type ClearResult } from '../offline/clear-local-data';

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
 * history remembers only the five most recent, so the origins signed out
 * here are the caller's, the history's, and every `client_id:<origin>`
 * registration row — one exists for every server this device ever signed
 * in to, they are not capped, and they survive the wipe, so a retry after
 * a failure can still enumerate them. Push unregisters first, while a
 * sign-in can still prove itself.
 *
 * Fail-closed and complete: if the origins cannot be enumerated, nothing
 * is wiped (the history itself would go, stranding other servers' grants
 * undiscoverably). Once started, every part is attempted — a failed wipe
 * still signs every origin out, a failed sign-out does not stop the rest —
 * and any failure is thrown as `ClearIncompleteError` instead of a
 * successful clear, so the caller offers a retry rather than proceeding
 * as if no grant or data remained.
 */
export async function clearDeviceData(
  services: Pick<AppServices, 'db' | 'files' | 'tokens' | 'clock'> &
    Partial<Pick<AppServices, 'push' | 'http' | 'platform' | 'appVersion' | 'hubCache' | 'kv' | 'gallerySetting' | 'clearDesktopData'>>,
  origins: readonly string[],
): Promise<ClearResult> {
  const history = await loadServerHistory(services.db);
  const registrations = await services.db.query<{ key: string }>(
    "SELECT key FROM device_state WHERE substr(key, 1, 10) = 'client_id:'",
  );
  const registered = registrations.map(({ key }) => key.slice('client_id:'.length)).filter((origin) => origin.length > 0);
  const everyOrigin = [...new Set([...origins, ...history, ...registered])];
  await unregisterPushDevice(services, everyOrigin);
  // Retire every captured workbench-cache scope before the wipe, as
  // sign-out does for one server: the wipe deletes the saved answers with
  // the rest of `device_state`, but a load still in flight would otherwise
  // write its answer back into the wiped database when it lands. Awaiting
  // the clear also drains cache writes queued ahead of it, so none is
  // still running when the wipe deletes underneath it. One bulk clear:
  // the registrations enumerated above are uncapped, and clearing per
  // origin would rescan every saved answer for each of them.
  await services.hubCache?.clearForOrigins(everyOrigin).catch(() => undefined);
  let result: ClearResult | null = null;
  let clearError: unknown = null;
  try {
    result = await clearLocalData(services.db, services.files, services.clock.now(), {
      kv: services.kv,
      gallerySetting: services.gallerySetting,
      clearDesktopData: services.clearDesktopData,
    });
  } catch (error) {
    clearError = error;
    if (error instanceof ClearIncompleteError) result = error.result;
  }
  const signOutFailures: string[] = [];
  for (const origin of everyOrigin) {
    try {
      await services.tokens.signOut(origin);
    } catch {
      signOutFailures.push(origin);
    }
  }
  if (clearError !== null || signOutFailures.length > 0) {
    const incomplete = [
      ...(clearError instanceof ClearIncompleteError ? clearError.incomplete : clearError !== null ? ['local-data'] : []),
      ...(signOutFailures.length > 0 ? ['token-sign-out'] : []),
    ];
    throw new ClearIncompleteError(incomplete, result);
  }
  return result as ClearResult;
}

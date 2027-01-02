import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { createCapacitorAuthSession } from '../auth/auth-session-capacitor';
import { realSocketFactory } from '../collab/real';
import { createRealSharer } from '../export/share-capacitor';
import { createRealShareLink } from '../export/share-link-capacitor';
import type { AppStatePort } from '../offline/lock-monitor';
import { systemClock } from '../platform/clock';
import type { Db } from '../platform/db';
import { closeRealCapacitorDb, openRealCapacitorDb } from '../platform/db-capacitor';
import { createRealFiles } from '../platform/files-capacitor';
import { createPreferencesKeyValue } from '../platform/kv-capacitor';
import type { Network } from '../platform/network';
import { createRealLocalNotifier, createRealNotificationPermission } from '../platform/notifications-capacitor';
import { createRealPush } from '../platform/push-capacitor';
import { createRealGallery } from '../platform/photo-gallery-capacitor';
import type { SecureStore } from '../platform/secure-store';
import { createRealSecureStore } from '../platform/secure-store-capacitor';
import { createRealUploaderPlugin } from '../platform/uploader-capacitor';
import { composeWith, realFetch, type AppServices, type ClientPlatform } from './compose';
import { createStackFactory } from './real-stack';
import type { StackFactory } from './use-offline-stack';

export const DATABASE_NAME = 'inspectorhub';

/** Anything that is not iOS reports as Android, which includes the browser used for development. */
export function toClientPlatform(capacitorPlatform: string): ClientPlatform {
  return capacitorPlatform === 'ios' ? 'ios' : 'android';
}

/** The device adapters `composeReal` opens; tests substitute fakes. */
export interface RealAdapters {
  openDb(): Promise<Db>;
  closeDb(): Promise<void>;
  openStore(): Promise<SecureStore>;
}

const realAdapters: RealAdapters = {
  openDb: () => openRealCapacitorDb({ name: DATABASE_NAME }),
  closeDb: () => closeRealCapacitorDb(DATABASE_NAME),
  openStore: () => createRealSecureStore(),
};

/**
 * The real adapters behind one call. Rejects with `SchemaTooNewError` when the stored
 * database was written by a newer app, and with `SchemaDriftError` when a development device still carries an
 * earlier draft of version 1; the caller shows a blocking screen for either.
 * When the secure store cannot be opened the database is closed again before the error is rethrown,
 * so a failed launch leaves no connection open.
 */
export async function composeReal(adapters: RealAdapters = realAdapters): Promise<AppServices> {
  const db = await adapters.openDb();
  let store: SecureStore;
  try {
    store = await adapters.openStore();
  } catch (err) {
    await adapters.closeDb().catch(() => undefined);
    throw err;
  }
  const kv = createPreferencesKeyValue();
  const services = composeWith({
    db,
    files: createRealFiles(),
    store,
    fetch: realFetch,
    authSession: createCapacitorAuthSession(),
    clock: systemClock,
    platform: toClientPlatform(Capacitor.getPlatform()),
    appVersion: __APP_VERSION__,
    builtAt: __APP_BUILT_AT__,
    kv,
    notifications: createRealNotificationPermission(toClientPlatform(Capacitor.getPlatform())),
    localNotifier: createRealLocalNotifier(toClientPlatform(Capacitor.getPlatform())),
    push: createRealPush(toClientPlatform(Capacitor.getPlatform()), store, kv),
    openExternal: (url) => Browser.open({ url }),
    sharer: createRealSharer(),
    shareLink: createRealShareLink(),
    // Null in a browser: the default (nothing can be saved, nothing offers to) stays.
    photoGallery: createRealGallery() ?? undefined,
    closeDb: adapters.closeDb,
  });
  // Boot waits for the legacy hub-cache purge: client data an older build
  // left in the non-secret store is gone before the app proceeds.
  await services.ready;
  return services;
}

/** The Capacitor network and uploader plugins, the page's WebSocket and timers, behind the offline stack. */
export function createRealStackFactory(options: { appState: AppStatePort; network: Network }): StackFactory {
  const { network, ...rest } = options;
  return createStackFactory({ network, uploaderPlugin: createRealUploaderPlugin(), socketFactory: realSocketFactory }, rest);
}

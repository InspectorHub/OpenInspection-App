import type { DesktopBridge } from '../../electron/shared/ipc-contract';
import { createDesktopAuthSession } from './auth-session-desktop';
import { createDesktopDb } from './db-ipc';
import { createDesktopFiles } from './files-ipc';
import { createDesktopKeyValue } from './kv-ipc';
import { createDesktopGallery } from './photo-gallery-desktop';
import { createDesktopSharer } from './sharer-desktop';
import { createDesktopSecureStore } from './secure-store-ipc';
import { createDesktopDecodeImage } from './media/decode-heic';
import { systemClock } from '../platform/clock';
import { realFetch, composeWith, type AppServices } from '../app/compose';

/** Composes the shared app services over the Electron preload's narrow, validated bridge. */
export async function composeDesktop(bridge: DesktopBridge): Promise<AppServices> {
  const db = createDesktopDb(bridge);
  const decodeHeic = bridge.media.decodeHeic;
  const services = composeWith({
    db,
    files: createDesktopFiles(bridge),
    store: createDesktopSecureStore(bridge),
    fetch: realFetch,
    authSession: createDesktopAuthSession(bridge),
    clock: systemClock,
    platform: 'windows',
    appVersion: __APP_VERSION__,
    builtAt: __APP_BUILT_AT__,
    kv: createDesktopKeyValue(bridge),
    openExternal: (url) => bridge.shell.openExternal(url),
    ...(decodeHeic === undefined ? {} : { decodeImage: createDesktopDecodeImage({ media: { decodeHeic } }) }),
    sharer: createDesktopSharer(bridge),
    photoGallery: createDesktopGallery(bridge),
    closeDb: () => bridge.db.close(),
    // Both copies go independently: a staging failure must not leave the
    // migration backups (whole pre-clear databases) behind, or vice versa.
    // Any failure is thrown after both were attempted.
    clearDesktopData: async () => {
      const failures: unknown[] = [];
      try {
        await bridge.dataPackage.clearStaging();
      } catch (error) {
        failures.push(error);
      }
      try {
        await bridge.db.deleteBackups();
      } catch (error) {
        failures.push(error);
      }
      if (failures.length > 0) throw failures[0];
    },
  });
  await services.ready;
  return services;
}

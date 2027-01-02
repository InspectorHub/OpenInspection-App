import type { AuthSession } from '../auth/auth-session';
import { createHttp, type FetchLike, type Http } from '../auth/http';
import { createLoginFlow, type LoginFlow } from '../auth/pkce-login';
import { createRegistrar, type Registrar } from '../auth/registration';
import { fetchCompat, loadClientId } from '../auth/server-config';
import { createTokenManager, type TokenManager } from '../auth/tokens';
import type { Clock } from '../platform/clock';
import type { Db } from '../platform/db';
import type { Files } from '../platform/files';
import { createMemoryKeyValue, type KeyValue } from '../platform/kv';
import type { SecureStore } from '../platform/secure-store';
import { recordRefreshed, recordVerified, setRevoked } from '../offline/lock-state';
import type { Sharer } from '../export/share-package';
import { copyLink, type ShareLink } from '../hub/share-link';
import { createHubReadCache, purgeLegacyHubCache, type HubReadCache } from '../hub/cache';
import { silentNotifier, type LocalNotifier, type NotificationPermissionPort } from '../platform/notifications';
import { unsupportedPush, type PushPort } from '../platform/push';
import { unavailableGallery, type PhotoGallery } from '../platform/photo-gallery';
import { createGallerySetting, type GallerySetting } from '../field/gallery-copy';
import type { DecodeImage } from '@inspectorhub/field-ui';
import { createClientState, type ClientStateController } from './client-state';
import { createNotificationAsk, type NotificationAsk } from './notification-ask';

export type ClientPlatform = 'android' | 'ios' | 'windows';

/** Everything the screens use. Built once per launch, by `composeReal` or, in tests, by `composeWith`. */
export interface AppServices {
  db: Db;
  files: Files;
  http: Http;
  registrar: Registrar;
  tokens: TokenManager;
  flow: LoginFlow;
  clock: Clock;
  platform: ClientPlatform;
  appVersion: string;
  /** The UTC ISO instant this build was made, or null when unknown. What the iOS test-build expiry warning counts from. */
  builtAt: string | null;
  /** What the server has asked of this app version and whether the server is too old; fed by every response and by `refreshCompat`. */
  clientState: ClientStateController;
  /**
   * Reads `/api/client/compat` of `origin` into `clientState`. Never rejects: an answer that does not come (offline, a timeout, a page
   * that is not the server's) changes no fact. A call made while one is in flight shares it.
   */
  refreshCompat(origin: string, options?: { timeoutMs?: number }): Promise<void>;
  /** Non-secret app state kept across launches (dismissed notices, the notification question). */
  kv: KeyValue;
  /** Saved workbench answers for offline reading, in the encrypted database, keyed by account. */
  hubCache: HubReadCache;
  /** The system's notification permission (Android and iOS; `unsupported` on Windows). */
  notifications: NotificationPermissionPort;
  /** Push registration and taps. Unsupported on Windows; registration waits on the notification permission. */
  push: PushPort;
  /** Local confirmations for acts finished in the app (publish, delivery). Silent where unsupported. */
  localNotifier: LocalNotifier;
  /** When to explain the notification permission and the memory of the answer. */
  notificationAsk: NotificationAsk;
  /** Where a copy of a photo taken in the app can be put (the phone's gallery, a pictures folder). `available()` is false where this build cannot. */
  photoGallery: PhotoGallery;
  /** The device setting "Save photos I take to my gallery" (off until turned on). */
  gallerySetting: GallerySetting;
  /** Hands a finished export file to the system. Rejects when it cannot be opened or was dismissed. */
  sharer: Sharer;
  /** Hands a payment link to the system share sheet, or the clipboard where there is no sheet. */
  shareLink: ShareLink;
  /** Hands an https address to the system browser. Callers check the address first (`httpsHref`); rejects when it cannot be opened. */
  openExternal(url: string): Promise<void>;
  /** Optional host decoder for image formats the renderer cannot decode, such as desktop HEIC. */
  decodeImage?: DecodeImage;
  /**
   * Calls the listener after the server accepted this device (a token refresh or a session check) and the verification was
   * recorded. For flows that should look again once the grant is known to be good. Returns the unsubscribe function.
   */
  onTokenVerified(listener: () => void): () => void;
  /**
   * Settles when launch cleanup (the legacy hub-cache purge from the
   * non-secret store) has finished. Never rejects. Async composition paths
   * await it before returning, so legacy client data cannot be left behind
   * by a process that exits right after composing.
   */
  ready: Promise<void>;
  /** Releases the database connection. Safe to call when it is already closed. */
  close(): Promise<void>;
  /** Desktop only: removes data-package staging and database migration backups on clear-local-data. */
  clearDesktopData?: () => Promise<void>;
}

export interface ComposeParts {
  db: Db;
  files: Files;
  store: SecureStore;
  fetch: FetchLike;
  authSession: AuthSession;
  clock: Clock;
  platform: ClientPlatform;
  appVersion: string;
  /** Non-secret app state (the dismissed update banner). Defaults to an in-memory store. */
  kv?: KeyValue;
  /** The notification permission. Defaults to one that reports `unsupported`. */
  notifications?: NotificationPermissionPort;
  localNotifier?: LocalNotifier;
  /** Defaults to unsupported, so nothing registers in tests or on Windows. */
  push?: PushPort;
  /** The gallery a copy of a photo can be saved to. Defaults to one that is not available, so nothing offers to save. */
  photoGallery?: PhotoGallery;
  builtAt?: string;
  openExternal?: (url: string) => Promise<void>;
  /** Defaults to one that always rejects, for a build that cannot share. */
  sharer?: Sharer;
  /** Defaults to copying the link, for a build with no share sheet. */
  shareLink?: ShareLink;
  /** Optional host decoder for image formats the renderer cannot decode. */
  decodeImage?: DecodeImage;
  closeDb?: () => Promise<void>;
  clearDesktopData?: () => Promise<void>;
}

const UNSUPPORTED_NOTIFICATIONS: NotificationPermissionPort = {
  check: () => Promise.resolve('unsupported'),
  request: () => Promise.resolve('unsupported'),
};

/** The wiring, with every adapter supplied. Tests pass fakes; `composeReal` passes the device's. */
export function composeWith(parts: ComposeParts): AppServices {
  const { db, files, store, clock, platform, appVersion } = parts;
  const kv = parts.kv ?? createMemoryKeyValue();
  const ready = purgeLegacyHubCache(kv);
  const notifications = parts.notifications ?? UNSUPPORTED_NOTIFICATIONS;
  const clientState = createClientState({ kv, appVersion });
  const http = createHttp({
    fetch: parts.fetch,
    defaultHeaders: { 'X-Client-Platform': platform, 'X-Client-Version': appVersion },
    onUpgrade: (value, origin) => clientState.noteUpgrade(origin, value),
  });
  const compatInFlight = new Map<string, Promise<void>>();
  const refreshCompat = (origin: string, options: { timeoutMs?: number } = {}): Promise<void> => {
    const held = compatInFlight.get(origin);
    if (held) return held;
    const run = fetchCompat(http, origin, platform, options).then(
      (compat) => clientState.applyCompat(origin, compat),
      () => clientState.noteCompatAttempt(origin),
    );
    const done = run.finally(() => compatInFlight.delete(origin));
    compatInFlight.set(origin, done);
    return done;
  };
  const registrar = createRegistrar({ http, db });
  const verifiedListeners = new Set<() => void>();
  const tokens = createTokenManager({
    http,
    store,
    clock,
    getClientId: (origin) => loadClientId(db, origin),
    onVerified: async (event) => {
      await (event.sessionConfirmed ? recordVerified(db, event.at, event.offlineMaxDays, event.serverDateMs, event.serverNowMs) : recordRefreshed(db, event.at));
      for (const listener of [...verifiedListeners]) {
        try {
          listener();
        } catch {
          // A failing listener must not change what the auth layer does.
        }
      }
    },
    onRevoked: () => setRevoked(db),
  });
  const flow = createLoginFlow({ http, db, registrar, tokens, authSession: parts.authSession, clock });
  const onTokenVerified = (listener: () => void): (() => void) => {
    verifiedListeners.add(listener);
    return () => {
      verifiedListeners.delete(listener);
    };
  };
  return {
    db,
    files,
    http,
    registrar,
    tokens,
    flow,
    clock,
    platform,
    appVersion,
    builtAt: parts.builtAt ?? null,
    clientState,
    kv,
    hubCache: createHubReadCache(db),
    notifications,
    localNotifier: parts.localNotifier ?? silentNotifier,
    push: parts.push ?? unsupportedPush,
    notificationAsk: createNotificationAsk({ kv, permission: notifications }),
    photoGallery: parts.photoGallery ?? unavailableGallery,
    gallerySetting: createGallerySetting(kv),
    refreshCompat,
    openExternal: parts.openExternal ?? (() => Promise.reject(new Error('This build cannot open links'))),
    ...(parts.decodeImage === undefined ? {} : { decodeImage: parts.decodeImage }),
    onTokenVerified,
    ready,
    sharer: parts.sharer ?? { share: () => Promise.reject(new Error('This build cannot share files')) },
    shareLink: parts.shareLink ?? copyLink,
    close: parts.closeDb ?? (() => Promise.resolve()),
    ...(parts.clearDesktopData === undefined ? {} : { clearDesktopData: parts.clearDesktopData }),
  };
}

/** The page's `fetch`, called bare: a WebView throws `Illegal invocation` if it is called as a method of another object. */
export const realFetch: FetchLike = (input, init) => fetch(input, init);

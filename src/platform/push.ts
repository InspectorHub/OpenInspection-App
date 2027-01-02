import type { ClientPlatform } from '../app/compose';
import type { KeyValue } from './kv';
import type { SecureStore } from './secure-store';
import type { NotificationState } from './notifications';

/**
 * True push: the server reaching a closed app. This port owns the device
 * half — asking the system to register, handing the token to whoever
 * registers it with the server, and reporting a tapped or foregrounded
 * notification. Whether anything is ever sent is the server's side: with
 * no push credentials configured there, registration still answers and
 * nothing arrives; that answer (`pushConfigured`) is kept in the status so
 * Settings can say so instead of implying push is on.
 *
 * Registration never prompts. The permission question stays where it
 * already lives (the well-timed ask and Settings); this port registers
 * only when the permission is already granted, and re-registers on every
 * sign-in so a token the system rotated reaches the server. The moment the
 * permission is granted (the ask, Settings, or system Settings seen on
 * return) the caller starts this port again, so registration does not wait
 * for the next sign-in.
 *
 * A failure is state, not silence: a system registration error (no
 * google-services.json in the build, no push capability on the identifier)
 * and a failed upload to the server both land in `status()` as an error
 * Settings can show with a retry, instead of the device quietly never
 * hearing anything.
 *
 * Android without google-services.json needs one guard before any of that:
 * the plugin's native `register()` calls `FirebaseMessaging.getInstance()`,
 * which throws when no Firebase app was initialised, and the Capacitor
 * bridge rethrows a plugin exception as a crash — no JavaScript catch ever
 * sees it. So on Android the caller passes a gate that asks the native
 * side whether Firebase is configured, and `register()` is only called
 * when it is; without the configuration the status is the same
 * registration error a refused token gives, and the app runs on.
 */

/** What a tapped notification asks the app to open. Ids only, as the server sends them. */
export interface PushTap {
  /** The inspection to open, when the tap names one (directly, or as its entity). */
  inspectionId: string | null;
  /** The in-app notification this push mirrors; opening the tap marks it read. */
  notificationId: string | null;
  /** What the notification is about (`inspection`, `contact`, …), when the server says. */
  entityType: string | null;
  entityId: string | null;
}

/** Where a tap lands. Anything unrecognised lands on the notifications list, never on a guessed record. */
export type PushRoute =
  | { kind: 'inspection'; inspectionId: string }
  | { kind: 'messages'; contactId: string | null }
  | { kind: 'invoices' }
  | { kind: 'notifications' };

export function pushRouteOf(tap: PushTap): PushRoute {
  if (tap.inspectionId !== null) return { kind: 'inspection', inspectionId: tap.inspectionId };
  switch (tap.entityType) {
    case 'contact':
      return { kind: 'messages', contactId: tap.entityId };
    case 'message':
    case 'thread':
    case 'conversation':
      // The entity is the message, not the contact whose thread holds it:
      // open Messages and let the unread thread be the one that stands out.
      return { kind: 'messages', contactId: null };
    case 'invoice':
      return { kind: 'invoices' };
    default:
      return { kind: 'notifications' };
  }
}

/** What the server answered when the token was uploaded. */
export interface PushUploadResult {
  /** False when the server has no push credentials for this platform: stored, but nothing will arrive. */
  pushConfigured: boolean;
}

export type PushStatus =
  | { kind: 'unsupported' }
  /** Nothing has asked this device to register yet (signed out, or permission not yet checked). */
  | { kind: 'idle' }
  | { kind: 'permission-not-granted' }
  | { kind: 'registering' }
  /** The token is with the server. `pushConfigured` is null only before the first upload answers. */
  | { kind: 'registered'; pushConfigured: boolean | null }
  /** `registration`: the system refused a token. `upload`: the token never reached the server. Both offer a retry. */
  | { kind: 'error'; stage: 'registration' | 'upload' };

export interface PushPort {
  /** False on Windows and in a build without the plugin: nothing registers, nothing is offered. */
  readonly supported: boolean;
  /**
   * Registers with the system when the notification permission is granted
   * and reports each token (the first and every rotation) to `onToken`,
   * whose answer (or failure) becomes the status. `origin` is remembered
   * with the token so a later sign-out can unregister it even after a
   * restart, before any new registration completes. Resolves once
   * listeners are in place; the token itself arrives asynchronously.
   * Never rejects and never prompts.
   */
  start(onToken: (token: string) => Promise<PushUploadResult | void>, origin?: string): Promise<void>;
  /**
   * Stops reporting tokens and taps and forgets the in-memory token, the
   * upload callback and any queued tap: signing out (or changing server)
   * must not let the next account inherit this one's notifications. The
   * system registration itself is left alone, and the persisted token is
   * kept until `forgetPersistedToken` — sign-out reads it first to
   * unregister, then forgets it.
   */
  stop(): Promise<void>;
  /** The token most recently reported, or null before the first registration (and after `stop`). */
  currentToken(): string | null;
  /**
   * The token remembered across restarts, with the origin it was registered
   * to, or null. This is what sign-out and clear-local-data unregister when
   * the app was restarted and no fresh registration has completed yet.
   */
  persistedToken(): Promise<{ token: string; origin: string | null } | null>;
  /** Forgets the remembered token. After a sign-out or a clear, no token of the old account stays on the device. */
  forgetPersistedToken(): Promise<void>;
  status(): PushStatus;
  onStatus(listener: (status: PushStatus) => void): () => void;
  /**
   * Tries again after an error: re-uploads the token already held when the
   * upload failed, otherwise registers with the system again. A no-op
   * before the first `start`. Never rejects.
   */
  retry(): Promise<void>;
  /**
   * A notification was tapped: open what it names. A tap that arrives
   * before anyone is listening (cold start, the lock screen) is queued and
   * handed to the first listener, once; `stop` drops the queue.
   */
  onTap(listener: (tap: PushTap) => void): () => void;
  /** A notification arrived while the app is open: refresh what it changed. */
  onForeground(listener: () => void): () => void;
}

export const unsupportedPush: PushPort = {
  supported: false,
  start: () => Promise.resolve(),
  stop: () => Promise.resolve(),
  currentToken: () => null,
  persistedToken: () => Promise.resolve(null),
  forgetPersistedToken: () => Promise.resolve(),
  status: () => ({ kind: 'unsupported' }),
  onStatus: () => () => undefined,
  retry: () => Promise.resolve(),
  onTap: () => () => undefined,
  onForeground: () => () => undefined,
};

/** The part of the Push Notifications plugin the app uses. */
export interface PushPluginLike {
  checkPermissions(): Promise<{ receive?: string }>;
  register(): Promise<void>;
  createChannel?(channel: { id: string; name: string; description?: string; importance?: number }): Promise<void>;
  addListener(
    eventName: 'registration' | 'registrationError' | 'pushNotificationReceived' | 'pushNotificationActionPerformed',
    listener: (event: any) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

/** The Android channel the server addresses (`channel_id`); created here or FCM falls back to its own. The manifest's default channel names the same id. */
export const PUSH_CHANNEL_ID = 'notifications';

/**
 * Where the token is remembered across restarts: the secure store, beside
 * the refresh token — a push token is a credential-equivalent identifier
 * and must not rest in the non-secret key-value store (or an iOS backup of
 * it). Do not rename: a device that registered under the old name would
 * lose the token its sign-out needs to unregister. Older builds kept it in
 * the key-value store under this same key; that copy is migrated into the
 * secure store and erased on first read.
 */
export const PUSH_TOKEN_KEY = 'oi.push-token';

/** Taps held for the first listener. A handful is plenty; older ones are dropped rather than replayed in a burst. */
const MAX_QUEUED_TAPS = 5;

function stateOf(raw: string | undefined): NotificationState {
  switch (raw) {
    case 'granted':
      return 'granted';
    case 'prompt':
    case 'prompt-with-rationale':
      return 'prompt';
    default:
      return 'denied';
  }
}

/** Ids out of a notification's data bag; anything else in it is not read. */
export function pushTapOf(data: unknown): PushTap {
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  const id = (value: unknown): string | null =>
    typeof value === 'string' && value.length > 0 ? value : null;
  const entityType = id(record.entityType);
  const entityId = id(record.entityId);
  return {
    // An entity id with no type is the shape older servers sent for an
    // inspection; a typed entity is only an inspection when it says so.
    inspectionId: id(record.inspectionId) ?? (entityType === null || entityType === 'inspection' ? entityId : null),
    notificationId: id(record.notificationId),
    entityType,
    entityId,
  };
}

/**
 * `registrationGate`, when given, answers whether the native side can
 * register at all (Android: Firebase was initialised from the build's
 * google-services.json). It is asked after the permission check, before
 * every `register()`; a false answer — or a gate that itself fails — is
 * the registration-error status, and `register()` is never called.
 */
export function createPush(
  plugin: PushPluginLike,
  platform: ClientPlatform,
  store?: SecureStore,
  registrationGate?: () => Promise<boolean>,
  /** The non-secret store older builds kept the token in; read once to migrate, then erased. */
  legacyKv?: KeyValue,
): PushPort {
  if (platform === 'windows') return unsupportedPush;
  let token: string | null = null;
  let handles: { remove(): Promise<void> }[] = [];
  let started = false;
  // False after stop: a stray plugin delivery then reaches nobody and queues nothing.
  let active = false;
  let reportToken: ((token: string) => Promise<PushUploadResult | void>) | null = null;
  let origin: string | null = null;
  let currentStatus: PushStatus = { kind: 'idle' };
  let uploadFailed = false;
  const tapListeners = new Set<(tap: PushTap) => void>();
  const foregroundListeners = new Set<() => void>();
  const statusListeners = new Set<(status: PushStatus) => void>();
  let queuedTaps: PushTap[] = [];

  const setStatus = (next: PushStatus): void => {
    currentStatus = next;
    for (const listener of [...statusListeners]) listener(next);
  };

  const persist = async (value: string): Promise<void> => {
    if (store === undefined) return;
    try {
      await store.set(PUSH_TOKEN_KEY, JSON.stringify({ token: value, origin }));
      await legacyKv?.remove(PUSH_TOKEN_KEY).catch(() => undefined);
    } catch {
      // A token that cannot be remembered still registers; only the
      // restart-then-sign-out unregister loses its handle.
    }
  };

  const upload = async (value: string): Promise<void> => {
    const handler = reportToken;
    if (handler === null) return;
    // Remember before uploading: a crash after the server stored the token
    // must not strand a registration nobody can unregister.
    await persist(value);
    try {
      const result = await handler(value);
      // A stop (sign-out) or a newer start may have replaced the handler
      // while the upload was in flight; its answer is not this session's.
      if (reportToken !== handler) return;
      uploadFailed = false;
      setStatus({ kind: 'registered', pushConfigured: result?.pushConfigured ?? null });
    } catch {
      if (reportToken !== handler) return;
      uploadFailed = true;
      setStatus({ kind: 'error', stage: 'upload' });
    }
  };

  const register = async (): Promise<void> => {
    if (platform === 'android') {
      await plugin.createChannel?.({
        id: PUSH_CHANNEL_ID,
        name: 'Notifications',
        description: 'Messages and updates about your inspections',
        importance: 4,
      }).catch(() => undefined);
    }
    if (stateOf((await plugin.checkPermissions()).receive) !== 'granted') {
      setStatus({ kind: 'permission-not-granted' });
      return;
    }
    if (registrationGate !== undefined) {
      let canRegister = false;
      try {
        canRegister = await registrationGate();
      } catch {
        // A gate that cannot answer is a build that cannot register:
        // fail closed into the error status rather than risk the native
        // call it exists to guard.
      }
      if (!canRegister) {
        setStatus({ kind: 'error', stage: 'registration' });
        return;
      }
    }
    setStatus({ kind: 'registering' });
    await plugin.register();
  };

  return {
    supported: true,
    async start(onToken, startOrigin) {
      // Listeners go in once; the permission check and register run on
      // every call, so a permission granted after the first start (the
      // ask, Settings) registers on that call, not the next sign-in.
      active = true;
      reportToken = onToken;
      if (startOrigin !== undefined) origin = startOrigin;
      try {
        if (!started) {
          started = true;
          const settled = await Promise.allSettled([
            plugin.addListener('registration', (event: { value?: unknown }) => {
              if (!active) return;
              if (typeof event.value !== 'string' || event.value.length === 0) {
                // A registration that answers with no token is a failed
                // registration, not one still in flight: say so, with the
                // retry, instead of leaving Settings on "Registering…".
                setStatus({ kind: 'error', stage: 'registration' });
                return;
              }
              token = event.value;
              void upload(token);
            }),
            plugin.addListener('registrationError', () => {
              if (!active) return;
              // No google-services.json in the build, no push capability on
              // the identifier, no network to the provider: a build or
              // device fact Settings names, with a retry, instead of silence.
              setStatus({ kind: 'error', stage: 'registration' });
            }),
            plugin.addListener('pushNotificationReceived', () => {
              if (!active) return;
              for (const listener of [...foregroundListeners]) listener();
            }),
            plugin.addListener('pushNotificationActionPerformed', (event: { notification?: { data?: unknown }; actionId?: unknown }) => {
              if (!active) return;
              // A dismissal is not a tap: it asks for nothing to open and
              // must not mark the notification read.
              if (event.actionId === 'dismiss') return;
              const tap = pushTapOf(event.notification?.data);
              if (tapListeners.size === 0) {
                // Cold start or the lock screen: hold it for whoever signs
                // in / unlocks, deduplicated by the notification it names.
                queuedTaps = queuedTaps.filter(
                  (held) => tap.notificationId === null || held.notificationId !== tap.notificationId,
                );
                queuedTaps.push(tap);
                if (queuedTaps.length > MAX_QUEUED_TAPS) queuedTaps = queuedTaps.slice(-MAX_QUEUED_TAPS);
                return;
              }
              for (const listener of [...tapListeners]) listener(tap);
            }),
          ]);
          const installed = settled.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
          if (installed.length !== settled.length) {
            // Some listeners went in and some did not: take the installed
            // ones back out, so the next start installs the whole set
            // once instead of doubling the survivors and never retrying
            // the missing one.
            await Promise.all(installed.map((handle) => handle.remove().catch(() => undefined)));
            throw new Error('push listeners could not be installed');
          }
          handles = installed;
        }
        await register();
      } catch {
        // The plugin itself failed (no plugin in the build, register
        // refused). A retry or the next start tries again; listeners
        // already in stay in.
        if (handles.length === 0) started = false;
        setStatus({ kind: 'error', stage: 'registration' });
      }
    },
    async stop() {
      active = false;
      started = false;
      reportToken = null;
      token = null;
      origin = null;
      uploadFailed = false;
      queuedTaps = [];
      tapListeners.clear();
      foregroundListeners.clear();
      const held = handles;
      handles = [];
      setStatus({ kind: 'idle' });
      await Promise.all(held.map((handle) => handle.remove().catch(() => undefined)));
    },
    currentToken: () => token,
    async persistedToken() {
      const parse = (raw: string | null): { token: string; origin: string | null } | null => {
        if (raw === null || raw === '') return null;
        try {
          const parsed: unknown = JSON.parse(raw);
          if (typeof parsed !== 'object' || parsed === null) return null;
          const record = parsed as Record<string, unknown>;
          if (typeof record.token !== 'string' || record.token.length === 0) return null;
          return { token: record.token, origin: typeof record.origin === 'string' ? record.origin : null };
        } catch {
          return null;
        }
      };
      try {
        const remembered = parse((await store?.get(PUSH_TOKEN_KEY).catch(() => null)) ?? null);
        if (remembered !== null) return remembered;
        // A token an older build left in the non-secret store: move it into
        // the secure store and erase the plaintext copy either way.
        const legacy = parse((await legacyKv?.get(PUSH_TOKEN_KEY).catch(() => null)) ?? null);
        if (legacy !== null) {
          await store
            ?.set(PUSH_TOKEN_KEY, JSON.stringify(legacy))
            .then(() => legacyKv?.remove(PUSH_TOKEN_KEY))
            .catch(() => undefined);
          return legacy;
        }
        await legacyKv?.remove(PUSH_TOKEN_KEY).catch(() => undefined);
        return null;
      } catch {
        return null;
      }
    },
    async forgetPersistedToken() {
      try {
        await store?.remove(PUSH_TOKEN_KEY);
      } catch {
        // Best-effort: the server-side unregister already happened (or was
        // attempted); a remembered token that cannot be cleared is
        // overwritten by the next registration.
      }
      await legacyKv?.remove(PUSH_TOKEN_KEY).catch(() => undefined);
    },
    status: () => currentStatus,
    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    async retry() {
      if (reportToken === null) return;
      if (uploadFailed && token !== null) {
        setStatus({ kind: 'registering' });
        await upload(token);
        return;
      }
      try {
        await register();
      } catch {
        setStatus({ kind: 'error', stage: 'registration' });
      }
    },
    onTap(listener) {
      tapListeners.add(listener);
      if (queuedTaps.length > 0) {
        const held = queuedTaps;
        queuedTaps = [];
        for (const tap of held) listener(tap);
      }
      return () => tapListeners.delete(listener);
    },
    onForeground(listener) {
      foregroundListeners.add(listener);
      return () => foregroundListeners.delete(listener);
    },
  };
}

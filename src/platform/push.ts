import type { ClientPlatform } from '../app/compose';
import type { NotificationState } from './notifications';

/**
 * True push: the server reaching a closed app. This port owns the device
 * half — asking the system to register, handing the token to whoever
 * registers it with the server, and reporting a tapped or foregrounded
 * notification. Whether anything is ever sent is the server's side: with
 * no push credentials configured there, registration still answers and
 * nothing arrives.
 *
 * Registration never prompts. The permission question stays where it
 * already lives (the well-timed ask and Settings); this port registers
 * only when the permission is already granted, and re-registers on every
 * sign-in so a token the system rotated reaches the server.
 */

/** What a tapped notification asks the app to open. Ids only, as the server sends them. */
export interface PushTap {
  inspectionId: string | null;
  notificationId: string | null;
}

export interface PushPort {
  /** False on Windows and in a build without the plugin: nothing registers, nothing is offered. */
  readonly supported: boolean;
  /**
   * Registers with the system when the notification permission is granted
   * and reports each token (the first and every rotation) to `onToken`.
   * Resolves once listeners are in place; the token itself arrives
   * asynchronously. Never rejects and never prompts.
   */
  start(onToken: (token: string) => void): Promise<void>;
  /** Stops reporting tokens and taps. The system registration itself is left alone. */
  stop(): Promise<void>;
  /** The token most recently reported, or null before the first registration. */
  currentToken(): string | null;
  /** A notification was tapped: open what it names. */
  onTap(listener: (tap: PushTap) => void): () => void;
  /** A notification arrived while the app is open: refresh what it changed, show nothing twice. */
  onForeground(listener: () => void): () => void;
}

export const unsupportedPush: PushPort = {
  supported: false,
  start: () => Promise.resolve(),
  stop: () => Promise.resolve(),
  currentToken: () => null,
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

/** The Android channel the server addresses (`channel_id`); created here or FCM falls back to its own. */
export const PUSH_CHANNEL_ID = 'notifications';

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
  return {
    inspectionId: id(record.inspectionId) ?? id(record.entityId),
    notificationId: id(record.notificationId),
  };
}

export function createPush(plugin: PushPluginLike, platform: ClientPlatform): PushPort {
  if (platform === 'windows') return unsupportedPush;
  let token: string | null = null;
  let handles: { remove(): Promise<void> }[] = [];
  let started = false;
  let reportToken: ((token: string) => void) | null = null;
  const tapListeners = new Set<(tap: PushTap) => void>();
  const foregroundListeners = new Set<() => void>();

  return {
    supported: true,
    async start(onToken) {
      // Listeners go in once; the permission check and register run on
      // every call, so a permission granted after the first start (the
      // ask, Settings) registers on the next sign-in or refresh.
      reportToken = onToken;
      try {
        if (!started) {
          started = true;
          handles = await Promise.all([
          plugin.addListener('registration', (event: { value?: unknown }) => {
            if (typeof event.value !== 'string' || event.value.length === 0) return;
            token = event.value;
            reportToken?.(token);
          }),
          // A failed registration (no google-services.json in the build, no
          // push capability on the identifier) is a build fact, not a user
          // error: nothing is shown and the inbox keeps working.
          plugin.addListener('registrationError', () => undefined),
          plugin.addListener('pushNotificationReceived', () => {
            for (const listener of [...foregroundListeners]) listener();
          }),
          plugin.addListener('pushNotificationActionPerformed', (event: { notification?: { data?: unknown } }) => {
            const tap = pushTapOf(event.notification?.data);
            for (const listener of [...tapListeners]) listener(tap);
          }),
          ]);
        }
        if (platform === 'android') {
          await plugin.createChannel?.({
            id: PUSH_CHANNEL_ID,
            name: 'Notifications',
            description: 'Messages and updates about your inspections',
            importance: 4,
          }).catch(() => undefined);
        }
        if (stateOf((await plugin.checkPermissions()).receive) === 'granted') {
          await plugin.register();
        }
      } catch {
        // Registration is best-effort; a later sign-in tries again.
        started = false;
      }
    },
    async stop() {
      started = false;
      const held = handles;
      handles = [];
      await Promise.all(held.map((handle) => handle.remove().catch(() => undefined)));
    },
    currentToken: () => token,
    onTap(listener) {
      tapListeners.add(listener);
      return () => tapListeners.delete(listener);
    },
    onForeground(listener) {
      foregroundListeners.add(listener);
      return () => foregroundListeners.delete(listener);
    },
  };
}

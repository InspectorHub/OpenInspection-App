import type { ClientPlatform } from '../app/compose';

/**
 * What the app knows about the system's notification permission. The Android
 * foreground service that keeps uploads running needs it; a publish or a
 * delivery finished in the app also confirms itself with a local
 * notification where the permission allows; and push registration
 * (platform/push.ts) only registers once it is granted. On iOS this is the
 * one notification permission there is, so the app asks there too.
 */
export type NotificationState = 'granted' | 'denied' | 'prompt' | 'unsupported';

export interface NotificationPermissionPort {
  check(): Promise<NotificationState>;
  /** Shows the system prompt and returns the answer. */
  request(): Promise<NotificationState>;
}

/** The part of the Local Notifications plugin the app uses: permission calls, and scheduling one immediate confirmation. */
export interface NotificationPluginLike {
  checkPermissions(): Promise<{ display?: string }>;
  requestPermissions(): Promise<{ display?: string }>;
  schedule?(options: { notifications: { id: number; title: string; body: string; schedule: { at: Date } }[] }): Promise<unknown>;
}

/**
 * Confirms something this device just did — a report published, a report
 * sent — with a local notification, so the confirmation survives leaving the
 * screen. Never rejects and never asks for permission by itself: without a
 * granted permission it quietly does nothing.
 */
export interface LocalNotifier {
  notify(title: string, body: string): Promise<void>;
}

export const silentNotifier: LocalNotifier = { notify: () => Promise.resolve() };

let nextNotificationId = 1;

export function createLocalNotifier(
  plugin: NotificationPluginLike,
  platform: ClientPlatform,
  now: () => number = Date.now,
): LocalNotifier {
  return {
    async notify(title, body) {
      if (platform === 'windows') return;
      try {
        if (stateOf((await plugin.checkPermissions()).display) !== 'granted') return;
        const id = nextNotificationId;
        nextNotificationId += 1;
        await plugin.schedule?.({
          notifications: [{ id, title, body, schedule: { at: new Date(now() + 500) } }],
        });
      } catch {
        // A confirmation that cannot be shown changes nothing about the act it confirms.
      }
    },
  };
}

function stateOf(raw: string | undefined): NotificationState {
  switch (raw) {
    case 'granted':
      return 'granted';
    case 'prompt':
    case 'prompt-with-rationale':
      return 'prompt';
    default:
      // An answer this code does not know is never read as permission.
      return 'denied';
  }
}

export function createNotificationPermission(plugin: NotificationPluginLike, platform: ClientPlatform): NotificationPermissionPort {
  const ask = async (call: () => Promise<{ display?: string }>): Promise<NotificationState> => {
    if (platform === 'windows') return 'unsupported';
    try {
      return stateOf((await call()).display);
    } catch {
      return 'unsupported';
    }
  };
  return {
    check: () => ask(() => plugin.checkPermissions()),
    request: () => ask(() => plugin.requestPermissions()),
  };
}

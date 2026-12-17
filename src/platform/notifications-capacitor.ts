import { LocalNotifications } from '@capacitor/local-notifications';
import type { ClientPlatform } from '../app/compose';
import { createLocalNotifier, createNotificationPermission, type LocalNotifier, type NotificationPermissionPort } from './notifications';

/** Thin real-plugin wiring. */
export function createRealNotificationPermission(platform: ClientPlatform): NotificationPermissionPort {
  return createNotificationPermission(LocalNotifications, platform);
}

export function createRealLocalNotifier(platform: ClientPlatform): LocalNotifier {
  return createLocalNotifier(LocalNotifications, platform);
}

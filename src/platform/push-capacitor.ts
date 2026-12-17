import { PushNotifications } from '@capacitor/push-notifications';
import type { ClientPlatform } from '../app/compose';
import { createPush, type PushPort } from './push';

/** Thin real-plugin wiring. */
export function createRealPush(platform: ClientPlatform): PushPort {
  return createPush(PushNotifications, platform);
}

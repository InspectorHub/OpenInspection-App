import { PushNotifications } from '@capacitor/push-notifications';
import type { ClientPlatform } from '../app/compose';
import type { KeyValue } from './kv';
import { createPush, type PushPort } from './push';

/** Thin real-plugin wiring. The kv remembers the token across restarts for sign-out. */
export function createRealPush(platform: ClientPlatform, kv?: KeyValue): PushPort {
  return createPush(PushNotifications, platform, kv);
}

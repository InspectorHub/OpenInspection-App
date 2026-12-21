import { registerPlugin } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import type { ClientPlatform } from '../app/compose';
import type { KeyValue } from './kv';
import { createPush, type PushPort } from './push';

/**
 * The app's own Android plugin (PushConfigPlugin.java): whether Firebase
 * was initialised in this build, which is true only when
 * google-services.json was present at build time. Without it the push
 * plugin's native register() throws inside the bridge and crashes the
 * app, so registration is gated on this answer. iOS needs no gate: a
 * missing push capability answers through registrationError instead.
 */
interface PushConfigPlugin {
  isConfigured(): Promise<{ configured: boolean }>;
}

const PushConfig = registerPlugin<PushConfigPlugin>('PushConfig');

/** Thin real-plugin wiring. The kv remembers the token across restarts for sign-out. */
export function createRealPush(platform: ClientPlatform, kv?: KeyValue): PushPort {
  const gate =
    platform === 'android'
      ? async (): Promise<boolean> => (await PushConfig.isConfigured()).configured === true
      : undefined;
  return createPush(PushNotifications, platform, kv, gate);
}

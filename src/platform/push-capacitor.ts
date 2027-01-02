import { registerPlugin } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import type { ClientPlatform } from '../app/compose';
import type { KeyValue } from './kv';
import type { SecureStore } from './secure-store';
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

/** Thin real-plugin wiring. The secure store remembers the token across restarts for sign-out; the kv is only the legacy copy to migrate away from. */
export function createRealPush(platform: ClientPlatform, store?: SecureStore, legacyKv?: KeyValue): PushPort {
  const gate =
    platform === 'android'
      ? async (): Promise<boolean> => (await PushConfig.isConfigured()).configured === true
      : undefined;
  return createPush(PushNotifications, platform, store, gate, legacyKv);
}

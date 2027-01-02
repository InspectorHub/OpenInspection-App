import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PUSH_CHANNEL_ID } from './platform/push';

const manifest = readFileSync(join(process.cwd(), 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');

/** Every `<uses-permission>` element with its attributes, comments removed first. */
function permissions(xml: string): Array<{ name: string; remove: boolean }> {
  const withoutComments = xml.replace(/<!--[\s\S]*?-->/g, '');
  return [...withoutComments.matchAll(/<uses-permission\b([^>]*?)\/?>/g)].map((match) => {
    const attributes = match[1] ?? '';
    return {
      name: /android:name="([^"]+)"/.exec(attributes)?.[1] ?? '',
      remove: /tools:node="remove"/.test(attributes),
    };
  });
}

describe('the Android manifest permissions', () => {
  it('reads permissions out of markup (control for the pinned list below)', () => {
    expect(permissions('<!-- <uses-permission android:name="x.A" /> --><uses-permission android:name="x.B"/><uses-permission android:name="x.C" tools:node="remove" />')).toEqual([
      { name: 'x.B', remove: false },
      { name: 'x.C', remove: true },
    ]);
  });

  it('asks for exactly these permissions: the network, the camera, the upload foreground service and the notification for it', () => {
    const asked = permissions(manifest)
      .filter((p) => !p.remove)
      .map((p) => p.name);
    expect(asked).toEqual([
      'android.permission.INTERNET',
      'android.permission.CAMERA',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
      'android.permission.POST_NOTIFICATIONS',
    ]);
  });

  it('removes the permissions that arrive through plugins and that the app never uses (boot restore, exact alarms, biometrics)', () => {
    const removed = permissions(manifest)
      .filter((p) => p.remove)
      .map((p) => p.name)
      .sort();
    expect(removed).toEqual([
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.RECEIVE_BOOT_COMPLETED',
      'android.permission.SCHEDULE_EXACT_ALARM',
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
      'android.permission.WRITE_EXTERNAL_STORAGE',
    ]);
    expect(manifest).toMatch(/xmlns:tools="http:\/\/schemas\.android\.com\/tools"/);
  });

  it('removes READ_EXTERNAL_STORAGE, which the upload library adds: uploads only read private app files', () => {
    const declared = permissions(manifest).filter((p) => p.name === 'android.permission.READ_EXTERNAL_STORAGE');
    expect(declared).toHaveLength(1);
    expect(declared[0]?.remove).toBe(true);
    // Control: a permission the app really uses is declared and not removed.
    expect(permissions(manifest).find((p) => p.name === 'android.permission.CAMERA')?.remove).toBeFalsy();
  });

  it('removes the notification plugin components that only serve scheduled notifications, by their exact names', () => {
    const removedComponents = [...manifest.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(receiver|provider|service|activity)\b([^>]*?)\/?>/g)]
      .filter((m) => /tools:node="remove"/.test(m[2] ?? ''))
      .map((m) => `${m[1] ?? ''} ${/android:name="([^"]+)"/.exec(m[2] ?? '')?.[1] ?? ''}`)
      .sort();
    expect(removedComponents).toEqual([
      'provider com.capacitorjs.plugins.localnotifications.LocalNotificationsAssetProvider',
      'receiver com.capacitorjs.plugins.localnotifications.LocalNotificationRestoreReceiver',
      'receiver com.capacitorjs.plugins.localnotifications.NotificationDismissReceiver',
      'receiver com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher',
    ]);
  });

  it('removes nothing that the upload service or the camera need (control: the app own provider and activity are untouched)', () => {
    expect(manifest).toMatch(/<provider\s+android:name="androidx\.core\.content\.FileProvider"(?![^>]*tools:node)/);
    expect(manifest).toMatch(/<activity[^>]*android:name="\.MainActivity"(?![^>]*tools:node)/);
  });

  it('declares the notification permission once', () => {
    expect(permissions(manifest).filter((p) => p.name === 'android.permission.POST_NOTIFICATIONS')).toHaveLength(1);
  });

  it('declares the FCM defaults: the channel the app creates, the monochrome icon and the brand colour', () => {
    const meta = (name: string): string | undefined =>
      new RegExp(`<meta-data\\s+android:name="${name.replaceAll('.', '\\.')}"\\s+android:(?:value|resource)="([^"]+)"`).exec(manifest)?.[1];
    expect(meta('com.google.firebase.messaging.default_notification_channel_id')).toBe(PUSH_CHANNEL_ID);
    expect(meta('com.google.firebase.messaging.default_notification_icon')).toBe('@drawable/ic_stat_notification');
    expect(meta('com.google.firebase.messaging.default_notification_color')).toBe('@color/notification_color');
    // The icon and colour the manifest names exist.
    const icon = readFileSync(join(process.cwd(), 'android', 'app', 'src', 'main', 'res', 'drawable', 'ic_stat_notification.xml'), 'utf8');
    expect(icon).toContain('<vector');
    const colors = readFileSync(join(process.cwd(), 'android', 'app', 'src', 'main', 'res', 'values', 'colors.xml'), 'utf8');
    expect(colors).toMatch(/<color name="notification_color">#[0-9A-Fa-f]{6}<\/color>/);
  });
});

describe('the Android SDK levels', () => {
  // README.md is the single source for the platform minimum (Android API 26);
  // variables.gradle is where the build reads it. Pin both, and the compile/target
  // levels beside them, so a bump is a deliberate change in both places.
  const variables = readFileSync(join(process.cwd(), 'android', 'variables.gradle'), 'utf8');
  const level = (name: string): number | undefined => {
    const match = new RegExp(`^\\s*${name} = (\\d+)\\s*$`, 'm').exec(variables);
    return match === null ? undefined : Number(match[1]);
  };

  it('minSdk is exactly 26, matching the README minimum', () => {
    expect(level('minSdkVersion')).toBe(26);
    // The Android platform row's minimum cell, not any stray mention: the
    // row is what a reader installs against.
    const readme = readFileSync(join(process.cwd(), 'README.md'), 'utf8');
    const row = readme.split('\n').find((line) => /^\|\s*Android\s*\|/.test(line));
    expect(row).toBeDefined();
    expect(row).toMatch(/\|\s*Android API 26\s*\|\s*$/);
  });

  it('compileSdk and targetSdk are exactly 37', () => {
    expect(level('compileSdkVersion')).toBe(37);
    expect(level('targetSdkVersion')).toBe(37);
    // Control: the reader finds real values, not a vacuous undefined.
    expect(level('minSdkVersion')).toBeGreaterThan(0);
    expect(level('noSuchSdkVersion')).toBeUndefined();
  });
});

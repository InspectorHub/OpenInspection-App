import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const NATIVE_DIR = join(ROOT, 'android', 'app', 'src', 'main', 'java', 'io', 'inspectorhub', 'app');
const pluginJava = readFileSync(join(NATIVE_DIR, 'PushConfigPlugin.java'), 'utf8');
const mainActivity = readFileSync(join(NATIVE_DIR, 'MainActivity.java'), 'utf8');
const wiring = readFileSync(join(ROOT, 'src', 'platform', 'push-capacitor.ts'), 'utf8');
const appGradle = readFileSync(join(ROOT, 'android', 'app', 'build.gradle'), 'utf8');
const variables = readFileSync(join(ROOT, 'android', 'variables.gradle'), 'utf8');
const pushPluginGradle = readFileSync(
  join(ROOT, 'node_modules', '@capacitor', 'push-notifications', 'android', 'build.gradle'),
  'utf8',
);

/**
 * A build without google-services.json must run without push, not crash:
 * the push plugin's native register() throws when no Firebase app was
 * initialised, and the bridge rethrows it. These pins keep the guard that
 * stands in front of that call wired on both sides.
 */
describe('push without Firebase configuration (native wiring)', () => {
  it('the Java plugin answers from FirebaseApp itself, under the name the web side asks', () => {
    const javaName = /@CapacitorPlugin\(name = "([^"]+)"\)/.exec(pluginJava)?.[1];
    expect(javaName).toBe('PushConfig');
    expect(wiring).toContain(`registerPlugin<PushConfigPlugin>('${String(javaName)}')`);
    expect(pluginJava).toMatch(/FirebaseApp\.getApps\(getContext\(\)\)\.isEmpty\(\)/);
    expect(pluginJava).toContain('"configured"');
    expect(wiring).toContain('isConfigured()');
    // Control: a renamed Java plugin would not satisfy the web side's name.
    expect(pluginJava.replace('name = "PushConfig"', 'name = "Other"')).not.toContain('name = "PushConfig"');
  });

  it('MainActivity registers the plugin before the bridge loads', () => {
    const register = mainActivity.indexOf('registerPlugin(PushConfigPlugin.class)');
    const bridgeLoads = mainActivity.indexOf('super.onCreate(savedInstanceState)');
    expect(register).toBeGreaterThan(-1);
    expect(bridgeLoads).toBeGreaterThan(register);
  });

  it('the gate is Android-only: iOS answers through registrationError and is never gated', () => {
    expect(wiring).toMatch(/platform === 'android'\s*\?\s*async/);
    expect(wiring).toContain(': undefined');
  });

  it('the app compiles against the Firebase version the push plugin ships, from one shared value', () => {
    const shared = /firebaseMessagingVersion = '([0-9.]+)'/.exec(variables)?.[1];
    expect(shared).toBeDefined();
    // The plugin takes rootProject's value when present and falls back to
    // its own default; the shared value must equal that default, so a
    // plugin update that moves Firebase fails here until both move.
    const pluginDefault = /firebaseMessagingVersion[^\n]*: '([0-9.]+)'/.exec(pushPluginGradle)?.[1];
    expect(pluginDefault).toBeDefined();
    expect(shared).toBe(pluginDefault);
    expect(appGradle).toContain('implementation "com.google.firebase:firebase-messaging:$firebaseMessagingVersion"');
  });

  it('the google-services plugin stays conditional on the file, so a build without it still builds', () => {
    expect(appGradle).toMatch(/if \(servicesJSON\.exists\(\)\) \{[\s\S]*apply plugin: 'com\.google\.gms\.google-services'/);
    expect(appGradle).toContain('google-services plugin not applied');
  });
});

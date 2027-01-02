import { describe, expect, it, vi } from 'vitest';
import type { Http, HttpRequest } from '../auth/http';
import { createMemoryKeyValue } from '../platform/kv';
import { createPush, PUSH_TOKEN_KEY, type PushPluginLike } from '../platform/push';
import { clearDeviceData, signOutDevice, unregisterPushDevice } from './sign-out';
import { createMemoryFiles } from './test-support/memory-files';
import { createSqlJsDb } from '../platform/db-sqljs';
import { migrate } from '../platform/schema';

function plugin() {
  const listeners = new Map<string, (event: never) => void>();
  const fake = {
    checkPermissions: vi.fn(() => Promise.resolve({ receive: 'granted' })),
    register: vi.fn(() => Promise.resolve()),
    createChannel: vi.fn(() => Promise.resolve()),
    addListener: vi.fn((eventName: string, listener: (event: never) => void) => {
      listeners.set(eventName, listener);
      return Promise.resolve({ remove: vi.fn(() => Promise.resolve()) });
    }),
    emit(eventName: string, event: unknown) {
      listeners.get(eventName)?.(event as never);
    },
  };
  return fake as typeof fake & PushPluginLike;
}

function http(fail = false) {
  const requests: HttpRequest[] = [];
  const fake: Http = {
    request: (req) => {
      requests.push(req);
      if (fail) return Promise.reject(new Error('offline'));
      return Promise.resolve({
        status: 200,
        headers: new Headers(),
        text: '{"success":true,"data":{}}',
        json: { success: true, data: {} },
        retryAfterMs: null,
        upgrade: null,
        serverDateMs: null,
      });
    },
  };
  return { fake, requests };
}

const tokens = () =>
  ({
    getAccessToken: vi.fn(() => Promise.resolve('access-token')),
    signOut: vi.fn(() => Promise.resolve()),
  }) as never;

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe('unregisterPushDevice', () => {
  it('unregisters the live token, stops the port and forgets the remembered token', async () => {
    const kv = createMemoryKeyValue();
    const fake = plugin();
    const push = createPush(fake, 'android', kv);
    await push.start(() => Promise.resolve({ pushConfigured: true }), 'https://a.test');
    fake.emit('registration', { value: 'token-1' });
    await flush();
    const { fake: httpFake, requests } = http();
    await unregisterPushDevice({ tokens: tokens(), push, http: httpFake, platform: 'android', appVersion: '0.1.2' }, ['https://a.test']);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe('https://a.test/api/notifications/devices/unregister');
    expect(requests[0]?.body).toBe(JSON.stringify({ token: 'token-1' }));
    expect(push.currentToken()).toBeNull();
    expect(push.status()).toEqual({ kind: 'idle' });
    await expect(push.persistedToken()).resolves.toBeNull();
  });

  it('after a restart, unregisters the remembered token at the origin it was registered to', async () => {
    const kv = createMemoryKeyValue({
      [PUSH_TOKEN_KEY]: JSON.stringify({ token: 'token-old', origin: 'https://old.test' }),
    });
    // The next launch: no registration has completed, so there is no live token.
    const push = createPush(plugin(), 'ios', kv);
    const { fake: httpFake, requests } = http();
    await unregisterPushDevice({ tokens: tokens(), push, http: httpFake, platform: 'ios', appVersion: '0.1.2' }, ['https://new.test']);
    expect(requests.map((r) => r.url)).toEqual([
      'https://new.test/api/notifications/devices/unregister',
      'https://old.test/api/notifications/devices/unregister',
    ]);
    await expect(push.persistedToken()).resolves.toBeNull();
  });

  it('offline, the unregister fails quietly and the token is still forgotten', async () => {
    const kv = createMemoryKeyValue({
      [PUSH_TOKEN_KEY]: JSON.stringify({ token: 'token-old', origin: 'https://a.test' }),
    });
    const push = createPush(plugin(), 'android', kv);
    const { fake: httpFake } = http(true);
    await expect(
      unregisterPushDevice({ tokens: tokens(), push, http: httpFake, platform: 'android', appVersion: '0.1.2' }, ['https://a.test']),
    ).resolves.toBeUndefined();
    await expect(push.persistedToken()).resolves.toBeNull();
  });

  it('sign-out unregisters before the sign-in is removed', async () => {
    const kv = createMemoryKeyValue({
      [PUSH_TOKEN_KEY]: JSON.stringify({ token: 'token-old', origin: 'https://a.test' }),
    });
    const push = createPush(plugin(), 'android', kv);
    const order: string[] = [];
    const { fake: httpFake } = http();
    const recordingHttp: Http = {
      request: (req) => {
        order.push('unregister');
        return httpFake.request(req);
      },
    };
    const tokenManager = {
      getAccessToken: vi.fn(() => Promise.resolve('access-token')),
      signOut: vi.fn(() => {
        order.push('sign-out');
        return Promise.resolve();
      }),
    };
    await signOutDevice(
      {
        tokens: tokenManager as never,
        files: { listCache: () => Promise.resolve([]), removeCache: () => Promise.resolve() } as never,
        clock: { now: () => 0 } as never,
        push,
        http: recordingHttp,
        platform: 'android',
        appVersion: '0.1.2',
      },
      'https://a.test',
    );
    expect(order).toEqual(['unregister', 'sign-out']);
  });
});

describe('clearDeviceData', () => {
  it('signs out every server in the history, not only the current one, and resets inherited settings', async () => {
    const db = await createSqlJsDb();
    await migrate(db, 0);
    await db.run("INSERT INTO device_state (key, value) VALUES ('server_url', 'https://a.test')");
    await db.run("INSERT INTO device_state (key, value) VALUES ('server_history', ?)", [
      JSON.stringify(['https://a.test', 'https://b.test', 'https://c.test']),
    ]);
    await db.run("INSERT INTO device_state (key, value) VALUES ('hub_cache:tenant-1:alice:hub.detail.https://a.test.i1', '{}')");
    const signedOut: string[] = [];
    const kv = createMemoryKeyValue({ 'hub.detail.https://a.test.i1': '{}', 'save_photos_to_gallery': '1' });
    let galleryReset = false;
    let desktopCleared = false;
    await clearDeviceData(
      {
        db,
        files: createMemoryFiles(),
        tokens: {
          getAccessToken: () => Promise.resolve('access-token'),
          signOut: (origin: string) => {
            signedOut.push(origin);
            return Promise.resolve();
          },
        } as never,
        clock: { now: () => 0 } as never,
        kv,
        gallerySetting: { get: () => Promise.resolve(true), set: () => Promise.resolve(), reset: () => { galleryReset = true; return kv.remove('save_photos_to_gallery'); } },
        clearDesktopData: () => { desktopCleared = true; return Promise.resolve(); },
      },
      ['https://a.test'],
    );
    expect(signedOut).toEqual(['https://a.test', 'https://b.test', 'https://c.test']);
    expect(galleryReset).toBe(true);
    expect(desktopCleared).toBe(true);
    expect(kv.entries()).toEqual({});
    expect(await db.query("SELECT key FROM device_state WHERE substr(key, 1, 10) = 'hub_cache:'")).toEqual([]);
  });
});

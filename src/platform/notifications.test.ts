import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createLocalNotifier, createNotificationPermission, type NotificationPluginLike } from './notifications';

function plugin(check: string, request: string = check): NotificationPluginLike & { checkPermissions: ReturnType<typeof vi.fn>; requestPermissions: ReturnType<typeof vi.fn> } {
  return {
    checkPermissions: vi.fn(() => Promise.resolve({ display: check })),
    requestPermissions: vi.fn(() => Promise.resolve({ display: request })),
  } as never;
}

describe('createNotificationPermission', () => {
  it.each([
    ['granted', 'granted'],
    ['denied', 'denied'],
    ['prompt', 'prompt'],
    ['prompt-with-rationale', 'prompt'],
  ])('reads the plugin answer %s as %s on Android', async (raw, expected) => {
    expect(await createNotificationPermission(plugin(raw), 'android').check()).toBe(expected);
  });

  it('treats an answer it does not know as denied, never as granted', async () => {
    expect(await createNotificationPermission(plugin('something-new'), 'android').check()).toBe('denied');
    expect(await createNotificationPermission({ checkPermissions: () => Promise.resolve({}), requestPermissions: () => Promise.resolve({}) } as never, 'android').check()).toBe('denied');
  });

  it('request asks the plugin and returns what the person answered', async () => {
    const p = plugin('prompt', 'granted');
    const port = createNotificationPermission(p, 'android');
    expect(await port.request()).toBe('granted');
    expect(p.requestPermissions).toHaveBeenCalledTimes(1);
    expect(p.checkPermissions).not.toHaveBeenCalled();
  });

  it('asks on iOS too — push needs the same permission there — and is unsupported only on Windows', async () => {
    const p = plugin('prompt', 'granted');
    const ios = createNotificationPermission(p, 'ios');
    expect(await ios.check()).toBe('prompt');
    expect(await ios.request()).toBe('granted');
    const windows = createNotificationPermission(p, 'windows');
    expect(await windows.check()).toBe('unsupported');
    expect(await windows.request()).toBe('unsupported');
    // Windows never touched the plugin: one check and one request, both iOS.
    expect(p.checkPermissions).toHaveBeenCalledTimes(1);
    expect(p.requestPermissions).toHaveBeenCalledTimes(1);
  });

  it('a plugin that fails reads as unsupported, so nothing nags and nothing throws', async () => {
    const failing: NotificationPluginLike = { checkPermissions: () => Promise.reject(new Error('no plugin')), requestPermissions: () => Promise.reject(new Error('no plugin')) };
    const port = createNotificationPermission(failing, 'android');
    expect(await port.check()).toBe('unsupported');
    expect(await port.request()).toBe('unsupported');
    const throwing: NotificationPluginLike = {
      checkPermissions: () => {
        throw new Error('sync');
      },
      requestPermissions: () => {
        throw new Error('sync');
      },
    };
    expect(await createNotificationPermission(throwing, 'android').check()).toBe('unsupported');
  });
});

describe('createLocalNotifier', () => {
  it('schedules one immediate confirmation when permission is granted', async () => {
    const schedule = vi.fn((_options: { notifications: { title: string; body: string; schedule: { at: Date } }[] }) => Promise.resolve({}));
    const pluginLike: NotificationPluginLike = {
      checkPermissions: () => Promise.resolve({ display: 'granted' }),
      requestPermissions: () => Promise.resolve({ display: 'granted' }),
      schedule,
    };
    await createLocalNotifier(pluginLike, 'android', () => 1000).notify('Report published', '1 Main St');
    expect(schedule).toHaveBeenCalledTimes(1);
    const arg = schedule.mock.calls[0]?.[0];
    expect(arg?.notifications[0]?.title).toBe('Report published');
    expect(arg?.notifications[0]?.schedule.at.getTime()).toBe(1500);
  });

  it('stays silent without permission, on Windows, and when the plugin fails', async () => {
    const schedule = vi.fn(() => Promise.resolve({}));
    const denied: NotificationPluginLike = {
      checkPermissions: () => Promise.resolve({ display: 'denied' }),
      requestPermissions: () => Promise.resolve({ display: 'denied' }),
      schedule,
    };
    await createLocalNotifier(denied, 'android').notify('t', 'b');
    const granted: NotificationPluginLike = { ...denied, checkPermissions: () => Promise.resolve({ display: 'granted' }) };
    await createLocalNotifier(granted, 'windows').notify('t', 'b');
    expect(schedule).not.toHaveBeenCalled();
    const failing: NotificationPluginLike = {
      checkPermissions: () => Promise.reject(new Error('no plugin')),
      requestPermissions: () => Promise.reject(new Error('no plugin')),
      schedule,
    };
    await expect(createLocalNotifier(failing, 'ios').notify('t', 'b')).resolves.toBeUndefined();
  });
});

describe('local notification content', () => {
  it('the inspection screen confirms with a generic body, never the property address', () => {
    const source = readFileSync(new URL('../ui/InspectionDetail.tsx', import.meta.url), 'utf8');
    // Every notification call in the screen, whatever receiver or helper a
    // refactor routes it through: a scan that only matched one spelling
    // could silently stop checking a path that reintroduced the address.
    const notifyCalls = source.match(/[\w$?.]*notify\([^)]*\)/g) ?? [];
    expect(notifyCalls.length).toBeGreaterThanOrEqual(2); // positive control: both publish and send confirm
    for (const call of notifyCalls) {
      expect(call).toContain('notifyGenericBody');
      expect(call).not.toContain('address');
    }
  });
});

import { describe, expect, it, vi } from 'vitest';
import { createMemoryKeyValue } from './kv';
import { createPush, pushRouteOf, pushTapOf, PUSH_CHANNEL_ID, PUSH_TOKEN_KEY, type PushPluginLike } from './push';

function plugin(permission: string) {
  const listeners = new Map<string, (event: never) => void>();
  const removes: ReturnType<typeof vi.fn>[] = [];
  const fake = {
    checkPermissions: vi.fn(() => Promise.resolve({ receive: permission })),
    register: vi.fn(() => Promise.resolve()),
    createChannel: vi.fn(() => Promise.resolve()),
    addListener: vi.fn((eventName: string, listener: (event: never) => void) => {
      listeners.set(eventName, listener);
      const remove = vi.fn(() => Promise.resolve());
      removes.push(remove);
      return Promise.resolve({ remove });
    }),
    removes,
    emit(eventName: string, event: unknown) {
      listeners.get(eventName)?.(event as never);
    },
  };
  return fake as typeof fake & PushPluginLike;
}

const flush = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe('createPush', () => {
  it('registers only when the permission is already granted, and reports the token', async () => {
    const granted = plugin('granted');
    const onToken = vi.fn(() => Promise.resolve({ pushConfigured: true }));
    const push = createPush(granted, 'android');
    await push.start(onToken);
    expect(granted.register).toHaveBeenCalledTimes(1);
    expect(granted.createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: PUSH_CHANNEL_ID }));
    expect(push.status()).toEqual({ kind: 'registering' });
    granted.emit('registration', { value: 'token-1' });
    await flush();
    expect(onToken).toHaveBeenCalledWith('token-1');
    expect(push.currentToken()).toBe('token-1');
    expect(push.status()).toEqual({ kind: 'registered', pushConfigured: true });
    // A rotation reports again through the same listener.
    granted.emit('registration', { value: 'token-2' });
    await flush();
    expect(onToken).toHaveBeenLastCalledWith('token-2');
    expect(push.currentToken()).toBe('token-2');
  });

  it('keeps the server answer: registered but not configured is its own status', async () => {
    const fake = plugin('granted');
    const push = createPush(fake, 'ios');
    await push.start(() => Promise.resolve({ pushConfigured: false }));
    fake.emit('registration', { value: 'token-1' });
    await flush();
    expect(push.status()).toEqual({ kind: 'registered', pushConfigured: false });
  });

  it('never prompts: without the permission nothing registers (control: granted does)', async () => {
    const prompt = plugin('prompt');
    const promptPush = createPush(prompt, 'ios');
    await promptPush.start(vi.fn());
    expect(prompt.register).not.toHaveBeenCalled();
    expect(promptPush.status()).toEqual({ kind: 'permission-not-granted' });
    const denied = plugin('denied');
    await createPush(denied, 'android').start(vi.fn());
    expect(denied.register).not.toHaveBeenCalled();
  });

  it('a second start after the permission is granted registers then', async () => {
    const fake = plugin('prompt');
    const push = createPush(fake, 'ios');
    await push.start(vi.fn());
    expect(fake.register).not.toHaveBeenCalled();
    fake.checkPermissions.mockResolvedValue({ receive: 'granted' });
    await push.start(vi.fn());
    expect(fake.register).toHaveBeenCalledTimes(1);
    // Listeners went in once, not twice.
    expect(fake.addListener).toHaveBeenCalledTimes(4);
  });

  it('is unsupported on Windows and never touches the plugin there', async () => {
    const fake = plugin('granted');
    const push = createPush(fake, 'windows');
    expect(push.supported).toBe(false);
    expect(push.status()).toEqual({ kind: 'unsupported' });
    await push.start(vi.fn());
    expect(fake.addListener).not.toHaveBeenCalled();
    expect(fake.register).not.toHaveBeenCalled();
  });

  it('reports taps with ids only, and foreground arrivals; a dismissal is not a tap', async () => {
    const fake = plugin('granted');
    const push = createPush(fake, 'ios');
    const onTap = vi.fn();
    const onForeground = vi.fn();
    push.onTap(onTap);
    push.onForeground(onForeground);
    await push.start(vi.fn());
    fake.emit('pushNotificationActionPerformed', {
      actionId: 'tap',
      notification: { data: { inspectionId: 'i1', notificationId: 'n1', title: 'ignored' } },
    });
    expect(onTap).toHaveBeenCalledWith({ inspectionId: 'i1', notificationId: 'n1', entityType: null, entityId: null });
    fake.emit('pushNotificationActionPerformed', {
      actionId: 'dismiss',
      notification: { data: { inspectionId: 'i1', notificationId: 'n1' } },
    });
    expect(onTap).toHaveBeenCalledTimes(1);
    fake.emit('pushNotificationReceived', { data: {} });
    expect(onForeground).toHaveBeenCalledTimes(1);
  });

  it('queues a tap that arrives before anyone listens (cold start) and hands it to the first listener once', async () => {
    const fake = plugin('granted');
    const push = createPush(fake, 'android');
    await push.start(vi.fn());
    fake.emit('pushNotificationActionPerformed', {
      actionId: 'tap',
      notification: { data: { entityType: 'inspection', entityId: 'i9', notificationId: 'n9' } },
    });
    // The same notification delivered again while still queued does not double up.
    fake.emit('pushNotificationActionPerformed', {
      actionId: 'tap',
      notification: { data: { entityType: 'inspection', entityId: 'i9', notificationId: 'n9' } },
    });
    const onTap = vi.fn();
    push.onTap(onTap);
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(onTap).toHaveBeenCalledWith({ inspectionId: 'i9', notificationId: 'n9', entityType: 'inspection', entityId: 'i9' });
    const second = vi.fn();
    push.onTap(second);
    expect(second).not.toHaveBeenCalled();
  });

  it('a registration error is status with a retry, not silence', async () => {
    const fake = plugin('granted');
    const push = createPush(fake, 'android');
    const seen: unknown[] = [];
    push.onStatus((status) => seen.push(status));
    await push.start(() => Promise.resolve({ pushConfigured: true }));
    fake.emit('registrationError', { error: 'no google-services.json' });
    expect(push.status()).toEqual({ kind: 'error', stage: 'registration' });
    await push.retry();
    expect(fake.register).toHaveBeenCalledTimes(2);
    fake.emit('registration', { value: 'token-1' });
    await flush();
    expect(push.status()).toEqual({ kind: 'registered', pushConfigured: true });
    expect(seen).toContainEqual({ kind: 'error', stage: 'registration' });
  });

  it('an upload failure is status, and retry re-uploads the token already held', async () => {
    const fake = plugin('granted');
    const push = createPush(fake, 'ios');
    let attempts = 0;
    await push.start(() => {
      attempts += 1;
      return attempts === 1 ? Promise.reject(new Error('offline')) : Promise.resolve({ pushConfigured: true });
    });
    fake.emit('registration', { value: 'token-1' });
    await flush();
    expect(push.status()).toEqual({ kind: 'error', stage: 'upload' });
    await push.retry();
    expect(attempts).toBe(2);
    // No second system registration was needed for the same token.
    expect(fake.register).toHaveBeenCalledTimes(1);
    expect(push.status()).toEqual({ kind: 'registered', pushConfigured: true });
  });

  it('remembers the token and its origin across a restart, and forgets it on request', async () => {
    const kv = createMemoryKeyValue();
    const fake = plugin('granted');
    const push = createPush(fake, 'android', kv);
    await push.start(() => Promise.resolve({ pushConfigured: true }), 'https://example.test');
    fake.emit('registration', { value: 'token-1' });
    await flush();
    expect(kv.entries()[PUSH_TOKEN_KEY]).toContain('token-1');
    // A fresh port over the same store is the next launch.
    const relaunched = createPush(plugin('granted'), 'android', kv);
    expect(relaunched.currentToken()).toBeNull();
    await expect(relaunched.persistedToken()).resolves.toEqual({ token: 'token-1', origin: 'https://example.test' });
    await relaunched.forgetPersistedToken();
    await expect(relaunched.persistedToken()).resolves.toBeNull();
  });

  it('a remembered token that cannot be read is no token, never a crash', async () => {
    const kv = createMemoryKeyValue({ [PUSH_TOKEN_KEY]: 'not json' });
    await expect(createPush(plugin('granted'), 'ios', kv).persistedToken()).resolves.toBeNull();
    const wrongShape = createMemoryKeyValue({ [PUSH_TOKEN_KEY]: '{"token":42}' });
    await expect(createPush(plugin('granted'), 'ios', wrongShape).persistedToken()).resolves.toBeNull();
  });

  it('stop clears listeners, callbacks, the token and the queued taps, so the next account inherits nothing', async () => {
    const kv = createMemoryKeyValue();
    const fake = plugin('granted');
    const push = createPush(fake, 'android', kv);
    const onToken = vi.fn(() => Promise.resolve({ pushConfigured: true }));
    const onTap = vi.fn();
    push.onTap(onTap);
    await push.start(onToken, 'https://example.test');
    fake.emit('registration', { value: 'token-1' });
    await flush();
    await push.stop();
    expect(push.currentToken()).toBeNull();
    expect(push.status()).toEqual({ kind: 'idle' });
    expect(fake.removes).toHaveLength(4);
    for (const remove of fake.removes) expect(remove).toHaveBeenCalledTimes(1);
    // The persisted token survives stop: sign-out reads it to unregister, then forgets it.
    await expect(push.persistedToken()).resolves.toEqual({ token: 'token-1', origin: 'https://example.test' });
    // A rotation or tap after stop reaches nobody (the plugin listeners are gone,
    // and even a stray delivery finds no callback).
    fake.emit('registration', { value: 'token-2' });
    await flush();
    expect(onToken).toHaveBeenCalledTimes(1);
    // Starting again re-adds the plugin listeners.
    await push.start(onToken, 'https://other.test');
    expect(fake.addListener).toHaveBeenCalledTimes(8);
    expect(fake.register).toHaveBeenCalledTimes(2);
  });

  it('without Firebase configured the gate keeps register() uncalled: error status, retry included, never a crash', async () => {
    // Android with no google-services.json in the build: the native
    // register() would throw inside the bridge, so it must not be called.
    const fake = plugin('granted');
    const gate = vi.fn(() => Promise.resolve(false));
    const push = createPush(fake, 'android', undefined, gate);
    await expect(push.start(vi.fn())).resolves.toBeUndefined();
    expect(gate).toHaveBeenCalledTimes(1);
    expect(fake.register).not.toHaveBeenCalled();
    expect(push.status()).toEqual({ kind: 'error', stage: 'registration' });
    expect(push.currentToken()).toBeNull();
    await expect(push.retry()).resolves.toBeUndefined();
    expect(fake.register).not.toHaveBeenCalled();
    expect(push.status()).toEqual({ kind: 'error', stage: 'registration' });
    // Control: the same build with Firebase configured registers.
    const configured = plugin('granted');
    const configuredPush = createPush(configured, 'android', undefined, () => Promise.resolve(true));
    await configuredPush.start(vi.fn());
    expect(configured.register).toHaveBeenCalledTimes(1);
    expect(configuredPush.status()).toEqual({ kind: 'registering' });
  });

  it('a gate that itself fails is treated as not configured, not as a crash', async () => {
    const fake = plugin('granted');
    const push = createPush(fake, 'android', undefined, () => Promise.reject(new Error('no plugin')));
    await expect(push.start(vi.fn())).resolves.toBeUndefined();
    expect(fake.register).not.toHaveBeenCalled();
    expect(push.status()).toEqual({ kind: 'error', stage: 'registration' });
  });

  it('permission denied is answered before the gate: nothing registers and the gate is not asked', async () => {
    const fake = plugin('denied');
    const gate = vi.fn(() => Promise.resolve(false));
    const push = createPush(fake, 'android', undefined, gate);
    await push.start(vi.fn());
    expect(push.status()).toEqual({ kind: 'permission-not-granted' });
    expect(gate).not.toHaveBeenCalled();
    expect(fake.register).not.toHaveBeenCalled();
  });

  it('iOS without the push capability: registrationError is the error status, with a retry', async () => {
    const fake = plugin('granted');
    const push = createPush(fake, 'ios');
    await push.start(vi.fn());
    expect(fake.register).toHaveBeenCalledTimes(1);
    fake.emit('registrationError', { error: 'no valid aps-environment entitlement' });
    expect(push.status()).toEqual({ kind: 'error', stage: 'registration' });
    await expect(push.retry()).resolves.toBeUndefined();
    expect(fake.register).toHaveBeenCalledTimes(2);
  });

  it('a registration that answers with no token is a failure with a retry, not stuck registering', async () => {
    const fake = plugin('granted');
    const onToken = vi.fn(() => Promise.resolve({ pushConfigured: true }));
    const push = createPush(fake, 'android');
    await push.start(onToken);
    expect(push.status()).toEqual({ kind: 'registering' });
    fake.emit('registration', { value: '' });
    expect(push.status()).toEqual({ kind: 'error', stage: 'registration' });
    expect(onToken).not.toHaveBeenCalled();
    fake.emit('registration', {});
    expect(push.status()).toEqual({ kind: 'error', stage: 'registration' });
    // A real token afterwards still registers through the same listener.
    fake.emit('registration', { value: 'token-1' });
    await flush();
    expect(onToken).toHaveBeenCalledWith('token-1');
    expect(push.status()).toEqual({ kind: 'registered', pushConfigured: true });
  });

  it('listeners that only partly install are taken back out, so the next start installs the whole set once', async () => {
    const fake = plugin('granted');
    let attempts = 0;
    fake.addListener.mockImplementation((() => {
      attempts += 1;
      if (attempts === 2) return Promise.reject(new Error('listener refused'));
      const remove = vi.fn(() => Promise.resolve());
      fake.removes.push(remove);
      return Promise.resolve({ remove });
    }) as unknown as typeof fake.addListener);
    const push = createPush(fake, 'android');
    await expect(push.start(vi.fn())).resolves.toBeUndefined();
    expect(push.status()).toEqual({ kind: 'error', stage: 'registration' });
    expect(fake.register).not.toHaveBeenCalled();
    // The three that went in were removed again.
    expect(fake.removes).toHaveLength(3);
    for (const remove of fake.removes) expect(remove).toHaveBeenCalledTimes(1);
    await push.start(vi.fn());
    expect(fake.addListener).toHaveBeenCalledTimes(8);
    expect(fake.register).toHaveBeenCalledTimes(1);
    expect(push.status()).toEqual({ kind: 'registering' });
  });

  it('a plugin that fails never rejects, and says so in the status', async () => {
    const failing: PushPluginLike = {
      checkPermissions: () => Promise.reject(new Error('no plugin')),
      register: () => Promise.reject(new Error('no plugin')),
      addListener: () => Promise.reject(new Error('no plugin')),
    };
    const push = createPush(failing, 'android');
    await expect(push.start(vi.fn())).resolves.toBeUndefined();
    expect(push.status()).toEqual({ kind: 'error', stage: 'registration' });
  });
});

describe('pushTapOf', () => {
  it('reads ids, falls back to the entity id, and ignores anything else', () => {
    expect(pushTapOf({ inspectionId: 'i1' })).toEqual({ inspectionId: 'i1', notificationId: null, entityType: null, entityId: null });
    expect(pushTapOf({ entityId: 'i2', notificationId: 'n2' })).toEqual({
      inspectionId: 'i2',
      notificationId: 'n2',
      entityType: null,
      entityId: 'i2',
    });
    expect(pushTapOf(null)).toEqual({ inspectionId: null, notificationId: null, entityType: null, entityId: null });
    expect(pushTapOf({ inspectionId: 42 })).toEqual({ inspectionId: null, notificationId: null, entityType: null, entityId: null });
  });

  it('a typed entity that is not an inspection is never read as one', () => {
    expect(pushTapOf({ entityType: 'contact', entityId: 'c1' }).inspectionId).toBeNull();
    expect(pushTapOf({ entityType: 'inspection', entityId: 'i3' }).inspectionId).toBe('i3');
  });
});

describe('pushRouteOf', () => {
  it('routes by entity type, and anything unknown to the notifications list', () => {
    expect(pushRouteOf(pushTapOf({ entityType: 'inspection', entityId: 'i1' }))).toEqual({ kind: 'inspection', inspectionId: 'i1' });
    expect(pushRouteOf(pushTapOf({ entityType: 'contact', entityId: 'c1' }))).toEqual({ kind: 'messages', contactId: 'c1' });
    expect(pushRouteOf(pushTapOf({ entityType: 'message', entityId: 'm1' }))).toEqual({ kind: 'messages', contactId: null });
    expect(pushRouteOf(pushTapOf({ entityType: 'invoice', entityId: 'inv1' }))).toEqual({ kind: 'invoices' });
    expect(pushRouteOf(pushTapOf({ entityType: 'something-new', entityId: 'x1' }))).toEqual({ kind: 'notifications' });
    expect(pushRouteOf(pushTapOf({}))).toEqual({ kind: 'notifications' });
  });
});

describe('push token storage (secure store, legacy migration)', () => {
  it('persists in the secure store, never the non-secret store, and erases the legacy copy', async () => {
    const store = createMemoryKeyValue();
    const legacy = createMemoryKeyValue({ [PUSH_TOKEN_KEY]: JSON.stringify({ token: 'token-old', origin: 'https://a.test' }) });
    const fake = plugin('granted');
    const push = createPush(fake, 'android', store, undefined, legacy);
    await push.start(() => Promise.resolve({ pushConfigured: true }), 'https://a.test');
    fake.emit('registration', { value: 'token-new' });
    await flush();
    expect(store.entries()[PUSH_TOKEN_KEY]).toContain('token-new');
    expect(legacy.entries()[PUSH_TOKEN_KEY]).toBeUndefined();
  });

  it('migrates a legacy plaintext token into the secure store on first read', async () => {
    const store = createMemoryKeyValue();
    const legacy = createMemoryKeyValue({ [PUSH_TOKEN_KEY]: JSON.stringify({ token: 'token-old', origin: 'https://a.test' }) });
    const push = createPush(plugin('granted'), 'ios', store, undefined, legacy);
    await expect(push.persistedToken()).resolves.toEqual({ token: 'token-old', origin: 'https://a.test' });
    expect(store.entries()[PUSH_TOKEN_KEY]).toContain('token-old');
    expect(legacy.entries()[PUSH_TOKEN_KEY]).toBeUndefined();
    await push.forgetPersistedToken();
    expect(store.entries()[PUSH_TOKEN_KEY]).toBeUndefined();
  });
});

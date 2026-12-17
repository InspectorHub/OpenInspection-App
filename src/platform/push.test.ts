import { describe, expect, it, vi } from 'vitest';
import { createPush, pushTapOf, PUSH_CHANNEL_ID, type PushPluginLike } from './push';

function plugin(permission: string) {
  const listeners = new Map<string, (event: never) => void>();
  const fake = {
    checkPermissions: vi.fn(() => Promise.resolve({ receive: permission })),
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

describe('createPush', () => {
  it('registers only when the permission is already granted, and reports the token', async () => {
    const granted = plugin('granted');
    const onToken = vi.fn();
    const push = createPush(granted, 'android');
    await push.start(onToken);
    expect(granted.register).toHaveBeenCalledTimes(1);
    expect(granted.createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: PUSH_CHANNEL_ID }));
    granted.emit('registration', { value: 'token-1' });
    expect(onToken).toHaveBeenCalledWith('token-1');
    expect(push.currentToken()).toBe('token-1');
    // A rotation reports again through the same listener.
    granted.emit('registration', { value: 'token-2' });
    expect(onToken).toHaveBeenLastCalledWith('token-2');
    expect(push.currentToken()).toBe('token-2');
  });

  it('never prompts: without the permission nothing registers (control: granted does)', async () => {
    const prompt = plugin('prompt');
    await createPush(prompt, 'ios').start(vi.fn());
    expect(prompt.register).not.toHaveBeenCalled();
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
    await push.start(vi.fn());
    expect(fake.addListener).not.toHaveBeenCalled();
    expect(fake.register).not.toHaveBeenCalled();
  });

  it('reports taps with ids only, and foreground arrivals', async () => {
    const fake = plugin('granted');
    const push = createPush(fake, 'ios');
    const onTap = vi.fn();
    const onForeground = vi.fn();
    push.onTap(onTap);
    push.onForeground(onForeground);
    await push.start(vi.fn());
    fake.emit('pushNotificationActionPerformed', {
      notification: { data: { inspectionId: 'i1', notificationId: 'n1', title: 'ignored' } },
    });
    expect(onTap).toHaveBeenCalledWith({ inspectionId: 'i1', notificationId: 'n1' });
    fake.emit('pushNotificationReceived', { data: {} });
    expect(onForeground).toHaveBeenCalledTimes(1);
  });

  it('a plugin that fails never rejects', async () => {
    const failing: PushPluginLike = {
      checkPermissions: () => Promise.reject(new Error('no plugin')),
      register: () => Promise.reject(new Error('no plugin')),
      addListener: () => Promise.reject(new Error('no plugin')),
    };
    await expect(createPush(failing, 'android').start(vi.fn())).resolves.toBeUndefined();
  });
});

describe('pushTapOf', () => {
  it('reads ids, falls back to the entity id, and ignores anything else', () => {
    expect(pushTapOf({ inspectionId: 'i1' })).toEqual({ inspectionId: 'i1', notificationId: null });
    expect(pushTapOf({ entityId: 'i2', notificationId: 'n2' })).toEqual({ inspectionId: 'i2', notificationId: 'n2' });
    expect(pushTapOf(null)).toEqual({ inspectionId: null, notificationId: null });
    expect(pushTapOf({ inspectionId: 42 })).toEqual({ inspectionId: null, notificationId: null });
  });
});

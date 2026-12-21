// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNotificationAsk } from '../../app/notification-ask';
import { createMemoryKeyValue } from '../../platform/kv';
import type { NotificationPermissionPort, NotificationState } from '../../platform/notifications';
import { unsupportedPush, type PushPort, type PushStatus } from '../../platform/push';
import {
  NOTIFICATIONS_OFF,
  NOTIFICATIONS_OPEN,
  NotificationsSection,
  PUSH_ON,
  PUSH_REGISTRATION_FAILED,
  PUSH_SERVER_NOT_CONFIGURED,
  PUSH_UPLOAD_FAILED,
} from './NotificationsSection';

/** A push port whose status the test drives, as registration would. */
function fakePush(initial: PushStatus) {
  let status = initial;
  const listeners = new Set<(next: PushStatus) => void>();
  const push: PushPort = {
    ...unsupportedPush,
    supported: true,
    status: () => status,
    onStatus: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    retry: vi.fn(() => Promise.resolve()),
  };
  return {
    push,
    set(next: PushStatus) {
      status = next;
      for (const listener of [...listeners]) listener(next);
    },
  };
}

afterEach(cleanup);

function setup(
  initial: NotificationState,
  answer: NotificationState = 'granted',
  push: PushPort = unsupportedPush,
  onGranted?: () => void,
) {
  let current = initial;
  const permission = {
    check: vi.fn(() => Promise.resolve(current)),
    request: vi.fn(() => {
      current = answer;
      return Promise.resolve(answer);
    }),
  } satisfies NotificationPermissionPort;
  const kv = createMemoryKeyValue();
  render(
    <NotificationsSection
      services={{ notifications: permission, notificationAsk: createNotificationAsk({ kv, permission }), platform: 'android', push }}
      onGranted={onGranted}
    />,
  );
  return { permission, kv, set: (next: NotificationState) => (current = next) };
}

describe('NotificationsSection', () => {
  it('is not on the page where no permission is needed (Windows, a browser, a plugin that cannot answer)', async () => {
    const { permission } = setup('unsupported');
    await waitFor(() => expect(permission.check).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByRole('heading', { name: 'Notifications' })).toBeNull();
  });

  it('granted: says On, and offers nothing to press', async () => {
    setup('granted');
    expect(await screen.findByTestId('notification-state')).toHaveTextContent('On');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(NOTIFICATIONS_OFF)).toBeNull();
  });

  it('still open: says Off and the button shows the system prompt; the answer replaces the state', async () => {
    const { permission } = setup('prompt', 'granted');
    expect(await screen.findByText(NOTIFICATIONS_OPEN)).toBeInTheDocument();
    expect(screen.getByTestId('notification-state')).toHaveTextContent('Off');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Turn on notifications' }));
    await waitFor(() => expect(screen.getByTestId('notification-state')).toHaveTextContent('On'));
    expect(permission.request).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('refused by the system: says Off, points to Android Settings, and offers no button that cannot work', async () => {
    const { permission } = setup('denied');
    expect(await screen.findByText(NOTIFICATIONS_OFF)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
    expect(permission.request).not.toHaveBeenCalled();
  });

  it('reads the state again when the app becomes visible (a change made in Android Settings)', async () => {
    const { set } = setup('denied');
    expect(await screen.findByTestId('notification-state')).toHaveTextContent('Off');
    set('granted');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(screen.getByTestId('notification-state')).toHaveTextContent('On'));
  });

  it('stops listening once it is gone', async () => {
    const { permission } = setup('prompt');
    await screen.findByTestId('notification-state');
    cleanup();
    const calls = permission.check.mock.calls.length;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(permission.check.mock.calls.length).toBe(calls);
  });
  it('granted in Settings registers for push at once, exactly once', async () => {
    const onGranted = vi.fn();
    setup('prompt', 'granted', unsupportedPush, onGranted);
    await screen.findByText(NOTIFICATIONS_OPEN);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Turn on notifications' }));
    await waitFor(() => expect(screen.getByTestId('notification-state')).toHaveTextContent('On'));
    expect(onGranted).toHaveBeenCalledTimes(1);
  });

  it('a grant made in system Settings registers on return, and only on the change', async () => {
    const onGranted = vi.fn();
    const { set } = setup('denied', 'granted', unsupportedPush, onGranted);
    await screen.findByTestId('notification-state');
    expect(onGranted).not.toHaveBeenCalled();
    set('granted');
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(screen.getByTestId('notification-state')).toHaveTextContent('On'));
    expect(onGranted).toHaveBeenCalledTimes(1);
    // Becoming visible again with no change does not register again.
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(onGranted).toHaveBeenCalledTimes(1);
  });

  it('with the permission granted, the push state is shown as it is, with a retry on failure', async () => {
    const { push, set } = fakePush({ kind: 'registering' });
    setup('granted', 'granted', push);
    expect(await screen.findByTestId('push-state')).toHaveTextContent(/Registering this device/);
    set({ kind: 'registered', pushConfigured: true });
    await waitFor(() => expect(screen.getByTestId('push-state')).toHaveTextContent(PUSH_ON));
    expect(screen.queryByRole('button')).toBeNull();
    // Registered, but the server cannot send: said plainly, not as "on".
    set({ kind: 'registered', pushConfigured: false });
    await waitFor(() => expect(screen.getByTestId('push-state')).toHaveTextContent(PUSH_SERVER_NOT_CONFIGURED));
    set({ kind: 'error', stage: 'registration' });
    await waitFor(() => expect(screen.getByTestId('push-state')).toHaveTextContent(PUSH_REGISTRATION_FAILED));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try push registration again' }));
    expect(push.retry).toHaveBeenCalledTimes(1);
    set({ kind: 'error', stage: 'upload' });
    await waitFor(() => expect(screen.getByTestId('push-state')).toHaveTextContent(PUSH_UPLOAD_FAILED));
  });
});

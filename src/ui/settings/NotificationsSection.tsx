import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { AppServices } from '../../app/compose';
import type { NotificationState } from '../../platform/notifications';
import type { PushStatus } from '../../platform/push';
import { Body, Button } from '../kit';
import { useActionLatch } from '../latch';

export const NOTIFICATIONS_OFF =
  'Notifications are off for this app. Android keeps uploads running in the background and shows them as a notification, and a client message or a new booking cannot reach a closed app. To turn them on, open Android Settings, then Apps, InspectorHub, Notifications.';
export const NOTIFICATIONS_OPEN =
  'Android shows a notification while photos upload in the background, and notifications let a client message or a new booking reach a closed app. Turn them on to see both.';
export const NOTIFICATIONS_OFF_IOS =
  'Notifications are off for this app, so a client message or a new booking cannot reach a closed app. To turn them on, open Settings, then Notifications, InspectorHub.';
export const NOTIFICATIONS_OPEN_IOS =
  'Notifications let a client message or a new booking reach a closed app. Turn them on to hear about both.';
export const PUSH_ON = 'Push notifications are on for this device.';
export const PUSH_REGISTERING = 'Registering this device for push notifications…';
export const PUSH_SERVER_NOT_CONFIGURED =
  'This device is registered, but this server is not set up to send push notifications yet, so nothing will arrive while the app is closed. Messages still arrive in the app.';
export const PUSH_REGISTRATION_FAILED =
  'This device could not register for push notifications, so a client message or a new booking cannot reach a closed app. Messages still arrive in the app.';
export const PUSH_UPLOAD_FAILED =
  'This device could not be registered with the server for push notifications, so a client message or a new booking cannot reach a closed app. Check the connection and try again.';

export interface NotificationsSectionProps {
  services: Pick<AppServices, 'notifications' | 'notificationAsk' | 'platform' | 'push'>;
  /**
   * The permission has just been granted — here, or in system Settings and
   * seen on return. The caller registers for push at once, so it does not
   * wait for the next sign-in.
   */
  onGranted?(): void;
}

/** The push line under a granted permission: what registration actually reached, never just "On". */
function pushLine(status: PushStatus): string {
  switch (status.kind) {
    case 'registered':
      return status.pushConfigured === false ? PUSH_SERVER_NOT_CONFIGURED : PUSH_ON;
    case 'error':
      return status.stage === 'upload' ? PUSH_UPLOAD_FAILED : PUSH_REGISTRATION_FAILED;
    default:
      return PUSH_REGISTERING;
  }
}

/**
 * The state of the notification permission. Shown only where the app needs one (Android and iOS; push
 * registration waits on the same permission). When the question is still open a button asks it; once the
 * system has refused, it does not show its prompt again, so the way back is described in words. The state is
 * read again whenever the app becomes visible, which is how a change made in system Settings shows up here —
 * and a grant seen that way registers for push immediately. With the permission granted, the push
 * registration state is shown as it is: on, registering, registered with a server that cannot send yet,
 * or failed with a retry.
 */
export function NotificationsSection({ services, onGranted }: NotificationsSectionProps) {
  const headingId = useId();
  const [state, setState] = useState<NotificationState | null>(null);
  const [pushStatus, setPushStatus] = useState<PushStatus>(() => services.push.status());
  const latch = useActionLatch();
  const wasGranted = useRef<boolean | null>(null);
  const grantedRef = useRef(onGranted);
  grantedRef.current = onGranted;

  const noteState = useCallback((next: NotificationState): void => {
    setState(next);
    if (next === 'granted' && wasGranted.current === false) grantedRef.current?.();
    if (next !== 'unsupported') wasGranted.current = next === 'granted';
  }, []);

  const read = useCallback((): void => {
    services.notifications.check().then(noteState, () => setState('unsupported'));
  }, [services.notifications, noteState]);

  useEffect(() => {
    read();
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') read();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [read]);

  useEffect(() => services.push.onStatus(setPushStatus), [services.push]);

  if (state === null || state === 'unsupported') return null;

  async function turnOn(): Promise<void> {
    try {
      const answer = await services.notificationAsk.accept();
      const firstReadPending = wasGranted.current === null;
      noteState(answer);
      // The first read may not have landed yet, so noteState saw no change;
      // a grant from this button registers now either way, exactly once.
      if (answer === 'granted' && firstReadPending) grantedRef.current?.();
    } catch {
      setState('unsupported');
    }
  }

  const showPush = state === 'granted' && services.push.supported;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3">
      <h2 id={headingId} className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">
        Notifications
      </h2>
      <p data-testid="notification-state" className="text-base font-semibold text-ih-fg-1">
        {state === 'granted' ? 'On' : 'Off'}
      </p>
      {state !== 'granted' && (
        <Body>
          {services.platform === 'ios'
            ? state === 'prompt'
              ? NOTIFICATIONS_OPEN_IOS
              : NOTIFICATIONS_OFF_IOS
            : state === 'prompt'
              ? NOTIFICATIONS_OPEN
              : NOTIFICATIONS_OFF}
        </Body>
      )}
      {showPush && (
        <p data-testid="push-state" className="text-base leading-relaxed text-ih-fg-2">
          {pushLine(pushStatus)}
        </p>
      )}
      {showPush && pushStatus.kind === 'error' && (
        <Button variant="secondary" onClick={() => void latch(() => services.push.retry())}>
          Try push registration again
        </Button>
      )}
      {state === 'prompt' && (
        <Button variant="secondary" onClick={() => void latch(turnOn)}>
          Turn on notifications
        </Button>
      )}
    </section>
  );
}

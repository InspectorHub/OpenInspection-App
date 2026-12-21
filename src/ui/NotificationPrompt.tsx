import { useEffect, useRef, useState } from 'react';
import type { AppServices } from '../app/compose';
import type { TimerPort } from '../collab/timers';
import { ConfirmDialog } from './ConfirmDialog';
import { useActionLatch } from './latch';
import { useWaitingCount } from './use-waiting-count';

export interface NotificationPromptProps {
  services: Pick<AppServices, 'db' | 'notificationAsk' | 'platform'>;
  /** How many exports have been closed so far. The first one is a moment to explain the permission. */
  exportsClosed: number;
  /** True while another dialog is open: the explanation waits and shows when the way is clear. */
  suspended: boolean;
  timers?: TimerPort;
  /** The permission was just granted: register for push at once, not at the next sign-in. */
  onGranted?(): void;
}

/** Counts uploads only while the explanation is still due, so a device that is done asking reads nothing extra. */
function UnsentWatcher({ db, timers, onUnsent }: { db: AppServices['db']; timers: TimerPort | undefined; onUnsent(): void }) {
  const waiting = useWaitingCount(db, timers === undefined ? {} : { timers });
  const prev = useRef<number | null>(null);
  useEffect(() => {
    const was = prev.current;
    prev.current = waiting;
    // Only a fresh batch of waiting work asks again: a dismissal while work is still waiting does not bring the question straight back.
    if (waiting !== null && waiting > 0 && (was === null || was === 0)) onUnsent();
  }, [waiting, onUnsent]);
  return null;
}

/**
 * Asks for the notification permission at a moment the person can see why: the first time something is waiting to upload, or the
 * first time an export closes. A short explanation of our own comes first, then the system's prompt. The words name what the
 * permission is for on that platform: upload progress on Android, reaching a closed app on iOS. Only a deliberate answer ends
 * it: "Not now" and the system's reply are both remembered, so this never comes back (Settings keeps the way to turn it on
 * later). Back, Escape and a tap outside only put the question off: the next export close, or the next fresh batch of waiting
 * work, asks again. Renders nothing where no permission is needed.
 */
export function NotificationPrompt({ services, exportsClosed, suspended, timers, onGranted }: NotificationPromptProps) {
  const [due, setDue] = useState(false);
  const [wanted, setWanted] = useState(false);
  const [busy, setBusy] = useState(false);
  const latch = useActionLatch();
  const ask = services.notificationAsk;

  useEffect(() => {
    let current = true;
    ask.shouldExplain().then(
      (value) => {
        if (current) setDue(value);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [ask]);

  useEffect(() => {
    if (due && exportsClosed > 0) setWanted(true);
  }, [due, exportsClosed]);

  async function answer(accept: boolean): Promise<void> {
    setBusy(true);
    try {
      if (accept) {
        const answer = await ask.accept();
        if (answer === 'granted') onGranted?.();
      } else await ask.decline();
    } catch {
      // The system could not show its prompt; the question is closed all the same.
    }
    setWanted(false);
    setDue(false);
    setBusy(false);
  }

  /** Back, Escape or a tap outside: close the question and remember nothing, so the next trigger asks again. */
  function dismiss(): void {
    setWanted(false);
  }

  return (
    <>
      {due && <UnsentWatcher db={services.db} timers={timers} onUnsent={() => setWanted(true)} />}
      {due && wanted && !suspended && (
        <ConfirmDialog
          title={services.platform === 'ios' ? 'Hear about new messages?' : 'Show upload progress?'}
          description={
            services.platform === 'ios'
              ? 'Allow notifications so a client message or a new booking can reach this app while it is closed. You can change this later in Settings.'
              : 'While photos and videos upload in the background, Android shows a notification. Allow notifications to see it, and so a client message or a new booking can reach a closed app. You can change this later in Settings.'
          }
          confirmLabel="Allow notifications"
          cancelLabel="Not now"
          busy={busy}
          error={null}
          onConfirm={() => void latch(() => answer(true))}
          // Only the explicit "Not now" button is remembered; a dismissal puts the question off until the next trigger.
          onCancel={() => void latch(() => answer(false))}
          onDismiss={dismiss}
        />
      )}
    </>
  );
}

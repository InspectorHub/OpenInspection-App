import { createContext, useContext, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { realTimers, type TimerPort } from '../collab/timers';
import { useEscapeLayer } from './escape-layer';
import { useFocusTrap } from './modal-trap';
import { haptic } from '../platform/haptics';
import { Button, Notice } from './kit';

export interface ConfirmDialogProps {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** Styles the confirm button as an action that cannot be undone. */
  destructive?: boolean;
  /** Extra content between the description and the error, such as the counts that will be lost. */
  details?: ReactNode;
  /** True while the confirm button must stay off for a reason other than a running action (the details are still loading). */
  confirmDisabled?: boolean;
  busy: boolean;
  error: string | null;
  onConfirm(): void;
  onCancel(): void;
  /** A dismissal that is not the explicit cancel button (Escape, the Back key, a tap outside the box). When omitted, the cancel handler runs instead. */
  onDismiss?(): void;
  /** The timers behind the busy watchdog. Defaults to the real ones. */
  timers?: TimerPort;
}

/** A dialog that has been busy this long is treated as stuck: Back and Cancel work again while the action carries on. */
export const BUSY_WATCHDOG_MS = 30_000;

/** A modal that asks first: Cancel has focus, Escape and Cancel close it, Tab stays inside. Never `window.confirm`. */
export function ConfirmDialog({ title, description, confirmLabel, cancelLabel = 'Cancel', destructive = false, details, confirmDisabled = false, busy, error, onConfirm, onCancel, onDismiss, timers = realTimers }: ConfirmDialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const trapTab = useFocusTrap(dialogRef);
  const pressedBackdrop = useRef(false);
  // Escape, the Back key and a tap outside are dismissals, not the explicit cancel button; without a dismiss handler they are the cancel.
  const dismiss = onDismiss ?? onCancel;

  // An action that never settles must not trap the person: after the watchdog the dialog can be left, and the action goes on.
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!busy) {
      setStuck(false);
      return undefined;
    }
    const handle = timers.setTimeout(() => setStuck(true), BUSY_WATCHDOG_MS);
    return () => timers.clearTimeout(handle);
  }, [busy, timers]);
  const holding = busy && !stuck;

  // The back key sends Escape to the window. While the action runs the press is used up and the dialog stays; once the watchdog
  // has fired the press is not used up here and goes on down the back chain.
  useEscapeLayer(() => {
    if (stuck) return false;
    if (!busy) dismiss();
    return true;
  });

  const opener = useRef<Element | null>(null);
  const fallback = useContext(DialogFocusFallback);

  useEffect(() => {
    // The button that opened the dialog is still the focused element here, just before Cancel takes focus.
    if (opener.current === null) opener.current = document.activeElement;
    cancelRef.current?.focus();
    return () => {
      // Runs once the dialog is gone from the page. Focus the page moved elsewhere on purpose is left alone; focus that fell to
      // the body goes back to the opener, or to the fallback (the list's heading) when the opener no longer exists.
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      const back = opener.current;
      if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus();
      else fallback?.current?.focus();
    };
  }, [fallback]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (!holding) dismiss();
      return;
    }
    trapTab(event);
  }

  return (
    <div
      className="safe-pad sheet-backdrop fixed inset-0 z-50 flex items-end justify-center bg-ih-backdrop md:items-center"
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // Only a press that began on the backdrop counts: selecting text and letting go outside the box is not a tap outside.
        if (!pressedBackdrop.current) return;
        // A tap outside the box is a dismissal, like Escape; while the action runs it does nothing.
        if (event.target === event.currentTarget && !holding) dismiss();
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        className="flex max-h-[90dvh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-ih-modal border border-ih-border bg-ih-bg-card p-6 shadow-ih-popover"
      >
        <h2 id={titleId} className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">
          {title}
        </h2>
        <p id={descriptionId} className="text-base leading-relaxed text-ih-fg-2">
          {description}
        </p>
        {details}
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex flex-col gap-3">
          <Button ref={confirmRef} variant={destructive ? 'danger' : 'primary'} busy={busy} disabled={confirmDisabled} onClick={() => {
              if (destructive) haptic('warning');
              onConfirm();
            }}
          >
            {confirmLabel}
          </Button>
          {/* While the action runs both buttons stay focusable (busy, clicks
              dropped) instead of disabled: disabling the focused button drops
              focus to the body and strands the keyboard outside the trap. */}
          <Button ref={cancelRef} variant="secondary" busy={holding} onClick={onCancel}>
            {cancelLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Where focus goes when a dialog closes and the button that opened it no longer exists, such as the list's heading. */
export const DialogFocusFallback = createContext<RefObject<HTMLElement | null> | null>(null);

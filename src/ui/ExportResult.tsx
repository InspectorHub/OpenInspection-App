import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useEscapeLayer } from './escape-layer';
import { useFocusTrap } from './modal-trap';
import { Button } from './kit';

export interface ExportResultProps {
  title: string;
  /** The notices and sentences of the result, already composed. */
  children: ReactNode;
  onClose(): void;
}

/** What the person reads after an export: a single-button modal. Escape and Close both leave; focus starts on Close. */
export function ExportResult({ title, children, onClose }: ExportResultProps) {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const trapTab = useFocusTrap(dialogRef);
  const opener = useRef<Element | null>(null);
  const pressedBackdrop = useRef(false);

  useEscapeLayer(onClose);

  useEffect(() => {
    opener.current = document.activeElement;
    closeRef.current?.focus();
    return () => {
      const active = document.activeElement;
      if (active !== null && active !== document.body) return;
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus();
    };
  }, []);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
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
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="flex max-h-[90dvh] w-full max-w-md flex-col gap-4 overflow-y-auto rounded-ih-modal border border-ih-border bg-ih-bg-card p-6 shadow-ih-popover">
        <h2 id={titleId} className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">
          {title}
        </h2>
        <div className="flex flex-col gap-3">{children}</div>
        <Button ref={closeRef} onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

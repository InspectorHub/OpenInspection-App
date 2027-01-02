import { useCallback, type KeyboardEvent, type RefObject } from 'react';

/**
 * The one modal focus trap: Tab and Shift+Tab cycle over every focusable
 * descendant of the dialog (buttons, links, inputs, selects, textareas and
 * anything with a non-negative tabindex), so details content placed before
 * the action buttons stays keyboard-reachable and focus never escapes to
 * the page behind an `aria-modal` surface.
 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]';

/**
 * The descendants Tab actually reaches, in the browser's sequential focus
 * order: positive tabindex values first, ascending (document order breaking
 * ties), then the naturally tabbable and tabindex=0 elements in document
 * order. Programmatically-focusable-only elements (any negative tabindex)
 * and anything inside an aria-hidden subtree are not Tab stops, so the trap
 * must never wrap onto them.
 */
export function focusableDescendants(container: HTMLElement): HTMLElement[] {
  const candidates = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => {
    if (element.tabIndex < 0) return false;
    for (let node: HTMLElement | null = element; node !== null; node = node.parentElement) {
      if (node.getAttribute('aria-hidden') === 'true') return false;
      if (node === container) break;
    }
    return true;
  });
  const positive = candidates
    .map((element, index) => ({ element, index }))
    .filter(({ element }) => element.tabIndex > 0)
    .sort((a, b) => a.element.tabIndex - b.element.tabIndex || a.index - b.index)
    .map(({ element }) => element);
  return [...positive, ...candidates.filter((element) => element.tabIndex === 0)];
}

/** The slice of a keydown the trap reads; both React and native events carry it. */
export interface TabKeyEvent {
  key: string;
  shiftKey: boolean;
  preventDefault(): void;
}

/** Handles one Tab keydown inside `container`; true when the press was trapped. */
export function trapTabKey(container: HTMLElement | null, event: TabKeyEvent): boolean {
  if (event.key !== 'Tab' || container === null) return false;
  const focusable = focusableDescendants(container);
  if (focusable.length === 0) {
    event.preventDefault();
    return true;
  }
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const active = document.activeElement;
  const inside = active instanceof HTMLElement && container.contains(active);
  if (event.shiftKey && (!inside || active === first)) {
    event.preventDefault();
    last?.focus();
    return true;
  }
  if (!event.shiftKey && (!inside || active === last)) {
    event.preventDefault();
    first?.focus();
    return true;
  }
  return false;
}

/** The `onKeyDown` handler for a modal container element. */
export function useFocusTrap(container: RefObject<HTMLElement | null>): (event: KeyboardEvent) => void {
  return useCallback(
    (event: KeyboardEvent) => {
      trapTabKey(container.current, event);
    },
    [container],
  );
}

/** The slice of `MediaQueryList` the scheme follows. */
export interface SchemeQuery {
  matches: boolean;
  addEventListener(type: 'change', listener: (event: { matches: boolean }) => void): void;
  removeEventListener(type: 'change', listener: (event: { matches: boolean }) => void): void;
}

/** What the person chose in Settings: follow the device, or pin one scheme. */
export type ThemePreference = 'system' | 'light' | 'dark';

interface SchemeContext {
  root: HTMLElement;
  systemDark: boolean;
  onChange?: ((dark: boolean) => void) | undefined;
}

let preference: ThemePreference = 'system';
let context: SchemeContext | null = null;

function apply(): void {
  if (context === null) return;
  const dark = preference === 'dark' || (preference === 'system' && context.systemDark);
  context.root.dataset.colorScheme = dark ? 'dark' : 'light';
  context.onChange?.(dark);
}

/**
 * Pins or unpins the scheme. The choice is remembered here so a device change
 * that arrives while Light or Dark is pinned does not override the person,
 * and returning to System re-reads the device's current setting.
 */
export function setColorSchemePreference(next: ThemePreference): void {
  preference = next;
  apply();
}

/**
 * The field-ui theme swaps its tokens on `html[data-color-scheme]`, not on the media query, so
 * the device's light/dark setting is copied onto that attribute and kept in step. `onChange` hears the scheme
 * at start and on every change, which is how the native system bars are kept in step too. A pinned
 * Settings choice (see `setColorSchemePreference`) wins over the device. Returns a stop function.
 */
export function followSystemColorScheme(root: HTMLElement, query: SchemeQuery, onChange?: (dark: boolean) => void): () => void {
  context = { root, systemDark: query.matches, onChange };
  const listener = (event: { matches: boolean }): void => {
    if (context !== null && context.root === root) {
      context.systemDark = event.matches;
      apply();
    }
  };
  apply();
  query.addEventListener('change', listener);
  return () => {
    query.removeEventListener('change', listener);
    if (context !== null && context.root === root) context = null;
  };
}

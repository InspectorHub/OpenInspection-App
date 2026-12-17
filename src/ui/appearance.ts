import type { KeyValue } from '../platform/kv';
import { setColorSchemePreference, type ThemePreference } from './color-scheme';

export type { ThemePreference };

/** The interface languages the shell and the shared editor speak. */
export type AppLanguage = 'en' | 'es';

export interface Appearance {
  theme: ThemePreference;
  language: AppLanguage;
}

export const THEME_KV_KEY = 'appearance.theme';
export const LANGUAGE_KV_KEY = 'appearance.language';

const DEFAULTS: Appearance = { theme: 'system', language: 'en' };

let current: Appearance = DEFAULTS;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function getAppearance(): Appearance {
  return current;
}

export function subscribeAppearance(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function isTheme(value: string | null): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

function isLanguage(value: string | null): value is AppLanguage {
  return value === 'en' || value === 'es';
}

/**
 * Reads the saved theme and language and applies them. Called once the app's
 * services are open (the key-value store is part of them); until then the
 * device scheme and English stand, so a slow store never blocks first paint.
 * A store that cannot be read leaves the defaults — appearance must never
 * keep a person out of their work.
 */
export async function loadAppearance(kv: KeyValue): Promise<Appearance> {
  let theme: string | null = null;
  let language: string | null = null;
  try {
    [theme, language] = await Promise.all([kv.get(THEME_KV_KEY), kv.get(LANGUAGE_KV_KEY)]);
  } catch {
    return current;
  }
  current = {
    theme: isTheme(theme) ? theme : DEFAULTS.theme,
    language: isLanguage(language) ? language : DEFAULTS.language,
  };
  setColorSchemePreference(current.theme);
  notify();
  return current;
}

/** Applies a theme choice now and saves it on the device. Saving is best-effort: the choice still holds for this launch. */
export function chooseTheme(kv: KeyValue, theme: ThemePreference): void {
  current = { ...current, theme };
  setColorSchemePreference(theme);
  notify();
  void kv.set(THEME_KV_KEY, theme).catch(() => undefined);
}

/** Applies a language choice now and saves it on the device. The editor reads the same saved value when it opens. */
export function chooseLanguage(kv: KeyValue, language: AppLanguage): void {
  current = { ...current, language };
  notify();
  void kv.set(LANGUAGE_KV_KEY, language).catch(() => undefined);
}

/** The locale tag the shared editor's catalogue uses for an app language. */
export function fieldLocaleFor(language: AppLanguage): string {
  return language === 'es' ? 'es-419' : 'en';
}

/** Test seam: back to the defaults, so one test's choice cannot colour the next. */
export function resetAppearanceForTests(): void {
  current = DEFAULTS;
  setColorSchemePreference(DEFAULTS.theme);
  notify();
}

// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryKeyValue } from '../platform/kv';
import {
  LANGUAGE_KV_KEY,
  THEME_KV_KEY,
  chooseLanguage,
  chooseTheme,
  fieldLocaleFor,
  getAppearance,
  loadAppearance,
  resetAppearanceForTests,
} from './appearance';
import { followSystemColorScheme, setColorSchemePreference, type SchemeQuery } from './color-scheme';
import { SHELL_STRINGS, fill } from './shell-strings';

afterEach(() => {
  resetAppearanceForTests();
});

function fakeQuery(matches: boolean): SchemeQuery & { flip(next: boolean): void } {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const query = {
    matches,
    addEventListener: (_type: 'change', listener: (event: { matches: boolean }) => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: 'change', listener: (event: { matches: boolean }) => void) => {
      listeners.delete(listener);
    },
    flip: (next: boolean) => {
      query.matches = next;
      for (const listener of listeners) listener({ matches: next });
    },
  };
  return query;
}

describe('appearance choices', () => {
  it('loads the saved theme and language, and applies the theme', async () => {
    const root = document.createElement('html');
    const stop = followSystemColorScheme(root, fakeQuery(false));
    const kv = createMemoryKeyValue({ [THEME_KV_KEY]: 'dark', [LANGUAGE_KV_KEY]: 'es' });
    await loadAppearance(kv);
    expect(getAppearance()).toEqual({ theme: 'dark', language: 'es' });
    expect(root.dataset.colorScheme).toBe('dark');
    stop();
  });

  it('falls back to system and English for missing or unknown saved values', async () => {
    const kv = createMemoryKeyValue({ [THEME_KV_KEY]: 'sepia', [LANGUAGE_KV_KEY]: 'fr' });
    await loadAppearance(kv);
    expect(getAppearance()).toEqual({ theme: 'system', language: 'en' });
  });

  it('persists a choice when it is made', async () => {
    const kv = createMemoryKeyValue();
    chooseTheme(kv, 'light');
    chooseLanguage(kv, 'es');
    expect(kv.entries()).toEqual({ [THEME_KV_KEY]: 'light', [LANGUAGE_KV_KEY]: 'es' });
    expect(getAppearance()).toEqual({ theme: 'light', language: 'es' });
  });

  it('maps the app language to the editor catalogue locale', () => {
    expect(fieldLocaleFor('en')).toBe('en');
    expect(fieldLocaleFor('es')).toBe('es-419');
  });
});

describe('pinned colour scheme', () => {
  it('a pinned scheme wins over the device, and System re-reads the device', () => {
    const root = document.createElement('html');
    const query = fakeQuery(true);
    const stop = followSystemColorScheme(root, query);
    expect(root.dataset.colorScheme).toBe('dark');
    setColorSchemePreference('light');
    expect(root.dataset.colorScheme).toBe('light');
    query.flip(false);
    query.flip(true);
    expect(root.dataset.colorScheme).toBe('light');
    setColorSchemePreference('system');
    expect(root.dataset.colorScheme).toBe('dark');
    stop();
  });
});

describe('shell strings', () => {
  it('both languages carry every key, with no empty copy', () => {
    const enKeys = Object.keys(SHELL_STRINGS.en).sort();
    expect(Object.keys(SHELL_STRINGS.es).sort()).toEqual(enKeys);
    for (const language of ['en', 'es'] as const) {
      for (const [key, value] of Object.entries(SHELL_STRINGS[language])) {
        expect(value.trim(), `${language}.${key}`).not.toBe('');
      }
    }
  });

  it('fill replaces known placeholders and leaves unknown ones written', () => {
    expect(fill('Saved {when} {missing}', { when: 'today' })).toBe('Saved today {missing}');
  });
});

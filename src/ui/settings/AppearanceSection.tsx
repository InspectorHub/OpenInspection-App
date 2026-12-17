import { useId } from 'react';
import type { AppServices } from '../../app/compose';
import { chooseLanguage, chooseTheme, type AppLanguage, type ThemePreference } from '../appearance';
import { useAppearance, useShellStrings } from '../shell-strings';

const THEMES: ThemePreference[] = ['system', 'light', 'dark'];
const LANGUAGES: AppLanguage[] = ['en', 'es'];

/**
 * Theme and language, persisted on the device. The theme pins the field-ui
 * colour scheme (System follows the device); the language drives the shell
 * copy and, when the editor opens, the shared editor's own catalogue.
 */
export function AppearanceSection({ services }: { services: Pick<AppServices, 'kv'> }) {
  const strings = useShellStrings();
  const appearance = useAppearance();
  const themeId = useId();
  const languageId = useId();
  const themeLabels: Record<ThemePreference, string> = {
    system: strings.themeSystem,
    light: strings.themeLight,
    dark: strings.themeDark,
  };
  const languageLabels: Record<AppLanguage, string> = {
    en: strings.languageEnglish,
    es: strings.languageSpanish,
  };
  return (
    <section aria-labelledby={themeId} className="flex flex-col gap-3">
      <h2 id={themeId} className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">
        {strings.appearanceTitle}
      </h2>
      <fieldset className="flex flex-col gap-2">
        <legend className="text-base font-semibold text-ih-fg-1">{strings.theme}</legend>
        <div className="flex flex-wrap gap-2">
          {THEMES.map((theme) => (
            <label
              key={theme}
              className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-ih-button border px-3 text-base font-semibold focus-within:shadow-ih-focus ${
                appearance.theme === theme ? 'border-ih-primary bg-ih-primary-tint text-ih-primary-text' : 'border-ih-border-strong bg-ih-bg-card text-ih-fg-1'
              }`}
            >
              <input
                type="radio"
                name="appearance-theme"
                value={theme}
                checked={appearance.theme === theme}
                onChange={() => chooseTheme(services.kv, theme)}
                className="h-4 w-4 accent-current"
              />
              {themeLabels[theme]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2" aria-describedby={languageId}>
        <legend className="text-base font-semibold text-ih-fg-1">{strings.language}</legend>
        <div className="flex flex-wrap gap-2">
          {LANGUAGES.map((language) => (
            <label
              key={language}
              className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-ih-button border px-3 text-base font-semibold focus-within:shadow-ih-focus ${
                appearance.language === language ? 'border-ih-primary bg-ih-primary-tint text-ih-primary-text' : 'border-ih-border-strong bg-ih-bg-card text-ih-fg-1'
              }`}
            >
              <input
                type="radio"
                name="appearance-language"
                value={language}
                checked={appearance.language === language}
                onChange={() => chooseLanguage(services.kv, language)}
                className="h-4 w-4 accent-current"
              />
              {languageLabels[language]}
            </label>
          ))}
        </div>
        <p id={languageId} className="text-sm leading-relaxed text-ih-fg-2">
          {strings.languagePartialNote}
        </p>
      </fieldset>
    </section>
  );
}

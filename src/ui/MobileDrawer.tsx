import { useEffect, useId, useRef } from 'react';
import type { KeyValue } from '../platform/kv';
import { chooseLanguage, chooseTheme, type AppLanguage, type ThemePreference } from './appearance';
import { useAppearance, useShellStrings } from './shell-strings';
import { trapTabKey } from './modal-trap';
import type { WorkbenchTab } from './TabBar';

export interface MobileDrawerProps {
  open: boolean;
  onClose(): void;
  /** Signed-in user's email, when the profile is loaded. */
  email?: string | null;
  roleLabel: string;
  tenantName?: string | null;
  unreadNotifications?: number;
  kv: KeyValue;
  /** Internal tab/surface navigation. */
  onNavigate(tab: WorkbenchTab): void;
  onSurface(surface: 'contacts' | 'notifications' | 'invoices' | 'account'): void;
  onSettings(): void;
  /** Opens the web app's page in a browser; gets a path like '/metrics'. */
  onWeb(path: string): void;
  signOut: React.ReactNode;
}

const WEB_LINKS: { path: string; labelKey: 'drawerDispatch' | 'drawerMetrics' | 'drawerTeam' }[] = [
  { path: '/dispatch', labelKey: 'drawerDispatch' },
  { path: '/metrics', labelKey: 'drawerMetrics' },
  { path: '/team', labelKey: 'drawerTeam' },
];

/**
 * The workbench drawer: the web app's workspace links, theme/language and the
 * account block, reachable from the mobile header's hamburger. It is a plain
 * overlay with an Escape-to-close and a focus return, so it works the same on
 * every platform and does not depend on the native tab bar.
 */
export function MobileDrawer({
  open,
  onClose,
  email,
  roleLabel,
  tenantName,
  unreadNotifications = 0,
  kv,
  onNavigate,
  onSurface,
  onSettings,
  onWeb,
  signOut,
}: MobileDrawerProps) {
  const strings = useShellStrings();
  const { theme, language } = useAppearance();
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnRef = useRef<Element | null>(null);
  const drawerRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    returnRef.current = document.activeElement;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      // Another modal stacked over the drawer (the notification prompt, a
      // confirm) owns the keyboard while it is up: trapping Tab here would
      // pull focus behind it, and Escape is that layer's to answer.
      const stacked = [...document.querySelectorAll('[aria-modal="true"]')].some((element) => element !== drawerRef.current);
      if (stacked) return;
      if (event.key === 'Escape') onClose();
      else trapTabKey(drawerRef.current, event);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      const active = document.activeElement;
      if ((active === null || active === document.body || drawerRef.current?.contains(active)) && returnRef.current instanceof HTMLElement && returnRef.current.isConnected) returnRef.current.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  const nav = (action: () => void) => () => {
    onClose();
    action();
  };
  const link = 'flex min-h-11 w-full items-center justify-between rounded-ih-button px-3 text-left text-base font-semibold text-ih-fg-1 hover:bg-ih-bg-muted focus-visible:outline-none focus-visible:shadow-ih-focus';

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="presentation">
      <div className="absolute inset-0 bg-ih-backdrop" onClick={onClose} aria-hidden="true" />
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex h-full w-[86%] max-w-xs flex-col gap-4 overflow-y-auto border-l border-ih-border bg-ih-bg-card p-4 shadow-ih-popover"
        style={{
          paddingTop: 'max(1rem, var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))',
          // The native tab bar is drawn above the WebView and cannot be hidden
          // from the DOM; keep the drawer's last actions (Account / Sign out)
          // clear of it by reserving its height at the bottom of the scroll.
          paddingBottom: 'max(5.5rem, calc(var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) + 4.5rem))',
        }}
      >
        <div className="flex items-center justify-between">
          <h2 id={titleId} className="font-ih-display text-lg font-bold text-ih-fg-1">
            {strings.menuTitle}
          </h2>
          <button
            ref={closeRef}
            type="button"
            aria-label={strings.close}
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-ih-button text-ih-fg-3 hover:bg-ih-bg-muted focus-visible:outline-none focus-visible:shadow-ih-focus"
          >
            &#x2715;
          </button>
        </div>

        <nav aria-label={strings.drawerWorkspace} className="flex flex-col gap-1">
          <p className="px-3 pb-1 text-xs font-bold uppercase tracking-widest text-ih-fg-3">{strings.drawerWorkspace}</p>
          <button className={link} onClick={nav(() => onNavigate('work'))}>{strings.tabWork}</button>
          <button className={link} onClick={nav(() => onNavigate('calendar'))}>{strings.tabCalendar}</button>
          <button className={link} onClick={nav(() => onNavigate('messages'))}>{strings.tabMessages}</button>
          <button className={link} onClick={nav(() => onSurface('contacts'))}>{strings.contactsTitle}</button>
          <button className={link} onClick={nav(() => onSurface('invoices'))}>{strings.invoicesTitle}</button>
          <button className={link} onClick={nav(() => onSurface('notifications'))}>
            {strings.notificationsTitle}
            {unreadNotifications > 0 && <span className="rounded-ih-button bg-ih-primary px-1.5 text-sm text-ih-primary-fg">{unreadNotifications}</span>}
          </button>
        </nav>

        <nav aria-label={strings.drawerWeb} className="flex flex-col gap-1">
          <p className="px-3 pb-1 text-xs font-bold uppercase tracking-widest text-ih-fg-3">{strings.drawerWeb}</p>
          {WEB_LINKS.map(({ path, labelKey }) => (
            <button key={path} className={link} onClick={nav(() => onWeb(path))}>
              <span>{strings[labelKey]}</span>
              <span className="text-xs text-ih-fg-3">{strings.drawerWebHint}</span>
            </button>
          ))}
        </nav>

        <div className="flex flex-col gap-2">
          <p className="px-3 pb-1 text-xs font-bold uppercase tracking-widest text-ih-fg-3">{strings.theme}</p>
          <div className="flex gap-1 px-1">
            {(['system', 'light', 'dark'] as ThemePreference[]).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={theme === option}
                onClick={() => chooseTheme(kv, option)}
                className={`min-h-11 flex-1 rounded-ih-button text-sm font-semibold focus-visible:outline-none focus-visible:shadow-ih-focus ${theme === option ? 'bg-ih-primary text-ih-primary-fg' : 'border border-ih-border-strong text-ih-fg-2'}`}
              >
                {option === 'system' ? strings.themeSystem : option === 'light' ? strings.themeLight : strings.themeDark}
              </button>
            ))}
          </div>
          <p className="px-3 pt-1 pb-1 text-xs font-bold uppercase tracking-widest text-ih-fg-3">{strings.language}</p>
          <div className="flex gap-1 px-1">
            {(['en', 'es'] as AppLanguage[]).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={language === option}
                onClick={() => chooseLanguage(kv, option)}
                className={`min-h-11 flex-1 rounded-ih-button text-sm font-semibold focus-visible:outline-none focus-visible:shadow-ih-focus ${language === option ? 'bg-ih-primary text-ih-primary-fg' : 'border border-ih-border-strong text-ih-fg-2'}`}
              >
                {option === 'en' ? strings.languageEnglish : strings.languageSpanish}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-auto flex flex-col gap-2 border-t border-ih-border pt-4">
          <button className={link} onClick={nav(() => onSurface('account'))}>{strings.drawerAccount}</button>
          <button className={link} onClick={nav(onSettings)}>{strings.moreSettings}</button>
          <div className="flex flex-col gap-0.5 px-3 text-sm">
            {email && <span className="truncate text-ih-fg-2">{email}</span>}
            <span className="text-ih-fg-3">{roleLabel}</span>
            {tenantName && <span className="truncate text-ih-fg-3">{tenantName}</span>}
          </div>
          {signOut}
        </div>
      </aside>
    </div>
  );
}

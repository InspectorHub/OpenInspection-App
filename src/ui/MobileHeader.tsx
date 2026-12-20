import markUrl from '../../branding/inspectorhub-mark.svg?url';
import { useShellStrings } from './shell-strings';

export interface MobileHeaderProps {
  /** Tenant/company name from the work-list snapshot; falls back to the product name. */
  tenantName?: string | null;
  /** Unread notifications count for the bell badge. */
  unreadNotifications?: number;
  /** Opens the notifications surface. */
  onNotifications(): void;
  /** Opens the workbench drawer. */
  onMenu(): void;
}

/**
 * The sticky brand bar shared by the mobile workbench tabs: mark + tenant name
 * on the left, notifications and the menu on the right. It mirrors the web
 * mobile header without importing the web app's router/i18n-coupled code.
 */
export function MobileHeader({ tenantName, unreadNotifications = 0, onNotifications, onMenu }: MobileHeaderProps) {
  const strings = useShellStrings();
  return (
    <header
      className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-ih-border bg-ih-bg-card px-3 py-2"
      style={{ paddingTop: 'max(0px, var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))' }}
    >
      <div className="flex min-w-0 items-center gap-2">
        <img src={markUrl} alt="" aria-hidden="true" className="h-8 w-8 shrink-0 rounded-ih-card" />
        <span className="truncate font-ih-display text-lg font-bold tracking-tight text-ih-primary-text">
          {tenantName && tenantName.trim() ? tenantName : 'InspectorHub'}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          aria-label={strings.openNotifications}
          onClick={onNotifications}
          className="relative flex h-11 w-11 items-center justify-center rounded-ih-button text-ih-fg-2 hover:bg-ih-bg-muted focus-visible:outline-none focus-visible:shadow-ih-focus"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M10 21h4" strokeLinecap="round" />
          </svg>
          {unreadNotifications > 0 && (
            <span className="absolute right-0.5 top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-ih-primary px-1 text-xs font-bold text-ih-primary-fg">
              {unreadNotifications > 99 ? '99+' : unreadNotifications}
            </span>
          )}
        </button>
        <button
          type="button"
          aria-label={strings.openMenu}
          onClick={onMenu}
          className="flex h-11 w-11 items-center justify-center rounded-ih-button text-ih-fg-2 hover:bg-ih-bg-muted focus-visible:outline-none focus-visible:shadow-ih-focus"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M4 7h16M4 12h16M4 17h16" strokeLinecap="round" />
          </svg>
        </button>
      </div>
    </header>
  );
}

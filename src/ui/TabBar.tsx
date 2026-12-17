import { useShellStrings } from './shell-strings';

export type WorkbenchTab = 'work' | 'calendar' | 'messages' | 'more';

const TABS: { tab: WorkbenchTab; labelKey: 'tabWork' | 'tabCalendar' | 'tabMessages' | 'tabMore' }[] = [
  { tab: 'work', labelKey: 'tabWork' },
  { tab: 'calendar', labelKey: 'tabCalendar' },
  { tab: 'messages', labelKey: 'tabMessages' },
  { tab: 'more', labelKey: 'tabMore' },
];

/**
 * The workbench's bottom navigation: worded tabs, never icon-only, clear of
 * the safe-area inset. It hides while a pushed surface (editor, booking,
 * detail) is open — the caller simply does not render it then.
 */
export function TabBar({ current, onSelect }: { current: WorkbenchTab; onSelect(tab: WorkbenchTab): void }) {
  const strings = useShellStrings();
  return (
    <nav
      aria-label={strings.navLabel}
      className="fixed inset-x-0 bottom-0 z-20 border-t border-ih-border bg-ih-bg-card pb-[max(0px,var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))]"
    >
      <div className="mx-auto flex w-full max-w-2xl">
        {TABS.map(({ tab, labelKey }) => {
          const active = tab === current;
          return (
            <button
              key={tab}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onSelect(tab)}
              className={`min-h-14 flex-1 px-2 text-base focus-visible:outline-none focus-visible:shadow-ih-focus ${
                active ? 'font-bold text-ih-primary-text' : 'font-semibold text-ih-fg-2'
              }`}
            >
              {strings[labelKey]}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

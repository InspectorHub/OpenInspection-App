import type { ReactNode } from 'react';
import { useShellStrings } from './shell-strings';
import type { WorkListSnapshot } from './worklist/model';

export interface HomeOverviewProps {
  snapshot: WorkListSnapshot;
  /** Email of the signed-in person, when the profile is already loaded. Kept out of the count cards. */
  email?: string | null;
}

/**
 * A small, task-shaped overview above the work list. It is deliberately not a
 * dashboard: four counts with a quiet tone bar, each derived from the same
 * snapshot the list below reads, so nothing is fetched twice. All counts are
 * explicitly "on this device" — the server is not queried here.
 */
function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className={`flex flex-col gap-1 rounded-ih-card border border-ih-border bg-ih-bg-card p-3 pl-4 ${tone}`}>
      <span className="text-xs font-bold uppercase tracking-widest text-ih-fg-3">{label}</span>
      <span className="font-ih-display text-2xl font-bold tabular-nums text-ih-fg-1">{value}</span>
    </div>
  );
}

/** The greeting is taken from the device clock; the words themselves come from the shell catalogue. */
export function greetingFor(hour: number, strings: ReturnType<typeof useShellStrings>): string {
  if (hour < 12) return strings.overviewGreetingMorning;
  if (hour < 18) return strings.overviewGreetingAfternoon;
  return strings.overviewGreetingEvening;
}

export function HomeOverview({ snapshot }: HomeOverviewProps): ReactNode {
  const strings = useShellStrings();
  const rows = snapshot.rows;
  const upcoming = rows.filter((r) => r.group === 'today' || r.group === 'tomorrow' || r.group === 'later').length;
  const inProgress = rows.filter((r) => r.downloaded && r.publishedVersion === null).length;
  const attention = rows.filter((r) => r.needAttention > 0).length;
  const recent = rows.filter((r) => r.publishedVersion !== null).length;
  const greeting = greetingFor(new Date().getHours(), strings);

  return (
    <section aria-label={strings.overviewOnDevice} className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">
          {snapshot.company ? `${greeting}, ${snapshot.company}` : greeting}
        </h2>
        <p className="text-xs text-ih-fg-3">{strings.overviewOnDevice}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Stat label={strings.statUpcoming} value={upcoming} tone="border-l-4 border-l-ih-primary" />
        <Stat label={strings.statInProgress} value={inProgress} tone="border-l-4 border-l-ih-watch" />
        <Stat label={strings.statNeedsAttention} value={attention} tone="border-l-4 border-l-ih-bad" />
        <Stat label={strings.statRecentReports} value={recent} tone="border-l-4 border-l-ih-fg-4" />
      </div>
    </section>
  );
}

import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { HubError, type HubApi, type InspectorOption, type ScheduleEntry } from '../hub/api';
import { isScheduleEntries, readCache, scheduleCacheKey, writeCache, type HubReadCache } from '../hub/cache';
import { Body, Button, Heading, INPUT_CLASSES, Notice, Screen } from './kit';
import type { Network } from '../platform/network';
import { useOnline } from './worklist/useOnline';
import { fill, localizedStatusLabel, useAppearance, useShellStrings, type ShellStrings } from './shell-strings';
import { useStaleGuard } from './use-stale-guard';

/** A civil day as YYYY-MM-DD in the device's own zone — the day where the person is standing. */
export function civilDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${String(date.getFullYear())}-${month}-${day}`;
}

export function addDays(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const next = new Date(year ?? 1970, (month ?? 1) - 1, (date ?? 1) + count);
  return civilDay(next);
}

/** The Monday of the week a civil day sits in. */
export function weekStart(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  const anchor = new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1);
  const sinceMonday = (anchor.getDay() + 6) % 7;
  return addDays(day, -sinceMonday);
}

export function dayLabel(day: string, locale: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' }).format(
    new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1),
  );
}

/** The localized label for a status word; an unknown status gets the fixed unknown label, never the raw enum. */
export function statusLabel(status: string, strings: ShellStrings): string {
  return localizedStatusLabel(status, strings);
}

/** The booked time of an entry, when it carries one: the epoch start, else the date's time suffix. */
function entryTime(entry: ScheduleEntry, locale: string): string | null {
  if (entry.startMs !== null) {
    return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(entry.startMs);
  }
  const suffix = /T(\d{2}:\d{2})/.exec(entry.rawDate)?.[1];
  if (suffix === undefined) return null;
  const [hour, minute] = suffix.split(':').map(Number);
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(
    new Date(2000, 0, 1, hour ?? 0, minute ?? 0),
  );
}

/** The HH:MM a reschedule form starts from: the booked time, else 09:00. */
function entryTimeValue(entry: ScheduleEntry): string {
  if (entry.startMs !== null) {
    const at = new Date(entry.startMs);
    return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  }
  return /T(\d{2}:\d{2})/.exec(entry.rawDate)?.[1] ?? '09:00';
}

export function ScheduleEntries({
  entries,
  locale,
  onOpenDetail,
  emptyText,
  onReschedule,
}: {
  entries: ScheduleEntry[];
  locale: string;
  onOpenDetail(id: string): void;
  emptyText: string;
  /** When given, each entry offers rescheduling. The staff order list leaves it out. */
  onReschedule?(entry: ScheduleEntry): void;
}) {
  const strings = useShellStrings();
  const groups = useMemo(() => {
    const byDay = new Map<string, ScheduleEntry[]>();
    for (const entry of [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.address.localeCompare(b.address))) {
      const list = byDay.get(entry.date) ?? [];
      list.push(entry);
      byDay.set(entry.date, list);
    }
    return [...byDay.entries()];
  }, [entries]);
  if (entries.length === 0) return <Body>{emptyText}</Body>;
  return (
    <div className="flex flex-col gap-4">
      {groups.map(([day, rows]) => (
        <section key={day} aria-label={dayLabel(day, locale)} className="flex flex-col gap-2">
          <h2 className="font-ih-display text-base font-bold text-ih-fg-2">{dayLabel(day, locale)}</h2>
          <ul className="flex flex-col gap-3">
            {rows.map((entry) => (
              <li key={entry.id} className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3 shadow-ih-card">
                <button
                  type="button"
                  aria-label={`${strings.details}: ${entry.address}`}
                  onClick={() => onOpenDetail(entry.id)}
                  className="min-h-11 w-full rounded-ih-button text-left focus-visible:outline-none focus-visible:shadow-ih-focus"
                >
                  <span className="block font-ih-display text-base font-semibold leading-snug text-ih-fg-1">{entry.address}</span>
                  <span className="mt-1 block text-sm text-ih-fg-3">
                    {[entryTime(entry, locale), entry.clientName, entry.inspectorName, statusLabel(entry.status, strings), entry.publishedVersionNumber === null ? null : `${strings.reportPublished} v${String(entry.publishedVersionNumber)}`]
                      .filter((part): part is string => part !== null && part.length > 0)
                      .join(' · ')}
                  </span>
                </button>
                {onReschedule !== undefined && (
                  <button
                    type="button"
                    aria-label={`${strings.reschedule}: ${entry.address}`}
                    onClick={() => onReschedule(entry)}
                    className="mt-1 min-h-11 rounded-ih-button px-2 text-base font-semibold text-ih-primary-text hover:bg-ih-bg-muted focus-visible:outline-none focus-visible:shadow-ih-focus"
                  >
                    {strings.reschedule}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export type CalendarApi = Pick<HubApi, 'listSchedule' | 'listInspectors' | 'reschedule' | 'reassign'>;

export interface CalendarScreenProps {
  api: CalendarApi;
  cache: HubReadCache;
  origin: string;
  onOpenDetail(id: string): void;
  network: Pick<Network, 'online' | 'onChange'>;
  now?: () => number;
}

/**
 * The schedule: a day or a week of scheduled inspections, read online and
 * cached, so the last good answer shows — labelled as saved — when the
 * server cannot be reached. An entry can be rescheduled to a new date and
 * time through the same route the web calendar's move uses; the write
 * refuses clearly offline and a blocked overlap says so.
 */
export function CalendarScreen({ api, cache, origin, onOpenDetail, network, now = Date.now }: CalendarScreenProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const locale = language === 'es' ? 'es-419' : FORMAT_LOCALE;
  const [mode, setMode] = useState<'day' | 'week'>('week');
  const [anchor, setAnchor] = useState(() => civilDay(new Date(now())));
  const [entries, setEntries] = useState<ScheduleEntry[] | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloads, setReloads] = useState(0);
  const online = useOnline(network);
  const dateFieldId = useId();
  const timeFieldId = useId();
  const [moving, setMoving] = useState<ScheduleEntry | null>(null);
  const [moveDate, setMoveDate] = useState('');
  const [moveTime, setMoveTime] = useState('09:00');
  const [moveBusy, setMoveBusy] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [moveNotice, setMoveNotice] = useState<string | null>(null);
  const inspectorFieldId = useId();
  // The assignee picker, loaded when a move opens. Null means the server
  // refused the list (no schedule-others capability): the move stays a
  // reschedule of one's own job, with no picker offered.
  const [inspectors, setInspectors] = useState<InspectorOption[] | null>(null);
  const [moveInspectorId, setMoveInspectorId] = useState<string>('');
  const [moveInspectorTouched, setMoveInspectorTouched] = useState(false);
  const { begin: beginLoad } = useStaleGuard();
  const { begin: beginInspectorsLoad, invalidate: invalidateInspectorsLoad } = useStaleGuard();

  function openMove(entry: ScheduleEntry): void {
    setMoving(entry);
    setMoveDate(entry.date);
    setMoveTime(entryTimeValue(entry));
    setMoveError(null);
    setMoveNotice(null);
    setInspectors(null);
    setMoveInspectorId(entry.inspectorId ?? '');
    setMoveInspectorTouched(false);
    const current = beginInspectorsLoad();
    void api
      .listInspectors()
      .then((fresh) => {
        if (current()) setInspectors(fresh);
      })
      .catch(() => {
        if (current()) setInspectors(null);
      });
  }

  async function saveMove(): Promise<void> {
    const entry = moving;
    if (entry === null) return;
    if (online === false) {
      setMoveError(strings.actionOffline);
      return;
    }
    const [year, month, day] = moveDate.split('-').map(Number);
    const [hour, minute] = moveTime.split(':').map(Number);
    const start = new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1, hour ?? 0, minute ?? 0);
    if (!Number.isFinite(start.getTime()) || moveDate.length !== 10 || moveTime.length !== 5) {
      setMoveError(strings.rescheduleFailed);
      return;
    }
    setMoveBusy(true);
    setMoveError(null);
    try {
      const leadInspectorId = moveInspectorId === '' ? null : moveInspectorId;
      if (inspectors !== null && moveInspectorTouched && leadInspectorId !== entry.inspectorId) {
        await api.reassign(entry.id, start.getTime(), leadInspectorId);
      } else {
        await api.reschedule(entry.id, start.getTime());
      }
      setMoving(null);
      setMoveNotice(strings.rescheduleDone);
      setAnchor(civilDay(start));
      setReloads((count) => count + 1);
    } catch (saveError) {
      setMoveError(saveError instanceof HubError && saveError.status === 409 ? strings.rescheduleConflict : strings.rescheduleFailed);
    } finally {
      setMoveBusy(false);
    }
  }

  const from = mode === 'day' ? anchor : weekStart(anchor);
  const to = mode === 'day' ? anchor : addDays(from, 6);

  const load = useCallback(async () => {
    const current = beginLoad();
    setFailed(false);
    // Capture the account scope before the request (see OrdersScreen): the
    // finishing write files under this account even if it switches
    // mid-load, and is dropped if a newer load superseded this one.
    const scope = await cache.scope(origin);
    if (!current()) return;
    try {
      const fresh = await api.listSchedule(from, to);
      if (!current()) return;
      setEntries(fresh);
      setSavedAt(null);
      await writeCache(cache, scheduleCacheKey(origin, from, to), fresh, now(), scope, current);
    } catch {
      const cached = await readCache(cache, scheduleCacheKey(origin, from, to), isScheduleEntries, scope);
      if (!current()) return;
      if (cached !== null) {
        setEntries(cached.value);
        setSavedAt(cached.savedAt);
      } else {
        setEntries(null);
        setFailed(true);
      }
    }
  }, [api, cache, origin, from, to, now, beginLoad]);

  useEffect(() => {
    void load();
  }, [load, reloads]);

  const step = mode === 'day' ? 1 : 7;
  return (
    <Screen wide brand={null}>
      <Heading>{strings.calendarTitle}</Heading>
      <div className="flex flex-wrap items-center gap-2">
        {(['day', 'week'] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={mode === option}
            onClick={() => setMode(option)}
            className={`min-h-11 rounded-ih-button border px-3 text-base font-semibold focus-visible:outline-none focus-visible:shadow-ih-focus ${
              mode === option ? 'border-ih-primary bg-ih-primary-tint text-ih-primary-text' : 'border-ih-border-strong bg-ih-bg-card text-ih-fg-1'
            }`}
          >
            {option === 'day' ? strings.calendarDay : strings.calendarWeek}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setAnchor(civilDay(new Date(now())))}
          className="min-h-11 rounded-ih-button border border-ih-border-strong bg-ih-bg-card px-3 text-base font-semibold text-ih-fg-1 focus-visible:outline-none focus-visible:shadow-ih-focus"
        >
          {strings.calendarToday}
        </button>
      </div>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setAnchor(addDays(anchor, -step))}
          className="min-h-11 shrink-0 rounded-ih-button px-2 text-base font-semibold text-ih-primary-text hover:bg-ih-bg-muted focus-visible:outline-none focus-visible:shadow-ih-focus"
        >
          {strings.calendarPrevious}
        </button>
        <p className="flex-1 text-center text-base font-semibold text-ih-fg-1">{mode === 'day' ? dayLabel(anchor, locale) : `${dayLabel(from, locale)} – ${dayLabel(to, locale)}`}</p>
        <button
          type="button"
          onClick={() => setAnchor(addDays(anchor, step))}
          className="min-h-11 shrink-0 rounded-ih-button px-2 text-base font-semibold text-ih-primary-text hover:bg-ih-bg-muted focus-visible:outline-none focus-visible:shadow-ih-focus"
        >
          {strings.calendarNext}
        </button>
      </div>
      {moveNotice !== null && <Notice tone="info">{moveNotice}</Notice>}
      {moving !== null && (
        <fieldset className="flex flex-col gap-3 rounded-ih-card border border-ih-border bg-ih-bg-card p-3">
          <legend className="px-1 text-base font-semibold text-ih-fg-1">
            {fill(strings.rescheduleTitle, { address: moving.address })}
          </legend>
          {moveError !== null && <Notice tone="bad">{moveError}</Notice>}
          <div className="flex flex-col gap-2">
            <label htmlFor={dateFieldId} className="text-base font-semibold text-ih-fg-1">
              {strings.newDate}
            </label>
            <input id={dateFieldId} type="date" className={INPUT_CLASSES} value={moveDate} onChange={(event) => setMoveDate(event.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor={timeFieldId} className="text-base font-semibold text-ih-fg-1">
              {strings.newTime}
            </label>
            <input id={timeFieldId} type="time" className={INPUT_CLASSES} value={moveTime} onChange={(event) => setMoveTime(event.target.value)} />
          </div>
          {inspectors !== null && (
            <div className="flex flex-col gap-2">
              <label htmlFor={inspectorFieldId} className="text-base font-semibold text-ih-fg-1">
                {strings.inspector}
              </label>
              <select
                id={inspectorFieldId}
                className={INPUT_CLASSES}
                value={moveInspectorId}
                onChange={(event) => { setMoveInspectorId(event.target.value); setMoveInspectorTouched(true); }}
              >
                <option value="">{strings.inspectorUnassigned}</option>
                {inspectors.map((inspector) => (
                  <option key={inspector.id} value={inspector.id}>
                    {inspector.email}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button variant="secondary" className="sm:flex-1" onClick={() => { invalidateInspectorsLoad(); setMoving(null); }}>
              {strings.cancel}
            </Button>
            <Button className="sm:flex-1" busy={moveBusy} onClick={() => void saveMove()}>
              {moveBusy ? strings.rescheduleSaving : strings.rescheduleSave}
            </Button>
          </div>
        </fieldset>
      )}
      {savedAt !== null && (
        <Notice tone="watch">
          {fill(strings.scheduleSavedCopy, { when: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(savedAt) })}
        </Notice>
      )}
      {failed ? (
        <>
          <Notice tone="bad">{strings.scheduleLoadFailed}</Notice>
          <Button variant="secondary" onClick={() => setReloads((count) => count + 1)}>
            {strings.retry}
          </Button>
        </>
      ) : entries === null ? (
        <div role="status" aria-busy="true">
          <Body>{strings.scheduleLoading}</Body>
        </div>
      ) : (
        <ScheduleEntries entries={entries} locale={locale} onOpenDetail={onOpenDetail} emptyText={strings.scheduleEmpty} onReschedule={openMove} />
      )}
    </Screen>
  );
}

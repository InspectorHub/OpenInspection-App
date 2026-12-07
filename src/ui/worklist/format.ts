import { FORMAT_LOCALE } from '../../platform/format-locale';
import { DATE_UNAVAILABLE } from './copy';

/** Which part of the work list an inspection sits under. */
export type GroupKey = 'today' | 'tomorrow' | 'later' | 'overdue' | 'unscheduled';

/** The order a person works through them: what is next first, what is overdue after, what has no date last. */
export const GROUP_ORDER: readonly GroupKey[] = ['today', 'tomorrow', 'later', 'overdue', 'unscheduled'];

export const GROUP_TITLES: Record<GroupKey, string> = {
  today: 'Today',
  tomorrow: 'Tomorrow',
  later: 'Later',
  overdue: 'Overdue',
  unscheduled: 'Not scheduled',
};

/** The number of the device's calendar day, so two times on the same day give the same number whatever the hour. */
function dayNumber(ms: number): number {
  const d = new Date(ms);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
}

/** True for a number a `Date` can hold (beyond +-8.64e15 ms it is an invalid date and every formatter throws). */
function validDate(ms: number): boolean {
  return Number.isFinite(ms) && !Number.isNaN(new Date(ms).getTime());
}

/** The group of a scheduled time, by the device's own calendar day. */
export function groupOf(scheduledAt: number | null, now: number): GroupKey {
  if (scheduledAt === null || !Number.isFinite(scheduledAt) || !validDate(scheduledAt) || !validDate(now)) return 'unscheduled';
  const diff = dayNumber(scheduledAt) - dayNumber(now);
  if (diff < 0) return 'overdue';
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  return 'later';
}

/** A formatter in `locale` and the device's own time zone. A locale the platform rejects falls back to the interface language. */
function formatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat(locale, options);
  } catch {
    return new Intl.DateTimeFormat(FORMAT_LOCALE, options);
  }
}

/** The time of day for today and tomorrow, the date and time for other days, null when there is no date. */
export function whenLabel(scheduledAt: number | null, group: GroupKey, locale: string = FORMAT_LOCALE): string | null {
  if (scheduledAt === null) return null;
  // A date that is stored but cannot be used (not a number, out of range) is said to be unavailable, never left to throw.
  if (group === 'unscheduled') return DATE_UNAVAILABLE;
  try {
    if (group === 'today' || group === 'tomorrow') return formatter(locale, { hour: 'numeric', minute: '2-digit' }).format(scheduledAt);
    return formatter(locale, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(scheduledAt);
  } catch {
    return DATE_UNAVAILABLE;
  }
}

/** A calendar date in the device's own time zone ("January 3, 2027"), or "Date unavailable" when the value cannot be shown. */
export function dateLabel(at: number, locale: string = FORMAT_LOCALE): string {
  if (!validDate(at)) return DATE_UNAVAILABLE;
  try {
    return formatter(locale, { year: 'numeric', month: 'long', day: 'numeric' }).format(at);
  } catch {
    return DATE_UNAVAILABLE;
  }
}

function relative(at: number, now: number, locale: string): string {
  let rtf: Intl.RelativeTimeFormat;
  try {
    rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  } catch {
    rtf = new Intl.RelativeTimeFormat(FORMAT_LOCALE, { numeric: 'auto' });
  }
  // A time in the future means the clock moved: read it as "now" rather than invent a countdown.
  const seconds = Math.max(0, Math.floor((now - at) / 1000));
  if (seconds < 60) return rtf.format(0, 'minute');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return rtf.format(-hours, 'hour');
  return rtf.format(-Math.floor(hours / 24), 'day');
}

/** "Updated 5 minutes ago", in the interface language (`FORMAT_LOCALE`) for the time part. Never a raw timestamp. */
export function updatedLabel(at: number | null, now: number, locale: string = FORMAT_LOCALE): string {
  if (at === null) return 'Not updated yet';
  try {
    return `Updated ${relative(at, now, locale)}`;
  } catch {
    return DATE_UNAVAILABLE;
  }
}

/** "Checked 2 minutes ago", or "Not checked yet". */
export function checkedLabel(at: number | null, now: number, locale: string = FORMAT_LOCALE): string {
  if (at === null) return 'Not checked yet';
  try {
    return `Checked ${relative(at, now, locale)}`;
  } catch {
    return DATE_UNAVAILABLE;
  }
}

/**
 * Direction-changing and invisible mark characters: they can reorder the text around them or make two different rows look the same.
 * U+202A-202E, U+2066-2069, U+200E, U+200F, U+061C (Arabic letter mark), U+200B (zero-width space), U+2060 (word joiner), U+FEFF.
 * U+200C and U+200D are NOT here: they are part of how Persian, Indic scripts and emoji sequences are written.
 */
const BIDI = /[\u202a-\u202e\u2066-\u2069\u200e\u200f\u061c\u200b\u2060\ufeff]/g;

/** Text from the server or from a cache, made safe to place next to our own words. */
export function stripBidi(text: string): string {
  return text.replace(BIDI, '');
}

/** The title shown for an inspection with no cached address: a short form of its id. */
export function shortTitle(row: { id: string; title: string | null }): string {
  return row.title ?? `Inspection ${row.id.slice(0, 8)}`;
}

/**
 * True when a row matches a search: the cached address, or the inspection id. There is no client
 * name in the cached rows, so there is nothing else to match on. An empty search matches everything.
 */
export function rowMatchesQuery(row: { id: string; title: string | null }, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === '') return true;
  return row.id.toLowerCase().includes(needle) || (row.title ?? '').toLowerCase().includes(needle);
}

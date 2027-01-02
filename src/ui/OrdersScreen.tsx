import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useState } from 'react';
import type { HubApi, ScheduleEntry } from '../hub/api';
import { isScheduleEntries, readCache, scheduleCacheKey, writeCache, type HubReadCache } from '../hub/cache';
import { addDays, civilDay, ScheduleEntries } from './CalendarScreen';
import { Body, Button, Heading, Notice, Screen } from './kit';
import { fill, useAppearance, useShellStrings } from './shell-strings';
import { useStaleGuard } from './use-stale-guard';

export type OrdersApi = Pick<HubApi, 'listSchedule'>;

export interface OrdersScreenProps {
  api: OrdersApi;
  cache: HubReadCache;
  origin: string;
  onOpenDetail(id: string): void;
  onCreate(): void;
  now?: () => number;
}

/**
 * The office-staff Work tab: the upcoming orders read online, with booking.
 * Staff run the booking and delivery side, so there are no download or
 * editor actions here — an order opens its detail page.
 */
export function OrdersScreen({ api, cache, origin, onOpenDetail, onCreate, now = Date.now }: OrdersScreenProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const locale = language === 'es' ? 'es-419' : FORMAT_LOCALE;
  const [entries, setEntries] = useState<ScheduleEntry[] | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [reloads, setReloads] = useState(0);
  const { begin: beginLoad } = useStaleGuard();

  const from = civilDay(new Date(now()));
  const to = addDays(from, 13);

  const load = useCallback(async () => {
    const current = beginLoad();
    setFailed(false);
    // The account this load belongs to, captured before the request: the
    // cache write at the end files under this scope even if the account
    // switches while the answer (or the write itself) is in flight, and
    // the write re-asks `current` when it runs, so a superseded load's
    // copy never lands over a newer one.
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

  return (
    <Screen wide>
      <Heading>{strings.ordersTitle}</Heading>
      <Button onClick={onCreate}>{strings.newInspection}</Button>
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
        <ScheduleEntries entries={entries} locale={locale} onOpenDetail={onOpenDetail} emptyText={strings.ordersEmpty} />
      )}
    </Screen>
  );
}

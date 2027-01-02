import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useState } from 'react';
import type { AppNotification, HubApi } from '../hub/api';
import type { Network } from '../platform/network';
import { BackLink, Body, Button, Heading, Notice, Screen } from './kit';
import { useAppearance, useShellStrings } from './shell-strings';
import { useBackHandler } from './use-back-handler';
import { useOnline } from './worklist/useOnline';

export type NotificationsApi = Pick<HubApi, 'listNotifications' | 'markNotificationsRead' | 'markAllNotificationsRead'>;

export interface NotificationsScreenProps {
  api: NotificationsApi;
  onBack(): void;
  onOpenDetail(inspectionId: string): void;
  network: Pick<Network, 'online' | 'onChange'>;
  /** Told after read state changes, so unread badges can refresh. */
  onUnreadMayChange?(): void;
}

/**
 * The server's notifications for this person, newest first — the same list
 * the web app's bell shows. Opening one about an inspection marks it read
 * and goes to that inspection; Mark all read clears the rest.
 */
export function NotificationsScreen({ api, onBack, onOpenDetail, network, onUnreadMayChange }: NotificationsScreenProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const locale = language === 'es' ? 'es-419' : FORMAT_LOCALE;
  const online = useOnline(network);
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloads, setReloads] = useState(0);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setItems(await api.listNotifications());
    } catch {
      setItems(null);
      setFailed(true);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load, reloads]);

  useBackHandler(() => {
    onBack();
    return true;
  });

  const unread = (items ?? []).filter((item) => item.readAt === null);

  async function markAll(): Promise<void> {
    if (online === false) {
      setError(strings.actionOffline);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.markAllNotificationsRead();
      onUnreadMayChange?.();
      setReloads((count) => count + 1);
    } catch {
      setError(strings.actionFailed);
    } finally {
      setBusy(false);
    }
  }

  async function open(item: AppNotification): Promise<void> {
    if (item.readAt === null && online !== false) {
      try {
        await api.markNotificationsRead([item.id]);
        setItems((current) =>
          current === null ? current : current.map((entry) => (entry.id === item.id ? { ...entry, readAt: new Date().toISOString() } : entry)),
        );
        onUnreadMayChange?.();
      } catch {
        // Marking read failing must not block opening the inspection.
      }
    }
    if (item.entityType === 'inspection' && item.entityId !== null) onOpenDetail(item.entityId);
  }

  return (
    <Screen wide>
      <BackLink label={strings.backLabel} ariaLabel={`${strings.backLabel}: ${strings.moreTitle}`} onClick={onBack} />
      <Heading>{strings.notificationsTitle}</Heading>
      <Body>{strings.notificationsHint}</Body>
      {error !== null && <Notice tone="bad">{error}</Notice>}
      {failed ? (
        <>
          <Notice tone="bad">{strings.notificationsLoadFailed}</Notice>
          <Button variant="secondary" onClick={() => setReloads((count) => count + 1)}>
            {strings.retry}
          </Button>
        </>
      ) : items === null ? (
        <div role="status" aria-busy="true">
          <Body>{strings.notificationsLoading}</Body>
        </div>
      ) : items.length === 0 ? (
        <Body>{strings.notificationsEmpty}</Body>
      ) : (
        <>
          {unread.length > 0 && (
            <Button variant="secondary" busy={busy} onClick={() => void markAll()}>
              {strings.markAllRead}
            </Button>
          )}
          <ul className="flex flex-col gap-3">
            {items.map((item) => {
              const isUnread = item.readAt === null;
              const opensInspection = item.entityType === 'inspection' && item.entityId !== null;
              const content = (
                <>
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={`font-ih-display text-base leading-snug text-ih-fg-1 ${isUnread ? 'font-bold' : 'font-semibold'}`}>
                      {item.title}
                    </span>
                    <span className="shrink-0 text-sm text-ih-fg-3">
                      {new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(item.createdAt))}
                    </span>
                  </span>
                  {item.body !== null && item.body.length > 0 && (
                    <span className="mt-1 block text-sm leading-relaxed text-ih-fg-2">{item.body}</span>
                  )}
                  {isUnread && (
                    <span className="mt-2 inline-block rounded-ih-button bg-ih-primary px-2 py-0.5 text-sm font-bold text-ih-primary-fg">
                      {strings.notificationsUnread}
                    </span>
                  )}
                </>
              );
              return (
                <li key={item.id} className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3 shadow-ih-card">
                  {opensInspection || isUnread ? (
                    <button
                      type="button"
                      aria-label={`${item.title}${isUnread ? `, ${strings.notificationsUnread}` : ''}`}
                      onClick={() => void open(item)}
                      className="min-h-11 w-full rounded-ih-button text-left focus-visible:outline-none focus-visible:shadow-ih-focus"
                    >
                      {content}
                    </button>
                  ) : (
                    <div>{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Screen>
  );
}

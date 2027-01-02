import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useState } from 'react';
import { HubError, type HubApi, type TrashList, type TrashedInspection } from '../hub/api';
import type { Network } from '../platform/network';
import { ConfirmDialog } from './ConfirmDialog';
import { BackLink, Body, Button, Heading, Notice, Screen } from './kit';
import { fill, useAppearance, useShellStrings } from './shell-strings';
import { useBackHandler } from './use-back-handler';
import { useOnline } from './worklist/useOnline';

export type TrashApi = Pick<HubApi, 'listTrash' | 'restoreTrashed' | 'purgeTrashed'>;

export interface TrashScreenProps {
  api: TrashApi;
  onBack(): void;
  network: Pick<Network, 'online' | 'onChange'>;
}

/**
 * The recycle bin, the same surface the web app shows: inspections deleted
 * within the retention window, newest deletion first. Restoring brings one
 * back exactly as it was; deleting permanently erases it now, behind the
 * same confirmation the web app asks. Who may use the bin is the server's
 * delete rule — this screen only offers what the list returned, and says
 * so plainly when the role is refused. Online only: both actions refuse
 * clearly offline and are never queued.
 */
export function TrashScreen({ api, onBack, network }: TrashScreenProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const locale = language === 'es' ? 'es-419' : FORMAT_LOCALE;
  const online = useOnline(network);
  const [trash, setTrash] = useState<TrashList | null>(null);
  const [failed, setFailed] = useState<'refused' | 'failed' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<TrashedInspection | null>(null);
  const [reloads, setReloads] = useState(0);

  const load = useCallback(async () => {
    setFailed(null);
    try {
      setTrash(await api.listTrash());
    } catch (loadError) {
      setTrash(null);
      setFailed(loadError instanceof HubError && loadError.kind === 'refused' ? 'refused' : 'failed');
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load, reloads]);

  useBackHandler(() => {
    onBack();
    return true;
  });

  const day = (iso: string): string =>
    new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));

  async function act(item: TrashedInspection, run: () => Promise<void>, failure: string): Promise<boolean> {
    if (online === false) {
      setActionError(strings.actionOffline);
      return false;
    }
    setBusyId(item.id);
    setActionError(null);
    try {
      await run();
      setTrash((current) =>
        current === null ? current : { ...current, inspections: current.inspections.filter((row) => row.id !== item.id) },
      );
      return true;
    } catch {
      setActionError(failure);
      return false;
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Screen wide>
      <BackLink label={strings.backLabel} ariaLabel={`${strings.backLabel}: ${strings.moreTitle}`} onClick={onBack} />
      <Heading>{strings.trashTitle}</Heading>
      <Body>{fill(strings.trashHint, { days: String(trash?.retentionDays ?? 30) })}</Body>
      {actionError !== null && confirming === null && <Notice tone="bad">{actionError}</Notice>}
      {failed === 'refused' ? (
        <Notice tone="watch">{strings.trashRefused}</Notice>
      ) : failed === 'failed' ? (
        <>
          <Notice tone="bad">{strings.trashLoadFailed}</Notice>
          <Button variant="secondary" onClick={() => setReloads((count) => count + 1)}>
            {strings.retry}
          </Button>
        </>
      ) : trash === null ? (
        <div role="status" aria-busy="true">
          <Body>{strings.trashLoading}</Body>
        </div>
      ) : trash.inspections.length === 0 ? (
        <Body>{strings.trashEmpty}</Body>
      ) : (
        <ul className="flex flex-col gap-3">
          {trash.inspections.map((item) => {
            const busy = busyId === item.id;
            return (
              <li key={item.id} className="flex flex-col gap-3 rounded-ih-card border border-ih-border bg-ih-bg-card p-3 shadow-ih-card">
                <div>
                  <span className="block font-ih-display text-base font-semibold leading-snug text-ih-fg-1">{item.address}</span>
                  <span className="mt-1 block text-sm text-ih-fg-3">
                    {item.deletedByName !== null
                      ? fill(strings.trashDeletedBy, { date: day(item.deletedAt), name: item.deletedByName })
                      : fill(strings.trashDeletedOn, { date: day(item.deletedAt) })}
                    {' · '}
                    {fill(strings.trashPurgeOn, { date: day(item.purgeAt) })}
                  </span>
                </div>
                <div className="flex flex-col gap-2">
                  <Button
                    variant="secondary"
                    busy={busy}
                    disabled={busyId !== null && !busy}
                    onClick={() => void act(item, () => api.restoreTrashed(item.id), strings.trashRestoreFailed)}
                  >
                    {busy ? strings.trashRestoring : strings.trashRestore}
                  </Button>
                  <Button
                    variant="quiet"
                    disabled={busyId !== null}
                    onClick={() => {
                      setActionError(null);
                      setConfirming(item);
                    }}
                  >
                    {strings.trashPurge}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {confirming !== null && (
        <ConfirmDialog
          title={strings.trashPurgeTitle}
          description={strings.trashPurgeBody}
          confirmLabel={busyId === confirming.id ? strings.trashPurging : strings.trashPurge}
          cancelLabel={strings.cancel}
          destructive
          busy={busyId === confirming.id}
          error={actionError}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            const item = confirming;
            void act(item, () => api.purgeTrashed(item.id), strings.trashPurgeFailed).then((done) => {
              if (done) setConfirming(null);
            });
          }}
        />
      )}
    </Screen>
  );
}

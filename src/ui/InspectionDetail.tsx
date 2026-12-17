import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useId, useState } from 'react';
import { HubError, type DeliveryRecord, type HubApi, type HubDetail, type InspectorOption, type Recipient } from '../hub/api';
import { detailCacheKey, readCache, writeCache } from '../hub/cache';
import type { KeyValue } from '../platform/kv';
import type { Network } from '../platform/network';
import { dayLabel, statusLabel } from './CalendarScreen';
import { ConfirmDialog } from './ConfirmDialog';
import { BackLink, Body, Button, Heading, INPUT_CLASSES, Notice, Screen } from './kit';
import { fill, useAppearance, useShellStrings, type ShellStrings } from './shell-strings';
import { useOnline } from './worklist/useOnline';
import type { LocalNotifier } from '../platform/notifications';
import { shareLink } from '../hub/share-link';
import { moneyLabel } from './InvoicesScreen';
import { useBackHandler } from './use-back-handler';

export interface InspectionDetailProps {
  api: HubApi;
  kv: KeyValue;
  origin: string;
  inspectionId: string;
  /** The signed-in role; office staff do not publish or retract. */
  role: string;
  onBack(): void;
  /** Opens the offline editor. Absent for staff, whose work is booking and delivery. */
  onOpenEditor?: () => void;
  network?: Pick<Network, 'online' | 'onChange'>;
  /** Local confirmation for a publish or a send finished here. Absent means silent. */
  notifier?: LocalNotifier;
  now?: () => number;
  /** Hands the payment link to the share sheet or clipboard. Tests only. */
  share?: (url: string, title: string) => Promise<'shared' | 'copied' | null>;
}

function agreementText(detail: HubDetail, strings: ShellStrings): string {
  if (!detail.agreementRequired) return strings.agreementNotRequired;
  return detail.agreementSigned === true ? strings.agreementSigned : strings.agreementWaiting;
}

function paymentText(detail: HubDetail, strings: ShellStrings): string {
  if (detail.paymentStatus === 'paid') return strings.paymentPaid;
  if (detail.paymentStatus === 'partial') return strings.paymentPartial;
  return detail.paymentRequired ? strings.paymentUnpaid : strings.paymentNotRequired;
}

type SendKind = 'email' | 'sms';

/**
 * The light inspection page: status, the agreement and payment gates,
 * delivery records, and the delivery actions — publish (behind the same
 * readiness check the web publish uses), retract, send the report by email,
 * and send a text. Reads are online-first with a labelled saved copy;
 * actions refuse clearly offline.
 */
export function InspectionDetail({ api, kv, origin, inspectionId, role, onBack, onOpenEditor, network, notifier, now = Date.now, share = shareLink }: InspectionDetailProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const locale = language === 'es' ? 'es-419' : FORMAT_LOCALE;
  const online = useOnline(network);
  useBackHandler(() => {
    onBack();
    return true;
  });
  const [detail, setDetail] = useState<HubDetail | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRecord[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [retracting, setRetracting] = useState(false);
  const [sendKind, setSendKind] = useState<SendKind | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [reloads, setReloads] = useState(0);
  const inspectorFieldId = useId();
  const [reassigning, setReassigning] = useState(false);
  const [inspectors, setInspectors] = useState<InspectorOption[] | null>(null);
  const [reassignRefused, setReassignRefused] = useState(false);
  const [nextInspectorId, setNextInspectorId] = useState('');
  const [confirmingPayment, setConfirmingPayment] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const fresh = await api.getDetail(inspectionId);
      setDetail(fresh);
      setSavedAt(null);
      await writeCache(kv, detailCacheKey(origin, inspectionId), fresh, now());
    } catch {
      const cached = await readCache<HubDetail>(kv, detailCacheKey(origin, inspectionId));
      if (cached !== null) {
        setDetail(cached.value);
        setSavedAt(cached.savedAt);
      } else {
        setFailed(true);
      }
      return;
    }
    const [loadedRecipients, loadedDeliveries] = await Promise.allSettled([api.listRecipients(inspectionId), api.listDeliveries(inspectionId)]);
    if (loadedRecipients.status === 'fulfilled') setRecipients(loadedRecipients.value);
    setDeliveries(loadedDeliveries.status === 'fulfilled' ? loadedDeliveries.value : null);
  }, [api, kv, origin, inspectionId, now]);

  useEffect(() => {
    void load();
  }, [load, reloads]);

  async function act(kind: string, run: () => Promise<string | null>): Promise<void> {
    if (online === false) {
      setError(strings.actionOffline);
      return;
    }
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      const message = await run();
      if (message !== null) setNotice(message);
      setReloads((count) => count + 1);
    } catch (actError) {
      setError(
        actError instanceof Error && (actError.message === strings.reassignConflict || actError.message === strings.paymentRequestFailed)
          ? actError.message
          : strings.actionFailed,
      );
    } finally {
      setBusy(null);
    }
  }

  function openSend(kind: SendKind): void {
    const eligible = recipients.filter((recipient) => (kind === 'email' ? recipient.email !== null : recipient.phone !== null && recipient.contactId !== null));
    setSelected(new Set(eligible.map((recipient) => recipient.contactId ?? recipient.email ?? recipient.name)));
    setSendKind(kind);
    setError(null);
  }

  async function send(): Promise<void> {
    if (sendKind === null) return;
    const chosen = recipients.filter((recipient) => selected.has(recipient.contactId ?? recipient.email ?? recipient.name));
    const kind = sendKind;
    await act(kind, async () => {
      const outcome = kind === 'email' ? await api.sendReport(inspectionId, chosen) : await api.sendSms(inspectionId, chosen);
      setSendKind(null);
      if (outcome.sentTo.length > 0) void notifier?.notify(strings.notifySentTitle, detail?.address ?? '');
      const sent = outcome.sentTo.length === 1 ? strings.sentOkOne : fill(strings.sentOk, { count: String(outcome.sentTo.length) });
      if (outcome.skippedCount === 0) return sent;
      const skipped = outcome.skippedCount === 1 ? strings.sentSkippedOne : fill(strings.sentSkipped, { count: String(outcome.skippedCount) });
      return `${sent} ${skipped}`;
    });
  }

  function openReassign(): void {
    setReassigning(true);
    setReassignRefused(false);
    setInspectors(null);
    setNextInspectorId(detail?.inspectorId ?? '');
    void api
      .listInspectors()
      .then(setInspectors)
      .catch((loadError: unknown) => {
        if (loadError instanceof HubError && loadError.kind === 'refused') setReassignRefused(true);
        else setError(strings.reassignFailed);
      });
  }

  /** The booked start the schedule route needs: the date's own time, else 09:00 local — the calendar move's default. */
  function bookedStartMs(): number | null {
    if (detail?.date === null || detail?.date === undefined) return null;
    const [day, time] = detail.date.split('T');
    const [year, month, date] = (day ?? '').split('-').map(Number);
    const [hour, minute] = (time ?? '09:00').slice(0, 5).split(':').map(Number);
    const start = new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1, hour ?? 9, minute ?? 0);
    return Number.isFinite(start.getTime()) ? start.getTime() : null;
  }

  async function saveReassign(): Promise<void> {
    const startMs = bookedStartMs();
    if (startMs === null) {
      setError(strings.reassignFailed);
      return;
    }
    await act('reassign', async () => {
      try {
        await api.reassign(inspectionId, startMs, nextInspectorId === '' ? null : nextInspectorId);
      } catch (saveError) {
        if (saveError instanceof HubError && saveError.status === 409) throw new Error(strings.reassignConflict);
        throw saveError;
      }
      setReassigning(false);
      return strings.reassignDone;
    });
  }

  async function sharePaymentLink(): Promise<void> {
    const payUrl = detail?.invoice?.payUrl ?? null;
    if (payUrl === null) {
      setError(strings.paymentLinkUnavailable);
      return;
    }
    setError(null);
    const outcome = await share(payUrl, strings.sharePaymentLink);
    if (outcome === 'copied') setNotice(strings.paymentLinkCopied);
    else if (outcome === null) setError(strings.actionFailed);
  }

  const published = detail?.reportStatus === 'published';
  const canPublish = role !== 'staff';
  const eligible = sendKind === null ? [] : recipients.filter((recipient) => (sendKind === 'email' ? recipient.email !== null : recipient.phone !== null && recipient.contactId !== null));

  return (
    <Screen wide>
      <BackLink label={strings.backLabel} ariaLabel={`${strings.backLabel}: ${strings.detailTitle}`} onClick={onBack} />
      <Heading>{strings.detailTitle}</Heading>
      {savedAt !== null && (
        <Notice tone="watch">
          {fill(strings.detailSavedCopy, { when: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(savedAt) })}
        </Notice>
      )}
      {notice !== null && <Notice tone="info">{notice}</Notice>}
      {error !== null && <Notice tone="bad">{error}</Notice>}
      {failed ? (
        <>
          <Notice tone="bad">{strings.detailLoadFailed}</Notice>
          <Button variant="secondary" onClick={() => setReloads((count) => count + 1)}>
            {strings.retry}
          </Button>
        </>
      ) : detail === null ? (
        <div role="status" aria-busy="true">
          <Body>{strings.scheduleLoading}</Body>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-1">
            <p className="font-ih-display text-lg font-bold leading-snug text-ih-fg-1">{detail.address}</p>
            {detail.date !== null && <p className="text-sm text-ih-fg-3">{dayLabel(detail.date.slice(0, 10), locale)}</p>}
          </div>
          <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-base">
            <dt className="text-ih-fg-3">{strings.status}</dt>
            <dd className="text-ih-fg-1">{statusLabel(detail.status)}</dd>
            <dt className="text-ih-fg-3">{strings.reportStatus}</dt>
            <dd className="text-ih-fg-1">{published ? strings.reportPublished : strings.reportNotPublished}</dd>
            {detail.clientName !== null && (
              <>
                <dt className="text-ih-fg-3">{strings.client}</dt>
                <dd className="text-ih-fg-1">{[detail.clientName, detail.clientEmail, detail.clientPhone].filter(Boolean).join(' · ')}</dd>
              </>
            )}
            {detail.inspectorName !== null && (
              <>
                <dt className="text-ih-fg-3">{strings.inspector}</dt>
                <dd className="text-ih-fg-1">{detail.inspectorName}</dd>
              </>
            )}
            {detail.services.length > 0 && (
              <>
                <dt className="text-ih-fg-3">{strings.services}</dt>
                <dd className="text-ih-fg-1">{detail.services.map((service) => service.name).join(', ')}</dd>
              </>
            )}
            <dt className="text-ih-fg-3">{strings.agreement}</dt>
            <dd className="text-ih-fg-1">{agreementText(detail, strings)}</dd>
            <dt className="text-ih-fg-3">{strings.payment}</dt>
            <dd className="text-ih-fg-1">{paymentText(detail, strings)}</dd>
          </dl>

          {onOpenEditor !== undefined && (
            <Button variant="secondary" onClick={onOpenEditor}>
              {strings.openEditor}
            </Button>
          )}

          <Button variant="secondary" onClick={openReassign}>
            {strings.reassign}
          </Button>
          {reassigning && (
            <fieldset className="flex flex-col gap-3 rounded-ih-card border border-ih-border bg-ih-bg-card p-3">
              <legend className="px-1 text-base font-semibold text-ih-fg-1">{strings.reassignTitle}</legend>
              {reassignRefused ? (
                <Body>{strings.reassignRefused}</Body>
              ) : inspectors === null ? (
                <Body>{strings.scheduleLoading}</Body>
              ) : (
                <>
                  <div className="flex flex-col gap-2">
                    <label htmlFor={inspectorFieldId} className="text-base font-semibold text-ih-fg-1">
                      {strings.inspector}
                    </label>
                    <select
                      id={inspectorFieldId}
                      className={INPUT_CLASSES}
                      value={nextInspectorId}
                      onChange={(event) => setNextInspectorId(event.target.value)}
                    >
                      <option value="">{strings.inspectorUnassigned}</option>
                      {inspectors.map((inspector) => (
                        <option key={inspector.id} value={inspector.id}>
                          {inspector.email}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <Button variant="secondary" className="sm:flex-1" onClick={() => setReassigning(false)}>
                      {strings.cancel}
                    </Button>
                    <Button className="sm:flex-1" busy={busy === 'reassign'} onClick={() => void saveReassign()}>
                      {strings.reassignSave}
                    </Button>
                  </div>
                </>
              )}
            </fieldset>
          )}

          {detail.invoice !== null && (
            <Body>
              {`${strings.invoicesTitle}: ${moneyLabel(detail.invoice.amountCents, detail.invoice.currency, locale)}`}
            </Body>
          )}
          {detail.paymentStatus !== 'paid' && (
            <Button variant="secondary" busy={busy === 'payment'} onClick={() => setConfirmingPayment(true)}>
              {strings.sendPaymentRequest}
            </Button>
          )}
          {detail.invoice?.payUrl != null && (
            <Button variant="secondary" onClick={() => void sharePaymentLink()}>
              {strings.sharePaymentLink}
            </Button>
          )}

          {!published && canPublish && (
            <>
              <Body>
                {detail.publishReady
                  ? strings.readinessReady
                  : detail.publishBlockingCount === 1
                    ? strings.readinessBlockedOne
                    : fill(strings.readinessBlocked, { count: String(detail.publishBlockingCount) })}
              </Body>
              <Button
                busy={busy === 'publish'}
                disabled={!detail.publishReady}
                onClick={() =>
                  void act('publish', async () => {
                    await api.publish(inspectionId);
                    void notifier?.notify(strings.notifyPublishedTitle, detail.address);
                    return strings.reportPublished;
                  })
                }
              >
                {strings.publish}
              </Button>
            </>
          )}

          {published && (
            <>
              <Button variant="secondary" onClick={() => openSend('email')}>
                {strings.sendReport}
              </Button>
              <Button variant="secondary" onClick={() => openSend('sms')}>
                {strings.sendSms}
              </Button>
              {canPublish && (
                <Button variant="secondary" onClick={() => setRetracting(true)}>
                  {strings.retract}
                </Button>
              )}
            </>
          )}

          {sendKind !== null && (
            <fieldset className="flex flex-col gap-3 rounded-ih-card border border-ih-border bg-ih-bg-card p-3">
              <legend className="px-1 text-base font-semibold text-ih-fg-1">{sendKind === 'email' ? strings.sendReport : strings.sendSms}</legend>
              <p className="text-sm font-semibold text-ih-fg-2">{strings.recipients}</p>
              {eligible.length === 0 ? (
                <Body>{strings.noRecipients}</Body>
              ) : (
                eligible.map((recipient) => {
                  const key = recipient.contactId ?? recipient.email ?? recipient.name;
                  return (
                    <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 text-base text-ih-fg-1">
                      <input
                        type="checkbox"
                        checked={selected.has(key)}
                        onChange={(event) => {
                          setSelected((current) => {
                            const next = new Set(current);
                            if (event.target.checked) next.add(key);
                            else next.delete(key);
                            return next;
                          });
                        }}
                        className="h-5 w-5 accent-current"
                      />
                      <span>
                        {recipient.name}
                        <span className="block text-sm text-ih-fg-3">{sendKind === 'email' ? recipient.email : recipient.phone}</span>
                      </span>
                    </label>
                  );
                })
              )}
              <div className="flex flex-col gap-3 sm:flex-row">
                <Button variant="secondary" className="sm:flex-1" onClick={() => setSendKind(null)}>
                  {strings.cancel}
                </Button>
                <Button className="sm:flex-1" busy={busy === sendKind} disabled={selected.size === 0} onClick={() => void send()}>
                  {strings.sendConfirm}
                </Button>
              </div>
            </fieldset>
          )}

          <section aria-label={strings.deliveryRecords} className="flex flex-col gap-2">
            <h2 className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">{strings.deliveryRecords}</h2>
            {deliveries === null ? (
              <Body>{strings.deliveriesUnavailable}</Body>
            ) : deliveries.length === 0 ? (
              <Body>{strings.noDeliveries}</Body>
            ) : (
              <ul className="flex flex-col gap-2">
                {deliveries.map((delivery) => (
                  <li key={delivery.id} className="rounded-ih-card border border-ih-border bg-ih-bg-card px-3 py-2 text-base text-ih-fg-1">
                    <span className="font-semibold">{delivery.recipient}</span>
                    <span className="block text-sm text-ih-fg-3">
                      {[
                        delivery.channel,
                        statusLabel(delivery.status),
                        delivery.roleLabel,
                        new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(delivery.deliveredAt ?? delivery.sendAt),
                      ]
                        .filter((part): part is string => part !== null && part.length > 0)
                        .join(' · ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {confirmingPayment && (
            <ConfirmDialog
              title={strings.sendPaymentRequestTitle}
              description={strings.sendPaymentRequestBody}
              confirmLabel={strings.sendPaymentRequest}
              cancelLabel={strings.cancel}
              busy={busy === 'payment'}
              error={null}
              onConfirm={() =>
                void act('payment', async () => {
                  try {
                    await api.requestPayment(inspectionId);
                  } catch {
                    setConfirmingPayment(false);
                    throw new Error(strings.paymentRequestFailed);
                  }
                  setConfirmingPayment(false);
                  return strings.paymentRequestSent;
                })
              }
              onCancel={() => setConfirmingPayment(false)}
            />
          )}
          {retracting && (
            <ConfirmDialog
              title={strings.retractTitle}
              description={strings.retractBody}
              confirmLabel={strings.retract}
              cancelLabel={strings.cancel}
              destructive
              busy={busy === 'retract'}
              error={null}
              onConfirm={() =>
                void act('retract', async () => {
                  await api.retract(inspectionId);
                  setRetracting(false);
                  return strings.reportNotPublished;
                })
              }
              onCancel={() => setRetracting(false)}
            />
          )}
        </>
      )}
    </Screen>
  );
}

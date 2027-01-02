import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  HubUiProvider,
  SendReportModal,
  SendSmsModal,
  type DeliveryOutcome,
  type HubPerson,
  type SendRecipient,
} from '@inspectorhub/hub-ui';
import { HubError, type DeliveryRecord, type HubApi, type HubDetail, type InspectorOption, type Recipient } from '../hub/api';
import { hubMessagesFor } from '../hub/hub-messages';
import { detailCacheKey, isHubDetail, readCache, writeCache, type HubReadCache } from '../hub/cache';
import type { Network } from '../platform/network';
import { dayLabel, statusLabel } from './CalendarScreen';
import { ConfirmDialog } from './ConfirmDialog';
import { BackLink, Body, Button, Heading, INPUT_CLASSES, Notice, Screen } from './kit';
import { fill, useAppearance, useShellStrings, type ShellStrings } from './shell-strings';
import { useOnline } from './worklist/useOnline';
import { useStaleGuard } from './use-stale-guard';
import type { LocalNotifier } from '../platform/notifications';
import { copyLink } from '../hub/share-link';
import { moneyLabel } from './InvoicesScreen';
import { useBackHandler } from './use-back-handler';
import { AgreementSign } from './AgreementSign';

export type InspectionDetailApi = Pick<
  HubApi,
  | 'getDetail'
  | 'listRecipients'
  | 'listDeliveries'
  | 'listInspectors'
  | 'reassign'
  | 'publish'
  | 'retract'
  | 'sendReport'
  | 'sendSms'
  | 'requestPayment'
  | 'getAgreement'
  | 'signAgreement'
>;

export interface InspectionDetailProps {
  api: InspectionDetailApi;
  cache: HubReadCache;
  origin: string;
  inspectionId: string;
  /** The signed-in role; office staff do not publish or retract. */
  role: string;
  onBack(): void;
  /** Opens the offline editor. Absent for staff, whose work is booking and delivery. */
  onOpenEditor?: () => void;
  network: Pick<Network, 'online' | 'onChange'>;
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

/** An action failure the screen words itself, by kind — never recognised by comparing localized copy. */
class DetailActionError extends Error {
  readonly kind: 'reassign-conflict' | 'payment-request-failed';
  constructor(kind: 'reassign-conflict' | 'payment-request-failed') {
    super(kind);
    this.kind = kind;
  }
}

/**
 * The roles a free-typed report recipient can be sent as — the same
 * other-kind role profiles the web send dialog offers, and the only ones
 * the server will mint a link for. Labels are the profile names, as on
 * the web.
 */
const AD_HOC_ROLES = [
  { key: 'attorney', label: 'Attorney' },
  { key: 'transaction_coordinator', label: 'Transaction Coordinator' },
  { key: 'insurance_agent', label: 'Insurance Agent' },
  { key: 'title_company', label: 'Title Company' },
];

/**
 * The light inspection page: status, the agreement and payment gates,
 * delivery records, and the delivery actions — publish (behind the same
 * readiness check the web publish uses), retract, send the report by email,
 * and send a text. Sending uses the shared hub dialogs
 * (@inspectorhub/hub-ui), the same recipient picking and delivery result
 * as the web app; this screen supplies the people, the words and the
 * transport. Reads are online-first with a labelled saved copy; actions
 * refuse clearly offline.
 */
export function InspectionDetail({ api, cache, origin, inspectionId, role, onBack, onOpenEditor, network, notifier, now = Date.now, share = copyLink }: InspectionDetailProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const locale = language === 'es' ? 'es-419' : FORMAT_LOCALE;
  const online = useOnline(network);
  useBackHandler(() => {
    if (signing) {
      setSigning(false);
      return true;
    }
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
  const [delivery, setDelivery] = useState<DeliveryOutcome | null>(null);
  const [sendError, setSendError] = useState<string | undefined>(undefined);
  const [reloads, setReloads] = useState(0);
  const inspectorFieldId = useId();
  const [reassigning, setReassigning] = useState(false);
  const [inspectors, setInspectors] = useState<InspectorOption[] | null>(null);
  const [reassignRefused, setReassignRefused] = useState(false);
  const [nextInspectorId, setNextInspectorId] = useState('');
  const [confirmingPayment, setConfirmingPayment] = useState(false);
  const [signing, setSigning] = useState(false);
  const { begin: beginLoad } = useStaleGuard();
  const { begin: beginInspectorsLoad } = useStaleGuard();
  const inspectionIdRef = useRef(inspectionId);
  inspectionIdRef.current = inspectionId;
  // A different inspection is a different page: nothing from the previous
  // one (detail, dialogs, notices) may show while the new one loads.
  const [shownInspectionId, setShownInspectionId] = useState(inspectionId);
  if (shownInspectionId !== inspectionId) {
    setShownInspectionId(inspectionId);
    setDetail(null);
    setSavedAt(null);
    setFailed(false);
    setRecipients([]);
    setDeliveries(null);
    setNotice(null);
    setError(null);
    setBusy(null);
    setRetracting(false);
    setSendKind(null);
    setDelivery(null);
    setReassigning(false);
    setConfirmingPayment(false);
    setSigning(false);
  }

  const load = useCallback(async () => {
    const current = beginLoad();
    setFailed(false);
    // Capture the account scope before the request (see OrdersScreen): the
    // finishing write files under this account even if it switches
    // mid-load, and is dropped if a newer load superseded this one.
    const scope = await cache.scope(origin);
    if (!current()) return;
    try {
      const fresh = await api.getDetail(inspectionId);
      if (!current()) return;
      setDetail(fresh);
      setSavedAt(null);
      await writeCache(cache, detailCacheKey(origin, inspectionId), fresh, now(), scope, current);
    } catch {
      const cached = await readCache(cache, detailCacheKey(origin, inspectionId), isHubDetail, scope);
      if (!current()) return;
      if (cached !== null) {
        setDetail(cached.value);
        setSavedAt(cached.savedAt);
      } else {
        setFailed(true);
      }
      return;
    }
    const [loadedRecipients, loadedDeliveries] = await Promise.allSettled([api.listRecipients(inspectionId), api.listDeliveries(inspectionId)]);
    if (!current()) return;
    if (loadedRecipients.status === 'fulfilled') setRecipients(loadedRecipients.value);
    setDeliveries(loadedDeliveries.status === 'fulfilled' ? loadedDeliveries.value : null);
  }, [api, cache, origin, inspectionId, now, beginLoad]);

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
    const forInspectionId = inspectionId;
    try {
      const message = await run();
      if (inspectionIdRef.current !== forInspectionId) return;
      if (message !== null) setNotice(message);
      setReloads((count) => count + 1);
    } catch (actError) {
      if (inspectionIdRef.current !== forInspectionId) return;
      setError(
        actError instanceof DetailActionError
          ? actError.kind === 'reassign-conflict'
            ? strings.reassignConflict
            : strings.paymentRequestFailed
          : strings.actionFailed,
      );
    } finally {
      if (inspectionIdRef.current === forInspectionId) setBusy(null);
    }
  }

  function openSend(kind: SendKind): void {
    setDelivery(null);
    setSendError(undefined);
    setSendKind(kind);
    setError(null);
  }

  /**
   * The shared send dialogs own recipient picking and the delivery result;
   * this host owns the transport. A chosen recipient is mapped back to the
   * inspection's own list where it came from there (a person with no
   * contact record is keyed by email, which is how the dialog echoes them
   * back), and a free-typed address becomes an ad-hoc recipient.
   */
  async function send(chosen: SendRecipient[]): Promise<void> {
    if (sendKind === null) return;
    const kind = sendKind;
    if (online === false) {
      setSendError(strings.actionOffline);
      return;
    }
    const mapped: Recipient[] = chosen.flatMap((pick) => {
      const known = recipients.find(
        (recipient) =>
          recipient.roleKey === pick.roleKey &&
          ((pick.contactId !== undefined && recipient.contactId === pick.contactId) ||
            (pick.contactId !== undefined && recipient.contactId === null && recipient.email === pick.contactId) ||
            (pick.email !== undefined && recipient.email === pick.email && recipient.contactId === null)),
      );
      if (known !== undefined) return [known];
      if (pick.email !== undefined) {
        return [{ contactId: null, name: pick.email, role: 'client' as const, roleKey: pick.roleKey, email: pick.email, phone: null }];
      }
      return [];
    });
    setBusy(kind);
    setSendError(undefined);
    const forInspectionId = inspectionId;
    try {
      const outcome = kind === 'email' ? await api.sendReport(inspectionId, mapped) : await api.sendSms(inspectionId, mapped);
      if (outcome.sentTo.length > 0) void notifier?.notify(strings.notifySentTitle, strings.notifyGenericBody);
      // The page may have switched inspections while the send ran: its
      // success, dialog and reload must not land on the new page.
      if (inspectionIdRef.current !== forInspectionId) return;
      setReloads((count) => count + 1);
      if (outcome.skipped.length === 0) {
        setSendKind(null);
        setNotice(
          outcome.sentTo.length === 1 ? strings.sentOkOne : fill(strings.sentOk, { count: String(outcome.sentTo.length) }),
        );
      } else {
        // Someone was not reached: the dialog stays open on its result
        // view, naming who and why, as on the web.
        setDelivery({ sent: outcome.sentTo.length, skipped: outcome.skipped });
      }
    } catch {
      if (inspectionIdRef.current === forInspectionId) setSendError(strings.actionFailed);
    } finally {
      if (inspectionIdRef.current === forInspectionId) setBusy(null);
    }
  }

  function openReassign(): void {
    setReassigning(true);
    setReassignRefused(false);
    setInspectors(null);
    setNextInspectorId(detail?.inspectorId ?? '');
    const current = beginInspectorsLoad();
    const forInspectionId = inspectionId;
    void api
      .listInspectors()
      .then((fresh) => {
        if (current() && inspectionIdRef.current === forInspectionId) setInspectors(fresh);
      })
      .catch((loadError: unknown) => {
        if (!current() || inspectionIdRef.current !== forInspectionId) return;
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
        if (saveError instanceof HubError && saveError.status === 409) throw new DetailActionError('reassign-conflict');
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
  const hubMessages = hubMessagesFor(language);
  // The people on the inspection, in the shared dialogs' shape. A person
  // with no contact record is keyed by email so the send port can map the
  // pick back; a text can only go to a contact, so the SMS dialog is
  // offered contacts only.
  const people: HubPerson[] = recipients
    .filter((recipient) => sendKind !== 'sms' || recipient.contactId !== null)
    .map((recipient) => ({
      id: recipient.contactId ?? recipient.email ?? recipient.name,
      contactId: recipient.contactId ?? recipient.email ?? '',
      roleKey: recipient.roleKey,
      roleLabel:
        recipient.role === 'client'
          ? hubMessages.comm_role_client()
          : recipient.role === 'agent_buyer'
            ? "Buyer's Agent"
            : 'Listing Agent',
      kind: recipient.role === 'client' ? ('client' as const) : ('agent' as const),
      name: recipient.name,
      email: recipient.email,
      phone: recipient.phone,
    }));

  if (signing) {
    return (
      <Screen wide>
        <AgreementSign
          api={api}
          inspectionId={inspectionId}
          onBack={() => setSigning(false)}
          onSigned={() => setReloads((count) => count + 1)}
          network={network}
        />
      </Screen>
    );
  }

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
            <dd className="text-ih-fg-1">{statusLabel(detail.status, strings)}</dd>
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

          {detail.agreementSigned !== true && (
            <Button
              variant="secondary"
              onClick={() => {
                if (online === false) {
                  setError(strings.actionOffline);
                  return;
                }
                setError(null);
                setSigning(true);
              }}
            >
              {strings.signOnSite}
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
                    void notifier?.notify(strings.notifyPublishedTitle, strings.notifyGenericBody);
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
            <HubUiProvider messages={hubMessages}>
              {sendKind === 'email' ? (
                <SendReportModal
                  people={people}
                  submitting={busy === 'email'}
                  error={sendError}
                  delivery={delivery}
                  onSend={send}
                  onDeliveryBack={() => setDelivery(null)}
                  onClose={() => setSendKind(null)}
                  adHocRoles={AD_HOC_ROLES}
                />
              ) : (
                <SendSmsModal
                  people={people}
                  submitting={busy === 'sms'}
                  error={sendError}
                  delivery={delivery}
                  onSend={send}
                  onDeliveryBack={() => setDelivery(null)}
                  onClose={() => setSendKind(null)}
                />
              )}
            </HubUiProvider>
          )}

          <section aria-label={strings.deliveryRecords} className="flex flex-col gap-2">
            <h2 className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">{strings.deliveryRecords}</h2>
            {deliveries === null ? (
              <Body>{strings.deliveriesUnavailable}</Body>
            ) : deliveries.length === 0 ? (
              <Body>{strings.noDeliveries}</Body>
            ) : (
              <ul className="flex flex-col gap-2">
                {deliveries.map((record) => (
                  <li key={record.id} className="rounded-ih-card border border-ih-border bg-ih-bg-card px-3 py-2 text-base text-ih-fg-1">
                    <span className="font-semibold">{record.recipient}</span>
                    <span className="block text-sm text-ih-fg-3">
                      {[
                        record.channel === 'email' ? strings.channelEmail : record.channel === 'sms' ? strings.channelSms : strings.statusUnknown,
                        statusLabel(record.status, strings),
                        record.roleLabel,
                        new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(record.deliveredAt ?? record.sendAt),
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
                    throw new DetailActionError('payment-request-failed');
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

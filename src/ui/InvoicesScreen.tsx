import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  HubUiProvider,
  InvoiceAmountCell,
  InvoiceStatusCell,
  PaymentsModal,
  remainingCents,
  type CorrectPaymentInput,
  type PaymentsResult,
  type RecordPaymentInput,
} from '@inspectorhub/hub-ui';
import { HubError, type HubApi, type InvoiceSummary, type PaymentLedgerRow } from '../hub/api';
import { hubMessagesFor } from '../hub/hub-messages';
import { copyLink } from '../hub/share-link';
import type { Network } from '../platform/network';
import { dayLabel } from './CalendarScreen';
import { ConfirmDialog } from './ConfirmDialog';
import { BackLink, Body, Button, Heading, Notice, Screen } from './kit';
import { fill, useAppearance, useShellStrings, type ShellStrings } from './shell-strings';
import { useBackHandler } from './use-back-handler';
import { useOnline } from './worklist/useOnline';

export interface InvoicesScreenProps {
  api: HubApi;
  onBack(): void;
  onOpenDetail(inspectionId: string): void;
  network?: Pick<Network, 'online' | 'onChange'>;
  /** Hands the payment link to the share sheet or clipboard. Tests only. */
  share?: (url: string, title: string) => Promise<'shared' | 'copied' | null>;
}

const FILTERS = ['all', 'draft', 'sent', 'partial', 'paid', 'void'] as const;
type InvoiceFilter = (typeof FILTERS)[number];

export function invoiceStatusLabel(status: string, strings: ShellStrings): string {
  switch (status) {
    case 'draft':
      return strings.invoiceStatusDraft;
    case 'sent':
      return strings.invoiceStatusSent;
    case 'partial':
      return strings.invoiceStatusPartial;
    case 'paid':
      return strings.invoiceStatusPaid;
    case 'void':
      return strings.invoiceStatusVoid;
    default:
      return status;
  }
}

export function moneyLabel(cents: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${currency} ${(cents / 100).toFixed(2)}`;
  }
}

function invoiceTitle(invoice: InvoiceSummary, strings: ShellStrings): string {
  return invoice.invoiceNumber === null
    ? (invoice.clientName ?? strings.invoicesTitle)
    : fill(strings.invoiceNumber, { number: String(invoice.invoiceNumber) });
}

/**
 * Invoices: who owes what, the charges behind it, and the payment actions
 * the web app offers — send the payment request (the client is emailed the
 * link), share that link, and the shared payments dialog, where money
 * taken on site (cash, check, other offline methods) is recorded against
 * the same ledger the web app writes, with the same correction path. The
 * status and amount cells are the shared hub cells (@inspectorhub/hub-ui),
 * so a partly paid invoice states what is still owed the same way as on
 * the web. No card details are ever entered here; the client pays on the
 * payment page. Creating, editing, marking paid and voiding stay in the
 * web app.
 */
export function InvoicesScreen({ api, onBack, onOpenDetail, network, share = copyLink }: InvoicesScreenProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const locale = language === 'es' ? 'es-419' : FORMAT_LOCALE;
  const online = useOnline(network);
  const [invoices, setInvoices] = useState<InvoiceSummary[] | null>(null);
  const [failed, setFailed] = useState<'refused' | 'failed' | null>(null);
  const [filter, setFilter] = useState<InvoiceFilter>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [payUrl, setPayUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmingSend, setConfirmingSend] = useState(false);
  const [reloads, setReloads] = useState(0);
  // The payments dialog: the ledger rows, the company's timezone (the date
  // on a payment is read in that zone, never the phone's), the last write's
  // outcome for its banner, and a refused overpayment waiting on the
  // person's deliberate confirm.
  const [paymentsOpen, setPaymentsOpen] = useState(false);
  const [payments, setPayments] = useState<PaymentLedgerRow[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [companyTimeZone, setCompanyTimeZone] = useState<string | null>(null);
  const [paymentResult, setPaymentResult] = useState<PaymentsResult | undefined>(undefined);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const paymentInFlight = useRef(false);
  const [pendingOverpayment, setPendingOverpayment] = useState<RecordPaymentInput | null>(null);

  const load = useCallback(async () => {
    setFailed(null);
    try {
      setInvoices(await api.listInvoices());
    } catch (loadError) {
      setInvoices(null);
      setFailed(loadError instanceof HubError && loadError.kind === 'refused' ? 'refused' : 'failed');
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load, reloads]);

  const open = (invoices ?? []).find((invoice) => invoice.id === openId) ?? null;

  // The shareable link lives on the inspection's hub aggregate, minted by
  // the server for a sent or part-paid invoice. Fetch it when one is opened;
  // a failure just leaves the share action unavailable.
  useEffect(() => {
    setPayUrl(null);
    if (open === null || open.inspectionId === null) return;
    if (open.status !== 'sent' && open.status !== 'partial') return;
    let live = true;
    void api
      .getDetail(open.inspectionId)
      .then((detail) => {
        if (live) setPayUrl(detail.invoice?.payUrl ?? null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [api, open]);

  useBackHandler(() => {
    if (paymentsOpen) {
      closePayments();
      return true;
    }
    if (openId !== null) {
      setOpenId(null);
      return true;
    }
    onBack();
    return true;
  });

  async function sendRequest(invoice: InvoiceSummary): Promise<void> {
    if (invoice.inspectionId === null) return;
    if (online === false) {
      setError(strings.actionOffline);
      setConfirmingSend(false);
      return;
    }
    setBusy('send');
    setError(null);
    setNotice(null);
    try {
      await api.requestPayment(invoice.inspectionId);
      setConfirmingSend(false);
      setNotice(strings.paymentRequestSent);
      setReloads((count) => count + 1);
    } catch {
      setConfirmingSend(false);
      setError(strings.paymentRequestFailed);
    } finally {
      setBusy(null);
    }
  }

  async function sharePaymentLink(): Promise<void> {
    if (payUrl === null) {
      setError(strings.paymentLinkUnavailable);
      return;
    }
    setError(null);
    const outcome = await share(payUrl, strings.sharePaymentLink);
    if (outcome === 'copied') setNotice(strings.paymentLinkCopied);
    else if (outcome === null) setError(strings.actionFailed);
  }

  function closePayments(): void {
    setPaymentsOpen(false);
    setPaymentResult(undefined);
    setPendingOverpayment(null);
  }

  // Opening needs the ledger AND the company timezone: without the zone the
  // picked day cannot be dated, and guessing the phone's zone would file
  // the money in the wrong period. A failure leaves the dialog closed and
  // says so on the invoice, rather than opening a form that cannot be used.
  async function openPayments(invoice: InvoiceSummary): Promise<void> {
    if (online === false) {
      setError(strings.actionOffline);
      return;
    }
    setBusy('payments');
    setError(null);
    setNotice(null);
    try {
      const [context, rows] = await Promise.all([
        api.getFinanceContext(),
        api.listInvoicePayments(invoice.id),
      ]);
      if (!context.canManageFinance) {
        setError(strings.paymentsRefused);
        return;
      }
      setCompanyTimeZone(context.companyTimeZone);
      setPayments(rows);
      setPaymentResult(undefined);
      setPendingOverpayment(null);
      setPaymentsOpen(true);
    } catch (loadError) {
      setError(
        loadError instanceof HubError && loadError.status === 403
          ? strings.paymentsRefused
          : strings.paymentLedgerLoadFailed,
      );
    } finally {
      setBusy(null);
    }
  }

  async function reloadPayments(invoiceId: string): Promise<void> {
    setPaymentsLoading(true);
    try {
      setPayments(await api.listInvoicePayments(invoiceId));
    } catch {
      // The write landed; a stale ledger is corrected by reopening, and the
      // invoice list reload below still moves the balance.
    } finally {
      setPaymentsLoading(false);
    }
    setReloads((count) => count + 1);
  }

  // Both money writes go through this latch: a second tap while one is in
  // flight is refused, never queued, so the same cash cannot be recorded
  // twice. Returning false tells the dialog the call was not taken.
  function recordPayment(input: RecordPaymentInput): boolean {
    if (paymentInFlight.current) return false;
    const amountDollars = Number(input.amount);
    if (!Number.isFinite(amountDollars) || amountDollars <= 0) {
      setPaymentResult({ intent: 'record-payment', ok: false, error: strings.paymentAmountInvalid });
      return true;
    }
    if (!input.occurredAt) {
      setPaymentResult({ intent: 'record-payment', ok: false, error: strings.paymentDateInvalid });
      return true;
    }
    if (online === false) {
      setPaymentResult({ intent: 'record-payment', ok: false, error: strings.actionOffline });
      return true;
    }
    paymentInFlight.current = true;
    setPaymentBusy(true);
    void (async () => {
      try {
        await api.recordInvoicePayment(input.invoiceId, {
          amountCents: Math.round(amountDollars * 100),
          method: input.method as 'cash' | 'check' | 'offline' | 'other',
          occurredAt: input.occurredAt,
          note: input.note.trim() || null,
          allowOverpayment: input.allowOverpayment,
        });
        setPendingOverpayment(null);
        setPaymentResult({ intent: 'record-payment', ok: true, error: null });
        setNotice(strings.paymentRecorded);
        await reloadPayments(input.invoiceId);
      } catch (writeError) {
        // The server refuses an amount over the balance until it is
        // confirmed, because it is far more often a decimal typo. Older
        // servers answer the same 422 without the code; on this endpoint
        // that status is the overpayment refusal either way.
        if (writeError instanceof HubError && writeError.status === 422 && !input.allowOverpayment) {
          setPendingOverpayment(input);
          setPaymentResult({ intent: 'record-payment', ok: false, error: strings.paymentOverpaymentBody });
        } else if (writeError instanceof HubError && writeError.status === 409) {
          setPaymentResult({ intent: 'record-payment', ok: false, error: strings.paymentInvoiceVoid });
        } else if (writeError instanceof HubError && writeError.status === 403) {
          setPaymentResult({ intent: 'record-payment', ok: false, error: strings.paymentsRefused });
        } else {
          setPaymentResult({ intent: 'record-payment', ok: false, error: strings.paymentRecordFailed });
        }
      } finally {
        paymentInFlight.current = false;
        setPaymentBusy(false);
      }
    })();
    return true;
  }

  function correctPayment(input: CorrectPaymentInput): boolean {
    if (paymentInFlight.current) return false;
    const amountDollars = Number(input.amount);
    if (!Number.isFinite(amountDollars) || amountDollars < 0) {
      setPaymentResult({ intent: 'correct-payment', ok: false, error: strings.paymentAmountInvalid });
      return true;
    }
    if (!input.reason.trim()) {
      setPaymentResult({ intent: 'correct-payment', ok: false, error: strings.paymentReasonInvalid });
      return true;
    }
    if (online === false) {
      setPaymentResult({ intent: 'correct-payment', ok: false, error: strings.actionOffline });
      return true;
    }
    paymentInFlight.current = true;
    setPaymentBusy(true);
    void (async () => {
      try {
        await api.correctInvoicePayment(input.invoiceId, input.paymentId, {
          correctedAmountCents: Math.round(amountDollars * 100),
          reason: input.reason.trim(),
        });
        setPaymentResult({ intent: 'correct-payment', ok: true, error: null });
        setNotice(strings.paymentCorrected);
        await reloadPayments(input.invoiceId);
      } catch (writeError) {
        if (writeError instanceof HubError && writeError.status === 409) {
          setPaymentResult({ intent: 'correct-payment', ok: false, error: strings.paymentAlreadyCorrected });
        } else if (writeError instanceof HubError && writeError.status === 422) {
          setPaymentResult({ intent: 'correct-payment', ok: false, error: strings.paymentCorrectionInvalid });
        } else if (writeError instanceof HubError && writeError.status === 403) {
          setPaymentResult({ intent: 'correct-payment', ok: false, error: strings.paymentsRefused });
        } else {
          setPaymentResult({ intent: 'correct-payment', ok: false, error: strings.paymentCorrectFailed });
        }
      } finally {
        paymentInFlight.current = false;
        setPaymentBusy(false);
      }
    })();
    return true;
  }

  if (open !== null) {
    const balance = remainingCents(open);
    const canRequest = open.inspectionId !== null && open.status !== 'paid' && open.status !== 'void';
    return (
      <Screen wide>
        <BackLink
          label={strings.backLabel}
          ariaLabel={`${strings.backLabel}: ${strings.invoicesTitle}`}
          onClick={() => setOpenId(null)}
        />
        <Heading>{invoiceTitle(open, strings)}</Heading>
        {notice !== null && <Notice tone="info">{notice}</Notice>}
        {error !== null && <Notice tone="bad">{error}</Notice>}
        <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-base">
          <dt className="text-ih-fg-3">{strings.status}</dt>
          <dd className="text-ih-fg-1">{invoiceStatusLabel(open.status, strings)}</dd>
          {open.clientName !== null && (
            <>
              <dt className="text-ih-fg-3">{strings.client}</dt>
              <dd className="text-ih-fg-1">{[open.clientName, open.clientEmail].filter(Boolean).join(' · ')}</dd>
            </>
          )}
          <dt className="text-ih-fg-3">{strings.invoiceAmount}</dt>
          <dd className="text-ih-fg-1">
            <HubUiProvider messages={hubMessagesFor(language)}>
              <InvoiceAmountCell invoice={open} currency={open.currency} locale={locale} />
            </HubUiProvider>
          </dd>
          {open.amountPaidCents !== null && open.amountPaidCents > 0 && (
            <>
              <dt className="text-ih-fg-3">{strings.invoicePaidAmount}</dt>
              <dd className="text-ih-fg-1">{moneyLabel(open.amountPaidCents, open.currency, locale)}</dd>
            </>
          )}
          {balance !== null && open.status !== 'paid' && open.status !== 'void' && (
            <>
              <dt className="text-ih-fg-3">{strings.invoiceBalance}</dt>
              <dd className="font-semibold text-ih-fg-1">{moneyLabel(balance, open.currency, locale)}</dd>
            </>
          )}
          {open.dueDate !== null && (
            <>
              <dt className="text-ih-fg-3">{strings.invoiceDue}</dt>
              <dd className="text-ih-fg-1">{dayLabel(open.dueDate.slice(0, 10), locale)}</dd>
            </>
          )}
          {open.sentAt !== null && (
            <>
              <dt className="text-ih-fg-3">{strings.invoiceSentOn}</dt>
              <dd className="text-ih-fg-1">{dayLabel(open.sentAt.slice(0, 10), locale)}</dd>
            </>
          )}
          {open.paidAt !== null && (
            <>
              <dt className="text-ih-fg-3">{strings.invoicePaidOn}</dt>
              <dd className="text-ih-fg-1">{dayLabel(open.paidAt.slice(0, 10), locale)}</dd>
            </>
          )}
          {open.notes !== null && open.notes.length > 0 && (
            <>
              <dt className="text-ih-fg-3">{strings.invoiceNotes}</dt>
              <dd className="whitespace-pre-wrap text-ih-fg-1">{open.notes}</dd>
            </>
          )}
        </dl>
        {open.lineItems.length > 0 && (
          <section aria-label={strings.invoiceLineItems} className="flex flex-col gap-2">
            <h2 className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">{strings.invoiceLineItems}</h2>
            <ul className="flex flex-col gap-2">
              {open.lineItems.map((item, index) => (
                <li
                  key={`${item.description}-${String(index)}`}
                  className="flex items-baseline justify-between gap-4 rounded-ih-card border border-ih-border bg-ih-bg-card px-3 py-2 text-base text-ih-fg-1"
                >
                  <span>{item.description}</span>
                  <span className="shrink-0 font-semibold">{moneyLabel(item.amountCents, open.currency, locale)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {canRequest && (
          <Button busy={busy === 'send'} onClick={() => setConfirmingSend(true)}>
            {strings.sendPaymentRequest}
          </Button>
        )}
        {/* On every invoice, paid ones included, as on the web: which
            payments arrived, when and by what means is the question a
            dispute turns on, and a paid invoice is where it gets asked. */}
        <Button variant="secondary" busy={busy === 'payments'} onClick={() => void openPayments(open)}>
          {strings.invoicePayments}
        </Button>
        {(open.status === 'sent' || open.status === 'partial') && open.inspectionId !== null && (
          <Button variant="secondary" onClick={() => void sharePaymentLink()}>
            {strings.sharePaymentLink}
          </Button>
        )}
        {open.inspectionId !== null && (
          <Button variant="secondary" onClick={() => onOpenDetail(open.inspectionId ?? '')}>
            {strings.invoiceViewInspection}
          </Button>
        )}
        {paymentsOpen && companyTimeZone !== null && (
          <HubUiProvider messages={hubMessagesFor(language)}>
            <PaymentsModal
              invoice={open}
              payments={payments}
              loading={paymentsLoading}
              result={paymentResult}
              onRecordPayment={recordPayment}
              onCorrectPayment={correctPayment}
              busy={paymentBusy}
              locale={locale}
              companyTimeZone={companyTimeZone}
              onClose={closePayments}
            />
          </HubUiProvider>
        )}
        {pendingOverpayment !== null && (
          <ConfirmDialog
            title={strings.paymentOverpaymentTitle}
            description={strings.paymentOverpaymentBody}
            confirmLabel={strings.paymentRecordAnyway}
            cancelLabel={strings.cancel}
            busy={paymentBusy}
            error={null}
            onConfirm={() => {
              const input = pendingOverpayment;
              setPendingOverpayment(null);
              recordPayment({ ...input, allowOverpayment: true });
            }}
            onCancel={() => setPendingOverpayment(null)}
          />
        )}
        {confirmingSend && (
          <ConfirmDialog
            title={strings.sendPaymentRequestTitle}
            description={strings.sendPaymentRequestBody}
            confirmLabel={strings.sendPaymentRequest}
            cancelLabel={strings.cancel}
            busy={busy === 'send'}
            error={null}
            onConfirm={() => void sendRequest(open)}
            onCancel={() => setConfirmingSend(false)}
          />
        )}
      </Screen>
    );
  }

  const visible = (invoices ?? []).filter((invoice) => filter === 'all' || invoice.status === filter);
  return (
    <Screen wide>
      <BackLink label={strings.backLabel} ariaLabel={`${strings.backLabel}: ${strings.moreTitle}`} onClick={onBack} />
      <Heading>{strings.invoicesTitle}</Heading>
      <Body>{strings.invoicesHint}</Body>
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={filter === option}
            onClick={() => setFilter(option)}
            className={`min-h-11 rounded-ih-button border px-3 text-base font-semibold focus-visible:outline-none focus-visible:shadow-ih-focus ${
              filter === option
                ? 'border-ih-primary bg-ih-primary-tint text-ih-primary-text'
                : 'border-ih-border-strong bg-ih-bg-card text-ih-fg-1'
            }`}
          >
            {option === 'all' ? strings.invoiceAll : invoiceStatusLabel(option, strings)}
          </button>
        ))}
      </div>
      {failed === 'refused' ? (
        <Notice tone="watch">{strings.invoicesRefused}</Notice>
      ) : failed === 'failed' ? (
        <>
          <Notice tone="bad">{strings.invoicesLoadFailed}</Notice>
          <Button variant="secondary" onClick={() => setReloads((count) => count + 1)}>
            {strings.retry}
          </Button>
        </>
      ) : invoices === null ? (
        <div role="status" aria-busy="true">
          <Body>{strings.invoicesLoading}</Body>
        </div>
      ) : visible.length === 0 ? (
        <Body>{strings.invoicesEmpty}</Body>
      ) : (
        <ul className="flex flex-col gap-3">
          {visible.map((invoice) => (
            <li key={invoice.id} className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3 shadow-ih-card">
              <button
                type="button"
                aria-label={`${invoiceTitle(invoice, strings)}: ${invoiceStatusLabel(invoice.status, strings)}`}
                onClick={() => {
                  setNotice(null);
                  setError(null);
                  setOpenId(invoice.id);
                }}
                className="min-h-11 w-full rounded-ih-button text-left focus-visible:outline-none focus-visible:shadow-ih-focus"
              >
                <span className="flex items-baseline justify-between gap-4">
                  <span className="font-ih-display text-base font-semibold leading-snug text-ih-fg-1">
                    {invoiceTitle(invoice, strings)}
                  </span>
                  <span className="shrink-0 text-right font-semibold text-ih-fg-1">
                    <HubUiProvider messages={hubMessagesFor(language)}>
                      <InvoiceAmountCell invoice={invoice} currency={invoice.currency} locale={locale} />
                    </HubUiProvider>
                  </span>
                </span>
                <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ih-fg-3">
                  <HubUiProvider messages={hubMessagesFor(language)}>
                    <InvoiceStatusCell
                      invoice={{
                        status: invoice.status as 'draft' | 'sent' | 'paid' | 'partial' | 'void',
                        paymentMethod: null,
                      }}
                    />
                  </HubUiProvider>
                  <span>
                    {[
                      invoice.clientName,
                      invoice.dueDate === null ? null : `${strings.invoiceDue} ${dayLabel(invoice.dueDate.slice(0, 10), locale)}`,
                    ]
                      .filter((part): part is string => part !== null && part.length > 0)
                      .join(' · ')}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}

import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useState } from 'react';
import { HubUiProvider, InvoiceAmountCell, InvoiceStatusCell, remainingCents } from '@inspectorhub/hub-ui';
import { HubError, type HubApi, type InvoiceSummary } from '../hub/api';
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
 * Invoices, read-only: who owes what, the charges behind it, and the two
 * payment actions the web app offers — send the payment request (the client
 * is emailed the link) and share that link. The status and amount cells
 * are the shared hub cells (@inspectorhub/hub-ui), so a partly paid
 * invoice states what is still owed the same way as on the web. No card
 * details are ever entered here; the client pays on the payment page.
 * Creating, editing, marking paid, voiding and recording payments stay in
 * the web app.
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

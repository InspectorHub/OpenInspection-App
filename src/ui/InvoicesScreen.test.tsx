// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HubError, type HubDetail, type InvoiceSummary } from '../hub/api';
import { InvoicesScreen, type InvoicesApi } from './InvoicesScreen';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

function invoice(overrides: Partial<InvoiceSummary> = {}): InvoiceSummary {
  return {
    id: 'inv-1',
    inspectionId: 'insp-1',
    invoiceNumber: 1042,
    clientName: 'Jane Doe',
    clientEmail: 'jane@example.test',
    amountCents: 45000,
    amountPaidCents: 10000,
    lineItems: [{ description: 'Home inspection', amountCents: 45000 }],
    dueDate: '2026-12-24',
    notes: null,
    sentAt: '2026-12-17T10:00:00.000Z',
    paidAt: null,
    createdAt: '2026-12-17T09:00:00.000Z',
    status: 'partial',
    currency: 'USD',
    ...overrides,
  };
}

function fakeApi(overrides: Partial<InvoicesApi> = {}): InvoicesApi {
  return {
    listInvoices: vi.fn(() =>
      Promise.resolve([
        invoice(),
        invoice({ id: 'inv-2', invoiceNumber: 1043, status: 'paid', amountPaidCents: 45000, paidAt: '2026-12-16T10:00:00.000Z' }),
      ]),
    ),
    getDetail: vi.fn(() =>
      Promise.resolve({
        id: 'insp-1',
        address: '123 Main St',
        clientName: 'Jane Doe',
        clientEmail: 'jane@example.test',
        clientPhone: null,
        status: 'completed',
        reportStatus: 'published',
        date: '2026-12-17',
        inspectorName: 'Ivy Inspector',
        inspectorId: 'user-ivy',
        invoice: {
          id: 'inv-1',
          status: 'partial',
          amountCents: 45000,
          amountPaidCents: 10000,
          currency: 'USD',
          payUrl: 'https://example.test/invoice/insp-1?token=secret-token',
          payUrlUnavailable: null,
        },
        services: [{ id: 'line-1', name: 'Home inspection' }],
        paymentStatus: 'partial',
        paymentRequired: true,
        agreementRequired: true,
        agreementSigned: true,
        publishReady: true,
        publishBlockingCount: 0,
        reports: [],
      } satisfies HubDetail),
    ),
    requestPayment: vi.fn(() => Promise.resolve({ status: 'sent', amountCents: 35000 })),
    getFinanceContext: vi.fn(() => Promise.resolve({ companyTimeZone: 'America/New_York', canManageFinance: true })),
    listInvoicePayments: vi.fn(() =>
      Promise.resolve([
        {
          id: 'pay-1', kind: 'balance' as const, amountCents: 10000, method: 'check' as const, provider: null,
          note: 'Check 4471', occurredAt: '2026-12-16T05:00:00.000Z',
          recordedBy: 'user-ivy', recordedByName: 'Ivy Inspector', refundsId: null,
        },
      ]),
    ),
    recordInvoicePayment: vi.fn(() =>
      Promise.resolve({
        id: 'pay-2', kind: 'balance' as const, amountCents: 35000, method: 'cash' as const, provider: null,
        note: null, occurredAt: '2026-12-17T05:00:00.000Z',
        recordedBy: 'user-ivy', recordedByName: null, refundsId: null,
      }),
    ),
    correctInvoicePayment: vi.fn(() =>
      Promise.resolve({
        id: 'pay-3', kind: 'refund' as const, amountCents: 9000, method: 'check' as const, provider: null,
        note: 'Correction: decimal typo', occurredAt: '2026-12-16T05:00:00.000Z',
        recordedBy: 'user-ivy', recordedByName: null, refundsId: 'pay-1',
      }),
    ),
    ...overrides,
  };
}

describe('InvoicesScreen', () => {
  it('lists invoices with status and total, and filters by status', async () => {
    const user = userEvent.setup();
    render(<InvoicesScreen network={onlineNetwork} api={fakeApi()} onBack={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(await screen.findByText('Invoice 1042')).toBeInTheDocument();
    expect(screen.getByText('partial')).toBeInTheDocument();
    expect(screen.getAllByText(/Jane Doe/).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Paid' }));
    expect(screen.queryByText('Invoice 1042')).toBeNull();
    expect(screen.getByText('Invoice 1043')).toBeInTheDocument();
  });

  it('shows the balance and charges, shares the payment link, and sends a request after confirmation', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    const share = vi.fn(() => Promise.resolve('copied' as const));
    render(<InvoicesScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} share={share} />);
    await user.click(await screen.findByRole('button', { name: /Invoice 1042/ }));
    expect(await screen.findByText('Still owed')).toBeInTheDocument();
    expect(screen.getByText('$350.00')).toBeInTheDocument();
    expect(screen.getByText('Home inspection')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Share payment link' }));
    await waitFor(() => expect(share).toHaveBeenCalledWith('https://example.test/invoice/insp-1?token=secret-token', 'Share payment link'));
    expect(await screen.findByText('Payment link copied.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send payment request' }));
    expect(api.requestPayment).not.toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveAccessibleName('Send a payment request?');
    const confirms = screen.getAllByRole('button', { name: 'Send payment request' });
    await user.click(confirms[confirms.length - 1] as HTMLElement);
    await waitFor(() => expect(api.requestPayment).toHaveBeenCalledWith('insp-1'));
    expect(await screen.findByText(/Payment request sent/)).toBeInTheDocument();
  });

  it('offers no payment request on a paid invoice, but the ledger stays open', async () => {
    const user = userEvent.setup();
    render(<InvoicesScreen network={onlineNetwork} api={fakeApi()} onBack={vi.fn()} onOpenDetail={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Invoice 1043/ }));
    expect(await screen.findByText('Paid', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send payment request' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Share payment link' })).toBeNull();
    // Which payments arrived is the dispute question, and a paid invoice is
    // where it gets asked — the web app offers the ledger there too.
    expect(screen.getByRole('button', { name: 'Payments' })).toBeInTheDocument();
  });

  it('records cash taken on site through the shared payments dialog', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<InvoicesScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Invoice 1042/ }));
    await user.click(await screen.findByRole('button', { name: 'Payments' }));

    // The ledger row already recorded, and what is still owed against it.
    expect(await screen.findByText('Check 4471')).toBeInTheDocument();
    expect(screen.getByText('Recorded by Ivy Inspector')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Amount'), '350');
    await user.type(screen.getByPlaceholderText('Check number, reference…'), 'Cash at the door');
    await user.click(screen.getByRole('button', { name: 'Record payment' }));

    await waitFor(() => expect(api.recordInvoicePayment).toHaveBeenCalledTimes(1));
    const [invoiceId, input] = (api.recordInvoicePayment as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { amountCents: number; method: string; occurredAt: string; note: string | null; allowOverpayment: boolean },
    ];
    expect(invoiceId).toBe('inv-1');
    expect(input.amountCents).toBe(35000);
    expect(input.method).toBe('cash');
    expect(input.note).toBe('Cash at the door');
    expect(input.allowOverpayment).toBe(false);
    // The picked day is dated at midnight in the COMPANY's zone
    // (America/New_York), whatever zone this machine sits in.
    expect(input.occurredAt.endsWith('T05:00:00.000Z') || input.occurredAt.endsWith('T04:00:00.000Z')).toBe(true);
    expect(await screen.findByText('Payment recorded.')).toBeInTheDocument();
  });

  it('asks before recording more than the balance, then records it on confirm', async () => {
    const user = userEvent.setup();
    const record = vi
      .fn()
      .mockRejectedValueOnce(new HubError('refused', 422, 'overpayment_unconfirmed'))
      .mockResolvedValue({
        id: 'pay-2', kind: 'balance', amountCents: 40000, method: 'cash', provider: null,
        note: null, occurredAt: '2026-12-17T05:00:00.000Z',
        recordedBy: 'user-ivy', recordedByName: null, refundsId: null,
      });
    const api = fakeApi({ recordInvoicePayment: record });
    render(<InvoicesScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Invoice 1042/ }));
    await user.click(await screen.findByRole('button', { name: 'Payments' }));
    await screen.findByText('Record a payment');
    await user.type(screen.getByLabelText('Amount'), '400');
    await user.click(screen.getByRole('button', { name: 'Record payment' }));

    // The confirm lives in the shared payments dialog itself now: the
    // refusal is worded in the app's language and the dialog offers to
    // record it anyway, with no second host dialog on top.
    expect(await screen.findByText(/more than what is still owed/i)).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(record).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Record it anyway' }));
    await waitFor(() => expect(record).toHaveBeenCalledTimes(2));
    expect(record.mock.calls[1]?.[1]).toMatchObject({ amountCents: 40000, allowOverpayment: true });
    expect(await screen.findByText('Payment recorded.')).toBeInTheDocument();
  });

  it('corrects a mistyped payment from the ledger', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<InvoicesScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Invoice 1042/ }));
    await user.click(await screen.findByRole('button', { name: 'Payments' }));
    await user.click(await screen.findByRole('button', { name: 'Correct' }));
    await user.type(screen.getByLabelText('Corrected amount'), '10');
    await user.type(screen.getByPlaceholderText('Decimal typo'), 'Decimal typo');
    await user.click(screen.getByRole('button', { name: 'Save correction' }));
    await waitFor(() =>
      expect(api.correctInvoicePayment).toHaveBeenCalledWith('inv-1', 'pay-1', {
        correctedAmountCents: 1000,
        reason: 'Decimal typo',
      }),
    );
    expect(await screen.findByText('Correction recorded.')).toBeInTheDocument();
  });

  it('refuses to open the payments dialog offline, and for a role without finance', async () => {
    const user = userEvent.setup();
    const offline = { online: () => Promise.resolve(false), onChange: () => () => undefined };
    const api = fakeApi();
    render(<InvoicesScreen api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} network={offline} />);
    await user.click(await screen.findByRole('button', { name: /Invoice 1042/ }));
    await user.click(await screen.findByRole('button', { name: 'Payments' }));
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
    expect(api.listInvoicePayments).not.toHaveBeenCalled();
    cleanup();

    const refused = fakeApi({
      getFinanceContext: vi.fn(() => Promise.resolve({ companyTimeZone: 'America/New_York', canManageFinance: false })),
    });
    render(<InvoicesScreen network={onlineNetwork} api={refused} onBack={vi.fn()} onOpenDetail={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Invoice 1042/ }));
    await user.click(await screen.findByRole('button', { name: 'Payments' }));
    expect(await screen.findByText(/not available for your role/)).toBeInTheDocument();
    expect(screen.queryByText('Record a payment')).toBeNull();
  });

  it('says invoices are not available when the server refuses the list', async () => {
    const api = fakeApi({ listInvoices: vi.fn(() => Promise.reject(new HubError('refused', 403))) });
    render(<InvoicesScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(await screen.findByText(/not available for your role/)).toBeInTheDocument();
  });
});

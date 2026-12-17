// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HubError, type HubApi, type InvoiceSummary } from '../hub/api';
import { InvoicesScreen } from './InvoicesScreen';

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

function fakeApi(overrides: Partial<HubApi> = {}): HubApi {
  return {
    listInvoices: vi.fn(() =>
      Promise.resolve([
        invoice(),
        invoice({ id: 'inv-2', invoiceNumber: 1043, status: 'paid', amountPaidCents: 45000, paidAt: '2026-12-16T10:00:00.000Z' }),
      ]),
    ),
    getDetail: vi.fn(() =>
      Promise.resolve({
        invoice: {
          id: 'inv-1',
          status: 'partial',
          amountCents: 45000,
          amountPaidCents: 10000,
          currency: 'USD',
          payUrl: 'https://example.test/invoice/insp-1?token=secret-token',
          payUrlUnavailable: null,
        },
      }),
    ),
    requestPayment: vi.fn(() => Promise.resolve({ status: 'sent', amountCents: 35000 })),
    ...overrides,
  } as unknown as HubApi;
}

describe('InvoicesScreen', () => {
  it('lists invoices with status and total, and filters by status', async () => {
    const user = userEvent.setup();
    render(<InvoicesScreen api={fakeApi()} onBack={vi.fn()} onOpenDetail={vi.fn()} />);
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
    render(<InvoicesScreen api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} share={share} />);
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

  it('offers no payment actions on a paid invoice', async () => {
    const user = userEvent.setup();
    render(<InvoicesScreen api={fakeApi()} onBack={vi.fn()} onOpenDetail={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: /Invoice 1043/ }));
    expect(await screen.findByText('Paid', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send payment request' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Share payment link' })).toBeNull();
  });

  it('says invoices are not available when the server refuses the list', async () => {
    const api = fakeApi({ listInvoices: vi.fn(() => Promise.reject(new HubError('refused', 403))) });
    render(<InvoicesScreen api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} />);
    expect(await screen.findByText(/not available for your role/)).toBeInTheDocument();
  });
});

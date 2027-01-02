// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HubDetail } from '../hub/api';
import { createMemoryHubReadCache } from '../hub/cache';
import { InspectionDetail, type InspectionDetailApi } from './InspectionDetail';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

const ORIGIN = 'https://example.test';

function detail(overrides: Partial<HubDetail> = {}): HubDetail {
  return {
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
    invoice: null,
    services: [{ id: 'line-1', name: 'Home inspection' }],
    paymentStatus: 'unpaid',
    paymentRequired: true,
    agreementRequired: true,
    agreementSigned: false,
    publishReady: true,
    publishBlockingCount: 0,
    reports: [],
    ...overrides,
  };
}

function fakeApi(overrides: Partial<InspectionDetailApi> = {}): InspectionDetailApi {
  return {
    getDetail: vi.fn(() => Promise.resolve(detail())),
    listRecipients: vi.fn(() =>
      Promise.resolve([
        { contactId: 'c1', name: 'Jane Doe', role: 'client' as const, roleKey: 'client', email: 'jane@example.test', phone: '+15551234567' },
        { contactId: 'c2', name: 'Andy Agent', role: 'agent_buyer' as const, roleKey: 'buyer_agent', email: null, phone: '+15557654321' },
      ]),
    ),
    listDeliveries: vi.fn(() =>
      Promise.resolve([
        { id: 'd1', channel: 'email', recipient: 'jane@example.test', status: 'sent', roleLabel: 'Client', sendAt: 1000, deliveredAt: 2000 },
      ]),
    ),
    publish: vi.fn(() => Promise.resolve()),
    retract: vi.fn(() => Promise.resolve()),
    sendReport: vi.fn(() => Promise.resolve({ sentTo: ['jane@example.test'], skipped: [] })),
    sendSms: vi.fn(() =>
      Promise.resolve({
        sentTo: ['+15551234567'],
        skipped: [{ recipient: 'c2', reason: 'no sms consent', outcome: 'skipped' as const }],
      }),
    ),
    listInspectors: vi.fn(() => Promise.resolve([])),
    reassign: vi.fn(() => Promise.resolve()),
    requestPayment: vi.fn(() => Promise.resolve({ status: 'sent', amountCents: null })),
    getAgreement: vi.fn(() => Promise.resolve(null)),
    signAgreement: vi.fn(() => Promise.resolve({ alreadySigned: false })),
    ...overrides,
  };
}

function renderDetail(api: InspectionDetailApi, role = 'inspector') {
  return render(
    <InspectionDetail network={onlineNetwork} api={api} cache={createMemoryHubReadCache()} origin={ORIGIN} inspectionId="insp-1" role={role} onBack={vi.fn()} onOpenEditor={vi.fn()} />,
  );
}

describe('InspectionDetail', () => {
  it('shows status, gates and delivery records', async () => {
    renderDetail(fakeApi());
    expect(await screen.findByText('123 Main St')).toBeInTheDocument();
    expect(screen.getByText('Waiting for signature')).toBeInTheDocument();
    expect(screen.getByText('Unpaid')).toBeInTheDocument();
    expect(screen.getByText('Published')).toBeInTheDocument();
    expect(await screen.findByText(/Email · Sent · Client/)).toBeInTheDocument();
  });

  it('sends the report to the ticked email recipients only', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    renderDetail(api);
    await user.click(await screen.findByRole('button', { name: 'Send report by email' }));
    // The shared dialog pre-ticks the client; Andy has no email, so his
    // box is shown disabled with the reason.
    expect(screen.getByRole('checkbox', { name: /Jane Doe/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Andy Agent/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sendReport).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.sendReport).mock.calls[0]?.[1].map((r) => r.contactId)).toEqual(['c1']);
    expect(await screen.findByText('Sent to 1 recipient.')).toBeInTheDocument();
  });

  it('sends a text to phone recipients and reports who could not be reached', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    renderDetail(api);
    await user.click(await screen.findByRole('button', { name: 'Send a text message' }));
    // Nobody is pre-ticked for a text; tick both phone recipients.
    await user.click(screen.getByRole('checkbox', { name: /Jane Doe/ }));
    await user.click(screen.getByRole('checkbox', { name: /Andy Agent/ }));
    await user.click(screen.getByRole('button', { name: 'Send text' }));
    await waitFor(() => expect(api.sendSms).toHaveBeenCalledTimes(1));
    // The shared result view names who was not reached and why.
    expect((await screen.findAllByText('Reached 1 of 2.')).length).toBeGreaterThan(0);
    expect(screen.getByText('Not reached')).toBeInTheDocument();
  });

  it('retracts only after confirmation', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    renderDetail(api);
    await user.click(await screen.findByRole('button', { name: 'Retract report' }));
    expect(api.retract).not.toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveAccessibleName('Retract this report?');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.retract).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Retract report' }));
    // The dialog's own confirm carries the same words as the opener.
    const confirms = screen.getAllByRole('button', { name: 'Retract report' });
    await user.click(confirms[confirms.length - 1] as HTMLElement);
    await waitFor(() => expect(api.retract).toHaveBeenCalledWith('insp-1'));
  });

  it('blocks publishing while the readiness check has blockers, and hides publish from staff', async () => {
    const api = fakeApi({
      getDetail: vi.fn(() => Promise.resolve(detail({ reportStatus: 'in_progress', publishReady: false, publishBlockingCount: 1 }))),
    });
    renderDetail(api);
    expect(await screen.findByText('1 item must be finished before publishing.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish report' })).toBeDisabled();
    cleanup();
    renderDetail(api, 'staff');
    await screen.findByText('123 Main St');
    expect(screen.queryByRole('button', { name: 'Publish report' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retract report' })).toBeNull();
  });
  it('reassigns the inspector from the detail page, keeping the booked day', async () => {
    const user = userEvent.setup();
    const reassign = vi.fn(() => Promise.resolve());
    const api = fakeApi({
      listInspectors: vi.fn(() =>
        Promise.resolve([
          { id: 'user-ivy', email: 'ivy@example.test', role: 'inspector' },
          { id: 'user-max', email: 'max@example.test', role: 'inspector' },
        ]),
      ),
      reassign,
    });
    renderDetail(api);
    await user.click(await screen.findByRole('button', { name: 'Reassign' }));
    const picker = await screen.findByLabelText('Inspector');
    expect(picker).toHaveValue('user-ivy');
    await user.selectOptions(picker, 'user-max');
    await user.click(screen.getByRole('button', { name: 'Save inspector' }));
    await waitFor(() => expect(reassign).toHaveBeenCalledWith('insp-1', new Date(2026, 11, 17, 9, 0).getTime(), 'user-max'));
    expect(await screen.findByText('Inspector updated.')).toBeInTheDocument();
  });

  it('sends a payment request and shares the payment link when the hub carries one', async () => {
    const user = userEvent.setup();
    const requestPayment = vi.fn(() => Promise.resolve({ status: 'sent', amountCents: 45000 }));
    const api = fakeApi({
      getDetail: vi.fn(() =>
        Promise.resolve(
          detail({
            invoice: {
              id: 'inv-1',
              status: 'sent',
              amountCents: 45000,
              amountPaidCents: 0,
              currency: 'USD',
              payUrl: 'https://example.test/invoice/insp-1?token=secret-token',
              payUrlUnavailable: null,
            },
          }),
        ),
      ),
      requestPayment,
    });
    const share = vi.fn(() => Promise.resolve('copied' as const));
    render(
      <InspectionDetail network={onlineNetwork} api={api} cache={createMemoryHubReadCache()} origin={ORIGIN} inspectionId="insp-1" role="inspector" onBack={vi.fn()} share={share} />,
    );
    await user.click(await screen.findByRole('button', { name: 'Share payment link' }));
    await waitFor(() => expect(share).toHaveBeenCalledWith('https://example.test/invoice/insp-1?token=secret-token', 'Share payment link'));
    await user.click(screen.getByRole('button', { name: 'Send payment request' }));
    const confirms = screen.getAllByRole('button', { name: 'Send payment request' });
    await user.click(confirms[confirms.length - 1] as HTMLElement);
    await waitFor(() => expect(requestPayment).toHaveBeenCalledWith('insp-1'));
    expect(await screen.findByText(/Payment request sent/)).toBeInTheDocument();
  });

  it('offers on-site agreement signing until the agreement is signed', async () => {
    const user = userEvent.setup();
    const getAgreement = vi.fn(() =>
      Promise.resolve({
        name: 'Standard Agreement',
        content: '<p>Terms</p>',
        signers: [{ id: 's1', name: 'Jane Doe', email: 'jane@example.test', role: 'client', status: 'sent' }],
        disclosure: null,
      }),
    );
    renderDetail(fakeApi({ getAgreement }));
    await user.click(await screen.findByRole('button', { name: 'Sign agreement on site' }));
    expect(await screen.findByText('Sign the agreement on site')).toBeInTheDocument();
    expect(getAgreement).toHaveBeenCalledWith('insp-1');
    cleanup();
    renderDetail(fakeApi({ getDetail: vi.fn(() => Promise.resolve(detail({ agreementSigned: true }))) }));
    await screen.findByText('123 Main St');
    expect(screen.queryByRole('button', { name: 'Sign agreement on site' })).toBeNull();
  });
});

describe('InspectionDetail stale loads', () => {
  it('switching inspection mid-flight never paints the previous inspection', async () => {
    let resolveFirst: ((value: HubDetail) => void) | undefined;
    const api = fakeApi({
      getDetail: vi.fn((inspectionId: string) =>
        inspectionId === 'insp-1'
          ? new Promise<HubDetail>((resolve) => {
              resolveFirst = resolve;
            })
          : Promise.resolve(detail({ id: 'insp-2', address: '9 Pine St' })),
      ),
    });
    const view = (inspectionId: string) => (
      <InspectionDetail
        network={onlineNetwork}
        api={api}
        cache={createMemoryHubReadCache()}
        origin={ORIGIN}
        inspectionId={inspectionId}
        role="inspector"
        onBack={vi.fn()}
        onOpenEditor={vi.fn()}
      />
    );
    const { rerender } = render(view('insp-1'));
    // The load captures its cache scope before asking the server; wait
    // until the first request is actually in flight, then switch.
    await waitFor(() => expect(api.getDetail).toHaveBeenCalledWith('insp-1'));
    rerender(view('insp-2'));
    expect(await screen.findByText('9 Pine St')).toBeInTheDocument();
    if (resolveFirst === undefined) throw new Error('the first detail load never started');
    await act(async () => resolveFirst?.(detail()));
    expect(screen.getByText('9 Pine St')).toBeInTheDocument();
    expect(screen.queryByText('123 Main St')).toBeNull();
  });

  it('a send finishing after switching inspection shows no success on the new page', async () => {
    const user = userEvent.setup();
    let resolveSend: ((value: { sentTo: string[]; skipped: never[] }) => void) | undefined;
    const api = fakeApi({
      getDetail: vi.fn((inspectionId: string) =>
        Promise.resolve(inspectionId === 'insp-1' ? detail() : detail({ id: 'insp-2', address: '9 Pine St' })),
      ),
      sendReport: vi.fn(
        () =>
          new Promise<{ sentTo: string[]; skipped: never[] }>((resolve) => {
            resolveSend = resolve;
          }),
      ),
    });
    const view = (inspectionId: string) => (
      <InspectionDetail
        network={onlineNetwork}
        api={api}
        cache={createMemoryHubReadCache()}
        origin={ORIGIN}
        inspectionId={inspectionId}
        role="inspector"
        onBack={vi.fn()}
        onOpenEditor={vi.fn()}
      />
    );
    const { rerender } = render(view('insp-1'));
    await user.click(await screen.findByRole('button', { name: 'Send report by email' }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(api.sendReport).toHaveBeenCalledTimes(1));
    rerender(view('insp-2'));
    expect(await screen.findByText('9 Pine St')).toBeInTheDocument();
    if (resolveSend === undefined) throw new Error('the send never started');
    await act(async () => resolveSend?.({ sentTo: ['jane@example.test'], skipped: [] }));
    expect(screen.getByText('9 Pine St')).toBeInTheDocument();
    expect(screen.queryByText('Sent to 1 recipient.')).toBeNull();
  });
});

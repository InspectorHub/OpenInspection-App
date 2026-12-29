// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HubApi } from '../hub/api';
import { CreateInspection } from './CreateInspection';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

function fakeApi(overrides: Partial<HubApi> = {}): HubApi {
  return {
    listTemplates: vi.fn(() =>
      Promise.resolve([
        { id: 't1', name: 'Standard home', retired: false },
        { id: 't2', name: 'Retired one', retired: true },
      ]),
    ),
    listServices: vi.fn(() => Promise.resolve([{ id: 's1', name: 'Radon test', priceCents: null }])),
    searchContacts: vi.fn(() => Promise.resolve([{ id: 'c1', name: 'Jane Doe', email: 'jane@example.test', phone: null }])),
    createInspection: vi.fn(() => Promise.resolve({ id: 'insp-new' })),
    ...overrides,
  } as unknown as HubApi;
}

describe('CreateInspection', () => {
  it('books through the four steps and reports the new inspection', async () => {
    const api = fakeApi();
    const onCreated = vi.fn();
    const user = userEvent.setup();
    render(<CreateInspection network={onlineNetwork} api={api} onBack={vi.fn()} onCreated={onCreated} now={() => new Date(2026, 11, 17).getTime()} />);

    const address = await screen.findByLabelText('Property address');
    // A retired template is not offered.
    expect(screen.queryByRole('option', { name: 'Retired one' })).toBeNull();
    await user.type(address, '123 Main St');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await user.type(screen.getByLabelText('Find an existing customer'), 'Jane');
    await user.click(await screen.findByRole('button', { name: /Jane Doe/ }));
    expect(screen.getByLabelText('Customer name')).toHaveValue('Jane Doe');
    expect(screen.getByLabelText('Customer email (optional)')).toHaveValue('jane@example.test');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await user.click(screen.getByRole('checkbox', { name: /Radon test/ }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByText('123 Main St')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create inspection' }));
    expect(onCreated).toHaveBeenCalledWith('insp-new');
    expect(api.createInspection).toHaveBeenCalledWith(
      expect.objectContaining({
        propertyAddress: '123 Main St',
        templateId: 't1',
        clientName: 'Jane Doe',
        clientEmail: 'jane@example.test',
        serviceIds: ['s1'],
      }),
    );
  });

  it('stops at each step until the required fields are right', async () => {
    const user = userEvent.setup();
    render(<CreateInspection network={onlineNetwork} api={fakeApi()} onBack={vi.fn()} onCreated={vi.fn()} />);
    await screen.findByLabelText('Property address');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/at least 5 characters/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Property address'), '123 Main St');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Enter the customer name.')).toBeInTheDocument();
  });

  it('refuses clearly while offline and creates nothing', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    const network = { online: () => Promise.resolve(false), onChange: () => () => undefined };
    render(<CreateInspection api={api} onBack={vi.fn()} onCreated={vi.fn()} network={network} />);
    expect(await screen.findByText(/You are offline\. Booking/)).toBeInTheDocument();
    await user.type(await screen.findByLabelText('Property address'), '123 Main St');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(screen.getByLabelText('Customer name'), 'Jane Doe');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.click(screen.getByRole('button', { name: 'Create inspection' }));
    expect(api.createInspection).not.toHaveBeenCalled();
  });
});

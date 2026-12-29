// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HubError, type HubApi } from '../hub/api';
import { ContactsScreen } from './ContactsScreen';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

function fakeApi(overrides: Partial<HubApi> = {}): HubApi {
  return {
    listContacts: vi.fn((query: string) =>
      Promise.resolve(
        [
          { id: 'c1', type: 'client', name: 'Jane Doe', email: 'jane@example.test', phone: '555-0100', agency: null, inspectionCount: 2 },
          { id: 'c2', type: 'agent', name: 'Sam Agent', email: 'sam@example.test', phone: null, agency: 'Sunrise Realty', inspectionCount: 5 },
        ].filter((contact) => contact.name.toLowerCase().includes(query.toLowerCase())),
      ),
    ),
    getContact: vi.fn(() =>
      Promise.resolve({
        contact: { id: 'c1', type: 'client', name: 'Jane Doe', email: 'jane@example.test', phone: '555-0100', agency: null, inspectionCount: 2, notes: 'Gate code on file.', locale: 'es-419' },
        inspections: [{ id: 'i1', address: '1 Main St', date: '2026-12-17', status: 'scheduled' }],
        inspectionCount: 2,
      }),
    ),
    createContact: vi.fn(() => Promise.resolve({ id: 'c1' })),
    updateContact: vi.fn(() => Promise.resolve()),
    ...overrides,
  } as unknown as HubApi;
}

describe('ContactsScreen', () => {
  it('searches, opens a contact, and hands over to messages and inspections', async () => {
    const onMessage = vi.fn();
    const onOpenDetail = vi.fn();
    const user = userEvent.setup();
    render(<ContactsScreen network={onlineNetwork} api={fakeApi()} onBack={vi.fn()} onOpenDetail={onOpenDetail} onMessage={onMessage} />);
    expect(await screen.findByRole('button', { name: 'Jane Doe' })).toBeInTheDocument();
    expect(screen.getByText(/Agent · Sunrise Realty/)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Search contacts'), 'jane');
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Sam Agent' })).toBeNull());

    await user.click(screen.getByRole('button', { name: 'Jane Doe' }));
    expect(await screen.findByRole('heading', { name: 'Jane Doe' })).toBeInTheDocument();
    expect(screen.getByText('Gate code on file.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Message' }));
    expect(onMessage).toHaveBeenCalledWith('c1');
    await user.click(screen.getByRole('button', { name: 'Details: 1 Main St' }));
    expect(onOpenDetail).toHaveBeenCalledWith('i1');
  });

  it('adds a contact through the shared dialog and opens the new record', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(<ContactsScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} onMessage={vi.fn()} />);
    await screen.findByRole('button', { name: 'Jane Doe' });

    await user.click(screen.getByRole('button', { name: 'Add Contact' }));
    await user.type(await screen.findByLabelText('Full Name *'), 'New Person');
    await user.type(screen.getByLabelText('Email'), 'new@example.test');
    await user.selectOptions(screen.getByLabelText('Type'), 'agent');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await vi.waitFor(() =>
      expect(api.createContact).toHaveBeenCalledWith({
        type: 'agent',
        name: 'New Person',
        email: 'new@example.test',
        phone: null,
        agency: null,
        locale: null,
      }),
    );
    expect(await screen.findByRole('heading', { name: 'Jane Doe' })).toBeInTheDocument();
  });

  it('edits a contact, keeping the stated language the detail carried', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(<ContactsScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} onMessage={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Jane Doe' }));
    await screen.findByRole('heading', { name: 'Jane Doe' });

    await user.click(screen.getByRole('button', { name: 'Edit contact' }));
    const name = await screen.findByLabelText('Full Name *');
    expect(name).toHaveValue('Jane Doe');
    expect(screen.getByLabelText('Preferred language')).toHaveValue('es-419');
    await user.clear(screen.getByLabelText('Phone'));
    await user.type(screen.getByLabelText('Phone'), '555-0199');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await vi.waitFor(() =>
      expect(api.updateContact).toHaveBeenCalledWith('c1', {
        type: 'client',
        name: 'Jane Doe',
        email: 'jane@example.test',
        phone: '555-0199',
        agency: null,
        locale: 'es-419',
      }),
    );
  });

  it('validates like the web form and words a taken email plainly', async () => {
    const api = fakeApi({ createContact: vi.fn(() => Promise.reject(new HubError('refused', 409))) });
    const user = userEvent.setup();
    render(<ContactsScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} onMessage={vi.fn()} />);
    await screen.findByRole('button', { name: 'Jane Doe' });

    await user.click(screen.getByRole('button', { name: 'Add Contact' }));
    await user.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Name is required')).toBeInTheDocument();
    expect(api.createContact).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText('Full Name *'), 'Copy Cat');
    await user.type(screen.getByLabelText('Email'), 'jane@example.test');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/already uses that email/)).toBeInTheDocument();
  });
});

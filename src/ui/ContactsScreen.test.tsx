// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HubError } from '../hub/api';
import { ContactsScreen, type ContactsApi } from './ContactsScreen';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

function fakeApi(overrides: Partial<ContactsApi> = {}): ContactsApi {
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
  };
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

describe('ContactsScreen stale loads', () => {
  it('a slow contact detail never paints over the contact opened after it', async () => {
    const user = userEvent.setup();
    let resolveFirst: ((value: Awaited<ReturnType<ContactsApi['getContact']>>) => void) | undefined;
    const detailFor = (id: string, name: string) => ({
      contact: { id, type: 'client', name, email: `${id}@example.test`, phone: null, agency: null, inspectionCount: 0, notes: null, locale: null },
      inspections: [],
      inspectionCount: 0,
    });
    const api = fakeApi({
      getContact: vi.fn((contactId: string) =>
        contactId === 'c1'
          ? new Promise<Awaited<ReturnType<ContactsApi['getContact']>>>((resolve) => {
              resolveFirst = resolve;
            })
          : Promise.resolve(detailFor('c2', 'Sam Agent')),
      ),
    });
    render(<ContactsScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} onMessage={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Jane Doe' }));
    await user.click(screen.getByRole('button', { name: /Back/ }));
    await user.click(await screen.findByRole('button', { name: 'Sam Agent' }));
    expect(await screen.findByRole('heading', { name: 'Sam Agent' })).toBeInTheDocument();
    if (resolveFirst === undefined) throw new Error('the first detail load never started');
    await act(async () => resolveFirst?.(detailFor('c1', 'Jane Doe')));
    expect(screen.getByRole('heading', { name: 'Sam Agent' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Jane Doe' })).toBeNull();
  });

  it('a slow search answer never paints over a newer search', async () => {
    const user = userEvent.setup();
    let resolveFirst: ((value: Awaited<ReturnType<ContactsApi['listContacts']>>) => void) | undefined;
    const row = (id: string, name: string) => ({ id, type: 'client', name, email: null, phone: null, agency: null, inspectionCount: 0 });
    const api = fakeApi({
      listContacts: vi.fn((query: string) =>
        query === ''
          ? new Promise<Awaited<ReturnType<ContactsApi['listContacts']>>>((resolve) => {
              resolveFirst = resolve;
            })
          : Promise.resolve([row('c2', 'Sam Agent')]),
      ),
    });
    render(<ContactsScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} onMessage={vi.fn()} />);
    await user.type(screen.getByLabelText('Search contacts'), 'sam');
    expect(await screen.findByRole('button', { name: 'Sam Agent' })).toBeInTheDocument();
    if (resolveFirst === undefined) throw new Error('the initial empty-query search never started');
    await act(async () => resolveFirst?.([row('c1', 'Jane Doe')]));
    expect(screen.getByRole('button', { name: 'Sam Agent' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Jane Doe' })).toBeNull();
  });
});

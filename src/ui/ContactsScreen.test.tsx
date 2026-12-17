// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HubApi } from '../hub/api';
import { ContactsScreen } from './ContactsScreen';

afterEach(cleanup);

function fakeApi(): HubApi {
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
        contact: { id: 'c1', type: 'client', name: 'Jane Doe', email: 'jane@example.test', phone: '555-0100', agency: null, inspectionCount: 2, notes: 'Gate code on file.' },
        inspections: [{ id: 'i1', address: '1 Main St', date: '2026-12-17', status: 'scheduled' }],
        inspectionCount: 2,
      }),
    ),
  } as unknown as HubApi;
}

describe('ContactsScreen', () => {
  it('searches, opens a contact, and hands over to messages and inspections', async () => {
    const onMessage = vi.fn();
    const onOpenDetail = vi.fn();
    const user = userEvent.setup();
    render(<ContactsScreen api={fakeApi()} onBack={vi.fn()} onOpenDetail={onOpenDetail} onMessage={onMessage} />);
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
});

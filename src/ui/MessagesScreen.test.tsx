// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HubError, type HubApi } from '../hub/api';
import { MessagesScreen } from './MessagesScreen';

afterEach(cleanup);

function fakeApi(overrides: Partial<HubApi> = {}): HubApi {
  return {
    listThreads: vi.fn(() =>
      Promise.resolve([
        {
          contactId: 'c1',
          contactName: 'Jane Doe',
          contactEmail: 'jane@example.test',
          lastBody: 'Can we move to Friday?',
          lastFromRole: 'client',
          lastAt: new Date(2026, 11, 17, 10, 0).getTime(),
          unread: 2,
        },
      ]),
    ),
    getThread: vi.fn(() =>
      Promise.resolve({
        contactId: 'c1',
        contactName: 'Jane Doe',
        contactEmail: 'jane@example.test',
        messages: [
          {
            id: 'm1',
            inspectionId: 'i1',
            propertyAddress: '1 Main St',
            fromRole: 'client',
            fromName: 'Jane Doe',
            body: 'Can we move to Friday?',
            createdAt: new Date(2026, 11, 17, 10, 0).getTime(),
            readAt: null,
          },
        ],
      }),
    ),
    sendMessage: vi.fn(() => Promise.resolve()),
    ...overrides,
  } as unknown as HubApi;
}

describe('MessagesScreen', () => {
  it('lists threads with unread counts, opens one and replies', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(<MessagesScreen api={api} />);
    expect(await screen.findByRole('button', { name: /Jane Doe, 2 unread/ })).toBeInTheDocument();
    expect(screen.getByText(/Can we move to Friday\?/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Jane Doe, 2 unread/ }));
    expect(await screen.findByRole('heading', { name: 'Jane Doe' })).toBeInTheDocument();
    expect(screen.getByText('Can we move to Friday?')).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText('Type your message...'), 'Friday works.');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(api.sendMessage).toHaveBeenCalledWith('c1', 'Friday works.');
  });

  it('says plainly when the role cannot use messages', async () => {
    const api = fakeApi({ listThreads: vi.fn(() => Promise.reject(new HubError('refused', 403))) });
    render(<MessagesScreen api={api} />);
    expect(await screen.findByText(/not available for your role/)).toBeInTheDocument();
  });

  it('refuses a reply offline and sends nothing', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(<MessagesScreen api={api} initialContactId="c1" network={{ online: () => Promise.resolve(false), onChange: () => () => undefined }} />);
    expect(await screen.findByRole('heading', { name: 'Jane Doe' })).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText('Type your message...'), 'Hello');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
    expect(api.sendMessage).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HubApi } from '../hub/api';
import { NotificationsScreen } from './NotificationsScreen';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

function fakeApi(overrides: Partial<HubApi> = {}): HubApi {
  return {
    listNotifications: vi.fn(() =>
      Promise.resolve([
        {
          id: 'n1',
          type: 'message',
          title: 'New message from Jane Doe',
          body: 'Can we move to Friday?',
          entityType: 'inspection',
          entityId: 'i1',
          readAt: null,
          createdAt: '2026-12-17T15:00:00.000Z',
        },
        {
          id: 'n2',
          type: 'payment',
          title: 'Payment received',
          body: null,
          entityType: null,
          entityId: null,
          readAt: '2026-12-16T15:00:00.000Z',
          createdAt: '2026-12-16T14:00:00.000Z',
        },
      ]),
    ),
    markNotificationsRead: vi.fn(() => Promise.resolve()),
    markAllNotificationsRead: vi.fn(() => Promise.resolve()),
    ...overrides,
  } as unknown as HubApi;
}

describe('NotificationsScreen', () => {
  it('marks one read and opens its inspection', async () => {
    const api = fakeApi();
    const onOpenDetail = vi.fn();
    const user = userEvent.setup();
    render(<NotificationsScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={onOpenDetail} />);
    expect(await screen.findByText('Unread')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /New message from Jane Doe/ }));
    expect(api.markNotificationsRead).toHaveBeenCalledWith(['n1']);
    expect(onOpenDetail).toHaveBeenCalledWith('i1');
  });

  it('marks all read', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(<NotificationsScreen network={onlineNetwork} api={api} onBack={vi.fn()} onOpenDetail={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Mark all read' }));
    expect(api.markAllNotificationsRead).toHaveBeenCalled();
  });
});

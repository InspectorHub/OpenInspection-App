// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HubError } from '../hub/api';
import { MessagesScreen, type MessagesApi } from './MessagesScreen';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

function fakeApi(overrides: Partial<MessagesApi> = {}): MessagesApi {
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
            attachments: [{ id: 'a1', name: 'floor-plan.pdf', size: 2048, type: 'application/pdf' }],
            createdAt: new Date(2026, 11, 17, 10, 0).getTime(),
            readAt: null,
          },
        ],
      }),
    ),
    sendMessage: vi.fn(() => Promise.resolve()),
    uploadMessageAttachment: vi.fn(() =>
      Promise.resolve({ id: 'a2', key: 't/messages/contact-c1/a2.pdf', name: 'notes.pdf', size: 10, type: 'application/pdf', uploadedAt: 1 }),
    ),
    downloadMessageAttachment: vi.fn(() => Promise.resolve(new Uint8Array([1, 2, 3]))),
    ...overrides,
  };
}

describe('MessagesScreen', () => {
  it('lists threads with unread counts, opens one and replies', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(<MessagesScreen network={onlineNetwork} api={api} />);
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
    render(<MessagesScreen network={onlineNetwork} api={api} />);
    expect(await screen.findByText(/not available for your role/)).toBeInTheDocument();
  });

  it('shows attachments, opens one through the system viewer, and attaches a file', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    const files = {
      writeCacheChunks: vi.fn(async (path: string, chunks: AsyncIterable<Uint8Array>) => {
        for await (const chunk of chunks) void chunk;
        return `file:///cache/${path}`;
      }),
      removeCache: vi.fn(() => Promise.resolve()),
    };
    const sharer = { share: vi.fn(() => Promise.resolve()) };
    render(<MessagesScreen network={onlineNetwork} api={api} initialContactId="c1" files={files} sharer={sharer} />);
    const link = await screen.findByRole('link', { name: /floor-plan\.pdf/ });
    await user.click(link);
    expect(api.downloadMessageAttachment).toHaveBeenCalledWith('c1', 'a1');
    expect(files.writeCacheChunks).toHaveBeenCalledWith('message-attachments/a1-floor-plan.pdf', expect.anything());
    expect(sharer.share).toHaveBeenCalledWith('file:///cache/message-attachments/a1-floor-plan.pdf');
    expect(files.removeCache).toHaveBeenCalledWith('message-attachments/a1-floor-plan.pdf');

    const input = screen.getByLabelText(/attach/i, { selector: 'input' });
    await user.upload(input, new File(['x'], 'notes.pdf', { type: 'application/pdf' }));
    expect(api.uploadMessageAttachment).toHaveBeenCalledWith('c1', expect.any(File));
    expect(api.sendMessage).toHaveBeenCalledWith('c1', 'notes.pdf', [
      expect.objectContaining({ id: 'a2', name: 'notes.pdf' }),
    ]);
  });

  it('refuses an attachment offline and uploads nothing', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(<MessagesScreen api={api} initialContactId="c1" network={{ online: () => Promise.resolve(false), onChange: () => () => undefined }} />);
    expect(await screen.findByRole('heading', { name: 'Jane Doe' })).toBeInTheDocument();
    const input = screen.getByLabelText(/attach/i, { selector: 'input' });
    await user.upload(input, new File(['x'], 'notes.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText(/You are offline/)).toBeInTheDocument();
    expect(api.uploadMessageAttachment).not.toHaveBeenCalled();
    expect(api.sendMessage).not.toHaveBeenCalled();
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

describe('MessagesScreen stale loads', () => {
  it('a slow thread load never paints over the thread opened after it', async () => {
    const user = userEvent.setup();
    let resolveFirst: ((value: Awaited<ReturnType<MessagesApi['getThread']>>) => void) | undefined;
    const thread = (contactId: string, name: string, body: string) => ({
      contactId,
      contactName: name,
      contactEmail: `${contactId}@example.test`,
      messages: [
        {
          id: `m-${contactId}`,
          inspectionId: 'i1',
          propertyAddress: '1 Main St',
          fromRole: 'client' as const,
          fromName: name,
          body,
          attachments: [],
          createdAt: 1,
          readAt: null,
        },
      ],
    });
    const api = fakeApi({
      listThreads: vi.fn(() =>
        Promise.resolve([
          { contactId: 'c1', contactName: 'Jane Doe', contactEmail: 'c1@example.test', lastBody: 'first', lastFromRole: 'client' as const, lastAt: 1, unread: 0 },
          { contactId: 'c2', contactName: 'Sam Agent', contactEmail: 'c2@example.test', lastBody: 'second', lastFromRole: 'client' as const, lastAt: 2, unread: 0 },
        ]),
      ),
      getThread: vi.fn((contactId: string) =>
        contactId === 'c1'
          ? new Promise<Awaited<ReturnType<MessagesApi['getThread']>>>((resolve) => {
              resolveFirst = resolve;
            })
          : Promise.resolve(thread('c2', 'Sam Agent', 'second thread body')),
      ),
    });
    render(<MessagesScreen network={onlineNetwork} api={api} initialContactId="c1" />);
    await user.click(screen.getByRole('button', { name: /Back/ }));
    await user.click(await screen.findByRole('button', { name: /Sam Agent/ }));
    expect(await screen.findByRole('heading', { name: 'Sam Agent' })).toBeInTheDocument();
    expect(screen.getByText('second thread body')).toBeInTheDocument();
    await act(async () => resolveFirst?.(thread('c1', 'Jane Doe', 'first thread body')));
    expect(screen.getByRole('heading', { name: 'Sam Agent' })).toBeInTheDocument();
    expect(screen.queryByText('first thread body')).toBeNull();
  });
});

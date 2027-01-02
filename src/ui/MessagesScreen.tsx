import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useRef, useState } from 'react';
import { HubUiProvider, MessageThread as HubMessageThread } from '@inspectorhub/hub-ui';
import { HubError, type HubApi, type MessageConversation, type MessageThread } from '../hub/api';
import { hubMessagesFor } from '../hub/hub-messages';
import type { Network } from '../platform/network';
import type { Files } from '../platform/files';
import type { Sharer } from '../export/share-package';
import { BackLink, Body, Button, Heading, Notice, Screen } from './kit';
import { fill, useAppearance, useShellStrings } from './shell-strings';
import { useBackHandler } from './use-back-handler';
import { useOnline } from './worklist/useOnline';
import { useStaleGuard } from './use-stale-guard';

export type MessagesApi = Pick<HubApi, 'listThreads' | 'getThread' | 'sendMessage' | 'uploadMessageAttachment' | 'downloadMessageAttachment'>;

export interface MessagesScreenProps {
  api: MessagesApi;
  /** A conversation to open straight away (from a contact), if any. */
  initialContactId?: string | null;
  network: Pick<Network, 'online' | 'onChange'>;
  /** Told after a conversation is read or a reply lands, so unread badges can refresh. */
  onUnreadMayChange?(): void;
  /** Where a downloaded attachment is staged for the system viewer. Without both, opening one says it cannot. */
  files?: Pick<Files, 'writeCacheChunks' | 'removeCache'>;
  sharer?: Sharer;
}

function isRefused(error: unknown): boolean {
  return error instanceof HubError && error.kind === 'refused';
}

/**
 * Conversations with clients and agents: one thread per contact, newest
 * activity first, the same inbox the web app shows. The open thread is
 * the shared hub thread (@inspectorhub/hub-ui), the same bubbles and
 * composer as the web app; this screen supplies the messages, the words
 * and the transport. Reading a thread marks it read on the server; a
 * reply posts into the same thread, and an attachment uploads into the
 * thread then sends as a message carrying it — the same two steps as the
 * web inbox. Online only — a reply or an attachment refuses clearly
 * offline and is never queued. Opening an attachment downloads it and
 * hands it to the system viewer.
 */
export function MessagesScreen({ api, initialContactId = null, network, onUnreadMayChange, files, sharer }: MessagesScreenProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const locale = language === 'es' ? 'es-419' : FORMAT_LOCALE;
  const online = useOnline(network);
  const [threads, setThreads] = useState<MessageThread[] | null>(null);
  const [failed, setFailed] = useState<'refused' | 'failed' | null>(null);
  const [openId, setOpenId] = useState<string | null>(initialContactId);
  const [conversation, setConversation] = useState<MessageConversation | null>(null);
  const [conversationFailed, setConversationFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const { begin: beginThreadsLoad } = useStaleGuard();
  const { begin: beginConversationLoad, invalidate: invalidateConversationLoad } = useStaleGuard();
  const openIdRef = useRef(openId);
  openIdRef.current = openId;

  const loadThreads = useCallback(async () => {
    const current = beginThreadsLoad();
    setFailed(null);
    try {
      const fresh = await api.listThreads();
      if (current()) setThreads(fresh);
    } catch (loadError) {
      if (!current()) return;
      setThreads(null);
      setFailed(isRefused(loadError) ? 'refused' : 'failed');
    }
  }, [api, beginThreadsLoad]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads, reloads]);

  const loadConversation = useCallback(
    async (contactId: string) => {
      const current = beginConversationLoad();
      setConversationFailed(false);
      try {
        const fresh = await api.getThread(contactId);
        if (!current() || openIdRef.current !== contactId) return;
        setConversation(fresh);
        onUnreadMayChange?.();
      } catch {
        if (!current() || openIdRef.current !== contactId) return;
        setConversation(null);
        setConversationFailed(true);
      }
    },
    [api, onUnreadMayChange, beginConversationLoad],
  );

  useEffect(() => {
    if (openId !== null) void loadConversation(openId);
  }, [openId, loadConversation]);

  useBackHandler(() => {
    if (openId === null) return false;
    invalidateConversationLoad();
    setOpenId(null);
    setConversation(null);
    setError(null);
    setReloads((count) => count + 1);
    return true;
  });

  /**
   * The shared thread owns the bubbles and the composer; this host owns
   * the transport. A reply refuses clearly offline and is never queued —
   * throwing keeps the draft in the composer and says the send failed,
   * and the offline notice above it says why.
   */
  async function send(body: string): Promise<void> {
    const contactId = openId;
    if (contactId === null) return;
    if (online === false) {
      setError(strings.actionOffline);
      throw new Error(strings.actionOffline);
    }
    setError(null);
    await api.sendMessage(contactId, body);
    // The person may have switched threads while the reply was in flight:
    // the old thread must not paint over the new one.
    if (openIdRef.current !== contactId) return;
    await loadConversation(contactId);
    onUnreadMayChange?.();
  }

  /**
   * Attach: upload first, then send a message carrying the file. Offline
   * refuses like a reply. Never throws — the shared thread does not catch
   * an attach failure, so the refusal is said here.
   */
  async function attach(file: File): Promise<void> {
    const contactId = openId;
    if (contactId === null) return;
    if (online === false) {
      setError(strings.actionOffline);
      return;
    }
    setError(null);
    try {
      const descriptor = await api.uploadMessageAttachment(contactId, file);
      await api.sendMessage(contactId, descriptor.name, [descriptor]);
    } catch {
      if (openIdRef.current === contactId) setError(strings.attachmentOpenFailed);
      return;
    }
    if (openIdRef.current !== contactId) return;
    await loadConversation(contactId);
    onUnreadMayChange?.();
  }

  /**
   * The shared thread renders an attachment as a link; there is no page to
   * link to in the app, so the click is caught here, the bytes are
   * downloaded through the signed-in API, staged in the cache and handed
   * to the system viewer. The staged copy is removed afterwards.
   */
  async function openAttachment(attachmentId: string): Promise<void> {
    const contactId = openId;
    if (contactId === null) return;
    const attachment = conversation?.messages
      .flatMap((message) => message.attachments)
      .find((entry) => entry.id === attachmentId);
    if (attachment === undefined || files === undefined || sharer === undefined) {
      setError(strings.attachmentOpenFailed);
      return;
    }
    if (online === false) {
      setError(strings.actionOffline);
      return;
    }
    setError(null);
    // The name comes from the server row; only its last segment is used as
    // a file name, so it can never address outside the cache folder.
    const safeName = attachment.name.split(/[\\/]/).pop() || 'attachment';
    const path = `message-attachments/${attachment.id}-${safeName}`;
    try {
      const bytes = await api.downloadMessageAttachment(contactId, attachmentId);
      async function* chunks(): AsyncIterable<Uint8Array> {
        yield bytes;
      }
      const uri = await files.writeCacheChunks(path, chunks());
      try {
        await sharer.share(uri);
      } finally {
        await files.removeCache(path).catch(() => undefined);
      }
    } catch {
      if (openIdRef.current === contactId) setError(strings.attachmentOpenFailed);
    }
  }

  const when = (ms: number): string =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(ms);

  if (openId !== null) {
    const title = conversation?.contactName ?? conversation?.contactEmail ?? strings.messagesTitle;
    return (
      <Screen wide brand={null}>
        <BackLink
          label={strings.backLabel}
          ariaLabel={`${strings.backLabel}: ${strings.messagesTitle}`}
          onClick={() => {
            invalidateConversationLoad();
            setOpenId(null);
            setConversation(null);
            setError(null);
            setReloads((count) => count + 1);
          }}
        />
        <Heading>{title}</Heading>
        {conversation?.contactEmail != null && conversation.contactName !== null && <Body>{conversation.contactEmail}</Body>}
        {error !== null && <Notice tone="bad">{error}</Notice>}
        {conversationFailed ? (
          <>
            <Notice tone="bad">{strings.conversationLoadFailed}</Notice>
            <Button variant="secondary" onClick={() => void loadConversation(openId)}>
              {strings.retry}
            </Button>
          </>
        ) : conversation === null ? (
          <div role="status" aria-busy="true">
            <Body>{strings.conversationLoading}</Body>
          </div>
        ) : (
          <div
            onClickCapture={(event) => {
              const anchor = (event.target as HTMLElement).closest?.('a[href^="#attachment-"]');
              if (anchor === null || anchor === undefined) return;
              event.preventDefault();
              void openAttachment(anchor.getAttribute('href')?.slice('#attachment-'.length) ?? '');
            }}
          >
          <HubUiProvider messages={hubMessagesFor(language)}>
            <HubMessageThread
              messages={conversation.messages.map((message) => ({
                id: message.id,
                // Direction is viewer-relative in the shared thread: staff
                // wrote the outbound side.
                direction: message.fromRole === 'inspector' ? ('out' as const) : ('in' as const),
                contactId: conversation.contactId,
                fromRole: message.fromRole,
                fromName: message.fromName,
                body: message.body,
                attachments: message.attachments,
                createdAt: message.createdAt,
              }))}
              attachmentHref={(attachmentId) => `#attachment-${attachmentId}`}
              onSend={send}
              onAttach={attach}
              showAuthorRole
              emptyTitle={strings.conversationEmpty}
              emptyBody={strings.messagesNote}
              locale={locale}
              timeZone={new Intl.DateTimeFormat(locale).resolvedOptions().timeZone}
            />
          </HubUiProvider>
          </div>
        )}
      </Screen>
    );
  }

  return (
    <Screen wide brand={null}>
      <Heading>{strings.messagesTitle}</Heading>
      <Body>{strings.messagesBody}</Body>
      {failed === 'refused' ? (
        <Notice tone="watch">{strings.messagesRefused}</Notice>
      ) : failed === 'failed' ? (
        <>
          <Notice tone="bad">{strings.messagesLoadFailed}</Notice>
          <Button variant="secondary" onClick={() => setReloads((count) => count + 1)}>
            {strings.retry}
          </Button>
        </>
      ) : threads === null ? (
        <div role="status" aria-busy="true">
          <Body>{strings.messagesLoading}</Body>
        </div>
      ) : threads.length === 0 ? (
        <Body>{strings.messagesEmpty}</Body>
      ) : (
        <ul className="flex flex-col gap-3">
          {threads.map((thread) => {
            const name = thread.contactName ?? thread.contactEmail ?? strings.messagesTitle;
            return (
              <li key={thread.contactId} className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3 shadow-ih-card">
                <button
                  type="button"
                  aria-label={`${name}${thread.unread > 0 ? `, ${thread.unread === 1 ? strings.messagesUnreadOne : fill(strings.messagesUnread, { count: String(thread.unread) })}` : ''}`}
                  onClick={() => {
                    setConversation(null);
                    setOpenId(thread.contactId);
                  }}
                  className="min-h-11 w-full rounded-ih-button text-left focus-visible:outline-none focus-visible:shadow-ih-focus"
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="font-ih-display text-base font-semibold leading-snug text-ih-fg-1">{name}</span>
                    <span className="shrink-0 text-sm text-ih-fg-3">{when(thread.lastAt)}</span>
                  </span>
                  <span className="mt-1 line-clamp-2 block text-sm text-ih-fg-3">
                    {thread.lastFromRole === 'inspector' ? `${strings.youLabel}: ` : ''}
                    {thread.lastBody}
                  </span>
                  {thread.unread > 0 && (
                    <span className="mt-2 inline-block rounded-ih-button bg-ih-primary px-2 py-0.5 text-sm font-bold text-ih-primary-fg">
                      {thread.unread === 1 ? strings.messagesUnreadOne : fill(strings.messagesUnread, { count: String(thread.unread) })}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Body>{strings.messagesNote}</Body>
    </Screen>
  );
}

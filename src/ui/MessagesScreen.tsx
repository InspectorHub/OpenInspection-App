import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useState } from 'react';
import { HubUiProvider, MessageThread as HubMessageThread } from '@inspectorhub/hub-ui';
import { HubError, type HubApi, type MessageConversation, type MessageThread } from '../hub/api';
import { hubMessagesFor } from '../hub/hub-messages';
import type { Network } from '../platform/network';
import { BackLink, Body, Button, Heading, Notice, Screen } from './kit';
import { fill, useAppearance, useShellStrings } from './shell-strings';
import { useBackHandler } from './use-back-handler';
import { useOnline } from './worklist/useOnline';

export interface MessagesScreenProps {
  api: HubApi;
  /** A conversation to open straight away (from a contact), if any. */
  initialContactId?: string | null;
  network?: Pick<Network, 'online' | 'onChange'>;
  /** Told after a conversation is read or a reply lands, so unread badges can refresh. */
  onUnreadMayChange?(): void;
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
 * reply posts into the same thread. Online only — a reply refuses
 * clearly offline and is never queued.
 */
export function MessagesScreen({ api, initialContactId = null, network, onUnreadMayChange }: MessagesScreenProps) {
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

  const loadThreads = useCallback(async () => {
    setFailed(null);
    try {
      setThreads(await api.listThreads());
    } catch (loadError) {
      setThreads(null);
      setFailed(isRefused(loadError) ? 'refused' : 'failed');
    }
  }, [api]);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads, reloads]);

  const loadConversation = useCallback(
    async (contactId: string) => {
      setConversationFailed(false);
      try {
        setConversation(await api.getThread(contactId));
        onUnreadMayChange?.();
      } catch {
        setConversation(null);
        setConversationFailed(true);
      }
    },
    [api, onUnreadMayChange],
  );

  useEffect(() => {
    if (openId !== null) void loadConversation(openId);
  }, [openId, loadConversation]);

  useBackHandler(() => {
    if (openId === null) return false;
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
    if (openId === null) return;
    if (online === false) {
      setError(strings.actionOffline);
      throw new Error(strings.actionOffline);
    }
    setError(null);
    await api.sendMessage(openId, body);
    await loadConversation(openId);
    onUnreadMayChange?.();
  }

  const when = (ms: number): string =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(ms);

  if (openId !== null) {
    const title = conversation?.contactName ?? conversation?.contactEmail ?? strings.messagesTitle;
    return (
      <Screen wide>
        <BackLink
          label={strings.backLabel}
          ariaLabel={`${strings.backLabel}: ${strings.messagesTitle}`}
          onClick={() => {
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
                attachments: [],
                createdAt: message.createdAt,
              }))}
              attachmentHref={() => '#'}
              onSend={send}
              showAuthorRole
              emptyTitle={strings.conversationEmpty}
              emptyBody={strings.messagesNote}
              locale={locale}
              timeZone={new Intl.DateTimeFormat(locale).resolvedOptions().timeZone}
            />
          </HubUiProvider>
        )}
      </Screen>
    );
  }

  return (
    <Screen wide>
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

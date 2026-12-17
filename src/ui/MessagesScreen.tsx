import { FORMAT_LOCALE } from '../platform/format-locale';
import { useCallback, useEffect, useId, useState } from 'react';
import { HubError, type HubApi, type MessageConversation, type MessageThread } from '../hub/api';
import type { Network } from '../platform/network';
import { BackLink, Body, Button, Heading, INPUT_CLASSES, Notice, Screen } from './kit';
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
 * activity first, the same inbox the web app shows. Reading a thread marks
 * it read on the server; a reply posts into the same thread. Online only —
 * a reply refuses clearly offline and is never queued.
 */
export function MessagesScreen({ api, initialContactId = null, network, onUnreadMayChange }: MessagesScreenProps) {
  const strings = useShellStrings();
  const { language } = useAppearance();
  const locale = language === 'es' ? 'es-419' : FORMAT_LOCALE;
  const online = useOnline(network);
  const replyId = useId();
  const [threads, setThreads] = useState<MessageThread[] | null>(null);
  const [failed, setFailed] = useState<'refused' | 'failed' | null>(null);
  const [openId, setOpenId] = useState<string | null>(initialContactId);
  const [conversation, setConversation] = useState<MessageConversation | null>(null);
  const [conversationFailed, setConversationFailed] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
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
    setDraft('');
    setError(null);
    setReloads((count) => count + 1);
    return true;
  });

  async function send(): Promise<void> {
    const body = draft.trim();
    if (openId === null || body.length === 0) return;
    if (online === false) {
      setError(strings.actionOffline);
      return;
    }
    setSending(true);
    setError(null);
    try {
      await api.sendMessage(openId, body);
      setDraft('');
      await loadConversation(openId);
      onUnreadMayChange?.();
    } catch {
      setError(strings.replyFailed);
    } finally {
      setSending(false);
    }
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
            setDraft('');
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
        ) : conversation.messages.length === 0 ? (
          <Body>{strings.conversationEmpty}</Body>
        ) : (
          <ul className="flex flex-col gap-3" aria-label={title}>
            {conversation.messages.map((message) => {
              const mine = message.fromRole === 'inspector';
              return (
                <li
                  key={message.id}
                  className={`max-w-[85%] rounded-ih-card border px-3 py-2 ${
                    mine
                      ? 'self-end border-ih-primary bg-ih-primary-tint text-ih-fg-1'
                      : 'self-start border-ih-border bg-ih-bg-card text-ih-fg-1'
                  }`}
                >
                  <p className="text-sm font-semibold text-ih-fg-2">
                    {mine ? strings.youLabel : (message.fromName ?? title)}
                    <span className="font-normal text-ih-fg-3"> · {when(message.createdAt)}</span>
                  </p>
                  {message.propertyAddress !== null && <p className="text-sm text-ih-fg-3">{message.propertyAddress}</p>}
                  <p className="whitespace-pre-wrap text-base leading-relaxed">{message.body}</p>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex flex-col gap-2">
          <label htmlFor={replyId} className="text-base font-semibold text-ih-fg-1">
            {strings.replyLabel}
          </label>
          <textarea
            id={replyId}
            className={`${INPUT_CLASSES} min-h-24 py-2`}
            value={draft}
            maxLength={5000}
            placeholder={strings.replyPlaceholder}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button busy={sending} disabled={draft.trim().length === 0} onClick={() => void send()}>
            {sending ? strings.replySending : strings.replySend}
          </Button>
        </div>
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

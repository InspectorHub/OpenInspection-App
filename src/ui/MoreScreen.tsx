import type { ReactNode } from 'react';
import { Body, Button, Heading, Screen } from './kit';
import { fill, useShellStrings } from './shell-strings';

export interface MoreScreenProps {
  roleLabel: string;
  origin: string;
  onSettings(): void;
  onContacts(): void;
  onNotifications(): void;
  onInvoices(): void;
  onTrash(): void;
  onAccount(): void;
  /** Unread server notifications, when known. */
  unreadNotifications?: number;
  /** The sign-out control, supplied by the shell so its confirmation contract stays in one place. */
  signOut: ReactNode;
}

/** The More tab: Contacts, Notifications, Invoices, the recycle bin, profile and notification choices, Settings, the account facts, and sign out. */
export function MoreScreen({ roleLabel, origin, onSettings, onContacts, onNotifications, onInvoices, onTrash, onAccount, unreadNotifications = 0, signOut }: MoreScreenProps) {
  const strings = useShellStrings();
  return (
    <Screen wide brand={null}>
      <Heading>{strings.moreTitle}</Heading>
      <div className="flex flex-col gap-3">
        <Button variant="secondary" onClick={onContacts}>
          {strings.contactsTitle}
        </Button>
        <Button variant="secondary" onClick={onNotifications}>
          {strings.notificationsTitle}
          {unreadNotifications > 0
            ? ` — ${unreadNotifications === 1 ? strings.messagesUnreadOne : fill(strings.messagesUnread, { count: String(unreadNotifications) })}`
            : ''}
        </Button>
        <Button variant="secondary" onClick={onInvoices}>
          {strings.invoicesTitle}
        </Button>
        <Button variant="secondary" onClick={onTrash}>
          {strings.trashTitle}
        </Button>
        <Button variant="secondary" onClick={onAccount}>
          {strings.accountTitle}
        </Button>
        <Button variant="secondary" onClick={onSettings}>
          {strings.moreSettings}
        </Button>
      </div>
      <Body>{strings.moreSettingsHint}</Body>
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-base">
        <dt className="text-ih-fg-3">{strings.role}</dt>
        <dd className="text-ih-fg-1">{roleLabel}</dd>
        <dt className="text-ih-fg-3">{strings.server}</dt>
        <dd className="break-all font-ih-mono text-sm text-ih-fg-1">{origin}</dd>
      </dl>
      {signOut}
    </Screen>
  );
}

import type { ReactNode } from 'react';
import { Body, Button, Heading, Screen } from './kit';
import { useShellStrings } from './shell-strings';

/** Messages are not in the app yet; the tab says so plainly and points at where delivery records live. */
export function MessagesScreen() {
  const strings = useShellStrings();
  return (
    <Screen wide>
      <Heading>{strings.messagesTitle}</Heading>
      <Body>{strings.messagesBody}</Body>
      <Body>{strings.messagesNote}</Body>
    </Screen>
  );
}

export interface MoreScreenProps {
  roleLabel: string;
  origin: string;
  onSettings(): void;
  /** The sign-out control, supplied by the shell so its confirmation contract stays in one place. */
  signOut: ReactNode;
}

/** The More tab: Settings, the account facts, and sign out. */
export function MoreScreen({ roleLabel, origin, onSettings, signOut }: MoreScreenProps) {
  const strings = useShellStrings();
  return (
    <Screen wide>
      <Heading>{strings.moreTitle}</Heading>
      <Button variant="secondary" onClick={onSettings}>
        {strings.moreSettings}
      </Button>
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

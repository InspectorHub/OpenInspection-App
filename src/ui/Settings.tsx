import { FORMAT_LOCALE } from '../platform/format-locale';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { AppServices } from '../app/compose';
import { signOutDevice } from '../app/sign-out';
import { clientPolicy, factsFor } from '../app/client-state';
import { useClientState } from '../app/use-client-state';
import type { TimerPort } from '../collab/timers';
import { ClearLocalDataControl } from './ClearLocalDataControl';
import { ConfirmDialog } from './ConfirmDialog';
import { BackLink, Button, Screen } from './kit';
import { useActionLatch } from './latch';
import { messageFor } from './messages';
import { AboutSection } from './settings/AboutSection';
import { AppearanceSection } from './settings/AppearanceSection';
import { DeviceSection } from './settings/DeviceSection';
import { ExternalLink } from './settings/ExternalLink';
import { GallerySection } from './settings/GallerySection';
import { ImportEntry } from './settings/ImportEntry';
import { ExportDataPackageSection } from './settings/ExportDataPackageSection';
import { ImportDataPackageSection } from './settings/ImportDataPackageSection';
import { MoveDataPackageSection } from './settings/MoveDataPackageSection';
import { InspectionSection, type InspectionSectionProps } from './settings/InspectionSection';
import { NotificationsSection } from './settings/NotificationsSection';
import { SyncSection, type SyncStack } from './settings/SyncSection';
import { UnreferencedPhotosSection, type UnreferencedPhotosSectionProps } from './settings/UnreferencedPhotosSection';
import { SignOutControl } from './SignOutControl';
import { useBackHandler } from './use-back-handler';
import { useWaitingCount } from './use-waiting-count';
import { useOnline } from './worklist/useOnline';
import type { Network } from '../platform/network';
import { DesktopSettings } from './DesktopSettings';
import type { DesktopSettingsPort } from '../desktop/updater-port';

/** Only the members Settings and its sections actually call, each narrowed to the methods they use. */
export type SettingsStack = SyncStack & {
  prefs: InspectionSectionProps['prefs'];
  store: UnreferencedPhotosSectionProps['store'];
  mediaReconciler: UnreferencedPhotosSectionProps['reconciler'];
};

export interface SettingsProps {
  services: AppServices;
  origin: string;
  /** The live offline stack of this session, or null where there is none. */
  stack: SettingsStack | null;
  /** The signed-in person's role, as the server supplied it; it gates the company-wide settings. */
  role: string;
  /** Back to the work list. */
  onBack(): void;
  /** Opens the export of everything on the device. */
  onExport(): void;
  /** Opens the import of an offline package. */
  onImport(): void;
  /** Opens the guided move flow to make a package here. */
  onLeave(): void;
  /** Opens the guided move flow to restore a package here. */
  onArrive(): void;
  onSignedOut(): void;
  onCleared(): void;
  /** The person confirmed changing server: they are signed out first, then choose the new server. */
  onChangeServer(): void;
  /** See `ClearLocalDataControl`. */
  onWiping?(wiping: boolean): void;
  /** Link state, supplied by the shell. */
  network: Pick<Network, 'online' | 'onChange'>;
  timers?: TimerPort;
  locale?: string;
  /** Omitted by Capacitor; present only in the Electron renderer. */
  desktop?: DesktopSettingsPort;
  /** The notification permission was just granted in Settings: register for push at once. */
  onNotificationsGranted?(): void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * Settings: the download window, the facts about this device and its sign-in, notifications, and the things that leave the device
 * (export, clear, sign out, delete account), then the licence and the source code. Export, Clear local data and Sign out are never
 * tied to the server's version policy: whatever else is refused, a person can always get their data out and their sign-in off.
 * The back key and the Back button both return to the list.
 */
export function Settings({ services, origin, stack, role, onBack, onExport, onImport, onLeave, onArrive, onSignedOut, onCleared, onChangeServer, onWiping, timers, locale, desktop, onNotificationsGranted, network }: SettingsProps) {
  const language = locale ?? FORMAT_LOCALE;
  const state = useClientState(services.clientState);
  const policy = clientPolicy(state, origin);
  const accountUrl = factsFor(state, origin).accountUrl;
  const online = useOnline(network);
  const waiting = useWaitingCount(services.db, timers === undefined ? {} : { timers });
  const heading = useRef<HTMLHeadingElement>(null);
  const [changingServer, setChangingServer] = useState(false);
  const [changeBusy, setChangeBusy] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);
  const latch = useActionLatch();

  async function changeServer(): Promise<void> {
    setChangeError(null);
    setChangeBusy(true);
    try {
      await signOutDevice(services, origin);
      onChangeServer();
    } catch (err) {
      setChangeError(messageFor(err, 'storage_failed'));
      setChangeBusy(false);
    }
  }

  // A new screen starts at its title, so a screen reader reads where it is.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  useBackHandler(() => {
    onBack();
    return true;
  });

  return (
    <Screen wide>
      <BackLink label="Work list" ariaLabel="Back to work list" onClick={onBack} />
      <h1 ref={heading} tabIndex={-1} className="font-ih-display text-2xl font-bold tracking-tight text-ih-fg-1 focus-visible:outline-none">
        Settings
      </h1>
      <SyncSection services={services} stack={stack} canSync={policy.canSync} />
      <AppearanceSection services={services} />
      {stack !== null && <InspectionSection prefs={stack.prefs} role={role} />}
      <DeviceSection services={services} origin={origin} waiting={waiting} locale={language} />
      <NotificationsSection services={services} onGranted={onNotificationsGranted} />
      <GallerySection services={services} />
      {stack !== null && <UnreferencedPhotosSection store={stack.store} reconciler={stack.mediaReconciler} />}
      <Section title="Your data">
        <Button variant="secondary" onClick={onExport}>
          Export unsent data
        </Button>
        <ImportEntry availability={{ hasSession: stack !== null, online, canSync: policy.canSync, canEdit: policy.canEdit }} onImport={onImport} />
        <ClearLocalDataControl services={services} origin={origin} onCleared={onCleared} onWiping={onWiping} />
      </Section>
      {desktop !== undefined && (
        <>
          <ExportDataPackageSection
            origin={origin}
            getBearer={() => services.tokens.getAccessToken(origin)}
            deviceLabel="desktop"
            clientKind="desktop-windows"
          />
          <ImportDataPackageSection
            origin={origin}
            getBearer={() => services.tokens.getAccessToken(origin)}
            deviceLabel="desktop"
            clientKind="desktop-windows"
          />
          <MoveDataPackageSection onLeave={onLeave} onArrive={onArrive} />
        </>
      )}
      <Section title="Account">
        <SignOutControl services={services} origin={origin} onSignedOut={onSignedOut} />
        <Button variant="secondary" onClick={() => setChangingServer(true)}>
          Change server
        </Button>
        {changingServer && (
          <ConfirmDialog
            title="Change server?"
            description="You will be signed out of this server first. Your inspections, photos and anything not yet uploaded stay on this device, and any export files on this device will be removed. Then choose the new server."
            confirmLabel="Sign out and change server"
            busy={changeBusy}
            error={changeError}
            onConfirm={() => void latch(changeServer)}
            onCancel={() => {
              setChangingServer(false);
              setChangeError(null);
            }}
          />
        )}
        {accountUrl !== null && <ExternalLink services={services} url={accountUrl} label="Delete account" showHost />}
      </Section>
      {desktop !== undefined && <DesktopSettings desktop={desktop} />}
      <AboutSection services={services} locale={language} />
    </Screen>
  );
}

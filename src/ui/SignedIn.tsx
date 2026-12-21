import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AppServices } from '../app/compose';
import type { TimerPort } from '../collab/timers';
import { useOfflineStack } from '../app/stack-context';
import type { StoredIdentity } from '../auth/server-config';
import { reconcileGateFor } from '../export/reconcile-gate';
import type { Network } from '../platform/network';
import type { DesktopSettingsPort } from '../desktop/updater-port';
import type { DiagDeps } from '../dev/checks/types';
import { ClientNotices } from './ClientNotices';
import { DevDiagnostics } from './dev-diagnostics';
import { EditorBoundary } from './EditorBoundary';
import { importModule } from './import-loader';
import { ImportBoundary, ImportLoading } from './ImportBoundary';
import { editorModule } from './editor-loader';
import { ExportFlow } from './ExportFlow';
import { MoveWizard } from './move/MoveWizard';
import { Body, Button, Heading, Notice, Screen } from './kit';
import { NotificationPrompt } from './NotificationPrompt';
import { Settings } from './Settings';
import { SignOutControl } from './SignOutControl';
import { WorkList } from './WorkList';
import { MobileHeader } from './MobileHeader';
import { MobileDrawer } from './MobileDrawer';
import { HomeOverview } from './HomeOverview';
import type { WorkListSnapshot } from './worklist/model';
import { createHubApi } from '../hub/api';
import { pushRouteOf, type PushTap } from '../platform/push';
import { CalendarScreen } from './CalendarScreen';
import { CreateInspection } from './CreateInspection';
import { InspectionDetail } from './InspectionDetail';
import { MoreScreen } from './MoreScreen';
import { MessagesScreen } from './MessagesScreen';
import { ContactsScreen } from './ContactsScreen';
import { NotificationsScreen } from './NotificationsScreen';
import { InvoicesScreen } from './InvoicesScreen';
import { TrashScreen } from './TrashScreen';
import { AccountScreen } from './AccountScreen';
import { OrdersScreen } from './OrdersScreen';
import { TabBar, type WorkbenchTab } from './TabBar';
import { useNativeTabBar } from './native-tab-bar';
import { loadCapgoTabBar } from './capgo-tab-bar';
import { useShellStrings } from './shell-strings';

// The editor and its libraries are a chunk of their own: the lock, sign-in and work-list screens do not load it. The chunk is part
// of the app's assets, so opening it needs no network.
// A load that failed is cached by React, so the lazy is rebuilt when the person goes back: the next tap tries the load again.
const makeEditorScreen = () => lazy(() => editorModule.load().then((module) => ({ default: module.EditorScreen })));
let EditorScreen = makeEditorScreen();

// The import screen is a chunk of its own too: it carries the shared package reader and zod, which only an import needs.
const makeImportScreen = () => lazy(() => importModule.load().then((module) => ({ default: module.ImportScreen })));
let LazyImportScreen = makeImportScreen();

export interface SignedInProps {
  services: AppServices;
  origin: string;
  identity: StoredIdentity;
  onSignedOut(): void;
  /** The person confirmed changing server in Settings: they are signed out first, then choose the new server. */
  onChangeServer(): void;
  /** Local data is being cleared (true) or the clear failed (false); the app stops its lock checks meanwhile. */
  onWiping?(wiping: boolean): void;
  /** Timers of the polling reads (the upload count). Defaults to the real ones. */
  timers?: TimerPort;
  /** Link state for the editor. Defaults to the device's. */
  network?: Network;
  desktopSettings?: DesktopSettingsPort;
  diagnostics?: DiagDeps;
  /** Opens the sign-in screen again while this device is still signed in (the session was lost). Without it the work list offers no button. */
  onSignInAgain?(): void;
  /** Where the work list was scrolled to, kept by the caller so it outlives this screen (sign-in again unmounts it). Defaults to one of its own. */
  scrollMemory?: { current: number };
  /**
   * The inspection open in the editor, kept by the caller so it outlives this screen: a lock unmounts the whole work
   * screen, and unlocking reopens the job instead of dropping the inspector at the top of the work list. Defaults to
   * one of its own (no reopen). The caller clears it when the session ends.
   */
  editingMemory?: { current: string | null };
  /** The offline stack failed to build for this session: the work list cannot load, though the data is still on the device. */
  stackFailed?: boolean;
}

const ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  manager: 'Manager',
  inspector: 'Inspector',
  staff: 'Office staff',
};

const UNKNOWN_ROLE_LABEL = 'Team member';

/** The role is server-supplied text; only a fixed label of ours ever reaches the screen. */
export function roleLabel(role: string): string {
  return Object.hasOwn(ROLE_LABELS, role) ? (ROLE_LABELS[role] ?? UNKNOWN_ROLE_LABEL) : UNKNOWN_ROLE_LABEL;
}

/** The home of a signed-in device: the work list (where there is an offline stack), the account, and the sign-out contract. */
export function SignedIn({ services, origin, identity, onSignedOut, onChangeServer, onWiping, timers, network, desktopSettings, diagnostics, onSignInAgain, scrollMemory, editingMemory, stackFailed = false }: SignedInProps) {
  const strings = useShellStrings();
  const [view, setView] = useState<'home' | 'settings' | 'move'>('home');
  // The workbench tabs. Work is the offline work list for field roles and the
  // online order list for office staff; Settings lives under More and is also
  // reachable from the work list header.
  const [tab, setTab] = useState<WorkbenchTab>('work');
  const [settingsFrom, setSettingsFrom] = useState<WorkbenchTab>('work');
  // Pushed surfaces above the tabs: an inspection's detail page, and booking.
  const [detailId, setDetailId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // Pushed from More: contacts and the server's notifications. A contact can
  // hand straight over to its conversation on the Messages tab.
  const [moreSurface, setMoreSurface] = useState<'contacts' | 'notifications' | 'invoices' | 'trash' | 'account' | null>(null);
  const [messageContactId, setMessageContactId] = useState<string | null>(null);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  // Mobile workbench shell: the work-list snapshot feeds the overview, and the
  // drawer is a pushed surface above the tabs (the native bar hides while open).
  const [workSnapshot, setWorkSnapshot] = useState<WorkListSnapshot | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [profileEmail, setProfileEmail] = useState<string | null>(null);
  const isStaff = identity.role === 'staff';
  const hubApi = useMemo(
    () =>
      createHubApi({
        http: services.http,
        tokens: services.tokens,
        origin,
        clientHeaders: { 'X-Client-Platform': services.platform, 'X-Client-Version': services.appVersion },
      }),
    [services, origin],
  );
  const refreshUnread = useMemo(
    () => () => {
      void hubApi.unreadMessageCount().then(setUnreadMessages, () => undefined);
      void hubApi.unreadNotificationCount().then(setUnreadNotifications, () => undefined);
      void hubApi.getProfile().then((p) => setProfileEmail(p.email), () => undefined);
    },
    [hubApi],
  );
  // Unread badges refresh when the session is verified and when the person
  // moves between tabs — never on the first paint, so opening the app
  // offline from a stored token makes no network call of its own.
  const firstTab = useRef(true);
  useEffect(() => {
    if (firstTab.current) {
      firstTab.current = false;
      return;
    }
    refreshUnread();
  }, [refreshUnread, tab, moreSurface]);
  useEffect(() => services.onTokenVerified(refreshUnread), [services, refreshUnread]);
  // Push: register this device with the workspace whenever the sign-in is
  // known good (once on mount for a stored session), and again the moment
  // the notification permission is granted (the ask and Settings call this
  // back), so a token the system rotated — or a permission just given —
  // reaches the server without waiting for the next sign-in. Registration
  // never prompts; a server without push credentials answers that nothing
  // will arrive, and that answer (or a failure) is the status Settings shows.
  const registerPush = useCallback((): void => {
    const platform = services.platform;
    if (!services.push.supported || platform === 'windows') return;
    void services.push.start((token) => hubApi.registerPushDevice(platform, token), origin);
  }, [services, hubApi, origin]);
  // A tap that arrives while a task surface is open (the editor, an export,
  // an import) is held, not dropped and not forced over the work: it opens
  // when that surface closes. The refs mirror those surfaces for the tap
  // handler, which is subscribed before they are declared below.
  const [pendingTap, setPendingTap] = useState<PushTap | null>(null);
  const taskSurfaceOpen = useRef(editingMemory?.current != null);
  const editingNow = useRef<string | null>(editingMemory?.current ?? null);
  const applyTap = useCallback((tap: PushTap): void => {
    const route = pushRouteOf(tap);
    setCreating(false);
    setDrawerOpen(false);
    setView('home');
    switch (route.kind) {
      case 'inspection':
        setMoreSurface(null);
        setDetailId(route.inspectionId);
        break;
      case 'messages':
        setDetailId(null);
        setMoreSurface(null);
        if (route.contactId !== null) setMessageContactId(route.contactId);
        setTab('messages');
        break;
      case 'invoices':
        setDetailId(null);
        setTab('more');
        setMoreSurface('invoices');
        break;
      case 'notifications':
        setDetailId(null);
        setTab('more');
        setMoreSurface('notifications');
        break;
    }
  }, []);
  // A tapped notification marks its in-app twin read and opens what it
  // names, routed by entity type; one that names nothing recognisable
  // lands on the notifications list. A foreground arrival only refreshes
  // the badges — the notice is already in the inbox, and the system banner
  // (capacitor.config.ts) is what shows it.
  useEffect(() => {
    // Subscribed before registration starts, so a cold-start tap the plugin
    // retained is handed over here rather than racing the listener.
    const offTap = services.push.onTap((tap) => {
      if (tap.notificationId !== null) {
        void hubApi.markNotificationsRead([tap.notificationId]).catch(() => undefined);
      }
      refreshUnread();
      const route = pushRouteOf(tap);
      // Already in that inspection's editor: the tap has nowhere better to go.
      if (route.kind === 'inspection' && editingNow.current === route.inspectionId) return;
      if (taskSurfaceOpen.current) {
        setPendingTap(tap);
        return;
      }
      applyTap(tap);
    });
    const offForeground = services.push.onForeground(refreshUnread);
    registerPush();
    const offVerified = services.onTokenVerified(registerPush);
    return () => {
      offTap();
      offForeground();
      offVerified();
    };
  }, [services, hubApi, refreshUnread, registerPush, applyTap]);
  // Which direction the guided move flow was opened in. It is set when leaving
  // Settings and read only by the move view.
  const [moveMode, setMoveMode] = useState<'leave' | 'arrive'>('leave');
  // The inspection open in the editor, or null for the work list. It starts from the caller's memory: a lock
  // unmounts this screen, and unlocking reopens the job the inspector was in.
  const [editing, setEditing] = useState<string | null>(() => editingMemory?.current ?? null);
  // The caller's memory is kept in step with the editor, so a lock that unmounts this screen leaves the open job behind for the next mount.
  const ownEditingMemory = useRef<string | null>(null);
  const memory = editingMemory ?? ownEditingMemory;
  useEffect(() => {
    memory.current = editing;
  }, [editing, memory]);
  // What the open export covers: everything (an empty object) or the listed inspections (a quarantined row's own export).
  const [exporting, setExporting] = useState<{ only?: readonly string[] } | null>(null);
  const [exportsClosed, setExportsClosed] = useState(0);
  // The import of an offline package is open (it replaces Settings, which is where it was started).
  const [importing, setImporting] = useState(false);
  const settingsTrigger = useRef<HTMLButtonElement>(null);
  const leftSettings = useRef(false);
  // The work list is unmounted while the editor or Settings is open, so where it was scrolled to is kept here.
  const ownScrollY = useRef(0);
  const listScrollY = scrollMemory ?? ownScrollY;
  const stack = useOfflineStack();
  const reconcile = useMemo(() => (stack === null ? undefined : reconcileGateFor(stack.reconciler)), [stack]);
  // After the first-level heading: the notices have second-level ones.
  const notices = <ClientNotices services={services} origin={origin} desktop={desktopSettings} />;

  // The editor starts at the top of its own page, not wherever the list was scrolled to.
  useLayoutEffect(() => {
    if (editing !== null) window.scrollTo(0, 0);
  }, [editing]);

  function openInspection(inspectionId: string): void {
    listScrollY.current = window.scrollY;
    setEditing(inspectionId);
  }

  function openSettings(from: WorkbenchTab = 'work'): void {
    listScrollY.current = window.scrollY;
    setSettingsFrom(from);
    setView('settings');
  }

  function openDetail(inspectionId: string): void {
    listScrollY.current = window.scrollY;
    setDetailId(inspectionId);
  }

  // The import needs this session's stack. If the session ends while it is open, the import is over: it must not come back by itself
  // when a session does, and the notification question must not stay held back for an import nobody can see.
  const importOpen = importing && stack !== null;
  useEffect(() => {
    if (importing && stack === null) setImporting(false);
  }, [importing, stack]);
  useEffect(() => {
    taskSurfaceOpen.current = editing !== null || exporting !== null || importOpen;
    editingNow.current = editing;
  }, [editing, exporting, importOpen]);
  // The held tap opens as soon as the editor / export / import closes.
  useEffect(() => {
    if (pendingTap === null || editing !== null || exporting !== null || importOpen) return;
    setPendingTap(null);
    applyTap(pendingTap);
  }, [pendingTap, editing, exporting, importOpen, applyTap]);

  // iOS keeps its native tab bar (Liquid Glass on iOS 26). Android uses
  // @capgo/capacitor-native-navigation's Material 3 bar, which reports insets
  // to the WebView instead of swallowing touches. Other platforms keep the web
  // bar. It stays visible over pushed detail/list surfaces, as HIG expects, and
  // hides for task flows (editor, booking, settings).
  const selectTab = (next: WorkbenchTab): void => {
    setDetailId(null);
    setMoreSurface(null);
    setTab(next);
  };
  const tabBarVisible = editing === null && !creating && view === 'home' && !importOpen && !drawerOpen;
  const nativeTabBar = useNativeTabBar({
    enabled: services.platform === 'ios' || services.platform === 'android',
    visible: tabBarVisible,
    current: tab,
    labels: { work: strings.tabWork, calendar: strings.tabCalendar, messages: strings.tabMessages, more: strings.tabMore },
    badges: { messages: unreadMessages, more: unreadNotifications },
    onSelect: selectTab,
    load: services.platform === 'android' ? loadCapgoTabBar : undefined,
  });
  // The native bar is drawn above the WebView, so bottom sheets must clear it
  // (styles.css lifts .sheet-backdrop while this class is on the body).
  useEffect(() => {
    document.body.classList.toggle('native-tab-bar-visible', nativeTabBar && tabBarVisible);
    return () => document.body.classList.remove('native-tab-bar-visible');
  }, [nativeTabBar, tabBarVisible]);

  // Back from Settings lands on the button that opened it.
  useEffect(() => {
    if (view === 'home' && leftSettings.current) {
      leftSettings.current = false;
      settingsTrigger.current?.focus();
    }
  }, [view]);

  function closeSettings(): void {
    leftSettings.current = settingsFrom === 'work';
    setTab(settingsFrom);
    setView('home');
  }

  const exportFlow = exporting !== null && (
    <ExportFlow
      services={services}
      reconcile={reconcile}
      only={exporting.only}
      onClose={() => {
        setExporting(null);
        setExportsClosed((n) => n + 1);
      }}
    />
  );
  const prompt = (
    <NotificationPrompt services={services} exportsClosed={exportsClosed} suspended={exporting !== null || importOpen} timers={timers} onGranted={registerPush} />
  );

  if (editing !== null && stack !== null) {
    const back = (): void => {
      EditorScreen = makeEditorScreen();
      setEditing(null);
    };
    return (
      <EditorBoundary onBack={back}>
      <Suspense
        fallback={
          <Screen>
            <div role="status" aria-busy="true">
              <Body>Opening the inspection…</Body>
            </div>
          </Screen>
        }
      >
        <EditorScreen services={services} stack={stack} origin={origin} inspectionId={editing} onExit={back} {...(network === undefined ? {} : { network })} />
      </Suspense>
      </EditorBoundary>
    );
  }

  if (creating) {
    return (
      <>
        <CreateInspection
          api={hubApi}
          onBack={() => setCreating(false)}
          onCreated={(inspectionId) => {
            setCreating(false);
            setDetailId(inspectionId);
          }}
          {...(network === undefined ? {} : { network })}
        />
        {prompt}
      </>
    );
  }

  if (detailId !== null) {
    return (
      <>
        <InspectionDetail
          api={hubApi}
          kv={services.kv}
          origin={origin}
          inspectionId={detailId}
          role={identity.role}
          notifier={services.localNotifier}
          share={services.shareLink}
          onBack={() => setDetailId(null)}
          {...(isStaff || stack === null
            ? {}
            : {
                onOpenEditor: () => {
                  setDetailId(null);
                  openInspection(detailId);
                },
              })}
          {...(network === undefined ? {} : { network })}
        />
        {prompt}
      </>
    );
  }

  if (moreSurface === 'contacts') {
    return (
      <>
        <ContactsScreen
          api={hubApi}
          onBack={() => setMoreSurface(null)}
          onOpenDetail={(inspectionId) => {
            setMoreSurface(null);
            openDetail(inspectionId);
          }}
          onMessage={(contactId) => {
            setMoreSurface(null);
            setMessageContactId(contactId);
            setTab('messages');
          }}
          {...(network === undefined ? {} : { network })}
        />
        {prompt}
      </>
    );
  }

  if (moreSurface === 'notifications') {
    return (
      <>
        <NotificationsScreen
          api={hubApi}
          onBack={() => setMoreSurface(null)}
          onOpenDetail={(inspectionId) => {
            setMoreSurface(null);
            openDetail(inspectionId);
          }}
          onUnreadMayChange={refreshUnread}
          {...(network === undefined ? {} : { network })}
        />
        {prompt}
      </>
    );
  }

  if (moreSurface === 'invoices') {
    return (
      <>
        <InvoicesScreen
          api={hubApi}
          share={services.shareLink}
          onBack={() => setMoreSurface(null)}
          onOpenDetail={(inspectionId) => {
            setMoreSurface(null);
            openDetail(inspectionId);
          }}
          {...(network === undefined ? {} : { network })}
        />
        {prompt}
      </>
    );
  }

  if (moreSurface === 'trash') {
    return (
      <>
        <TrashScreen api={hubApi} onBack={() => setMoreSurface(null)} {...(network === undefined ? {} : { network })} />
        {prompt}
      </>
    );
  }

  if (moreSurface === 'account') {
    return (
      <>
        <AccountScreen api={hubApi} onBack={() => setMoreSurface(null)} {...(network === undefined ? {} : { network })} />
        {prompt}
      </>
    );
  }

  if (view === 'settings' && importOpen) {
    const closeImport = (): void => setImporting(false);
    return (
      <>
        <ImportBoundary onBack={closeImport}>
          <Suspense fallback={<ImportLoading />}>
            <LazyImportScreen services={services} origin={origin} stack={stack} timers={timers} onClose={closeImport} onSignInAgain={onSignInAgain} />
          </Suspense>
        </ImportBoundary>
        {prompt}
      </>
    );
  }

  if (view === 'move') {
    return (
      <MoveWizard
        origin={origin}
        getBearer={() => services.tokens.getAccessToken(origin)}
        deviceLabel="desktop"
        clientKind="desktop-windows"
        mode={moveMode}
        onBack={() => setView('settings')}
      />
    );
  }

  if (view === 'settings') {
    return (
      <>
        <Settings
          services={services}
          origin={origin}
          stack={stack}
          role={identity.role}
          onBack={closeSettings}
          onExport={() => setExporting({})}
          onLeave={() => { setMoveMode('leave'); setView('move'); }}
          onArrive={() => { setMoveMode('arrive'); setView('move'); }}
          onImport={() => {
            // A load that failed is cached by React, so each open asks for the chunk afresh.
            LazyImportScreen = makeImportScreen();
            setImporting(true);
          }}
          onSignedOut={onSignedOut}
          onCleared={onSignedOut}
          onChangeServer={onChangeServer}
          onWiping={onWiping}
          timers={timers}
          desktop={desktopSettings}
          onNotificationsGranted={registerPush}
        />
        {exportFlow}
        {prompt}
      </>
    );
  }

  const tabBar = nativeTabBar ? null : <TabBar current={tab} onSelect={selectTab} badges={{ messages: unreadMessages, more: unreadNotifications }} />;
  // Room for the fixed tab bar, so the last control is never under it.
  const tabSpacer = <div aria-hidden="true" className="h-20" />;
  const tenantName = workSnapshot?.company ?? null;
  const openNotifications = () => { setTab('more'); setMoreSurface('notifications'); };
  const header = (
    <MobileHeader
      tenantName={tenantName}
      unreadNotifications={unreadNotifications}
      onNotifications={openNotifications}
      onMenu={() => setDrawerOpen(true)}
    />
  );
  const drawer = (
    <MobileDrawer
      open={drawerOpen}
      onClose={() => setDrawerOpen(false)}
      email={profileEmail}
      roleLabel={roleLabel(identity.role)}
      tenantName={tenantName}
      unreadNotifications={unreadNotifications}
      kv={services.kv}
      onNavigate={selectTab}
      onSurface={(surface) => { setTab('more'); setMoreSurface(surface); }}
      onSettings={() => openSettings(tab)}
      onWeb={(path) => window.open(`${origin}${path}`, '_blank', 'noopener,noreferrer')}
      signOut={<SignOutControl services={services} origin={origin} onSignedOut={onSignedOut} />}
    />
  );

  if (tab === 'calendar') {
    return (
      <>
        {header}
        <CalendarScreen api={hubApi} kv={services.kv} origin={origin} onOpenDetail={openDetail} {...(network === undefined ? {} : { network })} />
        {tabSpacer}
        {tabBar}
        {drawer}
        {exportFlow}
        {prompt}
      </>
    );
  }

  if (tab === 'messages') {
    return (
      <>
        {header}
        <MessagesScreen
          key={messageContactId ?? 'inbox'}
          api={hubApi}
          initialContactId={messageContactId}
          files={services.files}
          sharer={services.sharer}
          onUnreadMayChange={refreshUnread}
          {...(network === undefined ? {} : { network })}
        />
        {tabSpacer}
        {tabBar}
        {drawer}
        {exportFlow}
        {prompt}
      </>
    );
  }

  if (tab === 'more') {
    return (
      <>
        {header}
        <MoreScreen
          roleLabel={roleLabel(identity.role)}
          origin={origin}
          onContacts={() => setMoreSurface('contacts')}
          onNotifications={() => setMoreSurface('notifications')}
          onInvoices={() => setMoreSurface('invoices')}
          onTrash={() => setMoreSurface('trash')}
          onAccount={() => setMoreSurface('account')}
          unreadNotifications={unreadNotifications}
          onSettings={() => openSettings('more')}
          signOut={<SignOutControl services={services} origin={origin} onSignedOut={onSignedOut} />}
        />
        {tabSpacer}
        {tabBar}
        {drawer}
        {exportFlow}
        {prompt}
      </>
    );
  }

  if (isStaff) {
    return (
      <>
        {header}
        <OrdersScreen api={hubApi} kv={services.kv} origin={origin} onOpenDetail={openDetail} onCreate={() => setCreating(true)} />
        {tabSpacer}
        {tabBar}
        {drawer}
        {exportFlow}
        {prompt}
      </>
    );
  }

  return (
    <>
    {header}
    <Screen wide={stack !== null} brand={null}>
      <Button onClick={() => setCreating(true)}>{strings.newInspection}</Button>
      {stack !== null && workSnapshot !== null && <HomeOverview snapshot={workSnapshot} />}
      {stack === null ? (
        stackFailed ? (
          <>
            <Heading>Work list</Heading>
            <Notice tone="bad">Your work could not be loaded on this device — try restarting the app; your data is still on the device.</Notice>
            {notices}
            <Button variant="secondary" onClick={() => setExporting({})}>
              Export unsent data
            </Button>
            <Body>This export cannot check the list with the server first.</Body>
          </>
        ) : (
          <>
            <Heading>Work list</Heading>
            <div role="status" aria-busy="true">
              <Body>Loading your work…</Body>
            </div>
            {notices}
            <Button variant="secondary" onClick={() => setExporting({})}>
              Export unsent data
            </Button>
            <Body>This export cannot check the list with the server first.</Body>
          </>
        )
      ) : (
        <WorkList stack={stack} notices={notices} onOpenInspection={openInspection} onOpenDetail={openDetail} onSignInAgain={onSignInAgain} restoreScrollY={listScrollY.current} onSettings={() => openSettings('work')} settingsRef={settingsTrigger} onExportAll={() => setExporting({})} onExport={(inspectionId) => setExporting({ only: [inspectionId] })} onSnapshot={setWorkSnapshot} />
      )}
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-base">
        <dt className="text-ih-fg-3">Role</dt>
        <dd data-testid="identity-role" className="text-ih-fg-1">
          {roleLabel(identity.role)}
        </dd>
        <dt className="text-ih-fg-3">Server</dt>
        <dd className="break-all font-ih-mono text-sm text-ih-fg-1">{origin}</dd>
      </dl>
      <Body>Signing out removes your sign-in from this device. Inspections, photos and anything not yet uploaded stay on the device.</Body>
      {stack === null && (
        <Button ref={settingsTrigger} variant="secondary" onClick={() => openSettings('work')}>
          Settings
        </Button>
      )}
      <SignOutControl services={services} origin={origin} onSignedOut={onSignedOut} />
      <DevDiagnostics services={services} origin={origin} deps={diagnostics} />
      {exportFlow}
      {prompt}
    </Screen>
    {tabSpacer}
    {tabBar}
    {drawer}
    </>
  );
}

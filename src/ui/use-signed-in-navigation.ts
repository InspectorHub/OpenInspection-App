import { useCallback, useState } from 'react';
import type { PushRoute } from '../platform/push';
import type { WorkbenchTab } from './TabBar';

export type SignedInView = 'home' | 'settings' | 'move';
export type MoreSurface = 'contacts' | 'notifications' | 'invoices' | 'trash' | 'account';

/**
 * The signed-in shell's navigation state in one place: which view, tab and
 * pushed surface is showing, and the transitions between them. Task
 * surfaces (the editor, an export, an import) and session state stay with
 * the shell; this hook only answers "where is the person".
 */
export function useSignedInNavigation() {
  const [view, setView] = useState<SignedInView>('home');
  const [tab, setTab] = useState<WorkbenchTab>('work');
  const [settingsFrom, setSettingsFrom] = useState<WorkbenchTab>('work');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [moreSurface, setMoreSurface] = useState<MoreSurface | null>(null);
  const [messageContactId, setMessageContactId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const selectTab = useCallback((next: WorkbenchTab): void => {
    setDetailId(null);
    setMoreSurface(null);
    setTab(next);
  }, []);

  const openSettings = useCallback((from: WorkbenchTab = 'work'): void => {
    setSettingsFrom(from);
    setView('settings');
  }, []);

  /** Back from Settings to the tab it was opened from; answers that tab. */
  const closeSettings = useCallback((): WorkbenchTab => {
    setTab(settingsFrom);
    setView('home');
    return settingsFrom;
  }, [settingsFrom]);

  const openSurface = useCallback((surface: MoreSurface): void => {
    setTab('more');
    setMoreSurface(surface);
  }, []);

  const messageContact = useCallback((contactId: string): void => {
    setMoreSurface(null);
    setMessageContactId(contactId);
    setTab('messages');
  }, []);

  /** Where a tapped notification lands. */
  const applyRoute = useCallback((route: PushRoute): void => {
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
        // Always the route's own contact (null = the inbox): keeping the
        // previous one would reopen a stale conversation.
        setMessageContactId(route.contactId);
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

  return {
    view,
    setView,
    tab,
    setTab,
    settingsFrom,
    detailId,
    setDetailId,
    creating,
    setCreating,
    moreSurface,
    setMoreSurface,
    messageContactId,
    setMessageContactId,
    drawerOpen,
    setDrawerOpen,
    selectTab,
    openSettings,
    closeSettings,
    openSurface,
    messageContact,
    applyRoute,
  };
}

// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OfflineStackContext } from '../app/stack-context';
import { createSignedInWorld } from '../app/test-support/world';
import { createPush, type PushPluginLike } from '../platform/push';
import { at, createListWorld, seedPkg } from './test-support/worklist-world';
import { SignedIn } from './SignedIn';
import { onlineNetwork } from '../test-support/network';

vi.mock('./EditorScreen', () => ({
  EditorScreen: ({ inspectionId, onExit }: { inspectionId: string; onExit(): void }) => (
    <div>
      <p data-testid="editing">{inspectionId}</p>
      <button type="button" onClick={onExit}>
        stub exit
      </button>
    </div>
  ),
}));

afterEach(cleanup);

const identity = { userId: 'user-1', tenantId: 'tenant-1', role: 'inspector' };

function plugin() {
  const listeners = new Map<string, (event: never) => void>();
  const fake = {
    checkPermissions: vi.fn(() => Promise.resolve({ receive: 'granted' })),
    register: vi.fn(() => Promise.resolve()),
    createChannel: vi.fn(() => Promise.resolve()),
    addListener: vi.fn((eventName: string, listener: (event: never) => void) => {
      listeners.set(eventName, listener);
      return Promise.resolve({ remove: vi.fn(() => Promise.resolve()) });
    }),
    emit(eventName: string, event: unknown) {
      listeners.get(eventName)?.(event as never);
    },
    tap(data: Record<string, string>) {
      fake.emit('pushNotificationActionPerformed', { actionId: 'tap', notification: { data } });
    },
  };
  return fake as typeof fake & PushPluginLike;
}

describe('SignedIn push registration and taps', () => {
  it('registers the token with the workspace and routes taps by entity type, marking the notification read', async () => {
    const world = await createSignedInWorld();
    const fake = plugin();
    const push = createPush(fake, 'android');
    const services = { ...world.services, push };
    render(<SignedIn network={onlineNetwork} services={services} origin={world.server.origin} identity={identity} onSignedOut={vi.fn()} onChangeServer={vi.fn()} />);
    await waitFor(() => expect(fake.register).toHaveBeenCalled());
    act(() => fake.emit('registration', { value: 'token-1' }));
    await waitFor(() => expect(world.fetched.some((url) => url.endsWith('/api/notifications/devices'))).toBe(true));

    // A contact entity opens Messages, and the mirrored notification is marked read.
    act(() => fake.tap({ entityType: 'contact', entityId: 'c1', notificationId: 'n1' }));
    expect(await screen.findByRole('heading', { name: 'Messages' })).toBeInTheDocument();
    await waitFor(() => expect(world.fetched.some((url) => url.endsWith('/api/notifications/mark-read'))).toBe(true));

    // An invoice entity opens Invoices.
    act(() => fake.tap({ entityType: 'invoice', entityId: 'inv1', notificationId: 'n2' }));
    expect(await screen.findByRole('heading', { name: 'Invoices' })).toBeInTheDocument();

    // Anything unrecognised lands on the notifications list, never a guessed record.
    act(() => fake.tap({ entityType: 'something-new', entityId: 'x1', notificationId: 'n3' }));
    expect(await screen.findByRole('heading', { name: 'Notifications' })).toBeInTheDocument();
  });

  it('a cold-start tap queued before sign-in opens once the workbench mounts', async () => {
    const world = await createSignedInWorld();
    const fake = plugin();
    const push = createPush(fake, 'android');
    // The plugin delivers the launch tap before anyone is listening.
    await push.start(() => Promise.resolve({ pushConfigured: true }), world.server.origin);
    fake.tap({ entityType: 'inspection', entityId: 'insp-1', notificationId: 'n1' });
    const services = { ...world.services, push };
    render(<SignedIn network={onlineNetwork} services={services} origin={world.server.origin} identity={identity} onSignedOut={vi.fn()} onChangeServer={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'Inspection details' })).toBeInTheDocument();
  });

  it('a tap while the editor is open is held until the editor closes, and a tap for the open inspection goes nowhere', async () => {
    const world = await createSignedInWorld();
    const list = await createListWorld();
    await seedPkg(list.db, { id: 'a', scheduledAt: at(0) });
    await seedPkg(list.db, { id: 'b', scheduledAt: at(1) });
    const fake = plugin();
    const push = createPush(fake, 'android');
    const services = { ...world.services, push };
    render(
      <OfflineStackContext.Provider value={list.stack}>
        <SignedIn network={onlineNetwork} services={services} origin={world.server.origin} identity={identity} onSignedOut={vi.fn()} onChangeServer={vi.fn()} />
      </OfflineStackContext.Provider>,
    );
    const user = userEvent.setup();
    const row = await screen.findByTestId('row-b');
    await user.click(row.querySelector('button') as HTMLButtonElement);
    expect(await screen.findByTestId('editing')).toHaveTextContent('b');

    // A tap for the inspection already open: marked read, no navigation.
    act(() => fake.tap({ entityType: 'inspection', entityId: 'b', notificationId: 'n-b' }));
    expect(screen.getByTestId('editing')).toHaveTextContent('b');

    // A tap for another inspection is held, not forced over the editor…
    act(() => fake.tap({ entityType: 'inspection', entityId: 'a', notificationId: 'n-a' }));
    expect(screen.getByTestId('editing')).toHaveTextContent('b');
    expect(screen.queryByRole('heading', { name: 'Inspection details' })).toBeNull();

    // …and opens when the editor closes.
    await user.click(screen.getByRole('button', { name: 'stub exit' }));
    expect(await screen.findByRole('heading', { name: 'Inspection details' })).toBeInTheDocument();
    expect(screen.queryByTestId('editing')).toBeNull();
  });
});

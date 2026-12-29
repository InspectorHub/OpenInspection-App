// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSignedInWorld } from '../app/test-support/world';
import { SignedIn } from './SignedIn';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

const inspector = { userId: 'user-1', tenantId: 'tenant-1', role: 'inspector' };
const staff = { userId: 'user-2', tenantId: 'tenant-1', role: 'staff' };

describe('SignedIn workbench tabs', () => {
  it('shows the four tabs and switches between them', async () => {
    const world = await createSignedInWorld();
    const user = userEvent.setup();
    render(<SignedIn network={onlineNetwork} services={world.services} origin={world.server.origin} identity={inspector} onSignedOut={vi.fn()} onChangeServer={vi.fn()} />);
    for (const label of ['Work', 'Calendar', 'Messages', 'More']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'New inspection' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Messages' }));
    expect(screen.getByRole('heading', { name: 'Messages' })).toBeInTheDocument();
    expect(screen.getByText(/Conversations with clients and agents/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Calendar' }));
    expect(screen.getByRole('heading', { name: 'Calendar' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('reaches Settings from More and returns to More', async () => {
    const world = await createSignedInWorld();
    const user = userEvent.setup();
    render(<SignedIn network={onlineNetwork} services={world.services} origin={world.server.origin} identity={inspector} onSignedOut={vi.fn()} onChangeServer={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('heading', { name: 'More' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Contacts' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Notifications' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    // Appearance lives in Settings now.
    expect(screen.getByRole('heading', { name: 'Appearance' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Back to work list/ }));
    expect(screen.getByRole('heading', { name: 'More' })).toBeInTheDocument();
  });

  it('gives office staff the online order list, with no download or editor actions', async () => {
    const world = await createSignedInWorld();
    render(<SignedIn network={onlineNetwork} services={world.services} origin={world.server.origin} identity={staff} onSignedOut={vi.fn()} onChangeServer={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Orders' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New inspection' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
    expect(screen.queryByText(/Work list/)).toBeNull();
  });
});

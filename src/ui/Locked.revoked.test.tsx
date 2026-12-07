// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSignedInWorld, rowCounts, seedLocalData, type World } from '../app/test-support/world';
import type { LockReason } from '../offline/lock';
import { Locked, type LockedProps } from './Locked';

afterEach(cleanup);

function view(world: World, reason: LockReason, props: Partial<LockedProps> = {}) {
  const handlers = { onOutcome: vi.fn(), onSignInRequired: vi.fn(), onCleared: vi.fn() };
  render(<Locked services={world.services} origin={world.server.origin} reason={reason} {...handlers} {...props} />);
  return handlers;
}

function buttonNames(): string[] {
  return screen.getAllByRole('button').map((button) => button.textContent ?? '');
}

describe('Sign in again, on a revoked device', () => {
  it('is offered for a revoked device and routes to sign-in without touching the data', async () => {
    const world = await createSignedInWorld();
    await seedLocalData(world.db);
    const before = await rowCounts(world.db);
    const { onSignInRequired, onCleared } = view(world, 'revoked');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sign in again' }));
    expect(onSignInRequired).toHaveBeenCalledTimes(1);
    expect(onCleared).not.toHaveBeenCalled();
    expect(await rowCounts(world.db)).toEqual(before);
    expect(screen.getByRole('button', { name: 'Clear local data' })).toBeInTheDocument();
  });

  it('two taps in one frame route once', async () => {
    const world = await createSignedInWorld();
    const { onSignInRequired } = view(world, 'revoked');
    const button = await screen.findByRole('button', { name: 'Sign in again' });
    button.click();
    button.click();
    await waitFor(() => expect(onSignInRequired).toHaveBeenCalled());
    expect(onSignInRequired).toHaveBeenCalledTimes(1);
  });

  it('control: the other reasons offer Verify online and not Sign in again', async () => {
    const world = await createSignedInWorld();
    for (const reason of ['expired', 'clock'] as const) {
      view(world, reason);
      await screen.findByRole('button', { name: 'Verify online' });
      expect(screen.queryByRole('button', { name: 'Sign in again' })).toBeNull();
      cleanup();
    }
  });

  it('export comes first and primary, with a line saying the person may not be able to sign back in', async () => {
    const world = await createSignedInWorld();
    const onExport = vi.fn();
    view(world, 'revoked', { onExport });
    await screen.findByRole('button', { name: 'Export unsent data' });
    expect(buttonNames()).toEqual(['Export unsent data', 'Sign in again', 'Clear local data']);
    expect(screen.getByText(/export your unsent work first/i)).toBeInTheDocument();
    expect(screen.getByText(/may not be able to sign back in/i)).toBeInTheDocument();
    // The export button is the primary one; signing in again is demoted to secondary.
    expect(screen.getByRole('button', { name: 'Export unsent data' }).className).toMatch(/bg-ih-primary/);
    expect(screen.getByRole('button', { name: 'Sign in again' }).className).not.toMatch(/bg-ih-primary/);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Export unsent data' }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('names the ambiguity instead of assuming a mistaken sign-out', async () => {
    const world = await createSignedInWorld();
    view(world, 'revoked');
    await screen.findByRole('button', { name: 'Sign in again' });
    expect(screen.queryByText(/signed out by mistake/i)).toBeNull();
    expect(screen.getByText(/can't tell whether your access was removed, your password changed, or your role changed/i)).toBeInTheDocument();
  });

  it('control: without an export the revoked screen keeps sign-in first, and other reasons keep export secondary', async () => {
    const world = await createSignedInWorld();
    view(world, 'revoked');
    await screen.findByRole('button', { name: 'Sign in again' });
    expect(buttonNames()).toEqual(['Sign in again', 'Clear local data']);
    cleanup();
    const onExport = vi.fn();
    view(world, 'expired', { onExport });
    await screen.findByRole('button', { name: 'Verify online' });
    expect(buttonNames()).toEqual(['Verify online', 'Export unsent data', 'Clear local data']);
    expect(screen.getByRole('button', { name: 'Export unsent data' }).className).not.toMatch(/bg-ih-primary/);
  });
});

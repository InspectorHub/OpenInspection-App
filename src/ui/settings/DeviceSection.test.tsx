// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createSignedInWorld } from '../../app/test-support/world';
import { recordVerified } from '../../offline/lock-state';
import { DeviceSection } from './DeviceSection';

afterEach(cleanup);

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

describe('DeviceSection lock countdown', () => {
  it('shows whole days until the lock lands', async () => {
    const world = await createSignedInWorld({ startMs: NOW });
    await recordVerified(world.db, NOW - 2 * DAY, 7);
    render(<DeviceSection services={world.services} origin={world.server.origin} waiting={0} locale="en-US" />);
    await waitFor(() => expect(screen.getByTestId('settings-locks-in')).toHaveTextContent('Locks in 5 days'));
  });

  it('says Not set when the device was never verified', async () => {
    const world = await createSignedInWorld({ startMs: NOW });
    await world.db.run("DELETE FROM device_state WHERE key IN ('last_verified_at', 'offline_max_days')");
    render(<DeviceSection services={world.services} origin={world.server.origin} waiting={0} locale="en-US" />);
    await waitFor(() => expect(screen.getByTestId('settings-locks-in')).toHaveTextContent('Not set'));
  });
});

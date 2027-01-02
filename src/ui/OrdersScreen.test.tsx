// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleEntry } from '../hub/api';
import { createMemoryHubReadCache, scheduleCacheKey } from '../hub/cache';
import { OrdersScreen, type OrdersApi } from './OrdersScreen';

afterEach(cleanup);

const ORIGIN = 'https://example.test';
const NOW = new Date(2026, 11, 17, 9, 0).getTime();
const KEY = scheduleCacheKey(ORIGIN, '2026-12-17', '2026-12-30');

const entry = (id: string, address: string): ScheduleEntry => ({
  id, address, clientName: null, status: 'scheduled', date: '2026-12-17',
  publishedVersionNumber: null, startMs: null, rawDate: '2026-12-17',
  inspectorId: null, inspectorName: null,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const props = (api: OrdersApi, cache: ReturnType<typeof createMemoryHubReadCache>) => ({
  api, cache, origin: ORIGIN, onOpenDetail: vi.fn(), onCreate: vi.fn(), now: () => NOW,
});

describe('OrdersScreen', () => {
  it('shows the orders and caches the answer (control)', async () => {
    const cache = createMemoryHubReadCache();
    const api: OrdersApi = { listSchedule: vi.fn(() => Promise.resolve([entry('a', '1 Main St')])) };
    render(<OrdersScreen {...props(api, cache)} />);
    expect(await screen.findByRole('button', { name: 'Details: 1 Main St' })).toBeInTheDocument();
    expect(Object.keys(cache.entries())).toEqual([KEY]);
  });

  it('a response arriving after unmount is not cached under the next account', async () => {
    const cache = createMemoryHubReadCache();
    const late = deferred<ScheduleEntry[]>();
    const api: OrdersApi = { listSchedule: vi.fn(() => late.promise) };
    const view = render(<OrdersScreen {...props(api, cache)} />);
    await waitFor(() => expect(api.listSchedule).toHaveBeenCalledTimes(1));
    view.unmount();
    await act(async () => { late.resolve([entry('a', '1 Main St')]); });
    expect(cache.entries()).toEqual({});
  });

  it('a superseded load resolving late neither paints nor overwrites the cache', async () => {
    const cache = createMemoryHubReadCache();
    const first = deferred<ScheduleEntry[]>();
    const firstApi: OrdersApi = { listSchedule: vi.fn(() => first.promise) };
    const secondApi: OrdersApi = { listSchedule: vi.fn(() => Promise.resolve([entry('b', '2 Oak Ave')])) };
    const view = render(<OrdersScreen {...props(firstApi, cache)} />);
    // Wait until the first request is in flight (the load captures its
    // cache scope first), then supersede it.
    await waitFor(() => expect(firstApi.listSchedule).toHaveBeenCalledTimes(1));
    view.rerender(<OrdersScreen {...props(secondApi, cache)} />);
    expect(await screen.findByRole('button', { name: 'Details: 2 Oak Ave' })).toBeInTheDocument();
    await act(async () => { first.resolve([entry('a', '1 Main St')]); });
    expect(screen.queryByRole('button', { name: 'Details: 1 Main St' })).not.toBeInTheDocument();
    expect(cache.entries()[KEY]).toContain('2 Oak Ave');
    expect(cache.entries()[KEY]).not.toContain('1 Main St');
  });
});

// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HubApi, ScheduleEntry } from '../hub/api';
import { scheduleCacheKey, writeCache } from '../hub/cache';
import { createMemoryKeyValue } from '../platform/kv';
import { CalendarScreen, addDays, civilDay, weekStart } from './CalendarScreen';
import { TabBar } from './TabBar';

afterEach(cleanup);

const ORIGIN = 'https://example.test';
const NOW = new Date(2026, 11, 17, 9, 0).getTime(); // a Thursday, local

function fakeApi(entries: ScheduleEntry[]): HubApi {
  return {
    listSchedule: vi.fn(() => Promise.resolve(entries)),
  } as unknown as HubApi;
}

describe('civil day helpers', () => {
  it('formats, steps and finds the Monday of a week', () => {
    expect(civilDay(new Date(2026, 11, 17))).toBe('2026-12-17');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(weekStart('2026-12-17')).toBe('2026-12-14');
    expect(weekStart('2026-12-14')).toBe('2026-12-14');
  });
});

describe('CalendarScreen', () => {
  it('shows the week grouped by day and opens a detail', async () => {
    const onOpenDetail = vi.fn();
    const api = fakeApi([
      { id: 'b', address: '2 Oak Ave', clientName: 'Ben', status: 'confirmed', date: '2026-12-18', publishedVersionNumber: null },
      { id: 'a', address: '1 Main St', clientName: 'Jane', status: 'scheduled', date: '2026-12-17', publishedVersionNumber: 2 },
    ]);
    render(<CalendarScreen api={api} kv={createMemoryKeyValue()} origin={ORIGIN} onOpenDetail={onOpenDetail} now={() => NOW} />);
    expect(await screen.findByRole('button', { name: 'Details: 1 Main St' })).toBeInTheDocument();
    expect(screen.getByText(/Jane · Scheduled · Published v2/)).toBeInTheDocument();
    expect(api.listSchedule).toHaveBeenCalledWith('2026-12-14', '2026-12-20');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Details: 2 Oak Ave' }));
    expect(onOpenDetail).toHaveBeenCalledWith('b');
  });

  it('shows the saved copy, labelled, when the server cannot be reached', async () => {
    const kv = createMemoryKeyValue();
    await writeCache(
      kv,
      scheduleCacheKey(ORIGIN, '2026-12-14', '2026-12-20'),
      [{ id: 'a', address: '1 Main St', clientName: null, status: 'scheduled', date: '2026-12-17', publishedVersionNumber: null }],
      NOW - 3_600_000,
    );
    const api = { listSchedule: vi.fn(() => Promise.reject(new Error('down'))) } as unknown as HubApi;
    render(<CalendarScreen api={api} kv={kv} origin={ORIGIN} onOpenDetail={vi.fn()} now={() => NOW} />);
    expect(await screen.findByText(/Saved copy from/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Details: 1 Main St' })).toBeInTheDocument();
  });

  it('says the schedule could not be loaded when there is no saved copy', async () => {
    const api = { listSchedule: vi.fn(() => Promise.reject(new Error('down'))) } as unknown as HubApi;
    render(<CalendarScreen api={api} kv={createMemoryKeyValue()} origin={ORIGIN} onOpenDetail={vi.fn()} now={() => NOW} />);
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument());
  });
});

describe('TabBar', () => {
  it('offers the four worded tabs and marks the current one', async () => {
    const onSelect = vi.fn();
    render(<TabBar current="calendar" onSelect={onSelect} />);
    for (const label of ['Work', 'Calendar', 'Messages', 'More']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Calendar' })).toHaveAttribute('aria-current', 'page');
    await userEvent.setup().click(screen.getByRole('button', { name: 'More' }));
    expect(onSelect).toHaveBeenCalledWith('more');
  });
});

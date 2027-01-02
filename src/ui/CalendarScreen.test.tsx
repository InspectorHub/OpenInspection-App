// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleEntry } from '../hub/api';
import { createMemoryHubReadCache, scheduleCacheKey, writeCache } from '../hub/cache';
import { CalendarScreen, addDays, civilDay, weekStart, type CalendarApi } from './CalendarScreen';
import { HubError } from '../hub/api';
import { TabBar } from './TabBar';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

const ORIGIN = 'https://example.test';
const NOW = new Date(2026, 11, 17, 9, 0).getTime(); // a Thursday, local

function fakeApi(entries: ScheduleEntry[]): CalendarApi {
  return {
    listSchedule: vi.fn(() => Promise.resolve(entries)),
    listInspectors: vi.fn(() => Promise.resolve([])),
    reschedule: vi.fn(() => Promise.resolve()),
    reassign: vi.fn(() => Promise.resolve()),
  };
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
      { id: 'b', address: '2 Oak Ave', clientName: 'Ben', status: 'confirmed', date: '2026-12-18', publishedVersionNumber: null, startMs: null, rawDate: '2026-12-18', inspectorId: null, inspectorName: null },
      { id: 'a', address: '1 Main St', clientName: 'Jane', status: 'scheduled', date: '2026-12-17', publishedVersionNumber: 2, startMs: null, rawDate: '2026-12-17', inspectorId: null, inspectorName: null },
    ]);
    render(<CalendarScreen network={onlineNetwork} api={api} cache={createMemoryHubReadCache()} origin={ORIGIN} onOpenDetail={onOpenDetail} now={() => NOW} />);
    expect(await screen.findByRole('button', { name: 'Details: 1 Main St' })).toBeInTheDocument();
    expect(screen.getByText(/Jane · Scheduled · Published v2/)).toBeInTheDocument();
    expect(api.listSchedule).toHaveBeenCalledWith('2026-12-14', '2026-12-20');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Details: 2 Oak Ave' }));
    expect(onOpenDetail).toHaveBeenCalledWith('b');
  });

  it('shows the saved copy, labelled, when the server cannot be reached', async () => {
    const kv = createMemoryHubReadCache();
    await writeCache(
      kv,
      scheduleCacheKey(ORIGIN, '2026-12-14', '2026-12-20'),
      [{ id: 'a', address: '1 Main St', clientName: null, status: 'scheduled', date: '2026-12-17', publishedVersionNumber: null, startMs: null, rawDate: '2026-12-17', inspectorId: null, inspectorName: null }],
      NOW - 3_600_000,
      await kv.scope(ORIGIN),
    );
    const api: CalendarApi = { ...fakeApi([]), listSchedule: vi.fn(() => Promise.reject(new Error('down'))) };
    render(<CalendarScreen network={onlineNetwork} api={api} cache={kv} origin={ORIGIN} onOpenDetail={vi.fn()} now={() => NOW} />);
    expect(await screen.findByText(/Saved copy from/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Details: 1 Main St' })).toBeInTheDocument();
  });

  it('says the schedule could not be loaded when there is no saved copy', async () => {
    const api: CalendarApi = { ...fakeApi([]), listSchedule: vi.fn(() => Promise.reject(new Error('down'))) };
    render(<CalendarScreen network={onlineNetwork} api={api} cache={createMemoryHubReadCache()} origin={ORIGIN} onOpenDetail={vi.fn()} now={() => NOW} />);
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument());
  });
});

describe('CalendarScreen reschedule', () => {
  it('moves an entry to the chosen date and time', async () => {
    const user = userEvent.setup();
    const reschedule = vi.fn(() => Promise.resolve());
    const api = {
      listSchedule: vi.fn(() =>
        Promise.resolve([
          { id: 'a', address: '1 Main St', clientName: 'Jane', status: 'scheduled', date: '2026-12-17', publishedVersionNumber: null, startMs: new Date(2026, 11, 17, 10, 30).getTime(), rawDate: '2026-12-17T10:30', inspectorId: null, inspectorName: null },
        ]),
      ),
      reschedule,
      listInspectors: vi.fn(() => Promise.reject(new HubError('refused', 403))),
      reassign: vi.fn(() => Promise.resolve()),
    };
    render(<CalendarScreen network={onlineNetwork} api={api} cache={createMemoryHubReadCache()} origin={ORIGIN} onOpenDetail={vi.fn()} now={() => NOW} />);
    await user.click(await screen.findByRole('button', { name: 'Reschedule: 1 Main St' }));
    const dateField = screen.getByLabelText('New date');
    expect(dateField).toHaveValue('2026-12-17');
    expect(screen.getByLabelText('New time')).toHaveValue('10:30');
    await user.clear(dateField);
    await user.type(dateField, '2026-12-18');
    await user.click(screen.getByRole('button', { name: 'Save new time' }));
    expect(reschedule).toHaveBeenCalledWith('a', new Date(2026, 11, 18, 10, 30).getTime());
    expect(await screen.findByText(/Rescheduled/)).toBeInTheDocument();
  });

  it('names a blocked overlap instead of a generic failure', async () => {
    const user = userEvent.setup();
    const api = {
      listSchedule: vi.fn(() =>
        Promise.resolve([
          { id: 'a', address: '1 Main St', clientName: null, status: 'scheduled', date: '2026-12-17', publishedVersionNumber: null, startMs: null, rawDate: '2026-12-17', inspectorId: null, inspectorName: null },
        ]),
      ),
      reschedule: vi.fn(() => Promise.reject(new HubError('refused', 409))),
      listInspectors: vi.fn(() => Promise.reject(new HubError('refused', 403))),
      reassign: vi.fn(() => Promise.resolve()),
    };
    render(<CalendarScreen network={onlineNetwork} api={api} cache={createMemoryHubReadCache()} origin={ORIGIN} onOpenDetail={vi.fn()} now={() => NOW} />);
    await user.click(await screen.findByRole('button', { name: 'Reschedule: 1 Main St' }));
    await user.click(screen.getByRole('button', { name: 'Save new time' }));
    expect(await screen.findByText(/overlaps other work/)).toBeInTheDocument();
  });
});

describe('CalendarScreen reassign', () => {
  it('reassigns the lead inspector through the schedule route, keeping the booked time', async () => {
    const user = userEvent.setup();
    const reassign = vi.fn(() => Promise.resolve());
    const reschedule = vi.fn(() => Promise.resolve());
    const api = {
      listSchedule: vi.fn(() =>
        Promise.resolve([
          { id: 'a', address: '1 Main St', clientName: 'Jane', status: 'scheduled', date: '2026-12-17', publishedVersionNumber: null, startMs: new Date(2026, 11, 17, 10, 30).getTime(), rawDate: '2026-12-17T10:30', inspectorId: 'user-ivy', inspectorName: 'Ivy Inspector' },
        ]),
      ),
      reschedule,
      reassign,
      listInspectors: vi.fn(() =>
        Promise.resolve([
          { id: 'user-ivy', email: 'ivy@example.test', role: 'inspector' },
          { id: 'user-max', email: 'max@example.test', role: 'inspector' },
        ]),
      ),
    };
    render(<CalendarScreen network={onlineNetwork} api={api} cache={createMemoryHubReadCache()} origin={ORIGIN} onOpenDetail={vi.fn()} now={() => NOW} />);
    expect(await screen.findByText(/Ivy Inspector/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reschedule: 1 Main St' }));
    const picker = await screen.findByLabelText('Inspector');
    expect(picker).toHaveValue('user-ivy');
    await user.selectOptions(picker, 'user-max');
    await user.click(screen.getByRole('button', { name: 'Save new time' }));
    expect(reassign).toHaveBeenCalledWith('a', new Date(2026, 11, 17, 10, 30).getTime(), 'user-max');
    expect(reschedule).not.toHaveBeenCalled();
  });

  it('offers no picker when the server refuses the inspector list', async () => {
    const user = userEvent.setup();
    const api = {
      listSchedule: vi.fn(() =>
        Promise.resolve([
          { id: 'a', address: '1 Main St', clientName: null, status: 'scheduled', date: '2026-12-17', publishedVersionNumber: null, startMs: null, rawDate: '2026-12-17', inspectorId: null, inspectorName: null },
        ]),
      ),
      reschedule: vi.fn(() => Promise.resolve()),
      listInspectors: vi.fn(() => Promise.reject(new HubError('refused', 403))),
      reassign: vi.fn(() => Promise.resolve()),
    };
    render(<CalendarScreen network={onlineNetwork} api={api} cache={createMemoryHubReadCache()} origin={ORIGIN} onOpenDetail={vi.fn()} now={() => NOW} />);
    await user.click(await screen.findByRole('button', { name: 'Reschedule: 1 Main St' }));
    expect(screen.queryByLabelText('Inspector')).toBeNull();
    expect(screen.getByLabelText('New date')).toBeInTheDocument();
  });
});

describe('TabBar', () => {
  it('offers the four worded tabs and marks the current one', async () => {
    const onSelect = vi.fn();
    const { container } = render(<TabBar current="calendar" onSelect={onSelect} />);
    // The tab row follows the wide Screen tiers so its edges align with the content card.
    expect(container.querySelector('nav > div')?.className).toContain('lg:max-w-5xl');
    expect(container.querySelector('nav > div')?.className).toContain('xl:max-w-6xl');
    // The same 1rem side padding as the Screen frame, so the edges align
    // even just above a breakpoint where the card is padding-bound.
    expect(container.querySelector('nav')?.className).toContain('md:px-4');
    for (const label of ['Work', 'Calendar', 'Messages', 'More']) {
      expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'Calendar' })).toHaveAttribute('aria-current', 'page');
    await userEvent.setup().click(screen.getByRole('button', { name: 'More' }));
    expect(onSelect).toHaveBeenCalledWith('more');
  });
});

describe('CalendarScreen stale loads', () => {
  it('a slow range load never paints over the range stepped to after it', async () => {
    const user = userEvent.setup();
    let resolveFirst: ((value: ScheduleEntry[]) => void) | undefined;
    const entry = (id: string, address: string, date: string): ScheduleEntry => ({
      id,
      address,
      clientName: null,
      status: 'scheduled',
      date,
      publishedVersionNumber: null,
      startMs: null,
      rawDate: date,
      inspectorId: null,
      inspectorName: null,
    });
    const api: CalendarApi = {
      ...fakeApi([]),
      listSchedule: vi.fn((from: string) =>
        from === '2026-12-14'
          ? new Promise<ScheduleEntry[]>((resolve) => {
              resolveFirst = resolve;
            })
          : Promise.resolve([entry('b', '2 Oak Ave', '2026-12-22')]),
      ),
    };
    render(<CalendarScreen network={onlineNetwork} api={api} cache={createMemoryHubReadCache()} origin={ORIGIN} onOpenDetail={vi.fn()} now={() => NOW} />);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('button', { name: 'Details: 2 Oak Ave' })).toBeInTheDocument();
    if (resolveFirst === undefined) throw new Error('the initial range load never started');
    await act(async () => resolveFirst?.([entry('a', '1 Main St', '2026-12-17')]));
    expect(screen.getByRole('button', { name: 'Details: 2 Oak Ave' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Details: 1 Main St' })).toBeNull();
  });
});

// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { HomeOverview, greetingFor } from './HomeOverview';
import { SHELL_STRINGS } from './shell-strings';
import type { WorkListSnapshot, WorkListRow } from './worklist/model';

afterEach(cleanup);

function row(overrides: Partial<WorkListRow>): WorkListRow {
  return {
    id: Math.random().toString(36).slice(2),
    title: null,
    group: 'unscheduled',
    scheduledAt: null,
    pinned: false,
    canPin: false,
    canUnpin: false,
    downloaded: false,
    publishedVersion: null,
    canDownload: false,
    serverPhotos: null,
    lastError: null,
    createdLocally: false,
    blocked: 'none',
    waiting: 0,
    needAttention: 0,
    orphaned: 0,
    removable: false,
    neverSent: false,
    namedByPlan: false,
    ...overrides,
  };
}

function snapshot(rows: WorkListRow[], company: string | null = 'Important New Inspection'): WorkListSnapshot {
  return {
    rows,
    updatedAt: null,
    failedOutbox: [],
    failedMedia: [],
    repair: { rows: [], foreign: 0, orphanMedia: [], foreignMedia: 0 },
    company,
    reconcile: {} as WorkListSnapshot['reconcile'],
  };
}

describe('HomeOverview', () => {
  it('derives the four counts from the snapshot', () => {
    const rows = [
      row({ group: 'today', downloaded: true, publishedVersion: null }), // upcoming + in progress
      row({ group: 'tomorrow', downloaded: false }), // upcoming
      row({ group: 'overdue', downloaded: true, publishedVersion: 2, needAttention: 1 }), // attention + recent
      row({ group: 'later', downloaded: true, publishedVersion: 1 }), // upcoming + recent
    ];
    render(<HomeOverview snapshot={snapshot(rows)} />);
    expect(screen.getByText('UPCOMING')).toBeInTheDocument();
    expect(screen.getByText('IN PROGRESS')).toBeInTheDocument();
    expect(screen.getByText('NEEDS ATTENTION')).toBeInTheDocument();
    expect(screen.getByText('RECENT REPORTS')).toBeInTheDocument();
    // upcoming = 3 (today, tomorrow, later), in progress = 1, attention = 1, recent = 2
    const counts = screen.getAllByText(/^\d+$/).map((n) => n.textContent);
    expect(counts).toEqual(['3', '1', '1', '2']);
  });

  it('shows the tenant name in the greeting and the on-device label', () => {
    render(<HomeOverview snapshot={snapshot([], 'Acme Inspections')} />);
    expect(screen.getByRole('heading', { name: /Acme Inspections/ })).toBeInTheDocument();
    expect(screen.getByText('On this device')).toBeInTheDocument();
  });

  it('falls back to a greeting without a company name', () => {
    render(<HomeOverview snapshot={snapshot([], null)} />);
    expect(screen.getByRole('heading', { name: /Good|Bon|morning|afternoon|evening/i })).toBeInTheDocument();
  });
});

describe('greetingFor', () => {
  it('picks the greeting by hour', () => {
    const strings = SHELL_STRINGS.en;
    expect(greetingFor(8, strings)).toBe('Good morning');
    expect(greetingFor(14, strings)).toBe('Good afternoon');
    expect(greetingFor(21, strings)).toBe('Good evening');
  });
});

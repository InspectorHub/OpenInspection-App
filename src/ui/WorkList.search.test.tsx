// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderList } from './test-support/worklist-render';
import { at, createListWorld, seedCached, seedPkg, type ListWorld } from './test-support/worklist-world';
import { rowMatchesQuery } from './worklist/format';

let w: ListWorld;

beforeEach(async () => {
  w = await createListWorld();
});
afterEach(cleanup);

describe('rowMatchesQuery', () => {
  it('matches the address case-insensitively, and the id', () => {
    const row = { id: 'abcdefghijkl', title: '12 Oak Street' };
    expect(rowMatchesQuery(row, 'oak')).toBe(true);
    expect(rowMatchesQuery(row, 'OAK STREET')).toBe(true);
    expect(rowMatchesQuery(row, 'cdef')).toBe(true);
    expect(rowMatchesQuery(row, 'elm')).toBe(false);
  });

  it('an empty search matches everything, and a row with no address matches on its id alone', () => {
    expect(rowMatchesQuery({ id: 'abcdefghijkl', title: null }, '')).toBe(true);
    expect(rowMatchesQuery({ id: 'abcdefghijkl', title: null }, '  ')).toBe(true);
    expect(rowMatchesQuery({ id: 'abcdefghijkl', title: null }, 'abcd')).toBe(true);
    expect(rowMatchesQuery({ id: 'abcdefghijkl', title: null }, 'oak')).toBe(false);
  });
});

describe('WorkList search', () => {
  it('filters rows by address or id across groups, and shows the date on overdue rows', async () => {
    await seedPkg(w.db, { id: 'overdue1', scheduledAt: at(-2) });
    await seedCached(w.db, 'overdue1', '90 Quarry Street');
    await seedPkg(w.db, { id: 'today1', scheduledAt: at(0) });
    await seedCached(w.db, 'today1', '12 Oak Street');
    renderList(w.stack);
    await screen.findByTestId('row-today1');
    expect(screen.getByRole('heading', { level: 2, name: 'Overdue' })).toBeInTheDocument();
    expect(screen.getByTestId('row-overdue1')).toHaveTextContent(/Oct 24/);
    const user = userEvent.setup();
    const search = screen.getByLabelText('Search inspections');
    await user.type(search, 'quarry');
    expect(screen.getByTestId('row-overdue1')).toBeInTheDocument();
    expect(screen.queryByTestId('row-today1')).toBeNull();
    expect(screen.queryByRole('heading', { level: 2, name: 'Today' })).toBeNull();
    await user.clear(search);
    await user.type(search, 'today1');
    expect(screen.queryByTestId('row-overdue1')).toBeNull();
    expect(screen.getByTestId('row-today1')).toBeInTheDocument();
  });

  it('says so when nothing matches, and clearing the search brings the rows back', async () => {
    await seedPkg(w.db, { id: 'today1', scheduledAt: at(0) });
    await seedCached(w.db, 'today1', '12 Oak Street');
    renderList(w.stack);
    await screen.findByTestId('row-today1');
    const user = userEvent.setup();
    const search = screen.getByLabelText('Search inspections');
    await user.type(search, 'zzz-no-such-place');
    expect(screen.getByText(/no inspections match/i)).toBeInTheDocument();
    expect(screen.queryByTestId('row-today1')).toBeNull();
    await user.clear(search);
    expect(await screen.findByTestId('row-today1')).toBeInTheDocument();
  });

  it('control: with nothing downloaded there is no search box', async () => {
    renderList(w.stack);
    expect(await screen.findByText(/no inspections downloaded yet/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Search inspections')).toBeNull();
  });
});

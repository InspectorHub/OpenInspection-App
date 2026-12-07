// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderList } from './test-support/worklist-render';
import { at, createListWorld, seedPkg, seedQueued, type ListWorld } from './test-support/worklist-world';

let w: ListWorld;

beforeEach(async () => {
  w = await createListWorld();
});
afterEach(cleanup);

async function seedFailed(): Promise<void> {
  await seedPkg(w.db, { id: 'a', scheduledAt: at(0) });
  await seedQueued(w.db, { key: 'k1', seq: 1, inspectionId: 'a', state: 'failed', error: 'validation_failed', payload: '{"note":"héllo"}', op: 'inspection.update' });
}

async function seedRepair(seq = 1): Promise<void> {
  await seedQueued(w.db, { key: 'u1', seq, inspectionId: null, state: 'failed', error: 'rejected', payload: '{"client":"Pat Example"}' });
}

describe('the attention summary above the list', () => {
  it('control: with nothing needing attention there is no summary', async () => {
    await seedPkg(w.db, { id: 'a', scheduledAt: at(0) });
    renderList(w.stack);
    expect(await screen.findByTestId('row-a')).toBeInTheDocument();
    expect(screen.queryByText(/needs attention/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Review' })).toBeNull();
  });

  it('one failed change is one item, and Review takes the person to the failed panel', async () => {
    await seedFailed();
    renderList(w.stack);
    expect(await screen.findByText('1 item needs attention.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Review' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Needs attention' }));
  });

  it('counts failed, repair and removed inspections together, and Review goes to the first panel below the list', async () => {
    await seedFailed();
    await seedRepair(2);
    await seedPkg(w.db, { id: 'q', scheduledAt: at(0), quarantine: 'reconcile_missing' });
    renderList(w.stack);
    expect(await screen.findByText('3 items need attention.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Review' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Needs attention' }));
  });

  it('with only repair rows Review takes the person to the repair panel', async () => {
    await seedPkg(w.db, { id: 'a', scheduledAt: at(0) });
    await seedRepair();
    renderList(w.stack);
    expect(await screen.findByText('1 item needs attention.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Review' }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Queued changes to review' }));
  });

  it('with only a removed inspection the summary is there and Review does nothing harmful', async () => {
    await seedPkg(w.db, { id: 'q', scheduledAt: at(0), quarantine: 'reconcile_missing' });
    renderList(w.stack);
    expect(await screen.findByText('1 item needs attention.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Review' }));
    expect(screen.getByText('1 item needs attention.')).toBeInTheDocument();
  });
});

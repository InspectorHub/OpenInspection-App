// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HubError, type HubApi } from '../hub/api';
import { TrashScreen } from './TrashScreen';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

const ITEM = {
  id: 'i9',
  address: '9 Gone St',
  status: 'scheduled',
  deletedAt: '2026-12-10T15:00:00.000Z',
  deletedByName: 'Ivy Inspector',
  purgeAt: '2027-01-09T15:00:00.000Z',
};

function fakeApi(overrides: Partial<HubApi> = {}): HubApi {
  return {
    listTrash: vi.fn(() => Promise.resolve({ inspections: [ITEM], retentionDays: 30 })),
    restoreTrashed: vi.fn(() => Promise.resolve()),
    purgeTrashed: vi.fn(() => Promise.resolve()),
    ...overrides,
  } as unknown as HubApi;
}

describe('TrashScreen', () => {
  it('lists the bin with its retention wording and restores an inspection', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(<TrashScreen network={onlineNetwork} api={api} onBack={vi.fn()} />);
    expect(await screen.findByText('9 Gone St')).toBeInTheDocument();
    expect(screen.getByText(/Deleted .* by Ivy Inspector · Permanently erased/)).toBeInTheDocument();
    expect(screen.getByText(/stay here for 30 days/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Restore' }));
    expect(api.restoreTrashed).toHaveBeenCalledWith('i9');
    expect(await screen.findByText('The recycle bin is empty.')).toBeInTheDocument();
  });

  it('asks before deleting permanently, and only then erases', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(<TrashScreen network={onlineNetwork} api={api} onBack={vi.fn()} />);
    await screen.findByText('9 Gone St');

    await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByText(/Signer records and signing audit entries are kept/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.purgeTrashed).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete permanently' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(dialog.querySelectorAll('button')[0] as HTMLButtonElement);
    expect(api.purgeTrashed).toHaveBeenCalledWith('i9');
    expect(await screen.findByText('The recycle bin is empty.')).toBeInTheDocument();
  });

  it('says plainly when the role is refused the bin', async () => {
    const api = fakeApi({ listTrash: vi.fn(() => Promise.reject(new HubError('refused', 403))) });
    render(<TrashScreen network={onlineNetwork} api={api} onBack={vi.fn()} />);
    expect(await screen.findByText(/not available for your role/)).toBeInTheDocument();
  });
});

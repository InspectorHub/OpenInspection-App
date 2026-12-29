// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HubApi } from '../hub/api';
import { AccountScreen } from './AccountScreen';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

function fakeApi(overrides: Partial<HubApi> = {}): HubApi {
  return {
    getProfile: vi.fn(() =>
      Promise.resolve({
        name: 'Ivy Inspector',
        email: 'ivy@example.test',
        phone: '+15551234567',
        signatureEnabled: true,
        timezone: null,
        dateFormat: null,
        timeFormat: '24h',
      }),
    ),
    updateProfile: vi.fn(() => Promise.resolve()),
    getNotificationPreferences: vi.fn(() =>
      Promise.resolve({
        alwaysSent: [{ id: 'password-reset', label: 'Password reset', channels: ['email'] }],
        youChoose: [
          { id: 'booking-created', label: 'New booking', channels: { email: true, sms: false, in_app: true, push: null } },
        ],
      }),
    ),
    setNotificationPreference: vi.fn(() => Promise.resolve()),
    ...overrides,
  } as unknown as HubApi;
}

describe('AccountScreen', () => {
  it('loads the profile and saves edits through the profile route', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<AccountScreen network={onlineNetwork} api={api} onBack={vi.fn()} />);
    expect(await screen.findByDisplayValue('Ivy Inspector')).toBeInTheDocument();
    expect(screen.getByText('ivy@example.test')).toBeInTheDocument();
    const phone = screen.getByLabelText('Phone');
    await user.clear(phone);
    await user.type(phone, '+15557654321');
    await user.selectOptions(screen.getByLabelText('Date format'), 'iso');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    await waitFor(() =>
      expect(api.updateProfile).toHaveBeenCalledWith({
        name: 'Ivy Inspector',
        phone: '+15557654321',
        signatureEnabled: true,
        timezone: '',
        dateFormat: 'iso',
        timeFormat: '24h',
      }),
    );
    expect(await screen.findByText('Profile saved.')).toBeInTheDocument();
  });

  it('toggles one notification channel and lists what is always sent', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    render(<AccountScreen network={onlineNetwork} api={api} onBack={vi.fn()} />);
    const sms = await screen.findByRole('checkbox', { name: 'New booking: Text' });
    expect(sms).not.toBeChecked();
    await user.click(sms);
    await waitFor(() => expect(api.setNotificationPreference).toHaveBeenCalledWith('booking-created', 'sms', true));
    expect(screen.getByText('Password reset')).toBeInTheDocument();
    expect(screen.getByText(/cannot be switched off/)).toBeInTheDocument();
  });

  it('puts the toggle back when the save fails', async () => {
    const user = userEvent.setup();
    const api = fakeApi({ setNotificationPreference: vi.fn(() => Promise.reject(new Error('down'))) });
    render(<AccountScreen network={onlineNetwork} api={api} onBack={vi.fn()} />);
    const email = await screen.findByRole('checkbox', { name: 'New booking: Email' });
    expect(email).toBeChecked();
    await user.click(email);
    expect(await screen.findByText(/could not be saved/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'New booking: Email' })).toBeChecked();
  });
  it('offers the push channel only when the server offers it, and toggles it like the others', async () => {
    const user = userEvent.setup();
    // The default fake is an older server: no push channel, no push checkbox.
    const older = fakeApi();
    const first = render(<AccountScreen network={onlineNetwork} api={older} onBack={vi.fn()} />);
    await screen.findByRole('checkbox', { name: 'New booking: Email' });
    expect(screen.queryByRole('checkbox', { name: 'New booking: Push' })).toBeNull();
    first.unmount();

    const api = fakeApi({
      getNotificationPreferences: vi.fn(() =>
        Promise.resolve({
          alwaysSent: [],
          youChoose: [
            { id: 'booking-created', label: 'New booking', channels: { email: true, sms: false, in_app: true, push: false } },
          ],
        }),
      ),
    });
    render(<AccountScreen network={onlineNetwork} api={api} onBack={vi.fn()} />);
    const push = await screen.findByRole('checkbox', { name: 'New booking: Push' });
    expect(push).not.toBeChecked();
    await user.click(push);
    await waitFor(() => expect(api.setNotificationPreference).toHaveBeenCalledWith('booking-created', 'push', true));
    expect(screen.getByRole('checkbox', { name: 'New booking: Push' })).toBeChecked();
  });
});

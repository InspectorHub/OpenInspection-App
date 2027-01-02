// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DesktopSettingsPort } from '../desktop/updater-port';
import { UpdatePanel } from './UpdatePanel';

afterEach(cleanup);

function desktop(updater: DesktopSettingsPort['updater'], over: Partial<DesktopSettingsPort> = {}): DesktopSettingsPort {
  return {
    appVersion: '0.1.1',
    updater,
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    installAndRestart: vi.fn(async () => 'restarting' as const),
    openLogs: vi.fn(),
    openDataFolder: vi.fn(),
    ...over,
  };
}

function renderPanel(over: Partial<React.ComponentProps<typeof UpdatePanel>> = {}) {
  return render(
    <UpdatePanel
      tone="recommended"
      title="Update available"
      body="A new version is ready."
      platform="windows"
      downloadUrl={null}
      openExternal={vi.fn()}
      {...over}
    />,
  );
}

describe('UpdatePanel', () => {
  it('repeated taps while a restart is in flight start only one install', async () => {
    let release: ((value: 'blocked-uploads') => void) | undefined;
    const installAndRestart = vi.fn(
      () =>
        new Promise<'blocked-uploads'>((resolve) => {
          release = resolve;
        }),
    );
    renderPanel({ desktop: desktop({ kind: 'ready', version: '0.2.0' }, { installAndRestart }) });
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'Restart to update' });
    await user.click(button);
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).not.toBeDisabled();
    await user.click(button);
    await user.click(button);
    expect(installAndRestart).toHaveBeenCalledTimes(1);
    if (release === undefined) throw new Error('restart never started');
    await act(async () => release?.('blocked-uploads'));
    expect(await screen.findByText('Finish uploading before restarting to update.')).toBeInTheDocument();
    expect(button).not.toHaveAttribute('aria-busy');
  });

  it('downloading and checking keep the button focusable and busy, not disabled', () => {
    renderPanel({ desktop: desktop({ kind: 'downloading', percent: 40 }) });
    const downloading = screen.getByRole('button', { name: /Downloading update/ });
    expect(downloading).not.toBeDisabled();
    expect(downloading).toHaveAttribute('aria-disabled', 'true');
    cleanup();
    renderPanel({ desktop: desktop({ kind: 'checking' }) });
    const checking = screen.getByRole('button', { name: /Checking for updates/ });
    expect(checking).not.toBeDisabled();
    expect(checking).toHaveAttribute('aria-disabled', 'true');
  });

  it('a required notice offers no Dismiss even when a dismiss handler is supplied', () => {
    renderPanel({ tone: 'required', onDismiss: vi.fn() });
    expect(screen.queryByRole('button', { name: 'Dismiss update notice' })).toBeNull();
    cleanup();
    renderPanel({ tone: 'recommended', onDismiss: vi.fn() });
    expect(screen.getByRole('button', { name: 'Dismiss update notice' })).toBeInTheDocument();
  });
});

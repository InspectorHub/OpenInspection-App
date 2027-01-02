// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryKeyValue } from '../platform/kv';
import { resetAppearanceForTests } from './appearance';
import { MobileDrawer } from './MobileDrawer';

afterEach(() => { cleanup(); resetAppearanceForTests(); });

function renderDrawer(overrides: Partial<React.ComponentProps<typeof MobileDrawer>> = {}) {
  const kv = createMemoryKeyValue();
  const props: React.ComponentProps<typeof MobileDrawer> = {
    open: true,
    onClose: vi.fn(),
    roleLabel: 'Owner',
    email: 'owner@example.com',
    tenantName: 'Acme Inspections',
    kv,
    onNavigate: vi.fn(),
    onSurface: vi.fn(),
    onSettings: vi.fn(),
    onWeb: vi.fn(),
    signOut: <button type="button">Sign out</button>,
    ...overrides,
  };
  return { kv, props, ...render(<MobileDrawer {...props} />) };
}

describe('MobileDrawer', () => {
  it('shows the workspace and web groups and the account block', () => {
    renderDrawer();
    expect(screen.getByText('WORKSPACE')).toBeInTheDocument();
    expect(screen.getByText('WEB')).toBeInTheDocument();
    expect(screen.getByText('owner@example.com')).toBeInTheDocument();
    expect(screen.getByText('Owner')).toBeInTheDocument();
    expect(screen.getByText('Acme Inspections')).toBeInTheDocument();
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    const { props } = renderDrawer();
    await user.keyboard('{Escape}');
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it('opens a web link in the browser', async () => {
    const user = userEvent.setup();
    const { props } = renderDrawer();
    await user.click(screen.getByRole('button', { name: /Metrics/ }));
    expect(props.onWeb).toHaveBeenCalledWith('/metrics');
  });

  it('navigates to an internal tab and closes', async () => {
    const user = userEvent.setup();
    const { props } = renderDrawer();
    await user.click(screen.getByRole('button', { name: 'Calendar' }));
    expect(props.onNavigate).toHaveBeenCalledWith('calendar');
    expect(props.onClose).toHaveBeenCalled();
  });

  it('renders nothing when closed', () => {
    renderDrawer({ open: false });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('MobileDrawer focus trap', () => {
  it('Tab from the last control wraps to the first inside the drawer', async () => {
    const user = userEvent.setup();
    renderDrawer();
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    signOut.focus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(signOut).toHaveFocus();
  });

  it('yields Tab and Escape to a modal stacked over the drawer', async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderDrawer();
    rerender(
      <>
        <MobileDrawer {...props} />
        <div role="alertdialog" aria-modal="true" aria-label="Prompt">
          <button type="button">Allow</button>
          <button type="button">Not now</button>
        </div>
      </>,
    );
    const allow = screen.getByRole('button', { name: 'Allow' });
    allow.focus();
    await user.tab();
    // Focus moves within the prompt, never pulled back into the drawer.
    expect(screen.getByRole('button', { name: 'Not now' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(props.onClose).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobileHeader } from './MobileHeader';

afterEach(cleanup);

describe('MobileHeader', () => {
  it('shows the tenant name and falls back to the product name', () => {
    const { rerender } = render(<MobileHeader tenantName="Acme Inspections" onNotifications={vi.fn()} onMenu={vi.fn()} />);
    expect(screen.getByText('Acme Inspections')).toBeInTheDocument();
    rerender(<MobileHeader tenantName={null} onNotifications={vi.fn()} onMenu={vi.fn()} />);
    expect(screen.getByText('InspectorHub')).toBeInTheDocument();
  });

  it('shows the unread badge and fires the callbacks', async () => {
    const user = userEvent.setup();
    const onNotifications = vi.fn();
    const onMenu = vi.fn();
    render(<MobileHeader tenantName="Acme" unreadNotifications={4} onNotifications={onNotifications} onMenu={onMenu} />);
    expect(screen.getByText('4')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open notifications' }));
    expect(onNotifications).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(onMenu).toHaveBeenCalledTimes(1);
  });

  it('caps the badge at 99+', () => {
    render(<MobileHeader unreadNotifications={120} onNotifications={vi.fn()} onMenu={vi.fn()} />);
    expect(screen.getByText('99+')).toBeInTheDocument();
  });
});

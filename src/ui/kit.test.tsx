// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Button } from './kit';

afterEach(cleanup);

describe('kit Button busy state', () => {
  it('keeps focus while busy, announces aria-busy, and drops clicks', async () => {
    const onClick = vi.fn();
    function Harness() {
      const [busy, setBusy] = useState(false);
      return (
        <Button
          busy={busy}
          onClick={() => {
            onClick();
            setBusy(true);
          }}
        >
          Save
        </Button>
      );
    }
    const user = userEvent.setup();
    render(<Harness />);
    const button = screen.getByRole('button', { name: 'Save' });
    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    await user.click(button);
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(button).toHaveFocus();
  });

  it('a busy click does not bubble to an ancestor handler', async () => {
    const parent = vi.fn();
    const own = vi.fn();
    render(
      <div onClick={parent}>
        <Button busy onClick={own}>
          Save
        </Button>
      </div>,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save' }));
    expect(own).not.toHaveBeenCalled();
    expect(parent).not.toHaveBeenCalled();
  });

  it('a genuinely disabled button is still disabled (control)', () => {
    render(<Button disabled>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});

// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ExportResult } from './ExportResult';
import { focusableDescendants } from './modal-trap';

afterEach(cleanup);

describe('focusableDescendants', () => {
  it('lists buttons, links, inputs and tabindex elements in document order, skipping disabled', () => {
    const { container } = render(
      <div>
        <a href="#x">link</a>
        <button type="button" disabled>
          off
        </button>
        <input aria-label="field" />
        <span tabIndex={0}>tabbable</span>
        <span tabIndex={-1}>not tabbable</span>
      </div>,
    );
    expect(focusableDescendants(container).map((element) => element.textContent || element.getAttribute('aria-label'))).toEqual([
      'link',
      'field',
      'tabbable',
    ]);
  });
});

describe('ExportResult focus trap', () => {
  it('Tab wraps inside the result and focus returns to the opener on close', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open result
          </button>
          {open && (
            <ExportResult title="Done" onClose={() => setOpen(false)}>
              <button type="button">Details</button>
            </ExportResult>
          )}
        </>
      );
    }
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Open result' }));
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Details' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Open result' })).toHaveFocus();
  });
});

// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';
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

describe('focusableDescendants ordering and exclusions', () => {
  it('orders positive tabindex first (ascending), then document order; skips negative, hidden inputs and aria-hidden subtrees', () => {
    const { container } = render(
      <div>
        <button type="button">natural</button>
        <span tabIndex={3}>third</span>
        <span tabIndex={1}>first</span>
        <span tabIndex={-2}>programmatic only</span>
        <input type="hidden" aria-label="hidden field" />
        <div aria-hidden="true">
          <button type="button">behind aria-hidden</button>
        </div>
        <span tabIndex={0}>zero</span>
        <span tabIndex={2}>second</span>
      </div>,
    );
    expect(focusableDescendants(container).map((element) => element.textContent)).toEqual([
      'first',
      'second',
      'third',
      'natural',
      'zero',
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

  it('focus returns to the original trigger when a confirm dialog is replaced by the result', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [stage, setStage] = useState<'idle' | 'confirm' | 'result'>('idle');
      return (
        <>
          <button type="button" onClick={() => setStage('confirm')}>
            Export
          </button>
          {stage === 'confirm' && (
            <ConfirmDialog
              title="Export?"
              description="D"
              confirmLabel="Go"
              busy={false}
              error={null}
              onConfirm={() => setStage('result')}
              onCancel={() => setStage('idle')}
            />
          )}
          {stage === 'result' && (
            <ExportResult title="Done" onClose={() => setStage('idle')}>
              <p>Finished</p>
            </ExportResult>
          )}
        </>
      );
    }
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Export' }));
    await user.click(screen.getByRole('button', { name: 'Go' }));
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('button', { name: 'Export' })).toHaveFocus();
  });
});

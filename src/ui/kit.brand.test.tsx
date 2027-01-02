// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Screen } from './kit';

afterEach(() => cleanup());

describe('Screen width', () => {
  it('keeps form screens narrow at every width', () => {
    const { container } = render(<Screen><p>content</p></Screen>);
    const main = container.querySelector('main')?.className ?? '';
    expect(main).toContain('max-w-md');
    expect(main).not.toContain('lg:max-w-5xl');
    expect(main).not.toContain('xl:max-w-6xl');
  });

  it('steps wide screens up with the viewport, to 6xl on desktop', () => {
    const { container } = render(<Screen wide><p>content</p></Screen>);
    const main = container.querySelector('main')?.className ?? '';
    expect(main).toContain('max-w-md');
    expect(main).toContain('md:max-w-2xl');
    expect(main).toContain('lg:max-w-5xl');
    expect(main).toContain('xl:max-w-6xl');
  });
});

describe('Screen brand', () => {
  it('renders the product name by default on standalone screens', () => {
    render(<Screen><p>content</p></Screen>);
    expect(screen.queryByText('InspectorHub')).not.toBeNull();
  });

  it('omits the brand line when a screen sits under MobileHeader', () => {
    render(<Screen brand={null}><p>content</p></Screen>);
    expect(screen.queryByText('InspectorHub')).toBeNull();
  });
});

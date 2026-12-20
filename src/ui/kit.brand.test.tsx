// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Screen } from './kit';

afterEach(() => cleanup());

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

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TabButton } from './TabButton';

afterEach(cleanup);

describe('TabButton', () => {
  it('renders the brand tab in the fixed 2140 orange in every active state', () => {
    const { rerender } = render(
      <TabButton label="2140.wtf" active={false} onClick={vi.fn()} brand />,
    );
    const tab = screen.getByRole('button', { name: '2140.wtf' });
    expect(tab.className).toContain('text-[var(--2140-bitcoin)]');
    expect(tab.className).not.toContain('text-muted-foreground');

    rerender(<TabButton label="2140.wtf" active onClick={vi.fn()} brand />);
    expect(tab.className).toContain('text-[var(--2140-bitcoin)]');
    expect(tab.className).not.toContain('text-foreground');
  });

  it('keeps regular tabs using theme foreground and muted tokens', () => {
    const { rerender } = render(<TabButton label="ALL" active={false} onClick={vi.fn()} />);
    const tab = screen.getByRole('button', { name: 'ALL' });
    expect(tab.className).toContain('text-muted-foreground');

    rerender(<TabButton label="ALL" active onClick={vi.fn()} />);
    expect(tab.className).toContain('text-foreground');
  });
});

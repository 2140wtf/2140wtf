import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FipsRelaySettings } from './FipsRelaySettings';

vi.mock('@/hooks/useToast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

describe('FIPS settings privacy disclosure', () => {
  afterEach(() => {
    cleanup();
  });

  it('states that the mesh hides the payload but not traffic metadata', () => {
    render(<FipsRelaySettings />);
    expect(screen.getByText(/traffic metadata/i)).toBeTruthy();
    expect(screen.getByText(/not a privacy network/i)).toBeTruthy();
  });
});

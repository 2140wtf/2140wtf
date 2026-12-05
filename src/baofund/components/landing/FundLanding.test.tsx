import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FundFaq, FundIntroCollapsible, FundTestnetNote } from './FundLanding';

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/bao/fund');
});

afterEach(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('fund landing copy follows the active universe', () => {
  it('calls the demo universe "Demo signet", never testnet', () => {
    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'demo');
    render(<FundIntroCollapsible />);
    fireEvent.click(screen.getByTestId('fund-intro-toggle'));

    expect(screen.getAllByText(/Demo signet/).length).toBeGreaterThan(0);
    expect(screen.getByText(/demo signet rail/i)).toBeInTheDocument();
    // The old copy advertised testnet rails to demo users.
    expect(screen.queryByText(/Bitcoin testnet4 \/ Liquid testnet/)).not.toBeInTheDocument();
  });

  it('keeps testnet wording in the testnet universe', () => {
    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'testnet');
    render(<FundIntroCollapsible />);
    fireEvent.click(screen.getByTestId('fund-intro-toggle'));

    expect(screen.getAllByText(/Bitcoin testnet4 \/ Liquid testnet/).length).toBeGreaterThan(0);
  });

  it('labels the no-value note with the active universe', () => {
    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'demo');
    const { unmount } = render(<FundTestnetNote />);
    expect(screen.getByText(/Demo signet · no real money/)).toBeInTheDocument();
    unmount();

    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'testnet');
    render(<FundTestnetNote />);
    expect(screen.getByText(/Testnet · no real money/)).toBeInTheDocument();
  });

  it('asks "Demo signet vs AI Agents?" in demo', () => {
    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'demo');
    render(<FundFaq />);
    expect(screen.getByText('Demo signet vs AI Agents?')).toBeInTheDocument();
    expect(screen.queryByText('Testnet vs AI Agents?')).not.toBeInTheDocument();
  });
});

import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FundMePanel } from './FundGuides';

// The agent gate is unrelated to rail availability and needs auth providers.
vi.mock('../agents/AgentGateCheck', () => ({
  AgentGateCheck: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/bao/fund');
});

afterEach(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('FundMePanel rail availability follows the active universe', () => {
  it('disables the testnet-only rails in demo and never defaults to one', () => {
    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'demo');
    render(<FundMePanel initialRail="testnet4" onCreate={vi.fn()} />);

    const testnet4 = screen.getByRole('button', { name: /Bitcoin · Testnet4/ });
    const liquid = screen.getByRole('button', { name: /Liquid · Testnet/ });
    expect(testnet4).toBeDisabled();
    expect(liquid).toBeDisabled();
    expect(screen.getAllByText(/Testnet only/)).toHaveLength(2);

    // The unusable testnet default is resolved to the usable Cashu rail, so
    // the panel's steps and create action describe a rail that works here.
    expect(screen.getByRole('button', { name: 'Create campaign - mainnet Cashu' })).toBeInTheDocument();
    expect(screen.queryByText('Get free coins')).not.toBeInTheDocument();

    fireEvent.click(testnet4);
    expect(screen.getByRole('button', { name: 'Create campaign - mainnet Cashu' })).toBeInTheDocument();
  });

  it('keeps the testnet4 and Liquid rails selectable in the testnet universe', () => {
    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'testnet');
    render(<FundMePanel initialRail="testnet4" onCreate={vi.fn()} />);

    const testnet4 = screen.getByRole('button', { name: /Bitcoin · Testnet4/ });
    const liquid = screen.getByRole('button', { name: /Liquid · Testnet/ });
    expect(testnet4).toBeEnabled();
    expect(liquid).toBeEnabled();
    expect(screen.queryByText(/Testnet only/)).not.toBeInTheDocument();
    expect(screen.getByText('Get free coins')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create campaign - free' })).toBeInTheDocument();

    fireEvent.click(liquid);
    expect(screen.getByText('Get free coins')).toBeInTheDocument();
  });
});

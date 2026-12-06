import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FundingCampaignCard, type CampaignCardDraft } from './FundingCampaignCard';

const card = (over: Partial<CampaignCardDraft> = {}): CampaignCardDraft => ({
  id: 'fr_1',
  title: 'Community Mesh',
  description: 'A mesh network for the neighborhood.',
  category: 'infra',
  pledgedSats: 100,
  goalSats: 1000,
  ...over,
});

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, '', '/bao/fund');
});

afterEach(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('deadline copy', () => {
  it('says "No deadline" when the campaign has no source end time', () => {
    render(<FundingCampaignCard campaign={card()} nowSec={1_700_000_000} onFund={vi.fn()} />);
    expect(screen.getByText('No deadline')).toBeInTheDocument();
    expect(screen.queryByText(/\d+d \d+h/)).not.toBeInTheDocument();
    expect(screen.queryByText('Closed')).not.toBeInTheDocument();
  });

  it('keeps rendering the real countdown when one exists', () => {
    const now = 1_700_000_000;
    render(<FundingCampaignCard campaign={card({ endTimeSec: now + 3_600 })} nowSec={now} onFund={vi.fn()} />);
    expect(screen.getByText('1h 0m')).toBeInTheDocument();
    expect(screen.queryByText('No deadline')).not.toBeInTheDocument();
  });

  it('marks a real past deadline closed instead of pretending it is open-ended', () => {
    const now = 1_700_000_000;
    render(<FundingCampaignCard campaign={card({ endTimeSec: now - 60 })} nowSec={now} onFund={vi.fn()} />);
    expect(screen.getByText('Closed')).toBeInTheDocument();
    expect(screen.getByText('Deadline passed')).toBeInTheDocument();
    expect(screen.queryByText('1m')).not.toBeInTheDocument();
  });

  it('treats a legacy 0 deadline as "No deadline" instead of counting down from 1970', () => {
    render(<FundingCampaignCard campaign={card({ endTimeSec: 0 })} nowSec={1_700_000_000} onFund={vi.fn()} />);
    expect(screen.getByText('No deadline')).toBeInTheDocument();
    expect(screen.queryByText(/^\d+m$/)).not.toBeInTheDocument();
    expect(screen.queryByText('Closed')).not.toBeInTheDocument();
  });
});

describe('fund action label follows the active fund universe', () => {
  it('names the demo universe (not testnet) in demo', () => {
    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'demo');
    render(<FundingCampaignCard campaign={card({ frStatus: 'open' })} nowSec={1_700_000_000} onFund={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Fund this project (Demo signet)' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /testnet/i })).not.toBeInTheDocument();
  });

  it('names testnet in the testnet universe', () => {
    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'testnet');
    render(<FundingCampaignCard campaign={card({ frStatus: 'open' })} nowSec={1_700_000_000} onFund={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Fund this project (Testnet)' })).toBeInTheDocument();
  });

  it('keeps the explicit mainnet wording for real-money campaigns', () => {
    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'demo');
    render(
      <FundingCampaignCard
        campaign={card({ frStatus: 'open', mainnetCashu: true, rail: 'cashu' })}
        nowSec={1_700_000_000}
        onFund={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Fund with real Cashu (mainnet)' })).toBeInTheDocument();
  });
});

import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TestApp } from '@/test/TestApp';
import { setFundNetwork } from '@/baofund/lib/fundNetworkStore';
import { BaoCourtPage } from './BaoCourtPage';

vi.mock('@/hooks/useCurrentUser', () => ({ useCurrentUser: () => ({ user: null }) }));

vi.mock('@/baofund/relay/fundFeed', () => ({
  useFundFeed: () => ({ loading: false, error: null, cards: [], source: 'offline', gateViews: new Map(), reload: vi.fn() }),
}));

const panelSpy = vi.fn();
vi.mock('@/baofund/court/CourtPanel', () => ({
  CourtPanel: (props: { myPubkey: string | null; relayUrl: string }) => {
    panelSpy(props);
    return <div data-testid="court-panel" />;
  },
}));

describe('BaoCourtPage', () => {
  beforeEach(() => {
    panelSpy.mockClear();
    try { localStorage.clear(); } catch { /* jsdom storage */ }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    try { window.history.replaceState(null, '', '/'); } catch { /* jsdom */ }
  });

  it('renders the FROST court shell and passes the fund relay', async () => {
    render(
      <TestApp>
        <BaoCourtPage />
      </TestApp>,
    );

    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(/AO Court/);
    expect(screen.getByTestId('court-panel')).toBeInTheDocument();
    expect(panelSpy).toHaveBeenCalledWith(expect.objectContaining({ relayUrl: expect.stringContaining('relay.bao.fund') }));
  });

  it('labels the demo universe honestly and uses the demo relay', async () => {
    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'demo');

    render(
      <TestApp>
        <BaoCourtPage />
      </TestApp>,
    );

    expect(await screen.findByText(/demo court/i)).toBeInTheDocument();
    expect(screen.queryByText(/Liquid testnet · Bitcoin testnet4/)).not.toBeInTheDocument();
    expect(panelSpy).toHaveBeenCalledWith(expect.objectContaining({ relayUrl: 'wss://relay.bao.markets' }));
  });

  it('reacts to a universe switch without a reload', async () => {
    vi.stubEnv('VITE_BAO_FUND_NETWORK', 'demo');

    render(
      <TestApp>
        <BaoCourtPage />
      </TestApp>,
    );

    expect(await screen.findByText(/demo court/i)).toBeInTheDocument();

    act(() => setFundNetwork('testnet'));

    expect(await screen.findByText(/Public Testnet court/i)).toBeInTheDocument();
    expect(screen.queryByText(/demo court/i)).not.toBeInTheDocument();
    expect(panelSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ relayUrl: 'wss://relay.bao.fund' }),
    );
  });
});

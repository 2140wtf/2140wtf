import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { MintDiscoveryPage } from './MintDiscoveryPage';

const state = vi.hoisted(() => ({
  isError: false,
  isFetching: false,
  relayReachable: true,
  options: [] as Array<{
    url: string;
    announcement: undefined;
    recommendations: never[];
    hasBalance: boolean;
    score: number;
  }>,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'a'.repeat(64) } }),
}));

vi.mock('@/hooks/useCashuWalletContext', () => ({
  useCashuWalletContext: () => ({ allMints: [], addCustomMint: vi.fn() }),
}));

vi.mock('@/hooks/useToast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('@/hooks/useMintDiscovery', () => ({
  useMintDiscovery: () => ({
    data: {
      announcements: [],
      recommendations: [],
      relayReachable: state.relayReachable,
    },
    isLoading: false,
    isError: state.isError,
    isFetching: state.isFetching,
    refetch: state.refetch,
  }),
  useSmartMintSelection: () => state.options,
  usePublishMintRecommendation: () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false }),
  useMintInfo: () => ({ data: undefined, isLoading: false, error: null }),
  useMintAuditInfo: () => ({ data: undefined, isLoading: false, error: null }),
}));

function renderPage() {
  return render(
    <TestApp>
      <MintDiscoveryPage />
    </TestApp>,
  );
}

beforeEach(() => {
  state.isError = false;
  state.isFetching = false;
  state.relayReachable = true;
  state.options = [];
  state.refetch.mockReset();
});

describe('MintDiscoveryPage — failed discovery reads are not reported as empty', () => {
  it('shows a retry state instead of "No Cashu mints found" when discovery fails', async () => {
    state.isError = true;

    renderPage();

    expect(await screen.findByText("Couldn't load mint discovery.")).toBeInTheDocument();
    expect(screen.queryByText(/No Cashu mints found/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('still shows the genuine empty-discovery copy for a successful empty read', async () => {
    renderPage();

    expect(await screen.findByText(/No Cashu mints found/)).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load mint discovery.")).not.toBeInTheDocument();
  });

  it('shows a retry state instead of empty copy when the read times out empty', async () => {
    state.relayReachable = false;

    renderPage();

    expect(await screen.findByText("Couldn't reach relays for mint discovery.")).toBeInTheDocument();
    expect(screen.queryByText(/No Cashu mints found/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('keeps partial mint results visible when the read timed out', async () => {
    state.relayReachable = false;
    state.options = [{
      url: 'https://mint.example.com',
      announcement: undefined,
      recommendations: [],
      hasBalance: false,
      score: 0,
    }];

    renderPage();

    expect(await screen.findAllByText('https://mint.example.com')).not.toHaveLength(0);
    expect(screen.queryByText("Couldn't reach relays for mint discovery.")).not.toBeInTheDocument();
  });
});

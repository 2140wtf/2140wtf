import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TestApp } from '@/test/TestApp';
import type { PetsCompanion } from '@/pets/core/lib/pets';

const fetchFundraisers = vi.hoisted(() => vi.fn());

vi.mock('@/lib/baoFundraising', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/baoFundraising')>()),
  fetchFundraisers,
}));

import { PetFundraisingCard } from './PetFundraisingCard';

const companion = {
  event: { pubkey: 'a'.repeat(64), tags: [] },
  name: 'Pip',
} as unknown as PetsCompanion;

beforeEach(() => {
  fetchFundraisers.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('PetFundraisingCard failed reads', () => {
  it('shows an error and retry state instead of claiming the pet has no campaigns', async () => {
    fetchFundraisers.mockRejectedValue(new Error('fund API offline'));
    render(
      <TestApp>
        <PetFundraisingCard companion={companion} />
      </TestApp>,
    );

    expect(await screen.findByText(/Couldn't read this pet's ₿AO Fund campaigns/i, undefined, { timeout: 5_000 })).toBeInTheDocument();
    expect(screen.getByText(/The campaign list is unknown, not empty/i)).toBeInTheDocument();
    expect(screen.queryByText(/No ₿AO Fund campaigns for Pip yet/i)).not.toBeInTheDocument();

    const callsBeforeRetry = fetchFundraisers.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(fetchFundraisers.mock.calls.length).toBeGreaterThan(callsBeforeRetry));
  });
});

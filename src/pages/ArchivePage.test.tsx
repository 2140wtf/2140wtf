import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { TestApp } from '@/test/TestApp';
import { ArchiveSearchBar } from './ArchivePage';

const state = vi.hoisted(() => ({
  data: [] as unknown[],
  isFetching: false,
  isError: false,
  refetch: vi.fn(),
}));

vi.mock('@/hooks/useArchiveSearch', () => ({
  useArchiveSearch: () => ({
    data: state.data,
    isFetching: state.isFetching,
    isError: state.isError,
    refetch: state.refetch,
  }),
}));

function renderBar() {
  return render(
    <TestApp>
      <ArchiveSearchBar />
    </TestApp>,
  );
}

/** Type a query and wait out the 400ms search debounce. */
async function search(query: string) {
  fireEvent.change(await screen.findByPlaceholderText('Search the Internet Archive...'), {
    target: { value: query },
  });
}

beforeEach(() => {
  state.data = [];
  state.isFetching = false;
  state.isError = false;
  state.refetch.mockReset();
});

describe('ArchiveSearchBar — outages are not reported as no results', () => {
  it('shows "Search unavailable" with retry when the archive.org read failed', async () => {
    state.isError = true;

    renderBar();
    await search('doom');

    expect(await screen.findByText('Search unavailable.')).toBeInTheDocument();
    expect(screen.queryByText(/No results found for/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(state.refetch).toHaveBeenCalledTimes(1);
  });

  it('still shows the genuine no-results copy for a successful empty search', async () => {
    renderBar();
    await search('zzz-nothing');

    expect(await screen.findByText(/No results found for/)).toBeInTheDocument();
    expect(screen.queryByText('Search unavailable.')).not.toBeInTheDocument();
  });
});

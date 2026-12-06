import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { nip19 } from 'nostr-tools';

import { TestApp } from '@/test/TestApp';
import { MessageThreadPage } from './MessageThreadPage';

const recipientPubkey = 'b'.repeat(64);
const recipientNpub = nip19.npubEncode(recipientPubkey);

const mocks = vi.hoisted(() => ({
  inbox: {
    conversations: [] as unknown[],
    isLoading: false,
    loadError: null as string | null,
    relayReachable: true,
    retry: vi.fn(),
    addMessage: vi.fn(),
  },
  sendMessage: vi.fn(),
  toast: vi.fn(),
}));

vi.mock('@/hooks/useDmInbox', () => ({
  useDmInbox: () => mocks.inbox,
}));

vi.mock('@/hooks/useNip17SendMessage', () => ({
  useNip17SendMessage: () => ({ sendMessage: mocks.sendMessage, isPending: false }),
}));

vi.mock('@/hooks/useToast', () => ({
  useToast: () => ({ toast: mocks.toast }),
  toast: mocks.toast,
}));

vi.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { pubkey: 'a'.repeat(64) } }),
}));

vi.mock('@/hooks/useDmReadCursors', () => ({
  useDmReadCursors: () => ({ markConversationRead: vi.fn() }),
}));

vi.mock('@/hooks/useAuthor', () => ({
  useAuthor: () => ({ data: { metadata: { name: 'Alice' } } }),
}));

vi.mock('@/hooks/useProfileUrl', () => ({
  useProfileUrl: () => '/alice',
}));

function renderPage() {
  return render(
    <TestApp>
      <Routes>
        <Route path="/messages/:npub" element={<MessageThreadPage />} />
      </Routes>
    </TestApp>,
  );
}

describe('MessageThreadPage honest empty vs failed states', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', `/messages/${recipientNpub}`);
    mocks.inbox.conversations = [];
    mocks.inbox.isLoading = false;
    mocks.inbox.loadError = null;
    mocks.inbox.relayReachable = true;
    mocks.inbox.retry.mockReset();
    mocks.inbox.addMessage.mockReset();
    mocks.sendMessage.mockReset();
    mocks.toast.mockReset();
  });

  it('shows a retryable error instead of "No messages yet" when the inbox read failed', async () => {
    mocks.inbox.loadError = 'relay refused the read';

    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't load this conversation/);
    expect(screen.queryByText('No messages yet. Say hello!')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Message...')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(mocks.inbox.retry).toHaveBeenCalledTimes(1);
  });

  it('shows an unreachable relay error and disables the composer when no relay answered', async () => {
    mocks.inbox.relayReachable = false;

    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Couldn't reach any relay, so messages didn't load/,
    );
    expect(screen.queryByText('No messages yet. Say hello!')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Message...')).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(mocks.inbox.retry).toHaveBeenCalledTimes(1);
  });

  it('shows a skeleton and disables the composer while the inbox is loading', async () => {
    mocks.inbox.isLoading = true;

    renderPage();

    expect(await screen.findByLabelText('Loading conversation')).toBeInTheDocument();
    expect(screen.queryByText('No messages yet. Say hello!')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Message...')).toBeDisabled();
  });

  it('keeps the draft and surfaces the error when a send fails', async () => {
    mocks.sendMessage.mockRejectedValue(new Error('relay rejected the wrap'));

    renderPage();

    expect(await screen.findByText('No messages yet. Say hello!')).toBeInTheDocument();
    const input = screen.getByPlaceholderText('Message...');
    expect(input).not.toBeDisabled();

    fireEvent.change(input, { target: { value: 'hello there' } });
    fireEvent.click(screen.getByRole('button', { name: /send message/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Message failed to send/);
    expect(screen.getByRole('alert')).toHaveTextContent('relay rejected the wrap');
    expect(input).toHaveValue('hello there');
    expect(mocks.toast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Message failed', description: 'relay rejected the wrap' }),
    );
  });
});

import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const shareOrigin = vi.hoisted(() => vi.fn(() => 'https://2140.wtf'));
const config = vi.hoisted(() => ({ current: { shareOrigin: undefined as string | undefined } }));

vi.mock('@/hooks/useAppContext', () => ({
  useAppContext: () => ({ config: config.current }),
}));
vi.mock('@/lib/shareOrigin', () => ({ shareOrigin }));

import { useShareOrigin } from './useShareOrigin';

describe('useShareOrigin', () => {
  it('uses the configured shareOrigin without a trailing slash', () => {
    config.current = { shareOrigin: 'https://share.example/' };
    const { result } = renderHook(() => useShareOrigin());
    expect(result.current).toBe('https://share.example');
    expect(shareOrigin).not.toHaveBeenCalled();
  });

  it('falls back to the native-aware shareOrigin() helper, not window.location.origin', () => {
    config.current = { shareOrigin: undefined };
    const { result } = renderHook(() => useShareOrigin());
    expect(result.current).toBe('https://2140.wtf');
    expect(shareOrigin).toHaveBeenCalled();
  });
});

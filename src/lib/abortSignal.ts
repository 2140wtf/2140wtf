/**
 * `AbortSignal.any` with a fallback for browsers that shipped the rest of
 * AbortSignal but not `any` (Safari < 17.4). Without the guard, the call
 * throws at module use — silently disabling whatever it gated (the NIP-85
 * provider lookup and the WoT follow graph, in this app).
 */
export function anySignal(signals: AbortSignal[]): AbortSignal {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(signals);

  const controller = new AbortController();
  const onAbort = (event: Event) => {
    const source = event.target as AbortSignal;
    controller.abort(source.reason);
  };

  for (const signal of signals) {
    if (signal.aborted) {
      controller.abort(signal.reason);
      break;
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  return controller.signal;
}

/** `AbortSignal.timeout` with the same compatibility treatment. */
export function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);

  const controller = new AbortController();
  setTimeout(
    () => controller.abort(new DOMException('TimeoutError', 'TimeoutError')),
    ms,
  );
  return controller.signal;
}

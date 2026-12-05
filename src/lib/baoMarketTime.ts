/**
 * Relative deadline label for a ₿AO market: "3d left" / "5h left" /
 * "12m left". A market with no deadline (endTime 0) is "Open"; a past
 * deadline is "Ended" (not "Ending", which read as still-open in the widget).
 */
export function formatTimeLeft(endTime: number, nowSeconds: number): string {
  if (!endTime || endTime <= 0) return 'Open';
  const seconds = endTime - nowSeconds;
  if (seconds <= 0) return 'Ended';
  const days = Math.floor(seconds / 86_400);
  if (days >= 1) return `${days}d left`;
  const hours = Math.floor(seconds / 3_600);
  if (hours >= 1) return `${hours}h left`;
  return `${Math.max(1, Math.floor(seconds / 60))}m left`;
}

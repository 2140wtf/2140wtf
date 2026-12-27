import { timeAgo, useNow } from '@/lib/timeAgo';

interface RelativeTimeProps {
  /** Event timestamp in Unix seconds. */
  timestamp: number;
  className?: string;
}

/**
 * Isolated 30s relative-time ticker.
 *
 * Kept as a leaf component so the shared time tick re-renders only the
 * timestamp text instead of every NoteCard (and its whole content subtree)
 * on an already-long mobile feed.
 */
export function RelativeTime({ timestamp, className }: RelativeTimeProps) {
  const now = useNow();
  return (
    <time dateTime={new Date(timestamp * 1000).toISOString()} className={className}>
      {timeAgo(timestamp, now)}
    </time>
  );
}

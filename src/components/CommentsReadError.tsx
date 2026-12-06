import { AlertTriangle, RefreshCw } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface CommentsReadErrorProps {
  /** What failed to load — "comments" for NIP-22 roots, "replies" for kind-1 threads. */
  noun?: 'comments' | 'replies';
  onRetry: () => void;
  className?: string;
}

/**
 * Shown when the comments/replies relay read itself failed.
 *
 * Rendering "No comments yet" after a failed read is a lie: the thread may
 * exist and only the fetch failed. Keep the compose box mounted and offer a
 * retry instead.
 */
export function CommentsReadError({ noun = 'comments', onRetry, className }: CommentsReadErrorProps) {
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center gap-3 px-4 py-8 text-center text-sm text-muted-foreground',
        className,
      )}
    >
      <AlertTriangle className="size-8 opacity-40" />
      <p>Couldn&apos;t load {noun}. The thread may exist — the read failed.</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        <RefreshCw className="size-3.5 mr-1.5" />
        Retry
      </Button>
    </div>
  );
}

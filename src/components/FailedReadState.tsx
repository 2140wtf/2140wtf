import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface FailedReadStateProps {
  /** What could not be loaded, e.g. "Couldn't load your lists." */
  message: string;
  /** Re-run the failed read. */
  onRetry: () => void;
  /** Whether a retry is already in flight — disables and spins the button. */
  isRetrying?: boolean;
  className?: string;
}

/**
 * Shown when a relay read actually failed. Saying "nothing here" would be a
 * lie: the data may exist and only the fetch failed.
 */
export function FailedReadState({ message, onRetry, isRetrying, className }: FailedReadStateProps) {
  return (
    <div
      className={cn('py-12 px-4 text-center text-muted-foreground text-sm', className)}
      role="alert"
    >
      <AlertTriangle className="size-10 mx-auto mb-3 opacity-40" />
      <p className="mb-4">{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry} disabled={isRetrying}>
        {isRetrying ? (
          <Loader2 className="size-3.5 mr-1.5 animate-spin" />
        ) : (
          <RefreshCw className="size-3.5 mr-1.5" />
        )}
        Retry
      </Button>
    </div>
  );
}

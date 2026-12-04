import { Shield } from 'lucide-react';

import { cn } from '@/lib/utils';

interface WotCollapsedRepliesProps {
  /** How many replies (or notifications) the filter collapsed. */
  count: number;
  /** Reveal them. */
  onShow: () => void;
  /** What is collapsed: "reply" (default) or "notification". */
  noun?: string;
  className?: string;
}

/**
 * One-row placeholder for replies the Web-of-Trust content filter collapsed.
 * Nothing is deleted — one tap reveals every hidden reply.
 */
export function WotCollapsedReplies({
  count,
  onShow,
  noun = 'reply',
  className,
}: WotCollapsedRepliesProps) {
  const plural = count === 1 ? noun : `${noun}s`;
  return (
    <div className={cn('px-4 py-3', className)}>
      <button
        type="button"
        onClick={onShow}
        className="flex w-full items-center gap-2 text-left text-sm font-medium text-primary hover:underline"
      >
        <Shield className="size-4 shrink-0" />
        <span>
          Show {count} {plural} from outside your Web of Trust
        </span>
      </button>
      <p className="mt-1 pl-6 text-xs text-muted-foreground">
        Unknown accounts are collapsed by your content filter. One tap shows them.
      </p>
    </div>
  );
}

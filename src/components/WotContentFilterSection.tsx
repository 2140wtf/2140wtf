import { Shield } from 'lucide-react';
import { Link } from 'react-router-dom';

import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { useWotFilterSetting } from '@/hooks/useWotFilterSetting';
import { cn } from '@/lib/utils';

interface WotContentFilterSectionProps {
  /** Draw the section as a standalone card (Settings home). */
  framed?: boolean;
  /** Show the "all content settings" link (off on the content page itself). */
  showLink?: boolean;
  className?: string;
}

/**
 * The Web-of-Trust content filter, surfaced at the top of Settings.
 *
 * One switch governs the whole app: feeds hide posts from authors below the
 * threshold, and replies/notifications from those authors start collapsed.
 * People you follow always pass, and nothing is ever deleted — collapsed
 * replies are one tap away.
 */
export function WotContentFilterSection({
  framed = true,
  showLink = true,
  className,
}: WotContentFilterSectionProps) {
  const wot = useWotFilterSetting();

  return (
    <section
      className={cn(
        framed && 'rounded-xl border border-border bg-card',
        className,
      )}
      aria-labelledby="wot-content-filter-title"
    >
      <div className="p-4">
        <div className="flex items-start gap-3">
          <div className="rounded-full bg-primary/10 p-2 shrink-0">
            <Shield className="size-4 text-primary" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 id="wot-content-filter-title" className="text-sm font-semibold">
                  Content filter
                </h2>
                <p className="text-xs text-muted-foreground">Web of Trust · on by default at score 21</p>
              </div>
              <Switch
                checked={wot.enabled}
                onCheckedChange={wot.setEnabled}
                aria-label="Web of Trust content filter"
              />
            </div>

            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              Hides posts — and collapses replies and notifications — from accounts outside
              your network. Your own follow graph and global NIP-85 scores decide; people you
              follow always get through, and unknown accounts score 0.
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Your Follows and Loved feeds are never filtered.
            </p>

            {wot.enabled && (
              <>
                <div className="mt-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">Minimum trust score</span>
                    <span className="font-semibold tabular-nums">{wot.threshold}</span>
                  </div>
                  <Slider
                    value={[wot.threshold]}
                    onValueChange={([value]) => wot.setThreshold(value)}
                    min={0}
                    max={100}
                    step={1}
                    aria-label="Minimum Web of Trust score"
                    className="mt-2 h-9 [&_[role=slider]]:size-6"
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    0 turns scoring off. Scores come from NIP-85 GrapeRank assertions and
                    sync privately with your account.
                  </p>
                </div>

                <div className="mt-4 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">Collapse replies &amp; notifications</p>
                    <p className="text-xs text-muted-foreground">
                      Strangers start collapsed — one tap shows them.
                    </p>
                  </div>
                  <Switch
                    checked={wot.replies}
                    onCheckedChange={wot.setReplies}
                    aria-label="Apply the content filter to replies and notifications"
                  />
                </div>
              </>
            )}

            {!wot.enabled && (
              <p className="mt-2 text-xs text-muted-foreground">
                Off: every post and reply is shown. Turn it on to hide spam and strangers.
              </p>
            )}

            {showLink && (
              <Link
                to="/settings/content"
                className="mt-3 inline-block text-xs font-medium text-primary hover:underline"
              >
                All content settings →
              </Link>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

import { Link } from 'react-router-dom';
import { ArrowRight, CalendarDays, MapPin, PartyPopper } from 'lucide-react';

import { HOME_EVENT_POST_PATH, isHomeEventActive } from '@/lib/homeEvent';

/**
 * Home-page notice for the upcoming 2140.wtf birthday bash in London.
 * Static (no relay fetch) so every visitor sees it immediately, and hidden
 * automatically once the event has ended.
 */
export function HomeEventNotice() {
  if (!isHomeEventActive()) return null;

  return (
    <section className="px-4 pt-4" aria-label="Upcoming 2140.wtf event">
      <Link
        to={HOME_EVENT_POST_PATH}
        className="group flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/[0.06] px-3.5 py-3 transition-colors hover:border-primary/60 hover:bg-primary/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"
        >
          <PartyPopper className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-sm font-semibold leading-snug">
              2140.wtf turns 3 — London birthday bash
            </span>
            <span className="rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
              Free entry
            </span>
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="size-3.5 shrink-0" aria-hidden />
              Sat 2 Jan 2027 · 18:00–23:00
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3.5 shrink-0" aria-hidden />
              REINSTATE, East London
            </span>
          </span>
          <span className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-primary">
            Read the post
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </span>
        </span>
      </Link>
    </section>
  );
}

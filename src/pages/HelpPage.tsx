import { useSeoMeta } from '@unhead/react';
import { HelpCircle, Shield } from 'lucide-react';
import { Link } from 'react-router-dom';

import { useAppContext } from '@/hooks/useAppContext';
import { useLayoutOptions } from '@/contexts/LayoutContext';
import { PageHeader } from '@/components/PageHeader';
import { SupportContactCard } from '@/components/SupportContactCard';
import { HelpFAQSection } from '@/components/HelpFAQSection';
import { PwaInstallButton } from '@/components/PwaInstallButton';
import { ApkDownloadLink } from '@/components/ApkDownloadLink';

export function HelpPage() {
  const { config } = useAppContext();
  useLayoutOptions({});

  useSeoMeta({
    title: `Help | ${config.appName}`,
    description: `Get help with ${config.appName} — Nostr 101, FAQs, and support`,
  });

  return (
    <main className="min-h-screen pb-16 sidebar:pb-0">
      <PageHeader title="Help" icon={<HelpCircle className="size-5" />} />

      {/* 2140.wtf support contact */}
      <SupportContactCard className="px-4 pt-2 pb-4" />

      {/* FAQ heading */}
      <div className="px-4 pt-4 pb-1 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Frequently Asked Questions</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Everything you need to know about Nostr, {config.appName}, and how it all works.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PwaInstallButton variant="pill" />
          <ApkDownloadLink variant="pill" alwaysShow />
        </div>
      </div>

      {/* FAQ accordion sections */}
      <HelpFAQSection className="px-4 pb-8" />

      {/* Privacy policy link */}
      <div className="px-4 pb-8">
        <Link
          to="/privacy"
          className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <Shield className="size-4" />
          <span>Privacy Policy</span>
        </Link>
      </div>
    </main>
  );
}

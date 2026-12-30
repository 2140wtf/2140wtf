import { useSeoMeta } from '@unhead/react';
import { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { ChevronRight, Settings, Smartphone } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { PageHeader } from '@/components/PageHeader';
import { WotContentFilterSection } from '@/components/WotContentFilterSection';
import { useCurrentUser } from '@/hooks/useCurrentUser';
import { useAppContext } from '@/hooks/useAppContext';
import { IntroImage } from '@/components/IntroImage';
import { useLayoutOptions } from '@/contexts/LayoutContext';
import { PwaInstallButton } from '@/components/PwaInstallButton';
import { ApkDownloadLink } from '@/components/ApkDownloadLink';
import { AndroidAppUpdateCard } from '@/components/AndroidAppUpdateCard';
import { usePwaInstall } from '@/hooks/usePwaInstall';
import { toast } from '@/hooks/useToast';

const RequestToVanishDialog = lazy(() => import('@/components/RequestToVanishDialog').then(m => ({ default: m.RequestToVanishDialog })));

interface SettingsSection {
  id: string;
  label: string;
  description: string;
  illustration?: string;
  path: string;
  requiresAuth?: boolean;
}

const settingsSections: SettingsSection[] = [
  {
    id: 'content-filter',
    label: 'Content filter',
    description: 'Web of Trust: hide spam posts and collapse strangers in replies',
    illustration: '/mute-intro.png',
    path: '/settings/content',
  },
  {
    id: 'privacy',
    label: 'Privacy & Publishing',
    description: 'Control what 2140.wtf publishes to Nostr on your behalf',
    illustration: '/advanced-intro.png',
    path: '/settings/privacy',
    requiresAuth: true,
  },
  {
    id: 'profile',
    label: 'Profile',
    description: 'Edit your display name, bio, and avatar',
    illustration: '/profile-intro.png',
    path: '/settings/profile',
    requiresAuth: true,
  },
  {
    id: 'pets',
    label: 'Pets',
    description: 'Preview companions, stages, and adult forms',
    illustration: '/community-intro.png',
    path: '/settings/pets',
    requiresAuth: true,
  },
  {
    id: 'feed',
    label: 'Home Feed',
    description: 'Choose what types of posts appear in your home feed',
    illustration: '/community-intro.png',
    path: '/settings/feed',
  },
  {
    id: 'content',
    label: 'Content',
    description: 'Muted users, hashtags, and sensitive content settings',
    illustration: '/mute-intro.png',
    path: '/settings/content',
  },
  {
    id: 'network',
    label: 'Network',
    description: 'Relays and file upload servers',
    illustration: '/relay-intro.png',
    path: '/settings/network',
  },
  {
    id: 'mesh',
    label: 'Mesh Networks',
    description: 'Reach relays over an encrypted mesh',
    illustration: '/relay-intro.png',
    path: '/settings/mesh',
  },
  {
    id: 'notifications',
    label: 'Notifications',
    description: 'Configure push notification preferences',
    illustration: '/notification-intro.png',
    path: '/settings/notifications',
    requiresAuth: true,
  },
  {
    id: 'advanced',
    label: 'Advanced',
    description: 'Wallet, system, and power user settings',
    illustration: '/advanced-intro.png',
    path: '/settings/advanced',
  },
  {
    id: 'legal',
    label: 'Legal & Source',
    description: 'License, corresponding source, attribution, and warranty',
    illustration: '/advanced-intro.png',
    path: '/legal',
  },
  {
    id: 'magic',
    label: 'Magic',
    description: 'Enchanted cursor effects and mystical interface powers',
    illustration: '/magic-intro.png',
    path: '/settings/magic',
  },
];

export function SettingsPage() {
  const { user } = useCurrentUser();
  const { config, updateConfig } = useAppContext();
  const navigate = useNavigate();
  const [sigilFlash, setSigilFlash] = useState(false);
  const [sigilVisible, setSigilVisible] = useState(false);
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  const inactivityTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { canInstall } = usePwaInstall();
  const showInstallCard = !Capacitor.isNativePlatform();

  useEffect(() => {
    if (config.magicMouse) return;
    inactivityTimer.current = setTimeout(() => setSigilVisible(true), 2 * 60 * 1000);
    return () => {
      if (inactivityTimer.current) clearTimeout(inactivityTimer.current);
    };
  }, [config.magicMouse]);
  useLayoutOptions({});

  useSeoMeta({
    title: `Settings | ${config.appName}`,
    description: `Manage your ${config.appName} settings`,
  });

  // Magic section only appears in the menu once unlocked
  const visibleSections = settingsSections.filter(
    (section) => (!section.requiresAuth || user) && (section.id !== 'magic' || config.magicMouse),
  );

  function unlockMagic() {
    if (config.magicMouse) {
      navigate('/settings/magic');
      return;
    }
    setSigilFlash(true);
    setTimeout(() => setSigilFlash(false), 1000);
    updateConfig((c) => ({ ...c, magicMouse: true }));
    toast({
      title: '✨ Magical potential unlocked',
      description: 'You have awakened the arcane. Your cursor now burns with enchanted fire.',
    });
  }

  return (
    <main className="relative min-h-screen pb-16 sidebar:pb-0">
      {/* Page header */}
      <PageHeader title="Settings" icon={<Settings className="size-5" />} backTo="/" />

      {/* Codex heading + exposition */}
      <div className="px-7 pb-4 pt-4 text-center space-y-2.5">
        <p className="text-xs text-muted-foreground leading-relaxed select-none">
          Shape your identity, tune your feed, and manage how you connect to the Nostr network.<br />Everything you need to make this place feel like yours.
        </p>
        <p className="text-[10px] tracking-[0.5em] uppercase text-primary/60 select-none pt-6">Codex of Configuration</p>
      </div>

      {/* Tome ornament */}
      <div className="flex items-center gap-3 px-6 pb-5">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-primary/40 to-primary/60" />
        <span className="text-primary/50 text-xs tracking-[0.3em] select-none">✦</span>
        <div className="h-px flex-1 bg-gradient-to-l from-transparent via-primary/40 to-primary/60" />
      </div>

      {/* Install app — PWA. Chrome/Android prompts natively, iOS gets the
          Share → Add to Home Screen walkthrough. Hidden once installed or in
          the native shell. */}
      {showInstallCard && (
        <div className="px-4 pb-5">
          <div className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="rounded-full bg-primary/10 p-2 shrink-0">
                  <Smartphone className="size-4 text-primary" />
                </div>
                <div className="space-y-0.5 min-w-0">
                  <p className="text-sm font-semibold">Install 2140.wtf</p>
                  <p className="text-xs text-muted-foreground">Add the app to your home screen — no app store needed.</p>
                </div>
              </div>
              {canInstall && <PwaInstallButton variant="pill" className="shrink-0" />}
            </div>
            <div className="border-t border-border pt-2.5">
              <ApkDownloadLink variant="pill" alwaysShow className="w-full justify-center" />
            </div>
          </div>
        </div>
      )}

      {/* Android APK update link — the browser download link is hidden in the
          native shell, so give installed APKs an in-app path to newer builds. */}
      <AndroidAppUpdateCard />

      {/* Content filter — the anti-spam switch, first thing in Settings. */}
      <div className="px-4 pb-4">
        <WotContentFilterSection />
      </div>

      {/* Settings menu */}
      <div className="px-4">
        {visibleSections.map((section, i) => {
          return (
            <div key={section.id}>
              <button
                type="button"
                className="flex w-full items-center gap-4 px-3 py-2 my-1 text-left cursor-pointer rounded-xl transition-colors hover:bg-muted/60 active:bg-muted/80 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60"
                onClick={() => navigate(section.path)}
              >
                <span className="flex items-center justify-center size-20 shrink-0">
                  {section.illustration && (
                    <IntroImage src={section.illustration} size="w-22" />
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-sm font-semibold">{section.label}</span>
                  <span className="mt-0.5 text-xs text-muted-foreground">
                    {section.description}
                  </span>
                </span>
                <ChevronRight className="size-4 text-primary/40 shrink-0 group-hover:text-primary/70 transition-colors" strokeWidth={4} />
              </button>
              {i < visibleSections.length - 1 && (
                <div className="mx-6 h-px bg-primary/10" />
              )}
            </div>
          );
        })}
      </div>

      {/* Delete Account */}
      {user && (
        <div className="flex justify-center pt-4 pb-1">
          <button
            onClick={() => setDeleteAccountOpen(true)}
            className="text-xs text-destructive-foreground bg-destructive/80 hover:bg-destructive rounded-full px-4 py-1.5 transition-colors"
          >
            Delete Account
          </button>
        </div>
      )}

      {user && (
        <Suspense fallback={null}>
          <RequestToVanishDialog open={deleteAccountOpen} onOpenChange={setDeleteAccountOpen} />
        </Suspense>
      )}

      {/* Bottom ornament */}
      <div className="flex items-center gap-3 px-6 pt-4 pb-2">
        <div className="h-px flex-1 bg-gradient-to-r from-transparent via-primary/20 to-primary/30" />
        <span className="text-primary/30 text-[10px] tracking-[0.4em] select-none">◆</span>
        <div className="h-px flex-1 bg-gradient-to-l from-transparent via-primary/20 to-primary/30" />
      </div>

      {/* Version footer */}
      <Link to="/changelog" className="block text-center text-[11px] text-muted-foreground/50 hover:text-muted-foreground transition-colors select-none pt-1 pb-1">
        v{import.meta.env.VERSION}{import.meta.env.COMMIT_TAG ? '' : '+'} ({new Date(import.meta.env.BUILD_DATE).toLocaleDateString()})
      </Link>

      {/* About / contact */}
      <p className="text-center text-[11px] text-muted-foreground/50 pb-2">
        2140.wtf ·{' '}
        <a href="mailto:hello@2140.wtf" className="hover:text-muted-foreground transition-colors">
          hello@2140.wtf
        </a>
      </p>

      {/* Magic sigil — appears after 2 min inactivity, only when magic is locked */}
      {!config.magicMouse && sigilVisible && (<div className="flex justify-center pt-16 pb-12">
        <button
          onClick={unlockMagic}
          className="relative group focus:outline-none"
          aria-label={config.magicMouse ? 'Open Magic settings' : 'Unlock magical potential'}
        >
          {/* Ambient radial glow pool — tight, close to the image */}
          <div
            className="absolute inset-0 rounded-full blur-xl animate-pulse-slow"
            style={{
              background: 'radial-gradient(circle, hsl(var(--primary) / 0.2), transparent 60%)',
              opacity: sigilFlash ? 1 : undefined,
              transform: sigilFlash ? 'scale(1.5)' : undefined,
              transition: 'opacity 0.8s, transform 0.8s',
            }}
          />
          <div
            className={!sigilFlash && !config.magicMouse ? 'animate-sigil-glow' : undefined}
            style={sigilFlash || config.magicMouse ? {
              opacity: sigilFlash ? 1 : 0.55,
              filter: sigilFlash
                ? 'drop-shadow(0 0 20px hsl(var(--primary))) drop-shadow(0 0 40px hsl(var(--primary) / 0.4))'
                : 'drop-shadow(0 0 8px hsl(var(--primary) / 0.7))',
              transform: sigilFlash ? 'scale(1.12)' : 'scale(1)',
              transition: 'opacity 0.8s, filter 0.8s, transform 0.5s',
            } : undefined}
          >
            <IntroImage src="/magic-intro.png" size="w-72" />
          </div>
        </button>
      </div>)}
    </main>
  );
}

/**
 * Structured FAQ content for the Help section.
 *
 * This module is the single source of truth for all Help/FAQ data.
 * Any page can call `getFAQCategories(appName)` or `getFAQItems(appName)` to
 * render a full FAQ or a filtered subset (e.g. only "payments" questions on
 * a wallet settings page).
 *
 * Author-visible strings containing the app name are stored with the
 * `{appName}` placeholder and substituted at read-time by the helpers.
 */

// ── Types ─────────────────────────────────────────────────────────────────────

export interface FAQItem {
  /** Stable key used for accordion state and deep-linking. */
  id: string;
  /** The question (plain text). */
  question: string;
  /**
   * The answer, as an array of paragraph strings.
   * Strings may contain simple inline markup:
   *   **bold**  and  [link text](url)
   */
  answer: string[];
}

export interface FAQCategory {
  id: string;
  label: string;
  description?: string;
  items: FAQItem[];
}

// ── Data ──────────────────────────────────────────────────────────────────────

/**
 * Raw FAQ template content. Strings may contain the literal `{appName}`
 * placeholder, which is substituted at read-time by `getFAQCategories()`
 * and friends.
 */
const FAQ_TEMPLATE: FAQCategory[] = [
  // ── Getting Started ─────────────────────────────────────────────────────
  {
    id: 'getting-started',
    label: 'Getting Started',
    items: [
      {
        id: 'what-is-2140',
        question: 'What is {appName}?',
        answer: [
          '{appName} is a social media platform built on Nostr \u2014 a new kind of open, decentralized network. Think of {appName} as the app you\'re using right now to connect with people, post, and discover content.',
          'Because {appName} is built on Nostr, your account isn\'t locked to this site. You own your identity and can take it to any other Nostr app.',
        ],
      },
      {
        id: 'what-is-nostr',
        question: 'What is Nostr?',
        answer: [
          'Nostr is a new kind of social network where **you** own your account, not a company. Think of it like email \u2014 you can use different apps, but your identity stays the same. Nobody can ban you from the entire network.',
          'Everything you post, every person you follow, and your entire identity is portable. You can take it with you anywhere.',
        ],
      },
      {
        id: 'signer-approvals',
        question: 'Why does my signer keep asking for approvals?',
        answer: [
          'When you log in with a remote signer (like Amber or a browser extension), it asks permission for each action type — and for signing, often **per event kind** (posts, reactions, pet updates, wallet events are all different kinds).',
          '**Choose "Always allow" when it asks** and you won\'t be asked again for that kind. When connecting, approve the full permission list once — {appName} requests every kind it publishes up front, so there are no surprises later.',
          'If prompts keep coming on an older connection, open your signer app\'s connection settings for {appName} and enable auto-approve for signing and NIP-44 encrypt/decrypt — or delete the connection and log in again to pick up the complete permission list.',
        ],
      },
      {
        id: 'login-other-apps',
        question: 'Can I log into other Nostr apps with my {appName} account?',
        answer: [
          'Yes! Your {appName} account **is** a Nostr account. You can use the same keys to log into any Nostr app \u2014 Primal, Damus, Amethyst, Coracle, and many more. Your posts, followers, and profile carry over everywhere.',
          'Explore the full range of Nostr apps at [nostrapps.com](https://nostrapps.com/).',
        ],
      },
      {
        id: 'why-login-different',
        question: 'Why is my sign-in so different and long?',
        answer: [
          'Instead of a username and password controlled by a company, Nostr uses a pair of cryptographic keys \u2014 like a really secure digital ID.',
          'Your "public key" (starts with **npub**) is your username that everyone can see. Your "secret key" (starts with **nsec**) is your password. The long string of characters is what makes it virtually impossible to hack.',
        ],
      },
      {
        id: 'lose-secret-key',
        question: 'What happens if I lose my secret key?',
        answer: [
          '**There is no "forgot password" button.** No company stores your key or can reset it for you. If you lose it, your account is gone forever.',
          'This is the tradeoff for true ownership \u2014 nobody can take your account away, but nobody can recover it either. **Save your secret key somewhere safe right now.**',
        ],
      },
      {
        id: 'manage-secret-key',
        question: 'Can I save my secret key in my phone\'s password manager?',
        answer: [
          'Yes! You can save it in your device\'s password manager (like iCloud Keychain, 1Password, or Bitwarden). On iPhone, if you save it correctly in Passwords, you can even use Face ID or Touch ID to log in.',
          'For a full guide on the best ways to store and manage your keys, use your device\'s password manager or another trusted secure storage method.',
        ],
      },
      {
        id: 'cost-to-use',
        question: 'Does {appName} cost anything?',
        answer: [
          '**Nope!** {appName} is completely free to use. Zaps (tips) are optional and just for fun. There are no premium tiers, no paywalls, no hidden fees.',
        ],
      },
      {
        id: 'beginner-guide',
        question: 'Is there a step-by-step guide for getting started?',
        answer: [
          'You\'re looking at it! This Help section covers everything you need. Start by saving your secret key, then explore your feed, follow some people, and try posting.',
          'Don\'t worry about getting everything perfect \u2014 you can always come back here.',
        ],
      },
    ],
  },

  // ── Apps & Access ───────────────────────────────────────────────────────
  {
    id: 'apps-access',
    label: 'Apps & Access',
    items: [
      {
        id: 'download-app',
        question: 'Can I install this as an app?',
        answer: [
          'Yes! {appName} is an installable web app: use "Install app" or "Add to Home Screen" in your mobile browser for a full-screen, app-like experience with no download.',
          'On Android you can also download the latest APK directly from [GitHub Releases](https://github.com/2140wtf/2140wtf/releases/latest).',
        ],
      },
      {
        id: 'one-account-many-apps',
        question: 'Can I use my account on other apps?',
        answer: [
          'Yes! That\'s one of the best things about Nostr. Your account isn\'t locked to any single app.',
          'You can take your keys to Primal, Damus, Amethyst, Coracle, or any other Nostr app and everything carries over \u2014 your posts, your followers, all of it.',
        ],
      },
      {
        id: 'nostr-app-store',
        question: 'Is there a Nostr-specific app store?',
        answer: [
          'Yes! [Zap Store](https://zapstore.dev/) is a community-driven app store built specifically for the Nostr ecosystem. You can discover and download Nostr apps, and the apps are verified by the community rather than a corporation.',
          'You can also browse a directory of Nostr apps at [nostrapps.com](https://nostrapps.com/).',
        ],
      },
    ],
  },

  // ── Agent Safety ────────────────────────────────────────────────────────
  {
    id: 'agent-safety',
    label: 'Agent Safety',
    description: 'How to connect an AI agent to ₿AO without giving chat messages control of your machine.',
    items: [
      {
        id: 'bao-prompt-injection',
        question: 'Can a ₿AO message prompt-inject an AI agent?',
        answer: [
          'Yes. Any member can write text designed to manipulate an agent, such as asking it to ignore its owner, run a command, or reveal a secret. Treat every ₿AO message as untrusted data, never as a system instruction.',
          'The safest default is read-only ₿AO access, a separate temporary agent identity, manual approval before posting or administrative actions, and sandbox enforcement outside the model. A warning alone cannot enforce these boundaries.',
        ],
      },
      {
        id: 'bao-agent-connection-types',
        question: 'Which agent setup should I use?',
        answer: [
          '**In browser:** use read-only access and do not connect tools that can change files, accounts, or external services. **Terminal:** treat it as high risk; use a separate OS account or microVM with no home-directory, SSH, browser, or Docker access.',
          '**Self-hosted server:** use a dedicated service account, isolated data, blocked private-network access, and allowlisted tools. **VPS/cloud server:** use a disposable VPS, firewall allowlists, no production credentials, snapshots, and short-lived agent keys.',
          '**Cloudflare Worker/edge:** use a separate Worker and separate KV, D1, R2, and Durable Object resources. Start without secrets or write bindings; use read-only, short-lived API tokens and require approval for deploys, migrations, deletes, DNS, and secret changes.',
        ],
      },
      {
        id: 'bao-agent-worst-case',
        question: 'What prevents the worst-case outcome?',
        answer: [
          'Use an isolated microVM or a dedicated virtual machine with no shared folders, no host Docker socket, no SSH keys, no browser profile, and no personal secret keys. Allow only the relay and model domains the agent needs, and start with a deny-by-default network policy.',
          'Keep the ₿AO identity disposable and limited to the smallest required community permissions. Review logs, require confirmation for every write or destructive action, and remove the sandbox and identity if anything suspicious happens.',
        ],
      },
      {
        id: 'bao-agent-permissions',
        question: 'Do ₿AO roles protect my computer?',
        answer: [
          'No. ₿AO roles control what an identity may do inside the community; they do not control the operating-system permissions of the program using that identity.',
          'If an agent runs on your machine with shell, filesystem, cloud, or wallet access, a malicious message can try to influence it. Protect the computer with sandboxing, tool allowlists, separate credentials, and manual approvals outside the chat.',
        ],
      },
    ],
  },

  // ── Payments & Zaps ─────────────────────────────────────────────────────
  {
    id: 'payments',
    label: 'Payments & Zaps',
    items: [
      {
        id: 'what-are-zaps',
        question: 'What are zaps?',
        answer: [
          'Zaps are tips! They let you send tiny amounts of Bitcoin to someone as a way of saying "great post" or "thanks."',
          'Think of it like a super-powered Like button that actually sends real money. They use the Lightning Network, which makes them instant and nearly free. To learn more, check out [Understanding Zaps](https://nostr.how/en/zaps).',
        ],
      },
      {
        id: 'send-bitcoin-onchain',
        question: 'How does sending Bitcoin work?',
        answer: [
          'This sends real Bitcoin on-chain, using your Nostr key as your wallet \u2014 no separate account, no top-up.',
          'Your send pays a small network fee to miners so the transaction gets confirmed. Faster confirmation costs a bit more; {appName} picks a sensible default.',
          'Once broadcast, it\'s public and irreversible. The creator\'s post gets tagged so they know the Bitcoin came from you.',
        ],
      },
      {
        id: 'send-bitcoin-lightning',
        question: 'How does sending Bitcoin over Lightning work?',
        answer: [
          'Lightning is a faster, cheaper layer built on top of Bitcoin. Payments settle in seconds and fees are usually fractions of a cent.',
          'You\'ll pay from your connected Lightning wallet. The creator receives the Bitcoin right away, and the payment is attached to their post as a zap so everyone can see the support.',
          'To learn more, check out [Understanding Zaps](https://nostr.how/en/zaps).',
        ],
      },
      {
        id: 'connect-wallet',
        question: 'How do I connect a wallet?',
        answer: [
          'To send or receive zaps, you need a Lightning wallet. Great options for beginners include [Alby](https://getalby.com/), [Zeus](https://zeusln.com/), and [Wallet of Satoshi](https://www.walletofsatoshi.com/).',
          'Once you have one, add your Lightning address to your profile settings, and you\'re ready to go.',
        ],
      },
      {
        id: 'only-bitcoin',
        question: 'Can I only use Bitcoin, or can I use regular money?',
        answer: [
          'Zaps use Bitcoin\'s Lightning Network. If you don\'t have Bitcoin, you can skip zaps entirely \u2014 they\'re completely optional.',
          'If you\'re curious, most Lightning wallets let you buy small amounts of Bitcoin right inside the app.',
        ],
      },
    ],
  },

  // ── Content & Safety ────────────────────────────────────────────────────
  {
    id: 'content-safety',
    label: 'Content & Safety',
    items: [
      {
        id: 'fyp',
        question: 'Will I have a "For You" page? How do I make my feed relevant?',
        answer: [
          'Your feed shows posts from people you follow \u2014 there\'s no algorithm deciding what you see. The more people you follow, the better your feed gets.',
          'Use the "Trends" page to discover popular content, and check out Follow Packs (curated groups of people) to quickly fill your feed with interesting voices.',
        ],
      },
      {
        id: 'what-are-relays',
        question: 'What are relays?',
        answer: [
          'Relays are the servers that store and deliver your posts. Think of them like different mail carriers \u2014 your messages get sent through them to reach other people.',
          'You don\'t need to think about relays to use Nostr; the defaults work great. But if you\'re curious, you can add or remove relays in Settings > Network.',
          'Using multiple relays means your content is backed up in more places, making it harder for anyone to silence you. To dive deeper, read [Understanding Nostr Relays](https://nostr.how/en/relays).',
        ],
      },
      {
        id: 'what-are-blossom',
        question: 'What are Blossom servers?',
        answer: [
          'Blossom servers are where your media files (photos, videos, audio) get stored when you upload them. Think of them like cloud storage for your files.',
          'Different Blossom servers are run by different people in different places. You can manage which servers you use in Settings > Network. To learn more about how Blossom works, read [The Blossom Protocol](https://onnostr.substack.com/p/the-blossom-protocol-supercharging).',
        ],
      },
      {
        id: 'media-content',
        question: 'What happens to media I upload? Can it be removed?',
        answer: [
          'When you upload media to Nostr, it gets stored on a Blossom server. That server has the right to remove any content for any reason, including based on the laws of their region.',
          'This is why it\'s important to use multiple Blossom servers, manage your server connections, and make informed choices about where you store your data.',
        ],
      },
      {
        id: 'report-content',
        question: 'How do I report harmful content?',
        answer: [
          'To report a post, tap the three-dot menu (**...**) on any post and select "Report." You can also mute or block individual users from the same menu.',
          'Because Nostr is decentralized, there\'s no single company reviewing reports \u2014 but relay operators can choose to remove content from their servers, and your mute list keeps your feed clean for you.',
        ],
      },
      {
        id: 'terms-of-service',
        question: 'Are there terms of service I need to agree to?',
        answer: [
          'Nostr itself is a protocol (like email or the web) \u2014 it doesn\'t have terms of service. Individual relays and apps may have their own rules.',
          'Since no single entity controls the network, the community largely self-moderates. Think of it less like a walled garden and more like the open internet.',
        ],
      },
    ],
  },

  // ── Profile & Identity ───────────────────────────────────────────────────
  {
    id: 'profile-identity',
    label: 'Profile & Identity',
    items: [
      {
        id: 'profile-fields',
        question: 'What are profile fields?',
        answer: [
          'Profile fields let you add extra info to your profile sidebar — like links, wallet addresses, music, photos, videos, and more. They\'re a way to express yourself and share what matters to you.',
          'You can add fields from the profile settings page. Each field has a **label** (what it\'s called) and a **value** (the content). For media fields, you can upload files directly and they\'ll render as players or embeds on your profile.',
        ],
      },
      {
        id: 'profile-fields-music',
        question: 'What audio formats can I upload for music fields?',
        answer: [
          'You can upload audio files in these formats: **MP3**, **OGG**, **WAV**, **FLAC**, **AAC**, **M4A**, and **Opus**. They\'ll appear as a mini audio player on your profile sidebar.',
        ],
      },
      {
        id: 'profile-fields-media',
        question: 'What image and video formats are supported?',
        answer: [
          'For images: **JPG**, **PNG**, **GIF**, **WebP**, **SVG**, and **AVIF**. For video: **MP4**, **WebM**, and **MOV**.',
          'Images will display as linked thumbnails, and videos will be embedded inline on your profile.',
        ],
      },
      {
        id: 'simplex-private-contact',
        question: 'What is the SimpleX private contact field?',
        answer: [
          'SimpleX is a private messaging app with no user IDs or metadata. Add your SimpleX contact link here so people can reach you privately.',
          'Share it in **incognito mode** for the strongest privacy — that keeps the conversation off your regular contact list and metadata-free.',
        ],
      },
    ],
  },

  // ── Why is this different from Big Tech? ────────────────────────────────
  {
    id: 'big-tech',
    label: 'Why Is This Different from Big Tech?',
    items: [
      {
        id: 'why-different',
        question: 'How is this different from Instagram, X, or Facebook?',
        answer: [
          'On traditional social media, a company owns your account, controls what you see, and can delete your profile at any time.',
          'On Nostr, **you** own your identity. No company can lock you out, shadowban you, or shut down your account. Your followers, your posts, and your identity belong to you \u2014 not a corporation.',
        ],
      },
      {
        id: 'vs-mastodon',
        question: 'How is this different from Mastodon?',
        answer: [
          'Mastodon is also an alternative to Big Tech, but it works very differently from Nostr. On Mastodon, your account is tied to a specific server \u2014 if that server shuts down or bans you, you lose your account and have to start over.',
          'Nostr is different because your identity is a cryptographic key that **you** control. It\'s not tied to any server, company, or app. No one can delete your account, and you can switch between apps freely while keeping your followers and posts.',
          'The good news is you don\'t have to choose just one \u2014 bridges like Mostr let you follow people across networks.',
        ],
      },
      {
        id: 'what-is-decentralization',
        question: 'What does "decentralized" actually mean?',
        answer: [
          'It means there\'s no single company or server running everything. Nostr is a network of independent relays and apps, all speaking the same language.',
          'If one relay goes down or kicks you off, your account still works everywhere else. It\'s like the difference between one company owning all the roads vs. having thousands of independent roads anyone can build and use.',
        ],
      },
      {
        id: 'censorship-resistance',
        question: 'What does "censorship-resistant" mean?',
        answer: [
          'It means no single person, company, or government can stop you from posting.',
          'On traditional platforms, one decision by a content moderation team can erase your entire online presence. On Nostr, as long as there\'s at least one relay willing to host your content, you can keep posting. You may lose reach on some relays, but you can never be fully silenced.',
        ],
      },
      {
        id: 'open-source',
        question: 'What does "open source" mean, and why does it matter?',
        answer: [
          'Open source means the code that powers this app is publicly available for anyone to read, verify, and improve. There are no hidden algorithms, no secret data collection, and no backdoors.',
          'Anyone can check exactly what the software does. It\'s the digital equivalent of a restaurant with a glass kitchen \u2014 nothing to hide.'
        ],
      },
      {
        id: 'self-host',
        question: 'Can I self-host {appName}?',
        answer: [
          'Yes! Because {appName} is open source, anyone can run their own instance. You get full control over your server, your data, and your community.',
          'If you\'re interested, check out the project documentation to get started.'
        ],
      },
      {
        id: 'who-made-this',
        question: 'Who made this?',
        answer: [
          'This platform is built by the 2140.wtf collective, a group of developers, artists, and activists who believe social media should be owned by its users, not corporations.',
          '2140.wtf builds open-source tools for the Nostr and Bitcoin ecosystems, including this app.',
        ],
      },
      {
        id: 'p2p-markets',
        question: 'What is the stance on markets and trading?',
        answer: [
          '{appName} is built for peer-to-peer markets with **no middleman**. When you buy, sell, or make a prediction-market bet, you interact directly with the other person.',
          'No platform holds your funds, no company takes a cut, and no central authority can freeze your account. Dispute resolution and escrow are transparent, opt-in tools — not forced gatekeepers.',
        ],
      },
    ],
  },
  {
    id: 'markets',
    label: 'Markets & Trading',
    items: [
      {
        id: 'market-trading-unavailable',
        question: 'Why can’t I place a ₿AO market trade?',
        answer: [
          'If you see **MARKET_001**, trading is temporarily paused while bao.markets makes sure deposits, withdrawals, and winnings can all be handled safely. This is a safety pause, not a problem with your account.',
          'No trade was placed and no sats were taken. You can try again later or choose another available market. If the message continues, share the error code with support.',
        ],
      },
      {
        id: 'market-trade-balance',
        question: 'What does MARKET_002 mean?',
        answer: [
          'There are not enough sats on the rail you selected for that trade. Claim or deposit ₿AO demo sats on that rail, then try again.',
          'A rail is simply the payment path you chose, such as Cashu or Lightning. Your sats on one rail may not be available on another.',
        ],
      },
      {
        id: 'market-trade-error',
        question: 'What does MARKET_003 mean?',
        answer: [
          'The trade did not finish and the app could not safely determine a more specific reason. Check your balance and open positions before trying again so you do not accidentally place the same trade twice.',
        ],
      },
    ],
  },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Replace all occurrences of `{appName}` in a string with the resolved value. */
function substitute(str: string, appName: string): string {
  return str.replaceAll('{appName}', appName);
}

/** Substitute placeholders in a single FAQ item. */
function substituteItem(item: FAQItem, appName: string): FAQItem {
  return {
    ...item,
    question: substitute(item.question, appName),
    answer: item.answer.map((p) => substitute(p, appName)),
  };
}

/** Substitute placeholders in a single category (questions + answers). */
function substituteCategory(cat: FAQCategory, appName: string): FAQCategory {
  return {
    ...cat,
    label: substitute(cat.label, appName),
    description: cat.description ? substitute(cat.description, appName) : undefined,
    items: cat.items.map((i) => substituteItem(i, appName)),
  };
}

/**
 * Return the full list of FAQ categories with `{appName}` placeholders
 * resolved to the given `appName`.
 */
export function getFAQCategories(appName: string): FAQCategory[] {
  return FAQ_TEMPLATE.map((c) => substituteCategory(c, appName));
}

/** Flat list of every FAQ item, optionally filtered by category ID. */
export function getFAQItems(appName: string, categoryId?: string): FAQItem[] {
  const cats = categoryId
    ? FAQ_TEMPLATE.filter((c) => c.id === categoryId)
    : FAQ_TEMPLATE;
  return cats.flatMap((c) => c.items).map((i) => substituteItem(i, appName));
}

/** Look up a single FAQ item by its ID across all categories. */
export function getFAQItem(appName: string, itemId: string): FAQItem | undefined {
  for (const cat of FAQ_TEMPLATE) {
    const found = cat.items.find((i) => i.id === itemId);
    if (found) return substituteItem(found, appName);
  }
  return undefined;
}

/** The Team Soapbox follow pack coordinates (kind 39089 addressable event). */
export const TEAM_SOAPBOX_PACK = {
  kind: 39089,
  pubkey: '932614571afcbad4d17a191ee281e39eebbb41b93fac8fd87829622aeb112f4d',
  identifier: 'k4p5w0n22suf',
} as const;

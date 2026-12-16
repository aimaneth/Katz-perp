export const SITE_ORIGIN = 'https://bitmae.xyz';

const ROUTE_META = {
  '/': {
    title: 'Bitmae | Solana Perps, Spot & Tokenized Stocks Terminal',
    description:
      'Bitmae (bitmae.xyz) is a self-custodial Solana trading terminal combining 80+ USDC cross-margin perpetual markets, 100+ live Spot & Tokenized Stocks, Stop/TWAP orders, verified trade feed, and 5 to 0 bps volume fee tiers.',
    canonicalPath: '/',
    robots: 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'
  },
  '/waitlist': {
    title: 'Private Access & Invite Code Gate | Bitmae',
    description:
      'Redeem your Bitmae Genesis invite code or join the Solana Mainnet priority waitlist at bitmae.xyz/waitlist.',
    canonicalPath: '/waitlist',
    robots: 'index, follow, max-image-preview:large'
  },
  '/gate': {
    title: 'Private Access & Invite Code Gate | Bitmae',
    description:
      'Redeem your Bitmae Genesis invite code or join the Solana Mainnet priority waitlist at bitmae.xyz/waitlist.',
    canonicalPath: '/waitlist',
    robots: 'index, follow, max-image-preview:large'
  },
  '/app': {
    title: 'Trading Terminal | Bitmae — Solana Perps & Spot',
    description:
      'Execute 80+ USDC cross-margin perpetuals and wallet-native Solana spot swaps, trigger limit orders, Stop/TWAP orders, and recurring DCA inside the Bitmae terminal.',
    canonicalPath: '/app',
    robots: 'index, follow, max-image-preview:large'
  },
  '/trade': {
    title: 'Perpetual Futures Terminal (80+ Pairs) | Bitmae',
    description:
      'Trade 80+ USDC cross-margin perpetual markets with live WebSocket books, Market/Limit/Stop/TWAP orders, and up to 50x leverage on Bitmae.',
    canonicalPath: '/trade',
    robots: 'index, follow, max-image-preview:large'
  },
  '/spot': {
    title: 'Wallet-Native Spot, Limit & DCA Terminal | Bitmae',
    description:
      'Swap 100+ trending and curated Solana tokens or any SPL/Token-2022 mint with safety audits, trigger limit orders, and recurring DCA on Bitmae.',
    canonicalPath: '/spot',
    robots: 'index, follow, max-image-preview:large'
  },
  '/markets': {
    title: 'All Markets — 80+ Perps & 100+ Spot / xStocks | Bitmae',
    description:
      'Explore all 80+ cross-margin perpetual contracts and 100+ trending & curated Solana Spot and Token-2022 equity markets on Bitmae (bitmae.xyz).',
    canonicalPath: '/markets',
    robots: 'index, follow, max-image-preview:large'
  },
  '/leaderboard': {
    title: 'Trader Leaderboard & Live Fee Tiers | Bitmae',
    description:
      'View 24h, 7d, 30d, and All-Time Bitmae trader rankings, season points multipliers (up to 3.0x), and live 5 to 0 bps fee tiers.',
    canonicalPath: '/leaderboard',
    robots: 'index, follow, max-image-preview:large'
  },
  '/feed': {
    title: 'Position-Verified Community Trade Feed | Bitmae',
    description:
      'Discover live community theses stamped with real wallet positions, leverage snapshots, and 1-click trade copying on Bitmae.',
    canonicalPath: '/feed',
    robots: 'index, follow, max-image-preview:large'
  },
  '/portfolio': {
    title: 'Multi-Wallet Portfolio & Account | Bitmae',
    description:
      'Manage your USDC perpetual margin, non-custodial SPL balances, 7-day SIWS sessions, linked wallets, and compliance tiers on Bitmae.',
    canonicalPath: '/portfolio',
    robots: 'noindex, follow'
  },
  '/admin': {
    title: 'Platform Governance | Bitmae',
    description: 'Internal Bitmae fee, compliance, and waitlist access administration.',
    canonicalPath: '/admin',
    robots: 'noindex, nofollow'
  },
  '/slab': {
    title: 'Devnet Slab Lab | Bitmae',
    description: 'Devnet Pinocchio sharded slab inspection lab.',
    canonicalPath: '/slab',
    robots: 'noindex, nofollow'
  }
};

function escapeAttr(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeHtmlText(str) {
  return String(str || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function getRouteSeoMeta(pathname = '/') {
  const rawClean = String(pathname || '/').replace(/\/+$/, '') || '/';
  const lower = rawClean.toLowerCase();
  if (ROUTE_META[lower]) return ROUTE_META[lower];

  const tradeMatch = rawClean.match(/^\/(?:app\/)?trade\/([^/]+)$/i);
  if (tradeMatch) {
    const marketSeg = decodeURIComponent(tradeMatch[1]).replace(/[^a-zA-Z0-9_-]/g, '').toUpperCase() || 'SOL-PERP';
    return {
      title: `${marketSeg} Perpetual Futures | Bitmae`,
      description: `Trade ${marketSeg} USDC cross-margin perpetual futures up to 50x leverage with Market, Limit, Stop, TWAP, and live orderbook streaming on Bitmae.`,
      canonicalPath: `/trade/${marketSeg}`,
      robots: 'index, follow, max-image-preview:large'
    };
  }

  const spotMatch = rawClean.match(/^\/(?:app\/)?spot\/([^/]+)$/i);
  if (spotMatch) {
    const rawSeg = decodeURIComponent(spotMatch[1]).replace(/[^a-zA-Z0-9_-]/g, '') || 'NVDAx';
    const label = rawSeg.length > 20 ? `${rawSeg.slice(0, 6)}...${rawSeg.slice(-4)}` : rawSeg;
    return {
      title: `${label}/USDC Spot Trading | Bitmae`,
      description: `Swap, place on-chain Limit Orders, and schedule Recurring DCA for ${label} directly from your Solana wallet on Bitmae.`,
      canonicalPath: `/spot/${rawSeg}`,
      robots: 'index, follow, max-image-preview:large'
    };
  }

  if (lower.startsWith('/app/')) {
    const sub = '/' + lower.slice(5).split('/')[0];
    if (ROUTE_META[sub]) return ROUTE_META[sub];
  }
  return ROUTE_META['/'];
}

export function injectRouteSeoHtml(html, pathname = '/') {
  if (typeof html !== 'string' || !html) return html;
  const meta = getRouteSeoMeta(pathname);
  const canonicalUrl = `${SITE_ORIGIN}${meta.canonicalPath}`;
  const titleEsc = escapeHtmlText(meta.title);
  const titleAttr = escapeAttr(meta.title);
  const descAttr = escapeAttr(meta.description);
  const robotsAttr = escapeAttr(meta.robots);

  return html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${titleEsc}</title>`)
    .replace(
      /<meta\s+name=["']description["'][\s\S]*?\/?>/i,
      `<meta name="description" content="${descAttr}" />`
    )
    .replace(
      /<meta\s+name=["']robots["'][\s\S]*?\/?>/i,
      `<meta name="robots" content="${robotsAttr}" />`
    )
    .replace(
      /<link\s+rel=["']canonical["'][\s\S]*?\/?>/i,
      `<link rel="canonical" href="${canonicalUrl}" />`
    )
    .replace(
      /<meta\s+property=["']og:url["'][\s\S]*?\/?>/i,
      `<meta property="og:url" content="${canonicalUrl}" />`
    )
    .replace(
      /<meta\s+property=["']og:title["'][\s\S]*?\/?>/i,
      `<meta property="og:title" content="${titleAttr}" />`
    )
    .replace(
      /<meta\s+property=["']og:description["'][\s\S]*?\/?>/i,
      `<meta property="og:description" content="${descAttr}" />`
    )
    .replace(
      /<meta\s+name=["']twitter:url["'][\s\S]*?\/?>/i,
      `<meta name="twitter:url" content="${canonicalUrl}" />`
    )
    .replace(
      /<meta\s+name=["']twitter:title["'][\s\S]*?\/?>/i,
      `<meta name="twitter:title" content="${titleAttr}" />`
    )
    .replace(
      /<meta\s+name=["']twitter:description["'][\s\S]*?\/?>/i,
      `<meta name="twitter:description" content="${descAttr}" />`
    );
}

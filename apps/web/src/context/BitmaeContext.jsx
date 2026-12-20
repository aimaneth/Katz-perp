import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  ENGINE_MODES,
  BITMAE_MARKETS,
  BitmaeTransport,
  MAINNET_JITOSOL_MINT,
  MAINNET_SOL_MINT,
  MAINNET_USDC_MINT,
  buildHybridOrderBook,
  buildJupiterDecreaseTx,
  buildJupiterIncreaseTx,
  buildMainnetSwapTx,
  computeHaircutRatio,
  computePositionPnl,
  createReferenceVenueSnapshots,
  deriveMarginAccountPda,
  deriveMarketSlabPda,
  deriveSessionKeyPda,
  estimateComputeUnits,
  estimateLiquidationPrice,
  evaluateCollateral,
  fetchGlobalTickerStats,
  fetchJupiterPoolInfo,
  fetchJupiterPositions,
  fetchJupiterTrades,
  fetchLiveOrderBook,
  fetchLiveRecentTrades,
  fetchMainnetSwapQuote,
  fetchMainnetVenueSnapshots,
  fetchSolanaWalletBalances,
  findSpotToken,
  getPacificaMarketBySymbol,
  isDriftSupportedMarket,
  isJupiterSupportedMarket,
  isLiveDeployedProgram,
  mergeDynamicPacificaMarkets,
  quotePropAmm,
  resolveActiveEngine,
  resolveDynamicMarket,
  resolveSwapToken,
  subscribePythPrices
} from '@bitmae/sdk';
import {
  computeInstructionDigestBase58,
  connectExtensionWallet,
  createLocalDevnetWallet,
  createPasskeySecp256r1Credential,
  createTradeSessionSigner,
  discoverSolanaWallets,
  signAndSendSerializedBase64WithWallet,
  signAndSendWithWallet
} from '../lib/walletStandard';
import { formatUserError } from '../lib/errors';
import { formatPairText } from '../lib/format';
import {
  bindReferralSigned,
  fetchAccountProfileData,
  fetchNotificationsData,
  fetchPublicPlatformConfig,
  fetchReferralDashboardData,
  fetchSpotBalancesData,
  fetchWaitlistAccessData,
  getStoredAccessPass,
  getStoredSiwsSession,
  loginSiwsSession,
  revokeSiwsSessionApi,
  syncLeaderboardProfile,
  verifyInviteCodeApi
} from '../lib/platformApi';
import { playAlertChime, playFillChime, sendBrowserNotification } from '../lib/soundAlerts';

const TERMINAL_VIEWS = new Set(['trade', 'spot', 'markets', 'leaderboard', 'feed', 'admin', 'slab', 'portfolio']);

function normalizeMarketParam(rawSeg) {
  let clean = '';
  try {
    clean = decodeURIComponent(String(rawSeg || '')).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  } catch {
    clean = '';
  }
  if (!clean) return '';
  const hit = resolveDynamicMarket(clean);
  return hit?.id || (clean.endsWith('-PERP') ? clean : `${clean}-PERP`);
}

function normalizeSpotParam(rawSeg) {
  let clean = '';
  try {
    clean = decodeURIComponent(String(rawSeg || '')).trim().replace(/[^a-zA-Z0-9_-]/g, '');
  } catch {
    clean = '';
  }
  if (!clean) return '';
  const known = findSpotToken(clean);
  return known?.mint || clean;
}

function formatSpotRouteSegment(mintOrSym) {
  const clean = String(mintOrSym || '').trim();
  if (!clean) return 'NVDAx';
  const known = findSpotToken(clean);
  return known?.symbol || clean;
}

function resolveRouteFromLocation() {
  if (typeof window === 'undefined') {
    return { surface: 'landing', view: null, marketParam: '', spotParam: '' };
  }
  const rawPath = (window.location.pathname || '/').replace(/\/+$/, '') || '/';
  const rawSegs = rawPath.replace(/^\/+/, '').split('/').filter(Boolean);
  const seg0 = (rawSegs[0] || '').toLowerCase();
  if (!seg0) {
    return { surface: 'landing', view: null, marketParam: '', spotParam: '' };
  }
  if (seg0 === 'waitlist' || seg0 === 'gate') {
    return { surface: 'waitlist', view: null, marketParam: '', spotParam: '' };
  }

  let viewSeg = seg0 === 'app' ? (rawSegs[1] || '').toLowerCase() : seg0;
  let paramSeg = seg0 === 'app' ? (rawSegs[2] || '') : (rawSegs[1] || '');
  if (seg0 === 'app' && !viewSeg) {
    return { surface: 'app', view: null, marketParam: '', spotParam: '' };
  }
  if (TERMINAL_VIEWS.has(viewSeg)) {
    return {
      surface: 'app',
      view: viewSeg,
      marketParam: viewSeg === 'trade' && paramSeg ? normalizeMarketParam(paramSeg) : '',
      spotParam: viewSeg === 'spot' && paramSeg ? normalizeSpotParam(paramSeg) : ''
    };
  }
  return { surface: 'landing', view: null, marketParam: '', spotParam: '' };
}

const BitmaeContext = createContext(null);

const ENV_OVERRIDES = {
  magicblockErRpcUrl: import.meta.env.VITE_MAGICBLOCK_ER_RPC_URL || '',
  magicblockErWsUrl: import.meta.env.VITE_MAGICBLOCK_ER_WS_URL || '',
  bitmaeCoreProgramId: import.meta.env.VITE_BITMAE_PROGRAM_ID || import.meta.env.VITE_KATZ_PROGRAM_ID || '',
  bitmaeMatcherProgramId:
    import.meta.env.VITE_BITMAE_MATCHER_PROGRAM_ID || import.meta.env.VITE_KATZ_MATCHER_PROGRAM_ID || ''
};

function buildEffectiveTransportOverrides(cluster, overrides, useEdgeRpcProxy = true) {
  const hasUserRpc = Boolean(
    overrides?.heliusApiKey ||
      overrides?.heliusRpcUrl ||
      overrides?.orbitflareRpcUrl ||
      overrides?.customRpcUrl
  );
  if (!hasUserRpc && useEdgeRpcProxy && typeof window !== 'undefined' && window.location?.origin) {
    return {
      ...overrides,
      customRpcUrl: `${window.location.origin}/api/rpc?cluster=${encodeURIComponent(cluster)}`
    };
  }
  return overrides;
}

function loadSavedRpcSettings() {
  try {
    const raw = localStorage.getItem('bitmae_rpc_settings_v1');
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const cleaned = {};
    for (const [k, v] of Object.entries(parsed || {})) {
      if (typeof v === 'string' && v.trim() !== '') {
        cleaned[k] = v.trim();
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

export function BitmaeProvider({ children }) {
  const initialRoute = useMemo(() => resolveRouteFromLocation(), []);
  const [surfaceRoute, setSurfaceRoute] = useState(initialRoute.surface);
  const [cluster, setCluster] = useState(() => import.meta.env.VITE_SOLANA_CLUSTER || 'mainnet-beta');
  const [rpcOverrides, setRpcOverrides] = useState(() => ({ ...ENV_OVERRIDES, ...loadSavedRpcSettings() }));
  const [activeView, setActiveView] = useState(() => initialRoute.view || 'trade'); // 'trade' | 'markets' | 'slab' | 'portfolio'
  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const surfaceRouteRef = useRef(surfaceRoute);
  surfaceRouteRef.current = surfaceRoute;
  const [theme, setTheme] = useState(() => {
    if (typeof localStorage === 'undefined') return 'dark';
    try {
      return localStorage.getItem('bitmae_theme_v1') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  const [mainnetVenue, setMainnetVenueState] = useState(() => {
    if (typeof localStorage === 'undefined') return 'pacifica-perps';
    try {
      const saved = localStorage.getItem('bitmae_mainnet_venue_v1');
      return saved === 'jupiter-perps' ? 'jupiter-perps' : 'pacifica-perps';
    } catch {
      return 'pacifica-perps';
    }
  });
  const setMainnetVenue = useCallback((venue) => {
    const clean = venue === 'jupiter-perps' ? 'jupiter-perps' : 'pacifica-perps';
    setMainnetVenueState(clean);
    try {
      localStorage.setItem('bitmae_mainnet_venue_v1', clean);
    } catch {}
  }, []);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine === false : false
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onUp = () => setIsOffline(false);
    const onDown = () => setIsOffline(true);
    window.addEventListener('online', onUp);
    window.addEventListener('offline', onDown);
    return () => {
      window.removeEventListener('online', onUp);
      window.removeEventListener('offline', onDown);
    };
  }, []);

  const transportRef = useRef(
    new BitmaeTransport(cluster, buildEffectiveTransportOverrides(cluster, rpcOverrides, true))
  );
  const [clusterConfig, setClusterConfig] = useState(() => transportRef.current.config);
  const activeEngine = useMemo(() => {
    const envEngine = resolveActiveEngine(cluster, import.meta.env);
    if (cluster === 'mainnet-beta' && envEngine !== ENGINE_MODES.BITMAE_SLAB) {
      return mainnetVenue === 'jupiter-perps' ? ENGINE_MODES.JUPITER_PERPS : ENGINE_MODES.PACIFICA_PERPS;
    }
    return envEngine;
  }, [cluster, mainnetVenue]);
  const isMainnetLive = cluster === 'mainnet-beta';
  const isMainnetDrift = isMainnetLive && activeEngine === ENGINE_MODES.PACIFICA_PERPS;
  const isMainnetJupiter = isMainnetLive && activeEngine === ENGINE_MODES.JUPITER_PERPS;
  const isMainnetExternal = isMainnetDrift || isMainnetJupiter;

  // Circuit breaker when /api/* returns 404 (e.g. un-restarted Vite dev server) -> use CORS-open browser SDK fallbacks
  const apiBackoffUntilRef = useRef({});
  const [apiAvailable, setApiAvailable] = useState(true);

  const shouldTryApi = useCallback((group) => Date.now() >= (apiBackoffUntilRef.current[group] || 0), []);
  const markApiDown = useCallback((group) => {
    apiBackoffUntilRef.current[group] = Date.now() + 60_000;
    setApiAvailable(false);
  }, []);
  const markApiUp = useCallback((group) => {
    if (apiBackoffUntilRef.current[group]) {
      apiBackoffUntilRef.current[group] = 0;
    }
    setApiAvailable(true);
  }, []);

  const getBrowserMainnetRpcUrl = useCallback(() => {
    const hk = String(rpcOverrides.heliusApiKey || '').trim();
    if (hk) return `https://mainnet.helius-rpc.com/?api-key=${hk}`;
    const hr = String(rpcOverrides.heliusRpcUrl || '').trim();
    if (hr.includes('mainnet')) return hr;
    return clusterConfig.isMainnet ? clusterConfig.readRpcUrl : 'https://api.mainnet-beta.solana.com';
  }, [rpcOverrides.heliusApiKey, rpcOverrides.heliusRpcUrl, clusterConfig.isMainnet, clusterConfig.readRpcUrl]);

  useEffect(() => {
    const effective = buildEffectiveTransportOverrides(cluster, rpcOverrides, apiAvailable);
    const cfg = transportRef.current.updateConfig(cluster, effective);
    setClusterConfig(cfg);
    try {
      localStorage.setItem('bitmae_rpc_settings_v1', JSON.stringify(rpcOverrides));
    } catch {}
  }, [cluster, rpcOverrides, apiAvailable]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const isLight = theme === 'light';
    document.documentElement.classList.toggle('light', isLight);
    document.documentElement.classList.toggle('dark', !isLight);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', isLight ? '#ffffff' : '#07080b');
    try {
      localStorage.setItem('bitmae_theme_v1', theme);
    } catch {}
  }, [theme]);

  // Markets (63 base + live dynamically discovered Mainnet perps + permissionless Devnet Slabs)
  const [markets, setMarkets] = useState(() => {
    if (typeof localStorage !== 'undefined') {
      try {
        const cached = JSON.parse(localStorage.getItem('bitmae_pacifica_specs_v1') || 'null');
        if (Array.isArray(cached?.markets) && cached.markets.length > 0 && Date.now() - Number(cached.ts || 0) < 600_000) {
          return mergeDynamicPacificaMarkets(BITMAE_MARKETS, cached.markets, cached.prices || [], cached.catalogMeta || null);
        }
      } catch {}
    }
    return BITMAE_MARKETS;
  });
  const marketsRef = useRef(markets);
  marketsRef.current = markets;
  const [activeMarketId, setActiveMarketId] = useState(() => initialRoute.marketParam || 'SOL-PERP');
  const activeMarket = useMemo(
    () =>
      markets.find((m) => m.id === activeMarketId) ||
      resolveDynamicMarket(activeMarketId, markets) ||
      markets[0],
    [markets, activeMarketId]
  );
  const activeMarketRef = useRef(activeMarket);
  activeMarketRef.current = activeMarket;
  const [activeSpotMint, setActiveSpotMint] = useState(
    () => initialRoute.spotParam || 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
  );
  const activeSpotMintRef = useRef(activeSpotMint);
  activeSpotMintRef.current = activeSpotMint;
  const wsBookLiveAtRef = useRef(0);
  const wsPricesLiveAtRef = useRef(0);
  const wsAccountLiveAtRef = useRef(0);
  const lastMainnetPollAtRef = useRef(0);
  const pacificaWsRef = useRef(null);

  // Prices & Live Pyth Oracle State (hydrated via 5m SWR cache for instant cold paint)
  const [prices, setPrices] = useState(() => {
    const init = {};
    let cached = null;
    if (typeof localStorage !== 'undefined') {
      try {
        const parsed = JSON.parse(localStorage.getItem('bitmae_prices_swr_v1') || 'null');
        if (parsed?.prices && Date.now() - Number(parsed.ts || 0) < 300_000) {
          cached = parsed.prices;
        }
      } catch {}
    }
    for (const m of BITMAE_MARKETS) {
      const isOutcome = m.marketKind === 1;
      const c = cached?.[m.id];
      init[m.id] = {
        price: c?.price ?? (isOutcome ? m.initialPrice : null),
        oraclePrice: c?.oraclePrice ?? (isOutcome ? m.initialPrice : null),
        oracleConf: c?.oracleConf ?? (isOutcome ? m.initialPrice * 0.00025 : 0),
        confBps: c?.confBps ?? (isOutcome ? 2.5 : 0),
        change24h: c?.change24h ?? (isOutcome ? 1.85 : null),
        volume24h: c?.volume24h ?? (isOutcome ? m.vol24hSeed : null),
        openInterestUsd: c?.openInterestUsd ?? (isOutcome ? m.oiUsdSeed : null),
        fundingRate1h: c?.fundingRate1h ?? (isOutcome ? m.funding1hSeed : null),
        ageMs: 0,
        haircutRatio: 1.0,
        netInventoryBase: 0,
        loading: !isOutcome && !(c?.price > 0)
      };
    }
    return init;
  });

  const pricesSavedAtRef = useRef(0);
  useEffect(() => {
    if (typeof localStorage === 'undefined') return;
    const now = Date.now();
    if (now - pricesSavedAtRef.current < 15_000) return;
    pricesSavedAtRef.current = now;
    try {
      const compact = {};
      for (const [id, p] of Object.entries(prices)) {
        if (p?.price > 0) {
          compact[id] = {
            price: p.price,
            oraclePrice: p.oraclePrice,
            oracleConf: p.oracleConf,
            confBps: p.confBps,
            change24h: p.change24h,
            volume24h: p.volume24h,
            openInterestUsd: p.openInterestUsd,
            fundingRate1h: p.fundingRate1h
          };
        }
      }
      if (Object.keys(compact).length > 0) {
        localStorage.setItem('bitmae_prices_swr_v1', JSON.stringify({ ts: now, prices: compact }));
      }
    } catch {}
  }, [prices]);

  // Live Network Telemetry
  const [networkStats, setNetworkStats] = useState({
    slot: 342_819_400,
    rttMs: 18,
    wsStatus: 'connecting',
    priorityMicroLamports: 1500,
    feeSource: 'Baseline Priority',
    pythAgeMs: 140
  });

  // Modals & UI Selections
  const [isConnectModalOpen, setIsConnectModalOpen] = useState(false);
  const [isDepositModalOpen, setIsDepositModalOpen] = useState(false);
  const [depositModalTab, setDepositModalTab] = useState('deposit');
  const [isSessionModalOpen, setIsSessionModalOpen] = useState(false);
  const [selectedLimitPrice, setSelectedLimitPrice] = useState(null);
  const [toasts, setToasts] = useState([]);

  const pushToast = useCallback((title, message = '', type = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, title, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Wallet & SessionKey & Ephemeral Rollup State
  const [wallet, setWallet] = useState({ isConnected: false, address: '', name: '', type: '', signer: null });
  const [sessionKey, setSessionKey] = useState({
    active: false,
    delegatePubkey: '',
    sessionPda: '',
    signer: null,
    authMode: 'ed25519', // 'ed25519' | 'secp256r1'
    passkeyLabel: '',
    maxNotionalUsd: 2_500,
    maxCumulativeNotionalUsd: 25_000,
    notionalSpentUsd: 0,
    maxLeverage: 25,
    canWithdraw: false,
    expirySlot: 0,
    ordersPlaced: 0
  });
  const [executionLane, setExecutionLane] = useState('L1'); // 'L1' | 'ER'
  const [isDelegatedEr, setIsDelegatedEr] = useState(false);
  const [priorityTier, setPriorityTier] = useState('Medium');

  // Favorites / Watchlist (Perps & Spot), Sound Chimes & Price Alerts
  const [favorites, setFavorites] = useState(() => {
    const def = {
      perps: ['SOL-PERP', 'BTC-PERP', 'ETH-PERP', 'NVDA-PERP'],
      spot: [
        'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
        'So11111111111111111111111111111111111111112'
      ]
    };
    if (typeof localStorage === 'undefined') return def;
    try {
      const parsed = JSON.parse(localStorage.getItem('bitmae_favorites_v1') || 'null');
      if (parsed && (Array.isArray(parsed.perps) || Array.isArray(parsed.spot))) {
        return {
          perps: Array.isArray(parsed.perps) ? parsed.perps : def.perps,
          spot: Array.isArray(parsed.spot) ? parsed.spot : def.spot
        };
      }
    } catch {}
    return def;
  });

  useEffect(() => {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem('bitmae_favorites_v1', JSON.stringify(favorites));
    } catch {}
  }, [favorites]);

  const toggleFavoritePerp = useCallback((marketId) => {
    const clean = String(marketId || '').trim().toUpperCase();
    if (!clean) return;
    setFavorites((prev) => {
      const exists = prev.perps.includes(clean);
      return {
        ...prev,
        perps: exists ? prev.perps.filter((id) => id !== clean) : [clean, ...prev.perps]
      };
    });
  }, []);

  const toggleFavoriteSpot = useCallback((mint) => {
    const clean = String(mint || '').trim();
    if (!clean) return;
    setFavorites((prev) => {
      const exists = prev.spot.includes(clean);
      return {
        ...prev,
        spot: exists ? prev.spot.filter((m) => m !== clean) : [clean, ...prev.spot]
      };
    });
  }, []);

  const isFavoritePerp = useCallback(
    (marketId) => favorites.perps.includes(String(marketId || '').trim().toUpperCase()),
    [favorites.perps]
  );

  const isFavoriteSpot = useCallback(
    (mint) => favorites.spot.includes(String(mint || '').trim()),
    [favorites.spot]
  );

  const [soundEnabled, setSoundEnabled] = useState(() => {
    if (typeof localStorage === 'undefined') return true;
    try {
      const raw = localStorage.getItem('bitmae_sound_enabled_v1');
      return raw === null ? true : raw !== 'false';
    } catch {
      return true;
    }
  });
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  useEffect(() => {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem('bitmae_sound_enabled_v1', soundEnabled ? 'true' : 'false');
    } catch {}
  }, [soundEnabled]);

  const toggleSound = useCallback(() => {
    setSoundEnabled((v) => !v);
  }, []);

  const notifyFillChime = useCallback(() => {
    if (soundEnabledRef.current) {
      playFillChime();
    }
  }, []);

  const [priceAlerts, setPriceAlerts] = useState(() => {
    if (typeof localStorage === 'undefined') return [];
    try {
      const parsed = JSON.parse(localStorage.getItem('bitmae_price_alerts_v1') || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const priceAlertsRef = useRef(priceAlerts);
  priceAlertsRef.current = priceAlerts;

  useEffect(() => {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem('bitmae_price_alerts_v1', JSON.stringify(priceAlerts));
    } catch {}
  }, [priceAlerts]);

  const [isAlertsModalOpen, setIsAlertsModalOpen] = useState(false);
  const [alertsModalContext, setAlertsModalContext] = useState(null);

  const [platformNotifications, setPlatformNotifications] = useState([]);
  const [activeNotificationBanner, setActiveNotificationBanner] = useState(null);
  const [newMarketSymbols, setNewMarketSymbols] = useState([]);
  const [delistedMarketSymbols, setDelistedMarketSymbols] = useState([]);
  const [walletNotifications, setWalletNotifications] = useState(() => {
    if (typeof localStorage === 'undefined') return [];
    try {
      const parsed = JSON.parse(localStorage.getItem('bitmae_inbox_v1') || '[]');
      return Array.isArray(parsed) ? parsed.slice(0, 50) : [];
    } catch {
      return [];
    }
  });
  const [lastReadNotifTs, setLastReadNotifTs] = useState(() => {
    if (typeof localStorage === 'undefined') return 0;
    try {
      return Number(localStorage.getItem('bitmae_notif_read_ts_v1') || 0);
    } catch {
      return 0;
    }
  });
  const manualActionTsRef = useRef(0);
  const prevTrackedOrdersRef = useRef(new Map());
  const prevTrackedPositionsRef = useRef(new Map());
  const trackerInitializedRef = useRef(false);
  const lastMarginWarnTsRef = useRef(0);

  useEffect(() => {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem('bitmae_inbox_v1', JSON.stringify(walletNotifications.slice(0, 50)));
    } catch {}
  }, [walletNotifications]);

  useEffect(() => {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem('bitmae_notif_read_ts_v1', String(lastReadNotifTs));
    } catch {}
  }, [lastReadNotifTs]);

  const pushInboxNotification = useCallback((entry = {}) => {
    const item = {
      id: entry.id || `inbox_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      kind: String(entry.kind || 'info'),
      severity: String(entry.severity || 'info'),
      title: String(entry.title || 'Notification'),
      body: String(entry.body || ''),
      marketId: String(entry.marketId || ''),
      symbol: String(entry.symbol || ''),
      createdAt: Number(entry.createdAt || Date.now()),
      source: 'wallet'
    };
    setWalletNotifications((prev) => [item, ...prev.filter((x) => x.id !== item.id)].slice(0, 50));
    return item;
  }, []);

  const markAllNotificationsRead = useCallback(() => {
    setLastReadNotifTs(Date.now());
  }, []);

  const clearWalletNotifications = useCallback(() => {
    setWalletNotifications([]);
  }, []);

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await fetchNotificationsData(40);
      if (Array.isArray(res?.notifications)) setPlatformNotifications(res.notifications);
      setActiveNotificationBanner(res?.activeBanner || null);
      if (Array.isArray(res?.newSymbols)) setNewMarketSymbols(res.newSymbols);
      if (Array.isArray(res?.delistedSymbols)) setDelistedMarketSymbols(res.delistedSymbols);
    } catch {
      // keep existing notifications on transient failure
    }
  }, []);

  const unreadNotificationsCount = useMemo(() => {
    const cutoff = Number(lastReadNotifTs || 0);
    const wCount = walletNotifications.filter((n) => Number(n.createdAt || 0) > cutoff).length;
    const pCount = platformNotifications.filter((n) => Number(n.createdAt || 0) > cutoff).length;
    return wCount + pCount;
  }, [walletNotifications, platformNotifications, lastReadNotifTs]);

  const openAlertsModal = useCallback((ctx = null) => {
    setAlertsModalContext(ctx || null);
    setIsAlertsModalOpen(true);
  }, []);

  const addPriceAlert = useCallback(
    ({ kind = 'perp', assetId, symbol = '', pair = '', targetPrice, currentPrice = 0, direction = '' } = {}) => {
      const cleanId = String(assetId || '').trim();
      const target = Number(targetPrice);
      const cur = Number(currentPrice || 0);
      if (!cleanId || !Number.isFinite(target) || target <= 0) {
        pushToast('Invalid Alert Price', 'Enter a target price greater than zero.', 'error');
        return null;
      }
      const dir =
        direction === 'above' || direction === 'below'
          ? direction
          : cur > 0 && target < cur
            ? 'below'
            : 'above';
      const item = {
        id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: kind === 'spot' ? 'spot' : 'perp',
        assetId: cleanId,
        symbol: String(symbol || cleanId).trim(),
        pair: String(pair || symbol || cleanId).trim(),
        targetPrice: target,
        direction: dir,
        active: true,
        createdAt: Date.now(),
        triggeredAt: null
      };
      setPriceAlerts((prev) => [item, ...prev].slice(0, 50));
      pushToast(
        'Price Alert Set',
        `${item.pair} ${dir === 'above' ? '≥' : '≤'} $${target}`,
        'success'
      );
      return item;
    },
    [pushToast]
  );

  const removePriceAlert = useCallback((id) => {
    setPriceAlerts((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const clearTriggeredAlerts = useCallback(() => {
    setPriceAlerts((prev) => prev.filter((a) => a.active));
  }, []);

  const evaluateSpotAlerts = useCallback(
    (tokens = []) => {
      const list = Array.isArray(tokens) ? tokens : [];
      if (list.length === 0) return;
      const activeSpotAlerts = (priceAlertsRef.current || []).filter((a) => a.active && a.kind === 'spot');
      if (activeSpotAlerts.length === 0) return;
      const byMint = new Map(list.map((t) => [t.mint, t]));
      const triggeredIds = [];
      const firedDetails = [];
      for (const a of activeSpotAlerts) {
        const tok = byMint.get(a.assetId);
        const px = Number(tok?.usdPrice || 0);
        if (!Number.isFinite(px) || px <= 0) continue;
        const hit = a.direction === 'below' ? px <= a.targetPrice : px >= a.targetPrice;
        if (hit) {
          triggeredIds.push(a.id);
          firedDetails.push({ alert: a, px });
        }
      }
      if (triggeredIds.length === 0) return;
      const now = Date.now();
      setPriceAlerts((prev) =>
        prev.map((a) => (triggeredIds.includes(a.id) ? { ...a, active: false, triggeredAt: now } : a))
      );
      if (soundEnabledRef.current) playAlertChime();
      for (const { alert, px } of firedDetails) {
        const msg = `${alert.pair} crossed ${alert.direction === 'below' ? 'below' : 'above'} $${alert.targetPrice} (Now $${px.toFixed(px < 1 ? 5 : 2)})`;
        pushToast('Price Alert Triggered', msg, 'info');
        pushInboxNotification({
          kind: 'price_alert',
          severity: 'info',
          title: `Price Alert: ${alert.pair}`,
          body: msg,
          marketId: alert.kind === 'spot' ? '' : alert.assetId,
          symbol: alert.symbol
        });
        sendBrowserNotification(`Bitmae Alert: ${alert.pair}`, msg);
      }
    },
    [pushToast, pushInboxNotification]
  );

  // Margin Account State (Devnet Demo vs Real Mainnet Wallet)
  const [collateral, setCollateral] = useState({ usdc: 5_000, sol: 12, jitosol: 8 });
  const [mainnetBalances, setMainnetBalances] = useState({
    usdc: 0,
    sol: 0,
    jitosol: 0,
    fetchedAt: 0,
    loading: false
  });
  const [mainnetPositions, setMainnetPositions] = useState([]);
  const [mainnetTradeHistory, setMainnetTradeHistory] = useState([]);
  const [mainnetFundingHistory, setMainnetFundingHistory] = useState([]);
  const [mainnetDelegate, setMainnetDelegate] = useState({
    active: false,
    delegatePubkey: '',
    onChainDelegate: '',
    matchesLocal: false,
    solBalance: 0,
    loading: false
  });
  const [waitlistRefCode, setWaitlistRefCode] = useState(() => {
    if (typeof window === 'undefined') return '';
    try {
      const urlWref = new URLSearchParams(window.location.search).get('wref')?.trim().toUpperCase() || '';
      if (/^[A-Z0-9-]{4,32}$/.test(urlWref)) {
        localStorage.setItem('bitmae_waitlist_ref_v1', urlWref);
        return urlWref;
      }
      return localStorage.getItem('bitmae_waitlist_ref_v1') || '';
    } catch {
      return '';
    }
  });
  const [accessState, setAccessState] = useState(() => {
    const stored = getStoredAccessPass();
    return {
      checked: false,
      loading: true,
      gateEnabled: true,
      granted: false,
      isAdmin: false,
      reason: '',
      code: stored?.code || '',
      tierLabel: stored?.tierLabel || ''
    };
  });
  const accessGrantedRef = useRef(accessState.granted);
  accessGrantedRef.current = accessState.granted;

  const navigateRoute = useCallback(
    (nextSurface, { view, marketId, spotMint, replace = false } = {}) => {
      const target = nextSurface === 'app' || nextSurface === 'waitlist' ? nextSurface : 'landing';
      const targetView = view && TERMINAL_VIEWS.has(view) ? view : activeViewRef.current || 'trade';
      if (view && TERMINAL_VIEWS.has(view)) {
        setActiveView(view);
      }
      if (marketId) setActiveMarketId(normalizeMarketParam(marketId) || marketId);
      if (spotMint) setActiveSpotMint(normalizeSpotParam(spotMint) || spotMint);
      setSurfaceRoute(target);
      if (typeof window !== 'undefined') {
        let targetPath = target === 'waitlist' ? '/waitlist' : '/';
        if (target === 'app') {
          if (targetView === 'trade') {
            targetPath = `/trade/${marketId || activeMarketRef.current?.id || 'SOL-PERP'}`;
          } else if (targetView === 'spot') {
            targetPath = `/spot/${formatSpotRouteSegment(spotMint || activeSpotMintRef.current)}`;
          } else {
            targetPath = `/${targetView}`;
          }
        }
        if (window.location.pathname !== targetPath) {
          const fn = replace ? 'replaceState' : 'pushState';
          window.history[fn]({ surface: target, view: targetView }, '', targetPath);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onPop = () => {
      const resolved = resolveRouteFromLocation();
      setSurfaceRoute(resolved.surface);
      if (resolved.view) setActiveView(resolved.view);
      if (resolved.marketParam) setActiveMarketId(resolved.marketParam);
      if (resolved.spotParam) setActiveSpotMint(resolved.spotParam);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const [referrerWallet, setReferrerWallet] = useState(() => {
    if (typeof window === 'undefined') return '';
    try {
      const urlRef = new URLSearchParams(window.location.search).get('ref')?.trim() || '';
      if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(urlRef)) {
        localStorage.setItem('bitmae_referrer_v1', urlRef);
        return urlRef;
      }
      const saved = localStorage.getItem('bitmae_referrer_v1') || '';
      return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(saved) ? saved : '';
    } catch {
      return '';
    }
  });
  const [jupiterPoolInfo, setJupiterPoolInfo] = useState(null);
  const [driftAccount, setDriftAccount] = useState({
    userExists: false,
    loading: false,
    fetchedAt: 0,
    collateral: { USDC: 0, SOL: 0, jitoSOL: 0 },
    margin: {
      equity: 0,
      availableBalance: 0,
      initialMarginRequirement: 0,
      maintenanceMarginRequirement: 0,
      unrealizedPnl: 0,
      leverage: 0,
      marginRatio: 1
    },
    positions: [],
    openOrders: [],
    builderStatus: null
  });
  const driftLoadedRef = useRef(false);
  const mainnetHistoryFetchedRef = useRef(0);
  const [liveOrderBook, setLiveOrderBook] = useState({
    asks: [],
    bids: [],
    spread: 0,
    spreadPct: 0,
    bidRatioPct: 50,
    askRatioPct: 50,
    source: 'Connecting',
    loading: true
  });
  const [leverageByMarket, setLeverageByMarket] = useState({});
  const [positions, setPositions] = useState([]);
  const [openOrders, setOpenOrders] = useState([]);
  const [tradeHistory, setTradeHistory] = useState([]);
  const [fundingHistory, setFundingHistory] = useState([]);
  const [executionLog, setExecutionLog] = useState([]);
  const [groupingMultiplier, setGroupingMultiplier] = useState(1);
  const [recentTrades, setRecentTrades] = useState([]);
  const [venueSnapshots, setVenueSnapshots] = useState(() => createReferenceVenueSnapshots());
  const [onChainSync, setOnChainSync] = useState({
    liveProgram: false,
    synced: false,
    lastSyncSlot: 0,
    pendingMakerFills: 0,
    onChainSlabsLoaded: 0
  });

  // Platform Governance Config, VIP Tiers, Referrals, Leaderboard Sync & PWA Install
  const [platformConfig, setPlatformConfig] = useState({
    builderCode: String(import.meta.env.VITE_PACIFICA_BUILDER_CODE || '').trim(),
    baseBuilderFeeBps: 5,
    swapFeeWallet: '',
    swapFeeBps: 20,
    referralInviteeDiscountPct: 10,
    referralKickbackPct: 20,
    announcement: '',
    seasonName: 'Season 1',
    feeTiers: [
      { name: 'Bronze', minVolumeUsd: 0, builderFeeBps: 5, swapFeeBps: 20, pointsMultiplier: 1.0 },
      { name: 'Silver', minVolumeUsd: 50_000, builderFeeBps: 4, swapFeeBps: 15, pointsMultiplier: 1.25 },
      { name: 'Gold', minVolumeUsd: 250_000, builderFeeBps: 3, swapFeeBps: 10, pointsMultiplier: 1.5 },
      { name: 'Platinum', minVolumeUsd: 1_000_000, builderFeeBps: 2, swapFeeBps: 5, pointsMultiplier: 2.0 },
      { name: 'Diamond', minVolumeUsd: 5_000_000, builderFeeBps: 0, swapFeeBps: 0, pointsMultiplier: 3.0 }
    ],
    isAdmin: false,
    userFeeProfile: null,
    compliancePolicy: {
      mode: 'defi_open',
      kycProvider: 'none',
      sasIssuerPubkey: '',
      blockedCountries: [],
      products: {
        crypto_perps: { label: 'Crypto Perpetuals', minKycTier: 0 },
        equity_perps: { label: 'Stocks & Index Perps', minKycTier: 0 },
        commodity_fx_perps: { label: 'Commodities & FX Perps', minKycTier: 0 },
        crypto_spot: { label: 'Crypto Spot Swaps & Orders', minKycTier: 0 },
        stock_spot: { label: 'Tokenized Stock Spot', minKycTier: 0 },
        fiat_rails: { label: 'Fiat On/Off-Ramps', minKycTier: 1 }
      }
    },
    storageMode: 'memory'
  });
  const [accountProfile, setAccountProfile] = useState(null);
  const platformConfigRef = useRef(platformConfig);
  platformConfigRef.current = platformConfig;
  const accountProfileRef = useRef(accountProfile);
  accountProfileRef.current = accountProfile;
  const [siwsSession, setSiwsSession] = useState({ active: false, expiresAt: 0 });
  const [spotBalances, setSpotBalances] = useState({ sol: 0, tokens: [], loading: false, fetchedAt: 0 });

  // Sync URL cleanly for deep-link sharing inside authenticated terminal views
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (surfaceRoute !== 'app' || !accessState.granted) return;
    let targetPath = `/${activeView || 'trade'}`;
    if (activeView === 'trade' && activeMarket?.id) {
      targetPath = `/trade/${activeMarket.id}`;
    } else if (activeView === 'spot' && activeSpotMint) {
      targetPath = `/spot/${formatSpotRouteSegment(activeSpotMint)}`;
    }
    if (window.location.pathname !== targetPath) {
      window.history.replaceState({ surface: 'app', view: activeView }, '', targetPath);
    }
  }, [surfaceRoute, accessState.granted, activeView, activeMarket?.id, activeSpotMint]);
  const [customSpotTokens, setCustomSpotTokens] = useState({});
  const [referralStats, setReferralStats] = useState({
    referrerWallet: '',
    inviteeDiscountPct: 10,
    kickbackPct: 20,
    invitedCount: 0,
    referredVolumeUsd: 0,
    kickbackEarnedUsd: 0,
    referralPoints: 0,
    invitedTraders: []
  });
  const [pwaPromptEvent, setPwaPromptEvent] = useState(null);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onPrompt = (e) => {
      e.preventDefault();
      setPwaPromptEvent(e);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);

  const triggerPwaInstall = useCallback(async () => {
    if (!pwaPromptEvent) return false;
    try {
      await pwaPromptEvent.prompt();
      setPwaPromptEvent(null);
      return true;
    } catch {
      return false;
    }
  }, [pwaPromptEvent]);

  const refreshPlatformConfig = useCallback(async () => {
    if (!shouldTryApi('platform')) return null;
    try {
      const cfg = await fetchPublicPlatformConfig(wallet.isConnected ? wallet.address : '');
      markApiUp('platform');
      setPlatformConfig((prev) => ({ ...prev, ...cfg }));
      return cfg;
    } catch {
      return null;
    }
  }, [wallet.isConnected, wallet.address, shouldTryApi, markApiUp]);

  const refreshAccessStatus = useCallback(async () => {
    const stored = getStoredAccessPass();
    if (!shouldTryApi('platform')) {
      setAccessState((prev) => ({ ...prev, checked: true, loading: false }));
      return null;
    }
    try {
      const status = await fetchWaitlistAccessData({
        token: stored?.token || '',
        wallet: wallet.isConnected ? wallet.address : ''
      });
      markApiUp('platform');
      setAccessState({
        checked: true,
        loading: false,
        gateEnabled: status.gateEnabled !== false,
        granted: Boolean(status.granted),
        isAdmin: Boolean(status.isAdmin),
        reason: String(status.reason || ''),
        code: String(status.code || stored?.code || ''),
        tierLabel: String(status.tierLabel || stored?.tierLabel || '')
      });
      return status;
    } catch {
      setAccessState((prev) => ({ ...prev, checked: true, loading: false }));
      return null;
    }
  }, [wallet.isConnected, wallet.address, shouldTryApi, markApiUp]);

  const unlockWithInviteCode = useCallback(
    async (code, email = '') => {
      const res = await verifyInviteCodeApi({
        code,
        wallet: wallet.isConnected ? wallet.address : '',
        email
      });
      setAccessState({
        checked: true,
        loading: false,
        gateEnabled: true,
        granted: true,
        isAdmin: false,
        reason: 'invite_code',
        code: String(res.code || ''),
        tierLabel: String(res.tierLabel || 'GENESIS')
      });
      pushToast('Access Unlocked', `${res.code} (${res.tierLabel || 'GENESIS'}) verified.`, 'success');
      return res;
    },
    [wallet.isConnected, wallet.address, pushToast]
  );

  const refreshReferralStats = useCallback(async () => {
    if (!wallet.isConnected || !wallet.address || !shouldTryApi('platform')) {
      setReferralStats((prev) => ({ ...prev, invitedCount: 0, referredVolumeUsd: 0, kickbackEarnedUsd: 0, invitedTraders: [] }));
      return null;
    }
    try {
      const res = await fetchReferralDashboardData(wallet.address);
      markApiUp('platform');
      setReferralStats(res);
      if (res.referrerWallet) setReferrerWallet(res.referrerWallet);
      return res;
    } catch {
      return null;
    }
  }, [wallet.isConnected, wallet.address, shouldTryApi, markApiUp]);

  const refreshAccountProfile = useCallback(async () => {
    if (!wallet.isConnected || !wallet.address || !shouldTryApi('platform')) {
      setAccountProfile(null);
      setSiwsSession({ active: false, expiresAt: 0 });
      return null;
    }
    const stored = getStoredSiwsSession(wallet.address);
    setSiwsSession(stored ? { active: true, expiresAt: stored.expiresAt } : { active: false, expiresAt: 0 });
    try {
      const profile = await fetchAccountProfileData(wallet.address);
      markApiUp('platform');
      setAccountProfile(profile);
      if (profile?.compliancePolicy) {
        setPlatformConfig((prev) => ({ ...prev, compliancePolicy: profile.compliancePolicy }));
      }
      return profile;
    } catch {
      return null;
    }
  }, [wallet.isConnected, wallet.address, shouldTryApi, markApiUp]);

  const refreshSpotBalances = useCallback(async () => {
    if (!wallet.isConnected || !wallet.address || !shouldTryApi('spot')) {
      setSpotBalances({ sol: 0, tokens: [], loading: false, fetchedAt: 0 });
      return null;
    }
    setSpotBalances((prev) => ({ ...prev, loading: true }));
    try {
      const targetCluster = isMainnetLive ? 'mainnet-beta' : 'mainnet-beta';
      const data = await fetchSpotBalancesData(wallet.address, targetCluster);
      markApiUp('spot');
      const next = {
        sol: Number(data.sol || 0),
        tokens: Array.isArray(data.tokens) ? data.tokens : [],
        loading: false,
        fetchedAt: Date.now()
      };
      setSpotBalances(next);
      return next;
    } catch {
      setSpotBalances((prev) => ({ ...prev, loading: false }));
      return null;
    }
  }, [wallet.isConnected, wallet.address, isMainnetLive, shouldTryApi, markApiUp]);

  useEffect(() => {
    refreshPlatformConfig();
    refreshAccessStatus();
    if (surfaceRoute === 'app' && accessState.granted) {
      refreshReferralStats();
      refreshAccountProfile();
      refreshSpotBalances();
    }
  }, [
    surfaceRoute,
    accessState.granted,
    refreshPlatformConfig,
    refreshAccessStatus,
    refreshReferralStats,
    refreshAccountProfile,
    refreshSpotBalances
  ]);

  const signInWithSolana = useCallback(async () => {
    if (!wallet.isConnected || !wallet.address) {
      setIsConnectModalOpen(true);
      return null;
    }
    try {
      const res = await loginSiwsSession(wallet);
      setSiwsSession({ active: true, expiresAt: Number(res.expiresAt || 0) });
      await refreshAccountProfile();
      pushToast('SIWS Session Active', 'Signed in for 7 days with zero recurring popups.', 'success');
      return res;
    } catch (err) {
      pushToast('SIWS Sign-In Failed', formatUserError(err), 'error');
      return null;
    }
  }, [wallet, refreshAccountProfile, pushToast]);

  const signOutSiws = useCallback(
    async (revokeAll = false) => {
      if (!wallet.isConnected || !wallet.address) return false;
      try {
        await revokeSiwsSessionApi({ wallet, revokeAll });
        setSiwsSession({ active: false, expiresAt: 0 });
        await refreshAccountProfile();
        pushToast('Session Signed Out', revokeAll ? 'All active SIWS sessions revoked.' : 'Session token revoked.', 'info');
        return true;
      } catch (err) {
        pushToast('Sign-Out Failed', formatUserError(err), 'error');
        return false;
      }
    },
    [wallet, refreshAccountProfile, pushToast]
  );

  const rememberSpotToken = useCallback((tok) => {
    if (!tok?.mint) return;
    const mint = String(tok.mint).trim();
    setCustomSpotTokens((prev) => {
      if (prev[mint] === tok) return prev;
      return { ...prev, [mint]: tok };
    });
  }, []);

  const openSpotMarket = useCallback(
    (mintOrToken) => {
      if (mintOrToken && typeof mintOrToken === 'object') {
        if (mintOrToken.mint) {
          rememberSpotToken(mintOrToken);
          setActiveSpotMint(String(mintOrToken.mint).trim());
        }
      } else if (mintOrToken) {
        setActiveSpotMint(String(mintOrToken).trim());
      }
      setActiveView('spot');
    },
    [rememberSpotToken]
  );

  const signAndSendRawBase64Tx = useCallback(
    async (serializedTxBase64, opts = {}) => {
      if (!wallet.isConnected || !wallet.address) {
        setIsConnectModalOpen(true);
        throw new Error('Connect a Solana wallet first.');
      }
      return signAndSendSerializedBase64WithWallet({
        wallet,
        transport: transportRef.current,
        serializedTxBase64,
        lastValidBlockHeight: opts.lastValidBlockHeight ?? null,
        useJito: Boolean(opts.useJito),
        useSender: Boolean(opts.useSender),
        confirmAndRebroadcast: opts.confirmAndRebroadcast !== false,
        rebuildTx: typeof opts.rebuildTx === 'function' ? opts.rebuildTx : null,
        maxBlockhashRetries: opts.maxBlockhashRetries ?? 1,
        onRetry: typeof opts.onRetry === 'function' ? opts.onRetry : null
      });
    },
    [wallet]
  );

  const syncTraderLeaderboardStats = useCallback(
    async (customHandle = '') => {
      if (!wallet.isConnected || !wallet.address || !shouldTryApi('platform')) return null;
      try {
        const res = await syncLeaderboardProfile({ walletAddress: wallet.address, handle: customHandle });
        await refreshPlatformConfig();
        return res.trader || null;
      } catch {
        return null;
      }
    },
    [wallet.isConnected, wallet.address, shouldTryApi, refreshPlatformConfig]
  );

  // Auto-sync connected Mainnet trader telemetry once per session change
  useEffect(() => {
    if (isMainnetLive && wallet.isConnected && wallet.type === 'extension') {
      syncTraderLeaderboardStats();
    }
  }, [isMainnetLive, wallet.isConnected, wallet.type, wallet.address, syncTraderLeaderboardStats]);

  const bindReferrerWallet = useCallback(
    async (rawRef) => {
      if (!wallet.isConnected) {
        setIsConnectModalOpen(true);
        return false;
      }
      const trimmed = String(rawRef || '').trim();
      const isPubkey = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed);
      const isBmCode = /^BM-[A-Z0-9]{4,16}$/i.test(trimmed);
      if (!isPubkey && !isBmCode) {
        pushToast('Invalid Referral Code', 'Enter a valid Solana wallet address or BM-XXXXXX code.', 'error');
        return false;
      }
      const cleanRef = isBmCode ? trimmed.toUpperCase() : trimmed;
      try {
        const res = await bindReferralSigned({ wallet, referrerWallet: cleanRef });
        const resolvedRef = res.referrerWallet || (isPubkey ? cleanRef : '');
        setReferralStats(res);
        setReferrerWallet(resolvedRef);
        try {
          if (resolvedRef) localStorage.setItem('bitmae_referrer_v1', resolvedRef);
        } catch {}
        await refreshPlatformConfig();
        pushToast(
          'Referral Bound',
          `${platformConfig.referralInviteeDiscountPct || 10}% fee discount is now active on your wallet.`,
          'success'
        );
        return true;
      } catch (err) {
        pushToast('Referral Bind Failed', formatUserError(err), 'error');
        return false;
      }
    },
    [wallet, platformConfig.referralInviteeDiscountPct, pushToast, refreshPlatformConfig]
  );

  const copyTradeSetup = useCallback(
    ({ marketId }) => {
      const upper = String(marketId || '').toUpperCase();
      if (upper.endsWith('-SPOT')) {
        const sym = String(marketId).slice(0, -5);
        setActiveSpotMint(sym);
        setActiveView('spot');
        pushToast('Spot Asset Loaded', `${formatPairText(marketId)} opened in Spot terminal.`, 'info');
        return;
      }
      if (marketId) setActiveMarketId(marketId);
      setActiveView('trade');
      pushToast('Setup Loaded', `${formatPairText(marketId)} loaded in execution panel.`, 'info');
    },
    [pushToast]
  );

  // Poll live Solana Mainnet venue telemetry (/api/venues -> direct browser fallback if /api unavailable)
  useEffect(() => {
    if (surfaceRoute !== 'app' || !accessState.granted) return undefined;
    let active = true;
    const pullVenues = async () => {
      try {
        let json = null;
        if (shouldTryApi('venues')) {
          const res = await fetch('/api/venues').catch(() => null);
          const ct = res?.headers?.get?.('content-type') || '';
          if (res?.ok && ct.includes('application/json')) {
            markApiUp('venues');
            json = await res.json();
          } else if (res?.status === 404 || (res && !ct.includes('application/json'))) {
            markApiDown('venues');
          }
        }
        if (!json) {
          json = await fetchMainnetVenueSnapshots().catch(() => null);
        }
        if (!active || !json?.drift) return;
        setVenueSnapshots(json);
        if (json.source === 'Drift Mainnet Live' || json.source === 'Hyperliquid + OKX Live') {
          setPrices((prev) => {
            const next = { ...prev };
            let changed = false;
            for (const [mId, d] of Object.entries(json.drift)) {
              const cur = prev[mId];
              if (!cur) continue;
              const liveFunding = Number(d.funding1hPct);
              const liveOi = Number(d.openInterestUsd);
              const liveLast = Number(d.lastPrice);
              next[mId] = {
                ...cur,
                ...(Number.isFinite(liveFunding) ? { fundingRate1h: liveFunding / 100 } : {}),
                ...(liveOi > 0 ? { openInterestUsd: liveOi } : {}),
                ...(!cur.priceSource && !cur.publishTime && liveLast > 0 ? { price: liveLast, oraclePrice: liveLast, loading: false } : {})
              };
              changed = true;
            }
            return changed ? next : prev;
          });
        }
      } catch {
        // keep current snapshot cleanly
      }
    };
    pullVenues();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const v = activeViewRef.current;
      if (v !== 'trade' && v !== 'markets' && v !== 'slab') return;
      pullVenues();
    }, 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [surfaceRoute, accessState.granted, shouldTryApi, markApiDown, markApiUp]);

  // Poll /api/prices -> direct browser Pyth L1 + OKX + HL fallback (pauses when tab hidden)
  useEffect(() => {
    if (surfaceRoute === 'waitlist') return undefined;
    if (surfaceRoute === 'app' && !accessState.granted) return undefined;
    let active = true;
    const pullGlobalPrices = async (fromInterval = false) => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (fromInterval && isMainnetDrift && Date.now() - wsPricesLiveAtRef.current < 10_000) {
        return;
      }
      try {
        let updates = null;
        if (shouldTryApi('prices')) {
          const res = await fetch('/api/prices').catch(() => null);
          const ct = res?.headers?.get?.('content-type') || '';
          if (res?.ok && ct.includes('application/json')) {
            const json = await res.json();
            if (json?.prices && Object.keys(json.prices).length > 0) {
              markApiUp('prices');
              updates = json.prices;
            }
          } else if (res?.status === 404 || (res && !ct.includes('application/json'))) {
            markApiDown('prices');
          }
        }
        if (!updates) {
          updates = await fetchGlobalTickerStats(marketsRef.current, {
            solanaRpcUrl: getBrowserMainnetRpcUrl()
          }).catch(() => null);
        }
        if (!active || !updates || typeof updates !== 'object') return;
        const now = Date.now();
        let maxAge = 0;
        setPrices((prev) => {
          const next = { ...prev };
          for (const [mId, u] of Object.entries(updates)) {
            const cur = prev[mId] || {};
            const freshBinance = cur.binanceLiveAt && now - cur.binanceLiveAt < 5000;
            maxAge = Math.max(maxAge, Number(u.ageMs || 0));
            next[mId] = {
              ...cur,
              price: freshBinance ? cur.price : u.price,
              oraclePrice: u.oraclePrice,
              oracleConf: u.oracleConf,
              confBps: u.confBps,
              ageMs: u.ageMs,
              publishTime: u.publishTime || now,
              loading: false,
              ...(Number.isFinite(u.change24h) && !freshBinance ? { change24h: u.change24h } : {}),
              ...(Number.isFinite(u.volume24h) && u.volume24h > 0 && !freshBinance ? { volume24h: u.volume24h } : {}),
              ...(Number.isFinite(u.fundingRate1h) ? { fundingRate1h: u.fundingRate1h } : {}),
              ...(Number.isFinite(u.openInterestUsd) && u.openInterestUsd > 0 ? { openInterestUsd: u.openInterestUsd } : {}),
              priceSource: u.priceSource || 'Live Feed'
            };
          }
          return next;
        });
        if (maxAge > 0) {
          setNetworkStats((s) => ({ ...s, pythAgeMs: Math.min(9999, Math.round(maxAge)) }));
        }
      } catch {
        // keep live stream state
      }
    };
    const intervalMs = surfaceRoute === 'landing' ? 15_000 : 2500;
    pullGlobalPrices(false);
    const timer = setInterval(() => pullGlobalPrices(true), intervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [surfaceRoute, accessState.granted, shouldTryApi, markApiDown, markApiUp, getBrowserMainnetRpcUrl, isMainnetDrift]);

  // Subscribe to Pyth Hermes real-time price & confidence feeds (terminal only)
  useEffect(() => {
    if (surfaceRoute !== 'app' || !accessState.granted) return undefined;
    const unsub = subscribePythPrices(
      markets,
      (updates) => {
        const now = Date.now();
        let maxAge = 0;
        setPrices((prev) => {
          const next = { ...prev };
          for (const [mId, u] of Object.entries(updates)) {
            const cur = prev[mId] || {};
            const freshBinance = cur.binanceLiveAt && now - cur.binanceLiveAt < 5000;
            maxAge = Math.max(maxAge, u.ageMs || 0);
              next[mId] = {
                ...cur,
                price: freshBinance ? cur.price : u.oraclePrice,
                oraclePrice: u.oraclePrice,
                oracleConf: u.oracleConf,
                confBps: u.confBps,
                ageMs: u.ageMs,
                publishTime: u.publishTime || now,
                loading: false,
                priceSource: cur.priceSource || 'Pyth Hermes'
              };
          }
          return next;
        });
        if (maxAge > 0) {
          setNetworkStats((s) => ({ ...s, pythAgeMs: Math.min(9999, Math.round(maxAge)) }));
        }
      },
      { hermesUrl: clusterConfig.pythHermesUrl }
    );
    return unsub;
  }, [surfaceRoute, accessState.granted, markets, clusterConfig.pythHermesUrl]);

  // Subscribe to Binance Futures public miniTicker stream when reachable in user's region (terminal only)
  useEffect(() => {
    if (surfaceRoute !== 'app' || !accessState.granted || typeof WebSocket === 'undefined') return undefined;
    let ws = null;
    let closed = false;
    const byBn = new Map();
    for (const m of markets) {
      if (m.binanceSymbol) byBn.set(m.binanceSymbol, m);
    }

    try {
      ws = new WebSocket('wss://fstream.binance.com/ws/!miniTicker@arr');
      ws.onmessage = (ev) => {
        if (closed) return;
        try {
          const arr = JSON.parse(ev.data);
          if (!Array.isArray(arr)) return;
          const now = Date.now();
          setPrices((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const item of arr) {
              const m = byBn.get(item.s);
              if (!m) continue;
              const div = Number(m.priceDivisor || 1);
              const px = Number(item.c) / div;
              const open = Number(item.o) / div;
              const chg = open > 0 ? ((px - open) / open) * 100 : 0;
              const cur = prev[m.id] || {};
              next[m.id] = {
                ...cur,
                price: px,
                change24h: chg,
                volume24h: Number(item.q || cur.volume24h || 0),
                loading: false,
                binanceLive: true,
                binanceLiveAt: now
              };
              changed = true;
            }
            return changed ? next : prev;
          });
        } catch {}
      };
    } catch {}

    return () => {
      closed = true;
      try {
        ws?.close();
      } catch {}
    };
  }, [surfaceRoute, accessState.granted, markets]);

  // Real Solana Devnet/Mainnet Slot & RTT Polling (15s) + Dedicated WS Stream (skips public Solana WS on Edge Proxy)
  useEffect(() => {
    if (surfaceRoute !== 'app' || !accessState.granted) return undefined;
    let active = true;
    const poll = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const res = await transportRef.current.fetchSlotAndRtt();
        if (!active) return;
        setNetworkStats((s) => ({ ...s, slot: res.slot, rttMs: res.rttMs }));
      } catch {
        if (active) {
          setNetworkStats((s) => ({ ...s, slot: s.slot + 2 }));
        }
      }
    };
    poll();
    const timer = setInterval(poll, 15_000);

    const unsubWs = transportRef.current.subscribeLiveSlotsAndAccount({
      onSlot: (slot) => {
        if (active) setNetworkStats((s) => ({ ...s, slot, wsStatus: 'connected' }));
      },
      onStatus: (wsStatus) => {
        if (active) setNetworkStats((s) => ({ ...s, wsStatus }));
      }
    });

    return () => {
      active = false;
      clearInterval(timer);
      unsubWs();
    };
  }, [surfaceRoute, accessState.granted, clusterConfig]);

  // Sample priority fee estimate for active market Slab PDA or USDC settlement account every 20s (terminal only)
  useEffect(() => {
    if (surfaceRoute !== 'app' || !accessState.granted) return undefined;
    let cancelled = false;
    const sampleFee = async () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      try {
        const accounts = isMainnetDrift
          ? ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v']
          : [await deriveMarketSlabPda(clusterConfig.bitmaeCoreProgramId, activeMarket.marketId).then((r) => r[0])];
        const est = await transportRef.current.getPriorityFeeEstimate(accounts, priorityTier);
        if (!cancelled) {
          setNetworkStats((s) => ({
            ...s,
            priorityMicroLamports: est.microLamports,
            feeSource: est.source
          }));
        }
      } catch {}
    };
    sampleFee();
    const timer = setInterval(sampleFee, 20_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [surfaceRoute, accessState.granted, activeMarket.marketId, clusterConfig, priorityTier, isMainnetDrift]);

  // Poll live L2 Order Book & Recent Trades ONLY while Perps workstation is visible & unlocked
  const lastBookMarketIdRef = useRef('');
  useEffect(() => {
    if (surfaceRoute !== 'app' || !accessState.granted || activeView !== 'trade') return undefined;
    let active = true;
    if (lastBookMarketIdRef.current !== activeMarket.id) {
      lastBookMarketIdRef.current = activeMarket.id;
      wsBookLiveAtRef.current = 0;
      setRecentTrades([]);
      setLiveOrderBook({
        asks: [],
        bids: [],
        spread: 0,
        spreadPct: 0,
        bidRatioPct: 50,
        askRatioPct: 50,
        source: activeMarket.marketKind === 1 ? 'Prop-AMM' : 'Live L2',
        loading: activeMarket.marketKind !== 1
      });
    }

    const pullBookAndTrades = async (fromInterval = false) => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (fromInterval && isMainnetDrift && activeMarket.pacificaSymbol && Date.now() - wsBookLiveAtRef.current < 5500) {
        return;
      }
      try {
        const mid = prices[activeMarket.id]?.price || undefined;
        const midParam = mid ? `&midPrice=${encodeURIComponent(mid)}` : '';
        let bj = null;
        let tj = null;

        if (shouldTryApi('book')) {
          const bookRes = await fetch(`/api/book?market=${encodeURIComponent(activeMarket.id)}&depth=16${midParam}`).catch(() => null);
          const ct = bookRes?.headers?.get?.('content-type') || '';
          if (bookRes?.ok && ct.includes('application/json')) {
            bj = await bookRes.json();
            markApiUp('book');
          } else if (bookRes?.status === 404 || (bookRes && !ct.includes('application/json'))) {
            markApiDown('book');
          }
        }
        if (!bj?.ok) {
          const directBook = await fetchLiveOrderBook(activeMarket, 16, { midPrice: mid }).catch(() => null);
          if (directBook) bj = { ok: true, marketId: activeMarket.id, ...directBook };
        }

        if (shouldTryApi('trades')) {
          const tradesRes = await fetch(`/api/trades?market=${encodeURIComponent(activeMarket.id)}&limit=24`).catch(() => null);
          const ct = tradesRes?.headers?.get?.('content-type') || '';
          if (tradesRes?.ok && ct.includes('application/json')) {
            tj = await tradesRes.json();
            markApiUp('trades');
          } else if (tradesRes?.status === 404 || (tradesRes && !ct.includes('application/json'))) {
            markApiDown('trades');
          }
        }
        if (!tj?.ok) {
          const directTrades = await fetchLiveRecentTrades(activeMarket, 24).catch(() => null);
          if (directTrades) tj = { ok: true, marketId: activeMarket.id, ...directTrades };
        }

        if (!active) return;
        if (bj?.ok) {
          setLiveOrderBook({ ...bj, loading: false });
        }
        if (tj?.ok && Array.isArray(tj.trades)) {
          setRecentTrades(tj.trades);
        }
      } catch {
        // retain latest stream snapshot
      }
    };

    pullBookAndTrades(false);
    const timer = setInterval(() => pullBookAndTrades(true), 1800);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [surfaceRoute, accessState.granted, activeView, activeMarket, isMainnetDrift, shouldTryApi, markApiDown, markApiUp]);

  // Poll real Mainnet balances, pool liquidity & on-chain positions (/api/mainnet/* -> direct browser fallback)
  const refreshMainnetState = useCallback(async () => {
    if (isMainnetJupiter && activeMarket.jupiterSupported) {
      (async () => {
        try {
          let info = null;
          if (shouldTryApi('mainnet')) {
            const r = await fetch(`/api/mainnet/pool-info?market=${encodeURIComponent(activeMarket.id)}`).catch(() => null);
            const ct = r?.headers?.get?.('content-type') || '';
            if (r?.ok && ct.includes('application/json')) {
              const j = await r.json();
              if (j?.ok) {
                info = j.info || null;
                markApiUp('mainnet');
              }
            } else if (r?.status === 404 || (r && !ct.includes('application/json'))) {
              markApiDown('mainnet');
            }
          }
          if (!info) {
            info = await fetchJupiterPoolInfo(activeMarket).catch(() => null);
          }
          if (info) setJupiterPoolInfo(info);
        } catch {}
      })();
    } else {
      setJupiterPoolInfo(null);
    }

    lastMainnetPollAtRef.current = Date.now();
    if (!isMainnetLive || !wallet.isConnected || wallet.type !== 'extension') {
      if (!isMainnetLive || !wallet.isConnected) {
        setMainnetBalances({ usdc: 0, sol: 0, jitosol: 0, fetchedAt: 0, loading: false });
        setMainnetPositions([]);
        setMainnetTradeHistory([]);
        setMainnetFundingHistory([]);
        setMainnetDelegate({
          active: false,
          delegatePubkey: '',
          onChainDelegate: '',
          matchesLocal: false,
          solBalance: 0,
          loading: false
        });
        mainnetHistoryFetchedRef.current = 0;
        setDriftAccount({
          userExists: false,
          loading: false,
          fetchedAt: 0,
          collateral: { USDC: 0, SOL: 0, jitoSOL: 0 },
          margin: {
            equity: 0,
            availableBalance: 0,
            initialMarginRequirement: 0,
            maintenanceMarginRequirement: 0,
            unrealizedPnl: 0,
            leverage: 0,
            marginRatio: 1
          },
          positions: [],
          openOrders: [],
          builderStatus: null
        });
        if (driftLoadedRef.current) {
          driftLoadedRef.current = false;
          import('../lib/pacificaEngine').then((m) => m.resetPacificaState()).catch(() => {});
        }
      }
      return;
    }

    try {
      const qs = `wallet=${encodeURIComponent(wallet.address)}`;
      let balData = null;
      let posList = null;
      let trList = null;

      const driftTask = isMainnetDrift
        ? (async () => {
            driftLoadedRef.current = true;
            const pac = await import('../lib/pacificaEngine');
            const cfg = platformConfigRef.current || {};
            const builderBps = Number(cfg.baseBuilderFeeBps || 0);
            const builderOverride = {
              builderCode: cfg.builderCode || '',
              ...(builderBps > 0 ? { maxFeeRate: String(Number(Math.max(0.0001, builderBps / 10000).toFixed(6))) } : {})
            };
            const snap = await pac.pacificaFetchAccountSnapshot(wallet.address, builderOverride);
            const agent = pac.getPacificaAgentStatus(wallet.address);
            return {
              ...snap,
              delegateStatus: {
                active: agent.active,
                delegatePubkey: agent.publicKey || '',
                onChainDelegate: agent.publicKey || '',
                matchesLocal: agent.active,
                solBalance: 0
              }
            };
          })().catch(() => null)
        : Promise.resolve(null);

      let driftHistData = null;
      const shouldFetchDriftHist =
        isMainnetDrift &&
        shouldTryApi('mainnet') &&
        Date.now() - mainnetHistoryFetchedRef.current >= 15_000;

      if (shouldTryApi('mainnet')) {
        const [balRes, posRes, trRes, dhRes] = await Promise.all([
          fetch(`/api/mainnet/balances?${qs}&cluster=mainnet-beta`).catch(() => null),
          isMainnetJupiter ? fetch(`/api/mainnet/positions?${qs}`).catch(() => null) : Promise.resolve(null),
          isMainnetJupiter ? fetch(`/api/mainnet/trades?${qs}`).catch(() => null) : Promise.resolve(null),
          shouldFetchDriftHist ? fetch(`/api/mainnet/history?owner=${encodeURIComponent(wallet.address)}&limit=50`).catch(() => null) : Promise.resolve(null)
        ]);
        const any404 = [balRes, posRes, trRes, dhRes].some((r) => r && (r.status === 404 || !(r.headers?.get?.('content-type') || '').includes('application/json')));
        if (any404) markApiDown('mainnet');
        if (balRes?.ok && (balRes.headers?.get?.('content-type') || '').includes('application/json')) {
          const bj = await balRes.json();
          if (bj?.ok) balData = bj;
        }
        if (posRes?.ok && (posRes.headers?.get?.('content-type') || '').includes('application/json')) {
          const pj = await posRes.json();
          if (pj?.ok && Array.isArray(pj.positions)) posList = pj.positions;
        }
        if (trRes?.ok && (trRes.headers?.get?.('content-type') || '').includes('application/json')) {
          const tj = await trRes.json();
          if (tj?.ok && Array.isArray(tj.trades)) trList = tj.trades;
        }
        if (dhRes?.ok && (dhRes.headers?.get?.('content-type') || '').includes('application/json')) {
          const hj = await dhRes.json();
          if (hj?.ok) {
            driftHistData = hj;
            mainnetHistoryFetchedRef.current = Date.now();
          }
        }
      }

      if (!balData) {
        balData = await fetchSolanaWalletBalances(getBrowserMainnetRpcUrl(), wallet.address, {
          usdcMint: MAINNET_USDC_MINT,
          jitosolMint: MAINNET_JITOSOL_MINT
        }).catch(() => null);
      }
      if (isMainnetJupiter && !posList) {
        posList = await fetchJupiterPositions(wallet.address).catch(() => null);
      }
      if (isMainnetJupiter && !trList) {
        trList = await fetchJupiterTrades(wallet.address).catch(() => null);
      }

      const driftSnap = await driftTask;

      if (balData) {
        setMainnetBalances({
          usdc: Number(balData.usdc || 0),
          sol: Number(balData.sol || 0),
          jitosol: Number(balData.jitosol || 0),
          fetchedAt: Date.now(),
          loading: false
        });
      }
      if (Array.isArray(posList)) setMainnetPositions(posList);
      if (Array.isArray(trList)) setMainnetTradeHistory(trList);
      if (driftHistData) {
        if (Array.isArray(driftHistData.trades)) setMainnetTradeHistory(driftHistData.trades);
        if (Array.isArray(driftHistData.fundingPayments)) setMainnetFundingHistory(driftHistData.fundingPayments);
      }
      if (driftSnap) {
        setDriftAccount({
          ...driftSnap,
          loading: false,
          fetchedAt: Date.now()
        });
        if (driftSnap.delegateStatus) {
          setMainnetDelegate({
            ...driftSnap.delegateStatus,
            loading: false
          });
        }
      }
    } catch {
      // keep existing live Mainnet telemetry
    }
  }, [
    isMainnetLive,
    isMainnetDrift,
    isMainnetJupiter,
    activeMarket,
    wallet.isConnected,
    wallet.type,
    wallet.address,
    shouldTryApi,
    markApiDown,
    markApiUp,
    getBrowserMainnetRpcUrl
  ]);

  const refreshMainnetStateRef = useRef(refreshMainnetState);
  refreshMainnetStateRef.current = refreshMainnetState;

  useEffect(() => {
    if (surfaceRoute !== 'app' || !accessState.granted) return undefined;
    refreshMainnetState();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const now = Date.now();
      if (
        isMainnetDrift &&
        now - wsAccountLiveAtRef.current < 25_000 &&
        now - lastMainnetPollAtRef.current < 28_000
      ) {
        return;
      }
      refreshMainnetState();
    }, 6000);
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        refreshMainnetState();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [surfaceRoute, accessState.granted, isMainnetDrift, refreshMainnetState]);

  // Evaluate active Perp Price Alerts against real-time prices
  useEffect(() => {
    if (surfaceRoute !== 'app' || !accessState.granted) return;
    const activePerpAlerts = (priceAlertsRef.current || []).filter((a) => a.active && a.kind !== 'spot');
    if (activePerpAlerts.length === 0) return;

    const triggeredIds = [];
    const firedDetails = [];
    for (const a of activePerpAlerts) {
      const px = Number(prices[a.assetId]?.price || 0);
      if (!Number.isFinite(px) || px <= 0) continue;
      const hit = a.direction === 'below' ? px <= a.targetPrice : px >= a.targetPrice;
      if (hit) {
        triggeredIds.push(a.id);
        firedDetails.push({ alert: a, px });
      }
    }
    if (triggeredIds.length === 0) return;

    const now = Date.now();
    setPriceAlerts((prev) =>
      prev.map((a) => (triggeredIds.includes(a.id) ? { ...a, active: false, triggeredAt: now } : a))
    );
    if (soundEnabledRef.current) playAlertChime();
    for (const { alert, px } of firedDetails) {
      const msg = `${alert.pair} crossed ${alert.direction === 'below' ? 'below' : 'above'} $${alert.targetPrice} (Now $${px.toFixed(px < 1 ? 5 : 2)})`;
      pushToast('Price Alert Triggered', msg, 'info');
      pushInboxNotification({
        kind: 'price_alert',
        severity: 'info',
        title: `Price Alert: ${alert.pair}`,
        body: msg,
        marketId: alert.kind === 'spot' ? '' : alert.assetId,
        symbol: alert.symbol
      });
      sendBrowserNotification(`Bitmae Alert: ${alert.pair}`, msg);
    }
  }, [surfaceRoute, accessState.granted, prices, pushToast, pushInboxNotification]);

  // Periodic Platform Notifications & Market Listing / Delisting Feed Poll
  useEffect(() => {
    if (surfaceRoute !== 'app' || !accessState.granted) return undefined;
    refreshNotifications();
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      refreshNotifications();
    }, 60_000);
    return () => clearInterval(timer);
  }, [surfaceRoute, accessState.granted, refreshNotifications]);

  // Dynamic Perpetual Market Auto-Discovery (/api/mainnet/pacifica/info -> live 80+ markets)
  useEffect(() => {
    if (surfaceRoute !== 'app' || !accessState.granted || !shouldTryApi('mainnet')) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/mainnet/pacifica/info').catch(() => null);
        const ct = res?.headers?.get?.('content-type') || '';
        if (!res?.ok || !ct.includes('application/json')) return;
        const json = await res.json();
        if (cancelled || !Array.isArray(json?.markets) || json.markets.length === 0) return;
        const infoSpecs = json.markets;
        const infoPrices = Array.isArray(json.prices) ? json.prices : [];
        const infoCatalogMeta = json.catalogMeta || null;
        if (Array.isArray(json.newSymbols)) setNewMarketSymbols(json.newSymbols);
        if (Array.isArray(json.delistedSymbols)) setDelistedMarketSymbols(json.delistedSymbols);

        try {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(
              'bitmae_pacifica_specs_v1',
              JSON.stringify({ ts: Date.now(), markets: infoSpecs, prices: infoPrices, catalogMeta: infoCatalogMeta })
            );
          }
        } catch {}

        const mergedMainnet = mergeDynamicPacificaMarkets(BITMAE_MARKETS, infoSpecs, infoPrices, infoCatalogMeta);
        const baseIds = new Set(BITMAE_MARKETS.map((b) => b.id));
        setMarkets((prev) => {
          const customDeployed = prev.filter(
            (m) => m.deployedOnChain || (!baseIds.has(m.id) && !m.dynamicDiscovered)
          );
          return [...mergedMainnet, ...customDeployed];
        });

        if (infoPrices.length > 0) {
          const byPacSym = new Map();
          for (const m of mergedMainnet) {
            if (m.pacificaSymbol) byPacSym.set(String(m.pacificaSymbol).toUpperCase(), m);
          }
          const now = Date.now();
          setPrices((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const row of infoPrices) {
              const sym = String(row?.symbol || '').trim().toUpperCase();
              const m = byPacSym.get(sym);
              if (!m) continue;
              const div = Number(m.pacificaPriceDivisor || 1);
              const mark = Number(row.mark || row.mid || 0) / div;
              if (!Number.isFinite(mark) || mark <= 0) continue;
              const cur = next[m.id] || {};
              if (cur.price > 0) continue;
              const oracle = Number(row.oracle || 0) / div;
              const prevPx = Number(row.yesterday_price || 0) / div;
              const chg = prevPx > 0 ? ((mark - prevPx) / prevPx) * 100 : null;
              next[m.id] = {
                ...cur,
                price: mark,
                oraclePrice: oracle > 0 ? oracle : mark,
                oracleConf: mark * 0.00025,
                confBps: 2.5,
                change24h: Number.isFinite(chg) ? chg : cur.change24h ?? 0,
                volume24h: Number.isFinite(Number(row.volume_24h)) ? Number(row.volume_24h) : cur.volume24h ?? m.vol24hSeed,
                openInterestUsd: Number.isFinite(Number(row.open_interest)) ? Number(row.open_interest) * mark * div : cur.openInterestUsd ?? m.oiUsdSeed,
                fundingRate1h: Number.isFinite(Number(row.funding)) ? Number(row.funding) : cur.fundingRate1h ?? 0,
                publishTime: now,
                loading: false,
                priceSource: 'Mainnet Book'
              };
              changed = true;
            }
            return changed ? next : prev;
          });
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [surfaceRoute, accessState.granted, shouldTryApi]);

  // Live Cross-Margin WebSocket Streaming (`prices`, `book`, `trades`, `account_positions`, `account_info`, `account_order_updates`)
  useEffect(() => {
    if (surfaceRoute !== 'app' || !accessState.granted || !isMainnetDrift) {
      if (pacificaWsRef.current) {
        pacificaWsRef.current.close();
        pacificaWsRef.current = null;
      }
      wsBookLiveAtRef.current = 0;
      wsPricesLiveAtRef.current = 0;
      wsAccountLiveAtRef.current = 0;
      return undefined;
    }

    let cancelled = false;
    let client = null;
    let orderRefreshTimer = null;

    const findMarketByPacSym = (rawSym) => {
      const clean = String(rawSym || '').trim().toUpperCase();
      if (!clean) return null;
      return (
        marketsRef.current.find(
          (m) => String(m.pacificaSymbol || '').toUpperCase() === clean || m.symbol === clean
        ) ||
        getPacificaMarketBySymbol(rawSym) ||
        resolveDynamicMarket(rawSym, marketsRef.current)
      );
    };

    import('../lib/pacificaWs')
      .then(({ createPacificaWsClient }) => {
        if (cancelled) return;
        client = createPacificaWsClient({
          onPrices: (rows) => {
            const now = Date.now();
            wsPricesLiveAtRef.current = now;
            setPrices((prev) => {
              let changed = false;
              const next = { ...prev };
              for (const r of rows) {
                const m = findMarketByPacSym(r?.symbol);
                if (!m) continue;
                const div = Number(m.pacificaPriceDivisor || 1);
                const mark = Number(r.mark || r.mid || 0) / div;
                if (!Number.isFinite(mark) || mark <= 0) continue;
                const cur = next[m.id] || {};
                const oracle = Number(r.oracle || 0) / div;
                const prevPx = Number(r.yesterday_price || 0) / div;
                const chg = prevPx > 0 ? ((mark - prevPx) / prevPx) * 100 : null;
                const funding = Number.isFinite(Number(r.funding)) ? Number(r.funding) : cur.fundingRate1h;
                const oiUsd = Number.isFinite(Number(r.open_interest)) ? Number(r.open_interest) * mark * div : cur.openInterestUsd;
                const volUsd = Number.isFinite(Number(r.volume_24h)) && Number(r.volume_24h) > 0
                  ? Number(r.volume_24h)
                  : cur.volume24h;
                next[m.id] = {
                  ...cur,
                  price: mark,
                  oraclePrice: oracle > 0 ? oracle : mark,
                  oracleConf: cur.oracleConf || mark * 0.00025,
                  confBps: cur.confBps || 2.5,
                  ...(Number.isFinite(chg) ? { change24h: chg } : {}),
                  ...(Number.isFinite(funding) ? { fundingRate1h: funding } : {}),
                  ...(Number.isFinite(oiUsd) && oiUsd > 0 ? { openInterestUsd: oiUsd } : {}),
                  ...(Number.isFinite(volUsd) && volUsd > 0 ? { volume24h: volUsd } : {}),
                  publishTime: now,
                  ageMs: 0,
                  loading: false,
                  priceSource: 'Live Stream'
                };
                changed = true;
              }
              return changed ? next : prev;
            });
          },
          onBook: (data) => {
            const curM = activeMarketRef.current;
            if (!curM?.pacificaSymbol || activeViewRef.current !== 'trade') return;
            if (String(data?.s || '').toUpperCase() !== String(curM.pacificaSymbol).toUpperCase()) return;
            const rawBids = Array.isArray(data?.l?.[0]) ? data.l[0] : [];
            const rawAsks = Array.isArray(data?.l?.[1]) ? data.l[1] : [];
            if (rawBids.length === 0 && rawAsks.length === 0) return;

            const div = Number(curM.pacificaPriceDivisor || 1);
            const szDec = Math.max(0, Math.min(8, Number(curM.szDecimals ?? 2)));
            const parsedAsks = rawAsks
              .map((l) => ({ price: Number(l.p) / div, size: Number(l.a) * div, count: Number(l.n || 1) }))
              .filter((x) => Number.isFinite(x.price) && x.price > 0 && Number.isFinite(x.size) && x.size > 0)
              .sort((a, b) => a.price - b.price)
              .slice(0, 16);
            const parsedBids = rawBids
              .map((l) => ({ price: Number(l.p) / div, size: Number(l.a) * div, count: Number(l.n || 1) }))
              .filter((x) => Number.isFinite(x.price) && x.price > 0 && Number.isFinite(x.size) && x.size > 0)
              .sort((a, b) => b.price - a.price)
              .slice(0, 16);

            if (parsedAsks.length === 0 && parsedBids.length === 0) return;

            let askCum = 0;
            const asksAsc = parsedAsks.map((lvl) => {
              const sz = Number(lvl.size.toFixed(szDec));
              askCum += sz;
              return {
                price: lvl.price,
                size: sz,
                sizeUsd: sz * lvl.price,
                total: askCum,
                totalUsd: askCum * lvl.price,
                count: lvl.count,
                isPropAmm: false
              };
            });
            let bidCum = 0;
            const bids = parsedBids.map((lvl) => {
              const sz = Number(lvl.size.toFixed(szDec));
              bidCum += sz;
              return {
                price: lvl.price,
                size: sz,
                sizeUsd: sz * lvl.price,
                total: bidCum,
                totalUsd: bidCum * lvl.price,
                count: lvl.count,
                isPropAmm: false
              };
            });

            const bestAsk = asksAsc[0]?.price || 0;
            const bestBid = bids[0]?.price || 0;
            const mid = bestAsk > 0 && bestBid > 0 ? (bestAsk + bestBid) / 2 : bestAsk || bestBid || 0;
            const spread = bestAsk > 0 && bestBid > 0 ? Math.max(0, bestAsk - bestBid) : 0;
            const spreadPct = mid > 0 ? (spread / mid) * 100 : 0;
            const totalBook = bidCum + askCum;
            const bidRatioPct = totalBook > 0 ? Math.round((bidCum / totalBook) * 100) : 50;

            wsBookLiveAtRef.current = Date.now();
            setLiveOrderBook({
              asks: asksAsc.slice().reverse(),
              bids,
              spread,
              spreadPct,
              bidRatioPct,
              askRatioPct: 100 - bidRatioPct,
              source: 'Live Stream',
              live: asksAsc.length > 0 && bids.length > 0,
              ts: Date.now(),
              loading: false
            });
          },
          onTrades: (rows) => {
            const curM = activeMarketRef.current;
            if (!curM?.pacificaSymbol || activeViewRef.current !== 'trade') return;
            const targetSym = String(curM.pacificaSymbol).toUpperCase();
            const div = Number(curM.pacificaPriceDivisor || 1);
            const incoming = [];
            for (const r of rows) {
              if (String(r?.s || '').toUpperCase() !== targetSym) continue;
              const px = Number(r?.p || 0) / div;
              const sz = Number(r?.a || 0) * div;
              if (!Number.isFinite(px) || px <= 0 || !Number.isFinite(sz) || sz <= 0) continue;
              const dir = String(r?.d || '').toLowerCase();
              const isSell = dir.includes('short') || dir === 'ask';
              incoming.push({
                id: String(r?.h ?? `${r?.t}-${px}-${sz}`),
                price: px,
                size: sz,
                sizeUsd: px * sz,
                side: isSell ? 'SELL' : 'BUY',
                isBuyerMaker: isSell,
                ts: Number(r?.t || Date.now()),
                source: 'Live Stream'
              });
            }
            if (incoming.length === 0) return;
            setRecentTrades((prev) => {
              const seen = new Set();
              const merged = [];
              for (const item of [...incoming.reverse(), ...prev]) {
                if (seen.has(item.id)) continue;
                seen.add(item.id);
                merged.push(item);
                if (merged.length >= 30) break;
              }
              return merged;
            });
          },
          onAccountPositions: (rows) => {
            const mapped = [];
            for (const pos of rows) {
              const rawSym = String(pos?.s || '').trim();
              const m = findMarketByPacSym(rawSym);
              const marketId = m?.id || `${rawSym.toUpperCase().replace(/^K/, '')}-PERP`;
              const div = Number(m?.pacificaPriceDivisor || 1);
              const rawAmt = Math.abs(Number(pos?.a || 0));
              if (!Number.isFinite(rawAmt) || rawAmt <= 0) continue;
              const entryPrice = Number(pos?.p || 0) > 0 ? Number(pos.p) / div : 0;
              const liqPrice = Number(pos?.l || 0) > 0 ? Number(pos.l) / div : 0;
              const isLong = String(pos?.d || '').toLowerCase() !== 'ask';
              const sizeBase = rawAmt * div;
              const notionalUsd = sizeBase * entryPrice;
              const marginUsd = Number(pos?.m || 0) > 0
                ? Number(pos.m)
                : notionalUsd / Math.max(1, Number(m?.pacificaMaxLeverage || 10));
              mapped.push({
                id: `pac-${rawSym}-${isLong ? 'long' : 'short'}`,
                marketId,
                pair: m?.pair || marketId,
                pacificaSymbol: rawSym,
                side: isLong ? 'LONG' : 'SHORT',
                size: sizeBase,
                entryPrice,
                markPrice: entryPrice,
                liqPrice,
                leverage: marginUsd > 0 ? Number((notionalUsd / marginUsd).toFixed(2)) : (m?.pacificaMaxLeverage || 10),
                notionalUsd,
                marginUsd,
                unrealizedPnl: 0,
                fundingPaidUsd: Number(pos?.f || 0),
                isolated: Boolean(pos?.i),
                openedAt: Number(pos?.t || Date.now())
              });
            }
            wsAccountLiveAtRef.current = Date.now();
            setDriftAccount((prev) => ({
              ...prev,
              userExists: true,
              positions: mapped,
              fetchedAt: Date.now()
            }));
          },
          onAccountInfo: (data) => {
            wsAccountLiveAtRef.current = Date.now();
            const balanceUsd = Number(data?.b || 0);
            const equity = Number(data?.ae ?? balanceUsd);
            const availableToSpend = Number(data?.as ?? data?.aw ?? equity);
            const availableToWithdraw = Number(data?.aw ?? availableToSpend);
            const marginUsed = Number(data?.mu || 0);
            const mmrUsd = Number(data?.cm || 0);
            setDriftAccount((prev) => ({
              ...prev,
              userExists: true,
              collateral: {
                ...prev.collateral,
                USDC: Math.max(0, Number(balanceUsd.toFixed(6)))
              },
              margin: {
                ...prev.margin,
                equity: Math.max(0, equity),
                availableBalance: Math.max(0, availableToSpend),
                availableToWithdraw: Math.max(0, availableToWithdraw),
                initialMarginRequirement: Math.max(0, marginUsed),
                maintenanceMarginRequirement: Math.max(0, mmrUsd),
                unrealizedPnl: equity - balanceUsd,
                marginRatio: equity > 0 ? Math.max(0, (equity - mmrUsd) / equity) : 1
              },
              fetchedAt: Date.now()
            }));
          },
          onAccountOrderUpdate: () => {
            notifyFillChime();
            if (orderRefreshTimer) clearTimeout(orderRefreshTimer);
            orderRefreshTimer = setTimeout(() => {
              refreshMainnetStateRef.current?.();
            }, 400);
          },
          onStatus: (st) => {
            if (st === 'reconnecting' || st === 'closed') {
              wsAccountLiveAtRef.current = 0;
            }
          }
        });
        pacificaWsRef.current = client;
        client.setMarketSymbol(activeViewRef.current === 'trade' ? activeMarketRef.current?.pacificaSymbol || '' : '');
        if (wallet.isConnected && wallet.type === 'extension' && wallet.address) {
          client.setAccount(wallet.address);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      wsAccountLiveAtRef.current = 0;
      if (orderRefreshTimer) clearTimeout(orderRefreshTimer);
      if (client) client.close();
      if (pacificaWsRef.current === client) pacificaWsRef.current = null;
    };
  }, [surfaceRoute, accessState.granted, isMainnetDrift]);

  // Keep active WS symbol & wallet subscription synced cleanly without tearing down connection
  useEffect(() => {
    const client = pacificaWsRef.current;
    if (!client) return;
    client.setMarketSymbol(activeView === 'trade' ? activeMarket?.pacificaSymbol || '' : '');
    client.setAccount(wallet.isConnected && wallet.type === 'extension' ? wallet.address : '');
  }, [activeView, activeMarket?.pacificaSymbol, wallet.isConnected, wallet.type, wallet.address]);

  const trackMainnetConfirmation = useCallback(
    (signature, actionLabel = 'Order') => {
      if (!signature) return;
      (async () => {
        const res = await transportRef.current.confirmSignature(signature, {
          timeoutMs: 18_000,
          pollIntervalMs: 1_200,
          useEr: false
        });
        if (res.err) {
          setExecutionLog((prev) =>
            prev.map((item) => (item.id === signature ? { ...item, mode: 'Failed On-Chain' } : item))
          );
          pushToast(`Mainnet ${actionLabel} Failed`, 'Transaction reverted on-chain', 'error');
          refreshMainnetState();
          return;
        }
        if (res.confirmed) {
          setExecutionLog((prev) =>
            prev.map((item) => (item.id === signature ? { ...item, mode: 'Confirmed Mainnet Tx' } : item))
          );
          pushToast(
            `Mainnet ${actionLabel} Confirmed`,
            `${signature.slice(0, 8)}... confirmed on Solana`,
            'success'
          );
          refreshMainnetState();
          setTimeout(refreshMainnetState, 2500);
          return;
        }
        if (res.timedOut) {
          setExecutionLog((prev) =>
            prev.map((item) => (item.id === signature ? { ...item, mode: 'Sent (Check Solscan)' } : item))
          );
          refreshMainnetState();
        }
      })();
    },
    [pushToast, refreshMainnetState]
  );

  const switchClusterMode = useCallback(
    (targetCluster) => {
      const next = targetCluster === 'mainnet-beta' ? 'mainnet-beta' : 'devnet';
      if (next === cluster) return;
      setCluster(next);
      setSelectedLimitPrice(null);
      if (next === 'mainnet-beta' && activeView === 'slab') {
        setActiveView('trade');
      }
      const targetEngine = resolveActiveEngine(next, import.meta.env);
      if (
        next === 'mainnet-beta' &&
        (targetEngine === ENGINE_MODES.PACIFICA_PERPS || targetEngine === ENGINE_MODES.DRIFT_PERPS) &&
        (activeMarket?.marketKind === 1 || !isDriftSupportedMarket(activeMarket))
      ) {
        setActiveMarketId('SOL-PERP');
      } else if (next === 'mainnet-beta' && targetEngine === ENGINE_MODES.JUPITER_PERPS && !isJupiterSupportedMarket(activeMarket)) {
        setActiveMarketId('SOL-PERP');
      }
      if (next === 'mainnet-beta' && wallet.isConnected && wallet.type === 'local-devnet') {
        setWallet({ isConnected: false, address: '', name: '', type: '', signer: null });
        setSessionKey((s) => ({ ...s, active: false, signer: null }));
        setIsDelegatedEr(false);
        pushToast(
          'Mainnet · Live Activated',
          'Ephemeral Devnet signer cleared — connect a Solana wallet extension to trade real funds.',
          'info'
        );
        return;
      }
      pushToast(
        next === 'mainnet-beta' ? 'Mainnet · Live' : 'Devnet · Beta (Bitmae Slab)',
        next === 'mainnet-beta'
          ? 'Connected to Solana Mainnet-Beta liquidity.'
          : 'Switched to Bitmae native Pinocchio Slab & MagicBlock ER sandbox.',
        'success'
      );
    },
    [cluster, activeView, activeMarket, wallet.isConnected, wallet.type, pushToast]
  );

  // Live OrderBook (OKX SWAP / HL L2 for continuous perps; Prop-AMM for bounded outcome markets)
  const activePriceData = prices[activeMarket.id] || {};
  const activePrice = Number(activePriceData.price || 0);
  const activeOracle = Number(activePriceData.oraclePrice || activePrice || 0);
  const activeConf = Number(activePriceData.oracleConf || (activeOracle > 0 ? activeOracle * 0.00025 : 0));

  const orderBook = useMemo(() => {
    if (activeMarket.marketKind === 1) {
      return buildHybridOrderBook(
        activeMarket,
        activePrice || activeMarket.initialPrice || 0.5,
        activeConf,
        activePriceData.netInventoryBase || 0,
        groupingMultiplier,
        16
      );
    }
    if (!groupingMultiplier || groupingMultiplier <= 1 || !liveOrderBook?.asks?.length) {
      return liveOrderBook;
    }
    const step = Number(activeMarket.tickSize || 0.01) * groupingMultiplier;
    const bucketRows = (rows, isAsk) => {
      const map = new Map();
      for (const r of rows) {
        const bPx = isAsk ? Math.ceil(r.price / step) * step : Math.floor(r.price / step) * step;
        const key = Number(bPx.toFixed(8));
        const cur = map.get(key) || { price: key, size: 0, sizeUsd: 0, count: 0, isPropAmm: r.isPropAmm };
        cur.size += r.size;
        cur.sizeUsd += r.sizeUsd;
        cur.count += r.count || 1;
        map.set(key, cur);
      }
      const sorted = Array.from(map.values()).sort((a, b) => (isAsk ? a.price - b.price : b.price - a.price));
      let cum = 0;
      const out = sorted.map((row) => {
        cum += row.size;
        return { ...row, total: cum, totalUsd: cum * row.price };
      });
      return isAsk ? out.reverse() : out;
    };
    const groupedAsks = bucketRows(liveOrderBook.asks, true);
    const groupedBids = bucketRows(liveOrderBook.bids, false);
    const bestAsk = groupedAsks[groupedAsks.length - 1]?.price || 0;
    const bestBid = groupedBids[0]?.price || 0;
    const mid = bestAsk && bestBid ? (bestAsk + bestBid) / 2 : 0;
    const spread = bestAsk && bestBid ? Math.max(0, bestAsk - bestBid) : 0;
    return {
      ...liveOrderBook,
      asks: groupedAsks,
      bids: groupedBids,
      spread,
      spreadPct: mid > 0 ? (spread / mid) * 100 : 0
    };
  }, [activeMarket, activePrice, activeConf, activePriceData.netInventoryBase, groupingMultiplier, liveOrderBook]);

  // Multi-collateral valuation & portfolio margin metrics (separated cleanly: Mainnet Cross-Margin vs Mainnet Wallet vs Devnet)
  const solPx = Number(prices['SOL-PERP']?.price || 0);
  const jitoPx = solPx * 1.08;
  const effectiveCollateral = isMainnetDrift
    ? {
        usdc: Number(driftAccount.collateral?.USDC || 0),
        sol: Number(driftAccount.collateral?.SOL || 0),
        jitosol: Number(driftAccount.collateral?.jitoSOL || 0)
      }
    : isMainnetLive
      ? { usdc: mainnetBalances.usdc, sol: mainnetBalances.sol, jitosol: mainnetBalances.jitosol }
      : collateral;

  const collateralValuation = useMemo(
    () => evaluateCollateral(effectiveCollateral, { solPrice: solPx, jitosolPrice: jitoPx }),
    [effectiveCollateral, solPx, jitoPx]
  );

  const livePositions = useMemo(() => {
    if (isMainnetDrift) {
      return (driftAccount.positions || []).map((pos) => {
        const m = markets.find((mk) => mk.id === pos.marketId) || activeMarket;
        const mark = Number(prices[m.id]?.price || pos.markPrice || pos.entryPrice || 0);
        const isLong = String(pos.side).toUpperCase() !== 'SHORT';
        const sizeBase = Number(pos.size || 0);
        const sizeSigned = isLong ? sizeBase : -sizeBase;
        const livePnl = pos.entryPrice > 0 && mark > 0
          ? computePositionPnl(sizeSigned, pos.entryPrice, mark)
          : Number(pos.unrealizedPnl || 0);
        const notionalUsd = mark > 0 ? sizeBase * mark : Number(pos.notionalUsd || 0);
        const marginUsed = Number(pos.marginUsd || (pos.leverage > 0 ? notionalUsd / pos.leverage : 0));
        return {
          ...pos,
          positionId: pos.id,
          pair: m.pair,
          isLong,
          sizeBase,
          markPrice: mark,
          notionalUsd,
          marginUsed,
          unrealizedPnl: livePnl,
          roePct: marginUsed > 0 ? (livePnl / marginUsed) * 100 : 0,
          liqPrice: Number(pos.liqPrice || 0),
          isCross: true
        };
      });
    }

    if (isMainnetJupiter) {
      return mainnetPositions.map((pos) => {
        const m = markets.find((mk) => mk.id === pos.marketId) || activeMarket;
        const mark = Number(prices[m.id]?.price || pos.markPrice || pos.entryPrice || 0);
        const isLong = String(pos.side).toUpperCase() !== 'SHORT';
        const sizeBase = pos.entryPrice > 0 ? pos.sizeUsd / pos.entryPrice : pos.sizeBase || 0;
        const sizeSigned = isLong ? sizeBase : -sizeBase;
        const livePnl = pos.entryPrice > 0 && mark > 0 ? computePositionPnl(sizeSigned, pos.entryPrice, mark) : Number(pos.pnlUsd || 0);
        const marginUsed = Number(pos.collateralUsd || (pos.leverage > 0 ? pos.sizeUsd / pos.leverage : 0));
        return {
          ...pos,
          pair: m.pair,
          isLong,
          sizeBase,
          markPrice: mark,
          notionalUsd: mark > 0 ? sizeBase * mark : pos.sizeUsd,
          marginUsed,
          unrealizedPnl: livePnl,
          roePct: marginUsed > 0 ? (livePnl / marginUsed) * 100 : 0,
          liqPrice: Number(pos.liquidationPrice || 0),
          isCross: false
        };
      });
    }

    return positions.map((pos) => {
      const m = markets.find((mk) => mk.id === pos.marketId) || activeMarket;
      const mark = Number(prices[m.id]?.price || pos.entryPrice || 0);
      const sizeSigned = pos.isLong ? pos.sizeBase : -pos.sizeBase;
      const unrealizedPnl = computePositionPnl(sizeSigned, pos.entryPrice, mark);
      const notionalUsd = pos.sizeBase * mark;
      const marginUsed = notionalUsd / Math.max(1, pos.leverage);
      const liqPrice = estimateLiquidationPrice({
        sizeSigned,
        entryPrice: pos.entryPrice,
        collateralUsd: pos.isCross ? collateralValuation.weightedUsd : pos.isolatedMarginUsd || marginUsed,
        mmrBps: m.mmrBps || 250
      });
      return {
        ...pos,
        markPrice: mark,
        notionalUsd,
        marginUsed,
        unrealizedPnl,
        roePct: marginUsed > 0 ? (unrealizedPnl / marginUsed) * 100 : 0,
        liqPrice
      };
    });
  }, [isMainnetDrift, driftAccount.positions, isMainnetJupiter, mainnetPositions, positions, markets, prices, activeMarket, collateralValuation.weightedUsd]);

  const portfolioStats = useMemo(() => {
    const unrealizedPnl = livePositions.reduce((s, p) => s + p.unrealizedPnl, 0);
    const totalNotional = livePositions.reduce((s, p) => s + p.notionalUsd, 0);
    const totalMarginUsed = livePositions.reduce((s, p) => s + p.marginUsed, 0);

    if (isMainnetDrift) {
      const equity = driftAccount.userExists ? Number(driftAccount.margin?.equity || 0) : 0;
      const availableBalance = driftAccount.userExists ? Number(driftAccount.margin?.availableBalance || 0) : 0;
      const mmr = Number(driftAccount.margin?.maintenanceMarginRequirement || 0);
      const marginRatio = mmr > 0 ? (equity / mmr) * 100 : 100;
      return {
        rawCollateralUsd: collateralValuation.rawUsd,
        weightedCollateralUsd: equity,
        unrealizedPnl: livePositions.length > 0 ? unrealizedPnl : Number(driftAccount.margin?.unrealizedPnl || 0),
        equity,
        availableBalance,
        totalNotional,
        totalMarginUsed: Number(driftAccount.margin?.initialMarginRequirement || totalMarginUsed),
        marginRatio,
        leverage: Number(driftAccount.margin?.leverage || 0)
      };
    }

    const equity = collateralValuation.weightedUsd + unrealizedPnl;
    const availableBalance = Math.max(0, equity - totalMarginUsed);
    const maintMargin = livePositions.reduce((s, p) => {
      const m = markets.find((mk) => mk.id === p.marketId);
      return s + (p.notionalUsd * (m?.mmrBps || 250)) / 10_000;
    }, 0);
    const marginRatio = maintMargin > 0 ? (equity / maintMargin) * 100 : 100;
    return {
      rawCollateralUsd: collateralValuation.rawUsd,
      weightedCollateralUsd: collateralValuation.weightedUsd,
      unrealizedPnl,
      equity,
      availableBalance: isMainnetLive ? collateralValuation.rawUsd : availableBalance,
      totalNotional,
      totalMarginUsed,
      marginRatio
    };
  }, [isMainnetDrift, driftAccount, livePositions, collateralValuation, markets, isMainnetLive]);

  // Reset passive fill/position tracker whenever wallet or cluster changes
  useEffect(() => {
    prevTrackedOrdersRef.current = new Map();
    prevTrackedPositionsRef.current = new Map();
    trackerInitializedRef.current = false;
  }, [wallet.address, wallet.isConnected, cluster]);

  // Passive Order Fill / TP-SL Close Detection (skips manual cancels/closes within 6s)
  useEffect(() => {
    if (!wallet.isConnected) return;
    const nextOrders = new Map();
    for (const o of openOrders) {
      if (o?.id !== undefined && o?.id !== null) nextOrders.set(String(o.id), o);
    }
    const nextPositions = new Map();
    for (const p of livePositions) {
      const k = String(p.positionId || `${p.marketId}-${p.isLong ? 'L' : 'S'}`);
      nextPositions.set(k, p);
    }

    if (!trackerInitializedRef.current) {
      if (nextOrders.size > 0 || nextPositions.size > 0 || (isMainnetDrift && driftAccount.fetchedAt > 0)) {
        prevTrackedOrdersRef.current = nextOrders;
        prevTrackedPositionsRef.current = nextPositions;
        trackerInitializedRef.current = true;
      }
      return;
    }

    const isRecentManual = Date.now() - manualActionTsRef.current < 6_000;
    if (!isRecentManual) {
      for (const [id, prevOrder] of prevTrackedOrdersRef.current.entries()) {
        if (!nextOrders.has(id)) {
          const pairLabel = formatPairText(prevOrder.pair || prevOrder.marketId);
          const body = `${prevOrder.isLong ? 'Long' : 'Short'} ${prevOrder.type || 'LIMIT'} order on ${pairLabel} is no longer resting (filled or closed).`;
          pushInboxNotification({
            kind: 'fill',
            severity: 'success',
            title: `Order Executed · ${pairLabel}`,
            body,
            marketId: prevOrder.marketId || '',
            symbol: prevOrder.symbol || ''
          });
          pushToast(`Order Executed · ${pairLabel}`, body, 'success');
          if (soundEnabledRef.current) playFillChime();
          sendBrowserNotification(`Bitmae Fill · ${pairLabel}`, body);
        }
      }

      for (const [key, prevPos] of prevTrackedPositionsRef.current.entries()) {
        if (!nextPositions.has(key)) {
          const pairLabel = formatPairText(prevPos.pair || prevPos.marketId);
          const body = `${prevPos.isLong ? 'Long' : 'Short'} position on ${pairLabel} has been closed (TP/SL or settlement).`;
          pushInboxNotification({
            kind: 'tpsl',
            severity: 'info',
            title: `Position Closed · ${pairLabel}`,
            body,
            marketId: prevPos.marketId || '',
            symbol: prevPos.symbol || ''
          });
          pushToast(`Position Closed · ${pairLabel}`, body, 'info');
          if (soundEnabledRef.current) playFillChime();
          sendBrowserNotification(`Bitmae Position Closed · ${pairLabel}`, body);
        }
      }
    }

    prevTrackedOrdersRef.current = nextOrders;
    prevTrackedPositionsRef.current = nextPositions;
  }, [wallet.isConnected, openOrders, livePositions, isMainnetDrift, driftAccount.fetchedAt, pushInboxNotification, pushToast]);

  // High Margin Usage Risk Alert (>= 75%, max once per 10 minutes)
  useEffect(() => {
    if (!wallet.isConnected || isMainnetJupiter || livePositions.length === 0) return;
    const eq = Number(portfolioStats.equity || 0);
    const used = Number(portfolioStats.totalMarginUsed || 0);
    if (!(eq > 0)) return;
    const usagePct = (used / eq) * 100;
    if (usagePct >= 75 && Date.now() - lastMarginWarnTsRef.current > 600_000) {
      lastMarginWarnTsRef.current = Date.now();
      const body = `Margin usage reached ${usagePct.toFixed(1)}%. Consider adding collateral or reducing leverage.`;
      pushInboxNotification({
        kind: 'risk',
        severity: 'warning',
        title: 'High Margin Usage Warning',
        body
      });
      pushToast('High Margin Usage Warning', body, 'error');
      if (soundEnabledRef.current) playAlertChime();
      sendBrowserNotification('Bitmae Margin Warning', body);
    }
  }, [wallet.isConnected, isMainnetJupiter, livePositions.length, portfolioStats.equity, portfolioStats.totalMarginUsed, pushInboxNotification, pushToast]);

  const activeMarketLeverage = useMemo(() => {
    const saved = leverageByMarket[activeMarket.id];
    return {
      leverage: saved?.leverage || Math.min(10, activeMarket.maxLeverage),
      isCross: saved?.isCross !== undefined ? saved.isCross : true
    };
  }, [leverageByMarket, activeMarket]);

  const syncedLevRef = useRef({});
  const updateMarketLeverage = useCallback((marketId, leverage, isCross = true) => {
    setLeverageByMarket((prev) => ({
      ...prev,
      [marketId]: { leverage, isCross }
    }));
  }, []);

  const updateMarketMarginMode = useCallback(
    async (marketId, isIsolated) => {
      updateMarketLeverage(marketId, activeMarketLeverage.leverage, !isIsolated);
      if (!isMainnetDrift || !wallet.isConnected || wallet.type !== 'extension' || !driftAccount.userExists) {
        return true;
      }
      const market = markets.find((m) => m.id === marketId) || activeMarket;
      try {
        const pac = await import('../lib/pacificaEngine');
        await pac.pacificaUpdateMarginMode({
          wallet,
          market,
          isIsolated,
          useDelegate: mainnetDelegate.active
        });
        pushToast(
          `${isIsolated ? 'Isolated' : 'Cross'} Margin Enabled`,
          `${market.pair}`,
          'success'
        );
        await refreshMainnetState();
        return true;
      } catch (err) {
        pushToast('Margin Mode Update Failed', formatUserError(err), 'error');
        return false;
      }
    },
    [
      isMainnetDrift,
      wallet,
      driftAccount.userExists,
      markets,
      activeMarket,
      activeMarketLeverage.leverage,
      mainnetDelegate.active,
      updateMarketLeverage,
      pushToast,
      refreshMainnetState
    ]
  );

  // Wallet Connections
  const connectWallet = useCallback(
    async (walletId) => {
      try {
        if (walletId === 'local-ed25519') {
          const w = await createLocalDevnetWallet();
          setWallet({ isConnected: true, ...w });
          setIsConnectModalOpen(false);
          pushToast('Devnet Keypair Connected', w.address, 'success');
          return w;
        }
        const list = discoverSolanaWallets();
        const entry = list.find((w) => w.id === walletId);
        const w = await connectExtensionWallet(entry);
        setWallet({ isConnected: true, ...w });
        setIsConnectModalOpen(false);
        pushToast(`${w.name} Connected`, w.address, 'success');
        return w;
      } catch (err) {
        pushToast('Connection Failed', err?.message || 'Wallet rejected connection', 'error');
        return null;
      }
    },
    [pushToast]
  );

  const disconnectWallet = useCallback(() => {
    const prevAddr = wallet.address;
    setWallet({ isConnected: false, address: '', name: '', type: '', signer: null });
    setSessionKey((s) => ({ ...s, active: false, signer: null }));
    setIsDelegatedEr(false);
    if (prevAddr) {
      import('../lib/pacificaEngine')
        .then((m) => m.clearLocalPacificaAgentKey?.(prevAddr))
        .catch(() => {});
    }
    pushToast('Wallet Disconnected', '');
  }, [wallet.address, pushToast]);

  const executeInstructionWithMode = useCallback(
    async ({ ix = null, ixs = null, cu, useEr = false, signerOverride = null }) => {
      const instructions = ixs || (ix ? [ix] : []);
      if (isLiveDeployedProgram(clusterConfig.bitmaeCoreProgramId) && wallet.isConnected) {
        const activeSigner = signerOverride || wallet;
        return signAndSendWithWallet({
          wallet: activeSigner,
          transport: transportRef.current,
          instructions,
          feePayer: activeSigner.address,
          computeUnitLimit: cu,
          microLamports: networkStats.priorityMicroLamports,
          useEr
        });
      }
      const primary = instructions[instructions.length - 1] || ix;
      const signature = await computeInstructionDigestBase58(primary.data);
      return {
        signature,
        mode: 'Local Pinocchio Dry-Run',
        latencyMs: useEr ? 14 : networkStats.rttMs,
        explorerUrl: ''
      };
    },
    [clusterConfig.bitmaeCoreProgramId, wallet, networkStats.priorityMicroLamports, networkStats.rttMs]
  );

  // Live On-Chain State Hydration (MarketSlabs + MarginAccount) when deployed Program ID is active
  const refreshOnChainState = useCallback(async () => {
    const live = isLiveDeployedProgram(clusterConfig.bitmaeCoreProgramId);
    if (!live) {
      setOnChainSync((s) => ({ ...s, liveProgram: false, synced: false }));
      return;
    }
    try {
      const slabs = await transportRef.current.fetchAllMarketSlabs(markets);
      let pendingFillsTotal = 0;
      const onChainOrders = [];

      if (slabs.length > 0) {
        setPrices((prev) => {
          const next = { ...prev };
          for (const item of slabs) {
            pendingFillsTotal += item.slab.pendingFillCount || 0;
            const cur = prev[item.market.id] || {};
            next[item.market.id] = {
              ...cur,
              haircutRatio: item.slab.haircutRatio,
              price: item.slab.markPrice > 0 ? item.slab.markPrice : cur.price,
              oraclePrice: item.slab.oraclePrice > 0 ? item.slab.oraclePrice : cur.oraclePrice
            };
            if (wallet.isConnected) {
              for (const b of item.slab.bids || []) {
                if (b.owner === wallet.address) {
                  onChainOrders.push({
                    id: String(b.orderId),
                    marketId: item.market.id,
                    pair: item.market.pair,
                    isLong: true,
                    price: b.price,
                    sizeBase: b.sizeBase,
                    tif: b.tif === 1 ? 'Alo' : 'Gtc',
                    reduceOnly: b.reduceOnly,
                    time: Date.now()
                  });
                }
              }
              for (const a of item.slab.asks || []) {
                if (a.owner === wallet.address) {
                  onChainOrders.push({
                    id: String(a.orderId),
                    marketId: item.market.id,
                    pair: item.market.pair,
                    isLong: false,
                    price: a.price,
                    sizeBase: a.sizeBase,
                    tif: a.tif === 1 ? 'Alo' : 'Gtc',
                    reduceOnly: a.reduceOnly,
                    time: Date.now()
                  });
                }
              }
            }
          }
          return next;
        });
      }

      if (wallet.isConnected) {
        const [marginPda] = await deriveMarginAccountPda(clusterConfig.bitmaeCoreProgramId, wallet.address);
        const margin = await transportRef.current.fetchMarginAccount(marginPda);
        if (margin) {
          setCollateral({
            usdc: margin.usdcBalance,
            sol: margin.solBalance,
            jitosol: margin.jitosolBalance
          });
          setPositions(
            (margin.positions || []).map((p) => {
              const mk = markets.find((m) => m.marketId === p.marketId) || markets[0];
              return {
                marketId: mk.id,
                pair: mk.pair,
                isLong: p.sizeSigned >= 0,
                sizeBase: Math.abs(p.sizeSigned),
                entryPrice: p.entryPrice,
                leverage: p.leverage || 10,
                isCross: p.isCross,
                isolatedMarginUsd: p.isolatedMarginUsd,
                tpPrice: p.tpPrice,
                slPrice: p.slPrice
              };
            })
          );
          if (onChainOrders.length > 0 || slabs.length > 0) {
            setOpenOrders(onChainOrders);
          }
        }
      }

      setOnChainSync({
        liveProgram: true,
        synced: true,
        lastSyncSlot: networkStats.slot,
        pendingMakerFills: pendingFillsTotal,
        onChainSlabsLoaded: slabs.length
      });
    } catch {
      setOnChainSync((s) => ({ ...s, liveProgram: live, synced: false }));
    }
  }, [clusterConfig.bitmaeCoreProgramId, markets, wallet.isConnected, wallet.address, networkStats.slot]);

  useEffect(() => {
    refreshOnChainState();
  }, [refreshOnChainState]);

  const copyPositionBlink = useCallback(
    async (pos) => {
      if (!pos || typeof window === 'undefined') return;
      const origin = window.location.origin;
      const side = pos.isLong ? 'LONG' : 'SHORT';
      const sizeUsd = Math.max(10, Math.round(pos.notionalUsd || pos.sizeBase * pos.entryPrice || 100));
      const qs = new URLSearchParams({
        market: pos.marketId,
        side,
        sizeUsd: String(sizeUsd),
        leverage: String(pos.leverage || 10),
        entry: String(Number(pos.entryPrice || 0).toFixed(4))
      });
      if (wallet.address) qs.set('ref', wallet.address);
      else if (referrerWallet) qs.set('ref', referrerWallet);
      const actionUrl = `${origin}/api/actions/trade?${qs.toString()}`;
      const blinkUrl = `https://dial.to/?action=solana-action:${encodeURIComponent(actionUrl)}`;
      try {
        await navigator.clipboard.writeText(blinkUrl);
        pushToast('Copy-Trade Blink Copied', `${side} ${pos.pair} ($${sizeUsd} @ ${pos.leverage}x)`, 'success');
      } catch {
        pushToast('Copy-Trade Blink Ready', actionUrl, 'info');
      }
    },
    [wallet.address, referrerWallet, pushToast]
  );

  // Register Trade-Only On-Chain SessionKey (Ed25519 or Secp256r1 Passkey)
  const registerSessionKey = useCallback(
    async ({ maxNotionalUsd = 2500, maxCumulativeNotionalUsd = Number(maxNotionalUsd) * 10, maxLeverage = 25, usePasskey = false } = {}) => {
      if (!wallet.isConnected) {
        setIsConnectModalOpen(true);
        return false;
      }
      try {
        const delegate = await createTradeSessionSigner();
        let passkeyInfo = null;
        if (usePasskey) {
          passkeyInfo = await createPasskeySecp256r1Credential();
        }
        const [sessionPda] = await deriveSessionKeyPda(
          clusterConfig.bitmaeCoreProgramId,
          wallet.address,
          delegate.address
        );
        const ix = await transportRef.current.buildRegisterSessionKeyIx({
          owner: wallet.address,
          delegate: delegate.address,
          maxNotionalUsd,
          maxCumulativeNotionalUsd,
          maxLeverage,
          ttlSlots: 216_000,
          authMode: usePasskey ? 1 : 0,
          passkeyPubkey: passkeyInfo?.compressed || new Uint8Array(33)
        });
        const execRes = await executeInstructionWithMode({ ix, cu: 19_200, useEr: false });

        setSessionKey({
          active: true,
          delegatePubkey: delegate.address,
          sessionPda,
          signer: delegate.signer,
          authMode: usePasskey ? 'secp256r1' : 'ed25519',
          passkeyLabel: passkeyInfo?.label || '',
          maxNotionalUsd,
          maxCumulativeNotionalUsd,
          notionalSpentUsd: 0,
          maxLeverage,
          canWithdraw: false,
          expirySlot: networkStats.slot + 216_000,
          ordersPlaced: 0
        });
        setExecutionLog((prev) => [
          {
            id: execRes.signature,
            instruction: 'RegisterSessionKey',
            market: 'ACCOUNT',
            side: usePasskey ? 'SECP256R1' : 'ED25519',
            lane: 'Solana L1',
            mode: execRes.mode,
            cu: 19_200,
            slot: networkStats.slot,
            latencyMs: execRes.latencyMs,
            bytes: ix.data.length,
            signature: execRes.signature,
            explorerUrl: execRes.explorerUrl,
            time: Date.now()
          },
          ...prev.slice(0, 49)
        ]);
        setIsSessionModalOpen(false);
        pushToast(
          'SessionKey Authorized (Zero Withdraw)',
          `Delegate ${delegate.address.slice(0, 8)}... capped at $${maxNotionalUsd}/ord ($${maxCumulativeNotionalUsd} total) / ${maxLeverage}x`,
          'success'
        );
        return true;
      } catch (err) {
        pushToast('Session Authorization Failed', err?.message || 'Error', 'error');
        return false;
      }
    },
    [wallet, clusterConfig, networkStats.slot, executeInstructionWithMode, pushToast]
  );

  const revokeSessionKey = useCallback(async () => {
    if (!sessionKey.active || !wallet.isConnected) return;
    try {
      const ix = await transportRef.current.buildRevokeSessionKeyIx({
        owner: wallet.address,
        delegate: sessionKey.delegatePubkey
      });
      const execRes = await executeInstructionWithMode({ ix, cu: 8_400, useEr: false });
      setSessionKey((s) => ({ ...s, active: false, signer: null }));
      setExecutionLog((prev) => [
        {
          id: execRes.signature,
          instruction: 'RevokeSessionKey',
          market: 'ACCOUNT',
          side: 'REVOKE',
          lane: 'Solana L1',
          mode: execRes.mode,
          cu: 8_400,
          slot: networkStats.slot,
          latencyMs: execRes.latencyMs,
          bytes: ix.data.length,
          signature: execRes.signature,
          explorerUrl: execRes.explorerUrl,
          time: Date.now()
        },
        ...prev.slice(0, 49)
      ]);
      pushToast('SessionKey Revoked', 'Delegate key invalidated');
    } catch (err) {
      pushToast('Revoke Failed', err?.message || 'Transaction rejected', 'error');
    }
  }, [sessionKey, wallet, networkStats.slot, executeInstructionWithMode, pushToast]);

  // Toggle MagicBlock Ephemeral Rollup Delegation
  const toggleEphemeralDelegation = useCallback(async () => {
    if (!wallet.isConnected) {
      setIsConnectModalOpen(true);
      return;
    }
    try {
      const [marginPda] = await deriveMarginAccountPda(clusterConfig.bitmaeCoreProgramId, wallet.address);
      const ix = await transportRef.current.buildDelegateToEphemeralIx({
        owner: wallet.address,
        targetAccount: marginPda
      });
      const nextState = !isDelegatedEr;
      const execRes = await executeInstructionWithMode({ ix, cu: 21_400, useEr: false });
      setIsDelegatedEr(nextState);
      setExecutionLane(nextState ? 'ER' : 'L1');
      setExecutionLog((prev) => [
        {
          id: execRes.signature,
          instruction: nextState ? 'DelegateToEphemeral' : 'UndelegateFromEphemeral',
          market: 'MARGIN_PDA',
          side: nextState ? 'MAGICBLOCK ER' : 'SOLANA L1',
          lane: nextState ? 'MagicBlock ER' : 'Solana L1',
          mode: execRes.mode,
          cu: 21_400,
          slot: networkStats.slot,
          latencyMs: nextState ? 14 : execRes.latencyMs,
          bytes: ix.data.length,
          signature: execRes.signature,
          explorerUrl: execRes.explorerUrl,
          time: Date.now()
        },
        ...prev.slice(0, 49)
      ]);
      pushToast(
        nextState ? 'Delegated to MagicBlock ER' : 'Committed & Returned to Solana L1',
        nextState ? 'Active trading routed to ~14ms Ephemeral Rollup' : 'State synced to L1 settlement',
        'success'
      );
    } catch (err) {
      pushToast('ER Delegation Failed', err?.message || 'Transaction rejected', 'error');
    }
  }, [wallet, isDelegatedEr, clusterConfig.bitmaeCoreProgramId, networkStats.slot, executeInstructionWithMode, pushToast]);

  // Collateral Deposit / Withdraw (Mainnet Cross-Margin Live or Devnet Slab Faucet)
  const depositCollateral = useCallback(
    async (assetSymbol, amount) => {
      const cleanAmt = Number(amount || 0);
      if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) return false;

      if (isMainnetDrift) {
        if (!wallet.isConnected || wallet.type !== 'extension') {
          pushToast('Mainnet Wallet Required', 'Connect a Solana wallet extension to deposit USDC.', 'error');
          setIsConnectModalOpen(true);
          return false;
        }
        if (assetSymbol !== 'USDC') {
          pushToast('USDC Required for Cross-Margin', 'Use the Swap tab to convert SOL or jitoSOL to USDC first.', 'info');
          return false;
        }
        try {
          driftLoadedRef.current = true;
          const pac = await import('../lib/pacificaEngine');
          const sent = await pac.pacificaDepositUsdc({
            wallet,
            transport: transportRef.current,
            amountUsdc: cleanAmt,
            microLamports: networkStats.priorityMicroLamports,
            priorityTier,
            onRetry: (n) =>
              pushToast('Confirming Deposit', `Refreshing blockhash with higher priority (retry ${n})...`, 'info')
          });
          setExecutionLog((prev) => [
            {
              id: sent.signature,
              instruction: 'DepositCrossMargin',
              market: 'USDC',
              side: `+${cleanAmt}`,
              lane: 'Solana Mainnet',
              mode: sent.mode || 'Confirmed Mainnet Tx',
              cu: 0,
              slot: networkStats.slot,
              latencyMs: sent.latencyMs || 450,
              bytes: 0,
              signature: sent.signature,
              explorerUrl: sent.explorerUrl,
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
          pushToast(
            `Deposited ${cleanAmt} USDC`,
            'Cross-Margin vault credited on Solana Mainnet',
            'success'
          );
          await refreshMainnetState();
          setTimeout(refreshMainnetState, 2500);
          return true;
        } catch (err) {
          pushToast('Mainnet Deposit Failed', formatUserError(err), 'error');
          return false;
        }
      }

      const key = assetSymbol === 'SOL' ? 'sol' : assetSymbol === 'jitoSOL' ? 'jitosol' : 'usdc';
      const assetKind = key === 'usdc' ? 0 : key === 'sol' ? 1 : 2;
      try {
        if (wallet.isConnected) {
          const live = isLiveDeployedProgram(clusterConfig.bitmaeCoreProgramId);
          const ixs = live
            ? await transportRef.current.buildDepositBundleIxs({
                owner: wallet.address,
                marketId: activeMarket.marketId,
                assetKind,
                amount: cleanAmt
              })
            : [
                await transportRef.current.buildDepositCollateralIx({
                  owner: wallet.address,
                  marketId: activeMarket.marketId,
                  assetKind,
                  amount: cleanAmt
                })
              ];
          const primaryIx = ixs[ixs.length - 1];
          const execRes = await executeInstructionWithMode({ ixs, cu: live ? 42_000 : 18_600, useEr: false });
          setExecutionLog((prev) => [
            {
              id: execRes.signature,
              instruction: 'DepositCollateral',
              market: assetSymbol,
              side: `+${cleanAmt}`,
              lane: 'Solana L1',
              mode: execRes.mode,
              cu: live ? 42_000 : 18_600,
              slot: networkStats.slot,
              latencyMs: execRes.latencyMs,
              bytes: primaryIx.data.length,
              signature: execRes.signature,
              explorerUrl: execRes.explorerUrl,
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
          if (live) refreshOnChainState();
        }
        setCollateral((prev) => ({ ...prev, [key]: prev[key] + cleanAmt }));
        pushToast(`Deposited ${cleanAmt} ${assetSymbol}`, 'Multi-collateral margin updated', 'success');
        return true;
      } catch (err) {
        pushToast('Deposit Failed', err?.message || 'Transaction rejected', 'error');
        return false;
      }
    },
    [isMainnetDrift, wallet, getBrowserMainnetRpcUrl, activeMarket.marketId, clusterConfig.bitmaeCoreProgramId, networkStats.slot, networkStats.priorityMicroLamports, priorityTier, executeInstructionWithMode, pushToast, refreshMainnetState]
  );

  const withdrawCollateral = useCallback(
    async (assetSymbol, amount) => {
      const cleanAmt = Number(amount || 0);
      if (!Number.isFinite(cleanAmt) || cleanAmt <= 0) return false;

      if (isMainnetDrift) {
        if (!wallet.isConnected || wallet.type !== 'extension') {
          pushToast('Mainnet Wallet Required', 'Connect a Solana wallet extension to withdraw.', 'error');
          setIsConnectModalOpen(true);
          return false;
        }
        try {
          driftLoadedRef.current = true;
          const pac = await import('../lib/pacificaEngine');
          await pac.pacificaWithdrawUsdc({
            wallet,
            amountUsdc: cleanAmt
          });
          setExecutionLog((prev) => [
            {
              id: `wd-${Date.now()}`,
              instruction: 'WithdrawCrossMargin',
              market: 'USDC',
              side: `-${cleanAmt}`,
              lane: 'Cross-Margin Book',
              mode: 'Root Signature Verified',
              cu: 0,
              slot: networkStats.slot,
              latencyMs: 180,
              bytes: 0,
              signature: 'offchain-withdraw',
              explorerUrl: '',
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
          pushToast(`Withdrew ${cleanAmt} USDC`, 'Settlement queued to your Solana wallet ($1 network fee)', 'success');
          await refreshMainnetState();
          setTimeout(refreshMainnetState, 2500);
          return true;
        } catch (err) {
          pushToast('Mainnet Withdraw Failed', formatUserError(err), 'error');
          return false;
        }
      }

      const key = assetSymbol === 'SOL' ? 'sol' : assetSymbol === 'jitoSOL' ? 'jitosol' : 'usdc';
      if (cleanAmt <= 0 || cleanAmt > collateral[key]) {
        pushToast('Insufficient Collateral', `Available ${assetSymbol}: ${collateral[key]}`, 'error');
        return false;
      }
      const assetKind = key === 'usdc' ? 0 : key === 'sol' ? 1 : 2;
      try {
        if (wallet.isConnected) {
          const ix = await transportRef.current.buildWithdrawCollateralIx({
            owner: wallet.address,
            marketId: activeMarket.marketId,
            assetKind,
            amount: cleanAmt
          });
          const execRes = await executeInstructionWithMode({ ix, cu: 20_400, useEr: false });
          setExecutionLog((prev) => [
            {
              id: execRes.signature,
              instruction: 'WithdrawCollateral',
              market: assetSymbol,
              side: `-${cleanAmt} (ROOT)`,
              lane: 'Solana L1',
              mode: execRes.mode,
              cu: 20_400,
              slot: networkStats.slot,
              latencyMs: execRes.latencyMs,
              bytes: ix.data.length,
              signature: execRes.signature,
              explorerUrl: execRes.explorerUrl,
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
        }
        setCollateral((prev) => ({ ...prev, [key]: Math.max(0, prev[key] - cleanAmt) }));
        pushToast(`Withdrew ${cleanAmt} ${assetSymbol}`, 'Root wallet signature verified', 'success');
        return true;
      } catch (err) {
        pushToast('Withdrawal Failed', err?.message || 'Transaction rejected', 'error');
        return false;
      }
    },
    [isMainnetDrift, collateral, wallet, getBrowserMainnetRpcUrl, activeMarket.marketId, networkStats.slot, networkStats.priorityMicroLamports, executeInstructionWithMode, pushToast, refreshMainnetState]
  );

  const enableMainnetDelegate = useCallback(
    async () => {
      if (!isMainnetDrift) return false;
      if (!wallet.isConnected || wallet.type !== 'extension') {
        setIsConnectModalOpen(true);
        return false;
      }
      setMainnetDelegate((d) => ({ ...d, loading: true }));
      try {
        driftLoadedRef.current = true;
        const pac = await import('../lib/pacificaEngine');
        const res = await pac.pacificaBindAgentWallet({ wallet });
        setMainnetDelegate({
          active: true,
          delegatePubkey: res.agentPublicKey || '',
          onChainDelegate: res.agentPublicKey || '',
          matchesLocal: true,
          solBalance: 0,
          loading: false
        });
        setExecutionLog((prev) => [
          {
            id: `agent-${Date.now()}`,
            instruction: 'BindAgentWallet',
            market: 'CROSS_MARGIN',
            side: 'DELEGATE',
            lane: 'Cross-Margin Book',
            mode: '0-Gas Signature Active',
            cu: 0,
            slot: networkStats.slot,
            latencyMs: 120,
            bytes: 0,
            signature: res.agentPublicKey || '',
            explorerUrl: '',
            time: Date.now()
          },
          ...prev.slice(0, 49)
        ]);
        pushToast('1-Click Trading Active', 'Orders now sign locally with zero wallet popups and zero SOL gas', 'success');
        await refreshMainnetState();
        return true;
      } catch (err) {
        setMainnetDelegate((d) => ({ ...d, loading: false }));
        pushToast('1-Click Setup Failed', formatUserError(err), 'error');
        return false;
      }
    },
    [isMainnetDrift, wallet, networkStats.slot, pushToast, refreshMainnetState]
  );

  const revokeMainnetDelegate = useCallback(async () => {
    if (!isMainnetDrift) return false;
    if (!wallet.isConnected || wallet.type !== 'extension') {
      setIsConnectModalOpen(true);
      return false;
    }
    setMainnetDelegate((d) => ({ ...d, loading: true }));
    try {
      driftLoadedRef.current = true;
      const pac = await import('../lib/pacificaEngine');
      await pac.pacificaRevokeAgentWallet({ wallet });
      setMainnetDelegate({
        active: false,
        delegatePubkey: '',
        onChainDelegate: '',
        matchesLocal: false,
        solBalance: 0,
        loading: false
      });
      setExecutionLog((prev) => [
        {
          id: `revoke-${Date.now()}`,
          instruction: 'RevokeAgentWallet',
          market: 'CROSS_MARGIN',
          side: 'REVOKE',
          lane: 'Cross-Margin Book',
          mode: 'Revoked via Root Key',
          cu: 0,
          slot: networkStats.slot,
          latencyMs: 120,
          bytes: 0,
          signature: '',
          explorerUrl: '',
          time: Date.now()
        },
        ...prev.slice(0, 49)
      ]);
      pushToast('1-Click Key Revoked', 'Agent trading authorization removed', 'success');
      await refreshMainnetState();
      return true;
    } catch (err) {
      setMainnetDelegate((d) => ({ ...d, loading: false }));
      pushToast('Revoke Failed', formatUserError(err), 'error');
      return false;
    }
  }, [isMainnetDrift, wallet, networkStats.slot, pushToast, refreshMainnetState]);

  const effectiveReferrer = useMemo(
    () => (referrerWallet && referrerWallet !== wallet.address ? referrerWallet : ''),
    [referrerWallet, wallet.address]
  );

  const referralLink = useMemo(() => {
    if (!wallet.isConnected || !wallet.address || typeof window === 'undefined') return '';
    return `${window.location.origin}/app?ref=${wallet.address}`;
  }, [wallet.isConnected, wallet.address]);

  const copyReferralLink = useCallback(async () => {
    if (!referralLink) {
      setIsConnectModalOpen(true);
      return false;
    }
    try {
      await navigator.clipboard.writeText(referralLink);
      pushToast('Referral Link Copied', 'Share to invite traders to Bitmae Perps', 'success');
      return true;
    } catch {
      pushToast('Referral Link Ready', referralLink, 'info');
      return false;
    }
  }, [referralLink, pushToast]);

  function resolveBuilderOrderParams(builderStatus, cfg = {}) {
    if (!builderStatus?.configured || !builderStatus?.builderApproved) {
      return { builderCode: '', builderFeeRate: '' };
    }
    const effectiveBps = Number(cfg?.userFeeProfile?.effectiveBuilderFeeBps ?? cfg?.baseBuilderFeeBps ?? 0);
    const cap = Number(builderStatus.approvedMaxFeeRate || builderStatus.maxFeeRate || 0.0005);
    const rate = cap > 0
      ? Math.min(cap, Math.max(0, effectiveBps / 10000))
      : Math.max(0, effectiveBps / 10000);
    const builderFeeRate = rate <= 0 ? '0' : String(Number(rate.toFixed(6)));
    return {
      builderCode: builderStatus.builderCode,
      builderFeeRate
    };
  }

  const approveMainnetBuilder = useCallback(async () => {
    if (!isMainnetDrift) return false;
    if (!wallet.isConnected || wallet.type !== 'extension') {
      setIsConnectModalOpen(true);
      return false;
    }
    try {
      driftLoadedRef.current = true;
      const pac = await import('../lib/pacificaEngine');
      const cfg = platformConfigRef.current || {};
      const builderBps = Number(cfg.baseBuilderFeeBps || 0);
      await pac.pacificaApproveBuilderCode({
        wallet,
        builderCode: cfg.builderCode || '',
        maxFeeRate: builderBps > 0 ? String(Number(Math.max(0.0001, builderBps / 10000).toFixed(6))) : ''
      });
      setExecutionLog((prev) => [
        {
          id: `builder-${Date.now()}`,
          instruction: 'ApproveBuilderRouting',
          market: 'CROSS_MARGIN',
          side: 'ACTIVE',
          lane: 'Bitmae Mainnet',
          mode: 'Platform Routing Active',
          cu: 0,
          slot: networkStats.slot,
          latencyMs: 120,
          bytes: 0,
          signature: '',
          explorerUrl: '',
          time: Date.now()
        },
        ...prev.slice(0, 49)
      ]);
      pushToast('Platform Routing Enabled', 'Zero-gas order execution & builder routing active', 'success');
      await refreshMainnetState();
      return true;
    } catch (err) {
      pushToast('Activation Failed', formatUserError(err), 'error');
      return false;
    }
  }, [isMainnetDrift, wallet, networkStats.slot, pushToast, refreshMainnetState]);

  const revokeMainnetBuilder = useCallback(async () => {
    if (!isMainnetDrift) return false;
    if (!wallet.isConnected || wallet.type !== 'extension') {
      setIsConnectModalOpen(true);
      return false;
    }
    try {
      driftLoadedRef.current = true;
      const pac = await import('../lib/pacificaEngine');
      const cfg = platformConfigRef.current || {};
      await pac.pacificaRevokeBuilderCode({
        wallet,
        builderCode: cfg.builderCode || ''
      });
      setExecutionLog((prev) => [
        {
          id: `builder-revoke-${Date.now()}`,
          instruction: 'RevokeBuilderRouting',
          market: 'CROSS_MARGIN',
          side: 'REVOKED',
          lane: 'Bitmae Mainnet',
          mode: 'Routing Revoked',
          cu: 0,
          slot: networkStats.slot,
          latencyMs: 120,
          bytes: 0,
          signature: '',
          explorerUrl: '',
          time: Date.now()
        },
        ...prev.slice(0, 49)
      ]);
      pushToast('Platform Routing Revoked', 'Builder authorization removed from this wallet.', 'info');
      await refreshMainnetState();
      return true;
    } catch (err) {
      pushToast('Revoke Failed', formatUserError(err), 'error');
      return false;
    }
  }, [isMainnetDrift, wallet, networkStats.slot, pushToast, refreshMainnetState]);

  const fetchSwapQuote = useCallback(
    async ({ fromAsset, toAsset, amount, slippageBps = 50 }) => {
      const inTok = resolveSwapToken(fromAsset);
      const outTok = resolveSwapToken(toAsset);
      if (!inTok || !outTok || inTok.mint === outTok.mint) {
        throw new Error('Select two different collateral assets');
      }
      const s = String(amount ?? '').trim();
      if (!/^\d+(\.\d+)?$/.test(s)) {
        throw new Error('Enter a valid swap amount');
      }
      const [w, f = ''] = s.split('.');
      const frac = f.slice(0, inTok.decimals).padEnd(inTok.decimals, '0');
      const amountRaw = `${w}${frac}`.replace(/^0+(?=\d)/, '') || '0';
      if (amountRaw === '0') {
        throw new Error('Swap amount must be greater than zero');
      }

      if (shouldTryApi('mainnet')) {
        const params = new URLSearchParams({
          inputMint: inTok.mint,
          outputMint: outTok.mint,
          amount: amountRaw,
          slippageBps: String(slippageBps)
        });
        if (wallet.address) params.set('taker', wallet.address);
        const res = await fetch(`/api/mainnet/swap-quote?${params.toString()}`).catch(() => null);
        const ct = res?.headers?.get?.('content-type') || '';
        if (res?.status === 404 || (res && !ct.includes('application/json'))) {
          markApiDown('mainnet');
        } else if (res) {
          const j = await res.json();
          if (!res.ok || !j?.ok) throw new Error(j?.error || 'Swap quote failed');
          markApiUp('mainnet');
          return j;
        }
      }

      return fetchMainnetSwapQuote({
        inputMint: inTok.mint,
        outputMint: outTok.mint,
        amountRaw,
        slippageBps
      });
    },
    [wallet.address, shouldTryApi, markApiDown, markApiUp]
  );

  const executeCollateralSwap = useCallback(
    async ({ fromAsset, toAsset, amount, quote = null, slippageBps = 50 }) => {
      if (!wallet.isConnected || wallet.type !== 'extension') {
        pushToast('Mainnet Wallet Required', 'Connect a Solana wallet extension to swap collateral.', 'error');
        setIsConnectModalOpen(true);
        return false;
      }
      const inTok = resolveSwapToken(fromAsset);
      const outTok = resolveSwapToken(toAsset);
      if (!inTok || !outTok || inTok.mint === outTok.mint) {
        pushToast('Invalid Swap Pair', 'Select two distinct assets', 'error');
        return false;
      }

      try {
        const requestSwapTx = async ({ existingQuote = null, bumpPriority = false } = {}) => {
          const q = existingQuote || (await fetchSwapQuote({ fromAsset, toAsset, amount, slippageBps }));
          if (shouldTryApi('mainnet')) {
            const res = await fetch('/api/mainnet/swap-tx', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                userPublicKey: wallet.address,
                quoteResponse: q.rawQuote || q,
                inputMint: q.inputMint,
                outputMint: q.outputMint,
                amountRaw: q.inAmount,
                slippageBps,
                priorityTier,
                bumpPriority
              })
            }).catch(() => null);
            const ct = res?.headers?.get?.('content-type') || '';
            if (res?.status === 404 || (res && !ct.includes('application/json'))) {
              markApiDown('mainnet');
            } else if (res) {
              const j = await res.json();
              if (!res.ok || !j?.ok) throw new Error(j?.error || 'Failed to build swap transaction');
              return j;
            }
          }
          return buildMainnetSwapTx({
            quoteResponse: q.rawQuote || q,
            userPublicKey: wallet.address,
            inputMint: q.inputMint,
            outputMint: q.outputMint,
            amountRaw: q.inAmount,
            slippageBps,
            priorityTier,
            bumpPriority
          });
        };

        const txRes = await requestSwapTx({ existingQuote: quote, bumpPriority: false });
        const sent = await signAndSendSerializedBase64WithWallet({
          wallet,
          transport: transportRef.current,
          serializedTxBase64: txRes.swapTransaction,
          lastValidBlockHeight: txRes.lastValidBlockHeight ?? null,
          useJito: Boolean(txRes.usedJitoTip),
          confirmAndRebroadcast: true,
          rebuildTx: ({ bumpPriority }) => requestSwapTx({ bumpPriority }),
          onRetry: (attemptNum) =>
            pushToast(
              'Refreshing Swap',
              `Blockhash expired — resending with bumped priority (retry ${attemptNum})...`,
              'info'
            )
        });
        setExecutionLog((prev) => [
          {
            id: sent.signature,
            instruction: 'CollateralSwap',
            market: `${inTok.symbol}→${outTok.symbol}`,
            side: `${amount} ${inTok.symbol}`,
            lane: 'Bitmae Mainnet',
            mode: sent.confirmed ? 'Confirmed Mainnet Tx' : 'Submitted (Confirming...)',
            cu: 0,
            slot: networkStats.slot,
            latencyMs: sent.latencyMs,
            bytes: txRes.swapTransaction?.length || 0,
            signature: sent.signature,
            explorerUrl: sent.explorerUrl,
            time: Date.now()
          },
          ...prev.slice(0, 49)
        ]);
        if (sent.confirmed) {
          pushToast('Collateral Swap Confirmed', `${inTok.symbol} → ${outTok.symbol} finalized on Solana`, 'success');
          notifyFillChime();
          refreshMainnetState();
        } else {
          pushToast('Collateral Swap Submitted', `${inTok.symbol} → ${outTok.symbol} confirming on Solana...`, 'info');
          trackMainnetConfirmation(sent.signature, 'Swap');
        }
        return true;
      } catch (err) {
        pushToast('Collateral Swap Failed', formatUserError(err), 'error');
        return false;
      }
    },
    [wallet, priorityTier, fetchSwapQuote, shouldTryApi, markApiDown, networkStats.slot, pushToast, notifyFillChime, refreshMainnetState, trackMainnetConfirmation]
  );

  // Place Order (Mainnet -> Jupiter Perps Live; Devnet -> Pinocchio Slab / MagicBlock ER)
  const placeOrder = useCallback(
    async ({
      marketId = activeMarket.id,
      isLong = true,
      orderType = 'Market',
      tif = 'Gtc',
      sizeBase,
      limitPrice = 0,
      stopPrice = 0,
      triggerPriceType = 'mark_price',
      twapDurationSec = 300,
      leverage = activeMarketLeverage.leverage,
      isCross = activeMarketLeverage.isCross,
      reduceOnly = false,
      tpPrice = 0,
      slPrice = 0,
      collateralAsset = 'USDC',
      slippageBps = 100
    }) => {
      if (!wallet.isConnected) {
        setIsConnectModalOpen(true);
        return false;
      }
      const market = markets.find((m) => m.id === marketId) || activeMarket;
      const pData = prices[market.id] || {};
      const mark = Number(pData.price || (market.marketKind === 1 ? market.initialPrice : 0));
      const oracle = Number(pData.oraclePrice || mark);
      const conf = Number(pData.oracleConf || oracle * 0.00025);
      const cleanSize = Number(sizeBase || 0);
      if (!Number.isFinite(cleanSize) || cleanSize <= 0) {
        pushToast('Invalid Size', 'Enter a positive order size', 'error');
        return false;
      }
      if (!Number.isFinite(mark) || mark <= 0) {
        pushToast('Waiting for Live Oracle', 'Live market price feed is syncing.', 'error');
        return false;
      }

      if (isMainnetLive && !reduceOnly) {
        const policy = platformConfigRef.current?.compliancePolicy;
        if (policy) {
          const productKey =
            market?.complianceCategory ||
            (market?.category === 'STOCKS' || market?.category === 'INDICES'
              ? 'equity_perps'
              : market?.category === 'COMMODITIES' || market?.category === 'FOREX'
                ? 'commodity_fx_perps'
                : 'crypto_perps');
          const spec = policy.products?.[productKey];
          const requiredTier = Number(spec?.minKycTier || 0);
          const acct = accountProfileRef.current?.account;
          const country = String(acct?.jurisdictionCountry || '').trim().toUpperCase();
          if (country && Array.isArray(policy.blockedCountries) && policy.blockedCountries.includes(country)) {
            pushToast(
              'Jurisdiction Restricted',
              `${spec?.label || market.pair} is unavailable in restricted jurisdiction (${country}).`,
              'error'
            );
            return false;
          }
          const currentTier = acct?.kycStatus === 'approved' ? Number(acct.kycTier || 0) : 0;
          if (requiredTier > 0 && currentTier < requiredTier) {
            pushToast(
              'Verification Required',
              `${spec?.label || market.pair} requires Verification Tier ${requiredTier}. Complete onboarding in Portfolio.`,
              'error'
            );
            return false;
          }
        }
      }

      if (isMainnetDrift) {
        if (wallet.type !== 'extension') {
          pushToast('Mainnet Wallet Required', 'Connect a Solana wallet extension to trade Mainnet.', 'error');
          setIsConnectModalOpen(true);
          return false;
        }
        if (!isDriftSupportedMarket(market)) {
          pushToast(
            'Available on Devnet · Beta',
            `${market.pair} is a bounded outcome market on Devnet · Beta. Select any continuous perp on Mainnet.`,
            'error'
          );
          return false;
        }
        if (!driftAccount.userExists || (driftAccount.margin?.availableBalance <= 0 && !reduceOnly)) {
          pushToast(
            'USDC Deposit Required ($10 Min)',
            'Deposit at least $10.00 USDC into your Cross-Margin account to trade Mainnet.',
            'info'
          );
          setDepositModalTab('deposit');
          setIsDepositModalOpen(true);
          return false;
        }
        try {
          driftLoadedRef.current = true;
          const t0 = performance.now();
          const pac = await import('../lib/pacificaEngine');
          const cleanLev = Math.max(1, Math.round(Number(leverage || 1)));
          if (mainnetDelegate.active && syncedLevRef.current[market.id] !== cleanLev) {
            await pac.pacificaUpdateLeverage({
              wallet,
              market,
              leverage: cleanLev,
              useDelegate: true
            }).catch(() => {});
            syncedLevRef.current[market.id] = cleanLev;
          }
          const builderParams = resolveBuilderOrderParams(driftAccount.builderStatus, platformConfigRef.current);
          const normType = String(orderType || 'Market').toUpperCase();
          let res;
          let instructionName = 'PlaceMarketOrder';
          let toastDesc = 'Filled on Mainnet Cross-Margin Book';

          if (normType === 'STOP') {
            res = await pac.pacificaCreateStopOrder({
              wallet,
              market,
              isLong,
              sizeBase: cleanSize,
              stopPrice: Number(stopPrice || 0),
              limitPrice: Number(limitPrice || 0),
              triggerPriceType,
              reduceOnly,
              useDelegate: mainnetDelegate.active,
              ...builderParams
            });
            instructionName = 'PlaceStopOrder';
            toastDesc = limitPrice > 0
              ? `Stop-Limit armed @ $${Number(stopPrice).toLocaleString()}`
              : `Stop-Market armed @ $${Number(stopPrice).toLocaleString()}`;
          } else if (normType === 'TWAP') {
            res = await pac.pacificaCreateTwapOrder({
              wallet,
              market,
              isLong,
              sizeBase: cleanSize,
              durationSec: Number(twapDurationSec || 300),
              slippageBps,
              reduceOnly,
              useDelegate: mainnetDelegate.active,
              ...builderParams
            });
            instructionName = 'PlaceTwapOrder';
            toastDesc = `TWAP active over ${Math.max(1, Math.round(Number(twapDurationSec || 300) / 60))}m`;
          } else {
            res = await pac.pacificaPlaceOrder({
              wallet,
              market,
              isLong,
              orderType,
              sizeBase: cleanSize,
              limitPrice: limitPrice ? Number(limitPrice) : mark,
              reduceOnly,
              tif,
              slippageBps,
              tpPrice: tpPrice ? Number(tpPrice) : 0,
              slPrice: slPrice ? Number(slPrice) : 0,
              useDelegate: mainnetDelegate.active,
              ...builderParams
            });
            if (normType === 'LIMIT') {
              instructionName = 'PlaceLimitOrder';
              toastDesc = 'Limit order resting on Cross-Margin Book';
            }
          }

          const latencyMs = Math.max(1, Math.round(performance.now() - t0));
          const ordId = String(res?.data?.order_id || res?.response?.order_id || `ord-${Date.now()}`);
          setExecutionLog((prev) => [
            {
              id: ordId,
              instruction: instructionName,
              market: market.pair,
              side: isLong ? 'LONG' : 'SHORT',
              lane: 'Cross-Margin Book',
              mode: mainnetDelegate.active ? '0-Gas Agent Signature' : 'Signed Order',
              cu: 0,
              slot: networkStats.slot,
              latencyMs,
              bytes: 0,
              signature: ordId,
              explorerUrl: '',
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
          pushToast(
            `${isLong ? 'Long' : 'Short'} ${formatPairText(market)} Submitted`,
            toastDesc,
            'success'
          );
          notifyFillChime();
          mainnetHistoryFetchedRef.current = 0;
          await refreshMainnetState();
          setTimeout(() => {
            refreshMainnetState();
            syncTraderLeaderboardStats();
          }, 1800);
          return true;
        } catch (err) {
          pushToast('Mainnet Order Failed', formatUserError(err), 'error');
          return false;
        }
      }

      if (isMainnetJupiter) {
        if (wallet.type !== 'extension') {
          pushToast('Mainnet Wallet Required', 'Connect a Solana wallet extension to trade Mainnet.', 'error');
          setIsConnectModalOpen(true);
          return false;
        }
        if (!isJupiterSupportedMarket(market)) {
          pushToast(
            'Available on Devnet · Beta',
            `${market.pair} executes on Devnet · Beta. Select SOL, BTC, or ETH on Mainnet.`,
            'error'
          );
          return false;
        }
        if (orderType === 'Limit') {
          pushToast(
            'Mainnet Market Execution',
            'Mainnet Live executes Market orders. Switch to Devnet · Beta for resting Limit orders.',
            'info'
          );
          return false;
        }

        const notional = cleanSize * mark;
        const lev = Math.max(1.1, Math.min(market.jupiterMaxLeverage || 100, Number(leverage || 2)));
        const collateralUsd = notional / lev;
        const useSolPay = String(collateralAsset).toUpperCase() === 'SOL' && solPx > 0;
        const inputMint = useSolPay ? MAINNET_SOL_MINT : MAINNET_USDC_MINT;
        const inputDecimals = useSolPay ? 9 : 6;
        const inputTokenPriceUsd = useSolPay ? solPx : 1;
        const walletPayUsd = useSolPay ? mainnetBalances.sol * solPx : mainnetBalances.usdc;

        if (mainnetBalances.fetchedAt > 0 && walletPayUsd <= 0) {
          pushToast(
            'Insufficient Mainnet Balance',
            `Your connected wallet has 0 ${useSolPay ? 'SOL' : 'USDC'}. Deposit ${useSolPay ? 'SOL' : 'USDC'} to open a Mainnet position.`,
            'error'
          );
          return false;
        }
        if (walletPayUsd > 0 && collateralUsd > walletPayUsd * 1.02) {
          pushToast(
            'Insufficient Mainnet Balance',
            `Requires ~$${collateralUsd.toFixed(2)} ${useSolPay ? 'SOL' : 'USDC'} margin (wallet has $${walletPayUsd.toFixed(2)}).`,
            'error'
          );
          return false;
        }

        try {
          const requestPerpIncreaseTx = async () => {
            if (shouldTryApi('mainnet')) {
              const res = await fetch('/api/mainnet/increase', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  walletAddress: wallet.address,
                  marketId: market.id,
                  side: isLong ? 'LONG' : 'SHORT',
                  collateralUsd,
                  inputMint,
                  inputDecimals,
                  inputTokenPriceUsd,
                  leverage: lev,
                  maxSlippageBps: slippageBps
                })
              }).catch(() => null);
              const ct = res?.headers?.get?.('content-type') || '';
              if (res?.status === 404 || (res && !ct.includes('application/json'))) {
                markApiDown('mainnet');
              } else if (res) {
                const j = await res.json();
                if (!res.ok || !j?.ok) throw new Error(j?.error || 'Failed to build Mainnet order tx');
                return j;
              }
            }
            return buildJupiterIncreaseTx({
              walletAddress: wallet.address,
              market,
              side: isLong ? 'LONG' : 'SHORT',
              collateralUsd,
              inputMint,
              inputDecimals,
              inputTokenPriceUsd,
              leverage: lev,
              maxSlippageBps: slippageBps
            });
          };

          const txRes = await requestPerpIncreaseTx();
          const sent = await signAndSendSerializedBase64WithWallet({
            wallet,
            transport: transportRef.current,
            serializedTxBase64: txRes.serializedTxBase64,
            lastValidBlockHeight: txRes.lastValidBlockHeight ?? null,
            confirmAndRebroadcast: true,
            rebuildTx: () => requestPerpIncreaseTx(),
            onRetry: (attemptNum) =>
              pushToast(
                'Refreshing Order',
                `Blockhash expired — resending Mainnet order (retry ${attemptNum})...`,
                'info'
              )
          });

          setExecutionLog((prev) => [
            {
              id: sent.signature,
              instruction: 'OpenMainnetPosition',
              market: market.pair,
              side: isLong ? 'LONG' : 'SHORT',
              lane: 'Bitmae Mainnet',
              mode: sent.confirmed ? 'Confirmed Mainnet Tx' : 'Submitted (Confirming...)',
              cu: 0,
              slot: networkStats.slot,
              latencyMs: sent.latencyMs,
              bytes: txRes.serializedTxBase64?.length || 0,
              signature: sent.signature,
              explorerUrl: sent.explorerUrl,
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
          if (sent.confirmed) {
            pushToast(
              `Mainnet ${isLong ? 'Long' : 'Short'} Confirmed`,
              `${cleanSize} ${market.symbol} (${lev}x) finalized on Solana Mainnet`,
              'success'
            );
            notifyFillChime();
            refreshMainnetState();
          } else {
            pushToast(
              `Mainnet ${isLong ? 'Long' : 'Short'} Submitted`,
              `${cleanSize} ${market.symbol} (${lev}x) — waiting for Solana Mainnet confirmation...`,
              'info'
            );
            trackMainnetConfirmation(sent.signature, isLong ? 'Long' : 'Short');
          }
          return true;
        } catch (err) {
          pushToast('Mainnet Order Failed', formatUserError(err), 'error');
          return false;
        }
      }

      const notional = cleanSize * (orderType === 'Limit' && limitPrice > 0 ? Number(limitPrice) : mark);
      if (sessionKey.active) {
        if (notional > sessionKey.maxNotionalUsd) {
          pushToast(
            'SessionKey Notional Cap',
            `Order $${notional.toFixed(0)} exceeds SessionKey limit $${sessionKey.maxNotionalUsd}`,
            'error'
          );
          return false;
        }
        const maxCum = sessionKey.maxCumulativeNotionalUsd || sessionKey.maxNotionalUsd * 10;
        if ((sessionKey.notionalSpentUsd || 0) + notional > maxCum) {
          pushToast(
            'SessionKey Lifetime Cap',
            `Cumulative $${((sessionKey.notionalSpentUsd || 0) + notional).toFixed(0)} exceeds SessionKey cap $${maxCum}`,
            'error'
          );
          return false;
        }
        if (leverage > sessionKey.maxLeverage) {
          pushToast(
            'SessionKey Leverage Cap',
            `Requested ${leverage}x exceeds SessionKey limit ${sessionKey.maxLeverage}x`,
            'error'
          );
          return false;
        }
      }

      const reqMargin = notional / Math.max(1, leverage);
      if (!reduceOnly && reqMargin > portfolioStats.availableBalance) {
        pushToast(
          'Insufficient Margin',
          `Required $${reqMargin.toFixed(2)} exceeds available $${portfolioStats.availableBalance.toFixed(2)}`,
          'error'
        );
        return false;
      }

      const viaEr = executionLane === 'ER' && isDelegatedEr;
      const propQuote = quotePropAmm({
        oraclePrice: oracle,
        oracleConf: conf,
        netInventoryBase: pData.netInventoryBase || 0,
        maxInventoryBase: market.maxInventoryBase,
        baseSpreadBps: market.baseSpreadBps,
        skewKBps: market.skewKBps,
        confMultBps: market.confMultBps,
        isBuy: isLong,
        sizeBase: cleanSize
      });

      const tifMap = { Gtc: 0, Alo: 1, Ioc: 2 };
      const ix = await transportRef.current.buildPlaceOrderIx({
        owner: wallet.address,
        signerPubkey: sessionKey.active ? sessionKey.delegatePubkey : wallet.address,
        sessionKeyAddress: sessionKey.active ? sessionKey.sessionPda : null,
        marketId: market.marketId,
        side: isLong ? 0 : 1,
        orderType: orderType === 'Limit' ? 1 : 0,
        tif: tifMap[tif] ?? 0,
        reduceOnly,
        leverage,
        isCross,
        limitPrice: Number(limitPrice || 0),
        sizeBase: cleanSize,
        tpPrice: Number(tpPrice || 0),
        slPrice: Number(slPrice || 0)
      });

      const cuUsed = estimateComputeUnits({
        orderType,
        usesSessionKey: sessionKey.active,
        viaEr
      });
      const sessionSignerOverride =
        sessionKey.active && sessionKey.signer
          ? { type: 'local-devnet', address: sessionKey.delegatePubkey, signer: sessionKey.signer }
          : null;

      let execRes;
      try {
        execRes = await executeInstructionWithMode({
          ix,
          cu: cuUsed,
          useEr: viaEr,
          signerOverride: sessionSignerOverride
        });
      } catch (err) {
        pushToast('Order Broadcast Failed', err?.message || 'Transaction rejected', 'error');
        return false;
      }

      const sig = execRes.signature;
      const latencyMs = viaEr && execRes.mode === 'Local Pinocchio Dry-Run'
        ? 12 + Math.round(Math.random() * 16)
        : execRes.latencyMs;

      const isRestingLimit =
        orderType === 'Limit' &&
        tif !== 'Ioc' &&
        ((isLong && Number(limitPrice) < mark) || (!isLong && Number(limitPrice) > mark));

      if (isRestingLimit) {
        const oid = `${Date.now().toString().slice(-6)}`;
        setOpenOrders((prev) => [
          {
            id: oid,
            marketId: market.id,
            pair: market.pair,
            isLong,
            price: Number(limitPrice),
            sizeBase: cleanSize,
            tif,
            reduceOnly,
            time: Date.now()
          },
          ...prev
        ]);
        pushToast(`Limit ${isLong ? 'Buy' : 'Sell'} Resting on Slab`, `${cleanSize} ${market.symbol} @ $${limitPrice}`, 'success');
      } else {
        const execPx = orderType === 'Limit' && Number(limitPrice) > 0 ? Number(limitPrice) : propQuote.execPrice;
        const feeUsd = (cleanSize * execPx * market.takerFeeBps) / 10_000;
        setCollateral((c) => ({ ...c, usdc: Math.max(0, c.usdc - feeUsd) }));

        setPositions((prev) => {
          const existing = prev.find((p) => p.marketId === market.id);
          if (!existing) {
            if (reduceOnly) return prev;
            return [
              ...prev,
              {
                marketId: market.id,
                pair: market.pair,
                isLong,
                sizeBase: cleanSize,
                entryPrice: execPx,
                leverage,
                isCross,
                isolatedMarginUsd: !isCross ? reqMargin : 0,
                tpPrice: Number(tpPrice || 0),
                slPrice: Number(slPrice || 0)
              }
            ];
          }
          const prevSigned = existing.isLong ? existing.sizeBase : -existing.sizeBase;
          const deltaSigned = isLong ? cleanSize : -cleanSize;
          const nextSigned = prevSigned + deltaSigned;
          if (Math.abs(nextSigned) < 1e-8) {
            return prev.filter((p) => p.marketId !== market.id);
          }
          const sameDir = Math.sign(prevSigned) === Math.sign(deltaSigned);
          const nextEntry = sameDir
            ? (Math.abs(prevSigned) * existing.entryPrice + Math.abs(deltaSigned) * execPx) / Math.abs(nextSigned)
            : Math.sign(nextSigned) === Math.sign(prevSigned)
              ? existing.entryPrice
              : execPx;

          // Realize PnL if reducing or flipping
          if (!sameDir) {
            const closedAmt = Math.min(Math.abs(prevSigned), Math.abs(deltaSigned));
            const realized = computePositionPnl(prevSigned > 0 ? closedAmt : -closedAmt, existing.entryPrice, execPx);
            setCollateral((c) => ({ ...c, usdc: Math.max(0, c.usdc + realized) }));
          }

          return prev.map((p) =>
            p.marketId === market.id
              ? {
                  ...p,
                  isLong: nextSigned > 0,
                  sizeBase: Math.abs(nextSigned),
                  entryPrice: nextEntry,
                  leverage,
                  isCross,
                  tpPrice: Number(tpPrice || p.tpPrice || 0),
                  slPrice: Number(slPrice || p.slPrice || 0)
                }
              : p
          );
        });

        setTradeHistory((prev) => [
          {
            id: `fill-${Date.now()}`,
            marketId: market.id,
            pair: market.pair,
            isLong,
            sizeBase: cleanSize,
            price: execPx,
            feeUsd,
            lane: viaEr ? 'MagicBlock ER' : clusterConfig.writeProvider,
            cu: cuUsed,
            signature: sig,
            time: Date.now()
          },
          ...prev.slice(0, 99)
        ]);
        setPrices((prev) => ({
          ...prev,
          [market.id]: {
            ...prev[market.id],
            netInventoryBase: (prev[market.id]?.netInventoryBase || 0) + (isLong ? -cleanSize : cleanSize)
          }
        }));
        pushToast(
          `Filled ${isLong ? 'Long' : 'Short'} ${market.pair}`,
          `${cleanSize} ${market.symbol} @ $${execPx.toFixed(4)} (${cuUsed.toLocaleString()} CU)`,
          'success'
        );
        notifyFillChime();
      }

      if (sessionKey.active) {
        setSessionKey((s) => ({
          ...s,
          ordersPlaced: s.ordersPlaced + 1,
          notionalSpentUsd: (s.notionalSpentUsd || 0) + notional
        }));
      }
      setExecutionLog((prev) => [
        {
          id: sig,
          instruction: 'PlaceOrder',
          market: market.pair,
          side: isLong ? 'LONG' : 'SHORT',
          lane: viaEr ? 'MagicBlock ER' : clusterConfig.writeProvider,
          mode: execRes.mode,
          cu: cuUsed,
          slot: networkStats.slot,
          latencyMs,
          bytes: ix.data.length,
          signature: sig,
          explorerUrl: execRes.explorerUrl,
          time: Date.now()
        },
        ...prev.slice(0, 49)
      ]);
      return true;
    },
    [
      wallet,
      markets,
      activeMarket,
      prices,
      activeMarketLeverage,
      sessionKey,
      portfolioStats.availableBalance,
      executionLane,
      isDelegatedEr,
      networkStats.slot,
      clusterConfig.writeProvider,
      executeInstructionWithMode,
      isMainnetLive,
      isMainnetDrift,
      driftAccount.userExists,
      driftAccount.margin?.availableBalance,
      getBrowserMainnetRpcUrl,
      isMainnetJupiter,
      mainnetBalances.fetchedAt,
      mainnetBalances.sol,
      mainnetBalances.usdc,
      refreshMainnetState,
      trackMainnetConfirmation,
      shouldTryApi,
      markApiDown,
      solPx,
      networkStats.priorityMicroLamports,
      mainnetDelegate.active,
      effectiveReferrer,
      notifyFillChime,
      pushToast
    ]
  );

  const cancelOrder = useCallback(
    async (order) => {
      if (!order) return;
      manualActionTsRef.current = Date.now();
      const m = markets.find((mk) => mk.id === order.marketId) || activeMarket;
      if (isMainnetDrift) {
        if (!wallet.isConnected || wallet.type !== 'extension') {
          setIsConnectModalOpen(true);
          return;
        }
        try {
          driftLoadedRef.current = true;
          const pac = await import('../lib/pacificaEngine');
          const cancelParams = {
            wallet,
            market: m,
            orderId: order.orderId ?? order.id,
            clientOrderId: order.clientOrderId,
            useDelegate: mainnetDelegate.active
          };
          if (order.isTwap || order.type === 'TWAP') {
            await pac.pacificaCancelTwapOrder(cancelParams);
          } else if (order.isStopOrder || order.type === 'STOP' || order.type === 'STOP_LIMIT') {
            await pac.pacificaCancelStopOrder(cancelParams);
          } else {
            await pac.pacificaCancelOrder(cancelParams);
          }
          setExecutionLog((prev) => [
            {
              id: `cancel-${Date.now()}`,
              instruction: order.isTwap ? 'CancelTwapOrder' : order.isStopOrder ? 'CancelStopOrder' : 'CancelOrder',
              market: m.pair,
              side: `#${order.id}`,
              lane: 'Cross-Margin Book',
              mode: 'Cancelled',
              cu: 0,
              slot: networkStats.slot,
              latencyMs: 110,
              bytes: 0,
              signature: '',
              explorerUrl: '',
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
          pushToast('Order Cancelled', `${m.pair} #${order.id}`, 'success');
          await refreshMainnetState();
        } catch (err) {
          pushToast('Cancel Failed', formatUserError(err), 'error');
        }
        return;
      }
      try {
        if (wallet.isConnected) {
          const ix = await transportRef.current.buildCancelOrderIx({
            owner: wallet.address,
            signerPubkey: sessionKey.active ? sessionKey.delegatePubkey : wallet.address,
            sessionKeyAddress: sessionKey.active ? sessionKey.sessionPda : null,
            marketId: m.marketId,
            orderId: BigInt(order.id || 0)
          });
          const viaEr = executionLane === 'ER' && isDelegatedEr;
          const sessionSignerOverride =
            sessionKey.active && sessionKey.signer
              ? { type: 'local-devnet', address: sessionKey.delegatePubkey, signer: sessionKey.signer }
              : null;
          const execRes = await executeInstructionWithMode({
            ix,
            cu: 9_800,
            useEr: viaEr,
            signerOverride: sessionSignerOverride
          });
          setExecutionLog((prev) => [
            {
              id: execRes.signature,
              instruction: 'CancelOrder',
              market: m.pair,
              side: `#${order.id}`,
              lane: viaEr ? 'MagicBlock ER' : 'Solana L1',
              mode: execRes.mode,
              cu: 9_800,
              slot: networkStats.slot,
              latencyMs: execRes.latencyMs,
              bytes: ix.data.length,
              signature: execRes.signature,
              explorerUrl: execRes.explorerUrl,
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
        }
        setOpenOrders((prev) => prev.filter((o) => o.id !== order.id));
        pushToast('Order Cancelled', `${m.pair} #${order.id}`);
      } catch (err) {
        pushToast('Cancel Failed', err?.message || 'Transaction rejected', 'error');
      }
    },
    [isMainnetDrift, getBrowserMainnetRpcUrl, refreshMainnetState, markets, activeMarket, wallet, sessionKey, executionLane, isDelegatedEr, networkStats.slot, networkStats.priorityMicroLamports, mainnetDelegate.active, executeInstructionWithMode, pushToast]
  );

  const editOrder = useCallback(
    async ({ order, price, sizeBase = null }) => {
      if (!order || !isMainnetDrift) return false;
      if (!wallet.isConnected || wallet.type !== 'extension') {
        setIsConnectModalOpen(true);
        return false;
      }
      const m = markets.find((mk) => mk.id === order.marketId) || activeMarket;
      try {
        driftLoadedRef.current = true;
        const pac = await import('../lib/pacificaEngine');
        const res = await pac.pacificaEditOrder({
          wallet,
          market: m,
          orderId: order.orderId ?? order.id,
          clientOrderId: order.clientOrderId,
          price: Number(price),
          sizeBase: sizeBase ? Number(sizeBase) : null,
          useDelegate: mainnetDelegate.active
        });
        const newId = String(res?.data?.order_id || res?.response?.order_id || order.id);
        setExecutionLog((prev) => [
          {
            id: `edit-${Date.now()}`,
            instruction: 'EditOrder',
            market: m.pair,
            side: `$${Number(price)}`,
            lane: 'Cross-Margin Book',
            mode: 'Post-Only Replace',
            cu: 0,
            slot: networkStats.slot,
            latencyMs: 110,
            bytes: 0,
            signature: newId,
            explorerUrl: '',
            time: Date.now()
          },
          ...prev.slice(0, 49)
        ]);
        pushToast('Order Edited', `${m.pair} updated to $${price} (Post-Only)`, 'success');
        await refreshMainnetState();
        return true;
      } catch (err) {
        pushToast('Edit Order Failed', formatUserError(err), 'error');
        return false;
      }
    },
    [isMainnetDrift, wallet, markets, activeMarket, mainnetDelegate.active, networkStats.slot, refreshMainnetState, pushToast]
  );

  const cancelAllOrders = useCallback(async () => {
    manualActionTsRef.current = Date.now();
    if (isMainnetDrift) {
      if (!wallet.isConnected || wallet.type !== 'extension') {
        setIsConnectModalOpen(true);
        return;
      }
      try {
        driftLoadedRef.current = true;
        const pac = await import('../lib/pacificaEngine');
        await pac.pacificaCancelAllOrders({
          wallet,
          market: null,
          useDelegate: mainnetDelegate.active
        });
        setExecutionLog((prev) => [
          {
            id: `cancelall-${Date.now()}`,
            instruction: 'CancelAllOrders',
            market: 'ALL_MARKETS',
            side: 'ALL',
            lane: 'Cross-Margin Book',
            mode: 'All Cancelled',
            cu: 0,
            slot: networkStats.slot,
            latencyMs: 120,
            bytes: 0,
            signature: '',
            explorerUrl: '',
            time: Date.now()
          },
          ...prev.slice(0, 49)
        ]);
        pushToast('All Orders Cancelled', 'Mainnet open orders cleared', 'success');
        await refreshMainnetState();
      } catch (err) {
        pushToast('Cancel All Failed', formatUserError(err), 'error');
      }
      return;
    }
    try {
      if (wallet.isConnected && openOrders.length > 0) {
        const ix = await transportRef.current.buildCancelAllOrdersIx({
          owner: wallet.address,
          signerPubkey: sessionKey.active ? sessionKey.delegatePubkey : wallet.address,
          sessionKeyAddress: sessionKey.active ? sessionKey.sessionPda : null,
          marketId: activeMarket.marketId
        });
        const viaEr = executionLane === 'ER' && isDelegatedEr;
        const sessionSignerOverride =
          sessionKey.active && sessionKey.signer
            ? { type: 'local-devnet', address: sessionKey.delegatePubkey, signer: sessionKey.signer }
            : null;
        const execRes = await executeInstructionWithMode({
          ix,
          cu: 11_200,
          useEr: viaEr,
          signerOverride: sessionSignerOverride
        });
        setExecutionLog((prev) => [
          {
            id: execRes.signature,
            instruction: 'CancelAllOrders',
            market: activeMarket.pair,
            side: `${openOrders.length} ORDERS`,
            lane: viaEr ? 'MagicBlock ER' : 'Solana L1',
            mode: execRes.mode,
            cu: 11_200,
            slot: networkStats.slot,
            latencyMs: execRes.latencyMs,
            bytes: ix.data.length,
            signature: execRes.signature,
            explorerUrl: execRes.explorerUrl,
            time: Date.now()
          },
          ...prev.slice(0, 49)
        ]);
      }
      setOpenOrders([]);
      pushToast('All Resting Orders Cancelled', '');
    } catch (err) {
      pushToast('Cancel All Failed', err?.message || 'Transaction rejected', 'error');
    }
  }, [isMainnetDrift, getBrowserMainnetRpcUrl, refreshMainnetState, wallet, openOrders.length, sessionKey, activeMarket, executionLane, isDelegatedEr, networkStats.slot, networkStats.priorityMicroLamports, mainnetDelegate.active, executeInstructionWithMode, pushToast]);

  const closePosition = useCallback(
    async (pos, ratio = 1, opts = {}) => {
      if (!pos) return false;
      manualActionTsRef.current = Date.now();
      const frac = Math.max(0.01, Math.min(1, Number(ratio || 1)));
      const limitPrice = Number(opts?.limitPrice || 0);
      if (limitPrice > 0 && !isMainnetJupiter) {
        return placeOrder({
          marketId: pos.marketId,
          isLong: !pos.isLong,
          orderType: 'Limit',
          tif: 'Gtc',
          sizeBase: Number(pos.sizeBase || pos.size || 0) * frac,
          limitPrice,
          leverage: pos.leverage,
          isCross: pos.isCross,
          reduceOnly: true
        });
      }
      if (isMainnetDrift) {
        if (!wallet.isConnected || wallet.type !== 'extension') {
          setIsConnectModalOpen(true);
          return false;
        }
        try {
          const market = markets.find((m) => m.id === pos.marketId) || activeMarket;
          driftLoadedRef.current = true;
          const pac = await import('../lib/pacificaEngine');
          const builderParams = resolveBuilderOrderParams(driftAccount.builderStatus, platformConfigRef.current);
          await pac.pacificaClosePosition({
            wallet,
            market,
            position: pos,
            closePct: Math.round(Number(ratio || 1) * 100),
            useDelegate: mainnetDelegate.active,
            ...builderParams
          });
          const pctLabel = ratio < 0.99 ? `${Math.round(ratio * 100)}% ` : '';
          setExecutionLog((prev) => [
            {
              id: `close-${Date.now()}`,
              instruction: 'CloseCrossMarginPosition',
              market: pos.pair || pos.marketId,
              side: `${pctLabel}CLOSE`,
              lane: 'Cross-Margin Book',
              mode: mainnetDelegate.active ? '0-Gas Agent Signature' : 'Signed Close',
              cu: 0,
              slot: networkStats.slot,
              latencyMs: 120,
              bytes: 0,
              signature: '',
              explorerUrl: '',
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
          pushToast(`${pctLabel}Position Closed`, `${pos.pair || pos.marketId}`, 'success');
          notifyFillChime();
          mainnetHistoryFetchedRef.current = 0;
          await refreshMainnetState();
          setTimeout(refreshMainnetState, 1800);
          return true;
        } catch (err) {
          pushToast('Mainnet Close Failed', formatUserError(err), 'error');
          return false;
        }
      }
      if (isMainnetJupiter && pos.positionPubkey) {
        if (!wallet.isConnected || wallet.type !== 'extension') {
          setIsConnectModalOpen(true);
          return false;
        }
        try {
          let txRes = null;
          if (shouldTryApi('mainnet')) {
            const res = await fetch('/api/mainnet/decrease', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                walletAddress: wallet.address,
                positionPubkey: pos.positionPubkey,
                entirePosition: true,
                desiredMint: MAINNET_USDC_MINT,
                maxSlippageBps: 100
              })
            }).catch(() => null);
            const ct = res?.headers?.get?.('content-type') || '';
            if (res?.status === 404 || (res && !ct.includes('application/json'))) {
              markApiDown('mainnet');
            } else if (res) {
              const j = await res.json();
              if (!res.ok || !j?.ok) throw new Error(j?.error || 'Failed to build Mainnet close tx');
              txRes = j;
            }
          }
          if (!txRes) {
            txRes = await buildJupiterDecreaseTx({
              walletAddress: wallet.address,
              positionPubkey: pos.positionPubkey,
              entirePosition: true,
              desiredMint: MAINNET_USDC_MINT,
              maxSlippageBps: 100
            });
          }

          const sent = await signAndSendSerializedBase64WithWallet({
            wallet,
            transport: transportRef.current,
            serializedTxBase64: txRes.serializedTxBase64
          });

          setExecutionLog((prev) => [
            {
              id: sent.signature,
              instruction: 'CloseMainnetPosition',
              market: pos.pair || pos.marketId,
              side: 'CLOSE',
              lane: 'Bitmae Mainnet',
              mode: 'Submitted (Confirming...)',
              cu: 0,
              slot: networkStats.slot,
              latencyMs: sent.latencyMs,
              bytes: txRes.serializedTxBase64?.length || 0,
              signature: sent.signature,
              explorerUrl: sent.explorerUrl,
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
          pushToast('Mainnet Close Submitted', `${pos.pair || pos.marketId} — waiting for Solana Mainnet confirmation...`, 'info');
          trackMainnetConfirmation(sent.signature, 'Close');
          return true;
        } catch (err) {
          pushToast('Mainnet Close Failed', err?.message || 'Transaction rejected', 'error');
          return false;
        }
      }

      return placeOrder({
        marketId: pos.marketId,
        isLong: !pos.isLong,
        orderType: 'Market',
        sizeBase: Number(pos.sizeBase || pos.size || 0) * frac,
        leverage: pos.leverage,
        isCross: pos.isCross,
        reduceOnly: true
      });
    },
    [isMainnetDrift, markets, activeMarket, prices, getBrowserMainnetRpcUrl, isMainnetJupiter, wallet, networkStats.slot, networkStats.priorityMicroLamports, mainnetDelegate.active, effectiveReferrer, notifyFillChime, pushToast, refreshMainnetState, trackMainnetConfirmation, shouldTryApi, markApiDown, placeOrder]
  );

  const closeAllPositions = useCallback(async () => {
    const targets = [...livePositions];
    if (targets.length === 0) return { closed: 0, total: 0 };
    let closed = 0;
    for (const pos of targets) {
      const ok = await closePosition(pos, 1);
      if (ok) closed++;
    }
    pushToast(
      closed === targets.length ? 'All Positions Closed' : 'Partial Close All',
      `Closed ${closed} of ${targets.length} open position${targets.length === 1 ? '' : 's'}.`,
      closed > 0 ? 'success' : 'error'
    );
    return { closed, total: targets.length };
  }, [livePositions, closePosition, pushToast]);

  const reversePosition = useCallback(
    async (pos) => {
      if (!pos) return false;
      const flipSize = Number(pos.size || pos.sizeBase || 0) * 2;
      if (!Number.isFinite(flipSize) || flipSize <= 0) return false;
      const targetLong = !pos.isLong;

      if (isMainnetDrift) {
        if (!wallet.isConnected || wallet.type !== 'extension') {
          setIsConnectModalOpen(true);
          return false;
        }
        try {
          const market = markets.find((m) => m.id === pos.marketId) || activeMarket;
          driftLoadedRef.current = true;
          const pac = await import('../lib/pacificaEngine');
          const builderParams = resolveBuilderOrderParams(driftAccount.builderStatus, platformConfigRef.current);
          await pac.pacificaPlaceOrder({
            wallet,
            market,
            isLong: targetLong,
            orderType: 'MARKET',
            sizeBase: flipSize,
            limitPrice: Number(prices[market.id]?.price || pos.markPrice || market.initialPrice || 0),
            reduceOnly: false,
            slippageBps: 150,
            useDelegate: mainnetDelegate.active,
            ...builderParams
          });
          setExecutionLog((prev) => [
            {
              id: `rev-${Date.now()}`,
              instruction: 'ReversePosition',
              market: pos.pair || pos.marketId,
              side: targetLong ? 'FLIP LONG' : 'FLIP SHORT',
              lane: 'Cross-Margin Book',
              mode: mainnetDelegate.active ? '0-Gas Agent Signature' : 'Signed Order',
              cu: 0,
              slot: networkStats.slot,
              latencyMs: 120,
              bytes: 0,
              signature: '',
              explorerUrl: '',
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
          pushToast(
            `Reversed ${pos.pair || pos.marketId}`,
            `Flipped to ${targetLong ? 'Long' : 'Short'}`,
            'success'
          );
          mainnetHistoryFetchedRef.current = 0;
          await refreshMainnetState();
          setTimeout(refreshMainnetState, 1800);
          return true;
        } catch (err) {
          pushToast('Reverse Failed', formatUserError(err), 'error');
          return false;
        }
      }

      if (isMainnetJupiter) return false;

      return placeOrder({
        marketId: pos.marketId,
        isLong: targetLong,
        orderType: 'Market',
        sizeBase: flipSize,
        leverage: pos.leverage,
        isCross: pos.isCross,
        reduceOnly: false
      });
    },
    [isMainnetDrift, isMainnetJupiter, markets, activeMarket, prices, wallet, getBrowserMainnetRpcUrl, networkStats.slot, networkStats.priorityMicroLamports, mainnetDelegate.active, effectiveReferrer, pushToast, refreshMainnetState, placeOrder]
  );

  const updatePositionTpsl = useCallback(
    async (marketId, tpPrice, slPrice) => {
      if (isMainnetDrift) {
        if (!wallet.isConnected || wallet.type !== 'extension') {
          setIsConnectModalOpen(true);
          return false;
        }
        const market = markets.find((m) => m.id === marketId) || activeMarket;
        const pos = livePositions.find((p) => p.marketId === marketId);
        if (!pos) {
          pushToast('No Position Found', `No open position in ${marketId}`, 'error');
          return false;
        }
        try {
          driftLoadedRef.current = true;
          const pac = await import('../lib/pacificaEngine');
          await pac.pacificaSetPositionTpsl({
            wallet,
            market,
            isLong: Boolean(pos.isLong),
            tpPrice: tpPrice ? Number(tpPrice) : 0,
            slPrice: slPrice ? Number(slPrice) : 0,
            useDelegate: mainnetDelegate.active
          });
          setExecutionLog((prev) => [
            {
              id: `tpsl-${Date.now()}`,
              instruction: 'SetPositionTPSL',
              market: market.pair,
              side: 'TP/SL',
              lane: 'Cross-Margin Book',
              mode: mainnetDelegate.active ? '0-Gas Agent Signature' : 'Signed Trigger',
              cu: 0,
              slot: networkStats.slot,
              latencyMs: 120,
              bytes: 0,
              signature: '',
              explorerUrl: '',
              time: Date.now()
            },
            ...prev.slice(0, 49)
          ]);
          pushToast('TP / SL Trigger Orders Placed', `${market.pair}`, 'success');
          await refreshMainnetState();
          return true;
        } catch (err) {
          pushToast('TP / SL Failed', formatUserError(err), 'error');
          return false;
        }
      }

      setPositions((prev) =>
        prev.map((p) =>
          p.marketId === marketId ? { ...p, tpPrice: Number(tpPrice || 0), slPrice: Number(slPrice || 0) } : p
        )
      );
      pushToast('TP / SL Updated', `${marketId}`, 'success');
      return true;
    },
    [isMainnetDrift, wallet, markets, activeMarket, livePositions, getBrowserMainnetRpcUrl, networkStats.slot, networkStats.priorityMicroLamports, mainnetDelegate.active, pushToast, refreshMainnetState]
  );

  // Permissionless Deploy Isolated Slab Market (Continuous OR Bounded [0, 1])
  const deploySlabMarket = useCallback(
    async ({ symbol, name, marketKind = 0, initialPrice, maxLeverage = 20 }) => {
      const cleanSym = String(symbol || 'NEW').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 10);
      const id = cleanSym.includes('-') ? cleanSym : `${cleanSym}-PERP`;
      if (markets.some((m) => m.id === id)) {
        pushToast('Market Exists', `${id} is already deployed`, 'error');
        return null;
      }
      const marketId = markets.length;
      const imrBps = Math.max(200, Math.round(10_000 / Math.max(1, maxLeverage)));
      const newMarket = {
        id,
        marketId,
        marketKind,
        symbol: cleanSym.split('-')[0],
        pair: id,
        category: marketKind === 1 ? 'OUTCOME' : 'SOLANA',
        name: name || `${cleanSym} Isolated Slab`,
        pythFeedId: null,
        binanceSymbol: null,
        maxLeverage,
        imrBps,
        mmrBps: Math.round(imrBps / 2),
        takerFeeBps: 5.0,
        makerRebateBps: 1.5,
        szDecimals: marketKind === 1 ? 0 : 2,
        tickSize: marketKind === 1 ? 0.001 : 0.01,
        initialPrice: Number(initialPrice || (marketKind === 1 ? 0.5 : 10)),
        baseSpreadBps: 6,
        skewKBps: 55,
        confMultBps: 10_000,
        maxInventoryBase: 250_000,
        oiUsdSeed: 0,
        vol24hSeed: 0,
        funding1hSeed: 0
      };

      const owner = wallet.isConnected ? wallet.address : '11111111111111111111111111111111';
      const ix = await transportRef.current.buildInitializeMarketIx({ authority: owner, market: newMarket });
      let execRes;
      try {
        execRes = await executeInstructionWithMode({ ix, cu: 14_900, useEr: false });
      } catch (err) {
        pushToast('Deploy Slab Failed', err?.message || 'Transaction rejected', 'error');
        return null;
      }

      setMarkets((prev) => [...prev, newMarket]);
      setPrices((prev) => ({
        ...prev,
        [id]: {
          price: newMarket.initialPrice,
          oraclePrice: newMarket.initialPrice,
          oracleConf: newMarket.initialPrice * 0.0005,
          confBps: 5.0,
          change24h: 0,
          volume24h: 0,
          openInterestUsd: 0,
          fundingRate1h: 0,
          ageMs: 40,
          haircutRatio: 1.0,
          netInventoryBase: 0
        }
      }));
      setExecutionLog((prev) => [
        {
          id: execRes.signature,
          instruction: 'InitializeMarket',
          market: id,
          side: marketKind === 1 ? 'BOUNDED [0-1]' : 'CONTINUOUS',
          lane: 'Solana L1',
          mode: execRes.mode,
          cu: 14_900,
          slot: networkStats.slot,
          latencyMs: execRes.latencyMs,
          bytes: ix.data.length,
          signature: execRes.signature,
          explorerUrl: execRes.explorerUrl,
          time: Date.now()
        },
        ...prev.slice(0, 49)
      ]);
      setActiveMarketId(id);
      setActiveView('trade');
      pushToast(`Deployed Slab #${marketId}: ${id}`, 'Zero-copy 6,736B PDA ready', 'success');
      return newMarket;
    },
    [markets, wallet, networkStats.slot, executeInstructionWithMode, pushToast]
  );

  const effectiveOpenOrders = useMemo(() => {
    if (isMainnetDrift) {
      return (driftAccount.openOrders || []).map((o) => ({
        ...o,
        isLong: o.side === 'LONG',
        sizeBase: Number(o.size || 0),
        tif: o.tif || (o.postOnly ? 'ALO' : o.type === 'TP' || o.type === 'SL' ? o.type : 'GTC'),
        price: Number(o.price || 0),
        triggerPrice: Number(o.triggerPrice || 0)
      }));
    }
    if (isMainnetJupiter) return [];
    return openOrders;
  }, [isMainnetDrift, driftAccount.openOrders, isMainnetJupiter, openOrders]);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  const openDepositModal = useCallback((tab = 'deposit') => {
    setDepositModalTab(tab);
    setIsDepositModalOpen(true);
  }, []);

  const effectiveTradeHistory = useMemo(
    () => (isMainnetJupiter || isMainnetDrift ? (mainnetTradeHistory.length ? mainnetTradeHistory : tradeHistory) : tradeHistory),
    [isMainnetJupiter, isMainnetDrift, mainnetTradeHistory, tradeHistory]
  );

  const value = useMemo(
    () => ({
      cluster,
      setCluster: switchClusterMode,
      switchClusterMode,
      clusterConfig,
      apiAvailable,
      isOffline,
      activeEngine,
      mainnetVenue,
      setMainnetVenue,
      isMainnetLive,
      isMainnetDrift,
      isMainnetJupiter,
      isMainnetExternal,
      driftAccount,
      mainnetDelegate,
      enableMainnetDelegate,
      revokeMainnetDelegate,
      referrerWallet: effectiveReferrer,
      referralLink,
      copyReferralLink,
      platformConfig,
      refreshPlatformConfig,
      accountProfile,
      refreshAccountProfile,
      siwsSession,
      signInWithSolana,
      signOutSiws,
      spotBalances,
      refreshSpotBalances,
      activeSpotMint,
      setActiveSpotMint,
      customSpotTokens,
      rememberSpotToken,
      openSpotMarket,
      signAndSendRawBase64Tx,
      referralStats,
      refreshReferralStats,
      bindReferrerWallet,
      syncTraderLeaderboardStats,
      canInstallPwa: Boolean(pwaPromptEvent),
      triggerPwaInstall,
      copyTradeSetup,
      approveMainnetBuilder,
      revokeMainnetBuilder,
      fetchSwapQuote,
      executeCollateralSwap,
      jupiterPoolInfo,
      mainnetBalances,
      refreshMainnetState,
      rpcOverrides,
      setRpcOverrides,
      surfaceRoute,
      navigateRoute,
      waitlistRefCode,
      accessState,
      refreshAccessStatus,
      unlockWithInviteCode,
      activeView,
      setActiveView,
      theme,
      toggleTheme,
      markets,
      activeMarket,
      activeMarketId,
      setActiveMarketId,
      prices,
      networkStats,
      orderBook,
      recentTrades,
      groupingMultiplier,
      setGroupingMultiplier,
      wallet,
      connectWallet,
      disconnectWallet,
      sessionKey,
      registerSessionKey,
      revokeSessionKey,
      executionLane,
      setExecutionLane,
      isDelegatedEr,
      toggleEphemeralDelegation,
      priorityTier,
      setPriorityTier,
      collateral: effectiveCollateral,
      devnetCollateral: collateral,
      collateralValuation,
      depositCollateral,
      withdrawCollateral,
      positions,
      livePositions,
      portfolioStats,
      openOrders: effectiveOpenOrders,
      tradeHistory: effectiveTradeHistory,
      fundingHistory,
      mainnetFundingHistory,
      executionLog,
      activeMarketLeverage,
      updateMarketLeverage,
      updateMarketMarginMode,
      placeOrder,
      editOrder,
      cancelOrder,
      cancelAllOrders,
      closePosition,
      closeAllPositions,
      reversePosition,
      updatePositionTpsl,
      deploySlabMarket,
      isConnectModalOpen,
      setIsConnectModalOpen,
      isDepositModalOpen,
      setIsDepositModalOpen,
      depositModalTab,
      openDepositModal,
      isSessionModalOpen,
      setIsSessionModalOpen,
      selectedLimitPrice,
      setSelectedLimitPrice,
      toasts,
      pushToast,
      dismissToast,
      venueSnapshots,
      onChainSync,
      refreshOnChainState,
      copyPositionBlink,
      favorites,
      toggleFavoritePerp,
      toggleFavoriteSpot,
      isFavoritePerp,
      isFavoriteSpot,
      soundEnabled,
      toggleSound,
      notifyFillChime,
      priceAlerts,
      isAlertsModalOpen,
      setIsAlertsModalOpen,
      alertsModalContext,
      openAlertsModal,
      addPriceAlert,
      removePriceAlert,
      clearTriggeredAlerts,
      evaluateSpotAlerts,
      platformNotifications,
      activeNotificationBanner,
      newMarketSymbols,
      delistedMarketSymbols,
      walletNotifications,
      unreadNotificationsCount,
      pushInboxNotification,
      markAllNotificationsRead,
      clearWalletNotifications,
      refreshNotifications,
      transport: transportRef.current
    }),
    [
      cluster,
      switchClusterMode,
      clusterConfig,
      apiAvailable,
      isOffline,
      activeEngine,
      mainnetVenue,
      setMainnetVenue,
      isMainnetLive,
      isMainnetDrift,
      isMainnetJupiter,
      isMainnetExternal,
      driftAccount,
      mainnetDelegate,
      enableMainnetDelegate,
      revokeMainnetDelegate,
      effectiveReferrer,
      referralLink,
      copyReferralLink,
      platformConfig,
      refreshPlatformConfig,
      accountProfile,
      refreshAccountProfile,
      siwsSession,
      signInWithSolana,
      signOutSiws,
      spotBalances,
      refreshSpotBalances,
      activeSpotMint,
      customSpotTokens,
      rememberSpotToken,
      openSpotMarket,
      signAndSendRawBase64Tx,
      referralStats,
      refreshReferralStats,
      bindReferrerWallet,
      syncTraderLeaderboardStats,
      pwaPromptEvent,
      triggerPwaInstall,
      copyTradeSetup,
      approveMainnetBuilder,
      revokeMainnetBuilder,
      fetchSwapQuote,
      executeCollateralSwap,
      jupiterPoolInfo,
      mainnetBalances,
      refreshMainnetState,
      rpcOverrides,
      surfaceRoute,
      navigateRoute,
      waitlistRefCode,
      accessState,
      refreshAccessStatus,
      unlockWithInviteCode,
      activeView,
      theme,
      toggleTheme,
      markets,
      activeMarket,
      activeMarketId,
      prices,
      networkStats,
      orderBook,
      recentTrades,
      groupingMultiplier,
      wallet,
      connectWallet,
      disconnectWallet,
      sessionKey,
      registerSessionKey,
      revokeSessionKey,
      executionLane,
      isDelegatedEr,
      toggleEphemeralDelegation,
      priorityTier,
      effectiveCollateral,
      collateral,
      collateralValuation,
      depositCollateral,
      withdrawCollateral,
      positions,
      livePositions,
      portfolioStats,
      effectiveOpenOrders,
      effectiveTradeHistory,
      fundingHistory,
      mainnetFundingHistory,
      executionLog,
      activeMarketLeverage,
      updateMarketLeverage,
      updateMarketMarginMode,
      placeOrder,
      editOrder,
      cancelOrder,
      cancelAllOrders,
      closePosition,
      closeAllPositions,
      reversePosition,
      updatePositionTpsl,
      deploySlabMarket,
      isConnectModalOpen,
      isDepositModalOpen,
      depositModalTab,
      openDepositModal,
      isSessionModalOpen,
      selectedLimitPrice,
      toasts,
      pushToast,
      dismissToast,
      venueSnapshots,
      onChainSync,
      refreshOnChainState,
      copyPositionBlink,
      favorites,
      toggleFavoritePerp,
      toggleFavoriteSpot,
      isFavoritePerp,
      isFavoriteSpot,
      soundEnabled,
      toggleSound,
      notifyFillChime,
      priceAlerts,
      isAlertsModalOpen,
      alertsModalContext,
      openAlertsModal,
      addPriceAlert,
      removePriceAlert,
      clearTriggeredAlerts,
      evaluateSpotAlerts,
      platformNotifications,
      activeNotificationBanner,
      newMarketSymbols,
      delistedMarketSymbols,
      walletNotifications,
      unreadNotificationsCount,
      pushInboxNotification,
      markAllNotificationsRead,
      clearWalletNotifications,
      refreshNotifications
    ]
  );

  return <BitmaeContext.Provider value={value}>{children}</BitmaeContext.Provider>;
}

export function useBitmae() {
  const ctx = useContext(BitmaeContext);
  if (!ctx) throw new Error('useBitmae must be used inside BitmaeProvider');
  return ctx;
}

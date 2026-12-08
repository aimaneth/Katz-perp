import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  ENGINE_MODES,
  KATZ_MARKETS,
  KatzTransport,
  MAINNET_JITOSOL_MINT,
  MAINNET_SOL_MINT,
  MAINNET_USDC_MINT,
  buildHybridOrderBook,
  buildJupiterDecreaseTx,
  buildJupiterIncreaseTx,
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
  fetchMainnetVenueSnapshots,
  fetchSolanaWalletBalances,
  isJupiterSupportedMarket,
  isLiveDeployedProgram,
  quotePropAmm,
  resolveActiveEngine,
  subscribePythPrices
} from '@katz/sdk';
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

const KatzContext = createContext(null);

const ENV_OVERRIDES = {
  magicblockErRpcUrl: import.meta.env.VITE_MAGICBLOCK_ER_RPC_URL || '',
  magicblockErWsUrl: import.meta.env.VITE_MAGICBLOCK_ER_WS_URL || '',
  katzCoreProgramId: import.meta.env.VITE_KATZ_PROGRAM_ID || '',
  katzMatcherProgramId: import.meta.env.VITE_KATZ_MATCHER_PROGRAM_ID || ''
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
    const raw = localStorage.getItem('katz_rpc_settings_v1');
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

export function KatzProvider({ children }) {
  const [cluster, setCluster] = useState(() => import.meta.env.VITE_SOLANA_CLUSTER || 'devnet');
  const [rpcOverrides, setRpcOverrides] = useState(() => ({ ...ENV_OVERRIDES, ...loadSavedRpcSettings() }));
  const [activeView, setActiveView] = useState('trade'); // 'trade' | 'markets' | 'slab' | 'portfolio'
  const [theme, setTheme] = useState('dark');

  const transportRef = useRef(
    new KatzTransport(cluster, buildEffectiveTransportOverrides(cluster, rpcOverrides, true))
  );
  const [clusterConfig, setClusterConfig] = useState(() => transportRef.current.config);
  const activeEngine = useMemo(() => resolveActiveEngine(cluster, import.meta.env), [cluster]);
  const isMainnetLive = cluster === 'mainnet-beta';
  const isMainnetJupiter = isMainnetLive && activeEngine === ENGINE_MODES.JUPITER_PERPS;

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
      localStorage.setItem('katz_rpc_settings_v1', JSON.stringify(rpcOverrides));
    } catch {}
  }, [cluster, rpcOverrides, apiAvailable]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('light', theme === 'light');
    document.documentElement.classList.toggle('dark', theme !== 'light');
  }, [theme]);

  // Markets (initial 10 + permissionlessly deployed Slab markets)
  const [markets, setMarkets] = useState(() => KATZ_MARKETS);
  const [activeMarketId, setActiveMarketId] = useState('SOL-PERP');
  const activeMarket = useMemo(
    () => markets.find((m) => m.id === activeMarketId) || markets[0],
    [markets, activeMarketId]
  );

  // Prices & Live Pyth Oracle State (continuous markets start null until real feed loads — zero fake $185 flash)
  const [prices, setPrices] = useState(() => {
    const init = {};
    for (const m of KATZ_MARKETS) {
      const isOutcome = m.marketKind === 1;
      init[m.id] = {
        price: isOutcome ? m.initialPrice : null,
        oraclePrice: isOutcome ? m.initialPrice : null,
        oracleConf: isOutcome ? m.initialPrice * 0.00025 : 0,
        confBps: isOutcome ? 2.5 : 0,
        change24h: isOutcome ? 1.85 : null,
        volume24h: m.vol24hSeed,
        openInterestUsd: m.oiUsdSeed,
        fundingRate1h: m.funding1hSeed,
        ageMs: 0,
        haircutRatio: 1.0,
        netInventoryBase: 0,
        loading: !isOutcome
      };
    }
    return init;
  });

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
  const [jupiterPoolInfo, setJupiterPoolInfo] = useState(null);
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

  // Poll live Solana Mainnet venue telemetry (/api/venues -> direct browser fallback if /api unavailable)
  useEffect(() => {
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
    const timer = setInterval(pullVenues, 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [shouldTryApi, markApiDown, markApiUp]);

  // Poll /api/prices -> direct browser Pyth L1 + OKX + HL fallback
  useEffect(() => {
    let active = true;
    const pullGlobalPrices = async () => {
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
          updates = await fetchGlobalTickerStats(KATZ_MARKETS, {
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
    pullGlobalPrices();
    const timer = setInterval(pullGlobalPrices, 2500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [shouldTryApi, markApiDown, markApiUp, getBrowserMainnetRpcUrl]);

  // Subscribe to Pyth Hermes real-time price & confidence feeds
  useEffect(() => {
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
  }, [markets, clusterConfig.pythHermesUrl]);

  // Subscribe to Binance Futures public miniTicker stream when reachable in user's region
  useEffect(() => {
    if (typeof WebSocket === 'undefined') return undefined;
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
  }, [markets]);

  // Real Solana Devnet/Mainnet Slot & RTT Polling + OrbitFlare WebSocket Stream
  useEffect(() => {
    let active = true;
    const poll = async () => {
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
    const timer = setInterval(poll, 4500);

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
  }, [clusterConfig]);

  // Sample priority fee estimate for active market Slab PDA
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [slabPda] = await deriveMarketSlabPda(clusterConfig.katzCoreProgramId, activeMarket.marketId);
        const est = await transportRef.current.getPriorityFeeEstimate([slabPda], priorityTier);
        if (!cancelled) {
          setNetworkStats((s) => ({
            ...s,
            priorityMicroLamports: est.microLamports,
            feeSource: est.source
          }));
        }
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [activeMarket.marketId, clusterConfig, priorityTier]);

  // Poll live L2 Order Book & Recent Trades (/api/book & /api/trades -> direct browser fallback)
  useEffect(() => {
    let active = true;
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

    const pullBookAndTrades = async () => {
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

    pullBookAndTrades();
    const timer = setInterval(pullBookAndTrades, 1800);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [activeMarket, shouldTryApi, markApiDown, markApiUp]);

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

    if (!isMainnetLive || !wallet.isConnected || wallet.type !== 'extension') {
      if (!isMainnetLive || !wallet.isConnected) {
        setMainnetBalances({ usdc: 0, sol: 0, jitosol: 0, fetchedAt: 0, loading: false });
        setMainnetPositions([]);
        setMainnetTradeHistory([]);
      }
      return;
    }

    try {
      const qs = `wallet=${encodeURIComponent(wallet.address)}`;
      let balData = null;
      let posList = null;
      let trList = null;

      if (shouldTryApi('mainnet')) {
        const [balRes, posRes, trRes] = await Promise.all([
          fetch(`/api/mainnet/balances?${qs}&cluster=mainnet-beta`).catch(() => null),
          isMainnetJupiter ? fetch(`/api/mainnet/positions?${qs}`).catch(() => null) : Promise.resolve(null),
          isMainnetJupiter ? fetch(`/api/mainnet/trades?${qs}`).catch(() => null) : Promise.resolve(null)
        ]);
        const any404 = [balRes, posRes, trRes].some((r) => r && (r.status === 404 || !(r.headers?.get?.('content-type') || '').includes('application/json')));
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
    } catch {
      // keep existing live Mainnet telemetry
    }
  }, [
    isMainnetLive,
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

  useEffect(() => {
    refreshMainnetState();
    const timer = setInterval(refreshMainnetState, 6000);
    return () => clearInterval(timer);
  }, [refreshMainnetState]);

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
      if (next === 'mainnet-beta' && resolveActiveEngine('mainnet-beta', import.meta.env) === ENGINE_MODES.JUPITER_PERPS && !isJupiterSupportedMarket(activeMarket)) {
        setActiveMarketId('SOL-PERP');
      }
      if (next === 'mainnet-beta' && wallet.isConnected && wallet.type === 'local-devnet') {
        setWallet({ isConnected: false, address: '', name: '', type: '', signer: null });
        setSessionKey((s) => ({ ...s, active: false, signer: null }));
        setIsDelegatedEr(false);
        pushToast(
          'Mainnet · Live Activated',
          'Ephemeral Devnet signer cleared — connect Solflare, Phantom, or Backpack to trade real funds.',
          'info'
        );
        return;
      }
      pushToast(
        next === 'mainnet-beta' ? 'Mainnet · Live' : 'Devnet · Beta (Katz Slab)',
        next === 'mainnet-beta'
          ? 'Connected to Solana Mainnet-Beta perpetual liquidity.'
          : 'Switched to Katz native Pinocchio Slab & MagicBlock ER sandbox.',
        'success'
      );
    },
    [cluster, activeMarket, wallet.isConnected, wallet.type, pushToast]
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

  // Multi-collateral valuation & portfolio margin metrics (separated cleanly: Mainnet wallet vs Devnet demo)
  const solPx = Number(prices['SOL-PERP']?.price || 0);
  const jitoPx = solPx * 1.08;
  const effectiveCollateral = isMainnetLive
    ? { usdc: mainnetBalances.usdc, sol: mainnetBalances.sol, jitosol: mainnetBalances.jitosol }
    : collateral;

  const collateralValuation = useMemo(
    () => evaluateCollateral(effectiveCollateral, { solPrice: solPx, jitosolPrice: jitoPx }),
    [effectiveCollateral, solPx, jitoPx]
  );

  const livePositions = useMemo(() => {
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
  }, [isMainnetJupiter, mainnetPositions, positions, markets, prices, activeMarket, collateralValuation.weightedUsd]);

  const portfolioStats = useMemo(() => {
    const unrealizedPnl = livePositions.reduce((s, p) => s + p.unrealizedPnl, 0);
    const totalNotional = livePositions.reduce((s, p) => s + p.notionalUsd, 0);
    const totalMarginUsed = livePositions.reduce((s, p) => s + p.marginUsed, 0);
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
  }, [livePositions, collateralValuation, markets, isMainnetLive]);

  const activeMarketLeverage = useMemo(() => {
    const saved = leverageByMarket[activeMarket.id];
    return {
      leverage: saved?.leverage || Math.min(10, activeMarket.maxLeverage),
      isCross: saved?.isCross !== undefined ? saved.isCross : true
    };
  }, [leverageByMarket, activeMarket]);

  const updateMarketLeverage = useCallback((marketId, leverage, isCross = true) => {
    setLeverageByMarket((prev) => ({
      ...prev,
      [marketId]: { leverage, isCross }
    }));
  }, []);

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
    setWallet({ isConnected: false, address: '', name: '', type: '', signer: null });
    setSessionKey((s) => ({ ...s, active: false, signer: null }));
    setIsDelegatedEr(false);
    pushToast('Wallet Disconnected', '');
  }, [pushToast]);

  const executeInstructionWithMode = useCallback(
    async ({ ix = null, ixs = null, cu, useEr = false, signerOverride = null }) => {
      const instructions = ixs || (ix ? [ix] : []);
      if (isLiveDeployedProgram(clusterConfig.katzCoreProgramId) && wallet.isConnected) {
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
    [clusterConfig.katzCoreProgramId, wallet, networkStats.priorityMicroLamports, networkStats.rttMs]
  );

  // Live On-Chain State Hydration (MarketSlabs + MarginAccount) when deployed Program ID is active
  const refreshOnChainState = useCallback(async () => {
    const live = isLiveDeployedProgram(clusterConfig.katzCoreProgramId);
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
        const [marginPda] = await deriveMarginAccountPda(clusterConfig.katzCoreProgramId, wallet.address);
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
  }, [clusterConfig.katzCoreProgramId, markets, wallet.isConnected, wallet.address, networkStats.slot]);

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
      const actionUrl = `${origin}/api/actions/trade?${qs.toString()}`;
      const blinkUrl = `https://dial.to/?action=solana-action:${encodeURIComponent(actionUrl)}`;
      try {
        await navigator.clipboard.writeText(blinkUrl);
        pushToast('Copy-Trade Blink Copied', `${side} ${pos.pair} ($${sizeUsd} @ ${pos.leverage}x)`, 'success');
      } catch {
        pushToast('Copy-Trade Blink Ready', actionUrl, 'info');
      }
    },
    [wallet.address, pushToast]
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
          clusterConfig.katzCoreProgramId,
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
      const [marginPda] = await deriveMarginAccountPda(clusterConfig.katzCoreProgramId, wallet.address);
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
  }, [wallet, isDelegatedEr, clusterConfig.katzCoreProgramId, networkStats.slot, executeInstructionWithMode, pushToast]);

  // Devnet Collateral Faucet / Deposit / Withdraw
  const depositCollateral = useCallback(
    async (assetSymbol, amount) => {
      const cleanAmt = Number(amount || 0);
      if (cleanAmt <= 0) return false;
      const key = assetSymbol === 'SOL' ? 'sol' : assetSymbol === 'jitoSOL' ? 'jitosol' : 'usdc';
      const assetKind = key === 'usdc' ? 0 : key === 'sol' ? 1 : 2;
      try {
        if (wallet.isConnected) {
          const live = isLiveDeployedProgram(clusterConfig.katzCoreProgramId);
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
    [wallet, activeMarket.marketId, networkStats.slot, executeInstructionWithMode, pushToast]
  );

  const withdrawCollateral = useCallback(
    async (assetSymbol, amount) => {
      const cleanAmt = Number(amount || 0);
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
    [collateral, wallet, activeMarket.marketId, networkStats.slot, executeInstructionWithMode, pushToast]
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

      if (isMainnetJupiter) {
        if (wallet.type !== 'extension') {
          pushToast('Mainnet Wallet Required', 'Connect Solflare, Phantom, or Backpack to trade Mainnet.', 'error');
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
          let txRes = null;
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
              txRes = j;
            }
          }
          if (!txRes) {
            txRes = await buildJupiterIncreaseTx({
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
          }

          const sent = await signAndSendSerializedBase64WithWallet({
            wallet,
            transport: transportRef.current,
            serializedTxBase64: txRes.serializedTxBase64
          });

          setExecutionLog((prev) => [
            {
              id: sent.signature,
              instruction: 'OpenMainnetPosition',
              market: market.pair,
              side: isLong ? 'LONG' : 'SHORT',
              lane: 'Katz Mainnet',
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
          pushToast(
            `Mainnet ${isLong ? 'Long' : 'Short'} Submitted`,
            `${cleanSize} ${market.symbol} (${lev}x) — waiting for Solana Mainnet confirmation...`,
            'info'
          );
          trackMainnetConfirmation(sent.signature, isLong ? 'Long' : 'Short');
          return true;
        } catch (err) {
          pushToast('Mainnet Order Failed', err?.message || 'Transaction rejected', 'error');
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
      isMainnetJupiter,
      mainnetBalances.fetchedAt,
      mainnetBalances.sol,
      mainnetBalances.usdc,
      refreshMainnetState,
      trackMainnetConfirmation,
      shouldTryApi,
      markApiDown,
      solPx,
      pushToast
    ]
  );

  const cancelOrder = useCallback(
    async (order) => {
      if (!order) return;
      const m = markets.find((mk) => mk.id === order.marketId) || activeMarket;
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
    [markets, activeMarket, wallet, sessionKey, executionLane, isDelegatedEr, networkStats.slot, executeInstructionWithMode, pushToast]
  );

  const cancelAllOrders = useCallback(async () => {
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
  }, [wallet, openOrders.length, sessionKey, activeMarket, executionLane, isDelegatedEr, networkStats.slot, executeInstructionWithMode, pushToast]);

  const closePosition = useCallback(
    async (pos) => {
      if (!pos) return false;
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
              lane: 'Katz Mainnet',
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
        sizeBase: pos.sizeBase,
        leverage: pos.leverage,
        isCross: pos.isCross,
        reduceOnly: true
      });
    },
    [isMainnetJupiter, wallet, networkStats.slot, pushToast, refreshMainnetState, trackMainnetConfirmation, shouldTryApi, markApiDown, placeOrder]
  );

  const updatePositionTpsl = useCallback((marketId, tpPrice, slPrice) => {
    setPositions((prev) =>
      prev.map((p) =>
        p.marketId === marketId ? { ...p, tpPrice: Number(tpPrice || 0), slPrice: Number(slPrice || 0) } : p
      )
    );
    pushToast('TP / SL Updated', `${marketId}`, 'success');
  }, [pushToast]);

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

  const value = {
    cluster,
    setCluster: switchClusterMode,
    switchClusterMode,
    clusterConfig,
    apiAvailable,
    activeEngine,
    isMainnetLive,
    isMainnetJupiter,
    jupiterPoolInfo,
    mainnetBalances,
    refreshMainnetState,
    rpcOverrides,
    setRpcOverrides,
    activeView,
    setActiveView,
    theme,
    toggleTheme: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')),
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
    openOrders: isMainnetJupiter ? [] : openOrders,
    tradeHistory: isMainnetJupiter ? mainnetTradeHistory : tradeHistory,
    fundingHistory,
    executionLog,
    activeMarketLeverage,
    updateMarketLeverage,
    placeOrder,
    cancelOrder,
    cancelAllOrders,
    closePosition,
    updatePositionTpsl,
    deploySlabMarket,
    isConnectModalOpen,
    setIsConnectModalOpen,
    isDepositModalOpen,
    setIsDepositModalOpen,
    depositModalTab,
    openDepositModal: (tab = 'deposit') => {
      setDepositModalTab(tab);
      setIsDepositModalOpen(true);
    },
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
    transport: transportRef.current
  };

  return <KatzContext.Provider value={value}>{children}</KatzContext.Provider>;
}

export function useKatz() {
  const ctx = useContext(KatzContext);
  if (!ctx) throw new Error('useKatz must be used inside KatzProvider');
  return ctx;
}

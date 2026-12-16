import {
  bytesToBase58,
  compileTransaction,
  generateKeyPairSigner,
  getBase64EncodedWireTransaction,
  getSolscanTxUrl,
  getTransactionEncoder,
  resolvePriorityExecutionConfig,
  signTransaction
} from '@bitmae/sdk';

export function bytesToBase64(bytes) {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(String(b64 || '').trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

const standardWallets = new Map();
const walletChangeListeners = new Set();
let standardDiscoveryBound = false;

const KNOWN_WALLET_META = {
  solflare: {
    name: 'Solflare',
    icon: '/wallets/solflare.svg',
    note: 'Primary Solana Wallet',
    installUrl: 'https://solflare.com'
  },
  phantom: {
    name: 'Phantom',
    icon: '/wallets/phantom.svg',
    note: 'Solana Wallet',
    installUrl: 'https://phantom.app'
  },
  backpack: {
    name: 'Backpack',
    icon: '/wallets/backpack.png',
    note: 'xNFT Wallet',
    installUrl: 'https://backpack.app'
  },
  coinbase: {
    name: 'Coinbase Wallet',
    icon: '/wallets/coinbase.svg',
    note: 'Solana Wallet',
    installUrl: 'https://www.coinbase.com/wallet'
  },
  trust: {
    name: 'Trust Wallet',
    icon: '/wallets/trust.svg',
    note: 'Multi-Chain Wallet',
    installUrl: 'https://trustwallet.com'
  },
  okx: {
    name: 'OKX Wallet',
    icon: '/wallets/okx.png',
    note: 'Web3 Wallet',
    installUrl: 'https://www.okx.com/web3'
  },
  glow: {
    name: 'Glow',
    icon: '/wallets/glow.png',
    note: 'Solana Wallet',
    installUrl: 'https://glow.app'
  },
  nightly: {
    name: 'Nightly',
    icon: '/wallets/nightly.svg',
    note: 'Solana Wallet',
    installUrl: 'https://nightly.app'
  }
};

const PRIORITY_ORDER = ['solflare', 'phantom', 'backpack', 'coinbase', 'trust', 'okx', 'glow', 'nightly'];
const SUGGESTED_UNINSTALLED = ['solflare', 'phantom', 'backpack', 'coinbase', 'trust', 'okx'];

function normalizeWalletKey(nameOrId = '') {
  const raw = String(nameOrId || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.includes('solflare')) return 'solflare';
  if (raw.includes('phantom')) return 'phantom';
  if (raw.includes('backpack')) return 'backpack';
  if (raw.includes('coinbase')) return 'coinbase';
  if (raw.includes('trust')) return 'trust';
  if (raw.includes('okx')) return 'okx';
  if (raw.includes('glow')) return 'glow';
  if (raw.includes('nightly')) return 'nightly';
  return raw.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || raw;
}

function notifyWalletListeners() {
  for (const fn of walletChangeListeners) {
    try {
      fn();
    } catch {
      // ignore subscriber failure
    }
  }
}

function registerStandardWallet(wallet) {
  if (!wallet?.name || !wallet?.features) return;
  const hasSolana = Object.keys(wallet.features).some((k) => k.startsWith('solana:'));
  if (hasSolana) {
    standardWallets.set(normalizeWalletKey(wallet.name), wallet);
    notifyWalletListeners();
  }
}

function ensureWalletStandardDiscovery() {
  if (typeof window === 'undefined' || standardDiscoveryBound) return;
  standardDiscoveryBound = true;
  const api = {
    register(...wallets) {
      for (const w of wallets) {
        if (typeof w === 'function') {
          try {
            w({ register: (...inner) => inner.forEach(registerStandardWallet) });
          } catch {
            // ignore faulty extension registration
          }
        } else {
          registerStandardWallet(w);
        }
      }
      return () => {};
    }
  };
  try {
    window.addEventListener('wallet-standard:register-wallet', (event) => {
      if (typeof event?.detail === 'function') {
        event.detail(api);
      } else if (event?.detail) {
        registerStandardWallet(event.detail);
      }
    });
    window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: api }));
  } catch {
    // Non-browser environment
  }
}

export function subscribeSolanaWallets(listener) {
  if (typeof window === 'undefined' || typeof listener !== 'function') return () => {};
  ensureWalletStandardDiscovery();
  walletChangeListeners.add(listener);
  return () => {
    walletChangeListeners.delete(listener);
  };
}

function findMatchingStandardWallet(nameOrId) {
  ensureWalletStandardDiscovery();
  const key = normalizeWalletKey(nameOrId);
  if (!key) return null;
  if (standardWallets.has(key)) return standardWallets.get(key);
  for (const [k, w] of standardWallets.entries()) {
    if (k.includes(key) || key.includes(k)) return w;
  }
  return null;
}

function detectLegacyProviders() {
  const map = new Map();
  if (window.solflare?.isSolflare) map.set('solflare', window.solflare);
  if (window.phantom?.solana?.isPhantom) map.set('phantom', window.phantom.solana);
  const backpack = window.backpack?.isBackpack ? window.backpack : window.xnft?.solana || null;
  if (backpack) map.set('backpack', backpack);
  if (window.coinbaseSolana) map.set('coinbase', window.coinbaseSolana);
  if (window.trustwallet?.solana) map.set('trust', window.trustwallet.solana);
  if (window.okxwallet?.solana) map.set('okx', window.okxwallet.solana);
  if (window.glow) map.set('glow', window.glow);
  if (window.nightly?.solana) map.set('nightly', window.nightly.solana);
  if (window.solana?.isBraveWallet) map.set('brave', window.solana);
  return map;
}

/**
 * Discovers all installed Solana Wallet Standard & legacy extension providers,
 * using extension-injected icons first and verified brand logos as fallback.
 */
export function discoverSolanaWallets() {
  if (typeof window === 'undefined') return [];
  ensureWalletStandardDiscovery();
  const legacyMap = detectLegacyProviders();
  const byKey = new Map();

  for (const [key, stdWallet] of standardWallets.entries()) {
    const meta = KNOWN_WALLET_META[key];
    const provider = legacyMap.get(key) || null;
    byKey.set(key, {
      id: key,
      name: stdWallet.name || meta?.name || key,
      icon: stdWallet.icon || provider?.icon || meta?.icon || '',
      installed: true,
      provider,
      standardWallet: stdWallet,
      note: meta?.note || 'Wallet Standard',
      installUrl: meta?.installUrl || ''
    });
  }

  for (const [key, provider] of legacyMap.entries()) {
    if (byKey.has(key)) continue;
    const meta = KNOWN_WALLET_META[key];
    const stdWallet = findMatchingStandardWallet(key);
    byKey.set(key, {
      id: key,
      name: meta?.name || key.charAt(0).toUpperCase() + key.slice(1),
      icon: stdWallet?.icon || provider?.icon || meta?.icon || '',
      installed: true,
      provider,
      standardWallet: stdWallet,
      note: meta?.note || 'Browser Extension',
      installUrl: meta?.installUrl || ''
    });
  }

  for (const key of SUGGESTED_UNINSTALLED) {
    if (byKey.has(key)) continue;
    const meta = KNOWN_WALLET_META[key];
    byKey.set(key, {
      id: key,
      name: meta.name,
      icon: meta.icon,
      installed: false,
      provider: null,
      standardWallet: null,
      note: meta.note,
      installUrl: meta.installUrl
    });
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.installed !== b.installed) return a.installed ? -1 : 1;
    const ia = PRIORITY_ORDER.indexOf(a.id);
    const ib = PRIORITY_ORDER.indexOf(b.id);
    if (ia !== -1 || ib !== -1) {
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    }
    return a.name.localeCompare(b.name);
  });
}

export async function connectExtensionWallet(walletEntry) {
  if (!walletEntry?.provider && !walletEntry?.standardWallet) {
    throw new Error(`${walletEntry?.name || 'Wallet'} extension not detected in browser.`);
  }
  const stdWallet = walletEntry.standardWallet || findMatchingStandardWallet(walletEntry.name || walletEntry.id);
  let pubkey = '';
  let standardAccount = null;

  if (walletEntry.provider) {
    const resp = await walletEntry.provider.connect();
    pubkey =
      resp?.publicKey?.toBase58?.() ||
      walletEntry.provider.publicKey?.toBase58?.() ||
      String(resp?.publicKey || '');
    standardAccount = stdWallet?.accounts?.find((a) => a.address === pubkey) || stdWallet?.accounts?.[0] || null;
  } else if (stdWallet?.features?.['standard:connect']) {
    const res = await stdWallet.features['standard:connect'].connect();
    standardAccount = res?.accounts?.[0] || stdWallet?.accounts?.[0] || null;
    pubkey = standardAccount?.address || '';
  }

  if (!pubkey) throw new Error('Wallet rejected connection.');
  return {
    type: 'extension',
    id: walletEntry.id,
    name: walletEntry.name,
    icon: walletEntry.icon || stdWallet?.icon || '',
    address: pubkey,
    provider: walletEntry.provider || null,
    standardWallet: stdWallet || null,
    standardAccount
  };
}

/**
 * Creates a real cryptographic Ed25519 local Devnet signer via @solana/kit WebCrypto,
 * allowing judges without browser wallet extensions to sign real Solana instructions.
 */
export async function createLocalDevnetWallet() {
  const signer = await generateKeyPairSigner();
  return {
    type: 'local-devnet',
    id: 'local-ed25519',
    name: 'Devnet Ephemeral Keypair',
    address: signer.address,
    signer
  };
}

/**
 * Generates an on-device trade-only Ed25519 SessionKey delegate via @solana/kit.
 */
export async function createTradeSessionSigner() {
  const signer = await generateKeyPairSigner();
  return {
    address: signer.address,
    signer
  };
}

/**
 * Registers a real WebAuthn P-256 (secp256r1) Passkey or derives deterministic compressed
 * P-256 bytes if WebAuthn hardware is unavailable in headless environments.
 */
export async function createPasskeySecp256r1Credential() {
  if (typeof window !== 'undefined' && window.PublicKeyCredential && navigator?.credentials?.create) {
    try {
      const challenge = crypto.getRandomValues(new Uint8Array(32));
      const userId = crypto.getRandomValues(new Uint8Array(16));
      const cred = await navigator.credentials.create({
        publicKey: {
          challenge,
          rp: { name: 'Bitmae Perps Protocol' },
          user: { id: userId, name: 'bitmae-trader', displayName: 'Bitmae Trader' },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }], // ES256 (secp256r1)
          authenticatorSelection: { userVerification: 'preferred' },
          timeout: 30_000
        }
      });
      const spki = cred?.response?.getPublicKey?.();
      if (spki) {
        const raw = new Uint8Array(spki);
        if (raw.length >= 65 && raw[raw.length - 65] === 0x04) {
          const x = raw.subarray(raw.length - 64, raw.length - 32);
          const yLast = raw[raw.length - 1];
          const compressed = new Uint8Array(33);
          compressed[0] = (yLast & 1) === 0 ? 0x02 : 0x03;
          compressed.set(x, 1);
          return { mode: 'webauthn-secp256r1', compressed, label: bytesToBase58(compressed).slice(0, 12) };
        }
      }
    } catch {
      // User cancelled or headless test browser — fall back to WebCrypto P-256 keygen
    }
  }

  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const compressed = new Uint8Array(33);
  compressed[0] = (rawPub[64] & 1) === 0 ? 0x02 : 0x03;
  compressed.set(rawPub.subarray(1, 33), 1);
  return { mode: 'webcrypto-secp256r1', compressed, label: bytesToBase58(compressed).slice(0, 12) };
}

/**
 * Generates deterministic base58 instruction digest when running in Local Pinocchio Dry-Run mode.
 */
export async function computeInstructionDigestBase58(bytes) {
  const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
  const full = new Uint8Array(64);
  full.set(new Uint8Array(hashBuf), 0);
  full.set(new Uint8Array(hashBuf), 32);
  return bytesToBase58(full).slice(0, 88);
}

async function dispatchExtensionWireTx({
  wallet,
  transport,
  wireBytes,
  sendFn,
  clusterMode,
  useEr = false,
  confirmAndRebroadcast = true
}) {
  const chain = transport?.config?.isMainnet ? 'solana:mainnet' : 'solana:devnet';
  const stdWallet = wallet.standardWallet || findMatchingStandardWallet(wallet.name || wallet.id);
  const stdAccount =
    wallet.standardAccount ||
    stdWallet?.accounts?.find((a) => a.address === wallet.address) ||
    stdWallet?.accounts?.[0] ||
    null;

  if (stdWallet?.features?.['solana:signTransaction'] && stdAccount) {
    const out = await stdWallet.features['solana:signTransaction'].signTransaction({
      transaction: wireBytes,
      account: stdAccount,
      chain
    });
    const first = Array.isArray(out) ? out[0] : out;
    const rawSigned = first?.signedTransaction ? new Uint8Array(first.signedTransaction) : wireBytes;
    const sent = await sendFn(bytesToBase64(rawSigned));
    return { ...sent, mode: clusterMode };
  }

  const confirmDirectSend = async (signature, t0) => {
    if (confirmAndRebroadcast && signature && transport?.confirmSignature) {
      const conf = await transport.confirmSignature(signature, { timeoutMs: 28_000, useEr });
      if (conf?.err) {
        throw new Error(`Transaction failed on-chain: ${JSON.stringify(conf.err)}`);
      }
      if (conf?.timedOut) {
        const expErr = new Error('Transaction blockhash expired before confirmation.');
        expErr.code = 'BLOCKHASH_EXPIRED';
        expErr.signature = signature;
        throw expErr;
      }
    }
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      signature,
      lane: useEr ? 'MagicBlock ER' : transport.config.writeProvider,
      latencyMs: Math.max(1, Math.round(t1 - t0)),
      explorerUrl: getSolscanTxUrl(signature, transport.config.id),
      mode: clusterMode
    };
  };

  if (stdWallet?.features?.['solana:signAndSendTransaction'] && stdAccount) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const out = await stdWallet.features['solana:signAndSendTransaction'].signAndSendTransaction({
      transaction: wireBytes,
      account: stdAccount,
      chain
    });
    const first = Array.isArray(out) ? out[0] : out;
    const sigBytes = first?.signature;
    const signature = typeof sigBytes === 'string'
      ? sigBytes
      : sigBytes
        ? bytesToBase58(new Uint8Array(sigBytes))
        : '';
    return confirmDirectSend(signature, t0);
  }

  const provider = wallet.provider;
  if (provider && (typeof provider.signTransaction === 'function' || typeof provider.signAndSendTransaction === 'function')) {
    const { VersionedTransaction } = await import('@solana/web3.js');
    const vtx = VersionedTransaction.deserialize(wireBytes);

    if (typeof provider.signTransaction === 'function') {
      const signed = await provider.signTransaction(vtx);
      const rawBytes = signed?.serialize ? new Uint8Array(signed.serialize()) : new Uint8Array(signed);
      const sent = await sendFn(bytesToBase64(rawBytes));
      return { ...sent, mode: clusterMode };
    }

    if (typeof provider.signAndSendTransaction === 'function') {
      const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const out = await provider.signAndSendTransaction(vtx);
      const signature = out?.signature || String(out || '');
      return confirmDirectSend(signature, t0);
    }
  }

  return null;
}

/**
 * Signs and broadcasts a real Solana transaction via @solana/kit + Helius / MagicBlock ER
 * with optional Jito/Helius Sender tip, rebroadcast-until-blockheight, and fresh-blockhash retries.
 */
export async function signAndSendWithWallet({
  wallet,
  transport,
  instructions,
  feePayer = null,
  computeUnitLimit = 45_000,
  microLamports = 1_500,
  useEr = false,
  priorityTier = 'High',
  useJitoTip = false,
  maxBlockhashRetries = 1,
  confirmAndRebroadcast = true,
  onRetry = null
}) {
  const clusterMode = useEr
    ? 'Confirmed ER Tx'
    : transport.config.isMainnet
      ? 'Confirmed Mainnet Tx'
      : 'Confirmed Devnet Tx';
  const maxRetries = Math.max(0, Number(maxBlockhashRetries || 0));

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const bump = attempt > 0;
    const priorityCfg = resolvePriorityExecutionConfig(priorityTier, { bump });
    const tipLamports = useJitoTip && transport.config.isMainnet && !useEr ? priorityCfg.heliusTipLamports : 0;
    const swqosOnly = Boolean(priorityCfg.swqosOnly);

    let baseMicroLamports = Number(microLamports || 0);
    if (!(baseMicroLamports > 0) && transport?.getPriorityFeeEstimate) {
      try {
        const acctKeys = (instructions || [])
          .flatMap((ix) => (ix?.accounts || []).filter((a) => a?.address).slice(0, 3).map((a) => String(a.address)))
          .slice(0, 6);
        const est = await transport.getPriorityFeeEstimate(acctKeys, bump ? 'VeryHigh' : priorityTier);
        baseMicroLamports = Number(est?.microLamports || 1_500);
      } catch {
        baseMicroLamports = 1_500;
      }
    }
    const effectiveMicroLamports = bump
      ? Math.round(Math.max(1_500, baseMicroLamports) * Math.pow(1.5, attempt))
      : Math.max(500, Math.round(baseMicroLamports || 1_500));

    const latestBlockhash = await transport.fetchLatestBlockhash(useEr);
    const txMessage = await transport.buildTransactionMessage({
      feePayer: feePayer || wallet.address,
      instructions,
      computeUnitLimit,
      microLamports: effectiveMicroLamports,
      blockhash: latestBlockhash,
      useEr,
      tipLamports
    });
    const compiled = compileTransaction(txMessage);
    const lastValidBlockHeight =
      latestBlockhash?.lastValidBlockHeight != null ? Number(latestBlockhash.lastValidBlockHeight) : null;

    const sendOpts = {
      useEr,
      lastValidBlockHeight,
      skipPreflight: Boolean(useEr || useJitoTip),
      useSender: Boolean(tipLamports >= 5_000),
      useJito: false,
      swqosOnly
    };
    const sendFn = (wireBase64) =>
      confirmAndRebroadcast
        ? transport.sendAndConfirmWithRebroadcast(wireBase64, sendOpts)
        : transport.sendSignedTransactionBase64(wireBase64, sendOpts);

    try {
      if (wallet.type === 'local-devnet' && wallet.signer?.keyPair) {
        const signedTx = await signTransaction([wallet.signer.keyPair], compiled);
        const wireBase64 = getBase64EncodedWireTransaction(signedTx);
        const sent = await sendFn(wireBase64);
        return { ...sent, mode: clusterMode };
      }

      if (wallet.type === 'extension' && (wallet.provider || wallet.standardWallet)) {
        const wireBytes = new Uint8Array(getTransactionEncoder().encode(compiled));
        const res = await dispatchExtensionWireTx({
          wallet,
          transport,
          wireBytes,
          sendFn,
          clusterMode,
          useEr,
          confirmAndRebroadcast
        });
        if (res) return res;
      }

      throw new Error('Connected wallet does not expose a compatible Solana transaction signer.');
    } catch (err) {
      if (err?.code === 'BLOCKHASH_EXPIRED' && attempt < maxRetries) {
        onRetry?.(attempt + 1);
        continue;
      }
      throw err;
    }
  }
}

/**
 * Signs and broadcasts a pre-serialized unsigned Solana transaction (legacy or v0 with ALTs),
 * supporting rebroadcast confirmation and fresh-transaction rebuild retries on blockhash expiry.
 */
export async function signAndSendSerializedBase64WithWallet({
  wallet,
  transport,
  serializedTxBase64,
  lastValidBlockHeight = null,
  useJito = false,
  useSender = false,
  confirmAndRebroadcast = true,
  rebuildTx = null,
  maxBlockhashRetries = 1,
  onRetry = null
}) {
  if (!wallet || wallet.type !== 'extension') {
    throw new Error('Connect a Solana wallet extension for Mainnet trading.');
  }

  let currentTxBase64 = serializedTxBase64;
  let currentLastValidHeight = lastValidBlockHeight;
  let currentUseJito = Boolean(useJito);
  let currentUseSender = Boolean(useSender);
  const clusterMode = transport?.config?.isMainnet ? 'Confirmed Mainnet Tx' : 'Confirmed Devnet Tx';
  const maxRetries = Math.max(0, Number(maxBlockhashRetries || 0));

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (!currentTxBase64) {
      throw new Error('Missing serialized transaction payload from execution router.');
    }
    const wireBytes = base64ToBytes(currentTxBase64);
    const sendOpts = {
      useEr: false,
      lastValidBlockHeight: currentLastValidHeight,
      skipPreflight: Boolean(currentUseJito || currentUseSender),
      useSender: currentUseSender,
      useJito: currentUseJito,
      swqosOnly: false
    };
    const sendFn = (wireBase64) =>
      confirmAndRebroadcast
        ? transport.sendAndConfirmWithRebroadcast(wireBase64, sendOpts)
        : transport.sendSignedTransactionBase64(wireBase64, sendOpts);

    try {
      const res = await dispatchExtensionWireTx({
        wallet,
        transport,
        wireBytes,
        sendFn,
        clusterMode,
        useEr: false,
        confirmAndRebroadcast
      });
      if (res) return res;
      throw new Error('Connected wallet does not support Wallet Standard v0 transaction signing.');
    } catch (err) {
      if (err?.code === 'BLOCKHASH_EXPIRED' && typeof rebuildTx === 'function' && attempt < maxRetries) {
        onRetry?.(attempt + 1);
        const rebuilt = await rebuildTx({ attempt: attempt + 1, bumpPriority: true });
        currentTxBase64 = rebuilt?.swapTransaction || rebuilt?.serializedTxBase64 || rebuilt?.transaction || '';
        currentLastValidHeight = rebuilt?.lastValidBlockHeight ?? null;
        if (rebuilt?.usedJitoTip !== undefined) {
          currentUseJito = Boolean(rebuilt.usedJitoTip);
        }
        continue;
      }
      throw err;
    }
  }
}

/**
 * Signs an arbitrary off-chain UTF-8 message via Wallet Standard (`solana:signMessage`)
 * or legacy browser wallet `signMessage`, returning the detached 64-byte Ed25519 signature.
 */
export async function signOffchainMessageWithWallet(wallet, messageBytes) {
  if (!wallet || wallet.type !== 'extension') {
    throw new Error('Connect a Solana wallet extension to sign.');
  }
  const bytes = messageBytes instanceof Uint8Array
    ? messageBytes
    : new TextEncoder().encode(String(messageBytes || ''));

  const stdWallet = wallet.standardWallet || findMatchingStandardWallet(wallet.name || wallet.id);
  const stdAccount =
    wallet.standardAccount ||
    stdWallet?.accounts?.find((a) => a.address === wallet.address) ||
    stdWallet?.accounts?.[0] ||
    null;

  if (stdWallet?.features?.['solana:signMessage'] && stdAccount) {
    const out = await stdWallet.features['solana:signMessage'].signMessage({
      message: bytes,
      account: stdAccount
    });
    const first = Array.isArray(out) ? out[0] : out;
    const sig = first?.signature || first;
    if (sig instanceof Uint8Array || ArrayBuffer.isView(sig) || Array.isArray(sig)) {
      return new Uint8Array(sig);
    }
  }

  const provider = wallet.provider;
  if (provider && typeof provider.signMessage === 'function') {
    let out;
    try {
      out = await provider.signMessage(bytes, 'utf8');
    } catch {
      out = await provider.signMessage(bytes);
    }
    const sig = out?.signature || out;
    if (sig instanceof Uint8Array || ArrayBuffer.isView(sig) || Array.isArray(sig)) {
      return new Uint8Array(sig);
    }
  }

  throw new Error('Connected wallet does not support Solana message signing (solana:signMessage).');
}

/**
 * Bitmae Dual-Lane Solana Transport Layer (@solana/kit v8.6.0)
 *
 * - Write Lane : Helius Developer RPC (getPriorityFeeEstimate + Staked Connections + Sender)
 * - Read Lane  : OrbitFlare Developer RPC + Auto-resubscribe WebSocket (`slotSubscribe`, `accountSubscribe`)
 * - Session ER : MagicBlock Ephemeral Rollups (~10-50ms delegated execution)
 */

import {
  address,
  getAddressEncoder,
  getAddressFromPublicKey,
  getProgramDerivedAddress
} from '@solana/addresses';
import { getShortU16Encoder } from '@solana/codecs-numbers';
import { getBase64Decoder } from '@solana/codecs-strings';
import { pipe } from '@solana/functional';
import { AccountRole } from '@solana/instructions';
import {
  appendTransactionMessageInstruction,
  compileTransactionMessage,
  createTransactionMessage,
  getCompiledTransactionMessageEncoder,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageComputeUnitPrice,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash
} from '@solana/transaction-messages';
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  HELIUS_SENDER_TIP_ACCOUNTS,
  INSTRUCTIONS_SYSVAR_ID,
  JITO_TIP_ACCOUNTS,
  JITOSOL_PYTH_FEED_ID,
  MAGICBLOCK_DELEGATION_PROGRAM_ID,
  PYTH_PUSH_ORACLE_PROGRAM_ID,
  SOL_PYTH_FEED_ID,
  SPL_TOKEN_PROGRAM_ID,
  SYSTEM_PROGRAM_ID,
  getSolscanTxUrl,
  resolveClusterConfig
} from './clusters.js';
import {
  MARGIN_ACCOUNT_SIZE,
  MARGIN_MAGIC,
  bytesToBase58,
  decodeMarginAccount,
  decodeMarketSlab,
  decodeSessionKey,
  encodeCancelAllOrders,
  encodeCancelOrder,
  encodeDelegateToEphemeral,
  encodeDepositCollateral,
  encodeInitializeMarket,
  encodeInitializeMatcher,
  encodeLiquidate,
  encodePlaceOrder,
  encodeRegisterSessionKey,
  encodeRevokeSessionKey,
  encodeSettleMakerFills,
  encodeUpdateBoundedOracle,
  encodeWithdrawCollateral,
  hexToBytes
} from './codec.js';
import { BITMAE_MARKETS } from './markets.js';

const encoder = new TextEncoder();
const addressEncoder = getAddressEncoder();

export async function deriveMarketSlabPda(coreProgramId, marketId) {
  const idBuf = new Uint8Array(2);
  new DataView(idBuf.buffer).setUint16(0, marketId, true);
  return getProgramDerivedAddress({
    programAddress: address(coreProgramId),
    seeds: [encoder.encode('bitmae-slab'), idBuf]
  });
}

export async function deriveMarginAccountPda(coreProgramId, ownerPubkey) {
  return getProgramDerivedAddress({
    programAddress: address(coreProgramId),
    seeds: [encoder.encode('bitmae-margin'), addressEncoder.encode(address(ownerPubkey))]
  });
}

export async function deriveSessionKeyPda(coreProgramId, ownerPubkey, delegatePubkey) {
  return getProgramDerivedAddress({
    programAddress: address(coreProgramId),
    seeds: [
      encoder.encode('bitmae-session'),
      addressEncoder.encode(address(ownerPubkey)),
      addressEncoder.encode(address(delegatePubkey))
    ]
  });
}

export async function deriveMatcherStatePda(matcherProgramId, slabPubkey) {
  return getProgramDerivedAddress({
    programAddress: address(matcherProgramId),
    seeds: [encoder.encode('bitmae-matcher'), addressEncoder.encode(address(slabPubkey))]
  });
}

export async function deriveAssociatedTokenAddress(ownerPubkey, mintPubkey, tokenProgramId = SPL_TOKEN_PROGRAM_ID) {
  return getProgramDerivedAddress({
    programAddress: address(ASSOCIATED_TOKEN_PROGRAM_ID),
    seeds: [
      addressEncoder.encode(address(ownerPubkey)),
      addressEncoder.encode(address(tokenProgramId)),
      addressEncoder.encode(address(mintPubkey))
    ]
  });
}

export async function derivePythPriceFeedPda(feedIdHex, shardId = 0) {
  const shardBuf = new Uint8Array(2);
  new DataView(shardBuf.buffer).setUint16(0, shardId, true);
  return getProgramDerivedAddress({
    programAddress: address(PYTH_PUSH_ORACLE_PROGRAM_ID),
    seeds: [shardBuf, hexToBytes(feedIdHex, 32)]
  });
}

async function postJsonRpc(rpcUrl, method, params = []) {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(
      { jsonrpc: '2.0', id: 'bitmae-rpc', method, params },
      (_, v) => (typeof v === 'bigint' ? Number(v) : v)
    )
  });
  if (!res.ok) {
    throw new Error(`RPC HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json?.error) {
    throw new Error(json.error.message || JSON.stringify(json.error));
  }
  return json?.result;
}

function createFetchRpc(rpcUrl) {
  const call = (method, params) => ({
    send: () => postJsonRpc(rpcUrl, method, params)
  });
  return {
    getSlot: (opts = { commitment: 'confirmed' }) => call('getSlot', [opts]),
    getLatestBlockhash: (opts = { commitment: 'confirmed' }) => ({
      send: async () => {
        const res = await postJsonRpc(rpcUrl, 'getLatestBlockhash', [opts]);
        if (!res?.value) return res;
        return {
          ...res,
          value: {
            ...res.value,
            lastValidBlockHeight: BigInt(res.value.lastValidBlockHeight ?? 0)
          }
        };
      }
    }),
    getRecentPrioritizationFees: (keys = []) =>
      call('getRecentPrioritizationFees', [keys.map((k) => String(k))]),
    getAccountInfo: (acct, opts = { encoding: 'base64' }) =>
      call('getAccountInfo', [String(acct), opts]),
    getMultipleAccounts: (accts = [], opts = { encoding: 'base64', commitment: 'confirmed' }) =>
      call('getMultipleAccounts', [accts.map((a) => String(a)), opts]),
    getProgramAccounts: (programId, opts = { encoding: 'base64', commitment: 'confirmed' }) =>
      call('getProgramAccounts', [String(programId), opts]),
    getSignatureStatuses: (signatures = [], opts = { searchTransactionHistory: true }) =>
      call('getSignatureStatuses', [signatures.map((s) => String(s)), opts]),
    getBlockHeight: (opts = { commitment: 'confirmed' }) => call('getBlockHeight', [opts])
  };
}

export function pickJitoTipAccount(rand = Math.random) {
  const idx = Math.floor(Math.max(0, Math.min(0.999999, Number(rand()))) * JITO_TIP_ACCOUNTS.length);
  return JITO_TIP_ACCOUNTS[idx] || JITO_TIP_ACCOUNTS[0];
}

export function pickHeliusTipAccount(rand = Math.random) {
  const idx = Math.floor(Math.max(0, Math.min(0.999999, Number(rand()))) * HELIUS_SENDER_TIP_ACCOUNTS.length);
  return HELIUS_SENDER_TIP_ACCOUNTS[idx] || HELIUS_SENDER_TIP_ACCOUNTS[0];
}

export function buildSolTipIx({ payer, tipAccount = '', lamports }) {
  const cleanLamports = Math.max(1, Math.round(Number(lamports || 0)));
  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, 2, true); // SystemProgram::Transfer
  view.setBigUint64(4, BigInt(cleanLamports), true);
  return {
    programAddress: address(SYSTEM_PROGRAM_ID),
    accounts: [
      { address: address(payer), role: AccountRole.WRITABLE_SIGNER },
      { address: address(tipAccount || pickHeliusTipAccount()), role: AccountRole.WRITABLE }
    ],
    data
  };
}

export class BitmaeTransport {
  constructor(cluster = 'devnet', overrides = {}) {
    this.updateConfig(cluster, overrides);
  }

  updateConfig(cluster = 'devnet', overrides = {}) {
    this.config = resolveClusterConfig(cluster, overrides);
    this.readRpc = createFetchRpc(this.config.readRpcUrl);
    this.writeRpc = createFetchRpc(this.config.writeRpcUrl);
    this.erRpc = createFetchRpc(this.config.magicblockErRpcUrl);
    return this.config;
  }

  async createLocalSessionSigner() {
    const keyPair = await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify']);
    const pubkeyAddress = await getAddressFromPublicKey(keyPair.publicKey);
    return { address: pubkeyAddress, keyPair };
  }

  /**
   * Read Lane (OrbitFlare preferred): measures real JSON-RPC RTT & fetches current slot.
   */
  async fetchSlotAndRtt() {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const slot = await this.readRpc.getSlot({ commitment: 'confirmed' }).send();
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      slot: Number(slot),
      rttMs: Math.max(1, Math.round(t1 - t0)),
      provider: this.config.readProvider
    };
  }

  async fetchLatestBlockhash(useEr = false) {
    const rpc = useEr ? this.erRpc : this.writeRpc;
    const { value } = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
    return value;
  }

  /**
   * Write Lane (Helius `getPriorityFeeEstimate` scoped to writable PDAs, with standard RPC fallback).
   */
  async getPriorityFeeEstimate(accountKeys = [], priorityLevel = 'Medium') {
    const priorityEndpoint =
      this.config.heliusRpcUrl ||
      (String(this.config.writeRpcUrl || '').includes('/api/rpc') ? this.config.writeRpcUrl : '');
    if (priorityEndpoint) {
      try {
        const res = await fetch(priorityEndpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 'bitmae-fee',
            method: 'getPriorityFeeEstimate',
            params: [
              {
                accountKeys,
                options: { priorityLevel, recommended: true }
              }
            ]
          })
        });
        if (res.ok) {
          const json = await res.json();
          const est = Number(json?.result?.priorityFeeEstimate);
          if (Number.isFinite(est) && est > 0) {
            return { microLamports: Math.round(est), source: 'Helius PriorityFee API' };
          }
        }
      } catch {
        // fall through to standard RPC fee sampling
      }
    }

    try {
      const res = await this.writeRpc.getRecentPrioritizationFees(accountKeys.map((k) => address(k))).send();
      if (Array.isArray(res) && res.length > 0) {
        const fees = res.map((r) => Number(r.prioritizationFee || 0)).sort((a, b) => a - b);
        const median = fees[Math.floor(fees.length * 0.7)] || 1_000;
        return { microLamports: Math.max(500, median), source: `${this.config.writeProvider} RecentFees` };
      }
    } catch {
      // default safe devnet micro-lamport fee
    }
    return { microLamports: 1_500, source: 'Baseline Priority' };
  }

  async fetchMarketSlab(slabAddress) {
    const info = await this.readRpc.getAccountInfo(address(slabAddress), { encoding: 'base64' }).send();
    if (!info?.value?.data?.[0]) return null;
    const raw = Uint8Array.from(atob(info.value.data[0]), (c) => c.charCodeAt(0));
    return decodeMarketSlab(raw);
  }

  async fetchMarginAccount(marginAddress) {
    const info = await this.readRpc.getAccountInfo(address(marginAddress), { encoding: 'base64' }).send();
    if (!info?.value?.data?.[0]) return null;
    const raw = Uint8Array.from(atob(info.value.data[0]), (c) => c.charCodeAt(0));
    return decodeMarginAccount(raw);
  }

  async fetchSessionKey(sessionAddress) {
    const info = await this.readRpc.getAccountInfo(address(sessionAddress), { encoding: 'base64' }).send();
    if (!info?.value?.data?.[0]) return null;
    const raw = Uint8Array.from(atob(info.value.data[0]), (c) => c.charCodeAt(0));
    return decodeSessionKey(raw);
  }

  /**
   * Batches `getMultipleAccounts` to hydrate all initialized zero-copy MarketSlab PDAs in 1 RPC call.
   */
  async fetchAllMarketSlabs(markets = BITMAE_MARKETS) {
    const derived = await Promise.all(
      markets.map(async (m) => {
        const [pda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, m.marketId);
        return { market: m, address: pda };
      })
    );
    const res = await this.readRpc
      .getMultipleAccounts(
        derived.map((d) => address(d.address)),
        { encoding: 'base64', commitment: 'confirmed' }
      )
      .send();

    const rows = Array.isArray(res?.value) ? res.value : [];
    const decoded = [];
    for (let i = 0; i < derived.length; i++) {
      const b64 = rows[i]?.data?.[0];
      if (!b64) continue;
      try {
        const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        decoded.push({
          market: derived[i].market,
          address: derived[i].address,
          slab: decodeMarketSlab(raw)
        });
      } catch {
        // skip uninitialized or foreign accounts
      }
    }
    return decoded;
  }

  /**
   * Fetches all active MarginAccount PDAs (`BITMMARG`, 664B) for keeper health monitoring.
   */
  async fetchProgramMarginAccounts() {
    const magicB58 = bytesToBase58(encoder.encode(MARGIN_MAGIC));
    const accounts = await this.readRpc
      .getProgramAccounts(address(this.config.bitmaeCoreProgramId), {
        encoding: 'base64',
        commitment: 'confirmed',
        filters: [
          { dataSize: BigInt(MARGIN_ACCOUNT_SIZE) },
          { memcmp: { offset: 0n, bytes: magicB58, encoding: 'base58' } }
        ]
      })
      .send();

    const list = Array.isArray(accounts) ? accounts : accounts?.value || [];
    const decoded = [];
    for (const item of list) {
      const b64 = item?.account?.data?.[0];
      if (!b64) continue;
      try {
        const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        decoded.push({
          address: item.pubkey,
          margin: decodeMarginAccount(raw)
        });
      } catch {
        // skip malformed account
      }
    }
    return decoded;
  }

  /**
   * Builds an unsigned transaction message via @solana/kit v8 pipeline
   * with ComputeBudget CU limit + Helius micro-lamport priority fee.
   */
  async buildTransactionMessage({
    feePayer,
    instructions,
    computeUnitLimit = 45_000,
    microLamports = 1_500,
    blockhash = null,
    useEr = false,
    tipLamports = 0,
    tipAccount = null
  }) {
    const latestBlockhash = blockhash || (await this.fetchLatestBlockhash(useEr));
    let msg = pipe(
      createTransactionMessage({ version: 0 }),
      (m) => setTransactionMessageFeePayer(address(feePayer), m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, m),
      (m) => setTransactionMessageComputeUnitLimit(computeUnitLimit, m),
      (m) => setTransactionMessageComputeUnitPrice(BigInt(Math.max(0, Math.round(microLamports))), m)
    );
    for (const ix of instructions) {
      msg = appendTransactionMessageInstruction(ix, msg);
    }
    if (this.config.isMainnet && !useEr && Number(tipLamports) >= 5_000) {
      const tipIx = buildSolTipIx({
        payer: feePayer,
        tipAccount: tipAccount || pickHeliusTipAccount(),
        lamports: Math.round(Number(tipLamports))
      });
      msg = appendTransactionMessageInstruction(tipIx, msg);
    }
    return msg;
  }

  compileToBase64(txMessage) {
    const compiledMessage = compileTransactionMessage(txMessage);
    const messageBytes = getCompiledTransactionMessageEncoder().encode(compiledMessage);
    const numSigners = compiledMessage.header.numSignerAccounts;
    const sigLenBytes = getShortU16Encoder().encode(numSigners);
    const wireBytes = new Uint8Array(sigLenBytes.length + numSigners * 64 + messageBytes.length);
    wireBytes.set(sigLenBytes, 0);
    wireBytes.set(messageBytes, sigLenBytes.length + numSigners * 64);
    return getBase64Decoder().decode(wireBytes);
  }

  _mintForAsset(assetKind) {
    if (assetKind === 1) return this.config.mints.WSOL;
    if (assetKind === 2) return this.config.mints.JITOSOL;
    return this.config.mints.USDC;
  }

  async buildCreateAtaIdempotentIx({ payer, owner, mint, tokenProgramId = SPL_TOKEN_PROGRAM_ID }) {
    const [ata] = await deriveAssociatedTokenAddress(owner, mint, tokenProgramId);
    return {
      programAddress: address(ASSOCIATED_TOKEN_PROGRAM_ID),
      accounts: [
        { address: address(payer), role: AccountRole.WRITABLE_SIGNER },
        { address: ata, role: AccountRole.WRITABLE },
        { address: address(owner), role: AccountRole.READONLY },
        { address: address(mint), role: AccountRole.READONLY },
        { address: address(SYSTEM_PROGRAM_ID), role: AccountRole.READONLY },
        { address: address(tokenProgramId), role: AccountRole.READONLY }
      ],
      data: new Uint8Array([1]) // CreateIdempotent
    };
  }

  async buildInitializeMarketIx({ authority, market, matcherStateAddress }) {
    const [slabPda, slabBump] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, market.marketId);
    const [matcherPda] = await deriveMatcherStatePda(this.config.bitmaeMatcherProgramId, slabPda);
    const [vaultUsdc] = await deriveAssociatedTokenAddress(slabPda, this.config.mints.USDC);
    const [vaultSol] = await deriveAssociatedTokenAddress(slabPda, this.config.mints.WSOL);
    const [vaultJitosol] = await deriveAssociatedTokenAddress(slabPda, this.config.mints.JITOSOL);

    const data = encodeInitializeMarket({
      marketId: market.marketId,
      marketKind: market.marketKind ?? 0,
      slabBump,
      maxLeverage: market.maxLeverage,
      imrBps: market.imrBps,
      mmrBps: market.mmrBps,
      takerFeeBps: Math.round(market.takerFeeBps),
      makerRebateBps: Math.round(market.makerRebateBps),
      initialPrice: market.initialPrice,
      expiryTs: market.expiryTs ?? 0,
      symbol: market.pair,
      oracleFeedId: market.pythFeedId || '',
      solOracleFeedId: SOL_PYTH_FEED_ID,
      jitosolOracleFeedId: JITOSOL_PYTH_FEED_ID,
      vaultUsdc,
      vaultSol,
      vaultJitosol,
      usdcMint: this.config.mints.USDC,
      solMint: this.config.mints.WSOL,
      jitosolMint: this.config.mints.JITOSOL,
      matcherProgram: this.config.bitmaeMatcherProgramId,
      matcherState: matcherStateAddress || matcherPda
    });

    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts: [
        { address: slabPda, role: AccountRole.WRITABLE },
        { address: address(authority), role: AccountRole.WRITABLE_SIGNER },
        { address: address(SYSTEM_PROGRAM_ID), role: AccountRole.READONLY }
      ],
      data
    };
  }

  async buildInitializeMatcherIx({ authority, marketSlab = null, market }) {
    const resolvedSlab =
      marketSlab || (await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, market.marketId))[0];
    const [matcherPda, matcherBump] = await deriveMatcherStatePda(
      this.config.bitmaeMatcherProgramId,
      resolvedSlab
    );
    return {
      programAddress: address(this.config.bitmaeMatcherProgramId),
      accounts: [
        { address: matcherPda, role: AccountRole.WRITABLE },
        { address: address(authority), role: AccountRole.WRITABLE_SIGNER },
        { address: address(SYSTEM_PROGRAM_ID), role: AccountRole.READONLY }
      ],
      data: encodeInitializeMatcher({
        marketSlab: resolvedSlab,
        baseSpreadBps: market?.baseSpreadBps ?? 4,
        skewKBps: market?.skewKBps ?? 40,
        confMultBps: market?.confMultBps ?? 10_000,
        maxInventoryBase: market?.maxInventoryBase ?? 50_000,
        bump: matcherBump
      })
    };
  }

  async buildInitializeMarketBundleIxs({ authority, market, matcherStateAddress }) {
    const [slabPda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, market.marketId);
    const ataUsdc = await this.buildCreateAtaIdempotentIx({
      payer: authority,
      owner: slabPda,
      mint: this.config.mints.USDC
    });
    const ataSol = await this.buildCreateAtaIdempotentIx({
      payer: authority,
      owner: slabPda,
      mint: this.config.mints.WSOL
    });
    const ataJito = await this.buildCreateAtaIdempotentIx({
      payer: authority,
      owner: slabPda,
      mint: this.config.mints.JITOSOL
    });
    const initIx = await this.buildInitializeMarketIx({ authority, market, matcherStateAddress });
    return [ataUsdc, ataSol, ataJito, initIx];
  }

  async buildInitializeMarketAndMatcherBundleIxs({ authority, market, matcherStateAddress }) {
    const [slabPda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, market.marketId);
    const coreBundle = await this.buildInitializeMarketBundleIxs({
      authority,
      market,
      matcherStateAddress
    });
    const initMatcherIx = await this.buildInitializeMatcherIx({
      authority,
      marketSlab: slabPda,
      market
    });
    return [...coreBundle, initMatcherIx];
  }

  async buildDepositCollateralIx({
    owner,
    marketId = 0,
    assetKind = 0,
    amount,
    tokenProgramId = SPL_TOKEN_PROGRAM_ID,
    userAta = null,
    vaultAta = null,
    solOracleAccount = null,
    jitosolOracleAccount = null
  }) {
    const [slabPda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, marketId);
    const [marginPda, marginBump] = await deriveMarginAccountPda(this.config.bitmaeCoreProgramId, owner);
    const mintAddr = this._mintForAsset(assetKind);
    const [resolvedUserAta] = userAta
      ? [address(userAta)]
      : await deriveAssociatedTokenAddress(owner, mintAddr, tokenProgramId);
    const [resolvedVaultAta] = vaultAta
      ? [address(vaultAta)]
      : await deriveAssociatedTokenAddress(slabPda, mintAddr, tokenProgramId);

    const [solDefaultOracle] = solOracleAccount ? [address(solOracleAccount)] : await derivePythPriceFeedPda(SOL_PYTH_FEED_ID);
    const [jitoDefaultOracle] = jitosolOracleAccount ? [address(jitosolOracleAccount)] : await derivePythPriceFeedPda(JITOSOL_PYTH_FEED_ID);

    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts: [
        { address: slabPda, role: AccountRole.WRITABLE },
        { address: marginPda, role: AccountRole.WRITABLE },
        { address: address(owner), role: AccountRole.READONLY_SIGNER },
        { address: solDefaultOracle, role: AccountRole.READONLY },
        { address: jitoDefaultOracle, role: AccountRole.READONLY },
        { address: address(tokenProgramId), role: AccountRole.READONLY },
        { address: resolvedUserAta, role: AccountRole.WRITABLE },
        { address: resolvedVaultAta, role: AccountRole.WRITABLE },
        { address: address(mintAddr), role: AccountRole.READONLY },
        { address: address(SYSTEM_PROGRAM_ID), role: AccountRole.READONLY }
      ],
      data: encodeDepositCollateral({ assetKind, amount, marginBump })
    };
  }

  async buildDepositBundleIxs({
    owner,
    marketId = 0,
    assetKind = 0,
    amount,
    tokenProgramId = SPL_TOKEN_PROGRAM_ID,
    solOracleAccount = null,
    jitosolOracleAccount = null
  }) {
    const [slabPda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, marketId);
    const mintAddr = this._mintForAsset(assetKind);
    const userAtaIx = await this.buildCreateAtaIdempotentIx({
      payer: owner,
      owner,
      mint: mintAddr,
      tokenProgramId
    });
    const vaultAtaIx = await this.buildCreateAtaIdempotentIx({
      payer: owner,
      owner: slabPda,
      mint: mintAddr,
      tokenProgramId
    });
    const depositIx = await this.buildDepositCollateralIx({
      owner,
      marketId,
      assetKind,
      amount,
      tokenProgramId,
      solOracleAccount,
      jitosolOracleAccount
    });
    return [userAtaIx, vaultAtaIx, depositIx];
  }

  async buildWithdrawCollateralIx({
    owner,
    marketId = 0,
    assetKind = 0,
    amount,
    tokenProgramId = SPL_TOKEN_PROGRAM_ID,
    userAta = null,
    vaultAta = null,
    solOracleAccount = null,
    jitosolOracleAccount = null,
    extraSlabAddresses = []
  }) {
    const [slabPda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, marketId);
    const [marginPda] = await deriveMarginAccountPda(this.config.bitmaeCoreProgramId, owner);
    const mintAddr = this._mintForAsset(assetKind);
    const [resolvedUserAta] = userAta
      ? [address(userAta)]
      : await deriveAssociatedTokenAddress(owner, mintAddr, tokenProgramId);
    const [resolvedVaultAta] = vaultAta
      ? [address(vaultAta)]
      : await deriveAssociatedTokenAddress(slabPda, mintAddr, tokenProgramId);

    const [solDefaultOracle] = solOracleAccount ? [address(solOracleAccount)] : await derivePythPriceFeedPda(SOL_PYTH_FEED_ID);
    const [jitoDefaultOracle] = jitosolOracleAccount ? [address(jitosolOracleAccount)] : await derivePythPriceFeedPda(JITOSOL_PYTH_FEED_ID);

    const accounts = [
      { address: slabPda, role: AccountRole.WRITABLE },
      { address: marginPda, role: AccountRole.WRITABLE },
      { address: address(owner), role: AccountRole.READONLY_SIGNER },
      { address: solDefaultOracle, role: AccountRole.READONLY },
      { address: jitoDefaultOracle, role: AccountRole.READONLY },
      { address: address(tokenProgramId), role: AccountRole.READONLY },
      { address: resolvedVaultAta, role: AccountRole.WRITABLE },
      { address: resolvedUserAta, role: AccountRole.WRITABLE },
      { address: address(mintAddr), role: AccountRole.READONLY }
    ];
    for (const s of extraSlabAddresses) {
      accounts.push({ address: address(s), role: AccountRole.READONLY });
    }

    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts,
      data: encodeWithdrawCollateral({ assetKind, amount })
    };
  }

  async buildRegisterSessionKeyIx({
    owner,
    delegate,
    maxNotionalUsd = 500,
    maxCumulativeNotionalUsd = Number(maxNotionalUsd) * 10,
    maxLeverage = 10,
    allowedMarketsBitmap = 0xffffn,
    ttlSlots = 216_000,
    authMode = 0,
    passkeyPubkey,
    requireOwnerSigner = true
  }) {
    const [marginPda, marginBump] = await deriveMarginAccountPda(this.config.bitmaeCoreProgramId, owner);
    const [sessionPda, sessionBump] = await deriveSessionKeyPda(
      this.config.bitmaeCoreProgramId,
      owner,
      delegate
    );
    const accounts = [
      { address: marginPda, role: AccountRole.WRITABLE },
      { address: sessionPda, role: AccountRole.WRITABLE },
      {
        address: address(owner),
        role: requireOwnerSigner || authMode === 0 ? AccountRole.READONLY_SIGNER : AccountRole.READONLY
      }
    ];
    if (authMode === 1) {
      accounts.push({ address: address(INSTRUCTIONS_SYSVAR_ID), role: AccountRole.READONLY });
    }
    accounts.push({ address: address(SYSTEM_PROGRAM_ID), role: AccountRole.READONLY });

    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts,
      data: encodeRegisterSessionKey({
        delegate,
        maxNotionalUsd,
        maxCumulativeNotionalUsd,
        maxLeverage,
        allowedMarketsBitmap,
        ttlSlots,
        authMode,
        passkeyPubkey,
        sessionBump,
        marginBump
      })
    };
  }

  async buildRevokeSessionKeyIx({ owner, delegate }) {
    const [sessionPda] = await deriveSessionKeyPda(this.config.bitmaeCoreProgramId, owner, delegate);
    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts: [
        { address: sessionPda, role: AccountRole.WRITABLE },
        { address: address(owner), role: AccountRole.READONLY_SIGNER }
      ],
      data: encodeRevokeSessionKey()
    };
  }

  async buildPlaceOrderIx({
    owner,
    signerPubkey,
    sessionKeyAddress = null,
    marketId = 0,
    marketOracleAccount = null,
    solOracleAccount = null,
    jitosolOracleAccount = null,
    extraSlabAddresses = [],
    ...orderParams
  }) {
    const [slabPda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, marketId);
    const [marginPda] = await deriveMarginAccountPda(this.config.bitmaeCoreProgramId, owner);
    const [matcherStatePda] = await deriveMatcherStatePda(this.config.bitmaeMatcherProgramId, slabPda);
    const marketMeta = BITMAE_MARKETS.find((m) => m.marketId === marketId);
    const [marketDefaultOracle] = marketOracleAccount
      ? [address(marketOracleAccount)]
      : await derivePythPriceFeedPda(marketMeta?.pythFeedId || SOL_PYTH_FEED_ID);
    const [solDefaultOracle] = solOracleAccount ? [address(solOracleAccount)] : await derivePythPriceFeedPda(SOL_PYTH_FEED_ID);
    const [jitoDefaultOracle] = jitosolOracleAccount ? [address(jitosolOracleAccount)] : await derivePythPriceFeedPda(JITOSOL_PYTH_FEED_ID);

    const accounts = [
      { address: slabPda, role: AccountRole.WRITABLE },
      { address: marginPda, role: AccountRole.WRITABLE },
      { address: address(signerPubkey || owner), role: AccountRole.READONLY_SIGNER },
      { address: marketDefaultOracle, role: AccountRole.READONLY },
      { address: solDefaultOracle, role: AccountRole.READONLY },
      { address: jitoDefaultOracle, role: AccountRole.READONLY },
      { address: address(this.config.bitmaeMatcherProgramId), role: AccountRole.READONLY },
      { address: matcherStatePda, role: AccountRole.WRITABLE }
    ];
    if (sessionKeyAddress) {
      accounts.push({ address: address(sessionKeyAddress), role: AccountRole.WRITABLE });
    }
    for (const s of extraSlabAddresses) {
      accounts.push({ address: address(s), role: AccountRole.READONLY });
    }

    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts,
      data: encodePlaceOrder(orderParams)
    };
  }

  async buildCancelOrderIx({ owner, signerPubkey = null, sessionKeyAddress = null, marketId = 0, orderId }) {
    const [slabPda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, marketId);
    const [marginPda] = await deriveMarginAccountPda(this.config.bitmaeCoreProgramId, owner);
    const accounts = [
      { address: slabPda, role: AccountRole.WRITABLE },
      { address: marginPda, role: AccountRole.WRITABLE },
      { address: address(signerPubkey || owner), role: AccountRole.READONLY_SIGNER }
    ];
    if (sessionKeyAddress) {
      accounts.push({ address: address(sessionKeyAddress), role: AccountRole.READONLY });
    }
    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts,
      data: encodeCancelOrder(orderId)
    };
  }

  async buildCancelAllOrdersIx({ owner, signerPubkey = null, sessionKeyAddress = null, marketId = 0 }) {
    const [slabPda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, marketId);
    const [marginPda] = await deriveMarginAccountPda(this.config.bitmaeCoreProgramId, owner);
    const accounts = [
      { address: slabPda, role: AccountRole.WRITABLE },
      { address: marginPda, role: AccountRole.WRITABLE },
      { address: address(signerPubkey || owner), role: AccountRole.READONLY_SIGNER }
    ];
    if (sessionKeyAddress) {
      accounts.push({ address: address(sessionKeyAddress), role: AccountRole.READONLY });
    }
    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts,
      data: encodeCancelAllOrders()
    };
  }

  async buildLiquidateIx({
    targetOwner,
    keeperOwner,
    marketId = 0,
    marketOracleAccount = null,
    solOracleAccount = null,
    jitosolOracleAccount = null,
    extraSlabAddresses = []
  }) {
    const [slabPda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, marketId);
    const [targetMargin] = await deriveMarginAccountPda(this.config.bitmaeCoreProgramId, targetOwner);
    const [keeperMargin] = await deriveMarginAccountPda(this.config.bitmaeCoreProgramId, keeperOwner);
    const marketMeta = BITMAE_MARKETS.find((m) => m.marketId === marketId);
    const [marketDefaultOracle] = marketOracleAccount
      ? [address(marketOracleAccount)]
      : await derivePythPriceFeedPda(marketMeta?.pythFeedId || SOL_PYTH_FEED_ID);
    const [solDefaultOracle] = solOracleAccount ? [address(solOracleAccount)] : await derivePythPriceFeedPda(SOL_PYTH_FEED_ID);
    const [jitoDefaultOracle] = jitosolOracleAccount ? [address(jitosolOracleAccount)] : await derivePythPriceFeedPda(JITOSOL_PYTH_FEED_ID);
    const accounts = [
      { address: slabPda, role: AccountRole.WRITABLE },
      { address: targetMargin, role: AccountRole.WRITABLE },
      { address: keeperMargin, role: AccountRole.WRITABLE },
      { address: marketDefaultOracle, role: AccountRole.READONLY },
      { address: solDefaultOracle, role: AccountRole.READONLY },
      { address: jitoDefaultOracle, role: AccountRole.READONLY }
    ];
    for (const s of extraSlabAddresses) {
      accounts.push({ address: address(s), role: AccountRole.READONLY });
    }
    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts,
      data: encodeLiquidate()
    };
  }

  async buildSettleMakerFillsIx({
    makerOwner,
    marketId = 0,
    solOracleAccount = null,
    jitosolOracleAccount = null
  }) {
    const [slabPda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, marketId);
    const [makerMargin] = await deriveMarginAccountPda(this.config.bitmaeCoreProgramId, makerOwner);
    const [solDefaultOracle] = solOracleAccount ? [address(solOracleAccount)] : await derivePythPriceFeedPda(SOL_PYTH_FEED_ID);
    const [jitoDefaultOracle] = jitosolOracleAccount ? [address(jitosolOracleAccount)] : await derivePythPriceFeedPda(JITOSOL_PYTH_FEED_ID);
    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts: [
        { address: slabPda, role: AccountRole.WRITABLE },
        { address: makerMargin, role: AccountRole.WRITABLE },
        { address: solDefaultOracle, role: AccountRole.READONLY },
        { address: jitoDefaultOracle, role: AccountRole.READONLY }
      ],
      data: encodeSettleMakerFills()
    };
  }

  async buildUpdateBoundedOracleIx({ authority, marketId, newPrice }) {
    const [slabPda] = await deriveMarketSlabPda(this.config.bitmaeCoreProgramId, marketId);
    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts: [
        { address: slabPda, role: AccountRole.WRITABLE },
        { address: address(authority), role: AccountRole.READONLY_SIGNER }
      ],
      data: encodeUpdateBoundedOracle(newPrice)
    };
  }

  async buildDelegateToEphemeralIx({ owner, targetAccount }) {
    return {
      programAddress: address(this.config.bitmaeCoreProgramId),
      accounts: [
        { address: address(targetAccount), role: AccountRole.WRITABLE },
        { address: address(owner), role: AccountRole.READONLY_SIGNER },
        { address: address(MAGICBLOCK_DELEGATION_PROGRAM_ID), role: AccountRole.READONLY },
        { address: address(this.config.magicblockErValidator), role: AccountRole.READONLY }
      ],
      data: encodeDelegateToEphemeral()
    };
  }

  /**
   * Dispatches a signed base64 wire transaction across the active lane
   * (Helius Sender/Jito/Staked RPC via Edge /api/rpc for L1 or MagicBlock ER endpoint for delegated sessions).
   */
  async sendSignedTransactionBase64(
    wireBase64,
    {
      useEr = false,
      skipPreflight = useEr,
      maxRetries = 0,
      useSender = false,
      useJito = false,
      swqosOnly = false
    } = {}
  ) {
    let targetUrl = useEr
      ? this.config.magicblockErRpcUrl
      : this.config.heliusSenderUrl || this.config.writeRpcUrl;

    if (!useEr && String(targetUrl || '').includes('/api/rpc')) {
      const sep = targetUrl.includes('?') ? '&' : '?';
      targetUrl = `${targetUrl}${sep}lane=write&sender=${useSender ? '1' : '0'}&jito=${useJito ? '1' : '0'}&swqos=${swqosOnly ? '1' : '0'}`;
    }

    const effectiveSkipPreflight = Boolean(skipPreflight || useSender || useJito);
    const effectiveMaxRetries = Math.max(0, Math.round(Number(maxRetries || 0)));

    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `bitmae-send-${Date.now()}`,
        method: 'sendTransaction',
        params: [
          wireBase64,
          {
            encoding: 'base64',
            skipPreflight: effectiveSkipPreflight,
            preflightCommitment: 'confirmed',
            maxRetries: effectiveMaxRetries
          }
        ]
      })
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!res.ok || json?.error) {
      const errMsg = json?.error?.message || `RPC HTTP ${res.status}`;
      const rpcErr = new Error(errMsg);
      const lower = String(errMsg).toLowerCase();
      if (lower.includes('blockhash not found') || lower.includes('block height exceeded')) {
        rpcErr.code = 'BLOCKHASH_EXPIRED';
      }
      throw rpcErr;
    }
    const signature = json?.result;
    if (!signature) {
      throw new Error('RPC response missing transaction signature');
    }
    return {
      signature,
      lane: useEr ? 'MagicBlock ER' : this.config.writeProvider,
      latencyMs: Math.max(1, Math.round(t1 - t0)),
      explorerUrl: getSolscanTxUrl(signature, this.config.id)
    };
  }

  /**
   * Broadcasts a signed transaction and rebroadcasts with skipPreflight=true until confirmed,
   * reverted on-chain, or lastValidBlockHeight/timeout expires (`err.code = 'BLOCKHASH_EXPIRED'`).
   */
  async sendAndConfirmWithRebroadcast(
    wireBase64,
    {
      useEr = false,
      lastValidBlockHeight = null,
      timeoutMs = 28_000,
      rebroadcastIntervalMs = 1_800,
      pollIntervalMs = 1_200,
      blockHeightCheckIntervalMs = 3_500,
      skipPreflight = false,
      useSender = false,
      useJito = false,
      swqosOnly = false
    } = {}
  ) {
    const firstSend = await this.sendSignedTransactionBase64(wireBase64, {
      useEr,
      skipPreflight,
      maxRetries: 0,
      useSender,
      useJito,
      swqosOnly
    });
    const signature = firstSend.signature;
    const rpc = useEr ? this.erRpc : this.readRpc;
    const deadline = Date.now() + Math.max(250, Number(timeoutMs || 28_000));
    const pollMs = Math.max(25, Number(pollIntervalMs || 1_200));
    const rebroadcastMs = Math.max(40, Number(rebroadcastIntervalMs || 1_800));
    const heightIntervalMs = Math.max(pollMs, Number(blockHeightCheckIntervalMs || 3_500));
    const targetMaxHeight = lastValidBlockHeight != null && Number(lastValidBlockHeight) > 0
      ? Number(lastValidBlockHeight)
      : 0;

    let lastRebroadcastAt = Date.now();
    let lastHeightCheckAt = 0;

    while (Date.now() < deadline) {
      try {
        const res = await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).send();
        const status = res?.value?.[0] || null;
        if (status?.err) {
          throw new Error(`Transaction failed on-chain: ${JSON.stringify(status.err)}`);
        }
        if (status && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized')) {
          return {
            ...firstSend,
            confirmed: true,
            confirmationStatus: status.confirmationStatus,
            status
          };
        }
      } catch (err) {
        if (err?.message?.startsWith('Transaction failed on-chain:')) {
          throw err;
        }
      }

      const now = Date.now();
      if (targetMaxHeight > 0 && now - lastHeightCheckAt >= heightIntervalMs) {
        lastHeightCheckAt = now;
        try {
          const h = Number(await rpc.getBlockHeight({ commitment: 'confirmed' }).send());
          if (Number.isFinite(h) && h > targetMaxHeight) {
            const expiredErr = new Error('Transaction blockhash expired (block height exceeded).');
            expiredErr.code = 'BLOCKHASH_EXPIRED';
            expiredErr.signature = signature;
            throw expiredErr;
          }
        } catch (err) {
          if (err?.code === 'BLOCKHASH_EXPIRED') throw err;
        }
      }

      if (now - lastRebroadcastAt >= rebroadcastMs) {
        lastRebroadcastAt = now;
        await this.sendSignedTransactionBase64(wireBase64, {
          useEr,
          skipPreflight: true,
          maxRetries: 0,
          useSender,
          useJito,
          swqosOnly
        }).catch(() => {});
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise((r) => setTimeout(r, Math.min(pollMs, remaining)));
    }

    try {
      const finalRes = await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).send();
      const status = finalRes?.value?.[0] || null;
      if (status?.err) {
        throw new Error(`Transaction failed on-chain: ${JSON.stringify(status.err)}`);
      }
      if (status && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized')) {
        return {
          ...firstSend,
          confirmed: true,
          confirmationStatus: status.confirmationStatus,
          status
        };
      }
    } catch (err) {
      if (err?.message?.startsWith('Transaction failed on-chain:')) {
        throw err;
      }
    }

    const expiredErr = new Error('Transaction blockhash expired before confirmation.');
    expiredErr.code = 'BLOCKHASH_EXPIRED';
    expiredErr.signature = signature;
    throw expiredErr;
  }

  /**
   * Polls `getSignatureStatuses` until confirmed/finalized, reverted on-chain, or timed out.
   */
  async confirmSignature(signature, { timeoutMs = 18_000, pollIntervalMs = 1_200, useEr = false } = {}) {
    if (!signature) {
      return { confirmed: false, timedOut: false, status: null, err: 'Missing transaction signature' };
    }
    const rpc = useEr ? this.erRpc : this.readRpc;
    const deadline = Date.now() + Math.max(200, Number(timeoutMs || 18_000));
    const interval = Math.max(50, Number(pollIntervalMs || 1_200));

    while (Date.now() < deadline) {
      try {
        const res = await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).send();
        const status = res?.value?.[0] || null;
        if (status?.err) {
          return { confirmed: false, timedOut: false, status, err: status.err };
        }
        if (status && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized')) {
          return { confirmed: true, timedOut: false, status, err: null };
        }
      } catch {
        // Retry until deadline on transient RPC read failures
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise((r) => setTimeout(r, Math.min(interval, remaining)));
    }

    return { confirmed: false, timedOut: true, status: null, err: null };
  }

  /**
   * Auto-resubscribing WebSocket stream over OrbitFlare (or cluster fallback)
   * subscribing to real-time slots & active account updates.
   */
  subscribeLiveSlotsAndAccount({ accountAddress = null, onSlot, onAccount, onStatus } = {}) {
    if (!this.config.readWsUrl) {
      onStatus?.(this.config.usesEdgeRpcProxy ? 'edge-rpc' : 'disabled');
      return () => {};
    }
    if (typeof WebSocket === 'undefined') return () => {};
    let closed = false;
    let ws = null;
    let reconnectTimer = null;
    let subSlotId = null;
    let subAccId = null;
    let reqCounter = 1;

    const connect = () => {
      if (closed) return;
      try {
        ws = new WebSocket(this.config.readWsUrl);
      } catch {
        onStatus?.('fallback');
        return;
      }

      ws.onopen = () => {
        onStatus?.('connected');
        ws.send(JSON.stringify({ jsonrpc: '2.0', id: reqCounter++, method: 'slotSubscribe' }));
        if (accountAddress) {
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id: reqCounter++,
              method: 'accountSubscribe',
              params: [accountAddress, { encoding: 'base64', commitment: 'confirmed' }]
            })
          );
        }
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.id === 1 && typeof msg.result === 'number') subSlotId = msg.result;
          if (msg.id === 2 && typeof msg.result === 'number') subAccId = msg.result;
          if (msg.method === 'slotNotification' && msg.params?.result?.slot) {
            onSlot?.(Number(msg.params.result.slot));
          } else if (msg.method === 'accountNotification' && msg.params?.result?.value?.data?.[0]) {
            const raw = Uint8Array.from(atob(msg.params.result.value.data[0]), (c) => c.charCodeAt(0));
            onAccount?.(raw);
          }
        } catch {
          // ignore ping/malformed frames
        }
      };

      ws.onclose = () => {
        onStatus?.('reconnecting');
        if (!closed) {
          reconnectTimer = setTimeout(connect, 3500);
        }
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {}
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) {
        try {
          if (subSlotId !== null && ws.readyState === 1) {
            ws.send(JSON.stringify({ jsonrpc: '2.0', id: reqCounter++, method: 'slotUnsubscribe', params: [subSlotId] }));
          }
          if (subAccId !== null && ws.readyState === 1) {
            ws.send(JSON.stringify({ jsonrpc: '2.0', id: reqCounter++, method: 'accountUnsubscribe', params: [subAccId] }));
          }
          ws.close();
        } catch {}
      }
    };
  }
}

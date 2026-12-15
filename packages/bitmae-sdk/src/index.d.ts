export type ClusterId = 'devnet' | 'mainnet-beta';

export interface BitmaeMarket {
  id: string;
  marketId: number;
  marketKind: 0 | 1;
  symbol: string;
  pair: string;
  category: 'SOLANA' | 'MAJORS' | 'OUTCOME';
  name: string;
  pythFeedId: string | null;
  binanceSymbol: string | null;
  pythBenchmarkSymbol?: string | null;
  okxInstId?: string | null;
  hlCoin?: string | null;
  logo?: string;
  jupiterSupported?: boolean;
  jupiterMint?: string;
  jupiterDecimals?: number;
  jupiterMaxLeverage?: number;
  maxLeverage: number;
  imrBps: number;
  mmrBps: number;
  takerFeeBps: number;
  makerRebateBps: number;
  szDecimals: number;
  tickSize: number;
  initialPrice: number;
  baseSpreadBps: number;
  skewKBps: number;
  confMultBps: number;
  maxInventoryBase: number;
}

export const BITMAE_MARKETS: BitmaeMarket[];
export const MARKET_SLAB_SIZE: number;
export const MARGIN_ACCOUNT_SIZE: number;
export const SESSION_KEY_SIZE: number;
export const MAKER_FILL_EVENT_SIZE: number;
export const MATCHER_STATE_SIZE: number;
export const SESSION_AUTH_MSG_LEN: number;

export function isLiveDeployedProgram(programId: string): boolean;
export function resolveClusterConfig(cluster?: ClusterId, overrides?: Record<string, string>): any;
export function findMarket(query: string): BitmaeMarket | null;
export function decodeMarketSlab(bytes: Uint8Array): any;
export function decodeMarginAccount(bytes: Uint8Array): any;
export function decodeSessionKey(bytes: Uint8Array): any;
export function buildSessionAuthMessage(params: Record<string, any>): Uint8Array;
export function computeHaircutRatio(vaultBalanceUsd: number, protectedPrincipalUsd: number, totalPositivePnlUsd: number): number;
export function computeMarginHealth(params: Record<string, any>): any;
export function quotePropAmm(params: Record<string, any>): any;
export function fetchMainnetVenueSnapshots(opts?: { driftApiUrl?: string; timeoutMs?: number }): Promise<any>;
export function comparePerpExecution(params: Record<string, any>): any;
export function fetchLiveOrderBook(market: BitmaeMarket, depthLevels?: number, opts?: Record<string, any>): Promise<any>;
export function fetchLiveRecentTrades(market: BitmaeMarket, limit?: number, opts?: Record<string, any>): Promise<any>;
export function createBitmaeWidget(opts?: { cluster?: ClusterId; market?: string; overrides?: Record<string, string> }): any;

export const ENGINE_MODES: { BITMAE_SLAB: 'bitmae-slab'; JUPITER_PERPS: 'jupiter-perps' };
export function resolveActiveEngine(cluster?: ClusterId, env?: Record<string, string>): 'bitmae-slab' | 'jupiter-perps';
export function isJupiterSupportedMarket(market: BitmaeMarket): boolean;
export function fetchJupiterPoolInfo(market: BitmaeMarket, opts?: Record<string, any>): Promise<any>;
export function fetchJupiterPositions(walletAddress: string, opts?: Record<string, any>): Promise<any[]>;
export function fetchJupiterTrades(walletAddress: string, opts?: Record<string, any>): Promise<any[]>;
export function buildJupiterIncreaseTx(params: Record<string, any>, opts?: Record<string, any>): Promise<any>;
export function buildJupiterDecreaseTx(params: Record<string, any>, opts?: Record<string, any>): Promise<any>;
export function fetchSolanaWalletBalances(rpcUrl: string, walletAddress: string, opts?: Record<string, any>): Promise<any>;

export class BitmaeTransport {
  constructor(cluster?: ClusterId, overrides?: Record<string, string>);
  updateConfig(cluster?: ClusterId, overrides?: Record<string, string>): any;
  fetchSlotAndRtt(): Promise<{ slot: number; rttMs: number; provider: string }>;
  getPriorityFeeEstimate(accountKeys?: string[], priorityLevel?: string): Promise<{ microLamports: number; source: string }>;
  fetchAllMarketSlabs(markets?: BitmaeMarket[]): Promise<any[]>;
  fetchProgramMarginAccounts(): Promise<any[]>;
  buildCreateAtaIdempotentIx(params: Record<string, any>): Promise<any>;
  buildInitializeMatcherIx(params: Record<string, any>): Promise<any>;
  buildInitializeMarketBundleIxs(params: Record<string, any>): Promise<any[]>;
  buildInitializeMarketAndMatcherBundleIxs(params: Record<string, any>): Promise<any[]>;
  buildDepositBundleIxs(params: Record<string, any>): Promise<any[]>;
  buildPlaceOrderIx(params: Record<string, any>): Promise<any>;
  buildRegisterSessionKeyIx(params: Record<string, any>): Promise<any>;
  buildSettleMakerFillsIx(params: Record<string, any>): Promise<any>;
  buildLiquidateIx(params: Record<string, any>): Promise<any>;
  buildUpdateBoundedOracleIx(params: Record<string, any>): Promise<any>;
}

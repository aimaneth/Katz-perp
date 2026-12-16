export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export const USDT_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const STORAGE_PREFIX = 'bitmae_spot_swaps_v1:';

const STABLE_MINTS = new Set([USDC_MINT, USDT_MINT]);

function fallbackSymbolForMint(mint, catalogMap) {
  if (!mint) return 'TOKEN';
  if (mint === USDC_MINT) return 'USDC';
  if (mint === USDT_MINT) return 'USDT';
  if (mint === SOL_MINT) return 'SOL';
  const hit = catalogMap?.get(mint);
  if (hit?.symbol) return hit.symbol;
  return `${String(mint).slice(0, 4)}...`;
}

function inferSwapSide(inputMint, outputMint) {
  if (STABLE_MINTS.has(inputMint)) return 'BUY';
  if (inputMint === SOL_MINT && !STABLE_MINTS.has(outputMint)) return 'BUY';
  return 'SELL';
}

export function loadLocalSpotSwaps(wallet) {
  if (!wallet || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${wallet}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalSpotSwap(wallet, swap) {
  if (!wallet || !swap?.txSignature || typeof localStorage === 'undefined') return [];
  try {
    const existing = loadLocalSpotSwaps(wallet);
    const sig = String(swap.txSignature).trim();
    const deduped = [
      { ...swap, txSignature: sig, ts: Number(swap.ts || Date.now()) },
      ...existing.filter((x) => String(x?.txSignature || '').trim() !== sig)
    ]
      .sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0))
      .slice(0, 200);
    localStorage.setItem(`${STORAGE_PREFIX}${wallet}`, JSON.stringify(deduped));
    return deduped;
  } catch {
    return [];
  }
}

/**
 * Merges D1-verified remote spot swaps with rich local execution snapshots, deduped by txSignature.
 */
export function mergeSpotSwaps(remoteRows = [], localRows = [], catalog = []) {
  const catalogMap = new Map();
  for (const tok of Array.isArray(catalog) ? catalog : []) {
    if (tok?.mint) catalogMap.set(tok.mint, tok);
  }

  const bySig = new Map();

  for (const r of Array.isArray(remoteRows) ? remoteRows : []) {
    const sig = String(r?.txSignature || r?.tx_signature || '').trim();
    if (!sig) continue;
    const inputMint = String(r.inputMint || r.input_mint || '').trim();
    const outputMint = String(r.outputMint || r.output_mint || '').trim();
    const ts = Number(r.createdAt || r.created_at || r.ts || Date.now());
    bySig.set(sig, {
      txSignature: sig,
      inputMint,
      outputMint,
      inputSymbol: r.inputSymbol || fallbackSymbolForMint(inputMint, catalogMap),
      outputSymbol: r.outputSymbol || fallbackSymbolForMint(outputMint, catalogMap),
      inputAmountUi: Number(r.inputAmountUi || 0),
      outputAmountUi: Number(r.outputAmountUi || 0),
      side: r.side || inferSwapSide(inputMint, outputMint),
      notionalUsd: Number(r.notionalUsd ?? r.notional_usd ?? 0),
      feeBps: Number(r.feeBps ?? r.fee_bps ?? 0),
      feeUsd: Number(r.feeUsd ?? r.fee_usd ?? 0),
      executionPriceUsd: Number(r.executionPriceUsd || 0),
      verified: true,
      ts
    });
  }

  for (const loc of Array.isArray(localRows) ? localRows : []) {
    const sig = String(loc?.txSignature || '').trim();
    if (!sig) continue;
    const prev = bySig.get(sig);
    const inputMint = String(loc.inputMint || prev?.inputMint || '').trim();
    const outputMint = String(loc.outputMint || prev?.outputMint || '').trim();
    bySig.set(sig, {
      txSignature: sig,
      inputMint,
      outputMint,
      inputSymbol: loc.inputSymbol || prev?.inputSymbol || fallbackSymbolForMint(inputMint, catalogMap),
      outputSymbol: loc.outputSymbol || prev?.outputSymbol || fallbackSymbolForMint(outputMint, catalogMap),
      inputAmountUi: Number(loc.inputAmountUi || prev?.inputAmountUi || 0),
      outputAmountUi: Number(loc.outputAmountUi || prev?.outputAmountUi || 0),
      side: loc.side || prev?.side || inferSwapSide(inputMint, outputMint),
      notionalUsd: Number(prev?.notionalUsd || loc.notionalUsd || 0),
      feeBps: Number(prev?.feeBps ?? loc.feeBps ?? 0),
      feeUsd: Number(prev?.feeUsd ?? loc.feeUsd ?? 0),
      executionPriceUsd: Number(loc.executionPriceUsd || prev?.executionPriceUsd || 0),
      verified: Boolean(prev?.verified),
      ts: Number(loc.ts || prev?.ts || Date.now())
    });
  }

  return Array.from(bySig.values()).sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));
}

/**
 * Computes weighted-average cost basis and realized PnL per Spot token mint.
 */
export function computeSpotCostBasis(swaps = []) {
  const chronological = [...(Array.isArray(swaps) ? swaps : [])]
    .filter(Boolean)
    .sort((a, b) => Number(a.ts || 0) - Number(b.ts || 0));

  const book = {};

  const ensureSlot = (mint, symbol) => {
    if (!book[mint]) {
      book[mint] = {
        mint,
        symbol: symbol || 'TOKEN',
        qty: 0,
        costUsd: 0,
        avgEntryUsd: 0,
        totalBoughtQty: 0,
        totalCostUsd: 0,
        totalSoldQty: 0,
        realizedPnlUsd: 0,
        swapCount: 0
      };
    } else if (symbol && !book[mint].symbol) {
      book[mint].symbol = symbol;
    }
    return book[mint];
  };

  for (const s of chronological) {
    const outMint = String(s.outputMint || '').trim();
    const inMint = String(s.inputMint || '').trim();
    const outQty = Number(s.outputAmountUi || 0);
    const inQty = Number(s.inputAmountUi || 0);
    const notionalUsd = Number(s.notionalUsd || 0);

    // Acquisition (buy token or swap into non-stable token)
    if (outMint && !STABLE_MINTS.has(outMint) && outQty > 0 && notionalUsd > 0) {
      const slot = ensureSlot(outMint, s.outputSymbol);
      slot.qty += outQty;
      slot.costUsd += notionalUsd;
      slot.avgEntryUsd = slot.qty > 0 ? slot.costUsd / slot.qty : 0;
      slot.totalBoughtQty += outQty;
      slot.totalCostUsd += notionalUsd;
      slot.swapCount += 1;
    }

    // Disposal (sell non-stable token)
    if (inMint && !STABLE_MINTS.has(inMint) && inQty > 0) {
      const slot = ensureSlot(inMint, s.inputSymbol);
      const avg = slot.avgEntryUsd > 0 ? slot.avgEntryUsd : 0;
      const matchedQty = slot.qty > 0 ? Math.min(inQty, slot.qty) : 0;
      if (avg > 0 && matchedQty > 0 && notionalUsd > 0) {
        const saleRatio = matchedQty / inQty;
        slot.realizedPnlUsd += notionalUsd * saleRatio - matchedQty * avg;
      }
      slot.qty = Math.max(0, slot.qty - inQty);
      slot.costUsd = Math.max(0, slot.qty * avg);
      if (slot.qty <= 1e-12) {
        slot.qty = 0;
        slot.costUsd = 0;
      }
      slot.totalSoldQty += inQty;
      slot.swapCount += 1;
    }
  }

  return book;
}

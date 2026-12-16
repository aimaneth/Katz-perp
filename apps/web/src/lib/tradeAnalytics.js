function formatShortLabel(ts) {
  const d = new Date(Number(ts || Date.now()));
  if (Number.isNaN(d.getTime())) return 'Now';
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${min}`;
}

/**
 * Computes closed-trade KPI metrics and a chronological cumulative realized PnL equity curve.
 */
export function computeTradeAnalytics(trades = [], fundingPayments = []) {
  const safeTrades = Array.isArray(trades) ? trades.filter(Boolean) : [];
  const safeFunding = Array.isArray(fundingPayments) ? fundingPayments.filter(Boolean) : [];

  let totalFeesUsd = 0;
  let totalVolumeUsd = 0;
  let wins = 0;
  let losses = 0;
  let grossProfitUsd = 0;
  let grossLossUsd = 0;
  let bestTrade = null;
  let worstTrade = null;

  const events = [];

  for (const t of safeTrades) {
    const fee = Math.abs(Number(t.feeUsd ?? t.fee ?? 0) || 0);
    const vol = Math.abs(
      Number(t.notionalUsd ?? (Number(t.sizeBase || 0) * Number(t.price || 0))) || 0
    );
    const pnl = Number(t.pnlUsd ?? t.realizedPnl ?? t.pnl ?? 0);
    const ts = Number(t.ts || Date.now());
    const pair = String(t.pair || t.marketId || 'PERP');

    totalFeesUsd += fee;
    totalVolumeUsd += vol;

    if (Number.isFinite(pnl) && pnl !== 0) {
      if (pnl > 0) {
        wins++;
        grossProfitUsd += pnl;
      } else {
        losses++;
        grossLossUsd += Math.abs(pnl);
      }
      const summary = { pair, pnlUsd: pnl, ts, feeUsd: fee, notionalUsd: vol };
      if (!bestTrade || pnl > bestTrade.pnlUsd) bestTrade = summary;
      if (!worstTrade || pnl < worstTrade.pnlUsd) worstTrade = summary;
    }

    const netDelta = (Number.isFinite(pnl) ? pnl : 0) - fee;
    if (netDelta !== 0 || vol > 0) {
      events.push({
        ts,
        pair,
        deltaUsd: netDelta,
        rawPnlUsd: Number.isFinite(pnl) ? pnl : 0,
        feeUsd: fee,
        kind: 'trade'
      });
    }
  }

  let netFundingUsd = 0;
  for (const fp of safeFunding) {
    const pay = Number(fp.fundingPaymentUsd ?? fp.paymentUsd ?? fp.payout ?? 0);
    if (!Number.isFinite(pay) || pay === 0) continue;
    netFundingUsd += pay;
    const ts = Number(fp.ts || Date.now());
    const pair = String(fp.pair || fp.marketId || 'FUNDING');
    events.push({
      ts,
      pair,
      deltaUsd: pay,
      rawPnlUsd: pay,
      feeUsd: 0,
      kind: 'funding'
    });
  }

  events.sort((a, b) => a.ts - b.ts);

  const closedTrades = wins + losses;
  const winRatePct = closedTrades > 0 ? (wins / closedTrades) * 100 : 0;
  const profitFactor =
    grossLossUsd > 0
      ? grossProfitUsd / grossLossUsd
      : grossProfitUsd > 0
        ? Infinity
        : 0;
  const rawTradePnlUsd = grossProfitUsd - grossLossUsd;
  const netRealizedPnlUsd = rawTradePnlUsd - totalFeesUsd + netFundingUsd;
  const avgTradePnlUsd = closedTrades > 0 ? rawTradePnlUsd / closedTrades : 0;

  const equityCurve = [];
  if (events.length > 0) {
    equityCurve.push({
      ts: events[0].ts - 1,
      label: 'Start',
      pair: 'Baseline',
      deltaUsd: 0,
      cumulativePnlUsd: 0,
      kind: 'baseline'
    });
    let cumulative = 0;
    for (const ev of events) {
      cumulative += ev.deltaUsd;
      equityCurve.push({
        ts: ev.ts,
        label: formatShortLabel(ev.ts),
        pair: ev.pair,
        deltaUsd: Number(ev.deltaUsd.toFixed(4)),
        cumulativePnlUsd: Number(cumulative.toFixed(4)),
        kind: ev.kind
      });
    }
  }

  return {
    totalTrades: safeTrades.length,
    closedTrades,
    wins,
    losses,
    winRatePct,
    grossProfitUsd,
    grossLossUsd,
    profitFactor,
    totalFeesUsd,
    netFundingUsd,
    totalVolumeUsd,
    rawTradePnlUsd,
    netRealizedPnlUsd,
    avgTradePnlUsd,
    bestTrade,
    worstTrade,
    equityCurve
  };
}

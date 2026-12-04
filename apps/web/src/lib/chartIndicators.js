export function calcEMA(candles, period) {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const k = 2 / (period + 1);
  let ema = Number(candles[0].close);
  return candles.map((c, idx) => {
    const close = Number(c.close);
    ema = idx === 0 ? close : close * k + ema * (1 - k);
    return { time: c.time, value: ema };
  });
}

export function calcBollingerBands(candles, period = 20, mult = 2) {
  if (!Array.isArray(candles) || candles.length < period) return { upper: [], middle: [], lower: [] };
  const upper = [];
  const middle = [];
  const lower = [];
  for (let i = period - 1; i < candles.length; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += candles[j].close;
    const mean = sum / period;
    let sq = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = candles[j].close - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / period);
    const t = candles[i].time;
    middle.push({ time: t, value: mean });
    upper.push({ time: t, value: mean + mult * std });
    lower.push({ time: t, value: mean - mult * std });
  }
  return { upper, middle, lower };
}

export function calcVWAP(candles) {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  let cumPV = 0;
  let cumV = 0;
  return candles.map((c) => {
    const tp = (c.high + c.low + c.close) / 3;
    const vol = Math.max(1, c.volume || 1);
    cumPV += tp * vol;
    cumV += vol;
    return { time: c.time, value: cumPV / cumV };
  });
}

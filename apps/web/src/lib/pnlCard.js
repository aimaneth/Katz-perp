import { formatPairText, formatPrice, formatSignedUsd, formatUsd, truncatePubkey } from './format.js';
import { BITMAE_LOGO_PATHS } from './brandPaths.js';

function drawRoundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Renders a 1200x675 monochrome Bitmae Perps PnL share card to a PNG data URL.
 */
export function renderPnlShareCard({
  pair = 'SOL-PERP',
  isLong = true,
  isSpot = false,
  leverage = 10,
  roePct = 0,
  unrealizedPnl = 0,
  entryPrice = 0,
  markPrice = 0,
  sizeUsd = 0,
  referralCode = '',
  originHost = 'bitmae.xyz'
}) {
  if (typeof document === 'undefined') return '';
  const width = 1200;
  const height = 675;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Base dark background
  ctx.fillStyle = '#06070a';
  ctx.fillRect(0, 0, width, height);

  // Subtle monochrome top-right glow
  const isProfit = Number(roePct) >= 0;
  const accent = isProfit ? '#34d399' : '#fb7185';
  const glow = ctx.createRadialGradient(960, 140, 20, 960, 140, 520);
  glow.addColorStop(0, isProfit ? 'rgba(52, 211, 153, 0.14)' : 'rgba(251, 113, 133, 0.14)');
  glow.addColorStop(1, 'rgba(6, 7, 10, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural grid
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.lineWidth = 1;
  for (let gx = 60; gx < width; gx += 60) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, height);
    ctx.stroke();
  }
  for (let gy = 60; gy < height; gy += 60) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(width, gy);
    ctx.stroke();
  }

  // Outer panel card
  drawRoundRect(ctx, 44, 44, width - 88, height - 88, 28);
  ctx.fillStyle = 'rgba(13, 15, 21, 0.86)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Header brand badge + monochrome Bitmae mark
  if (typeof Path2D !== 'undefined') {
    ctx.save();
    ctx.translate(88, 78);
    ctx.scale(0.42, 0.42);
    ctx.fillStyle = '#ffffff';
    for (const d of BITMAE_LOGO_PATHS) {
      ctx.fill(new Path2D(d));
    }
    ctx.restore();

    // Subtle monochrome architectural watermark in bottom-right corner
    ctx.save();
    ctx.translate(width - 335, height - 315);
    ctx.scale(2.7, 2.7);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    for (const d of BITMAE_LOGO_PATHS) {
      ctx.fill(new Path2D(d));
    }
    ctx.restore();
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 30px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText('BITMAE', 142, 112);
  const subX = 142 + Math.round(ctx.measureText('BITMAE').width) + 18;
  ctx.fillStyle = '#71717a';
  ctx.font = '600 18px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText('PERPS & SPOT · SOLANA', subX, 111);

  const dateLabel = new Date().toISOString().slice(0, 10);
  ctx.fillStyle = '#a1a1aa';
  ctx.font = '600 16px monospace';
  ctx.textAlign = 'right';
  ctx.fillText(dateLabel, width - 92, 110);
  ctx.textAlign = 'left';

  // Market + Side / Leverage Pill
  const displayPair = formatPairText(pair || 'SOL-PERP');
  ctx.fillStyle = '#f4f4f5';
  ctx.font = '800 40px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText(displayPair, 92, 204);

  const pillX = 92 + ctx.measureText(displayPair).width + 24;
  const levStr = `${Number(leverage || 1).toFixed(1).replace(/\.0$/, '')}x`;
  const sideLabel = isSpot ? 'SPOT HOLDING' : `${isLong ? 'LONG' : 'SHORT'} · ${levStr}`;
  const pillProfit = isSpot ? isProfit : isLong;
  ctx.font = '700 20px Inter, system-ui, -apple-system, sans-serif';
  const pillW = ctx.measureText(sideLabel).width + 36;
  drawRoundRect(ctx, pillX, 168, pillW, 42, 12);
  ctx.fillStyle = pillProfit ? 'rgba(52, 211, 153, 0.14)' : 'rgba(251, 113, 133, 0.14)';
  ctx.fill();
  ctx.strokeStyle = pillProfit ? 'rgba(52, 211, 153, 0.45)' : 'rgba(251, 113, 133, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = pillProfit ? '#34d399' : '#fb7185';
  ctx.fillText(sideLabel, pillX + 18, 196);

  // Giant ROE% Headline
  const roeNum = Number(roePct || 0);
  const roeStr = `${roeNum >= 0 ? '+' : ''}${roeNum.toFixed(2)}%`;
  ctx.fillStyle = accent;
  ctx.font = '900 116px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText(roeStr, 90, 356);

  ctx.fillStyle = '#e4e4e7';
  ctx.font = '700 28px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText(`Unrealized PnL   ${formatSignedUsd(Number(unrealizedPnl || 0))}`, 94, 412);

  // Divider line
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(92, 456);
  ctx.lineTo(width - 92, 456);
  ctx.stroke();

  // Metrics strip: Entry, Mark/Current, Value/Size
  const metrics = isSpot
    ? [
        { label: 'AVG ENTRY', value: Number(entryPrice) > 0 ? `$${formatPrice(Number(entryPrice))}` : '—' },
        { label: 'CURRENT PRICE', value: Number(markPrice) > 0 ? `$${formatPrice(Number(markPrice))}` : '—' },
        { label: 'HOLDING VALUE', value: Number(sizeUsd) > 0 ? formatUsd(Number(sizeUsd)) : '—' }
      ]
    : [
        { label: 'ENTRY PRICE', value: Number(entryPrice) > 0 ? `$${formatPrice(Number(entryPrice))}` : '—' },
        { label: 'MARK PRICE', value: Number(markPrice) > 0 ? `$${formatPrice(Number(markPrice))}` : '—' },
        { label: 'POSITION SIZE', value: Number(sizeUsd) > 0 ? formatUsd(Number(sizeUsd)) : '—' }
      ];
  metrics.forEach((m, idx) => {
    const mx = 92 + idx * 340;
    ctx.fillStyle = '#71717a';
    ctx.font = '700 15px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText(m.label, mx, 498);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 32px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText(m.value, mx, 540);
  });

  // Footer + Referral link
  ctx.fillStyle = '#71717a';
  ctx.font = '600 17px Inter, system-ui, -apple-system, sans-serif';
  const cleanRef = String(referralCode || '').trim();
  const refDisplay = cleanRef
    ? `${originHost}/?ref=${truncatePubkey(cleanRef, 6, 4)}`
    : `${originHost}`;
  ctx.fillText(
    isSpot ? 'Non-Custodial Solana Spot & Tokenized Stocks' : 'Cross-Margin & Isolated Slab Perpetuals',
    92,
    594
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = '#d4d4d8';
  ctx.font = '700 17px monospace';
  ctx.fillText(refDisplay, width - 92, 594);
  ctx.textAlign = 'left';

  return canvas.toDataURL('image/png');
}

export function downloadPnlCardPng(dataUrl, filename = 'bitmae-pnl.png') {
  if (!dataUrl || typeof document === 'undefined') return false;
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}

export async function copyPnlCardImage(dataUrl) {
  if (!dataUrl || typeof navigator === 'undefined' || !navigator.clipboard?.write) return false;
  if (typeof ClipboardItem === 'undefined') return false;
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

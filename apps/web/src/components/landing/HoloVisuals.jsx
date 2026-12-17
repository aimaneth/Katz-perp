import React, { useEffect, useRef } from 'react';
import { ArrowRight, Trophy, Wallet, Zap } from 'lucide-react';
import { BITMAE_LOGO_PATHS } from '../ui/BitmaeMark';

/**
 * Sets local pointer coordinates (--hx, --hy) for subtle monochrome holo sheen.
 */
export function handleHoloPointerMove(e) {
  const el = e.currentTarget;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const x = Math.round(e.clientX - rect.left);
  const y = Math.round(e.clientY - rect.top);
  el.style.setProperty('--hx', `${x}px`);
  el.style.setProperty('--hy', `${y}px`);
}

function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Monochrome architectural dot-matrix skyline rising from the hero horizon.
 */
export const HoloSkylineCanvas = ({ theme = 'dark', className = '' }) => {
  const canvasRef = useRef(null);
  const pointerRef = useRef({ x: -1, y: -1 });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const isLight = theme === 'light';
    const reduceMotion = prefersReducedMotion();
    let rafId = 0;
    let width = 0;
    let height = 0;
    let dpr = 1;

    // Deterministic silhouette tower heights (in normalized 0..1 ratios)
    const towerProfile = [
      0.24, 0.36, 0.28, 0.52, 0.68, 0.41, 0.79, 0.61, 0.44, 0.88,
      0.72, 0.54, 0.94, 0.66, 0.48, 0.82, 0.59, 0.74, 0.43, 0.63,
      0.38, 0.51, 0.31, 0.22
    ];

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(300, Math.floor(rect.width));
      height = Math.max(180, Math.floor(rect.height));
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const onResize = () => resize();
    window.addEventListener('resize', onResize);

    const draw = (time) => {
      ctx.clearRect(0, 0, width, height);
      const t = reduceMotion ? 0 : time * 0.001;
      const colSpacing = width < 640 ? 11 : 13;
      const rowSpacing = 9;
      const cols = Math.floor(width / colSpacing);
      const rows = Math.floor(height / rowSpacing);
      const ptr = pointerRef.current;

      for (let c = 0; c < cols; c++) {
        const u = c / Math.max(1, cols - 1);
        const profileIdx = Math.floor(u * (towerProfile.length - 1));
        const nextIdx = Math.min(towerProfile.length - 1, profileIdx + 1);
        const frac = u * (towerProfile.length - 1) - profileIdx;
        const baseTowerH = towerProfile[profileIdx] * (1 - frac) + towerProfile[nextIdx] * frac;
        const microWave = Math.sin(c * 0.65 + t * 0.9) * 0.045;
        const colReach = Math.min(0.95, Math.max(0.14, baseTowerH + microWave));
        const topRow = Math.floor(rows * (1 - colReach));
        const x = c * colSpacing + colSpacing * 0.5;

        for (let r = topRow; r < rows; r++) {
          const y = r * rowSpacing + rowSpacing * 0.5;
          const vFromTop = (r - topRow) / Math.max(1, rows - topRow);
          const vBottomFade = 1 - Math.pow(r / rows, 3.2) * 0.55;
          const crestPulse = r <= topRow + 2 ? 0.35 + 0.25 * Math.sin(t * 2.1 + c * 0.45) : 0;

          let ptrBoost = 0;
          if (ptr.x >= 0 && ptr.y >= 0) {
            const dx = x - ptr.x;
            const dy = y - ptr.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < 140) {
              ptrBoost = (1 - dist / 140) * 0.42;
            }
          }

          const alpha = Math.min(
            0.78,
            Math.max(0.03, (0.06 + (1 - vFromTop) * 0.14 + crestPulse + ptrBoost) * vBottomFade)
          );
          const radius = r <= topRow + 1 ? 1.65 : 1.15 + ptrBoost * 1.1;

          ctx.fillStyle = isLight
            ? `rgba(15, 23, 42, ${alpha.toFixed(3)})`
            : `rgba(244, 244, 245, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!reduceMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    if (reduceMotion) {
      draw(0);
    } else {
      rafId = window.requestAnimationFrame(draw);
    }

    const parent = canvas.parentElement;
    const onMove = (e) => {
      const rect = canvas.getBoundingClientRect();
      pointerRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const onLeave = () => {
      pointerRef.current = { x: -1, y: -1 };
    };
    parent?.addEventListener('pointermove', onMove, { passive: true });
    parent?.addEventListener('pointerleave', onLeave, { passive: true });

    return () => {
      window.removeEventListener('resize', onResize);
      parent?.removeEventListener('pointermove', onMove);
      parent?.removeEventListener('pointerleave', onLeave);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none select-none w-full h-full ${className}`}
    />
  );
};

/**
 * Breathing Bitmae swirl sphere emblem rendered in a precision halftone dot grid.
 */
export const HoloEmblemCanvas = ({ theme = 'dark', size = 148, className = '' }) => {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const isLight = theme === 'light';
    const reduceMotion = prefersReducedMotion();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = size * dpr;
    canvas.height = size * dpr;

    // 19x19 grid evaluated once on identity transform via Path2D hit-testing
    const gridN = 19;
    const pathObjs = typeof Path2D === 'function' ? BITMAE_LOGO_PATHS.map((d) => new Path2D(d)) : [];
    const pad = 12;
    const cell = (size - pad * 2) / (gridN - 1);
    const dots = [];

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (let gy = 0; gy < gridN; gy++) {
      const ly = 2 + (gy / (gridN - 1)) * 96;
      for (let gx = 0; gx < gridN; gx++) {
        const lx = 2 + (gx / (gridN - 1)) * 96;
        const dist = Math.hypot(lx - 50, ly - 50);
        let weight = 0;
        if (pathObjs.some((p) => ctx.isPointInPath(p, lx, ly))) {
          weight = 1.0;
        } else if (dist >= 46 && dist <= 49.5) {
          weight = 0.34;
        } else if (dist < 44) {
          weight = 0.08;
        }
        if (weight > 0) {
          dots.push({ gx, gy, weight, x: pad + gx * cell, y: pad + gy * cell });
        }
      }
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;
    const draw = (time) => {
      ctx.clearRect(0, 0, size, size);
      const t = reduceMotion ? 0 : time * 0.0018;

      for (const dot of dots) {
        const wave = 0.74 + 0.26 * Math.sin(t + dot.gx * 0.32 + dot.gy * 0.24);
        const alpha = Math.min(0.96, dot.weight * wave);
        const radius =
          dot.weight >= 0.8
            ? 2.15 * (0.9 + 0.12 * wave)
            : dot.weight >= 0.25
              ? 1.3
              : 0.95;
        ctx.fillStyle = isLight
          ? `rgba(9, 9, 11, ${alpha.toFixed(3)})`
          : `rgba(244, 244, 245, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!reduceMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    if (reduceMotion) {
      draw(0);
    } else {
      rafId = window.requestAnimationFrame(draw);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [theme, size]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size }}
      aria-label="Bitmae monochrome dot-matrix emblem"
      className={`select-none ${className}`}
    />
  );
};

/**
 * Monochrome dot-matrix breakdown of Bitmae's real Perps & Spot market coverage.
 */
export const HoloMarketsMatrix = ({ perpCount = 80, spotCount = 100 }) => {
  const perpGroups = [
    { label: 'Crypto, Majors & Memes', count: '46+', dots: 9 },
    { label: 'Tokenized Stocks & Indices', count: '20+', dots: 7 },
    { label: 'Commodities & FX', count: '12', dots: 5 },
    { label: 'Outcome & Macro Pairs', count: '2', dots: 3 }
  ];

  const spotModules = [
    { label: 'Instant SPL Routing', tag: 'Any Mint', dots: 9 },
    { label: 'Trigger Limit Orders', tag: 'Onchain', dots: 8 },
    { label: 'Recurring DCA Plans', tag: 'Automated', dots: 7 },
    { label: 'Token 2022 Equities', tag: 'Spot xStocks', dots: 6 }
  ];

  return (
    <div className="bitmae-recessed rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.16em] text-zinc-400 font-semibold">
        <span>Real Terminal Market Coverage</span>
        <span className="tabular-nums text-zinc-300">
          {perpCount}+ Perps · {spotCount}+ Spot
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        {/* Perps Matrix */}
        <div className="bitmae-holo-card rounded-xl p-4 space-y-3" onPointerMove={handleHoloPointerMove}>
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-white tracking-wide">Cross Margin Perps</span>
            <span className="text-zinc-300 font-mono tabular-nums">USDC Margin</span>
          </div>
          <div className="space-y-2.5 pt-1">
            {perpGroups.map((g) => (
              <div key={g.label} className="space-y-1">
                <div className="flex justify-between text-[10px] text-zinc-400">
                  <span className="truncate">{g.label}</span>
                  <span className="font-mono text-zinc-300 tabular-nums">{g.count} pairs</span>
                </div>
                <div className="grid grid-cols-9 gap-1">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <span
                      key={idx}
                      className={`h-1.5 rounded-full ${
                        idx < g.dots ? 'bg-white shadow-[0_0_6px_rgba(255,255,255,0.22)]' : 'bg-white/[0.05]'
                      }`}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed pt-1">
            Deposited USDC collateral backs up to 50x leverage with delegated signing keys.
          </p>
        </div>

        {/* Wallet Spot Matrix */}
        <div className="bitmae-recessed rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-white tracking-wide">Wallet Native Spot</span>
            <span className="text-zinc-400 font-mono tabular-nums">Self Custody</span>
          </div>
          <div className="space-y-2.5 pt-1">
            {spotModules.map((m) => (
              <div key={m.label} className="space-y-1">
                <div className="flex justify-between text-[10px] text-zinc-400">
                  <span className="truncate">{m.label}</span>
                  <span className="font-mono text-zinc-500">{m.tag}</span>
                </div>
                <div className="grid grid-cols-9 gap-1">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <span
                      key={idx}
                      className={`h-1.5 rounded-full ${idx < m.dots ? 'bg-zinc-300/80' : 'bg-white/[0.04]'}`}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-zinc-500 leading-relaxed pt-1">
            Executes straight from your Solana wallet, zero lockup or bridge steps needed.
          </p>
        </div>
      </div>
    </div>
  );
};

const FALLBACK_FEE_TIERS = [
  { name: 'Bronze', minVolumeUsd: 0, builderFeeBps: 5, swapFeeBps: 20, pointsMultiplier: 1.0 },
  { name: 'Silver', minVolumeUsd: 50_000, builderFeeBps: 4, swapFeeBps: 15, pointsMultiplier: 1.25 },
  { name: 'Gold', minVolumeUsd: 250_000, builderFeeBps: 3, swapFeeBps: 10, pointsMultiplier: 1.5 },
  { name: 'Platinum', minVolumeUsd: 1_000_000, builderFeeBps: 2, swapFeeBps: 5, pointsMultiplier: 2.0 },
  { name: 'Diamond', minVolumeUsd: 5_000_000, builderFeeBps: 0, swapFeeBps: 0, pointsMultiplier: 3.0 }
];

function formatVolThreshold(usd) {
  const n = Number(usd || 0);
  if (n <= 0) return '$0+';
  if (n >= 1_000_000) return `$${n / 1_000_000}M+`;
  if (n >= 1_000) return `$${Math.round(n / 1_000)}K+`;
  return `$${n}`;
}

/**
 * Monochrome 5-tier volume fee schedule & referral incentive visualizer backed by live platformConfig.
 */
export const HoloFeeTierMatrix = ({
  feeTiers = FALLBACK_FEE_TIERS,
  inviteeDiscountPct = 10,
  kickbackPct = 20
}) => {
  const tiers = Array.isArray(feeTiers) && feeTiers.length ? feeTiers.slice(0, 5) : FALLBACK_FEE_TIERS;

  return (
    <div className="bitmae-recessed rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.16em] text-zinc-400 font-semibold">
        <span>Live Fee Tiers &amp; Rewards</span>
        <span className="tabular-nums text-zinc-300">
          {tiers[0]?.builderFeeBps ?? 5} → {tiers[tiers.length - 1]?.builderFeeBps ?? 0} bps Perps
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div className="bitmae-holo-card rounded-xl p-4 space-y-2.5" onPointerMove={handleHoloPointerMove}>
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-white">5 Volume Tiers</span>
            <span className="font-mono text-zinc-400 tabular-nums">Perp / Swap / Pts</span>
          </div>
          <div className="space-y-2 pt-1">
            {tiers.map((t, i) => {
              const fillCount = Math.min(9, 3 + i * 1.5);
              return (
                <div key={t.name} className="space-y-1">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="font-semibold text-zinc-200">
                      {t.name}{' '}
                      <span className="text-zinc-500 font-mono">({formatVolThreshold(t.minVolumeUsd)})</span>
                    </span>
                    <span className="font-mono text-zinc-300 tabular-nums">
                      {t.builderFeeBps} / {t.swapFeeBps} bps · {t.pointsMultiplier}x
                    </span>
                  </div>
                  <div className="grid grid-cols-9 gap-1">
                    {Array.from({ length: 9 }).map((_, idx) => (
                      <span
                        key={idx}
                        className={`h-1.5 rounded-full ${
                          idx < fillCount ? 'bg-white shadow-[0_0_6px_rgba(255,255,255,0.2)]' : 'bg-white/[0.05]'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="bitmae-recessed rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-white">Account &amp; Referrals</span>
            <span className="font-mono text-zinc-400 tabular-nums">Live Rules</span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <div className="bitmae-holo-card rounded-lg p-3 space-y-0.5" onPointerMove={handleHoloPointerMove}>
              <div className="text-base font-bold font-mono tabular-nums text-white">{kickbackPct}%</div>
              <div className="text-[10px] text-zinc-400">Referrer Kickback</div>
            </div>
            <div className="bitmae-holo-card rounded-lg p-3 space-y-0.5" onPointerMove={handleHoloPointerMove}>
              <div className="text-base font-bold font-mono tabular-nums text-white">{inviteeDiscountPct}%</div>
              <div className="text-[10px] text-zinc-400">Invitee Fee Discount</div>
            </div>
            <div className="bitmae-holo-card rounded-lg p-3 space-y-0.5" onPointerMove={handleHoloPointerMove}>
              <div className="text-base font-bold font-mono tabular-nums text-white">7 Days</div>
              <div className="text-[10px] text-zinc-400">SIWS Session Auth</div>
            </div>
            <div className="bitmae-holo-card rounded-lg p-3 space-y-0.5" onPointerMove={handleHoloPointerMove}>
              <div className="text-base font-bold font-mono tabular-nums text-white">DeFi</div>
              <div className="text-[10px] text-zinc-400">Multi Wallet Account</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/**
 * Interactive 3-step monochrome terminal flow diagram matching Bitmae's actual execution path.
 */
export const HoloPortfolioDiagram = ({ activeStep = 0 }) => {
  const nodes = [
    {
      step: '01',
      title: 'Connect & Authenticate',
      subtitle: 'Wallet Standard · 7 Day SIWS · Multi Wallet Linking',
      icon: Wallet,
      metric: 'Zero Popup Friction'
    },
    {
      step: '02',
      title: 'Trade Perps & Spot',
      subtitle: '80+ USDC Perp Markets + 100+ Wallet Spot Swaps / Limit / DCA',
      icon: Zap,
      metric: 'One Unified Terminal'
    },
    {
      step: '03',
      title: 'Earn Tiers & Share',
      subtitle: '5 → 0 bps Volume Fees · Verified Feed · Ranks · MCP',
      icon: Trophy,
      metric: '100% Self Custody'
    }
  ];

  return (
    <div className="bitmae-recessed rounded-2xl p-5 sm:p-6 space-y-4">
      <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.16em] text-zinc-400 font-semibold">
        <span>Modular Flow Topology</span>
        <span className="tabular-nums text-zinc-300">Step {nodes[activeStep]?.step || '01'} Active</span>
      </div>

      <div className="space-y-2.5">
        {nodes.map((node, idx) => {
          const Icon = node.icon;
          const active = idx === activeStep;
          return (
            <React.Fragment key={node.step}>
              <div
                onPointerMove={handleHoloPointerMove}
                className={`rounded-xl p-4 transition-all duration-300 flex items-center justify-between gap-4 ${
                  active
                    ? 'bitmae-holo-card shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_16px_40px_-14px_rgba(0,0,0,0.85)]'
                    : 'bg-white/[0.025] opacity-60'
                }`}
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                      active ? 'bg-white text-zinc-950' : 'bg-white/[0.06] text-zinc-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono text-zinc-500">{node.step}</span>
                      <span className={`text-sm font-bold truncate ${active ? 'text-white' : 'text-zinc-300'}`}>
                        {node.title}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 truncate">{node.subtitle}</p>
                  </div>
                </div>
                <div className="hidden sm:flex items-center gap-2 shrink-0">
                  <span className="text-[11px] font-mono text-zinc-300 px-2.5 py-1 rounded-md bg-white/[0.05]">
                    {node.metric}
                  </span>
                </div>
              </div>

              {idx < nodes.length - 1 && (
                <div className="flex items-center justify-center py-0.5">
                  <div className="flex items-center gap-1.5 text-zinc-600">
                    <span className="w-1 h-1 rounded-full bg-zinc-500" />
                    <span className="w-8 h-px bg-gradient-to-r from-zinc-700 via-zinc-400/60 to-zinc-700" />
                    <ArrowRight className="w-3 h-3 text-zinc-400" />
                  </div>
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
};

/**
 * Ambient monochrome halftone wave backdrop for editorial footer.
 */
export const HoloWaveFooterCanvas = ({ theme = 'dark', className = '' }) => {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const isLight = theme === 'light';
    const reduceMotion = prefersReducedMotion();
    let rafId = 0;
    let width = 0;
    let height = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(300, Math.floor(rect.width));
      height = Math.max(120, Math.floor(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const draw = (time) => {
      ctx.clearRect(0, 0, width, height);
      const t = reduceMotion ? 0 : time * 0.0009;
      const stepX = 16;
      const stepY = 12;

      for (let x = 8; x < width; x += stepX) {
        for (let y = 8; y < height; y += stepY) {
          const wave = Math.sin(x * 0.015 + t) * Math.cos(y * 0.045 - t * 0.7);
          const normY = y / height;
          const alpha = Math.max(0.02, (0.04 + (wave + 1) * 0.075) * normY);
          ctx.fillStyle = isLight
            ? `rgba(15, 23, 42, ${alpha.toFixed(3)})`
            : `rgba(244, 244, 245, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(x, y, wave > 0.35 ? 1.5 : 1.05, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (!reduceMotion) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    if (reduceMotion) draw(0);
    else rafId = window.requestAnimationFrame(draw);

    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [theme]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none select-none w-full h-full ${className}`}
    />
  );
};

const BAYER_4X4 = [
  [0 / 16, 8 / 16, 2 / 16, 10 / 16],
  [12 / 16, 4 / 16, 14 / 16, 6 / 16],
  [3 / 16, 11 / 16, 1 / 16, 9 / 16],
  [15 / 16, 7 / 16, 13 / 16, 5 / 16]
];

/**
 * Interactive 4x4 Bayer ordered-dither canvas field with smooth spring cursor bloom.
 */
export const HoloDitherCanvas = ({ theme = 'dark', variant = 'waitlist', className = '' }) => {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || typeof window === 'undefined') return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    const isLight = theme === 'light';
    const reduceMotion = prefersReducedMotion();
    let rafId = 0;
    let width = 0;
    let height = 0;
    let isVisible = true;
    const targetPtr = { x: -1, y: -1, active: 0 };
    const smoothPtr = { x: 0, y: 0, active: 0 };

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(240, Math.floor(rect.width));
      height = Math.max(160, Math.floor(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (smoothPtr.x === 0 && smoothPtr.y === 0) {
        smoothPtr.x = width * 0.5;
        smoothPtr.y = height * 0.5;
      }
    };
    resize();

    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
    if (ro && canvas.parentElement) ro.observe(canvas.parentElement);
    window.addEventListener('resize', resize);

    const drawFrame = (time) => {
      if (!isVisible && !reduceMotion) {
        rafId = 0;
        return;
      }

      if (targetPtr.active > 0.5) {
        smoothPtr.x += (targetPtr.x - smoothPtr.x) * 0.16;
        smoothPtr.y += (targetPtr.y - smoothPtr.y) * 0.16;
        smoothPtr.active += (1 - smoothPtr.active) * 0.16;
      } else {
        smoothPtr.active += (0 - smoothPtr.active) * 0.08;
      }

      ctx.clearRect(0, 0, width, height);
      const t = reduceMotion ? 0 : time * 0.001;
      const cell = 6;
      const cols = Math.ceil(width / cell);
      const rows = Math.ceil(height / cell);
      const hoverRadius = variant === 'gate' ? 270 : variant === 'waitlist' ? 245 : 220;

      for (let r = 0; r < rows; r++) {
        const y = r * cell;
        const ny = y / Math.max(1, height);
        const bayerRow = BAYER_4X4[r & 3];

        for (let c = 0; c < cols; c++) {
          const x = c * cell;
          const nx = x / Math.max(1, width);
          const threshold = bayerRow[c & 3];

          let density = 0;
          if (variant === 'waitlist') {
            const leftCorner = Math.max(0, 1 - Math.hypot(nx * 1.15, ny * 1.25));
            const rightBottom = Math.max(0, 1 - Math.hypot((1 - nx) * 1.35, (1 - ny) * 1.35));
            const edgeDist = Math.hypot((nx - 0.54) * 1.2, (ny - 0.52) * 1.35);
            const edgeBand = Math.max(0, edgeDist - 0.28) * 0.55;
            const wave = (Math.sin(nx * 5.2 + ny * 3.1 - t * 0.65) + 1) * 0.055;
            density = 0.09 + leftCorner * 0.34 + rightBottom * 0.24 + edgeBand + wave;
          } else if (variant === 'gate') {
            const radial = Math.hypot((nx - 0.5) * 1.25, (ny - 0.5) * 1.3);
            const rim = Math.max(0, radial - 0.30) * 0.72;
            const wave = (Math.cos(nx * 4.2 - ny * 3.4 + t * 0.55) + 1) * 0.045;
            density = 0.05 + rim + wave;
          } else {
            const topWash = Math.max(0, 1 - Math.abs(ny - 0.5) * 1.65) * 0.16;
            const wave = (Math.sin(nx * 4.8 + t * 0.5) + 1) * 0.04;
            density = 0.04 + topWash + wave;
          }

          let hoverBoost = 0;
          if (smoothPtr.active > 0.01) {
            const dist = Math.hypot(x + 2 - smoothPtr.x, y + 2 - smoothPtr.y);
            if (dist < hoverRadius) {
              hoverBoost = Math.pow(1 - dist / hoverRadius, 1.45) * 0.58 * smoothPtr.active;
            }
          }

          const total = Math.min(0.95, density + hoverBoost);
          if (total <= threshold) continue;

          const baseAlpha =
            variant === 'subtle'
              ? (isLight ? 0.055 : 0.065)
              : variant === 'gate'
                ? (isLight ? 0.065 : 0.085)
                : (isLight ? 0.085 : 0.11);
          const alpha = Math.min(isLight ? 0.22 : 0.28, baseAlpha + hoverBoost * (isLight ? 0.22 : 0.26));
          const pxSize = hoverBoost > 0.2 ? 2.4 : 1.8;

          ctx.fillStyle = isLight
            ? `rgba(9, 9, 11, ${alpha.toFixed(3)})`
            : `rgba(244, 244, 245, ${alpha.toFixed(3)})`;
          ctx.fillRect(x, y, pxSize, pxSize);
        }
      }

      if (!reduceMotion && isVisible) {
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };

    const observer =
      typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(
            (entries) => {
              const vis = entries.some((entry) => entry.isIntersecting);
              isVisible = vis;
              if (vis && !reduceMotion && !rafId) {
                rafId = window.requestAnimationFrame(drawFrame);
              }
            },
            { threshold: 0.02 }
          )
        : null;
    if (observer) observer.observe(canvas);

    const parent = canvas.parentElement;
    const onMove = (e) => {
      const rect = canvas.getBoundingClientRect();
      targetPtr.x = e.clientX - rect.left;
      targetPtr.y = e.clientY - rect.top;
      targetPtr.active = 1;
      if (reduceMotion) drawFrame(0);
    };
    const onLeave = () => {
      targetPtr.active = 0;
      if (reduceMotion) drawFrame(0);
    };
    parent?.addEventListener('pointermove', onMove, { passive: true });
    parent?.addEventListener('pointerleave', onLeave, { passive: true });

    if (reduceMotion) {
      drawFrame(0);
    } else {
      rafId = window.requestAnimationFrame(drawFrame);
    }

    return () => {
      window.removeEventListener('resize', resize);
      ro?.disconnect();
      observer?.disconnect();
      parent?.removeEventListener('pointermove', onMove);
      parent?.removeEventListener('pointerleave', onLeave);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [theme, variant]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none select-none absolute inset-0 w-full h-full ${className}`}
    />
  );
};

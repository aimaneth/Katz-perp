import React, { useEffect, useRef } from 'react';
import { ArrowRight, Layers, ShieldCheck, Zap } from 'lucide-react';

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
 * Breathing geometric Katz emblem rendered in a precision halftone dot grid.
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
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 11x11 bitmap mask forming a balanced monochrome K monolith inside circular aura
    const mask = [
      '00011111000',
      '01110001110',
      '11001001011',
      '11001010011',
      '10001100001',
      '10001100001',
      '10001100001',
      '11001010011',
      '11001001011',
      '01110001110',
      '00011111000'
    ];
    // Refine interior K silhouette
    const kPoints = (gx, gy) => {
      const cx = gx - 5;
      const cy = gy - 5;
      const ringDist = Math.sqrt(cx * cx + cy * cy);
      if (ringDist >= 4.4 && ringDist <= 5.25) return 0.72;
      if (gx === 3 && gy >= 2 && gy <= 8) return 1;
      if (gx === 4 && Math.abs(gy - 5) <= 1) return 0.95;
      if (gx === 5 && (gy === 3 || gy === 4 || gy === 6 || gy === 7)) return 0.95;
      if (gx === 6 && (gy === 2 || gy === 3 || gy === 7 || gy === 8)) return 1;
      if (gx === 7 && (gy === 2 || gy === 8)) return 0.88;
      if (ringDist < 4.2) return 0.14;
      return 0;
    };

    let rafId = 0;
    const draw = (time) => {
      ctx.clearRect(0, 0, size, size);
      const t = reduceMotion ? 0 : time * 0.0018;
      const gridN = mask.length;
      const pad = 16;
      const cell = (size - pad * 2) / (gridN - 1);

      for (let gy = 0; gy < gridN; gy++) {
        for (let gx = 0; gx < gridN; gx++) {
          const weight = kPoints(gx, gy);
          if (weight <= 0) continue;
          const wave = 0.74 + 0.26 * Math.sin(t + gx * 0.42 + gy * 0.31);
          const alpha = Math.min(0.96, weight * wave);
          const radius = weight >= 0.8 ? 2.55 * (0.9 + 0.12 * wave) : 1.7;
          const x = pad + gx * cell;
          const y = pad + gy * cell;
          ctx.fillStyle = isLight
            ? `rgba(9, 9, 11, ${alpha.toFixed(3)})`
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

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [theme, size]);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: size, height: size }}
      aria-label="Katz monochrome dot-matrix emblem"
      className={`select-none ${className}`}
    />
  );
};

/**
 * Monochrome 2-panel dot-matrix Liquidity Depth comparative chart.
 */
export const HoloDepthMatrix = () => {
  const columns = 18;
  const rows = 9;

  return (
    <div className="katz-recessed rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.16em] text-zinc-400 font-semibold">
        <span>Orderbook Depth Profile</span>
        <span className="tabular-nums text-zinc-300">0.8 bps Tight Spread</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        {/* Katz Unified Execution */}
        <div className="katz-holo-card rounded-xl p-3.5 space-y-2.5" onPointerMove={handleHoloPointerMove}>
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-white tracking-wide">Katz Engine</span>
            <span className="text-zinc-300 font-mono tabular-nums">$50M+ Depth</span>
          </div>
          <div className="grid grid-cols-18 gap-1 items-end h-20" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {Array.from({ length: columns }).map((_, c) => {
              const distFromMid = Math.abs(c - (columns - 1) / 2);
              const density = Math.round(rows * (0.45 + 0.55 * (1 - distFromMid / (columns / 2))));
              return (
                <div key={c} className="flex flex-col-reverse gap-1 h-full justify-start">
                  {Array.from({ length: rows }).map((__, r) => (
                    <span
                      key={r}
                      className={`w-1.5 h-1.5 rounded-full mx-auto transition-opacity ${
                        r < density
                          ? distFromMid < 3.5
                            ? 'bg-white'
                            : 'bg-zinc-400/75'
                          : 'bg-white/[0.06]'
                      }`}
                    />
                  ))}
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            Continuous bid/ask density across size tiers with zero isolated pool cliffs.
          </p>
        </div>

        {/* Fragmented Venues */}
        <div className="katz-recessed rounded-xl p-3.5 space-y-2.5 opacity-85">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-zinc-400 tracking-wide">Other Venues</span>
            <span className="text-zinc-500 font-mono tabular-nums">Thin / Slippage</span>
          </div>
          <div className="grid gap-1 items-end h-20" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {Array.from({ length: columns }).map((_, c) => {
              const distFromMid = Math.abs(c - (columns - 1) / 2);
              const density = distFromMid < 2.2 ? 2 : Math.max(1, Math.round(rows * 0.38 * (1 - distFromMid / 12)));
              return (
                <div key={c} className="flex flex-col-reverse gap-1 h-full justify-start">
                  {Array.from({ length: rows }).map((__, r) => (
                    <span
                      key={r}
                      className={`w-1.5 h-1.5 rounded-full mx-auto ${
                        r < density ? 'bg-zinc-500/55' : 'bg-white/[0.04]'
                      }`}
                    />
                  ))}
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-zinc-500 leading-relaxed">
            Wide gaps near mark price cause severe impact on institutional tickets.
          </p>
        </div>
      </div>
    </div>
  );
};

/**
 * Monochrome Capital Efficiency dot matrix comparing 1x Unified Margin vs 5 isolated venues.
 */
export const HoloEfficiencyMatrix = () => {
  const katzCells = 36;
  const legacyBlocks = [
    { label: 'Perps Vault', active: 6 },
    { label: 'Spot Wallet', active: 4 },
    { label: 'Equities Account', active: 3 },
    { label: 'Idle Stable Reserve', active: 1 }
  ];

  return (
    <div className="katz-recessed rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.16em] text-zinc-400 font-semibold">
        <span>Collateral Utilization</span>
        <span className="tabular-nums text-zinc-300">100% Unified Backing</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div className="katz-holo-card rounded-xl p-3.5 space-y-3" onPointerMove={handleHoloPointerMove}>
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-bold text-white">Katz Unified Vault</span>
            <span className="font-mono text-zinc-200 tabular-nums">1.0x Margin Lock</span>
          </div>
          <div className="grid grid-cols-9 gap-1.5 py-1">
            {Array.from({ length: katzCells }).map((_, i) => (
              <span
                key={i}
                className={`w-2 h-2 rounded-full ${
                  i < 33 ? 'bg-white shadow-[0_0_8px_rgba(255,255,255,0.28)]' : 'bg-zinc-400/50'
                }`}
              />
            ))}
          </div>
          <p className="text-[11px] text-zinc-400 leading-relaxed">
            One USDC, SOL, or tokenized equity deposit backs perps and instant spot routes concurrently.
          </p>
        </div>

        <div className="katz-recessed rounded-xl p-3.5 space-y-2.5 opacity-85">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-zinc-400">Fragmented Accounts</span>
            <span className="font-mono text-zinc-500 tabular-nums">4x Over-Collateralized</span>
          </div>
          <div className="space-y-2 py-0.5">
            {legacyBlocks.map((b) => (
              <div key={b.label} className="space-y-1">
                <div className="flex justify-between text-[10px] text-zinc-500">
                  <span>{b.label}</span>
                  <span className="tabular-nums">{b.active * 11}% active</span>
                </div>
                <div className="grid grid-cols-9 gap-1">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <span
                      key={idx}
                      className={`h-1.5 rounded-full ${idx < b.active ? 'bg-zinc-500' : 'bg-white/[0.04]'}`}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

/**
 * Interactive 3-step monochrome architecture flow diagram.
 */
export const HoloPortfolioDiagram = ({ activeStep = 0 }) => {
  const nodes = [
    {
      step: '01',
      title: 'Deposit Once',
      subtitle: 'USDC · SOL · JitoSOL · Stock Collateral',
      icon: Layers,
      metric: 'Single Vault PDA'
    },
    {
      step: '02',
      title: 'Route Everywhere',
      subtitle: 'Perpetual CLOB + Instant Multi-Hop Spot',
      icon: Zap,
      metric: 'Sub-Second Execution'
    },
    {
      step: '03',
      title: 'Settle On-Chain',
      subtitle: 'Solana Finality · Verifiable Solvency H',
      icon: ShieldCheck,
      metric: '100% Self-Custody'
    }
  ];

  return (
    <div className="katz-recessed rounded-2xl p-5 sm:p-6 space-y-4">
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
                    ? 'katz-holo-card shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_16px_40px_-14px_rgba(0,0,0,0.85)]'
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

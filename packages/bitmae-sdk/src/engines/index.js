export const ENGINE_MODES = {
  BITMAE_SLAB: 'bitmae-slab',
  PACIFICA_PERPS: 'pacifica-perps',
  JUPITER_PERPS: 'jupiter-perps',
  DRIFT_PERPS: 'pacifica-perps'
};

/**
 * Selects the execution engine adapter based on active cluster and configuration.
 * - `devnet`: always runs Bitmae's native Pinocchio Rust Slab + MagicBlock ER engine.
 * - `mainnet-beta`: runs `pacifica-perps` (cross-margin + 38 live markets + Limit/TP-SL + Builder Codes)
 *   by default, with `jupiter-perps` (100x pool) or `bitmae-slab` selectable at runtime or via `VITE_MAINNET_ENGINE`.
 */
export function resolveActiveEngine(cluster = 'devnet', env = {}) {
  if (cluster !== 'mainnet-beta') {
    return ENGINE_MODES.BITMAE_SLAB;
  }
  const rawOverride = typeof env === 'string'
    ? env
    : (env?.VITE_MAINNET_ENGINE || env?.MAINNET_ENGINE || '');
  const override = String(rawOverride).trim().toLowerCase();
  if (override === ENGINE_MODES.BITMAE_SLAB) {
    return ENGINE_MODES.BITMAE_SLAB;
  }
  if (override === ENGINE_MODES.JUPITER_PERPS) {
    return ENGINE_MODES.JUPITER_PERPS;
  }
  return ENGINE_MODES.PACIFICA_PERPS;
}

export * from './pacifica.js';
export * from './jupiterPerps.js';
export * from './swap.js';
export * from './spot.js';
export * from './driftHistory.js';

export const ENGINE_MODES = {
  KATZ_SLAB: 'katz-slab',
  DRIFT_PERPS: 'drift-perps',
  JUPITER_PERPS: 'jupiter-perps'
};

/**
 * Selects the execution engine adapter based on active cluster and configuration.
 * - `devnet`: always runs Katz's native Pinocchio Rust Slab + MagicBlock ER engine.
 * - `mainnet-beta`: runs `drift-perps` (cross-margin + 38+ markets + limit/TP-SL + Builder Codes)
 *   by default, with `jupiter-perps` or `katz-slab` selectable via `VITE_MAINNET_ENGINE`.
 */
export function resolveActiveEngine(cluster = 'devnet', env = {}) {
  if (cluster !== 'mainnet-beta') {
    return ENGINE_MODES.KATZ_SLAB;
  }
  const rawOverride = typeof env === 'string'
    ? env
    : (env?.VITE_MAINNET_ENGINE || env?.MAINNET_ENGINE || '');
  const override = String(rawOverride).trim().toLowerCase();
  if (override === ENGINE_MODES.KATZ_SLAB) {
    return ENGINE_MODES.KATZ_SLAB;
  }
  if (override === ENGINE_MODES.JUPITER_PERPS) {
    return ENGINE_MODES.JUPITER_PERPS;
  }
  return ENGINE_MODES.DRIFT_PERPS;
}

export * from './jupiterPerps.js';
export * from './swap.js';
export * from './driftHistory.js';

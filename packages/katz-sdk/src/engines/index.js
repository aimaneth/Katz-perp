export const ENGINE_MODES = {
  KATZ_SLAB: 'katz-slab',
  JUPITER_PERPS: 'jupiter-perps'
};

/**
 * Selects the execution engine adapter based on active cluster and configuration.
 * - `devnet`: always runs Katz's native Pinocchio Rust Slab + MagicBlock ER engine.
 * - `mainnet-beta`: runs `jupiter-perps` with $0 self-funded LP by default, and flips
 *   cleanly to `katz-slab` once `VITE_MAINNET_ENGINE=katz-slab` is set post-fundraise.
 */
export function resolveActiveEngine(cluster = 'devnet', env = {}) {
  if (cluster !== 'mainnet-beta') {
    return ENGINE_MODES.KATZ_SLAB;
  }
  const override = String(
    env?.VITE_MAINNET_ENGINE || env?.MAINNET_ENGINE || ''
  ).trim().toLowerCase();
  if (override === ENGINE_MODES.KATZ_SLAB) {
    return ENGINE_MODES.KATZ_SLAB;
  }
  return ENGINE_MODES.JUPITER_PERPS;
}

export * from './jupiterPerps.js';

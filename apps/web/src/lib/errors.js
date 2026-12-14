/**
 * User-friendly error translation for Solana RPC, wallets, swaps, and Mainnet perp actions.
 */

export function isWalletRejectionError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  const code = Number(err?.code || 0);
  return (
    code === 4001 ||
    msg.includes('user rejected') ||
    msg.includes('user declined') ||
    msg.includes('rejected the request') ||
    msg.includes('cancelled by user') ||
    msg.includes('transaction cancelled')
  );
}

export function formatUserError(err, fallback = 'Something went wrong. Please retry.') {
  if (!err) return fallback;
  const raw = String(err?.message || err || '').trim();
  if (!raw) return fallback;

  if (isWalletRejectionError(err)) {
    return 'Signature cancelled in wallet.';
  }

  const lower = raw.toLowerCase();

  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('rate-limited') || lower.includes('too many requests')) {
    return 'Public RPC/quote router is temporarily busy — wait a moment and retry, or add a dedicated RPC key in Settings.';
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('abort')) {
    return 'Network timeout — check your connection and try again.';
  }
  if (lower.includes('insufficient funds') || lower.includes('insufficient lamports') || lower.includes('attempt to debit an account')) {
    return 'Insufficient SOL balance to cover rent or network fees. Keep at least 0.025 SOL for gas.';
  }
  if (lower.includes('blockhash not found') || lower.includes('block height exceeded') || lower.includes('expired')) {
    return 'Transaction blockhash expired due to network congestion. Please retry.';
  }
  if (lower.includes('account does not exist') || lower.includes('not registered') || lower.includes('404')) {
    return 'Deposit at least $10.00 USDC first to activate your Mainnet Cross-Margin account.';
  }
  if (lower.includes('below minimum') || lower.includes('min order size') || lower.includes('at least $10')) {
    return 'Order notional must be at least $10.00 USD.';
  }
  if (lower.includes('leverage')) {
    return raw.length > 140 ? 'Selected leverage exceeds market limits for this position.' : raw;
  }
  if (lower.includes('post_only') || lower.includes('post only') || lower.includes('alo')) {
    return 'Post-Only (ALO) order would match immediately against the book. Adjust limit price or use GTC/IOC.';
  }
  if (lower.includes('slippage')) {
    return 'Price moved beyond your slippage tolerance. Increase slippage or adjust limit price.';
  }
  if (lower.includes('builder_code') || lower.includes('builder code')) {
    return 'Enable Platform Fee Routing (one-time wallet signature) to trade with builder routing.';
  }
  if (lower.includes('invalid signature') || lower.includes('signature verification')) {
    return 'Wallet signature verification failed or timestamp expired. Retry signing.';
  }
  if (lower.includes('0x1') && lower.includes('custom program error')) {
    return 'Insufficient token or collateral balance for this instruction.';
  }
  if (lower.includes('simulation failed')) {
    return 'Transaction simulation failed — verify your balance, collateral, and market state before retrying.';
  }

  // Strip verbose hex/JSON RPC dumps for clean toast presentation
  const firstLine = raw.split('\n')[0].trim();
  if (firstLine.length > 180) {
    return `${firstLine.slice(0, 177)}...`;
  }
  return firstLine;
}

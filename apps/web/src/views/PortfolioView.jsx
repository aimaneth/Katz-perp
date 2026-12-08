import React, { useState, useEffect } from 'react';
import { useKatz } from '../context/KatzContext';
import { formatCompactUsd, formatSignedUsd, formatUsd, truncatePubkey } from '../lib/format';
import { Award, Shield, Zap, Layers } from 'lucide-react';

export const PortfolioView = () => {
  const {
    wallet,
    setIsConnectModalOpen,
    disconnectWallet,
    portfolioStats,
    collateral,
    collateralValuation,
    prices,
    sessionKey,
    setIsSessionModalOpen,
    revokeSessionKey,
    isDelegatedEr,
    toggleEphemeralDelegation,
    openDepositModal,
    livePositions,
    mainnetBalances,
    driftAccount,
    mainnetDelegate,
    revokeMainnetDelegate,
    referrerWallet,
    referralLink,
    copyReferralLink,
    platformConfig,
    referralStats,
    bindReferrerWallet,
    syncTraderLeaderboardStats,
    setActiveView,
    approveMainnetBuilder,
    isMainnetDrift,
    isMainnetJupiter,
    clusterConfig,
    refreshMainnetState
  } = useKatz();

  const [refInput, setRefInput] = useState(referrerWallet || '');
  const [bindingRef, setBindingRef] = useState(false);

  useEffect(() => {
    if (referrerWallet && !refInput) setRefInput(referrerWallet);
  }, [referrerWallet]);

  const solPx = Number(prices['SOL-PERP']?.price || 0);
  const jitoPx = solPx * 1.08;

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar px-4 py-5 bg-[#07080b] select-none">
      <div className="max-w-5xl mx-auto space-y-4">
        {/* Account Overview Header */}
        <div className="katz-card rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs text-zinc-500">
              {isMainnetJupiter
                ? 'Solana Mainnet Wallet'
                : isMainnetDrift
                  ? 'Solana Cross-Margin Account (Mainnet · Live)'
                  : `Solana Cross-Margin Account (${clusterConfig.shortLabel})`}
            </div>
            <div className="text-lg font-extrabold text-white tabular-nums">
              {wallet.isConnected ? truncatePubkey(wallet.address, 8, 8) : 'Not Connected'}
            </div>
            {wallet.isConnected && <div className="text-xs text-zinc-400">{wallet.name}</div>}
          </div>

          <div className="flex items-center gap-2">
            {wallet.isConnected ? (
              <>
                <button
                  type="button"
                  onClick={() => (isMainnetJupiter ? refreshMainnetState() : openDepositModal('deposit'))}
                  className="px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-xs cursor-pointer"
                >
                  {isMainnetJupiter ? 'Refresh Balances' : isMainnetDrift ? 'Deposit / Withdraw / Swap' : 'Deposit / Withdraw'}
                </button>
                <button
                  type="button"
                  onClick={disconnectWallet}
                  className="px-3.5 py-2 rounded-xl katz-surface text-zinc-300 hover:text-white font-semibold text-xs cursor-pointer"
                >
                  Disconnect
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setIsConnectModalOpen(true)}
                className="px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-xs cursor-pointer"
              >
                Connect Solana Wallet
              </button>
            )}
          </div>
        </div>

        {/* Equity Stats Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
          <div className="katz-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] text-zinc-500">{isMainnetJupiter ? 'Wallet Balance' : 'Weighted Account Equity'}</div>
            <div className="text-xl font-extrabold text-white">
              {formatUsd(isMainnetJupiter ? portfolioStats.rawCollateralUsd : portfolioStats.equity)}
            </div>
            <div className="text-[11px] text-zinc-500">
              {isMainnetJupiter ? 'Spot SOL · USDC · jitoSOL' : `Raw: ${formatUsd(portfolioStats.rawCollateralUsd)}`}
            </div>
          </div>
          <div className="katz-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] text-zinc-500">{isMainnetJupiter ? 'Active Position Margin' : 'Available Margin'}</div>
            <div className="text-xl font-extrabold text-white">
              {formatUsd(isMainnetJupiter ? portfolioStats.totalMarginUsed : portfolioStats.availableBalance)}
            </div>
            <div className="text-[11px] text-zinc-500">
              {isMainnetJupiter
                ? `Notional: ${formatUsd(portfolioStats.totalNotional)}`
                : `Used: ${formatUsd(portfolioStats.totalMarginUsed)}`}
            </div>
          </div>
          <div className="katz-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] text-zinc-500">Unrealized PnL</div>
            <div className={`text-xl font-extrabold ${portfolioStats.unrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {formatSignedUsd(portfolioStats.unrealizedPnl)}
            </div>
            <div className="text-[11px] text-zinc-500">{livePositions.length} Open Positions</div>
          </div>
          <div className="katz-card rounded-2xl p-4 space-y-1">
            <div className="text-[11px] text-zinc-500">{isMainnetJupiter ? 'Available to Trade' : 'Maintenance Margin Ratio'}</div>
            <div className="text-xl font-extrabold text-white">
              {isMainnetJupiter ? formatUsd(portfolioStats.availableBalance) : `${Math.min(999, portfolioStats.marginRatio).toFixed(1)}%`}
            </div>
            <div className="text-[11px] text-zinc-500">
              {isMainnetJupiter ? 'Atomic Wallet Settlement' : '100% MMR Liquidation Threshold'}
            </div>
          </div>
        </div>

        {/* Multi-Collateral Breakdown + On-Chain SessionKey + MagicBlock ER */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="katz-card rounded-2xl p-5 space-y-3 text-xs tabular-nums">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-zinc-400" />
                <span>{isMainnetJupiter ? 'Connected Mainnet Wallet Balances' : 'Weighted Multi-Collateral Margin'}</span>
              </span>
              <button
                type="button"
                onClick={() => (isMainnetJupiter ? refreshMainnetState() : openDepositModal('deposit'))}
                className="text-zinc-300 hover:text-white font-semibold cursor-pointer"
              >
                {isMainnetJupiter ? 'Refresh →' : 'Manage →'}
              </button>
            </div>
            <div className="space-y-2">
              {[
                { sym: 'USDC', amt: collateral.usdc, spot: mainnetBalances.usdc, raw: collateral.usdc, w: '100%', val: collateralValuation.usdcUsd },
                { sym: 'SOL', amt: collateral.sol, spot: mainnetBalances.sol, raw: collateral.sol * solPx, w: '85%', val: collateralValuation.solWeightedUsd, px: solPx },
                { sym: 'jitoSOL', amt: collateral.jitosol, spot: mainnetBalances.jitosol, raw: collateral.jitosol * jitoPx, w: '80%', val: collateralValuation.jitosolWeightedUsd, px: jitoPx }
              ].map((row) => (
                <div key={row.sym} className="katz-surface rounded-xl p-3 flex items-center justify-between">
                  <div>
                    <div className="font-bold text-white">{row.sym}</div>
                    <div className="text-[11px] text-zinc-500">
                      {isMainnetJupiter
                        ? 'Mainnet Spot Balance'
                        : isMainnetDrift
                          ? `Wallet Spot: ${row.spot.toFixed(4)} · Weight: ${row.w}`
                          : `Risk Weight: ${row.w}`}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-zinc-100">{row.amt.toFixed(isMainnetJupiter || isMainnetDrift ? 4 : 2)} {row.sym}</div>
                    <div className="text-[11px] text-zinc-400">
                      {isMainnetJupiter ? formatUsd(row.raw) : `${formatUsd(row.val)} margin power`}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            {/* SessionKey PDA Inspector */}
            <div className="katz-card rounded-2xl p-5 space-y-3 text-xs tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-zinc-400" />
                  <span>On-Chain Trade-Only SessionKey PDA</span>
                </span>
                <span className={`font-semibold ${sessionKey.active ? 'text-emerald-400' : 'text-zinc-500'}`}>
                  {sessionKey.active ? 'Authorized' : 'Inactive'}
                </span>
              </div>
              {isMainnetJupiter || isMainnetDrift ? (
                <div className="space-y-2.5">
                  <p className="text-zinc-400">
                    {isMainnetDrift
                      ? 'Cross-Margin orders settle via zero-gas signed messages or atomic on-chain settlement. Enable 1-Click Trading for zero wallet popups without granting withdrawal rights.'
                      : <>Trade-only SessionKey PDAs run on <strong className="text-zinc-200">Devnet · Beta</strong> (Katz Slab). Mainnet orders are signed individually by your connected browser wallet.</>}
                  </p>
                  {isMainnetDrift && mainnetDelegate.active && (
                    <div className="katz-surface rounded-xl p-3 space-y-1 text-[11px]">
                      <div className="flex justify-between">
                        <span className="text-zinc-500">1-Click Agent Key</span>
                        <span className="text-emerald-400 font-bold">{truncatePubkey(mainnetDelegate.delegatePubkey, 6, 6)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-zinc-500">Network Fee</span>
                        <span className="text-emerald-400 font-semibold">0.000 SOL (0-Gas Binding)</span>
                      </div>
                    </div>
                  )}
                  {isMainnetDrift && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setIsSessionModalOpen(true)}
                        className="flex-1 py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer"
                      >
                        {mainnetDelegate.active ? 'Manage 1-Click Agent' : 'Enable 1-Click Trading'}
                      </button>
                      {mainnetDelegate.active && (
                        <button
                          type="button"
                          onClick={revokeMainnetDelegate}
                          className="px-3.5 py-2.5 rounded-xl katz-surface text-rose-400 hover:text-rose-300 font-bold cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  )}
                  {isMainnetDrift && driftAccount.userExists && driftAccount.builderStatus?.configured && !driftAccount.builderStatus?.builderApproved && (
                    <button
                      type="button"
                      onClick={approveMainnetBuilder}
                      className="w-full py-2.5 rounded-xl katz-surface text-zinc-100 hover:text-white font-bold cursor-pointer"
                    >
                      Approve Platform Routing Fee
                    </button>
                  )}
                </div>
              ) : sessionKey.active ? (
                <div className="space-y-2">
                  <div className="katz-surface rounded-xl p-3 space-y-1 text-[11px]">
                    <div className="flex justify-between">
                      <span className="text-zinc-500">Delegate Pubkey</span>
                      <span className="text-zinc-200 font-semibold">{truncatePubkey(sessionKey.delegatePubkey, 6, 6)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-500">Auth Curve</span>
                      <span className="text-zinc-200">{sessionKey.authMode === 'secp256r1' ? 'Secp256r1 Passkey' : 'Ed25519 Root'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-500">On-Chain Caps</span>
                      <span className="text-zinc-200">{formatUsd(sessionKey.maxNotionalUsd, 0)} · {sessionKey.maxLeverage}x</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-500">Withdraw Permission</span>
                      <span className="text-emerald-400 font-bold">can_withdraw = false (0)</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={revokeSessionKey}
                    className="w-full py-2 rounded-xl katz-surface text-rose-400 hover:text-rose-300 font-bold cursor-pointer"
                  >
                    Revoke SessionKey Immediately
                  </button>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-zinc-400">
                    Authorize an ephemeral trade-only delegate (Ed25519 or Secp256r1 Passkey) enforced inside Pinocchio Rust with zero withdrawal capability.
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsSessionModalOpen(true)}
                    className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer"
                  >
                    Authorize 1-Click SessionKey
                  </button>
                </div>
              )}
            </div>

            {/* VIP Fee Tier Card */}
            <div className="katz-card rounded-2xl p-5 space-y-3 text-xs tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-white flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-400" />
                  <span>VIP Fee Tier</span>
                </span>
                <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold">
                  {platformConfig?.userFeeProfile?.tier || 'Bronze'} · {platformConfig?.userFeeProfile?.pointsMultiplier || 1}x Pts
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div className="katz-surface rounded-xl p-2.5">
                  <div className="text-[10px] text-zinc-500">Builder Fee</div>
                  <div className="font-bold text-white">
                    {platformConfig?.userFeeProfile?.effectiveBuilderFeeBps ?? platformConfig?.baseBuilderFeeBps ?? 5} bps
                  </div>
                </div>
                <div className="katz-surface rounded-xl p-2.5">
                  <div className="text-[10px] text-zinc-500">Swap Fee</div>
                  <div className="font-bold text-white">
                    {platformConfig?.userFeeProfile?.effectiveSwapFeeBps ?? platformConfig?.swapFeeBps ?? 20} bps
                  </div>
                </div>
                <div className="katz-surface rounded-xl p-2.5">
                  <div className="text-[10px] text-zinc-500">30d Volume</div>
                  <div className="font-bold text-white">
                    {formatCompactUsd(platformConfig?.userFeeProfile?.volume30d || 0)}
                  </div>
                </div>
              </div>
              {platformConfig?.userFeeProfile?.nextTier && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] text-zinc-400">
                    <span>Next: {platformConfig.userFeeProfile.nextTier.name}</span>
                    <span>Target {formatCompactUsd(platformConfig.userFeeProfile.nextTier.minVolumeUsd)}</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 rounded-full"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            ((platformConfig.userFeeProfile.volume30d || 0) /
                              Math.max(1, platformConfig.userFeeProfile.nextTier.minVolumeUsd)) *
                              100
                          )
                        )}%`
                      }}
                    />
                  </div>
                </div>
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => syncTraderLeaderboardStats()}
                  className="flex-1 py-2 rounded-xl katz-surface text-zinc-100 hover:text-white font-bold cursor-pointer"
                >
                  Sync Tier &amp; Points
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('leaderboard')}
                  className="px-3.5 py-2 rounded-xl katz-surface text-zinc-300 hover:text-white font-semibold cursor-pointer"
                >
                  Ranks →
                </button>
              </div>
            </div>

            {/* Referral Program Card */}
            <div className="katz-card rounded-2xl p-5 space-y-3 text-xs tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-white">Referral Program</span>
                {referralStats?.referrerWallet || referrerWallet ? (
                  <span className="text-emerald-400 font-semibold">
                    {platformConfig?.referralInviteeDiscountPct ?? 10}% Off Active
                  </span>
                ) : (
                  <span className="text-zinc-400 font-semibold">
                    {platformConfig?.referralKickbackPct ?? 20}% Kickback
                  </span>
                )}
              </div>
              <p className="text-zinc-400">
                Invite traders to earn <strong className="text-zinc-200">{platformConfig?.referralKickbackPct ?? 20}% fee kickback</strong> and Season XP, while friends unlock a{' '}
                <strong className="text-zinc-200">{platformConfig?.referralInviteeDiscountPct ?? 10}% fee discount</strong>.
              </p>

              <div className="grid grid-cols-3 gap-2">
                <div className="katz-surface rounded-xl p-2.5">
                  <div className="text-[10px] text-zinc-500">Invited</div>
                  <div className="font-bold text-white">{referralStats?.invitedCount || 0}</div>
                </div>
                <div className="katz-surface rounded-xl p-2.5">
                  <div className="text-[10px] text-zinc-500">Ref Volume</div>
                  <div className="font-bold text-white">{formatCompactUsd(referralStats?.referredVolumeUsd || 0)}</div>
                </div>
                <div className="katz-surface rounded-xl p-2.5">
                  <div className="text-[10px] text-zinc-500">Kickback</div>
                  <div className="font-bold text-emerald-400">{formatUsd(referralStats?.kickbackEarnedUsd || 0)}</div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex-1 katz-surface rounded-xl px-3 py-2 text-[11px] text-zinc-300 truncate">
                  {referralLink || 'Connect wallet to generate personal ?ref= link'}
                </div>
                <button
                  type="button"
                  onClick={copyReferralLink}
                  className="px-3.5 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer shrink-0"
                >
                  Copy Link
                </button>
              </div>

              {wallet.isConnected && !referralStats?.referrerWallet && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={refInput}
                    onChange={(e) => setRefInput(e.target.value)}
                    placeholder="Enter referrer Solana address to bind discount..."
                    className="flex-1 katz-input px-3 py-2 rounded-xl text-[11px] text-white placeholder-zinc-500"
                  />
                  <button
                    type="button"
                    disabled={bindingRef || !refInput.trim()}
                    onClick={async () => {
                      setBindingRef(true);
                      try {
                        await bindReferrerWallet(refInput);
                      } finally {
                        setBindingRef(false);
                      }
                    }}
                    className="px-3 py-2 rounded-xl katz-surface text-zinc-100 hover:text-white font-bold cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {bindingRef ? '...' : 'Bind Code'}
                  </button>
                </div>
              )}
              {referralStats?.referrerWallet && (
                <div className="text-[11px] text-zinc-400">
                  Bound Referrer: <strong className="text-zinc-200">{truncatePubkey(referralStats.referrerWallet, 6, 6)}</strong>
                </div>
              )}
            </div>

            {/* MagicBlock Ephemeral Rollup Delegation */}
            <div className="katz-card rounded-2xl p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-white flex items-center gap-2">
                  <Zap className="w-4 h-4 text-zinc-400" />
                  <span>MagicBlock Ephemeral Rollup</span>
                </span>
                <span className={`font-semibold ${isDelegatedEr ? 'text-emerald-400' : 'text-zinc-500'}`}>
                  {isDelegatedEr ? 'Delegated (~14ms)' : 'Solana L1'}
                </span>
              </div>
              <p className="text-zinc-400">
                {isMainnetJupiter || isMainnetDrift
                  ? 'MagicBlock Ephemeral Rollup delegation runs on Devnet · Beta (Katz Slab) and unlocks on Mainnet once native Slab mode is enabled.'
                  : <>Delegate MarginAccount PDA to MagicBlock ER (<code className="text-zinc-300">DELeGGv...SaeSh</code>) for gasless sub-50ms matching, then commit atomically back to Solana L1.</>}
              </p>
              {!isMainnetJupiter && !isMainnetDrift && (
                <button
                  type="button"
                  onClick={toggleEphemeralDelegation}
                  className="w-full py-2 rounded-xl katz-surface text-zinc-100 hover:text-white font-bold cursor-pointer"
                >
                  {isDelegatedEr ? 'Commit & Undelegate to L1' : 'Delegate Account to MagicBlock ER'}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

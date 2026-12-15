import React, { useCallback, useEffect, useState } from 'react';
import { SPOT_TOKEN_CATALOG } from '@bitmae/sdk';
import { useBitmae } from '../context/BitmaeContext';
import {
  createFeedPostSigned,
  deleteFeedPostSigned,
  fetchFeedPostsData,
  toggleFeedLikeSigned
} from '../lib/platformApi';
import { formatPairText, formatPrice, formatSignedUsd, formatUsd, truncatePubkey } from '../lib/format';
import { formatUserError } from '../lib/errors';
import { CoinIcon } from '../components/ui/BitmaeMark';
import { MarketPairLabel } from '../components/ui/MarketPairLabel';
import {
  ArrowUpRight,
  Heart,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2
} from 'lucide-react';

function timeAgo(ts) {
  const diff = Math.max(0, Math.floor((Date.now() - Number(ts || 0)) / 1000));
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export const FeedView = () => {
  const {
    wallet,
    setIsConnectModalOpen,
    markets,
    activeMarket,
    livePositions,
    platformConfig,
    isMainnetLive,
    copyTradeSetup,
    pushToast
  } = useBitmae();

  const composerMarkets = isMainnetLive ? markets.filter((m) => m.marketKind !== 1) : markets;

  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterMarket, setFilterMarket] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all'); // 'all' | 'perps' | 'spot'
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [sort, setSort] = useState('latest');

  // Composer state
  const [postMarketId, setPostMarketId] = useState(activeMarket?.id || 'SOL-PERP');
  const isSpotPost = String(postMarketId || '').toUpperCase().endsWith('-SPOT');
  const [side, setSide] = useState('LONG');
  const [leverage, setLeverage] = useState('10');
  const [handle, setHandle] = useState('');
  const [body, setBody] = useState('');
  const [attachPosMarket, setAttachPosMarket] = useState('');
  const [posting, setPosting] = useState(false);

  // Thread replies state
  const [openThreadId, setOpenThreadId] = useState('');
  const [repliesByParent, setRepliesByParent] = useState({});
  const [replyText, setReplyText] = useState('');
  const [replying, setReplying] = useState(false);

  const loadPosts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchFeedPostsData({
        market: filterMarket,
        wallet: wallet.isConnected ? wallet.address : '',
        sort,
        verifiedOnly,
        limit: 40
      });
      setPosts(res.posts || []);
    } catch {
      // ignore transient error
    } finally {
      setLoading(false);
    }
  }, [filterMarket, sort, verifiedOnly, wallet.isConnected, wallet.address]);

  useEffect(() => {
    loadPosts();
  }, [loadPosts]);

  const loadReplies = async (parentId) => {
    if (!parentId) return;
    try {
      const res = await fetchFeedPostsData({
        parentId,
        wallet: wallet.isConnected ? wallet.address : '',
        sort: 'latest',
        limit: 30
      });
      setRepliesByParent((prev) => ({ ...prev, [parentId]: res.posts || [] }));
    } catch {}
  };

  const handleCreatePost = async (e) => {
    e.preventDefault();
    if (!wallet.isConnected) {
      setIsConnectModalOpen(true);
      return;
    }
    const clean = body.trim();
    if (clean.length < 2) return;
    setPosting(true);
    try {
      const res = await createFeedPostSigned({
        wallet,
        payload: {
          handle: handle.trim(),
          marketId: postMarketId,
          side,
          leverage: isSpotPost ? 1 : Number(leverage || 1),
          body: clean,
          ...(attachPosMarket ? { attachPositionMarketId: attachPosMarket } : {})
        }
      });
      if (res?.post) {
        setPosts((prev) => [res.post, ...prev]);
        setBody('');
        setAttachPosMarket('');
        pushToast('Thread Published', 'Signed off-chain with zero SOL gas', 'success');
      }
    } catch (err) {
      pushToast('Post Failed', formatUserError(err), 'error');
    } finally {
      setPosting(false);
    }
  };

  const handleToggleLike = async (post) => {
    if (!wallet.isConnected) {
      setIsConnectModalOpen(true);
      return;
    }
    try {
      const res = await toggleFeedLikeSigned({ wallet, postId: post.id });
      setPosts((prev) =>
        prev.map((p) =>
          p.id === post.id ? { ...p, likedByMe: res.liked, likesCount: res.likesCount } : p
        )
      );
      if (openThreadId && repliesByParent[openThreadId]) {
        setRepliesByParent((prev) => ({
          ...prev,
          [openThreadId]: prev[openThreadId].map((r) =>
            r.id === post.id ? { ...r, likedByMe: res.liked, likesCount: res.likesCount } : r
          )
        }));
      }
    } catch (err) {
      pushToast('Like Failed', formatUserError(err), 'error');
    }
  };

  const handleDelete = async (post) => {
    if (!wallet.isConnected) return;
    try {
      await deleteFeedPostSigned({ wallet, postId: post.id });
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
      if (post.parentId) {
        setRepliesByParent((prev) => ({
          ...prev,
          [post.parentId]: (prev[post.parentId] || []).filter((r) => r.id !== post.id)
        }));
        setPosts((prev) =>
          prev.map((p) =>
            p.id === post.parentId ? { ...p, repliesCount: Math.max(0, p.repliesCount - 1) } : p
          )
        );
      }
      pushToast('Post Deleted', '', 'info');
    } catch (err) {
      pushToast('Delete Failed', formatUserError(err), 'error');
    }
  };

  const handleSendReply = async (parentPost) => {
    if (!wallet.isConnected) {
      setIsConnectModalOpen(true);
      return;
    }
    const clean = replyText.trim();
    if (clean.length < 2) return;
    setReplying(true);
    try {
      const res = await createFeedPostSigned({
        wallet,
        payload: {
          handle: handle.trim(),
          marketId: parentPost.marketId,
          side: 'NEUTRAL',
          leverage: 1,
          body: clean,
          parentId: parentPost.id
        }
      });
      if (res?.post) {
        setReplyText('');
        setRepliesByParent((prev) => ({
          ...prev,
          [parentPost.id]: [res.post, ...(prev[parentPost.id] || [])]
        }));
        setPosts((prev) =>
          prev.map((p) => (p.id === parentPost.id ? { ...p, repliesCount: p.repliesCount + 1 } : p))
        );
      }
    } catch (err) {
      pushToast('Reply Failed', formatUserError(err), 'error');
    } finally {
      setReplying(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto thin-scrollbar px-4 py-5 bg-[#07080b] select-none pb-20 sm:pb-6">
      <div className="max-w-4xl mx-auto space-y-4">
        {/* Composer Card */}
        <form onSubmit={handleCreatePost} className="bitmae-card rounded-2xl p-4 sm:p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-400" />
              <span className="text-sm font-extrabold text-white">Bitmae Trader Feed &amp; Verified Setups</span>
            </div>
            <span className="text-[10px] text-zinc-500">Wallet-signed · 0 SOL gas</span>
          </div>

          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={500}
            rows={3}
            placeholder="Share your trade thesis, entry/TP/SL levels, or attach a live verified Cross-Margin position..."
            className="w-full bitmae-input rounded-xl p-3 text-xs text-white placeholder-zinc-500 resize-none focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={postMarketId}
              onChange={(e) => setPostMarketId(e.target.value)}
              className="bitmae-input px-2.5 py-2 rounded-lg text-white font-semibold cursor-pointer"
            >
              <optgroup label="Perpetuals" className="bg-[#0e1017] text-zinc-400">
                {composerMarkets.map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#0e1017] text-white">
                    {formatPairText(m)}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Spot &amp; Tokenized Stocks" className="bg-[#0e1017] text-zinc-400">
                {SPOT_TOKEN_CATALOG.filter((t) => t.symbol !== 'USDC').map((t) => (
                  <option key={t.mint} value={`${t.symbol}-SPOT`} className="bg-[#0e1017] text-white">
                    {t.symbol}/USDC Spot
                  </option>
                ))}
              </optgroup>
            </select>

            <div className="flex rounded-lg bg-[#0e1017] p-0.5 font-bold">
              {[
                { id: 'LONG', label: isSpotPost ? 'Bull' : 'Long', activeCls: 'bg-emerald-500/20 text-emerald-300' },
                { id: 'NEUTRAL', label: 'Idea', activeCls: 'bg-white/[0.12] text-white' },
                { id: 'SHORT', label: isSpotPost ? 'Bear' : 'Short', activeCls: 'bg-rose-500/20 text-rose-300' }
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSide(s.id)}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    side === s.id ? s.activeCls : 'text-zinc-500 hover:text-zinc-200'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {!isSpotPost && side !== 'NEUTRAL' && (
              <input
                type="number"
                min="1"
                max="100"
                value={leverage}
                onChange={(e) => setLeverage(e.target.value)}
                className="bitmae-input px-2.5 py-2 rounded-lg text-white w-16 text-center font-bold tabular-nums"
                title="Leverage (x)"
              />
            )}

            {livePositions.length > 0 && (
              <select
                value={attachPosMarket}
                onChange={(e) => setAttachPosMarket(e.target.value)}
                className="bitmae-input px-2.5 py-2 rounded-lg text-emerald-300 font-semibold cursor-pointer"
              >
                <option value="" className="bg-[#0e1017] text-zinc-400">
                  + Verify Open Position
                </option>
                {livePositions.map((p) => (
                  <option key={p.marketId} value={p.marketId} className="bg-[#0e1017] text-white">
                    {formatPairText(p.pair || p.marketId)} ({p.isLong ? 'Long' : 'Short'} {formatSignedUsd(p.unrealizedPnl)})
                  </option>
                ))}
              </select>
            )}

            <input
              type="text"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="Alias (optional)"
              maxLength={24}
              className="bitmae-input px-2.5 py-2 rounded-lg text-white placeholder-zinc-500 w-32"
            />

            <button
              type="submit"
              disabled={posting || (wallet.isConnected && body.trim().length < 2)}
              className="ml-auto px-4 py-2 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{wallet.isConnected ? (posting ? 'Signing...' : 'Post Thread') : 'Connect to Post'}</span>
            </button>
          </div>
        </form>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterMarket('')}
              className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                !filterMarket ? 'bg-white/[0.12] text-white' : 'bitmae-surface text-zinc-400 hover:text-white'
              }`}
            >
              All Markets
            </button>
            <button
              type="button"
              onClick={() => setFilterMarket(activeMarket?.id || 'SOL-PERP')}
              className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                filterMarket === activeMarket?.id ? 'bg-white/[0.12] text-white' : 'bitmae-surface text-zinc-400 hover:text-white'
              }`}
            >
              {formatPairText(activeMarket)}
            </button>
            <div className="flex rounded-lg bg-[#0e1017] p-0.5 font-semibold">
              {[
                { id: 'all', label: 'All' },
                { id: 'perps', label: 'Perps' },
                { id: 'spot', label: 'Spot' }
              ].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setCategoryFilter(c.id);
                    if (c.id !== 'all') setFilterMarket('');
                  }}
                  className={`px-2.5 py-1 rounded-md cursor-pointer ${
                    categoryFilter === c.id ? 'bg-white/[0.12] text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setVerifiedOnly((v) => !v)}
              className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1 cursor-pointer ${
                verifiedOnly ? 'bg-emerald-500/20 text-emerald-300' : 'bitmae-surface text-zinc-400 hover:text-white'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Verified Positions Only</span>
            </button>
          </div>

          <div className="flex items-center gap-1">
            {[
              { id: 'latest', label: 'Latest' },
              { id: 'top', label: 'Top Liked' }
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSort(s.id)}
                className={`px-2.5 py-1.5 rounded-lg font-semibold cursor-pointer ${
                  sort === s.id ? 'bg-white/[0.12] text-white' : 'bitmae-surface text-zinc-400 hover:text-white'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Feed Thread List */}
        {(() => {
          const visiblePosts = posts.filter((p) => {
            const isSpot = String(p.marketId || '').toUpperCase().endsWith('-SPOT');
            if (categoryFilter === 'spot') return isSpot;
            if (categoryFilter === 'perps') return !isSpot;
            return true;
          });
          if (loading) {
            return <div className="bitmae-card rounded-2xl p-8 text-center text-xs text-zinc-500">Loading community threads...</div>;
          }
          if (visiblePosts.length === 0) {
            return (
              <div className="bitmae-card rounded-2xl p-8 text-center space-y-2">
                <div className="text-xs font-semibold text-zinc-300">No threads posted yet.</div>
                <p className="text-[11px] text-zinc-500">
                  Be the first to share a setup or attach a live Cross-Margin position above.
                </p>
              </div>
            );
          }
          return (
          <div className="space-y-3">
            {visiblePosts.map((post) => {
              const postIsSpot = String(post.marketId || '').toUpperCase().endsWith('-SPOT');
              const m = markets.find((mk) => mk.id === post.marketId);
              const iconSym = m?.symbol || (postIsSpot ? post.marketId.slice(0, -5) : 'SOL');
              const canDelete =
                wallet.isConnected &&
                (post.authorWallet === wallet.address || platformConfig.isAdmin);
              const isOpen = openThreadId === post.id;
              const replies = repliesByParent[post.id] || [];

              return (
                <article key={post.id} className="bitmae-card rounded-2xl p-4 space-y-3 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <CoinIcon symbol={iconSym} size="w-7 h-7" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-white">
                            {post.authorHandle || truncatePubkey(post.authorWallet, 5, 5)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] font-semibold text-zinc-300">
                            {post.authorTier || 'Bronze'}
                          </span>
                          <span className="text-[10px] text-zinc-500">{timeAgo(post.createdAt)}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <MarketPairLabel market={post.marketId} className="font-bold text-zinc-300 text-[11px]" />
                          {post.side !== 'NEUTRAL' && (
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                              post.side === 'LONG' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                            }`}>
                              {postIsSpot ? (post.side === 'LONG' ? 'BULL' : 'BEAR') : `${post.side} ${post.leverage}x`}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => copyTradeSetup({ marketId: post.marketId, isLong: post.side !== 'SHORT' })}
                      className="px-2.5 py-1.5 rounded-lg bitmae-surface text-zinc-200 hover:text-white font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <span>Copy Setup</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  </div>

                  <p className="text-zinc-200 leading-relaxed whitespace-pre-wrap break-words select-text">
                    {post.body}
                  </p>

                  {post.verifiedPosition && (
                    <div className="bitmae-surface rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 border border-emerald-500/20 tabular-nums">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                        <div>
                          <div className="text-[11px] font-bold text-white flex items-center gap-1.5">
                            <span>Verified Live Position · {formatPairText(post.verifiedPosition.marketId)}</span>
                            <span className={post.verifiedPosition.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}>
                              {post.verifiedPosition.side} {post.verifiedPosition.leverage}x
                            </span>
                          </div>
                          <div className="text-[10px] text-zinc-400">
                            Size {formatUsd(post.verifiedPosition.sizeUsd)} · Entry ${formatPrice(post.verifiedPosition.entryPrice)}
                          </div>
                        </div>
                      </div>
                      <span className={`font-extrabold text-xs ${
                        Number(post.verifiedPosition.unrealizedPnl) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}>
                        {formatSignedUsd(post.verifiedPosition.unrealizedPnl)}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1 text-[11px] text-zinc-400">
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => handleToggleLike(post)}
                        className={`flex items-center gap-1.5 cursor-pointer transition-colors ${
                          post.likedByMe ? 'text-rose-400 font-bold' : 'hover:text-white'
                        }`}
                      >
                        <Heart className={`w-3.5 h-3.5 ${post.likedByMe ? 'fill-rose-400' : ''}`} />
                        <span>{post.likesCount}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (isOpen) {
                            setOpenThreadId('');
                          } else {
                            setOpenThreadId(post.id);
                            loadReplies(post.id);
                          }
                        }}
                        className="flex items-center gap-1.5 hover:text-white cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>{post.repliesCount} {post.repliesCount === 1 ? 'Reply' : 'Replies'}</span>
                      </button>
                    </div>

                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => handleDelete(post)}
                        className="text-zinc-500 hover:text-rose-400 flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>

                  {isOpen && (
                    <div className="pt-3 border-t border-white/[0.06] space-y-2.5">
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          maxLength={500}
                          placeholder="Write a signed reply..."
                          className="flex-1 bitmae-input px-3 py-2 rounded-lg text-white placeholder-zinc-500"
                        />
                        <button
                          type="button"
                          disabled={replying || (wallet.isConnected && replyText.trim().length < 2)}
                          onClick={() => handleSendReply(post)}
                          className="px-3 py-2 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-bold cursor-pointer disabled:opacity-50"
                        >
                          {replying ? '...' : 'Reply'}
                        </button>
                      </div>

                      {replies.length === 0 ? (
                        <div className="text-[11px] text-zinc-500">No replies yet.</div>
                      ) : (
                        <div className="space-y-2 pl-3 border-l border-white/[0.08]">
                          {replies.map((r) => (
                            <div key={r.id} className="bitmae-surface rounded-xl p-2.5 space-y-1">
                              <div className="flex items-center justify-between text-[10px]">
                                <span className="font-bold text-zinc-200">
                                  {r.authorHandle || truncatePubkey(r.authorWallet, 5, 5)}
                                </span>
                                <span className="text-zinc-500">{timeAgo(r.createdAt)}</span>
                              </div>
                              <p className="text-[11px] text-zinc-300 select-text">{r.body}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
          );
        })()}
      </div>
    </div>
  );
};

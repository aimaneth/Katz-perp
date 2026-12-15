import React, { useCallback, useEffect, useState } from 'react';
import { useBitmae } from '../../context/BitmaeContext';
import { createFeedPostSigned, deleteFeedPostSigned, fetchFeedPostsData, toggleFeedLikeSigned } from '../../lib/platformApi';
import { formatUserError } from '../../lib/errors';
import { truncatePubkey } from '../../lib/format';
import { MarketPairLabel } from '../ui/MarketPairLabel';
import { ArrowUpRight, Heart, MessageSquare, RefreshCw, Send, Trash2 } from 'lucide-react';

function timeAgo(ts) {
  const diff = Math.max(0, Math.floor((Date.now() - Number(ts || 0)) / 1000));
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

export const SpotFeedPanel = ({ selectedToken, fullWidth = false, edgeToEdge = false }) => {
  const { wallet, setIsConnectModalOpen, setActiveView, platformConfig, pushToast } = useBitmae();

  const [tab, setTab] = useState('all'); // 'all' | 'token'
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState('');
  const [side, setSide] = useState('LONG'); // 'LONG' | 'NEUTRAL' | 'SHORT'
  const [posting, setPosting] = useState(false);

  const spotMarketKey = `${String(selectedToken?.symbol || 'SOL').toUpperCase()}-SPOT`;

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchFeedPostsData({
        market: tab === 'token' ? spotMarketKey : '',
        wallet: wallet.isConnected ? wallet.address : '',
        sort: 'latest',
        limit: 25
      });
      setPosts(res.posts || []);
    } catch {
      // preserve current threads on transient network glitch
    } finally {
      setLoading(false);
    }
  }, [tab, spotMarketKey, wallet.isConnected, wallet.address]);

  useEffect(() => {
    loadFeed();
  }, [loadFeed]);

  const handlePost = async (e) => {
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
          marketId: spotMarketKey,
          side,
          leverage: 1,
          body: clean
        }
      });
      if (res?.post) {
        setPosts((prev) => [res.post, ...prev]);
        setBody('');
        pushToast('Posted to Feed', `${selectedToken?.symbol || 'Spot'} thread published (0 SOL gas)`, 'success');
      }
    } catch (err) {
      pushToast('Post Failed', formatUserError(err), 'error');
    } finally {
      setPosting(false);
    }
  };

  const handleLike = async (post) => {
    if (!wallet.isConnected) {
      setIsConnectModalOpen(true);
      return;
    }
    try {
      const res = await toggleFeedLikeSigned({ wallet, postId: post.id });
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, likedByMe: res.liked, likesCount: res.likesCount } : p))
      );
    } catch (err) {
      pushToast('Like Failed', formatUserError(err), 'error');
    }
  };

  const handleDelete = async (post) => {
    if (!wallet.isConnected) return;
    try {
      await deleteFeedPostSigned({ wallet, postId: post.id });
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
      pushToast('Post Deleted', '', 'info');
    } catch (err) {
      pushToast('Delete Failed', formatUserError(err), 'error');
    }
  };

  return (
    <div
      className={`${
        fullWidth ? 'w-full flex-1' : 'w-[280px] xl:w-[296px] shrink-0'
      } h-full ${edgeToEdge ? 'bg-[#07090d]' : 'bitmae-card rounded-xl'} flex flex-col text-xs select-none overflow-hidden`}
    >
      {/* Header matching DepthLadder h-[38px] */}
      <div className="h-[38px] px-3 flex items-center justify-between gap-2 shrink-0 bg-white/[0.015]">
        <div className="flex items-center gap-1 min-w-0">
          {[
            { id: 'all', label: 'All Feed' },
            { id: 'token', label: selectedToken?.symbol || 'Token' }
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-2 py-1 rounded-lg text-xs font-semibold cursor-pointer truncate transition-colors ${
                tab === t.id ? 'bg-white/[0.09] text-white' : 'text-zinc-500 hover:text-zinc-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => loadFeed()}
            className="p-1 rounded-md text-zinc-500 hover:text-white cursor-pointer"
            title="Refresh Feed"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setActiveView('feed')}
            className="px-1.5 py-0.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[10px] font-bold text-zinc-300 flex items-center gap-0.5 cursor-pointer"
            title="Open Full Community Feed"
          >
            <span>Full</span>
            <ArrowUpRight className="w-2.5 h-2.5" />
          </button>
        </div>
      </div>

      {/* Quick Inline Thread Composer */}
      <form onSubmit={handlePost} className="p-2.5 border-b border-white/[0.05] space-y-2 shrink-0">
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={360}
          rows={2}
          placeholder={`Share a ${selectedToken?.symbol || 'Spot'} setup or thesis...`}
          className="w-full bitmae-input rounded-lg px-2.5 py-1.5 text-[11px] text-white placeholder-zinc-500 resize-none focus:outline-none"
        />
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-0.5 rounded-lg bg-[#0e1017] p-0.5 text-[10px] font-bold">
            {[
              { id: 'LONG', label: 'Bull', cls: 'bg-emerald-500/20 text-emerald-300' },
              { id: 'NEUTRAL', label: 'Idea', cls: 'bg-white/[0.12] text-white' },
              { id: 'SHORT', label: 'Bear', cls: 'bg-rose-500/20 text-rose-300' }
            ].map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSide(s.id)}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  side === s.id ? s.cls : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <button
            type="submit"
            disabled={posting || (wallet.isConnected && body.trim().length < 2)}
            className="px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-[10px] flex items-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Send className="w-2.5 h-2.5" />
            <span>{posting ? '...' : 'Post'}</span>
          </button>
        </div>
      </form>

      {/* Scrollable Threads List */}
      <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-2 space-y-2">
        {loading && posts.length === 0 ? (
          <div className="py-8 text-center text-[11px] text-zinc-500">Loading community feed...</div>
        ) : posts.length === 0 ? (
          <div className="py-8 px-3 text-center text-[11px] text-zinc-500">
            No posts for {selectedToken?.symbol || 'this asset'} yet. Be the first to post above.
          </div>
        ) : (
          posts.map((post) => (
            <article key={post.id} className="bitmae-surface rounded-xl p-2.5 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-bold text-white truncate">
                    {post.authorHandle || truncatePubkey(post.authorWallet, 4, 4)}
                  </span>
                  <span className="px-1 py-0.2 rounded bg-white/[0.06] text-[9px] text-zinc-400 shrink-0">
                    {post.authorTier || 'Bronze'}
                  </span>
                </div>
                <span className="text-[10px] text-zinc-500 shrink-0 tabular-nums">{timeAgo(post.createdAt)}</span>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <MarketPairLabel market={post.marketId} className="text-[10px] font-bold text-zinc-300" />
                {post.side !== 'NEUTRAL' && (
                  <span
                    className={`px-1 py-0.5 rounded text-[9px] font-extrabold ${
                      post.side === 'LONG' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                    }`}
                  >
                    {post.side === 'LONG' ? 'BULL' : 'BEAR'}
                  </span>
                )}
              </div>

              <p className="text-zinc-200 leading-snug line-clamp-4 break-words select-text">{post.body}</p>

              <div className="flex items-center justify-between pt-0.5 text-[10px] text-zinc-500 tabular-nums">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleLike(post)}
                    className={`flex items-center gap-1 cursor-pointer ${
                      post.likedByMe ? 'text-rose-400 font-bold' : 'hover:text-zinc-200'
                    }`}
                  >
                    <Heart className={`w-3 h-3 ${post.likedByMe ? 'fill-rose-400' : ''}`} />
                    <span>{post.likesCount || 0}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView('feed')}
                    className="flex items-center gap-1 hover:text-zinc-200 cursor-pointer"
                  >
                    <MessageSquare className="w-3 h-3" />
                    <span>{post.repliesCount || 0}</span>
                  </button>
                </div>
                {wallet.isConnected && (post.authorWallet === wallet.address || platformConfig?.isAdmin) && (
                  <button
                    type="button"
                    onClick={() => handleDelete(post)}
                    className="text-zinc-500 hover:text-rose-400 p-0.5 cursor-pointer"
                    title="Delete thread"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </article>
          ))
        )}
      </div>
    </div>
  );
};

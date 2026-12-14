export const loadLandingView = () => import('../views/LandingView').then((m) => ({ default: m.LandingView }));
export const loadWaitlistGateView = () =>
  import('../views/WaitlistGateView').then((m) => ({ default: m.WaitlistGateView }));
export const loadSpotView = () => import('../views/SpotView').then((m) => ({ default: m.SpotView }));
export const loadMarketsView = () => import('../views/MarketsView').then((m) => ({ default: m.MarketsView }));
export const loadLeaderboardView = () => import('../views/LeaderboardView').then((m) => ({ default: m.LeaderboardView }));
export const loadFeedView = () => import('../views/FeedView').then((m) => ({ default: m.FeedView }));
export const loadAdminView = () => import('../views/AdminView').then((m) => ({ default: m.AdminView }));
export const loadSlabRiskView = () => import('../views/SlabRiskView').then((m) => ({ default: m.SlabRiskView }));
export const loadPortfolioView = () => import('../views/PortfolioView').then((m) => ({ default: m.PortfolioView }));

const PREFETCH_MAP = {
  landing: loadLandingView,
  waitlist: loadWaitlistGateView,
  spot: loadSpotView,
  markets: loadMarketsView,
  leaderboard: loadLeaderboardView,
  feed: loadFeedView,
  admin: loadAdminView,
  slab: loadSlabRiskView,
  portfolio: loadPortfolioView
};

const prefetched = new Set();

export function prefetchView(viewId) {
  const loader = PREFETCH_MAP[viewId];
  if (!loader || prefetched.has(viewId)) return;
  prefetched.add(viewId);
  Promise.resolve()
    .then(() => loader())
    .catch(() => {
      prefetched.delete(viewId);
    });
}

import { useState, useEffect } from 'react';

export function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia(query);
    const onChange = (e) => setMatches(e.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);

  return matches;
}

export function useViewportLayout() {
  const isCompactLandscape = useMediaQuery('(max-height: 500px) and (pointer: coarse)');
  const isMin744 = useMediaQuery('(min-width: 744px)');
  const isMin1024 = useMediaQuery('(min-width: 1024px)');
  const isMin1280 = useMediaQuery('(min-width: 1280px)');

  return {
    isCompactLandscape,
    isTabletPortrait: isMin744 && !isMin1024 && !isCompactLandscape,
    isTabletOrUp: isMin744 && !isCompactLandscape,
    isDesktopWorkstation: isMin1024 && !isCompactLandscape,
    isWideWorkstation: isMin1280 && !isCompactLandscape,
    isPhone: !isMin744 || isCompactLandscape
  };
}

import React from 'react';
import { useBitmae } from '../../context/BitmaeContext';
import { useViewportLayout } from '../../hooks/useMediaQuery';
import { prefetchView } from '../../lib/viewLoaders';
import { ArrowLeftRight, BarChart2, Layers, MessageSquare, Briefcase } from 'lucide-react';

export const MobileBottomNav = () => {
  const { activeView, setActiveView } = useBitmae();
  const { isTabletOrUp, isCompactLandscape } = useViewportLayout();

  if (isTabletOrUp || isCompactLandscape) return null;

  const items = [
    { id: 'trade', label: 'Perps', icon: BarChart2 },
    { id: 'spot', label: 'Spot', icon: ArrowLeftRight },
    { id: 'markets', label: 'Markets', icon: Layers },
    { id: 'feed', label: 'Feed', icon: MessageSquare },
    { id: 'portfolio', label: 'Account', icon: Briefcase }
  ];

  return (
    <nav className="grid grid-cols-5 bg-[#0b0d12]/95 backdrop-blur-xl shadow-[0_-4px_20px_rgba(0,0,0,0.6)] safe-pb-nav pt-2 shrink-0 select-none z-40">
      {items.map((item) => {
        const Icon = item.icon;
        const active = activeView === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onMouseEnter={() => prefetchView(item.id)}
            onTouchStart={() => prefetchView(item.id)}
            onClick={() => setActiveView(item.id)}
            className={`flex flex-col items-center justify-center gap-1 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
              active ? 'text-white' : 'text-zinc-500 hover:text-zinc-300'
            }`}
          >
            <Icon className="w-4 h-4" />
            <span>{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
};

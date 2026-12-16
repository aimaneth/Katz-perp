import React from 'react';
import { BitmaeMark } from '../ui/BitmaeMark';

/**
 * Monochrome Bitmae chart watermark:
 * - Centered watermark on desktop/tablet (`md+`)
 * - Positioned cleanly above the bottom 20% volume histogram on mobile (`<md`)
 */
export const ChartWatermark = ({ isLight = false }) => (
  <>
    <div
      className="hidden md:flex pointer-events-none select-none absolute inset-0 right-14 bottom-7 z-0 items-center justify-center"
      style={{ color: isLight ? 'rgba(9, 9, 11, 0.075)' : 'rgba(255, 255, 255, 0.065)' }}
      aria-hidden="true"
    >
      <div className="flex items-center gap-3">
        <BitmaeMark className="w-11 h-11 lg:w-14 lg:h-14 shrink-0" />
        <span className="font-extrabold text-3xl lg:text-4xl tracking-tight leading-none">
          Bitmae
        </span>
      </div>
    </div>

    <div
      className="flex md:hidden pointer-events-none select-none absolute left-3 bottom-[calc(21%+30px)] z-0 items-center gap-2"
      style={{ color: isLight ? 'rgba(9, 9, 11, 0.16)' : 'rgba(255, 255, 255, 0.14)' }}
      aria-hidden="true"
    >
      <BitmaeMark className="w-5 h-5 shrink-0" />
      <span className="font-extrabold text-[15px] tracking-tight leading-none">Bitmae</span>
    </div>
  </>
);

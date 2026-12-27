'use client';

import React, { useEffect, useState } from 'react';
import { isChristmasSeason } from '../../lib/seasonalEvents';
import {
  LogoFireworksSvg,
  SantaHatSvg,
  useOptionalSeasonalEvent,
} from '../events/SeasonalEventProvider';

export { isChristmasSeason };

interface GMMLogoProps {
  className?: string;
  size?: number;
  showText?: boolean;
  textClassName?: string;
  subtextClassName?: string;
  /** Optional override to force/hide the seasonal Santa hat for previewing */
  showSantaHat?: boolean;
}

export const GMMLogo: React.FC<GMMLogoProps> = ({
  className = '',
  size = 42,
  showText = false,
  textClassName = '',
  subtextClassName = '',
  showSantaHat,
}) => {
  const seasonal = useOptionalSeasonalEvent();
  const [fallbackHoliday, setFallbackHoliday] = useState(false);

  useEffect(() => {
    if (!seasonal) {
      setFallbackHoliday(isChristmasSeason());
    }
  }, [seasonal]);

  const activeHolidayHat = seasonal
    ? seasonal.activeEvent?.logoAccessory === 'santa-hat'
    : fallbackHoliday;
  const renderSantaHat = showSantaHat ?? activeHolidayHat;
  const renderFireworks =
    !renderSantaHat &&
    size >= 28 &&
    Boolean(seasonal?.showEffects && seasonal.activeEvent?.logoAccessory === 'fireworks');
  const seasonalSubtitle =
    seasonal?.showEffects && seasonal.activeEvent?.logoSubtitle
      ? seasonal.activeEvent.logoSubtitle
      : null;

  return (
    <div className={`flex items-center gap-3 ${className}`}>
      {/* Icon Emblem Container */}
      <div
        className="relative shrink-0 flex items-center justify-center transition-transform duration-300 hover:scale-105 active:scale-95 group overflow-visible"
        style={{ width: size, height: size }}
      >
        <svg
          width={size}
          height={size}
          viewBox="0 0 100 100"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="w-full h-full overflow-visible"
        >
          <defs>
            <linearGradient id="backCardGrad" x1="0" y1="0" x2="100" y2="100" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#40A9FF" />
              <stop offset="100%" stopColor="#096DD9" />
            </linearGradient>
            <linearGradient id="checkGrad" x1="0" y1="0" x2="100" y2="100" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#0AB185" />
              <stop offset="100%" stopColor="#088E6A" />
            </linearGradient>
            <filter id="softShadow" x="-15%" y="-15%" width="130%" height="130%">
              <feDropShadow dx="0" dy="4" stdDeviation="4" floodColor="#1D202A" floodOpacity="0.14" />
            </filter>
            <filter id="badgeShadow" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="3" stdDeviation="3" floodColor="#088E6A" floodOpacity="0.25" />
            </filter>
          </defs>

          {/* Layer 1: Back Blue Slanted Card */}
          <rect
            x="14"
            y="16"
            width="58"
            height="68"
            rx="16"
            fill="url(#backCardGrad)"
            transform="rotate(-8 43 50)"
          />

          {/* Layer 2: Front White Card */}
          <rect
            x="26"
            y="16"
            width="58"
            height="68"
            rx="16"
            fill="#FFFFFF"
            filter="url(#softShadow)"
          />

          {/* Layer 3: Task Items Inside Card */}
          {/* Item 1: Blue Bullet + Rounded Bar */}
          <circle cx="39" cy="32" r="4.5" fill="#1890FF" />
          <rect x="49" y="29" width="25" height="6" rx="3" fill="#E8E9EF" />

          {/* Item 2: Green Bullet + Rounded Bar */}
          <circle cx="39" cy="46" r="4.5" fill="#0AB185" />
          <rect x="49" y="43" width="25" height="6" rx="3" fill="#E8E9EF" />

          {/* Item 3: Blue Bullet + Short Rounded Bar */}
          <circle cx="39" cy="60" r="4.5" fill="#1890FF" />
          <rect x="49" y="57" width="18" height="6" rx="3" fill="#E8E9EF" />

          {/* Layer 4: Green Checkmark Badge at Bottom Right */}
          <circle cx="68" cy="67" r="16" fill="url(#checkGrad)" filter="url(#badgeShadow)" />
          <path
            d="M 60 67 L 65 72 L 76 61"
            stroke="#FFFFFF"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>

        {/* Layer 5: Seasonal Logo Accessory (Santa Hat for Noel / Fireworks for New Year) */}
        {renderSantaHat && (
          <SantaHatSvg
            className="absolute inset-0 w-full h-full"
            filterId="logoSantaHatShadow"
            gradId="logoSantaHatGrad"
          />
        )}
        {renderFireworks && (
          <LogoFireworksSvg className="absolute inset-0 w-full h-full" />
        )}
      </div>

      {showText && (
        <div className="leading-tight min-w-0">
          <div className="flex items-center gap-1.5">
            <h1 className={`text-sm sm:text-base font-bold text-[#1D202A] dark:text-slate-100 tracking-tight whitespace-nowrap truncate ${textClassName}`}>
              Saho Task
            </h1>
          </div>
          {seasonalSubtitle ? (
            <div className="flex items-center gap-1 mt-0.5 whitespace-nowrap">
              <svg
                width="9"
                height="9"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="saho-ny-star-twinkle text-[#F59E0B] dark:text-[#FFD666] shrink-0"
                aria-hidden="true"
              >
                <path d="M12 1 L14.8 9.2 L23 12 L14.8 14.8 L12 23 L9.2 14.8 L1 12 L9.2 9.2 Z" />
              </svg>
              <span
                className={`saho-ny-subtitle-shimmer text-[10.5px] sm:text-[11px] font-extrabold tracking-tight ${subtextClassName}`}
              >
                {seasonalSubtitle}
              </span>
              <svg
                width="8"
                height="8"
                viewBox="0 0 24 24"
                fill="currentColor"
                className="saho-ny-star-twinkle text-[#EF4444] dark:text-[#FF9C6E] shrink-0"
                style={{ animationDelay: '0.9s' }}
                aria-hidden="true"
              >
                <path d="M12 1 L14.8 9.2 L23 12 L14.8 14.8 L12 23 L9.2 14.8 L1 12 L9.2 9.2 Z" />
              </svg>
            </div>
          ) : (
            <p className={`text-[11px] text-[#838899] dark:text-slate-400 font-medium truncate ${subtextClassName}`}>
              Task &amp; Report System
            </p>
          )}
        </div>
      )}
    </div>
  );
};

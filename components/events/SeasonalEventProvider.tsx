'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import {
  getActiveSeasonalEvent,
  readSeasonalFxEnabled,
  SEASONAL_BURST_EVENT_NAME,
  writeSeasonalFxEnabled,
  type SeasonalEventConfig,
} from '../../lib/seasonalEvents';

interface SeasonalEventContextValue {
  /** Sự kiện đang hoạt động theo ngày hiện tại (null nếu không trong mùa lễ nào) */
  activeEvent: SeasonalEventConfig | null;
  /** Người dùng có đang bật hiệu ứng trang trí theo mùa hay không */
  fxEnabled: boolean;
  /** True khi có sự kiện đang diễn ra VÀ người dùng đang bật hiệu ứng */
  showEffects: boolean;
  setFxEnabled: (enabled: boolean) => void;
  toggleFx: () => void;
}

const SeasonalEventContext = createContext<SeasonalEventContextValue | null>(null);

export function useOptionalSeasonalEvent(): SeasonalEventContextValue | null {
  return useContext(SeasonalEventContext);
}

export function useSeasonalEvent(): SeasonalEventContextValue {
  const ctx = useContext(SeasonalEventContext);
  if (!ctx) {
    return {
      activeEvent: null,
      fxEnabled: true,
      showEffects: false,
      setFxEnabled: () => {},
      toggleFx: () => {},
    };
  }
  return ctx;
}

/**
 * Shared SVG mũ ông già Noel nghiêng chéo sang trái — dùng chung cho GMMLogo và UserAvatar.
 */
export const SantaHatSvg: React.FC<{
  className?: string;
  filterId?: string;
  gradId?: string;
}> = ({ className = '', filterId = 'sahoHatShadow', gradId = 'sahoSantaHatGrad' }) => (
  <svg
    viewBox="0 0 100 100"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={`overflow-visible pointer-events-none select-none ${className}`}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id={gradId} x1="18" y1="-22" x2="48" y2="28" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FF5F62" />
        <stop offset="55%" stopColor="#E52D35" />
        <stop offset="100%" stopColor="#B81921" />
      </linearGradient>
      <filter id={filterId} x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="3" stdDeviation="2.6" floodColor="#1D202A" floodOpacity="0.22" />
      </filter>
    </defs>
    <g transform="translate(27 20) rotate(-24)" filter={`url(#${filterId})`}>
      {/* Thân mũ đỏ chóp rủ nghiêng sang trái */}
      <path
        d="M -22 2 C -22 -17 -7 -26 6 -20 C 16 -15 20 -3 22 4 L -22 2 Z"
        fill={`url(#${gradId})`}
      />
      <path
        d="M -16 -9 C -26 -11 -32 -2 -30 8 C -25 6 -21 1 -19 -2 Z"
        fill="#D9262C"
      />
      <path
        d="M -7 -16 C 1 -20 11 -16 15 -7"
        stroke="#FFFFFF"
        strokeOpacity="0.35"
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
      {/* Viền bông trắng */}
      <path
        d="M -25 2 C -25 -3 -20 -5 -15 -3 C -11 -6 -4 -6 0 -3 C 5 -6 12 -6 16 -3 C 21 -5 26 -3 26 2 C 26 7 21 9 16 7 C 11 10 5 10 0 7 C -5 10 -12 10 -16 7 C -21 9 -25 7 -25 2 Z"
        fill="#FFFFFF"
        stroke="#E2E8F0"
        strokeWidth="1.2"
      />
      {/* Quả bông trắng ở chóp bên trái */}
      <circle cx="-31" cy="9" r="7" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="1.2" />
    </g>
  </svg>
);

// 3 crisp SVG snowflake crystal variants so falling snow looks authentic and delicate
const SnowflakeCrystalSvg: React.FC<{ variant: number; size: number }> = ({ variant, size }) => {
  if (variant === 0) {
    // Classic 6-branch dendritic snowflake crystal
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        {[0, 60, 120].map((angle) => (
          <g key={angle} transform={`rotate(${angle} 12 12)`}>
            <line x1="12" y1="2" x2="12" y2="22" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M9.5 5.2 L12 7.5 L14.5 5.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M9.5 18.8 L12 16.5 L14.5 18.8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
          </g>
        ))}
        <circle cx="12" cy="12" r="1.4" fill="currentColor" />
      </svg>
    );
  }
  if (variant === 1) {
    // Delicate feathery snowflake with inner hexagon
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <polygon points="12,8.5 15,10.2 15,13.8 12,15.5 9,13.8 9,10.2" stroke="currentColor" strokeWidth="1.1" fill="none" />
        {[0, 60, 120, 180, 240, 300].map((angle) => (
          <g key={angle} transform={`rotate(${angle} 12 12)`}>
            <line x1="12" y1="2.2" x2="12" y2="8.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
            <line x1="12" y1="5.2" x2="10" y2="3.8" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
            <line x1="12" y1="5.2" x2="14" y2="3.8" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
          </g>
        ))}
      </svg>
    );
  }
  // Simple sparkling 6-point star flake
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {[0, 60, 120].map((angle) => (
        <line
          key={angle}
          x1="12"
          y1="3"
          x2="12"
          y2="21"
          transform={`rotate(${angle} 12 12)`}
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      ))}
      <circle cx="12" cy="12" r="2" fill="currentColor" />
    </svg>
  );
};

// Deterministic snowflake layout so animation stays ultra-smooth with zero re-render jitter
const SNOWFLAKES = Array.from({ length: 28 }, (_, i) => {
  const left = ((i * 37 + 11) % 98) + 1;
  const size = 10 + (i % 4) * 3; // 10px..19px delicate crystals
  const duration = 12 + (i % 7) * 2.5;
  const delay = -((i * 1.9) % 18);
  const drift = (i % 2 === 0 ? 1 : -1) * (16 + (i % 4) * 10);
  const opacity = 0.2 + (i % 4) * 0.08; // Soft translucent 0.20..0.44
  const variant = i % 3;
  return { id: i, left, size, duration, delay, drift, opacity, variant };
});

export const SnowfallOverlay: React.FC<{ variant?: 'app' | 'login' }> = ({ variant = 'app' }) => {
  const { showEffects, activeEvent } = useSeasonalEvent();
  if (!showEffects || activeEvent?.effects.ambientOverlay !== 'snow') return null;

  const zClass = variant === 'login' ? 'z-[2]' : 'z-[5]';
  const count = variant === 'login' ? 24 : 28;

  return (
    <div
      className={`pointer-events-none fixed inset-0 overflow-hidden ${zClass}`}
      aria-hidden="true"
    >
      {SNOWFLAKES.slice(0, count).map((f) => (
        <span
          key={f.id}
          className="saho-snowflake absolute top-[-28px] text-[#7DD3FC] dark:text-[#FFFFFF]"
          style={
            {
              left: `${f.left}%`,
              opacity: variant === 'login' ? Math.min(0.6, f.opacity + 0.16) : f.opacity,
              animationDuration: `${f.duration}s`,
              animationDelay: `${f.delay}s`,
              ['--saho-drift' as string]: `${f.drift}px`,
            } as React.CSSProperties
          }
        >
          <SnowflakeCrystalSvg variant={f.variant} size={f.size} />
        </span>
      ))}
    </div>
  );
};

export const HeaderLightsGarland: React.FC = () => {
  const { showEffects, activeEvent } = useSeasonalEvent();
  if (!showEffects || !activeEvent?.effects.headerGarland) return null;

  const colors = activeEvent.colors.lights;
  const bulbCount = 26;

  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 h-[10px] overflow-hidden flex items-start justify-around px-3 z-10"
      aria-hidden="true"
    >
      {/* Delicate wire */}
      <div className="absolute inset-x-0 top-0 h-[2px] bg-[#0AB185]/35 dark:bg-[#0AB185]/45" />
      {Array.from({ length: bulbCount }, (_, i) => {
        const color = colors[i % colors.length];
        const delay = `${((i * 0.37) % 2.4).toFixed(2)}s`;
        const isLower = i % 2 === 1;
        return (
          <span
            key={i}
            className="saho-garland-bulb relative rounded-full shrink-0"
            style={{
              width: '5px',
              height: '6px',
              marginTop: isLower ? '2px' : '1px',
              backgroundColor: color,
              boxShadow: `0 0 6px 1px ${color}`,
              animationDelay: delay,
            }}
          />
        );
      })}
    </div>
  );
};

const BURST_PARTICLES = Array.from({ length: 22 }, (_, i) => {
  const angle = (i / 22) * Math.PI * 2 + ((i % 3) - 1) * 0.08;
  const distance = 90 + (i % 4) * 38;
  const tx = Math.cos(angle) * distance;
  const ty = Math.sin(angle) * distance - 20;
  const rotate = (i % 2 === 0 ? 1 : -1) * (120 + (i % 5) * 40);
  return { id: i, tx, ty, rotate, size: 7 + (i % 3) * 3 };
});

export const SeasonalCompletionBurst: React.FC = () => {
  const { showEffects, activeEvent } = useSeasonalEvent();
  const [burstKey, setBurstKey] = useState<number | null>(null);

  useEffect(() => {
    if (!showEffects || !activeEvent?.effects.completionBurst) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handleBurst = () => {
      setBurstKey(Date.now());
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setBurstKey(null), 1250);
    };
    window.addEventListener(SEASONAL_BURST_EVENT_NAME, handleBurst);
    return () => {
      window.removeEventListener(SEASONAL_BURST_EVENT_NAME, handleBurst);
      if (timer) clearTimeout(timer);
    };
  }, [showEffects, activeEvent]);

  if (!burstKey || !activeEvent) return null;

  const palette = [
    activeEvent.colors.primary,
    activeEvent.colors.secondary,
    activeEvent.colors.accent,
    '#FFFFFF',
  ];

  return (
    <div
      key={burstKey}
      className="pointer-events-none fixed inset-0 z-[999] flex items-start justify-center pt-[120px] overflow-hidden"
      aria-hidden="true"
    >
      <div className="relative w-0 h-0">
        {BURST_PARTICLES.map((p) => {
          const color = palette[p.id % palette.length];
          const isSnow = p.id % 3 === 0;
          return (
            <span
              key={p.id}
              className={`saho-burst-particle absolute left-0 top-0 ${
                isSnow ? 'rounded-full' : 'rounded-[2px]'
              }`}
              style={
                {
                  width: `${p.size}px`,
                  height: `${isSnow ? p.size : p.size * 1.4}px`,
                  backgroundColor: color,
                  boxShadow: isSnow ? `0 0 6px ${color}` : undefined,
                  ['--saho-tx' as string]: `${Math.round(p.tx)}px`,
                  ['--saho-ty' as string]: `${Math.round(p.ty)}px`,
                  ['--saho-rot' as string]: `${p.rotate}deg`,
                } as React.CSSProperties
              }
            />
          );
        })}
      </div>
    </div>
  );
};

export const SeasonalWhiteboardCorner: React.FC = () => {
  const { showEffects, activeEvent } = useSeasonalEvent();
  if (!showEffects || activeEvent?.effects.whiteboardCorner !== 'pine-branch') return null;

  return (
    <div
      className="pointer-events-none absolute top-2 right-2 z-10 flex items-center gap-1 opacity-85"
      aria-hidden="true"
    >
      <svg width="56" height="40" viewBox="0 0 56 40" fill="none">
        <path
          d="M54 4 C40 6 24 14 10 26"
          stroke="#067658"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <path
          d="M46 6 L39 14 M40 8 L33 17 M32 11 L26 21 M24 15 L19 25 M48 6 L48 16 M39 9 L41 19 M29 14 L32 24"
          stroke="#0AB185"
          strokeWidth="2"
          strokeLinecap="round"
        />
        {/* Small festive ornaments */}
        <circle cx="38" cy="18" r="4.5" fill="#E52D35" />
        <circle cx="36.5" cy="16.5" r="1.2" fill="#FFFFFF" fillOpacity="0.65" />
        <circle cx="24" cy="24" r="3.8" fill="#FFD666" />
        <circle cx="22.8" cy="22.8" r="1" fill="#FFFFFF" fillOpacity="0.7" />
        <circle cx="48" cy="15" r="2.5" fill="#FF4D4F" />
      </svg>
    </div>
  );
};

export const SeasonalEventProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeEvent, setActiveEvent] = useState<SeasonalEventConfig | null>(null);
  const [fxEnabled, setFxEnabledState] = useState<boolean>(true);

  useEffect(() => {
    setActiveEvent(getActiveSeasonalEvent());
    setFxEnabledState(readSeasonalFxEnabled());
  }, []);

  const setFxEnabled = useCallback((enabled: boolean) => {
    setFxEnabledState(enabled);
    writeSeasonalFxEnabled(enabled);
  }, []);

  const toggleFx = useCallback(() => {
    setFxEnabledState((prev) => {
      const next = !prev;
      writeSeasonalFxEnabled(next);
      return next;
    });
  }, []);

  const value = useMemo<SeasonalEventContextValue>(
    () => ({
      activeEvent,
      fxEnabled,
      showEffects: Boolean(activeEvent && fxEnabled),
      setFxEnabled,
      toggleFx,
    }),
    [activeEvent, fxEnabled, setFxEnabled, toggleFx]
  );

  return (
    <SeasonalEventContext.Provider value={value}>
      {children}
      <SnowfallOverlay variant="app" />
      <SeasonalCompletionBurst />
    </SeasonalEventContext.Provider>
  );
};

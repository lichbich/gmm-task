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
  getScheduledSeasonalEvent,
  getSeasonalEventById,
  isLocalhostRuntime,
  readLocalSeasonalPreviewId,
  readSeasonalFxEnabled,
  SEASONAL_BURST_EVENT_NAME,
  writeLocalSeasonalPreviewId,
  writeSeasonalFxEnabled,
  type SeasonalEventConfig,
} from '../../lib/seasonalEvents';

interface SeasonalEventContextValue {
  /** Sự kiện đang hoạt động theo ngày hiện tại (hoặc bản preview trên localhost) */
  activeEvent: SeasonalEventConfig | null;
  /** Sự kiện thực tế theo ngày hệ thống (không bị ảnh hưởng bởi preview) */
  scheduledEvent: SeasonalEventConfig | null;
  /** Người dùng có đang bật hiệu ứng trang trí theo mùa hay không */
  fxEnabled: boolean;
  /** True khi có sự kiện đang diễn ra VÀ người dùng đang bật hiệu ứng */
  showEffects: boolean;
  /** Chỉ true khi chạy ở localhost / 127.0.0.1 để hiện nút test sự kiện */
  isLocalhost: boolean;
  /** ID sự kiện đang preview thử (chỉ có tác dụng trên localhost) */
  previewEventId: string | null;
  setPreviewEventId: (eventId: string | null) => void;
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
      scheduledEvent: null,
      fxEnabled: true,
      showEffects: false,
      isLocalhost: false,
      previewEventId: null,
      setPreviewEventId: () => {},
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

// 6 lively double-ring firework shells in a 9s continuous loop (~1.5s apart, GPU-composited pure CSS/SVG)
const LOGO_FIREWORK_SHELLS = [
  {
    id: 'fw1',
    startX: 30,
    startY: 50,
    burstX: 12,
    burstY: -12,
    radius: 34,
    primary: '#FFB800',
    secondary: '#FF4D4F',
    inner: '#FFF3B0',
    delaySec: -0.15, // Fires immediately
  },
  {
    id: 'fw2',
    startX: 74,
    startY: 52,
    burstX: 94,
    burstY: -8,
    radius: 32,
    primary: '#FF4D4F',
    secondary: '#FFD666',
    inner: '#FFE58F',
    delaySec: -7.65, // ~1.35s
  },
  {
    id: 'fw3',
    startX: 50,
    startY: 46,
    burstX: 52,
    burstY: -22,
    radius: 36,
    primary: '#1890FF',
    secondary: '#FFD666',
    inner: '#BAE7FF',
    delaySec: -6.15, // ~2.85s
  },
  {
    id: 'fw4',
    startX: 76,
    startY: 66,
    burstX: 108,
    burstY: 24,
    radius: 30,
    primary: '#EB2F96',
    secondary: '#FFD666',
    inner: '#FFF0F6',
    delaySec: -4.65, // ~4.35s
  },
  {
    id: 'fw5',
    startX: 24,
    startY: 62,
    burstX: -12,
    burstY: 20,
    radius: 30,
    primary: '#0AB185',
    secondary: '#FFD666',
    inner: '#D1FAE5',
    delaySec: -3.15, // ~5.85s
  },
  {
    id: 'fw6',
    startX: 64,
    startY: 48,
    burstX: 78,
    burstY: -18,
    radius: 35,
    primary: '#FAAD14',
    secondary: '#FF7A45',
    inner: '#FFFFFF',
    delaySec: -1.65, // ~7.35s
  },
];

const FIREWORK_OUTER_ANGLES = Array.from({ length: 12 }, (_, i) => (i * 30 * Math.PI) / 180);
const FIREWORK_INNER_ANGLES = Array.from({ length: 6 }, (_, i) => ((i * 60 + 15) * Math.PI) / 180);

/**
 * Pháo hoa mini 2 tầng gắn quanh GMMLogo cho sự kiện Tết Dương Lịch.
 * 6 quả bắn luân phiên trong chu kỳ 9 giây (~1.5s/quả), thuần CSS/SVG trên GPU nên cực nhẹ.
 */
export const LogoFireworksSvg: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    viewBox="0 0 100 100"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={`overflow-visible pointer-events-none select-none ${className}`}
    aria-hidden="true"
  >
    {LOGO_FIREWORK_SHELLS.map((shell) => {
      const dx = shell.burstX - shell.startX;
      const dy = shell.burstY - shell.startY;
      const delayStyle = `${shell.delaySec}s`;

      return (
        <g key={shell.id}>
          {/* Rocket launch comet shooting up to burst point */}
          <g
            className="saho-fw-launch"
            style={
              {
                animationDelay: delayStyle,
                ['--fw-sx' as string]: `${shell.startX}px`,
                ['--fw-sy' as string]: `${shell.startY}px`,
                ['--fw-ex' as string]: `${shell.burstX}px`,
                ['--fw-ey' as string]: `${shell.burstY}px`,
              } as React.CSSProperties
            }
          >
            <line
              x1={0}
              y1={0}
              x2={(-dx * 0.28).toFixed(1)}
              y2={(-dy * 0.28).toFixed(1)}
              stroke={shell.secondary}
              strokeWidth="3.2"
              strokeLinecap="round"
              opacity="0.85"
            />
            <circle cx={0} cy={0} r="3.2" fill={shell.primary} />
            <circle cx={0} cy={0} r="1.5" fill="#FFFFFF" />
          </g>

          {/* Explosion center: bright flash + expanding ring + 2-layer chrysanthemum sparks */}
          <g transform={`translate(${shell.burstX} ${shell.burstY})`}>
            <circle
              cx={0}
              cy={0}
              r="9"
              fill={shell.inner}
              className="saho-fw-flash"
              style={{ animationDelay: delayStyle }}
            />
            <circle
              cx={0}
              cy={0}
              r={shell.radius * 0.55}
              stroke={shell.secondary}
              strokeWidth="1.8"
              fill="none"
              className="saho-fw-ring"
              style={{ animationDelay: delayStyle }}
            />

            {/* Outer 12-ray burst */}
            {FIREWORK_OUTER_ANGLES.map((angle, idx) => {
              const dist = idx % 2 === 0 ? shell.radius : shell.radius * 0.78;
              const tx = Math.cos(angle) * dist;
              const ty = Math.sin(angle) * dist;
              const color = idx % 2 === 0 ? shell.primary : shell.secondary;
              return (
                <g
                  key={`o-${idx}`}
                  className="saho-fw-spark"
                  style={
                    {
                      animationDelay: delayStyle,
                      ['--fw-tx' as string]: `${tx.toFixed(1)}px`,
                      ['--fw-ty' as string]: `${ty.toFixed(1)}px`,
                    } as React.CSSProperties
                  }
                >
                  <line
                    x1={0}
                    y1={0}
                    x2={(-tx * 0.34).toFixed(1)}
                    y2={(-ty * 0.34).toFixed(1)}
                    stroke={color}
                    strokeWidth="2.8"
                    strokeLinecap="round"
                  />
                  <circle cx={0} cy={0} r={idx % 2 === 0 ? '2.8' : '2.2'} fill={color} />
                  <circle cx={0} cy={0} r="1.1" fill="#FFFFFF" />
                </g>
              );
            })}

            {/* Inner 6-ray bright core crown */}
            {FIREWORK_INNER_ANGLES.map((angle, idx) => {
              const dist = shell.radius * 0.48;
              const tx = Math.cos(angle) * dist;
              const ty = Math.sin(angle) * dist;
              return (
                <g
                  key={`i-${idx}`}
                  className="saho-fw-spark-inner"
                  style={
                    {
                      animationDelay: delayStyle,
                      ['--fw-tx' as string]: `${tx.toFixed(1)}px`,
                      ['--fw-ty' as string]: `${ty.toFixed(1)}px`,
                    } as React.CSSProperties
                  }
                >
                  <circle cx={0} cy={0} r="2.1" fill={shell.inner} />
                </g>
              );
            })}
          </g>
        </g>
      );
    })}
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

// Lightweight translucent gold/red sparkles for New Year (14 subtle drifting 4-point stars)
const SPARKLES = Array.from({ length: 14 }, (_, i) => {
  const left = ((i * 53 + 9) % 94) + 3;
  const size = 9 + (i % 3) * 3; // 9px..15px
  const duration = 16 + (i % 5) * 3.2;
  const delay = -((i * 2.4) % 19);
  const drift = (i % 2 === 0 ? 1 : -1) * (12 + (i % 3) * 8);
  const opacity = 0.16 + (i % 3) * 0.06; // Very light 0.16..0.28
  const tone = i % 3 === 0 ? '#FFB800' : i % 3 === 1 ? '#FF6B6B' : '#F59E0B';
  return { id: i, left, size, duration, delay, drift, opacity, tone };
});

export const SparklesOverlay: React.FC<{ variant?: 'app' | 'login' }> = ({ variant = 'app' }) => {
  const { showEffects, activeEvent } = useSeasonalEvent();
  if (!showEffects || activeEvent?.effects.ambientOverlay !== 'sparkles') return null;

  const zClass = variant === 'login' ? 'z-[2]' : 'z-[5]';

  return (
    <div
      className={`pointer-events-none fixed inset-0 overflow-hidden ${zClass}`}
      aria-hidden="true"
    >
      {SPARKLES.map((s) => (
        <span
          key={s.id}
          className="saho-sparkle-particle absolute top-[-24px]"
          style={
            {
              left: `${s.left}%`,
              color: s.tone,
              opacity: variant === 'login' ? Math.min(0.45, s.opacity + 0.14) : s.opacity,
              animationDuration: `${s.duration}s`,
              animationDelay: `${s.delay}s`,
              ['--saho-drift' as string]: `${s.drift}px`,
            } as React.CSSProperties
          }
        >
          <svg width={s.size} height={s.size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2 L14.4 9.6 L22 12 L14.4 14.4 L12 22 L9.6 14.4 L2 12 L9.6 9.6 Z" />
          </svg>
        </span>
      ))}
    </div>
  );
};

export const SeasonalAmbientOverlay: React.FC<{ variant?: 'app' | 'login' }> = ({ variant = 'app' }) => {
  const { showEffects, activeEvent } = useSeasonalEvent();
  if (!showEffects || !activeEvent) return null;
  if (activeEvent.effects.ambientOverlay === 'snow') {
    return <SnowfallOverlay variant={variant} />;
  }
  if (activeEvent.effects.ambientOverlay === 'sparkles') {
    return <SparklesOverlay variant={variant} />;
  }
  return null;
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

/**
 * Icon SVG cành hoa đào nhỏ (24x24) cho nút bật/tắt hiệu ứng sự kiện Tết trên Header.
 */
export const PeachBlossomBranchIcon: React.FC<{ className?: string; active?: boolean }> = ({
  className = 'w-4 h-4',
  active = true,
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={`${className} transition-all ${active ? '' : 'opacity-45 grayscale'}`}
    aria-hidden="true"
  >
    {/* Cành đào uốn nhẹ chéo từ trái-dưới lên phải-trên */}
    <path
      d="M3.5 20.5 C7.5 17 11.5 13 15.5 9.2 C17.6 7.2 19.3 5.5 20.8 4.2"
      stroke="#925D44"
      strokeWidth="1.7"
      strokeLinecap="round"
    />
    <path
      d="M11.2 13.4 C13.2 13.5 15.1 14.3 16.8 15.6"
      stroke="#925D44"
      strokeWidth="1.35"
      strokeLinecap="round"
    />
    {/* 2 lá xanh non */}
    <path
      d="M6.4 17.6 C4.8 16.5 4.6 14.5 6.2 14.2 C7.3 14.8 7.4 16.4 6.4 17.6 Z"
      fill="#22C55E"
    />
    <path
      d="M16.2 8.2 C17.6 7.9 19 8.7 19.1 10.1 C17.6 10.4 16.4 9.5 16.2 8.2 Z"
      fill="#34D399"
    />
    {/* Bông hoa đào chính 5 cánh (trên giữa) */}
    <g transform="translate(13.2 8.4)">
      {[0, 72, 144, 216, 288].map((deg) => (
        <ellipse
          key={deg}
          cx="0"
          cy="-2.8"
          rx="1.85"
          ry="2.55"
          transform={`rotate(${deg})`}
          fill="#FF7AA2"
          stroke="#F43F5E"
          strokeWidth="0.4"
        />
      ))}
      <circle cx="0" cy="0" r="1.45" fill="#FDE047" />
    </g>
    {/* Bông hoa đào nhỏ hơn trên nhánh phụ */}
    <g transform="translate(17.5 15.8)">
      {[0, 72, 144, 216, 288].map((deg) => (
        <ellipse
          key={deg}
          cx="0"
          cy="-2.05"
          rx="1.35"
          ry="1.85"
          transform={`rotate(${deg})`}
          fill="#FF94B4"
          stroke="#FB7185"
          strokeWidth="0.35"
        />
      ))}
      <circle cx="0" cy="0" r="1.05" fill="#FDE047" />
    </g>
    {/* Nụ đào hồng ở đầu cành */}
    <circle cx="20.2" cy="4.8" r="1.5" fill="#FB7185" />
    <circle cx="8.6" cy="14.9" r="1.25" fill="#FF85A1" />
  </svg>
);

export const SeasonalEventProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [scheduledEvent, setScheduledEvent] = useState<SeasonalEventConfig | null>(null);
  const [isLocalhost, setIsLocalhost] = useState<boolean>(false);
  const [previewEventId, setPreviewEventIdState] = useState<string | null>(null);
  const [fxEnabled, setFxEnabledState] = useState<boolean>(true);

  useEffect(() => {
    const refreshScheduledEvent = () => {
      const next = getScheduledSeasonalEvent();
      setScheduledEvent((prev) =>
        prev?.id === next?.id && prev?.greeting === next?.greeting ? prev : next
      );
    };

    refreshScheduledEvent();
    setFxEnabledState(readSeasonalFxEnabled());
    const local = isLocalhostRuntime();
    setIsLocalhost(local);
    if (local) {
      setPreviewEventIdState(readLocalSeasonalPreviewId());
    }

    // Tự động kiểm tra lại lịch sự kiện mỗi phút & khi quay lại tab
    // để qua 00:00 sang ngày mới sự kiện cũ tự tắt hoàn toàn kể cả không F5
    const intervalId = window.setInterval(refreshScheduledEvent, 60_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        refreshScheduledEvent();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  const setPreviewEventId = useCallback((eventId: string | null) => {
    if (!isLocalhostRuntime()) return;
    setPreviewEventIdState(eventId);
    writeLocalSeasonalPreviewId(eventId);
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

  const activeEvent = useMemo<SeasonalEventConfig | null>(() => {
    if (isLocalhost && previewEventId) {
      return getSeasonalEventById(previewEventId) ?? scheduledEvent;
    }
    return scheduledEvent;
  }, [isLocalhost, previewEventId, scheduledEvent]);

  const value = useMemo<SeasonalEventContextValue>(
    () => ({
      activeEvent,
      scheduledEvent,
      fxEnabled,
      showEffects: Boolean(activeEvent && fxEnabled),
      isLocalhost,
      previewEventId: isLocalhost ? previewEventId : null,
      setPreviewEventId,
      setFxEnabled,
      toggleFx,
    }),
    [activeEvent, scheduledEvent, fxEnabled, isLocalhost, previewEventId, setPreviewEventId, setFxEnabled, toggleFx]
  );

  return (
    <SeasonalEventContext.Provider value={value}>
      {children}
      <SeasonalAmbientOverlay variant="app" />
      <SeasonalCompletionBurst />
    </SeasonalEventContext.Provider>
  );
};

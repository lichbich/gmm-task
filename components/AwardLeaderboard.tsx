'use client';

import React, { useState, useMemo, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import {
  Trophy,
  AlertTriangle,
  Award,
  CheckCircle2,
  RefreshCw,
  Clock,
  Users,
  Search,
  X,
  ArrowUp,
  ArrowDown,
  Minus,
  Info,
  Flame,
  TrendingUp,
  Wallet,
  ChevronRight,
} from 'lucide-react';
import { Dropdown } from './common/Dropdown';
import { UserAvatar } from './common/UserAvatar';
import { SahoStatusTag } from './common/SahoControls';
import { BonusMinusView } from './BonusMinusView';
import { getWeekDateRangeStr, getWeekDeadline } from './WorkHistoryView';
import { readUrlFilterParam, useSyncFilterUrl } from '../lib/sahoUrl';
import { WeeklyAwardSummary } from '../types/task';
import { roundEffortStat } from '../lib/taskEffortHelper';

interface AwardLeaderboardProps {
  isActive?: boolean;
  activeSubTab?: 'LEADERBOARD' | 'BONUS_MINUS';
  onChangeSubTab?: (sub: 'LEADERBOARD' | 'BONUS_MINUS') => void;
}

type SortOption = 'effort' | 'tasks' | 'rank_delta' | 'name';
type StatusFilterOption = 'ALL' | 'TOP3' | 'PENALTY';

interface EnrichedAwardItem extends WeeklyAwardSummary {
  rank: number; // Dense rank (same totalEffort = same rank / đồng hạng)
  isTiedRank: boolean;
  prevRank: number | null;
  rankDelta: number | null; // > 0 = moved UP, < 0 = moved DOWN, 0 = same, null = no prev week data
  effortDelta: number | null;
}

const formatBonusLabel = (rank?: 1 | 2 | 3, bonusAmount?: number): string => {
  if (bonusAmount && bonusAmount > 0) {
    return `+${Math.round(bonusAmount / 1000)}K`;
  }
  if (rank === 1) return '+100K';
  if (rank === 2) return '+50K';
  if (rank === 3) return '+20K';
  return '';
};

const RankWreathBadge: React.FC<{ rank: 1 | 2 | 3 }> = ({ rank }) => {
  const palette =
    rank === 1
      ? { stroke: '#FAAD14', fill: '#FFF7E0', text: '#D48806' }
      : rank === 2
      ? { stroke: '#8C95A6', fill: '#F3F4F7', text: '#49526A' }
      : { stroke: '#D48806', fill: '#FFF1E0', text: '#AD6800' };

  return (
    <div
      className="relative w-11 h-11 flex items-center justify-center shrink-0 select-none"
      title={`Hạng ${rank}`}
    >
      <svg viewBox="0 0 48 48" className="w-11 h-11" fill="none" aria-hidden="true">
        <circle cx="24" cy="24" r="15" fill={palette.fill} />
        {/* Left laurel arc */}
        <path
          d="M14 35C9.5 31 8 24.5 9.5 18.5C10.7 14 13.5 10.8 17 9"
          stroke={palette.stroke}
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path d="M9.8 29L6.5 27.5M8.8 23.5L5.5 22.8M10.2 18L7.5 16M13.2 13L11.2 10.5" stroke={palette.stroke} strokeWidth="2" strokeLinecap="round" />
        {/* Right laurel arc */}
        <path
          d="M34 35C38.5 31 40 24.5 38.5 18.5C37.3 14 34.5 10.8 31 9"
          stroke={palette.stroke}
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path d="M38.2 29L41.5 27.5M39.2 23.5L42.5 22.8M37.8 18L40.5 16M34.8 13L36.8 10.5" stroke={palette.stroke} strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span
        className="absolute text-[13px] font-extrabold tabular-nums"
        style={{ color: palette.text }}
      >
        {rank}
      </span>
    </div>
  );
};

const RankMovementIndicator: React.FC<{
  rankDelta: number | null;
  prevRank: number | null;
  prevWeek: number;
  showValue?: boolean;
  onFire?: boolean;
}> = ({ rankDelta, prevRank, prevWeek, showValue = false, onFire = false }) => {
  if (rankDelta === null || prevRank === null) {
    return (
      <span
        className={`w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0 ${
          onFire ? 'bg-white/15 text-[#FFE7BA]' : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#A2A6B4]'
        }`}
        title="Chưa có dữ liệu tuần trước để so sánh"
      >
        <Minus className="w-3 h-3" />
      </span>
    );
  }
  if (rankDelta > 0) {
    return (
      <span
        className="inline-flex items-center gap-1 shrink-0"
        title={`Tăng ${rankDelta} hạng so với Tuần ${prevWeek} (Hạng #${prevRank})`}
      >
        <span
          className={`w-5 h-5 rounded-full inline-flex items-center justify-center ${
            onFire
              ? 'bg-[#52C41A]/25 text-[#95DE64]'
              : 'bg-[rgba(10,177,133,0.14)] text-[#0AB185]'
          }`}
        >
          <ArrowUp className="w-3 h-3 stroke-[2.5]" />
        </span>
        {showValue && (
          <span
            className={`text-[11px] font-semibold tabular-nums ${
              onFire ? 'text-[#95DE64]' : 'text-[#0AB185]'
            }`}
          >
            +{rankDelta}
          </span>
        )}
      </span>
    );
  }
  if (rankDelta < 0) {
    return (
      <span
        className="inline-flex items-center gap-1 shrink-0"
        title={`Giảm ${Math.abs(rankDelta)} hạng so với Tuần ${prevWeek} (Hạng #${prevRank})`}
      >
        <span
          className={`w-5 h-5 rounded-full inline-flex items-center justify-center ${
            onFire
              ? 'bg-[#FF4D4F]/30 text-[#FFCCC7]'
              : 'bg-[rgba(255,77,79,0.14)] text-[#FF4D4F]'
          }`}
        >
          <ArrowDown className="w-3 h-3 stroke-[2.5]" />
        </span>
        {showValue && (
          <span
            className={`text-[11px] font-semibold tabular-nums ${
              onFire ? 'text-[#FFCCC7]' : 'text-[#FF4D4F]'
            }`}
          >
            {rankDelta}
          </span>
        )}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 shrink-0"
      title={`Giữ nguyên hạng #${prevRank} so với Tuần ${prevWeek}`}
    >
      <span
        className={`w-5 h-5 rounded-full inline-flex items-center justify-center ${
          onFire ? 'bg-white/15 text-[#FFE7BA]' : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#A2A6B4]'
        }`}
      >
        <Minus className="w-3 h-3" />
      </span>
      {showValue && (
        <span className={`text-[11px] font-medium ${onFire ? 'text-[#FFE7BA]' : 'text-[#A2A6B4]'}`}>
          0
        </span>
      )}
    </span>
  );
};

interface FlameParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
  maxAge: number;
  phase: number;
  freq: number;
  amp: number;
  stretchY: number;
}

interface EmberSpark {
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  vx: number;
  vy: number;
  size: number;
  age: number;
  maxAge: number;
  phase: number;
}

/**
 * Procedural real-time organic fire + ember sparks simulation on HTML5 Canvas.
 * Runs 100% client-side with additive blackbody flame blending, pauses when hidden/inactive,
 * and falls back cleanly to a static fiery frame under prefers-reduced-motion.
 */
const TopOneFireBackdrop: React.FC<{ isActive?: boolean }> = ({ isActive = true }) => {
  const flameCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const sparkCanvasRef = React.useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const flameCanvas = flameCanvasRef.current;
    const sparkCanvas = sparkCanvasRef.current;
    if (!flameCanvas || !sparkCanvas) return;

    const fCtx = flameCanvas.getContext('2d');
    const sCtx = sparkCanvas.getContext('2d');
    if (!fCtx || !sCtx) return;

    const W = 240;
    const H = 130;
    flameCanvas.width = W;
    flameCanvas.height = H;
    sparkCanvas.width = W;
    sparkCanvas.height = H;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const flames: FlameParticle[] = [];
    const sparks: EmberSpark[] = [];
    const FLAME_COUNT = 92;
    const SPARK_COUNT = 26;

    const spawnFlame = (prewarm = false): FlameParticle => {
      // Distribute across bottom inferno + denser hot zones at edges & center-left/right
      const roll = Math.random();
      let x = Math.random() * W;
      let y = H + 6 + Math.random() * 14;
      let radius = 14 + Math.random() * 18;
      let vy = 42 + Math.random() * 52;

      if (roll < 0.16) {
        // Left blazing edge tongue
        x = Math.random() * (W * 0.18);
        y = H * (0.55 + Math.random() * 0.5);
        radius = 12 + Math.random() * 14;
        vy = 36 + Math.random() * 44;
      } else if (roll < 0.32) {
        // Right blazing edge tongue
        x = W * (0.82 + Math.random() * 0.18);
        y = H * (0.55 + Math.random() * 0.5);
        radius = 12 + Math.random() * 14;
        vy = 36 + Math.random() * 44;
      }

      const maxAge = 0.72 + Math.random() * 0.85;
      const age = prewarm ? Math.random() * maxAge : 0;
      const p: FlameParticle = {
        x,
        y: prewarm ? y - vy * age : y,
        vx: (Math.random() - 0.5) * 14,
        vy,
        radius,
        age,
        maxAge,
        phase: Math.random() * Math.PI * 2,
        freq: 3.5 + Math.random() * 4.5,
        amp: 12 + Math.random() * 18,
        stretchY: 1.25 + Math.random() * 0.65,
      };
      return p;
    };

    const spawnSpark = (prewarm = false): EmberSpark => {
      const x = 8 + Math.random() * (W - 16);
      const y = H * (0.72 + Math.random() * 0.3);
      const maxAge = 0.9 + Math.random() * 1.4;
      const age = prewarm ? Math.random() * maxAge : 0;
      const vy = 48 + Math.random() * 68;
      const curY = prewarm ? y - vy * age : y;
      return {
        x,
        y: curY,
        prevX: x,
        prevY: curY,
        vx: (Math.random() - 0.5) * 28,
        vy,
        size: 0.9 + Math.random() * 1.4,
        age,
        maxAge,
        phase: Math.random() * Math.PI * 2,
      };
    };

    for (let i = 0; i < FLAME_COUNT; i++) flames.push(spawnFlame(true));
    for (let i = 0; i < SPARK_COUNT; i++) sparks.push(spawnSpark(true));

    const drawFrame = (dt: number, timeSec: number) => {
      // 1. Clear flame canvas and draw additive volumetric flames
      fCtx.globalCompositeOperation = 'source-over';
      fCtx.clearRect(0, 0, W, H);

      // Subtle roaring ember bed glow at bottom
      const bedGrad = fCtx.createLinearGradient(0, H, 0, H * 0.32);
      bedGrad.addColorStop(0, 'rgba(255, 120, 15, 0.52)');
      bedGrad.addColorStop(0.35, 'rgba(215, 45, 5, 0.24)');
      bedGrad.addColorStop(1, 'rgba(40, 4, 0, 0)');
      fCtx.fillStyle = bedGrad;
      fCtx.fillRect(0, 0, W, H);

      fCtx.globalCompositeOperation = 'lighter';

      for (let i = 0; i < flames.length; i++) {
        const p = flames[i];
        p.age += dt;
        if (p.age >= p.maxAge) {
          flames[i] = spawnFlame(false);
          continue;
        }

        const t = p.age / p.maxAge; // 0 = white-hot base, 1 = fading crimson tip
        const curl = Math.sin(timeSec * p.freq + p.phase + t * 4.2) * p.amp;
        p.x += (p.vx + curl) * dt;
        p.y -= p.vy * (1 + t * 0.35) * dt;

        // Taper organically into sharp flickering tongue as flame rises
        const r = p.radius * (1 - t * 0.72);
        if (r <= 1.2) continue;

        // Fade in quickly at base, fade out gracefully at tip
        const alpha =
          t < 0.14
            ? (t / 0.14) * 0.48
            : Math.pow(1 - t, 1.35) * 0.52;

        if (alpha <= 0.01) continue;

        fCtx.save();
        fCtx.translate(p.x, p.y);
        // Lean slightly in the curl direction & stretch vertically like a real flame lick
        fCtx.rotate((curl / 95) * (0.3 + t * 0.6));
        fCtx.scale(0.72, p.stretchY);

        const grad = fCtx.createRadialGradient(0, 0, 0, 0, 0, r);
        if (t < 0.24) {
          // Incandescent white-gold core
          grad.addColorStop(0, `rgba(255, 250, 200, ${Math.min(1, alpha * 1.15)})`);
          grad.addColorStop(0.32, `rgba(255, 195, 55, ${alpha * 0.9})`);
          grad.addColorStop(0.68, `rgba(255, 85, 8, ${alpha * 0.55})`);
          grad.addColorStop(1, 'rgba(180, 20, 0, 0)');
        } else if (t < 0.58) {
          // Roaring orange mid-flame
          grad.addColorStop(0, `rgba(255, 165, 32, ${alpha * 0.95})`);
          grad.addColorStop(0.45, `rgba(245, 70, 8, ${alpha * 0.68})`);
          grad.addColorStop(0.8, `rgba(165, 18, 2, ${alpha * 0.25})`);
          grad.addColorStop(1, 'rgba(90, 5, 0, 0)');
        } else {
          // Flickering crimson upper tips
          grad.addColorStop(0, `rgba(235, 58, 6, ${alpha * 0.8})`);
          grad.addColorStop(0.55, `rgba(155, 16, 4, ${alpha * 0.42})`);
          grad.addColorStop(1, 'rgba(60, 4, 2, 0)');
        }

        fCtx.fillStyle = grad;
        fCtx.beginPath();
        fCtx.arc(0, 0, r, 0, Math.PI * 2);
        fCtx.fill();
        fCtx.restore();
      }

      // 2. Crisp rising ember sparks with glowing motion streaks
      sCtx.globalCompositeOperation = 'source-over';
      sCtx.clearRect(0, 0, W, H);
      sCtx.globalCompositeOperation = 'lighter';

      for (let i = 0; i < sparks.length; i++) {
        const sp = sparks[i];
        sp.age += dt;
        if (sp.age >= sp.maxAge || sp.y < -8) {
          sparks[i] = spawnSpark(false);
          continue;
        }

        sp.prevX = sp.x;
        sp.prevY = sp.y;
        const t = sp.age / sp.maxAge;
        const swirl = Math.sin(timeSec * 6.5 + sp.phase + t * 5) * 28;
        sp.x += (sp.vx + swirl) * dt;
        sp.y -= sp.vy * dt;

        const flicker = 0.72 + 0.28 * Math.sin(timeSec * 22 + sp.phase);
        const alpha = (t < 0.15 ? t / 0.15 : Math.pow(1 - t, 1.1)) * flicker;
        if (alpha <= 0.02) continue;

        // Motion trail
        sCtx.strokeStyle = `rgba(255, 175, 45, ${alpha * 0.72})`;
        sCtx.lineWidth = sp.size * 0.85;
        sCtx.lineCap = 'round';
        sCtx.beginPath();
        sCtx.moveTo(sp.prevX, sp.prevY);
        sCtx.lineTo(sp.x, sp.y);
        sCtx.stroke();

        // Bright incandescent spark head
        sCtx.fillStyle = `rgba(255, 250, 210, ${Math.min(1, alpha * 1.1)})`;
        sCtx.beginPath();
        sCtx.arc(sp.x, sp.y, sp.size * 0.7, 0, Math.PI * 2);
        sCtx.fill();
      }
    };

    // Draw initial frame immediately
    drawFrame(0.016, 0);

    if (prefersReducedMotion || !isActive) return;

    let rafId = 0;
    let lastTime = performance.now();
    const startTime = lastTime;

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      if (typeof document !== 'undefined' && document.hidden) {
        lastTime = now;
        return;
      }
      const rawDt = (now - lastTime) / 1000;
      // Target ~36fps for smooth organic fire at ultra-low CPU
      if (rawDt < 0.026) return;
      lastTime = now;
      const dt = Math.min(rawDt, 0.05);
      drawFrame(dt, (now - startTime) / 1000);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [isActive]);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {/* Organic volumetric flame simulation canvas (softly blurred & contrast-boosted for liquid fire) */}
      <canvas
        ref={flameCanvasRef}
        className="absolute inset-0 w-full h-full"
        style={{ filter: 'blur(1.4px) contrast(1.22) saturate(1.22)' }}
      />
      {/* Crisp unblurred flying ember sparks canvas */}
      <canvas ref={sparkCanvasRef} className="absolute inset-0 w-full h-full" />
      {/* Subtle dark contrast vignette behind text so numbers & name stay razor-sharp */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 85% 65% at 38% 34%, rgba(16, 4, 2, 0.56) 0%, rgba(16, 4, 2, 0.16) 72%, rgba(16, 4, 2, 0.04) 100%)',
        }}
      />
    </div>
  );
};

/**
 * Pure client-side live countdown (0 Vercel / 0 Firebase requests).
 * Re-renders ONLY the 4 digits once per second while visible, automatically pausing when tab is hidden.
 * Supports Admin Time Simulator seamlessly by advancing from the simulatedTime anchor.
 */
const DeadlineCountdown: React.FC<{
  deadlineMs: number;
  simulatedTime: string;
  isActive: boolean;
}> = ({ deadlineMs, simulatedTime, isActive }) => {
  const anchorRef = React.useRef<{ simMs: number; realMs: number }>({
    simMs: new Date(simulatedTime).getTime(),
    realMs: Date.now(),
  });

  useEffect(() => {
    const parsed = new Date(simulatedTime).getTime();
    anchorRef.current = {
      simMs: Number.isNaN(parsed) ? Date.now() : parsed,
      realMs: Date.now(),
    };
  }, [simulatedTime]);

  const computeRemaining = () => {
    const elapsed = Math.max(0, Date.now() - anchorRef.current.realMs);
    const virtualNow = anchorRef.current.simMs + elapsed;
    const diffMs = Math.max(0, deadlineMs - virtualNow);
    const totalSec = Math.floor(diffMs / 1000);
    return {
      days: Math.floor(totalSec / 86400),
      hours: Math.floor((totalSec % 86400) / 3600),
      minutes: Math.floor((totalSec % 3600) / 60),
      seconds: totalSec % 60,
    };
  };

  const [remaining, setRemaining] = useState(computeRemaining);

  useEffect(() => {
    setRemaining(computeRemaining());
    if (!isActive) return;

    const tick = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      setRemaining(computeRemaining());
    };

    const interval = setInterval(tick, 1000);
    const onVisibility = () => {
      if (!document.hidden) setRemaining(computeRemaining());
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadlineMs, simulatedTime, isActive]);

  return (
    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
      <div className="text-center min-w-[38px] sm:min-w-[42px]">
        <span className="block text-[22px] sm:text-[26px] font-bold text-[#1D202A] dark:text-white leading-none font-mono tabular-nums">
          {String(remaining.days).padStart(2, '0')}
        </span>
        <span className="text-[9px] font-semibold tracking-wider text-[#838899] uppercase mt-1 block">
          NGÀY
        </span>
      </div>
      <span className="text-lg font-bold text-[#D48806] -mt-3">:</span>
      <div className="text-center min-w-[38px] sm:min-w-[42px]">
        <span className="block text-[22px] sm:text-[26px] font-bold text-[#1D202A] dark:text-white leading-none font-mono tabular-nums">
          {String(remaining.hours).padStart(2, '0')}
        </span>
        <span className="text-[9px] font-semibold tracking-wider text-[#838899] uppercase mt-1 block">
          GIỜ
        </span>
      </div>
      <span className="text-lg font-bold text-[#D48806] -mt-3">:</span>
      <div className="text-center min-w-[38px] sm:min-w-[42px]">
        <span className="block text-[22px] sm:text-[26px] font-bold text-[#1D202A] dark:text-white leading-none font-mono tabular-nums">
          {String(remaining.minutes).padStart(2, '0')}
        </span>
        <span className="text-[9px] font-semibold tracking-wider text-[#838899] uppercase mt-1 block">
          PHÚT
        </span>
      </div>
      <span className="text-lg font-bold text-[#D48806] -mt-3">:</span>
      <div className="text-center min-w-[38px] sm:min-w-[42px]">
        <span className="block text-[22px] sm:text-[26px] font-bold text-[#FA8C16] dark:text-amber-400 leading-none font-mono tabular-nums">
          {String(remaining.seconds).padStart(2, '0')}
        </span>
        <span className="text-[9px] font-semibold tracking-wider text-[#838899] uppercase mt-1 block">
          GIÂY
        </span>
      </div>
    </div>
  );
};

export const AwardLeaderboard: React.FC<AwardLeaderboardProps> = ({
  isActive = true,
  activeSubTab = 'LEADERBOARD',
  onChangeSubTab,
}) => {
  const {
    getWeeklyAwardsForWeek,
    users,
    selectedWeek,
    selectedYear,
    simulatedTime,
    currentUser,
    finishWeekAndRollover,
    weeklyArchives,
    confirmDialog,
  } = useApp();

  // Isolated local week filter ONLY for AwardLeaderboard (never mutates global selectedWeek!)
  const [viewedWeek, setViewedWeek] = useState<number>(() => {
    const urlWeek = readUrlFilterParam('/awards', 'week');
    if (urlWeek) {
      const parsed = Number(urlWeek);
      if (!Number.isNaN(parsed) && parsed > 0) return parsed;
    }
    return selectedWeek;
  });

  const [searchQuery, setSearchQuery] = useState<string>(
    () => readUrlFilterParam('/awards', 'q') || ''
  );
  const [sortBy, setSortBy] = useState<SortOption>('effort');
  const [statusFilter, setStatusFilter] = useState<StatusFilterOption>('ALL');

  // Keep viewedWeek aligned if global selectedWeek advances after a rollover while user was on the latest week
  const [prevGlobalWeek, setPrevGlobalWeek] = useState<number>(selectedWeek);
  useEffect(() => {
    if (selectedWeek !== prevGlobalWeek) {
      if (viewedWeek === prevGlobalWeek) {
        setViewedWeek(selectedWeek);
      }
      setPrevGlobalWeek(selectedWeek);
    }
  }, [selectedWeek, prevGlobalWeek, viewedWeek]);

  // Sync local week + search query to /awards URL (only when viewing Leaderboard, not Bonus & Minus)
  useSyncFilterUrl(
    isActive && activeSubTab === 'LEADERBOARD',
    '/awards',
    {
      week: viewedWeek !== selectedWeek ? String(viewedWeek) : undefined,
      q: searchQuery.trim() || undefined,
    },
    { debounceKeys: ['q'], debounceMs: 300 }
  );

  // Dynamic week selector options (newest first)
  const weekOptions = useMemo(() => {
    const weekSet = new Set<number>([selectedWeek, viewedWeek]);
    weeklyArchives.forEach((a) => {
      if ((a.year || selectedYear) === selectedYear) {
        weekSet.add(a.weekNumber);
      }
    });
    const maxWeek = Math.max(selectedWeek, ...Array.from(weekSet));
    const minWeek = Math.min(95, ...Array.from(weekSet));
    for (let w = minWeek; w <= maxWeek; w++) {
      weekSet.add(w);
    }
    return Array.from(weekSet)
      .sort((a, b) => b - a)
      .map((w) => {
        const range = getWeekDateRangeStr(w, selectedYear);
        return {
          value: w,
          label: `Tuần ${w} (${range.startDate.slice(0, 5)}-${range.endDate.slice(0, 5)})`,
        };
      });
  }, [weeklyArchives, selectedWeek, viewedWeek, selectedYear]);

  const viewedRange = useMemo(
    () => getWeekDateRangeStr(viewedWeek, selectedYear),
    [viewedWeek, selectedYear]
  );

  const isWeekFinalized = useMemo(
    () =>
      weeklyArchives.some(
        (a) => a.weekNumber === viewedWeek && (a.year || selectedYear) === selectedYear
      ),
    [weeklyArchives, viewedWeek, selectedYear]
  );

  // Deadline timing (22:00 Sunday) with live auto-flip when wall clock reaches 22:00 CN
  const deadlineMs = useMemo(
    () => getWeekDeadline(viewedWeek, selectedYear).getTime(),
    [viewedWeek, selectedYear]
  );

  const timeAnchorRef = React.useRef<{ simMs: number; realMs: number }>({
    simMs: new Date(simulatedTime).getTime(),
    realMs: Date.now(),
  });
  const [isAtOrPastDeadline, setIsAtOrPastDeadline] = useState<boolean>(() => {
    const parsedSim = new Date(simulatedTime).getTime();
    const nowMs = Number.isNaN(parsedSim) ? Date.now() : parsedSim;
    return nowMs >= deadlineMs;
  });

  useEffect(() => {
    const parsedSim = new Date(simulatedTime).getTime();
    timeAnchorRef.current = {
      simMs: Number.isNaN(parsedSim) ? Date.now() : parsedSim,
      realMs: Date.now(),
    };
    const checkDeadline = () => {
      const elapsed = Math.max(0, Date.now() - timeAnchorRef.current.realMs);
      const virtualNowMs = timeAnchorRef.current.simMs + elapsed;
      const reached = virtualNowMs >= deadlineMs;
      setIsAtOrPastDeadline((prev) => (prev === reached ? prev : reached));
      return reached;
    };

    if (checkDeadline()) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (checkDeadline()) clearInterval(timer);
    }, 15000);
    return () => clearInterval(timer);
  }, [simulatedTime, deadlineMs]);

  const isPastDeadline = isAtOrPastDeadline;

  // Helper to filter disabled users
  const excludeDisabled = (list: WeeklyAwardSummary[]) =>
    list.filter(
      (w) =>
        !users.some(
          (u) =>
            u.account.toLowerCase() === w.account.toLowerCase() &&
            (u.disabled || u.status === 'disabled')
        )
    );

  // Current viewed week awards & previous week awards using Dense Ranking (same effort = same rank / đồng hạng)
  const enrichedAwards: EnrichedAwardItem[] = useMemo(() => {
    const computeDenseRanks = (list: WeeklyAwardSummary[]) => {
      const distinctEfforts: number[] = [];
      const countByEffort = new Map<number, number>();
      list.forEach((item) => {
        if (!distinctEfforts.includes(item.totalEffort)) {
          distinctEfforts.push(item.totalEffort);
        }
        countByEffort.set(item.totalEffort, (countByEffort.get(item.totalEffort) || 0) + 1);
      });
      distinctEfforts.sort((a, b) => b - a);
      const effortToRank = new Map<number, number>();
      distinctEfforts.forEach((eff, idx) => {
        effortToRank.set(eff, idx + 1);
      });
      return { effortToRank, countByEffort };
    };

    const currentList = excludeDisabled(getWeeklyAwardsForWeek(viewedWeek, selectedYear));
    const prevList =
      viewedWeek > 1 ? excludeDisabled(getWeeklyAwardsForWeek(viewedWeek - 1, selectedYear)) : [];

    const hasPrevWeekActivity = prevList.some((w) => w.totalEffort > 0 || w.totalTasks > 0);
    const prevRankMap = new Map<string, { rank: number; effort: number }>();
    if (hasPrevWeekActivity) {
      const { effortToRank: prevEffortToRank } = computeDenseRanks(prevList);
      prevList.forEach((item) => {
        prevRankMap.set(item.account.trim().toLowerCase(), {
          rank: prevEffortToRank.get(item.totalEffort) || prevList.length,
          effort: item.totalEffort,
        });
      });
    }

    const { effortToRank: currEffortToRank, countByEffort: currCountByEffort } =
      computeDenseRanks(currentList);

    return currentList.map((item) => {
      const currRank = currEffortToRank.get(item.totalEffort) || currentList.length;
      const isTiedRank = (currCountByEffort.get(item.totalEffort) || 0) > 1 && item.totalEffort > 0;
      const prev = prevRankMap.get(item.account.trim().toLowerCase());
      const rankDelta = prev ? prev.rank - currRank : null;
      const effortDelta = prev
        ? roundEffortStat(item.totalEffort - prev.effort)
        : null;

      return {
        ...item,
        rank: currRank,
        isTiedRank,
        prevRank: prev ? prev.rank : null,
        rankDelta,
        effortDelta,
      };
    });
  }, [getWeeklyAwardsForWeek, viewedWeek, selectedYear, users]);

  // Top 3 Leaders WITH TIES (ALL members sharing Top 1 / Top 2 / Top 3 positive effort are included!)
  const topThreeLeaders = useMemo(() => {
    if (isWeekFinalized) {
      return enrichedAwards
        .filter((w) => w.isTopEffort && w.totalEffort > 0)
        .sort((a, b) => (a.topEffortRank || a.rank) - (b.topEffortRank || b.rank));
    }
    return enrichedAwards.filter((w) => w.totalEffort > 0 && w.rank <= 3);
  }, [isWeekFinalized, enrichedAwards]);

  // Penalized members (official after finalized)
  const lateMembers = useMemo(
    () => (isWeekFinalized ? enrichedAwards.filter((w) => w.isLate) : []),
    [isWeekFinalized, enrichedAwards]
  );

  // Summary KPIs for Top 3 cards
  const summaryStats = useMemo(() => {
    const activeWithTasks = enrichedAwards.filter((w) => w.totalTasks > 0);
    const totalEffort = roundEffortStat(
      enrichedAwards.reduce((sum, w) => sum + (w.totalEffort || 0), 0)
    );
    const totalTasks = enrichedAwards.reduce((sum, w) => sum + (w.totalTasks || 0), 0);
    const totalReported = enrichedAwards.reduce((sum, w) => sum + (w.submittedCount || 0), 0);
    const onTimeMembers = activeWithTasks.filter(
      (w) => !w.isLate && w.submittedCount >= w.totalTasks
    ).length;

    return {
      membersCount: activeWithTasks.length || enrichedAwards.length,
      totalEffort,
      totalTasks,
      totalReported,
      onTimeMembers,
      activeWithTasksCount: activeWithTasks.length,
    };
  }, [enrichedAwards]);

  // Filtered & sorted rows for Global Ranking table (preserving each member's true effort `rank` & `rankDelta`!)
  const displayedRankings = useMemo(() => {
    let list = [...enrichedAwards];

    if (statusFilter === 'TOP3') {
      list = list.filter((item) =>
        isWeekFinalized ? item.isTopEffort : item.rank <= 3 && item.totalEffort > 0
      );
    } else if (statusFilter === 'PENALTY') {
      list = list.filter((item) => item.isLate || item.isMissingReport || item.isLateSubmission);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (item) =>
          item.userName.toLowerCase().includes(q) ||
          item.account.toLowerCase().includes(q) ||
          (item.specializations || []).some((s) => s.toLowerCase().includes(q))
      );
    }

    if (sortBy === 'tasks') {
      list.sort((a, b) => b.totalTasks - a.totalTasks || b.totalEffort - a.totalEffort);
    } else if (sortBy === 'rank_delta') {
      list.sort((a, b) => (b.rankDelta ?? -999) - (a.rankDelta ?? -999) || a.rank - b.rank);
    } else if (sortBy === 'name') {
      list.sort((a, b) => a.userName.localeCompare(b.userName, 'vi'));
    } else {
      list.sort((a, b) => a.rank - b.rank);
    }

    return list;
  }, [enrichedAwards, statusFilter, searchQuery, sortBy, isWeekFinalized]);

  // PO & Admin check
  const isPOOrAdmin = (u?: any): boolean => {
    if (!u) return false;
    if (u.role === 'Admin' || u.role === 'PO') return true;
    const specs = u.specializations || [];
    return specs.some((s: string) => s.toUpperCase() === 'PO');
  };

  const canFinalizeWeek =
    isPOOrAdmin(currentUser) &&
    !isWeekFinalized &&
    viewedWeek === selectedWeek &&
    isAtOrPastDeadline;

  const handleRollover = () => {
    confirmDialog({
      title: 'Xác nhận Chốt tuần & Lưu trữ',
      message: `Bạn có chắc chắn muốn KẾT THÚC TUẦN ${viewedWeek}? Các task hoàn thành sẽ lưu vào Lịch sử Tuần ${viewedWeek}, các task làm dở sẽ tự động chuyển sang Tuần ${viewedWeek + 1} và giữ nguyên % tiến độ.`,
      confirmText: 'Chốt tuần',
      type: 'warning',
      onConfirm: () => finishWeekAndRollover(),
    });
  };

  if (activeSubTab === 'BONUS_MINUS') {
    return (
      <BonusMinusView
        isActive={isActive}
        onBack={() => onChangeSubTab?.('LEADERBOARD')}
      />
    );
  }

  return (
    <div className="space-y-5">
      {/* Header Row (Skillex Leaderboard Title + Week Selector + Bonus & Minus + Finalize CTA) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-bold text-[#1D202A] dark:text-slate-100 tracking-tight">
              Bảng Xếp Hạng &amp; Thưởng Phạt
            </h1>
            {isWeekFinalized ? (
              <SahoStatusTag variant="success" showDot size="sm">
                Đã chốt Tuần {viewedWeek}
              </SahoStatusTag>
            ) : isAtOrPastDeadline ? (
              <SahoStatusTag variant="warning" showDot size="sm">
                Chờ chốt Tuần {viewedWeek}
              </SahoStatusTag>
            ) : (
              <SahoStatusTag variant="info" showDot size="sm">
                Đang diễn ra · Tuần {viewedWeek}
              </SahoStatusTag>
            )}
          </div>
          <p className="text-xs text-[#838899] dark:text-slate-400 mt-0.5">
            Tuần {viewedWeek} ({viewedRange.startDate} – {viewedRange.endDate}) · Hạn báo cáo 22:00 Chủ Nhật
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <Dropdown
            value={viewedWeek}
            onChange={(val) => setViewedWeek(Number(val))}
            options={weekOptions}
            size="sm"
            buttonClassName="h-[34px] py-0 px-3 text-xs font-medium bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF]"
          />

          <button
            type="button"
            onClick={() => onChangeSubTab?.('BONUS_MINUS')}
            className="inline-flex items-center gap-1.5 h-[34px] px-3 bg-white dark:bg-slate-900 hover:bg-[#E6F7FF] dark:hover:bg-sky-950/60 border border-[#E8E9EF] dark:border-slate-700 hover:border-[#1890FF] text-xs font-semibold text-[#1D202A] dark:text-slate-200 hover:text-[#1890FF] rounded-[8px] transition active:scale-95 shrink-0 cursor-pointer whitespace-nowrap"
            title="Xem bảng thống kê lũy kế thưởng / phạt toàn bộ các tuần"
          >
            <Wallet className="w-3.5 h-3.5 text-[#1890FF] shrink-0" />
            <span>Bonus &amp; Minus</span>
            <ChevronRight className="w-3.5 h-3.5 text-[#A2A6B4] -mr-0.5 shrink-0" />
          </button>

          {canFinalizeWeek && (
            <button
              type="button"
              onClick={handleRollover}
              className="inline-flex items-center justify-center gap-1.5 h-[34px] px-3.5 bg-[#1890FF] hover:bg-[#40A9FF] text-white text-xs font-medium rounded-[8px] shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition active:scale-95 shrink-0 cursor-pointer whitespace-nowrap"
              title="Lưu lịch sử tuần hiện tại và chuyển các task làm dở sang tuần tiếp theo"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>Chốt Tuần {viewedWeek}</span>
            </button>
          )}
        </div>
      </div>

      {/* Post-22:00 Sunday Unfinalized Notice Banner */}
      {!isWeekFinalized && isAtOrPastDeadline && (
        <div className="bg-[#FFF9EB] dark:bg-amber-950/40 border border-[#FFE4B5] dark:border-amber-800/80 rounded-[12px] px-4 py-3 flex items-center gap-3 text-xs text-[#AD6800] dark:text-amber-300">
          <Clock className="w-4 h-4 text-[#FA8C16] shrink-0" />
          <div className="leading-relaxed">
            <strong className="text-[#1D202A] dark:text-amber-100">Chưa chốt Tuần {viewedWeek}:</strong>{' '}
            Admin hoặc PO chưa bấm <strong>&quot;Chốt Tuần {viewedWeek}&quot;</strong>. Danh hiệu{' '}
            <strong>Top 3 Effort (+100K / +50K / +20K)</strong> và <strong>Cảnh Báo Phạt</strong> sẽ công bố chính thức ngay sau khi chốt tuần.
          </div>
        </div>
      )}

      {/* Row 1: 3-Card Hero Stat Strip (Skillex Top Row with Saho Figma Tokens) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-12 gap-3.5 items-stretch">
        {/* Card 1: Joined Members (Soft Mint Saho) */}
        <div className="xl:col-span-3 bg-[#F0FAF6] dark:bg-emerald-950/30 border border-[#D4F0E5] dark:border-emerald-900/60 rounded-[12px] p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <div className="w-10 h-10 rounded-full bg-[#0AB185] text-white flex items-center justify-center shadow-[0_4px_10px_rgba(10,177,133,0.28)]">
              <Users className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-medium text-[#0AB185] bg-white/80 dark:bg-emerald-950/60 px-2 py-0.5 rounded-full border border-[#D4F0E5] dark:border-emerald-800">
              Tuần {viewedWeek}
            </span>
          </div>
          <div>
            <p className="text-xs font-medium text-[#838899] dark:text-slate-400">Thành viên tham gia</p>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-[26px] font-bold text-[#1D202A] dark:text-white leading-tight tabular-nums">
                {summaryStats.membersCount}
              </span>
              <span className="text-[11px] text-[#0AB185] font-medium">
                {summaryStats.totalTasks} đầu việc
              </span>
            </div>
          </div>
        </div>

        {/* Card 2: Total Effort / Reported Goals (Soft Sky Saho) */}
        <div className="xl:col-span-3 bg-[#F0F7FF] dark:bg-sky-950/30 border border-[#D6E9FF] dark:border-sky-900/60 rounded-[12px] p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <div className="w-10 h-10 rounded-full bg-[#1890FF] text-white flex items-center justify-center shadow-[0_4px_10px_rgba(24,144,255,0.28)]">
              <TrendingUp className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-medium text-[#1890FF] bg-white/80 dark:bg-sky-950/60 px-2 py-0.5 rounded-full border border-[#D6E9FF] dark:border-sky-800">
              {summaryStats.onTimeMembers}/{summaryStats.activeWithTasksCount} đúng hạn
            </span>
          </div>
          <div>
            <p className="text-xs font-medium text-[#838899] dark:text-slate-400">Tổng Effort thực tế</p>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-[26px] font-bold text-[#1D202A] dark:text-white leading-tight font-mono tabular-nums">
                {summaryStats.totalEffort}h
              </span>
              <span className="text-[11px] text-[#1890FF] font-medium">
                {summaryStats.totalReported}/{summaryStats.totalTasks} đã báo cáo
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Remaining Time Countdown / Finalized Summary (Warm Saho Gold Banner) */}
        <div className="sm:col-span-2 xl:col-span-6 bg-[#FFF9EB] dark:bg-amber-950/30 border border-[#FFE4B5] dark:border-amber-900/60 rounded-[12px] p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-4">
            {isWeekFinalized ? (
              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="text-[15px] font-bold text-[#1D202A] dark:text-slate-100">
                    Tổng kết Tuần {viewedWeek} đã hoàn tất
                  </span>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <SahoStatusTag variant="success" size="sm">
                    <Award className="w-3 h-3" />
                    <span>{topThreeLeaders.length} Top Effort (+100K / +50K / +20K)</span>
                  </SahoStatusTag>
                  {lateMembers.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setStatusFilter(statusFilter === 'PENALTY' ? 'ALL' : 'PENALTY')}
                      className="cursor-pointer transition active:scale-95"
                      title="Bấm để lọc nhanh danh sách vi phạm bên dưới"
                    >
                      <SahoStatusTag variant="danger" size="sm">
                        <AlertTriangle className="w-3 h-3" />
                        <span>{lateMembers.length} vi phạm báo cáo</span>
                      </SahoStatusTag>
                    </button>
                  ) : (
                    <SahoStatusTag variant="info" size="sm">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>0 vi phạm · 100% đúng hạn</span>
                    </SahoStatusTag>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 flex-1 min-w-0">
                <div className="min-w-0">
                  <p className="text-[14px] sm:text-[15px] font-bold text-[#1D202A] dark:text-slate-100 leading-snug flex items-center gap-1.5">
                    <span>
                      {isPastDeadline ? 'Đã hết hạn báo cáo tuần' : 'Thời gian còn lại đến hạn báo cáo'}
                    </span>
                    <Flame className="w-4 h-4 text-[#FA8C16] fill-[#FA8C16] shrink-0" />
                  </p>
                  <p className="text-[11px] text-[#838899] dark:text-slate-400 mt-0.5">
                    {isPastDeadline
                      ? 'Báo cáo sau 22:00 CN trước khi chốt tuần tính Báo cáo muộn'
                      : 'Hạn chót 22:00 Chủ Nhật · Task 100% tự động hoàn tất'}
                  </p>
                </div>

                {/* Live Client-Side Countdown Digits (0 Vercel / 0 Firebase calls) */}
                <DeadlineCountdown
                  deadlineMs={deadlineMs}
                  simulatedTime={simulatedTime}
                  isActive={isActive}
                />
              </div>
            )}

            <div className="hidden sm:flex w-12 h-12 rounded-full bg-[#FFEBB8] dark:bg-amber-900/50 text-[#FA8C16] items-center justify-center shrink-0">
              <Trophy className="w-6 h-6" />
            </div>
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-[#838899] dark:text-slate-400 pt-2 border-t border-[#FFE4B5]/70 dark:border-amber-900/50">
            <Info className="w-3.5 h-3.5 text-[#D48806] shrink-0" />
            <span>
              Chỉ tính Effort các task <strong>đã báo cáo</strong>. Top 3 (<strong>+100K / +50K / +20K</strong>) có áp dụng <strong>đồng hạng</strong>; không báo cáo hoặc báo cáo muộn sau 22:00 CN vẫn bị phạt.
            </span>
          </div>
        </div>
      </div>

      {/* Row 2: Current Leaders (3-Card Skillex Grid) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-bold text-[#1D202A] dark:text-slate-100 tracking-tight">
              {isWeekFinalized ? `Top 3 Dẫn Đầu Tuần ${viewedWeek}` : `Top 3 Dẫn Đầu Tạm Tính`}
            </h2>
            {!isWeekFinalized && (
              <span className="text-[11px] text-[#838899] bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 px-2 py-0.5 rounded-full">
                Chính thức sau khi chốt tuần
              </span>
            )}
          </div>
          <span className="text-xs font-medium text-[#838899]">
            🥇 +100K · 🥈 +50K · 🥉 +20K
          </span>
        </div>

        {topThreeLeaders.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {topThreeLeaders.map((leader) => {
              const rank = (leader.topEffortRank || leader.rank) as 1 | 2 | 3;
              const isTopOne = rank === 1;
              const bonusLabel = formatBonusLabel(rank, leader.bonusAmount);
              const leaderUser = users.find(
                (u) => u.account.toLowerCase() === leader.account.toLowerCase()
              );

              const cardInner = (
                <div
                  className={
                    isTopOne
                      ? 'saho-top1-fire-card flex flex-col justify-between h-full'
                      : 'bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] overflow-hidden shadow-[0_1px_2px_rgba(29,32,42,0.03)] hover:shadow-[0_4px_12px_rgba(29,32,42,0.06)] transition-shadow flex flex-col justify-between h-full'
                  }
                >
                  {isTopOne && <TopOneFireBackdrop isActive={isActive} />}

                  {/* Top Info Row */}
                  <div className="relative z-10 p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative shrink-0">
                        <div
                          className={
                            isTopOne
                              ? 'rounded-full p-[2px] bg-gradient-to-tr from-[#FF4D4F] via-[#FA8C16] to-[#FFD666] shadow-[0_0_16px_rgba(255,169,64,0.85)]'
                              : ''
                          }
                        >
                          <UserAvatar
                            user={leaderUser}
                            account={leader.account}
                            name={leader.userName}
                            role={leader.role}
                            size="md"
                            shape="circle"
                            showSeasonalHat
                          />
                        </div>
                        {isTopOne && (
                          <span
                            className="saho-flame-icon-dance absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-gradient-to-t from-[#D4380D] via-[#FA8C16] to-[#FFD666] flex items-center justify-center shadow-[0_0_10px_rgba(255,169,64,0.95)] ring-2 ring-[#3B0D05]"
                            title="Top 1 bùng cháy!"
                          >
                            <Flame className="w-3 h-3 text-white fill-[#FFFBE6]" />
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p
                          className={`text-xs font-semibold truncate ${
                            isTopOne
                              ? 'text-[#FFE7BA]'
                              : 'font-medium text-[#838899] dark:text-slate-400'
                          }`}
                        >
                          {leader.userName}
                        </p>
                        <div className="flex items-baseline gap-1.5 mt-0.5">
                          <span
                            className={`text-[22px] font-bold leading-tight font-mono tabular-nums ${
                              isTopOne
                                ? 'text-white drop-shadow-[0_1px_10px_rgba(255,214,102,0.7)]'
                                : 'text-[#1D202A] dark:text-white'
                            }`}
                          >
                            {roundEffortStat(leader.totalEffort)}h
                          </span>
                          <span
                            className={`text-[11px] font-medium ${
                              isTopOne ? 'text-[#FFD591]' : 'text-[#A2A6B4]'
                            }`}
                          >
                            effort
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                          <span
                            className={`text-[10px] font-mono ${
                              isTopOne ? 'text-[#FFD591]/90' : 'text-[#838899]'
                            }`}
                          >
                            @{leader.account}
                          </span>
                          {isTopOne && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-gradient-to-r from-[#FA541C] to-[#FA8C16] text-white shadow-[0_0_10px_rgba(250,140,22,0.6)]">
                              <Flame className="w-2.5 h-2.5 fill-[#FFFBE6] text-[#FFFBE6]" />
                              <span>ON FIRE</span>
                            </span>
                          )}
                          {leader.isTiedRank && (
                            isTopOne ? (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#FFD666]/20 text-[#FFE58F] border border-[#FFD666]/40">
                                Đồng hạng {rank}
                              </span>
                            ) : (
                              <SahoStatusTag variant="info" size="sm">
                                Đồng hạng {rank}
                              </SahoStatusTag>
                            )
                          )}
                          {leader.isLate && (
                            isTopOne ? (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#FF4D4F]/30 text-[#FFCCC7] border border-[#FF7875]/50">
                                {leader.isMissingReport ? 'Chưa báo cáo' : 'Báo cáo muộn'}
                              </span>
                            ) : (
                              <SahoStatusTag variant="danger" size="sm">
                                {leader.isMissingReport ? 'Chưa báo cáo' : 'Báo cáo muộn'}
                              </SahoStatusTag>
                            )
                          )}
                        </div>
                      </div>
                    </div>

                    <div
                      className={
                        isTopOne
                          ? 'drop-shadow-[0_0_12px_rgba(255,214,102,0.85)]'
                          : ''
                      }
                    >
                      <RankWreathBadge rank={rank} />
                    </div>
                  </div>

                  {/* Bottom 3-Column Metrics (Matching Skillex WINS | TASKS | ACH.) */}
                  <div
                    className={
                      isTopOne
                        ? 'saho-top1-fire-metrics relative z-10 grid grid-cols-3 divide-x'
                        : 'grid grid-cols-3 divide-x divide-[#E8E9EF] dark:divide-slate-800 border-t border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB]/60 dark:bg-slate-800/30'
                    }
                  >
                    <div className="px-3 py-2.5">
                      <span
                        className={`block text-[10px] font-semibold uppercase tracking-wider ${
                          isTopOne ? 'text-[#FFD591]/80' : 'text-[#A2A6B4]'
                        }`}
                      >
                        Thưởng
                      </span>
                      <span
                        className={`block text-[14px] font-bold mt-0.5 tabular-nums ${
                          isTopOne
                            ? isWeekFinalized
                              ? 'text-[#FFD666] drop-shadow-[0_0_8px_rgba(255,214,102,0.55)]'
                              : 'text-[#FFE7BA]'
                            : isWeekFinalized
                            ? 'text-[#0AB185]'
                            : 'text-[#838899]'
                        }`}
                      >
                        {isWeekFinalized ? bonusLabel : `${bonusLabel}*`}
                      </span>
                    </div>

                    <div className="px-3 py-2.5">
                      <span
                        className={`block text-[10px] font-semibold uppercase tracking-wider ${
                          isTopOne ? 'text-[#FFD591]/80' : 'text-[#A2A6B4]'
                        }`}
                      >
                        Báo cáo
                      </span>
                      <span
                        className={`block text-[14px] font-bold mt-0.5 tabular-nums ${
                          isTopOne ? 'text-white' : 'text-[#1D202A] dark:text-slate-100'
                        }`}
                      >
                        {leader.submittedCount}/{leader.totalTasks}
                      </span>
                    </div>

                    <div className="px-3 py-2.5">
                      <span
                        className={`block text-[10px] font-semibold uppercase tracking-wider ${
                          isTopOne ? 'text-[#FFD591]/80' : 'text-[#A2A6B4]'
                        }`}
                      >
                        So tuần trước
                      </span>
                      <div className="mt-1 flex items-center gap-1">
                        <RankMovementIndicator
                          rankDelta={leader.rankDelta}
                          prevRank={leader.prevRank}
                          prevWeek={viewedWeek - 1}
                          showValue
                          onFire={isTopOne}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              );

              return isTopOne ? (
                <div key={leader.account} className="saho-top1-fire-wrapper">
                  {cardInner}
                </div>
              ) : (
                <React.Fragment key={leader.account}>{cardInner}</React.Fragment>
              );
            })}
          </div>
        ) : (
          <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] py-8 px-4 text-center text-xs text-[#838899]">
            Chưa có thành viên nào ghi nhận giờ Effort trong Tuần {viewedWeek}.
          </div>
        )}
      </div>

      {/* Compact Penalty Alert Strip (Shown when finalized & violations exist) */}
      {isWeekFinalized && lateMembers.length > 0 && (
        <div className="bg-white dark:bg-slate-900 border border-[#FFCCC7] dark:border-rose-900/70 rounded-[12px] overflow-hidden shadow-[0_1px_2px_rgba(255,77,79,0.05)]">
          <div className="px-4 py-2.5 bg-[#FFF2F0] dark:bg-rose-950/40 border-b border-[#FFCCC7]/80 dark:border-rose-900/60 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-xs font-bold text-[#CF1322] dark:text-rose-300">
              <AlertTriangle className="w-4 h-4 text-[#FF4D4F] shrink-0" />
              <span>Cảnh Báo Phạt Báo Cáo Tuần {viewedWeek} (Sau 22:00 CN)</span>
            </div>
            <SahoStatusTag variant="danger" size="sm">
              {lateMembers.length} thành viên vi phạm
            </SahoStatusTag>
          </div>
          <div className="p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {lateMembers.map((m) => {
              const hasMissing = Boolean(m.isMissingReport);
              const hasLateSub = Boolean(m.isLateSubmission) || (Boolean(m.isLate) && !hasMissing);
              return (
                <div
                  key={m.account}
                  className="bg-[#F8FAFB] dark:bg-slate-800/60 border border-[#E8E9EF] dark:border-slate-700/80 rounded-[10px] p-2.5 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      user={users.find((u) => u.account.toLowerCase() === m.account.toLowerCase())}
                      account={m.account}
                      name={m.userName}
                      role={m.role}
                      size="xs"
                      shape="circle"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-xs font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                          {m.userName}
                        </span>
                        {m.isTopEffort && m.topEffortRank && (
                          <span className="text-[9px] font-semibold px-1.5 py-0.2 rounded bg-[rgba(10,177,133,0.14)] text-[#0AB185] shrink-0">
                            Top {m.topEffortRank}
                          </span>
                        )}
                      </div>
                      <span className="text-[10.5px] text-[#838899] block truncate">
                        {hasMissing && hasLateSub
                          ? `Chưa báo cáo (${m.submittedCount}/${m.totalTasks}) & Muộn ${m.lateCount || 1} task`
                          : hasMissing
                          ? `Chưa báo cáo (${m.submittedCount}/${m.totalTasks} task)`
                          : m.lateCount && m.lateCount > 0
                          ? `Báo cáo muộn ${m.lateCount} task sau 22:00 CN`
                          : 'Báo cáo muộn sau 22:00 CN'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                    {hasMissing && (
                      <SahoStatusTag variant="danger" size="sm">
                        Chưa báo cáo
                      </SahoStatusTag>
                    )}
                    {hasLateSub && (
                      <SahoStatusTag variant="warning" size="sm">
                        Báo cáo muộn
                      </SahoStatusTag>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Row 3: Global Ranking Table (Skillex Global Ranking with Saho Tokens) */}
      <div className="space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-[15px] font-bold text-[#1D202A] dark:text-slate-100 tracking-tight">
              Bảng Xếp Hạng Toàn Đội
            </h2>

            {/* Segmented Filter Pill (Tất cả | Top 3 | Vi phạm) */}
            <div className="inline-flex items-center bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[8px] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setStatusFilter('ALL')}
                className={`h-[26px] px-2.5 rounded-[6px] font-medium transition cursor-pointer ${
                  statusFilter === 'ALL'
                    ? 'bg-[#1890FF] text-white'
                    : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200'
                }`}
              >
                Tất cả ({enrichedAwards.length})
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter('TOP3')}
                className={`h-[26px] px-2.5 rounded-[6px] font-medium transition cursor-pointer ${
                  statusFilter === 'TOP3'
                    ? 'bg-[#1890FF] text-white'
                    : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200'
                }`}
              >
                Top 3 ({topThreeLeaders.length})
              </button>
              {isWeekFinalized && (
                <button
                  type="button"
                  onClick={() => setStatusFilter('PENALTY')}
                  className={`h-[26px] px-2.5 rounded-[6px] font-medium transition cursor-pointer ${
                    statusFilter === 'PENALTY'
                      ? 'bg-[#FF4D4F] text-white'
                      : 'text-[#838899] hover:text-[#FF4D4F]'
                  }`}
                >
                  Vi phạm ({lateMembers.length})
                </button>
              )}
            </div>
          </div>

          {/* Sort by + Search (Exact Skillex Global Ranking toolbar) */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-medium text-[#838899] shrink-0">Sắp xếp:</span>
              <Dropdown
                value={sortBy}
                onChange={(val) => setSortBy(val as SortOption)}
                options={[
                  { value: 'effort', label: 'Tổng Effort (cao → thấp)' },
                  { value: 'tasks', label: 'Số task giao' },
                  { value: 'rank_delta', label: 'Thăng hạng nhiều nhất' },
                  { value: 'name', label: 'Tên A → Z' },
                ]}
                size="sm"
                buttonClassName="h-[34px] py-0 px-3 text-xs font-medium bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF]"
              />
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-[#838899] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm theo tên, @account..."
                className="w-full h-[34px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] pl-8 pr-7 text-xs text-[#1D202A] dark:text-slate-100 placeholder:text-[#A2A6B4] focus:outline-none focus:border-[#1890FF] focus:shadow-[0_0_0_3px_#E6F7FF] transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#A2A6B4] hover:text-[#1D202A] p-0.5 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Ranking Container */}
        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] overflow-hidden shadow-[0_1px_2px_rgba(29,32,42,0.03)]">
          {/* DESKTOP TABLE */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-[13px] border-collapse">
              <thead>
                <tr className="h-[42px] bg-[#F8FAFB] dark:bg-slate-800/70 text-[#838899] dark:text-slate-400 text-[11px] font-semibold uppercase tracking-wider border-b border-[#E8E9EF] dark:border-slate-800">
                  <th className="py-2.5 px-4 w-28">Hạng</th>
                  <th className="py-2.5 px-3">Thành viên</th>
                  <th className="py-2.5 px-3">Chuyên môn</th>
                  <th className="py-2.5 px-3 text-center">Báo cáo</th>
                  <th className="py-2.5 px-3 text-center">So Tuần {viewedWeek - 1}</th>
                  <th className="py-2.5 px-3 text-center">Trạng thái</th>
                  <th className="py-2.5 px-4 text-right">Tổng Effort</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E9EF]/80 dark:divide-slate-800">
                {displayedRankings.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-xs text-[#A2A6B4]">
                      Không tìm thấy thành viên nào phù hợp với bộ lọc hiện tại.
                    </td>
                  </tr>
                ) : (
                  displayedRankings.map((item) => {
                    const userObj = users.find(
                      (u) => u.account.toLowerCase() === item.account.toLowerCase()
                    );
                    const hasMissing = Boolean(item.isMissingReport);
                    const hasLateSub =
                      Boolean(item.isLateSubmission) || (Boolean(item.isLate) && !hasMissing);

                    return (
                      <tr
                        key={item.account}
                        className={`hover:bg-[#F8FAFB] dark:hover:bg-slate-800/40 transition-colors ${
                          item.isLate ? 'bg-[#FFF2F0]/40 dark:bg-rose-950/15' : ''
                        }`}
                      >
                        {/* Rank + Up/Down Circle Indicator */}
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <RankMovementIndicator
                              rankDelta={item.rankDelta}
                              prevRank={item.prevRank}
                              prevWeek={viewedWeek - 1}
                            />
                            <span
                              className={`font-mono font-bold text-[13px] tabular-nums w-5 ${
                                item.rank <= 3 && item.totalEffort > 0
                                  ? 'text-[#1D202A] dark:text-white'
                                  : 'text-[#838899]'
                              }`}
                            >
                              {item.rank}
                            </span>
                            {item.rankDelta !== null && item.rankDelta !== 0 && (
                              <span
                                className={`text-[10px] font-semibold tabular-nums ${
                                  item.rankDelta > 0 ? 'text-[#0AB185]' : 'text-[#FF4D4F]'
                                }`}
                              >
                                {item.rankDelta > 0 ? `+${item.rankDelta}` : item.rankDelta}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* User Avatar + Name + @account */}
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <UserAvatar
                              user={userObj}
                              account={item.account}
                              name={item.userName}
                              role={item.role}
                              size="xs"
                              shape="circle"
                            />
                            <div className="min-w-0">
                              <span className="font-semibold text-[#1D202A] dark:text-slate-100 block truncate text-[13px]">
                                {item.userName}
                              </span>
                              <span className="text-[11px] text-[#A2A6B4] font-mono block truncate">
                                @{item.account}
                              </span>
                            </div>
                          </div>
                        </td>

                        {/* Specializations */}
                        <td className="py-3 px-3">
                          <div className="flex flex-wrap gap-1">
                            {(item.specializations || ['BA']).map((s) => (
                              <SahoStatusTag key={s} variant="info" shape="tag" size="sm">
                                {s}
                              </SahoStatusTag>
                            ))}
                          </div>
                        </td>

                        {/* Tasks reported / total */}
                        <td className="py-3 px-3 text-center whitespace-nowrap font-mono text-xs text-[#49526A] dark:text-slate-300 tabular-nums">
                          {item.totalTasks === 0 ? (
                            <span className="text-[#A2A6B4]">0 task</span>
                          ) : (
                            <span>
                              <strong className="text-[#1D202A] dark:text-white">
                                {item.submittedCount}
                              </strong>
                              /{item.totalTasks} task
                            </span>
                          )}
                        </td>

                        {/* Effort Delta vs Previous Week */}
                        <td className="py-3 px-3 text-center whitespace-nowrap font-mono text-xs tabular-nums">
                          {item.effortDelta === null ? (
                            <span className="text-[#A2A6B4]">—</span>
                          ) : item.effortDelta > 0 ? (
                            <span className="text-[#0AB185] font-semibold">
                              +{item.effortDelta}h
                            </span>
                          ) : item.effortDelta < 0 ? (
                            <span className="text-[#FF4D4F] font-semibold">
                              {item.effortDelta}h
                            </span>
                          ) : (
                            <span className="text-[#A2A6B4]">0h</span>
                          )}
                        </td>

                        {/* Reward & Penalty Status Pills */}
                        <td className="py-3 px-3 text-center">
                          <div className="flex items-center justify-center gap-1.5 flex-wrap">
                            {item.isTopEffort && (
                              <SahoStatusTag variant="success" size="sm">
                                <Award className="w-3 h-3" />
                                <span>
                                  {item.isTiedRank ? 'Đồng hạng ' : ''}Top {item.topEffortRank || item.rank} (
                                  {formatBonusLabel(item.topEffortRank, item.bonusAmount)})
                                </span>
                              </SahoStatusTag>
                            )}
                            {hasMissing && (
                              <span title={item.penaltyReason}>
                                <SahoStatusTag variant="danger" showDot size="sm">
                                  Chưa báo cáo
                                </SahoStatusTag>
                              </span>
                            )}
                            {hasLateSub && (
                              <span title={item.penaltyReason}>
                                <SahoStatusTag variant="warning" showDot size="sm">
                                  Báo cáo muộn
                                </SahoStatusTag>
                              </span>
                            )}
                            {!hasMissing && !hasLateSub && (
                              item.totalTasks > 0 && item.submittedCount === item.totalTasks ? (
                                <SahoStatusTag variant="success" showDot size="sm">
                                  Đã báo cáo
                                </SahoStatusTag>
                              ) : (
                                <SahoStatusTag variant="neutral" showDot size="sm">
                                  {item.totalTasks === 0 ? 'Không có task' : 'Chờ báo cáo'}
                                </SahoStatusTag>
                              )
                            )}
                          </div>
                        </td>

                        {/* Right-aligned Total Effort (Skillex Total points style) */}
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <span className="font-mono font-bold text-[14px] text-[#1D202A] dark:text-white tabular-nums">
                            {roundEffortStat(item.totalEffort)}h
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* MOBILE CARD LIST */}
          <div className="md:hidden divide-y divide-[#E8E9EF] dark:divide-slate-800">
            {displayedRankings.length === 0 ? (
              <div className="py-10 text-center text-xs text-[#A2A6B4]">
                Không tìm thấy thành viên nào phù hợp.
              </div>
            ) : (
              displayedRankings.map((item) => {
                const userObj = users.find(
                  (u) => u.account.toLowerCase() === item.account.toLowerCase()
                );
                const hasMissing = Boolean(item.isMissingReport);
                const hasLateSub =
                  Boolean(item.isLateSubmission) || (Boolean(item.isLate) && !hasMissing);

                return (
                  <div
                    key={`mob-${item.account}`}
                    className={`p-3.5 space-y-2 ${
                      item.isLate ? 'bg-[#FFF2F0]/45 dark:bg-rose-950/15' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <RankMovementIndicator
                          rankDelta={item.rankDelta}
                          prevRank={item.prevRank}
                          prevWeek={viewedWeek - 1}
                        />
                        <span className="font-mono font-bold text-xs text-[#1D202A] dark:text-slate-100 w-4 tabular-nums">
                          {item.rank}
                        </span>
                        <UserAvatar
                          user={userObj}
                          account={item.account}
                          name={item.userName}
                          role={item.role}
                          size="xs"
                          shape="circle"
                        />
                        <div className="min-w-0">
                          <span className="font-semibold text-xs text-[#1D202A] dark:text-slate-100 block truncate">
                            {item.userName}
                          </span>
                          <span className="text-[10px] text-[#A2A6B4] font-mono block truncate">
                            @{item.account} · {item.submittedCount}/{item.totalTasks} task
                          </span>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="font-mono font-bold text-sm text-[#1D202A] dark:text-white block tabular-nums">
                          {roundEffortStat(item.totalEffort)}h
                        </span>
                        {item.effortDelta !== null && item.effortDelta !== 0 && (
                          <span
                            className={`text-[10px] font-mono font-semibold ${
                              item.effortDelta > 0 ? 'text-[#0AB185]' : 'text-[#FF4D4F]'
                            }`}
                          >
                            {item.effortDelta > 0 ? `+${item.effortDelta}h` : `${item.effortDelta}h`}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#E8E9EF]/80 dark:border-slate-800 flex-wrap">
                      <div className="flex items-center gap-1 flex-wrap">
                        {(item.specializations || ['BA']).map((s) => (
                          <SahoStatusTag key={s} variant="info" shape="tag" size="sm">
                            {s}
                          </SahoStatusTag>
                        ))}
                      </div>

                      <div className="flex items-center gap-1 flex-wrap justify-end">
                        {item.isTopEffort && (
                          <SahoStatusTag variant="success" size="sm">
                            <Award className="w-3 h-3" />
                            <span>
                              {item.isTiedRank ? 'Đồng hạng ' : ''}Top {item.topEffortRank || item.rank} (
                              {formatBonusLabel(item.topEffortRank, item.bonusAmount)})
                            </span>
                          </SahoStatusTag>
                        )}
                        {hasMissing && (
                          <SahoStatusTag variant="danger" showDot size="sm">
                            Chưa báo cáo
                          </SahoStatusTag>
                        )}
                        {hasLateSub && (
                          <SahoStatusTag variant="warning" showDot size="sm">
                            Báo cáo muộn
                          </SahoStatusTag>
                        )}
                        {!hasMissing && !hasLateSub && (
                          <SahoStatusTag
                            variant={
                              item.totalTasks > 0 && item.submittedCount === item.totalTasks
                                ? 'success'
                                : 'neutral'
                            }
                            showDot
                            size="sm"
                          >
                            {item.totalTasks === 0
                              ? 'Không có task'
                              : item.submittedCount === item.totalTasks
                              ? 'Đã báo cáo'
                              : 'Chờ báo cáo'}
                          </SahoStatusTag>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

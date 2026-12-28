'use client';

import React, { useState } from 'react';
import type { WeeklyAwardSummary } from '../../types/task';

export interface ProfileTrendPoint {
  label: string;
  fullLabel: string;
  effort: number;
  isCurrent?: boolean;
  isTopEffort?: boolean;
  isLate?: boolean;
}

export interface ProfileArchivedWeekItem {
  weekNumber: number;
  year: number;
  archivedAt: string;
  award: WeeklyAwardSummary;
}

export function formatProfileShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function parseProfileSkillTokens(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(/[,;/|\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Figma-styled circular progress gauge for Employee Profile Overview -> Performance & Effort card.
 */
export const EffortArcGauge: React.FC<{
  percent: number;
  primaryValue: string;
  subLabel: string;
}> = ({ percent, primaryValue, subLabel }) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const size = 112;
  const strokeWidth = 11;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          className="stroke-[#EBF1F8] dark:stroke-slate-700/80"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="url(#sahoProfileGaugeGrad)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-all duration-500 ease-out"
        />
        <defs>
          <linearGradient id="sahoProfileGaugeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#1890FF" />
            <stop offset="100%" stopColor="#40A9FF" />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight">
        <span className="text-[20px] font-bold text-[#1890FF] tabular-nums tracking-tight">
          {primaryValue}
        </span>
        <span className="text-[10.5px] font-medium text-[#838899] dark:text-slate-400">
          {subLabel}
        </span>
      </div>
    </div>
  );
};

/**
 * Figma-styled smooth blue area line chart for real Weekly Effort trend.
 */
export const WeeklyEffortTrendChart: React.FC<{ points: ProfileTrendPoint[] }> = ({ points }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="h-[150px] flex items-center justify-center text-[12px] text-[#838899] dark:text-slate-400">
        Chưa có dữ liệu Effort theo tuần.
      </div>
    );
  }

  const width = 520;
  const height = 160;
  const padLeft = 36;
  const padRight = 18;
  const padTop = 26;
  const padBottom = 26;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const maxRaw = Math.max(...points.map((p) => p.effort), 10);
  const yMax = Math.ceil(maxRaw / 5) * 5;
  const yTicks = [0, Math.round(yMax / 2), yMax];

  const coords = points.map((p, i) => {
    const x =
      points.length === 1
        ? padLeft + innerW / 2
        : padLeft + (i / (points.length - 1)) * innerW;
    const y = padTop + innerH - (p.effort / yMax) * innerH;
    return { x, y, point: p };
  });

  let linePath = `M ${coords[0].x} ${coords[0].y}`;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const cpX = (prev.x + curr.x) / 2;
    linePath += ` C ${cpX} ${prev.y}, ${cpX} ${curr.y}, ${curr.x} ${curr.y}`;
  }

  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x} ${padTop + innerH} L ${coords[0].x} ${padTop + innerH} Z`
      : '';

  const activeIdx =
    hoveredIdx !== null ? hoveredIdx : coords.length > 1 ? coords.length - 1 : 0;
  const activeCoord = coords[activeIdx];

  return (
    <div className="relative w-full h-[160px] select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-full overflow-visible"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="sahoTrendAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1890FF" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#1890FF" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {yTicks.map((tick) => {
          const y = padTop + innerH - (tick / yMax) * innerH;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                strokeDasharray="3 4"
                className="stroke-[#E8EDF4] dark:stroke-slate-700/80"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={y + 3.5}
                textAnchor="end"
                className="fill-[#9AA0AE] dark:fill-slate-400 text-[10px] font-medium"
              >
                {tick}h
              </text>
            </g>
          );
        })}

        {areaPath && <path d={areaPath} fill="url(#sahoTrendAreaGrad)" />}

        {coords.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke="#1890FF"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {activeCoord && (
          <line
            x1={activeCoord.x}
            y1={activeCoord.y}
            x2={activeCoord.x}
            y2={padTop + innerH}
            stroke="#1890FF"
            strokeOpacity="0.28"
            strokeDasharray="2 3"
            strokeWidth="1"
          />
        )}

        {coords.map((c, idx) => {
          const isActive = idx === activeIdx;
          return (
            <g
              key={`${c.point.label}-${idx}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={c.x - 18}
                y={padTop}
                width={36}
                height={innerH + padBottom}
                fill="transparent"
              />
              <circle
                cx={c.x}
                cy={c.y}
                r={isActive ? 5 : 3.2}
                className={
                  c.point.isLate
                    ? 'fill-[#FF4D4F] stroke-white dark:stroke-slate-900'
                    : c.point.isTopEffort
                    ? 'fill-[#0AB185] stroke-white dark:stroke-slate-900'
                    : 'fill-[#1890FF] stroke-white dark:stroke-slate-900'
                }
                strokeWidth="2"
              />
              <text
                x={c.x}
                y={height - 6}
                textAnchor="middle"
                className={`text-[10px] ${
                  isActive
                    ? 'fill-[#1D202A] dark:fill-slate-100 font-semibold'
                    : 'fill-[#9AA0AE] dark:fill-slate-400 font-medium'
                }`}
              >
                {c.point.label}
              </text>
            </g>
          );
        })}
      </svg>

      {activeCoord && (
        <div
          className="pointer-events-none absolute px-2 py-0.5 rounded-[6px] bg-[#2C3545] dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold shadow-sm whitespace-nowrap transition-all duration-150 -translate-x-1/2 -translate-y-full"
          style={{
            left: `${(activeCoord.x / width) * 100}%`,
            top: `${Math.max(10, ((activeCoord.y - 10) / height) * 100)}%`,
          }}
        >
          {activeCoord.point.fullLabel}: {activeCoord.point.effort}h
        </div>
      )}
    </div>
  );
};

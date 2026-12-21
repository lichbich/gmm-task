'use client';

import React, { useState, useRef, useEffect, useCallback, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { Clock, ChevronUp, ChevronDown } from 'lucide-react';

export interface TimePickerProps {
  value: string; // "HH:mm"
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  buttonClassName?: string;
  /** When set (e.g. on an End Time picker), shows 1-click duration chips (+30p, +1h, +1.5h, +2h) */
  referenceStartTime?: string;
  /** Optional quick presets shown on Start Time picker */
  quickPresets?: string[];
  align?: 'left' | 'right' | 'auto';
}

interface PopoverCoords {
  top?: number;
  bottom?: number;
  left: number;
  isUp: boolean;
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

function parseHHMM(val: string): { h: number; m: number } {
  const match = /^(\d{1,2}):(\d{1,2})$/.exec((val || '').trim());
  if (!match) return { h: 9, m: 0 };
  const h = Math.max(0, Math.min(23, Number(match[1]) || 0));
  const m = Math.max(0, Math.min(59, Number(match[2]) || 0));
  return { h, m };
}

function formatHHMM(h: number, m: number): string {
  const hh = ((h % 24) + 24) % 24;
  const mm = ((m % 60) + 60) % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function addMinutesClamped(hhmm: string, deltaMins: number): string {
  const { h, m } = parseHHMM(hhmm);
  const total = Math.min(23 * 60 + 55, Math.max(0, h * 60 + m + deltaMins));
  return formatHHMM(Math.floor(total / 60), total % 60);
}

export const TimePicker: React.FC<TimePickerProps> = ({
  value,
  onChange,
  placeholder = '09:00',
  disabled = false,
  className = '',
  buttonClassName = '',
  referenceStartTime,
  quickPresets,
  align = 'auto',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const hourListRef = useRef<HTMLDivElement>(null);
  const minuteListRef = useRef<HTMLDivElement>(null);

  const { h: selectedHour, m: selectedMinute } = parseHHMM(value);

  useEffect(() => {
    setMounted(true);
  }, []);

  const calculatePosition = useCallback((): PopoverCoords | null => {
    if (!buttonRef.current) return null;
    const rect = buttonRef.current.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;
    const margin = 8;
    const popupWidth = 236;
    const popupHeight = 312;

    if (rect.bottom < 0 || rect.top > viewportHeight) return null;

    const spaceBelow = viewportHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const isUp = spaceBelow < popupHeight && spaceAbove > spaceBelow;

    let left = rect.left;
    if (align === 'right') {
      left = rect.right - popupWidth;
    } else if (align === 'auto' && left + popupWidth > viewportWidth - margin) {
      left = rect.right - popupWidth;
    }
    if (left < margin) left = margin;
    if (left + popupWidth > viewportWidth - margin) {
      left = Math.max(margin, viewportWidth - popupWidth - margin);
    }

    return isUp
      ? { bottom: viewportHeight - rect.top + 6, left, isUp: true }
      : { top: rect.bottom + 6, left, isUp: false };
  }, [align]);

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null);
      return;
    }
    setCoords(calculatePosition());

    // Center active hour & minute in scroll columns on open
    requestAnimationFrame(() => {
      const activeHourEl = hourListRef.current?.querySelector<HTMLElement>(
        `[data-hour="${selectedHour}"]`
      );
      if (activeHourEl && hourListRef.current) {
        hourListRef.current.scrollTop =
          activeHourEl.offsetTop -
          hourListRef.current.clientHeight / 2 +
          activeHourEl.clientHeight / 2;
      }
      const nearestMin = MINUTES.reduce((best, cur) =>
        Math.abs(cur - selectedMinute) < Math.abs(best - selectedMinute) ? cur : best
      );
      const activeMinEl = minuteListRef.current?.querySelector<HTMLElement>(
        `[data-minute="${nearestMin}"]`
      );
      if (activeMinEl && minuteListRef.current) {
        minuteListRef.current.scrollTop =
          activeMinEl.offsetTop -
          minuteListRef.current.clientHeight / 2 +
          activeMinEl.clientHeight / 2;
      }
    });
  }, [isOpen, calculatePosition, selectedHour, selectedMinute]);

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        popupRef.current &&
        !popupRef.current.contains(target)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };

    const handleReposition = (event: Event) => {
      if (popupRef.current && event.target && popupRef.current.contains(event.target as Node)) {
        return;
      }
      setCoords(calculatePosition());
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleReposition);
    window.addEventListener('scroll', handleReposition, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleReposition);
      window.removeEventListener('scroll', handleReposition, true);
    };
  }, [isOpen, calculatePosition]);

  const stepHour = (delta: number) => {
    onChange(formatHHMM(selectedHour + delta, selectedMinute));
  };

  const stepMinute = (delta: number) => {
    const nextTotal = selectedHour * 60 + selectedMinute + delta;
    const wrapped = ((nextTotal % (24 * 60)) + 24 * 60) % (24 * 60);
    onChange(formatHHMM(Math.floor(wrapped / 60), wrapped % 60));
  };

  const defaultPresets = quickPresets || ['09:00', '14:00', '20:00'];

  const popoverNode =
    isOpen && mounted && coords
      ? createPortal(
          <div
            ref={popupRef}
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: 236,
              zIndex: 99999,
            }}
            className="bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] rounded-[12px] shadow-[0_12px_32px_rgba(29,32,42,0.14)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.45)] overflow-hidden select-none"
          >
            {/* Compact Digital Stepper Header (matching reference `12 : 00` style in Saho Figma Blue) */}
            <div className="px-3 py-2.5 bg-[#F8FAFB] dark:bg-[#26272a] border-b border-[#E8E9EF] dark:border-[#323438] flex items-center justify-center gap-3">
              {/* Hour stepper */}
              <div className="flex flex-col items-center">
                <button
                  type="button"
                  onClick={() => stepHour(1)}
                  title="Tăng 1 giờ"
                  className="w-7 h-5 rounded hover:bg-[rgba(24,144,255,0.12)] text-[#838899] hover:text-[#1890FF] flex items-center justify-center transition cursor-pointer"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono text-[18px] font-bold text-[#1D202A] dark:text-slate-100 leading-tight tabular-nums w-8 text-center">
                  {String(selectedHour).padStart(2, '0')}
                </span>
                <button
                  type="button"
                  onClick={() => stepHour(-1)}
                  title="Giảm 1 giờ"
                  className="w-7 h-5 rounded hover:bg-[rgba(24,144,255,0.12)] text-[#838899] hover:text-[#1890FF] flex items-center justify-center transition cursor-pointer"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>

              <span className="font-mono text-[18px] font-bold text-[#1890FF] pb-0.5">:</span>

              {/* Minute stepper */}
              <div className="flex flex-col items-center">
                <button
                  type="button"
                  onClick={() => stepMinute(5)}
                  title="Tăng 5 phút"
                  className="w-7 h-5 rounded hover:bg-[rgba(24,144,255,0.12)] text-[#838899] hover:text-[#1890FF] flex items-center justify-center transition cursor-pointer"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono text-[18px] font-bold text-[#1D202A] dark:text-slate-100 leading-tight tabular-nums w-8 text-center">
                  {String(selectedMinute).padStart(2, '0')}
                </span>
                <button
                  type="button"
                  onClick={() => stepMinute(-5)}
                  title="Giảm 5 phút"
                  className="w-7 h-5 rounded hover:bg-[rgba(24,144,255,0.12)] text-[#838899] hover:text-[#1890FF] flex items-center justify-center transition cursor-pointer"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Dual-Column Scrollable Hour | Minute Selector */}
            <div className="grid grid-cols-2 divide-x divide-[#E8E9EF] dark:divide-[#323438]">
              {/* Hours Column */}
              <div className="flex flex-col">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#838899] text-center py-1.5 border-b border-[#F3F4F7] dark:border-[#2e3033]">
                  Giờ
                </div>
                <div
                  ref={hourListRef}
                  className="h-[168px] overflow-y-auto p-1.5 space-y-0.5 custom-scrollbar"
                >
                  {HOURS.map((h) => {
                    const isSelected = h === selectedHour;
                    return (
                      <button
                        key={h}
                        type="button"
                        data-hour={h}
                        onClick={() => onChange(formatHHMM(h, selectedMinute))}
                        className={`w-full h-7 rounded-[6px] font-mono text-[12.5px] font-semibold tabular-nums flex items-center justify-center transition cursor-pointer ${
                          isSelected
                            ? 'bg-[#1890FF] text-white shadow-[0_2px_6px_rgba(24,144,255,0.28)]'
                            : 'text-[#1D202A] dark:text-slate-200 hover:bg-[#F3F4F7] dark:hover:bg-[#323438]'
                        }`}
                      >
                        {String(h).padStart(2, '0')}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Minutes Column */}
              <div className="flex flex-col">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#838899] text-center py-1.5 border-b border-[#F3F4F7] dark:border-[#2e3033]">
                  Phút
                </div>
                <div
                  ref={minuteListRef}
                  className="h-[168px] overflow-y-auto p-1.5 space-y-0.5 custom-scrollbar"
                >
                  {MINUTES.map((m) => {
                    const isSelected = m === selectedMinute;
                    return (
                      <button
                        key={m}
                        type="button"
                        data-minute={m}
                        onClick={() => onChange(formatHHMM(selectedHour, m))}
                        className={`w-full h-7 rounded-[6px] font-mono text-[12.5px] font-semibold tabular-nums flex items-center justify-center transition cursor-pointer ${
                          isSelected
                            ? 'bg-[#1890FF] text-white shadow-[0_2px_6px_rgba(24,144,255,0.28)]'
                            : 'text-[#1D202A] dark:text-slate-200 hover:bg-[#F3F4F7] dark:hover:bg-[#323438]'
                        }`}
                      >
                        {String(m).padStart(2, '0')}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Footer: Quick duration chips (End Time) OR quick time presets (Start Time) */}
            <div className="px-2.5 py-2 bg-[#F8FAFB] dark:bg-[#26272a] border-t border-[#E8E9EF] dark:border-[#323438] flex items-center justify-between gap-1.5">
              {referenceStartTime ? (
                <div className="flex items-center gap-1 flex-wrap">
                  {[
                    { label: '+30p', mins: 30 },
                    { label: '+1h', mins: 60 },
                    { label: '+1.5h', mins: 90 },
                    { label: '+2h', mins: 120 },
                  ].map((d) => {
                    const targetVal = addMinutesClamped(referenceStartTime, d.mins);
                    const isActive = targetVal === value;
                    return (
                      <button
                        key={d.label}
                        type="button"
                        onClick={() => {
                          onChange(targetVal);
                          setIsOpen(false);
                        }}
                        className={`h-6 px-1.5 rounded-[5px] text-[10.5px] font-semibold transition cursor-pointer ${
                          isActive
                            ? 'bg-[#1890FF] text-white'
                            : 'bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF] hover:text-[#1890FF]'
                        }`}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center gap-1">
                  {defaultPresets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        onChange(preset);
                        setIsOpen(false);
                      }}
                      className={`h-6 px-1.5 rounded-[5px] font-mono text-[10.5px] font-semibold transition cursor-pointer ${
                        preset === value
                          ? 'bg-[#1890FF] text-white'
                          : 'bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF] hover:text-[#1890FF]'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              )}

              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="h-6 px-2 rounded-[5px] bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[11px] font-semibold shrink-0 transition cursor-pointer"
              >
                Xong
              </button>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div ref={containerRef} className={`relative w-full ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        onClick={() => {
          if (!disabled) setIsOpen((prev) => !prev);
        }}
        className={`w-full h-10 px-3 rounded-[8px] border text-[13px] flex items-center justify-between gap-2 transition cursor-pointer ${
          isOpen
            ? 'border-[#1890FF] bg-white dark:bg-slate-900 ring-2 ring-[#1890FF]/15 text-[#1890FF]'
            : 'border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800/80 text-[#1D202A] dark:text-slate-100 hover:border-[#40A9FF]'
        } ${disabled ? 'opacity-50 cursor-not-allowed' : ''} ${buttonClassName}`}
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <Clock
            className={`w-3.5 h-3.5 shrink-0 ${isOpen ? 'text-[#1890FF]' : 'text-[#838899]'}`}
          />
          <span className="font-mono font-semibold tabular-nums truncate">
            {value || placeholder}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-[#838899] transition-transform duration-150 ${
            isOpen ? 'rotate-180 text-[#1890FF]' : ''
          }`}
        />
      </button>
      {popoverNode}
    </div>
  );
};

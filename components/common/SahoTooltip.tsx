'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';

export type SahoTooltipPlacement = 'top' | 'bottom' | 'left' | 'right';
export type SahoTooltipVariant = 'dark' | 'light';

export interface SahoTooltipProps {
  /** Main tooltip text or node. If falsy, tooltip is disabled and children render directly. */
  content: React.ReactNode;
  /** Optional keyboard shortcut badge (e.g. "V", "Ctrl+Z") rendered cleanly beside the label. */
  shortcut?: string;
  placement?: SahoTooltipPlacement;
  variant?: SahoTooltipVariant;
  /** Hover delay in milliseconds (default 90ms for crisp instant toolbar response). */
  delayMs?: number;
  disabled?: boolean;
  /** Extra class on the inline wrapper span around children. */
  wrapperClassName?: string;
  children: React.ReactNode;
}

interface ComputedPos {
  top: number;
  left: number;
  actualPlacement: SahoTooltipPlacement;
  arrowOffset: number;
}

/**
 * SahoTooltip — Shared system tooltip matching Figma BaseComponents/Tooltip (nodes 60669:112419 & 182451:27798).
 * Portal-rendered into `document.fullscreenElement || document.body` so it never clips inside
 * overflow-hidden/scrollable toolbars and works seamlessly inside native Fullscreen mode.
 */
export const SahoTooltip: React.FC<SahoTooltipProps> = ({
  content,
  shortcut,
  placement = 'top',
  variant = 'dark',
  delayMs = 90,
  disabled = false,
  wrapperClassName = '',
  children,
}) => {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [pos, setPos] = useState<ComputedPos | null>(null);

  const clearPendingTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl || typeof window === 'undefined') return;

    const rect = triggerEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;

    const tipEl = tooltipRef.current;
    const tipW = tipEl?.offsetWidth || 120;
    const tipH = tipEl?.offsetHeight || 30;
    const gap = 8;
    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let actual: SahoTooltipPlacement = placement;
    if (placement === 'top' && rect.top - tipH - gap < margin && rect.bottom + tipH + gap <= vh - margin) {
      actual = 'bottom';
    } else if (placement === 'bottom' && rect.bottom + tipH + gap > vh - margin && rect.top - tipH - gap >= margin) {
      actual = 'top';
    } else if (placement === 'left' && rect.left - tipW - gap < margin && rect.right + tipW + gap <= vw - margin) {
      actual = 'right';
    } else if (placement === 'right' && rect.right + tipW + gap > vw - margin && rect.left - tipW - gap >= margin) {
      actual = 'left';
    }

    let top = 0;
    let left = 0;
    let arrowOffset = 0;

    if (actual === 'top' || actual === 'bottom') {
      const centerX = rect.left + rect.width / 2;
      const rawLeft = centerX - tipW / 2;
      left = Math.max(margin, Math.min(vw - tipW - margin, rawLeft));
      top = actual === 'top' ? rect.top - tipH - gap : rect.bottom + gap;
      arrowOffset = Math.max(10, Math.min(tipW - 10, centerX - left));
    } else {
      const centerY = rect.top + rect.height / 2;
      const rawTop = centerY - tipH / 2;
      top = Math.max(margin, Math.min(vh - tipH - margin, rawTop));
      left = actual === 'left' ? rect.left - tipW - gap : rect.right + gap;
      arrowOffset = Math.max(8, Math.min(tipH - 8, centerY - top));
    }

    setPos({
      top: Math.round(top),
      left: Math.round(left),
      actualPlacement: actual,
      arrowOffset: Math.round(arrowOffset),
    });
  }, [placement]);

  const handleOpen = useCallback(() => {
    if (disabled || !content) return;
    clearPendingTimer();
    if (delayMs <= 0) {
      setIsOpen(true);
    } else {
      timerRef.current = setTimeout(() => {
        setIsOpen(true);
      }, delayMs);
    }
  }, [disabled, content, delayMs, clearPendingTimer]);

  const handleClose = useCallback(() => {
    clearPendingTimer();
    setIsOpen(false);
  }, [clearPendingTimer]);

  const handleFocus = useCallback(
    (e: React.FocusEvent<HTMLSpanElement>) => {
      const target = e.target;
      if (target instanceof HTMLElement && typeof target.matches === 'function') {
        try {
          if (!target.matches(':focus-visible')) return;
        } catch {
          // ignore unsupported selector
        }
      }
      handleOpen();
    },
    [handleOpen]
  );

  useEffect(() => {
    if (disabled || !content) {
      clearPendingTimer();
      setIsOpen(false);
    }
  }, [disabled, content, clearPendingTimer]);

  useEffect(() => {
    if (!isOpen) return;
    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    const onScrollOrResize = () => handleClose();
    const onPointerDown = (e: PointerEvent) => {
      if (!triggerRef.current?.contains(e.target as Node)) {
        handleClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, content, shortcut, updatePosition, handleClose]);

  useEffect(() => {
    return () => clearPendingTimer();
  }, [clearPendingTimer]);

  if (!content || disabled) {
    return <>{children}</>;
  }

  const portalTarget =
    typeof document !== 'undefined'
      ? (document.fullscreenElement as HTMLElement) || document.body
      : null;

  const isLight = variant === 'light';
  const bodyClasses = isLight
    ? 'bg-white/95 dark:bg-[#292A2D]/95 text-[#1D202A] dark:text-[#E8EAED] border border-[#E8E9EF] dark:border-[#3C4043] shadow-[0_4px_14px_rgba(29,32,42,0.12)]'
    : 'bg-[#363E52]/95 dark:bg-[#323438]/96 text-white border border-white/10 dark:border-[#4A4D52] shadow-[0_4px_14px_rgba(29,32,42,0.26)]';

  const beakBgClass = isLight
    ? 'bg-white/95 dark:bg-[#292A2D]/95 border-[#E8E9EF] dark:border-[#3C4043]'
    : 'bg-[#363E52]/95 dark:bg-[#323438]/96 border-white/10 dark:border-[#4A4D52]';

  const actualPlacement = pos?.actualPlacement || placement;

  const getBeakStyle = (): React.CSSProperties => {
    if (!pos) return { display: 'none' };
    if (actualPlacement === 'top') {
      return { left: `${pos.arrowOffset}px`, bottom: '-4px', transform: 'translateX(-50%) rotate(45deg)' };
    }
    if (actualPlacement === 'bottom') {
      return { left: `${pos.arrowOffset}px`, top: '-4px', transform: 'translateX(-50%) rotate(45deg)' };
    }
    if (actualPlacement === 'left') {
      return { top: `${pos.arrowOffset}px`, right: '-4px', transform: 'translateY(-50%) rotate(45deg)' };
    }
    return { top: `${pos.arrowOffset}px`, left: '-4px', transform: 'translateY(-50%) rotate(45deg)' };
  };

  const beakBorderClass =
    actualPlacement === 'top'
      ? 'border-r border-b'
      : actualPlacement === 'bottom'
      ? 'border-l border-t'
      : actualPlacement === 'left'
      ? 'border-r border-t'
      : 'border-l border-b';

  return (
    <span
      ref={triggerRef}
      onMouseEnter={handleOpen}
      onMouseLeave={handleClose}
      onFocus={handleFocus}
      onBlur={handleClose}
      onPointerDown={handleClose}
      className={`inline-flex items-center shrink-0 ${wrapperClassName}`}
    >
      {children}
      {isOpen &&
        portalTarget &&
        createPortal(
          <div
            ref={tooltipRef}
            role="tooltip"
            style={
              pos
                ? {
                    position: 'fixed',
                    top: `${pos.top}px`,
                    left: `${pos.left}px`,
                  }
                : {
                    position: 'fixed',
                    top: '-9999px',
                    left: '-9999px',
                    opacity: 0,
                  }
            }
            className={`z-[320] pointer-events-none select-none transition-opacity duration-100 ${
              pos ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <div
              className={`relative px-2.5 py-1.5 rounded-[6px] backdrop-blur-md text-[12px] leading-[16px] font-medium whitespace-nowrap flex items-center gap-1.5 ${bodyClasses}`}
            >
              <span>{content}</span>
              {shortcut && (
                <kbd
                  className={`px-1.5 py-0.5 rounded-[4px] font-mono text-[10px] font-semibold leading-none ${
                    isLight
                      ? 'bg-[#F3F4F7] dark:bg-[#3C4043] text-[#5B6070] dark:text-[#E8EAED] border border-[#E8E9EF] dark:border-[#4E5258]'
                      : 'bg-white/15 text-white/95 border border-white/15'
                  }`}
                >
                  {shortcut}
                </kbd>
              )}
              <span
                style={getBeakStyle()}
                className={`absolute w-2 h-2 rounded-[1px] ${beakBgClass} ${beakBorderClass}`}
                aria-hidden="true"
              />
            </div>
          </div>,
          portalTarget
        )}
    </span>
  );
};

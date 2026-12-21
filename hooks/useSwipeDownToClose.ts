'use client';

import React, { useState, useRef, useCallback } from 'react';

interface UseSwipeDownOptions {
  onClose: () => void;
  thresholdPx?: number;
  velocityThreshold?: number; // px/ms
  enabled?: boolean;
}

export function useSwipeDownToClose({
  onClose,
  thresholdPx = 80,
  velocityThreshold = 0.45,
  enabled = true,
}: UseSwipeDownOptions) {
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const startYRef = useRef<number | null>(null);
  const startXRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const lockedAxisRef = useRef<'y' | 'x' | null>(null);

  const onTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (!enabled || e.touches.length !== 1) return;
      startYRef.current = e.touches[0].clientY;
      startXRef.current = e.touches[0].clientX;
      startTimeRef.current = Date.now();
      lockedAxisRef.current = null;
      setIsDragging(false);
    },
    [enabled]
  );

  const onTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!enabled || startYRef.current === null || startXRef.current === null) return;
      const dy = e.touches[0].clientY - startYRef.current;
      const dx = Math.abs(e.touches[0].clientX - startXRef.current);

      if (!lockedAxisRef.current) {
        if (Math.abs(dy) < 6 && dx < 6) return;
        lockedAxisRef.current = dy > 0 && dy > dx ? 'y' : 'x';
      }
      if (lockedAxisRef.current !== 'y') return;

      if (dy > 0) {
        setIsDragging(true);
        setDragY(dy);
      } else {
        setDragY(0);
      }
    },
    [enabled]
  );

  const onTouchEnd = useCallback(() => {
    if (!enabled || startYRef.current === null) return;
    const elapsed = Math.max(1, Date.now() - startTimeRef.current);
    const velocity = dragY / elapsed;
    const shouldClose = dragY >= thresholdPx || (dragY >= 36 && velocity >= velocityThreshold);

    startYRef.current = null;
    startXRef.current = null;
    lockedAxisRef.current = null;
    setIsDragging(false);
    setDragY(0);

    if (shouldClose) {
      onClose();
    }
  }, [enabled, dragY, thresholdPx, velocityThreshold, onClose]);

  const sheetStyle: React.CSSProperties | undefined =
    dragY > 0
      ? {
          transform: `translateY(${dragY}px)`,
          transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }
      : undefined;

  return {
    dragY,
    isDragging,
    sheetStyle,
    swipeHandlers: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: onTouchEnd,
    },
  };
}

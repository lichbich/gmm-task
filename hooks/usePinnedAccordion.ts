'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

/**
 * Keeps the toggled Main task row pinned to its exact vertical position in the viewport
 * when collapsing/expanding subtasks — especially near the bottom of the page where
 * shrinking document height would otherwise force the browser to clamp `window.scrollY`
 * and make the Main task row jump downward out from under the cursor.
 */
export function usePinnedAccordion() {
  const [bottomCushion, setBottomCushion] = useState(0);
  const bottomCushionRef = useRef(0);
  const cleanupTimerRef = useRef<number | null>(null);

  const setCushion = useCallback((next: number) => {
    const clamped = Math.max(0, Math.round(next));
    bottomCushionRef.current = clamped;
    setBottomCushion(clamped);
  }, []);

  // Naturally trim bottom cushion as the user scrolls upward away from the bottom
  useEffect(() => {
    const handleScroll = () => {
      if (bottomCushionRef.current <= 0) return;
      const docEl = document.documentElement;
      const scrollBottom = window.scrollY + window.innerHeight;
      const slackBelow = Math.max(0, docEl.scrollHeight - scrollBottom);
      if (slackBelow > 4) {
        const next = Math.max(0, bottomCushionRef.current - slackBelow);
        if (next !== bottomCushionRef.current) {
          setCushion(next);
        }
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (cleanupTimerRef.current) {
        window.clearTimeout(cleanupTimerRef.current);
      }
    };
  }, [setCushion]);

  /**
   * Call immediately alongside toggling a Main task's collapsed state.
   * @param isCollapsing true when transitioning expanded -> collapsed
   * @param subtreeHeightPx measured height (px) of the subtasks being hidden/revealed
   */
  const prepareToggle = useCallback(
    (isCollapsing: boolean, subtreeHeightPx: number) => {
      if (typeof window === 'undefined') return;
      if (cleanupTimerRef.current) {
        window.clearTimeout(cleanupTimerRef.current);
        cleanupTimerRef.current = null;
      }

      const delta = Math.max(0, Math.round(subtreeHeightPx));
      if (delta === 0) return;

      const docEl = document.documentElement;
      const slackBelow = Math.max(
        0,
        docEl.scrollHeight - (window.scrollY + window.innerHeight)
      );

      if (isCollapsing) {
        // Reserve the missing bottom height immediately so scrollY is never clamped upward
        const missing = delta - slackBelow;
        if (missing > 0) {
          setCushion(bottomCushionRef.current + missing + 8);
        }
      } else if (bottomCushionRef.current > 0) {
        // After expanding finishes, release cushion that is now replaced by real subtask height
        cleanupTimerRef.current = window.setTimeout(() => {
          const currentSlack = Math.max(
            0,
            document.documentElement.scrollHeight - (window.scrollY + window.innerHeight)
          );
          const trim = Math.min(bottomCushionRef.current, Math.max(delta, currentSlack));
          setCushion(bottomCushionRef.current - trim);
        }, 280);
      }
    },
    [setCushion]
  );

  return { bottomCushion, prepareToggle };
}

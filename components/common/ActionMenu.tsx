'use client';

import React, { useState, useRef, useEffect, useLayoutEffect, useId } from 'react';
import { createPortal } from 'react-dom';
import { MoreVertical } from 'lucide-react';

const ACTION_MENU_OPEN_EVENT = 'saho-action-menu-open';

export interface ActionMenuItem {
  key: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  danger?: boolean;
  active?: boolean;
  keepOpen?: boolean;
  dividerBefore?: boolean;
  badge?: React.ReactNode;
  dataTour?: string;
  disabled?: boolean;
}

export interface ActionMenuProps {
  items: ActionMenuItem[];
  size?: 'sm' | 'md';
  buttonClassName?: string;
  activeButtonClassName?: string;
  hasAlertDot?: boolean;
  title?: string;
  ariaLabel?: string;
  menuWidth?: number;
  align?: 'right' | 'left';
  preferredPlacement?: 'auto' | 'top';
  triggerIcon?: React.ReactNode | ((isOpen: boolean) => React.ReactNode);
  header?: React.ReactNode;
  footer?: React.ReactNode;
  onOpen?: () => void;
  onClose?: () => void;
}

export const ActionMenu: React.FC<ActionMenuProps> = ({
  items,
  size = 'sm',
  buttonClassName,
  activeButtonClassName,
  hasAlertDot = false,
  title = 'Thao tác',
  ariaLabel = 'Mở menu thao tác',
  menuWidth = 208,
  align = 'right',
  preferredPlacement = 'auto',
  triggerIcon,
  header,
  footer,
  onOpen,
  onClose,
}) => {
  const instanceId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: -9999,
    left: -9999,
    ready: false,
  });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const visibleItems = items.filter(Boolean);

  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (wasOpenRef.current && !isOpen) {
      onClose?.();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, onClose]);

  // Close this menu whenever another ActionMenu instance opens
  useEffect(() => {
    const handleOtherOpen = (e: Event) => {
      const customEvent = e as CustomEvent<string>;
      if (customEvent.detail !== instanceId) {
        setIsOpen(false);
      }
    };
    window.addEventListener(ACTION_MENU_OPEN_EVENT, handleOtherOpen);
    return () => window.removeEventListener(ACTION_MENU_OPEN_EVENT, handleOtherOpen);
  }, [instanceId]);

  // Outside click, Escape, scroll & resize handlers
  useEffect(() => {
    if (!isOpen) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      // Ignore clicks inside the floating menu OR on the trigger button itself
      // so clicking the trigger a 2nd time cleanly toggles closed via onClick.
      if (menuRef.current && menuRef.current.contains(target)) return;
      if (triggerRef.current && triggerRef.current.contains(target)) return;
      setIsOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };

    const handleScroll = (e: Event) => {
      // Allow scrolling inside the floating menu itself (e.g. long room lists)
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setIsOpen(false);
    };

    const handleResize = () => setIsOpen(false);

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', handleResize);
    };
  }, [isOpen]);

  // Measure actual rendered menu height and clamp cleanly inside viewport
  useLayoutEffect(() => {
    if (!isOpen || !triggerRef.current || !menuRef.current) return;

    const rect = triggerRef.current.getBoundingClientRect();
    const actualWidth = menuRef.current.offsetWidth || menuWidth;
    const actualHeight = menuRef.current.offsetHeight || 160;
    const margin = 12;

    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUp =
      preferredPlacement === 'top'
        ? spaceAbove >= actualHeight + margin || spaceAbove >= spaceBelow
        : spaceBelow < actualHeight + margin && spaceAbove > actualHeight + margin;

    const top = openUp
      ? Math.max(margin, rect.top - actualHeight - 8)
      : Math.min(window.innerHeight - actualHeight - margin, rect.bottom + 6);

    const rawLeft = align === 'left' ? rect.left : rect.right - actualWidth;
    const left = Math.max(margin, Math.min(rawLeft, window.innerWidth - actualWidth - margin));

    setCoords({ top: Math.round(top), left: Math.round(left), ready: true });
  }, [isOpen, menuWidth, align, preferredPlacement, visibleItems.length, Boolean(header), Boolean(footer)]);

  if (visibleItems.length === 0 && !footer) return null;

  const handleTriggerClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (isOpen) {
      setIsOpen(false);
      return;
    }
    setCoords({ top: -9999, left: -9999, ready: false });
    window.dispatchEvent(new CustomEvent(ACTION_MENU_OPEN_EVENT, { detail: instanceId }));
    onOpen?.();
    setIsOpen(true);
  };

  const sizeClass = size === 'md' ? 'w-8 h-8 rounded-[8px]' : 'w-7 h-7 rounded-[6px]';
  const defaultIdleClass =
    'text-[#838899] hover:text-[#1D202A] hover:bg-[#F3F4F7] dark:hover:bg-slate-800 dark:hover:text-slate-200';
  const defaultActiveClass = 'bg-[#E6F7FF] text-[#1890FF] dark:bg-sky-950/70';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={handleTriggerClick}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-label={ariaLabel}
        title={title}
        className={`relative ${sizeClass} flex items-center justify-center transition active:scale-95 cursor-pointer shrink-0 ${
          isOpen
            ? activeButtonClassName || defaultActiveClass
            : buttonClassName || defaultIdleClass
        }`}
      >
        {typeof triggerIcon === 'function'
          ? triggerIcon(isOpen)
          : triggerIcon || <MoreVertical className="w-4 h-4" />}
        {hasAlertDot && (
          <span className="absolute top-0.5 right-0.5 w-2 h-2 bg-[#FF4D4F] rounded-full ring-2 ring-white dark:ring-slate-900" />
        )}
      </button>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{
              top: coords.top,
              left: coords.left,
              width: menuWidth,
              visibility: coords.ready ? 'visible' : 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
            className={`fixed z-[9999] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[10px] shadow-[0_8px_24px_rgba(29,32,42,0.14)] py-1.5 text-xs select-none ${
              coords.ready ? 'tab-content-animate' : ''
            }`}
          >
            {header && (
              <div className="px-3 py-1.5 mb-1 border-b border-[#E8E9EF] dark:border-slate-800">
                {header}
              </div>
            )}
            <div className="max-h-[340px] overflow-y-auto custom-scrollbar">
              {visibleItems.map((item) => (
                <React.Fragment key={item.key}>
                  {item.dividerBefore && (
                    <div className="my-1 border-t border-[#E8E9EF] dark:border-slate-800" />
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={item.disabled}
                    data-tour={item.dataTour}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!item.keepOpen) {
                        setIsOpen(false);
                      }
                      item.onClick();
                    }}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                      item.danger
                        ? 'text-[#FF4D4F] hover:bg-[rgba(255,77,79,0.08)]'
                        : item.active
                        ? 'text-[#1890FF] bg-[rgba(24,144,255,0.08)] hover:bg-[rgba(24,144,255,0.12)]'
                        : 'text-[#1D202A] dark:text-slate-200 hover:bg-[#F8FAFB] dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {item.icon && <span className="shrink-0 flex items-center">{item.icon}</span>}
                      <span className="font-medium truncate">{item.label}</span>
                    </span>
                    {item.badge && <span className="shrink-0 flex items-center">{item.badge}</span>}
                  </button>
                </React.Fragment>
              ))}
            </div>
            {footer && (
              <div className="mt-1 pt-2 px-3 pb-1 border-t border-[#E8E9EF] dark:border-slate-800">
                {footer}
              </div>
            )}
          </div>,
          (typeof document !== 'undefined' && (document.fullscreenElement as HTMLElement)) ||
            document.body
        )}
    </>
  );
};

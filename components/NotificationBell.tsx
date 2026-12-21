'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../context/AppContext';
import { useModalAnimation } from '../hooks/useModalAnimation';
import { AppNotification } from '../types/notification';
import {
  Bell,
  CheckCheck,
  ClipboardList,
  MessageSquare,
  CheckCircle2,
  Smartphone,
  Check,
  ChevronRight,
  X,
  Ticket,
} from 'lucide-react';

interface NotificationBellProps {
  onSelectTask?: (taskId: string, notification?: AppNotification) => void;
}

export const NotificationBell: React.FC<NotificationBellProps> = ({ onSelectTask }) => {
  const {
    currentUser,
    notifications,
    unreadNotificationsCount,
    markNotificationAsRead,
    markAllNotificationsAsRead,
    requestNotificationPermission,
    isPushEnabled,
  } = useApp();

  const buttonRef = useRef<HTMLButtonElement>(null);
  const [popoverPos, setPopoverPos] = useState<{
    top: number;
    left: number;
    arrowLeft: number;
    maxHeight: number;
  } | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [filter, setFilter] = useState<'ALL' | 'UNREAD'>('ALL');
  const [visibleLimit, setVisibleLimit] = useState<number>(15);

  useEffect(() => {
    if (isOpen) {
      setVisibleLimit(15);
    }
  }, [isOpen, filter]);

  const isNotificationGranted =
    isPushEnabled ||
    (typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted');

  // Lock background page scroll cleanly while the notification popover/sheet is open
  const {
    isRendered,
    isVisible,
    handleClose,
    handleBackdropMouseDown,
    handleBackdropClick,
  } = useModalAnimation(isOpen, () => setIsOpen(false), { lockScroll: true });

  useEffect(() => {
    setMounted(true);
  }, []);

  const calculatePosition = () => {
    if (!buttonRef.current || typeof window === 'undefined') return null;
    const rect = buttonRef.current.getBoundingClientRect();
    const popoverWidth = Math.min(420, window.innerWidth - 24);
    const margin = 12;

    // Center the popover with the bell button
    const buttonCenter = rect.left + rect.width / 2;
    let left = buttonCenter - popoverWidth / 2;

    // Ensure popover stays within horizontal viewport bounds
    if (left + popoverWidth > window.innerWidth - margin) {
      left = window.innerWidth - popoverWidth - margin;
    }
    if (left < margin) {
      left = margin;
    }

    // Clamp top strictly inside viewport so popover can never clip off-screen
    const rawTop = Math.round(rect.bottom + 10);
    const top = Math.max(margin, Math.min(window.innerHeight - 280, rawTop));
    const maxHeight = Math.max(320, Math.min(780, window.innerHeight - top - 20));

    // Exact arrow X offset inside the popover pointing at buttonCenter
    const arrowLeft = Math.max(20, Math.min(popoverWidth - 20, buttonCenter - left));

    return {
      top,
      left: Math.round(left),
      arrowLeft: Math.round(arrowLeft),
      maxHeight,
    };
  };

  // Re-calculate popover position on open and viewport resize only (background scroll is locked)
  useEffect(() => {
    if (!isOpen) return;

    const updatePosition = () => {
      const pos = calculatePosition();
      if (pos) setPopoverPos(pos);
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);

    return () => {
      window.removeEventListener('resize', updatePosition);
    };
  }, [isOpen]);

  const filteredNotifications = useMemo(() => {
    return notifications.filter((n) => {
      if (filter === 'UNREAD') return !n.isRead;
      return true;
    });
  }, [notifications, filter]);

  // Group notifications cleanly into: Hôm nay -> Hôm qua -> Tuần này -> Tuần trước (> 1 tuần) -> Tháng trước (> 1 tháng)
  const groupedNotifications = useMemo(() => {
    const visible = filteredNotifications.slice(0, visibleLimit);
    if (visible.length === 0) return [];

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const oneMonthAgo = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    oneMonthAgo.setMonth(oneMonthAgo.getMonth() - 1);
    const oneMonthAgoMs = oneMonthAgo.getTime();

    type BucketKey = 'TODAY' | 'YESTERDAY' | 'THIS_WEEK' | 'LAST_WEEK' | 'LAST_MONTH';
    const bucketLabels: Record<BucketKey, string> = {
      TODAY: 'Hôm nay',
      YESTERDAY: 'Hôm qua',
      THIS_WEEK: 'Tuần này',
      LAST_WEEK: 'Tuần trước',
      LAST_MONTH: 'Tháng trước',
    };
    const bucketOrder: BucketKey[] = [
      'TODAY',
      'YESTERDAY',
      'THIS_WEEK',
      'LAST_WEEK',
      'LAST_MONTH',
    ];
    const buckets: Record<BucketKey, AppNotification[]> = {
      TODAY: [],
      YESTERDAY: [],
      THIS_WEEK: [],
      LAST_WEEK: [],
      LAST_MONTH: [],
    };

    visible.forEach((n) => {
      const d = new Date(n.createdAt);
      if (Number.isNaN(d.getTime())) {
        buckets.LAST_MONTH.push(n);
        return;
      }
      const itemDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      const diffDays = Math.floor((todayStart - itemDayStart) / 86_400_000);

      if (diffDays <= 0) {
        buckets.TODAY.push(n);
      } else if (diffDays === 1) {
        buckets.YESTERDAY.push(n);
      } else if (diffDays < 7) {
        buckets.THIS_WEEK.push(n);
      } else if (itemDayStart > oneMonthAgoMs) {
        buckets.LAST_WEEK.push(n);
      } else {
        buckets.LAST_MONTH.push(n);
      }
    });

    return bucketOrder
      .filter((key) => buckets[key].length > 0)
      .map((key) => ({
        key,
        label: bucketLabels[key],
        items: buckets[key],
      }));
  }, [filteredNotifications, visibleLimit]);

  if (!currentUser) return null;

  const getNotificationIcon = (type: string) => {
    switch (type) {
      case 'TICKET_CREATED':
      case 'TICKET_ASSIGNED':
      case 'TICKET_RESOLVED':
      case 'TICKET_CLOSED':
        return (
          <div className="w-8 h-8 rounded-xl bg-purple-50 dark:bg-purple-950/80 border border-purple-200 dark:border-purple-800 flex items-center justify-center text-purple-600 dark:text-purple-400 shrink-0 shadow-2xs">
            <Ticket className="w-4 h-4" />
          </div>
        );
      case 'TICKET_COMMENT':
        return (
          <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-950/80 border border-indigo-200 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0 shadow-2xs">
            <MessageSquare className="w-4 h-4" />
          </div>
        );
      case 'TASK_ASSIGNED':
        return (
          <div className="w-8 h-8 rounded-[8px] bg-[rgba(24,144,255,0.14)] dark:bg-sky-950/80 flex items-center justify-center text-[#1890FF] dark:text-sky-400 shrink-0">
            <ClipboardList className="w-4 h-4" />
          </div>
        );
      case 'TASK_NOTE':
        return (
          <div className="w-8 h-8 rounded-[8px] bg-[rgba(255,169,64,0.16)] dark:bg-amber-950/80 flex items-center justify-center text-[#FF7A45] dark:text-amber-400 shrink-0">
            <MessageSquare className="w-4 h-4" />
          </div>
        );
      case 'TASK_APPROVED':
        return (
          <div className="w-8 h-8 rounded-[8px] bg-[rgba(10,177,133,0.16)] dark:bg-emerald-950/80 flex items-center justify-center text-[#0AB185] dark:text-emerald-400 shrink-0">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        );
      default:
        return (
          <div className="w-8 h-8 rounded-[8px] bg-[#F3F4F7] dark:bg-slate-800 flex items-center justify-center text-[#838899] dark:text-slate-400 shrink-0">
            <Bell className="w-4 h-4" />
          </div>
        );
    }
  };

  const stripLeadingIcons = (text?: string) => {
    if (!text) return '';
    const cleaned = text
      .replace(/^(?:[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D\u20E3\u{1F3FB}-\u{1F3FF}]+\s*)+/gu, '')
      .trim();
    return cleaned || text;
  };

  const formatNotificationTimestamp = (isoString?: string) => {
    if (!isoString) return '';
    try {
      const date = new Date(isoString);
      if (Number.isNaN(date.getTime())) return '';
      const now = new Date();
      const diffMs = now.getTime() - date.getTime();
      const diffMins = Math.floor(diffMs / (1000 * 60));
      const diffHours = Math.floor(diffMs / (1000 * 60 * 60));

      const pad = (v: number) => String(v).padStart(2, '0');
      const hhmm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
      const ddmm = `${pad(date.getDate())}/${pad(date.getMonth() + 1)}`;

      if (diffMins < 1) return 'Vừa xong';
      if (diffMins < 60) return `${diffMins} phút trước`;
      if (diffHours < 6 && date.getDate() === now.getDate()) return `${diffHours} giờ trước`;
      if (date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate()) {
        return hhmm;
      }
      return `${ddmm} · ${hhmm}`;
    } catch {
      return '';
    }
  };

  const handleNotificationClick = (n: AppNotification) => {
    if (!n.isRead) {
      markNotificationAsRead(n.id);
    }
    if (onSelectTask) {
      onSelectTask(n.taskId || n.ticketId || '', n);
    }
    handleClose();
  };

  return (
    <div className="relative">
      {/* Bell Trigger Button */}
      <button
        ref={buttonRef}
        onClick={() => {
          if (isOpen) {
            handleClose();
          } else {
            const pos = calculatePosition();
            if (pos) setPopoverPos(pos);
            setIsOpen(true);
          }
        }}
        className={`relative w-8 h-8 rounded-[8px] flex items-center justify-center transition active:scale-95 shrink-0 cursor-pointer ${
          isOpen
            ? 'bg-[#1890FF] text-white shadow-[0_2px_8px_rgba(24,144,255,0.3)]'
            : 'bg-white dark:bg-slate-900 hover:border-[#1890FF] text-[#838899] hover:text-[#1890FF] dark:text-slate-300 border border-[#E8E9EF] dark:border-slate-800'
        }`}
        title="Thông báo hệ thống"
      >
        <Bell className="w-4 h-4" />

        {/* Unread Badge Count */}
        {unreadNotificationsCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-[16px] px-1 bg-[#FF4D4F] text-white text-[10px] font-bold rounded-full flex items-center justify-center border-2 border-[#F3F4F7] dark:border-slate-900 animate-pulse">
            {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
          </span>
        )}
      </button>

      {/* Popover / Bottom Sheet rendered directly into body via Portal */}
      {isRendered && mounted && createPortal(
        <div className="fixed inset-0 z-[100] flex flex-col justify-end sm:block pointer-events-none">
          {/* Backdrop with subtle blur & smooth fade in/out */}
          <div
            className={`fixed inset-0 bg-slate-900/50 sm:bg-slate-900/15 dark:sm:bg-slate-950/45 pointer-events-auto modal-backdrop-transition ${
              isVisible ? 'notification-backdrop-open' : 'notification-backdrop-closed'
            }`}
            onMouseDown={handleBackdropMouseDown}
            onClick={handleBackdropClick}
          />

          {/* Popover Body with smooth slide up/down on mobile and drop/scale on desktop */}
          <div
            style={
              popoverPos
                ? ({
                    '--popover-top': `${popoverPos.top}px`,
                    '--popover-left': `${popoverPos.left}px`,
                    '--popover-max-height': `${popoverPos.maxHeight}px`,
                    '--arrow-left': `${popoverPos.arrowLeft}px`,
                  } as React.CSSProperties)
                : undefined
            }
            className={`
              notification-popover-desktop
              pointer-events-auto relative z-10 w-full flex flex-col bg-white dark:bg-slate-900 rounded-t-3xl border-t border-slate-200 dark:border-slate-800 shadow-2xl max-h-[88vh] bottomsheet-transition overscroll-contain
              sm:w-[420px] sm:max-h-[780px] sm:rounded-2xl sm:border sm:border-slate-200 sm:dark:border-slate-800 sm:shadow-2xl sm:origin-top
              ${isVisible ? 'bottomsheet-open' : 'bottomsheet-closed'}
            `}
          >
            {/* Desktop Pointer Arrow pointing directly to bell icon */}
            <div
              className="hidden sm:block absolute -top-[6px] w-3 h-3 bg-slate-50 dark:bg-slate-800 border-t border-l border-slate-200 dark:border-slate-700/80 z-20 pointer-events-none notification-arrow"
            />

            {/* Inner Content Wrapper with overflow-hidden to preserve rounded corners */}
            <div className="w-full flex-1 flex flex-col rounded-t-3xl sm:rounded-2xl overflow-hidden min-h-0">
              {/* Mobile Drag Indicator Handle */}
              <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-2.5 mb-1 sm:hidden shrink-0" />

              {/* Header */}
              <div className="px-4 py-3 sm:py-3.5 border-b border-[#E8E9EF] dark:border-slate-800 flex items-center justify-between bg-[#F8FAFB] dark:bg-slate-800 shrink-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-[#1D202A] dark:text-slate-100 flex items-center gap-1.5">
                    <Bell className="w-4 h-4 text-[#1890FF] dark:text-sky-400" />
                    <span>Thông Báo</span>
                  </h3>
                  {unreadNotificationsCount > 0 && (
                    <span className="px-1.5 py-0.5 bg-[rgba(24,144,255,0.14)] dark:bg-sky-950 text-[#1890FF] dark:text-sky-300 text-[10px] font-bold rounded-[6px]">
                      {unreadNotificationsCount} mới
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {unreadNotificationsCount > 0 && (
                    <button
                      onClick={markAllNotificationsAsRead}
                      className="text-[11px] font-medium text-[#1890FF] dark:text-sky-400 hover:text-[#40A9FF] flex items-center gap-1 transition active:scale-95 cursor-pointer px-2 py-1 rounded-[8px] hover:bg-[rgba(64,169,255,0.08)]"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      <span>Đọc tất cả</span>
                    </button>
                  )}

                  {/* Close Button */}
                  <button
                    onClick={handleClose}
                    className="p-1.5 rounded-[8px] text-[#A2A6B4] hover:text-[#1D202A] hover:bg-[#E8E9EF]/60 dark:hover:bg-slate-700 transition cursor-pointer"
                    title="Đóng"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Device Push Notification Banner - Only shown if not yet enabled */}
              {!isNotificationGranted && (
                <div className="px-4 py-2.5 bg-[rgba(24,144,255,0.08)] dark:bg-sky-950/40 border-b border-[#E8E9EF] dark:border-slate-800 flex items-center justify-between gap-2 text-xs shrink-0 animate-in fade-in duration-200">
                  <div className="flex items-center gap-2 min-w-0">
                    <Smartphone className="w-4 h-4 text-[#1890FF] dark:text-sky-400 shrink-0" />
                    <div className="min-w-0">
                      <span className="font-medium text-[#1D202A] dark:text-slate-200 block truncate text-[12px]">
                        Thông báo thiết bị
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={requestNotificationPermission}
                      className="px-2.5 py-1 rounded-[8px] text-[11px] font-medium flex items-center gap-1 transition shrink-0 cursor-pointer bg-[#1890FF] hover:bg-[#40A9FF] text-white active:scale-95"
                    >
                      <span>Bật thông báo</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Filter Sub-Tabs */}
              <div className="flex border-b border-[#E8E9EF] dark:border-slate-800 px-4 pt-2 gap-4 text-xs shrink-0 bg-white dark:bg-slate-900">
                <button
                  onClick={() => setFilter('ALL')}
                  className={`pb-2 font-medium transition border-b-2 cursor-pointer ${
                    filter === 'ALL'
                      ? 'border-[#1890FF] text-[#1890FF] dark:text-sky-400 font-bold'
                      : 'border-transparent text-[#838899] dark:text-slate-400 hover:text-[#1D202A]'
                  }`}
                >
                  Tất cả ({notifications.length})
                </button>
                <button
                  onClick={() => setFilter('UNREAD')}
                  className={`pb-2 font-medium transition border-b-2 cursor-pointer ${
                    filter === 'UNREAD'
                      ? 'border-[#1890FF] text-[#1890FF] dark:text-sky-400 font-bold'
                      : 'border-transparent text-[#838899] dark:text-slate-400 hover:text-[#1D202A]'
                  }`}
                >
                  Chưa đọc ({unreadNotificationsCount})
                </button>
              </div>

              {/* Notifications List grouped by Hôm nay / Hôm qua / Tuần này / Tuần trước / Tháng trước */}
              <div className="flex-1 overflow-y-auto custom-scrollbar overscroll-contain pb-2">
                {groupedNotifications.length > 0 ? (
                  <>
                    <div className="space-y-6 pt-4 pb-2">
                      {groupedNotifications.map((group) => (
                        <section key={group.key}>
                          {/* Airy time-section header */}
                          <div className="px-4 pb-2 text-[12px] font-semibold tracking-[0.01em] text-[#838899] dark:text-slate-400">
                            {group.label}
                          </div>

                          <div>
                            {group.items.map((n, itemIdx) => (
                              <div key={n.id}>
                                <div
                                  onClick={() => handleNotificationClick(n)}
                                  className={`px-4 py-3.5 flex items-start gap-3.5 transition cursor-pointer active:bg-[#F3F4F7] dark:active:bg-slate-800 hover:bg-[#F8FAFB] dark:hover:bg-slate-800/60 ${
                                    !n.isRead ? 'bg-[rgba(24,144,255,0.05)] dark:bg-sky-950/20' : ''
                                  }`}
                                >
                                  <div className="relative shrink-0 mt-0.5">
                                    {getNotificationIcon(n.type)}
                                    {!n.isRead && (
                                      <span className="absolute -top-0.5 -left-0.5 w-2 h-2 rounded-full bg-[#FF4D4F] ring-2 ring-white dark:ring-slate-900" />
                                    )}
                                  </div>

                                  <div className="flex-1 min-w-0">
                                    <h4
                                      className={`text-xs sm:text-[13px] leading-snug line-clamp-2 ${
                                        !n.isRead
                                          ? 'font-bold text-[#1D202A] dark:text-slate-100'
                                          : 'font-medium text-[#1D202A] dark:text-slate-200'
                                      }`}
                                    >
                                      {stripLeadingIcons(n.title)}
                                    </h4>

                                    <p className="text-[11.5px] sm:text-[12px] text-[#838899] dark:text-slate-400 line-clamp-2 mt-1 leading-relaxed">
                                      {n.body}
                                    </p>

                                    <div className="flex items-center justify-between gap-2 mt-2">
                                      <div className="flex items-center gap-2 min-w-0">
                                        {n.senderAccount && n.senderAccount !== 'System' && (
                                          <span className="text-[10.5px] text-[#1890FF] dark:text-sky-400 font-mono font-semibold bg-[rgba(24,144,255,0.10)] dark:bg-sky-950/60 px-1.5 py-0.5 rounded-[4px] shrink-0">
                                            @{n.senderAccount}
                                          </span>
                                        )}
                                        {n.taskId && (
                                          <span className="text-[10.5px] text-[#838899] flex items-center gap-0.5 shrink-0">
                                            <span>Xem task</span>
                                            <ChevronRight className="w-3 h-3" />
                                          </span>
                                        )}
                                      </div>

                                      <span className="text-[11px] text-[#A2A6B4] shrink-0 font-medium tabular-nums">
                                        {formatNotificationTimestamp(n.createdAt)}
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                {/* Subtle inset divider between items inside the same group */}
                                {itemIdx < group.items.length - 1 && (
                                  <div className="ml-[62px] mr-4 border-b border-[#EFEFF4] dark:border-slate-800/80" />
                                )}
                              </div>
                            ))}
                          </div>
                        </section>
                      ))}
                    </div>

                    {filteredNotifications.length > visibleLimit && (
                      <div className="px-4 py-3 mt-2 border-t border-[#E8E9EF] dark:border-slate-800 text-center bg-[#FAFBFD] dark:bg-slate-900">
                        <button
                          type="button"
                          onClick={() => setVisibleLimit((prev) => prev + 15)}
                          className="text-[12.5px] font-semibold text-[#1890FF] hover:text-[#40A9FF] transition cursor-pointer py-1 px-3 rounded-[8px] hover:bg-[rgba(24,144,255,0.08)]"
                        >
                          Xem thêm ({filteredNotifications.length - visibleLimit})
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="py-12 text-center text-[#A2A6B4] text-xs flex flex-col items-center justify-center gap-2">
                    <div className="w-10 h-10 rounded-full bg-[#F3F4F7] dark:bg-slate-800 flex items-center justify-center text-[#A2A6B4] dark:text-slate-500">
                      <Bell className="w-5 h-5" />
                    </div>
                    <span className="font-medium">Không có thông báo nào.</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};

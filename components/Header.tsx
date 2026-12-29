'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { getWeekDeadline } from './WorkHistoryView';
import { UserProfileModal } from './UserProfileModal';
import { NotificationBell } from './NotificationBell';
import { UserAvatar } from './common/UserAvatar';
import { sahoToast } from './common/SahoToast';
import {
  HeaderLightsGarland,
  PeachBlossomBranchIcon,
  useSeasonalEvent,
} from './events/SeasonalEventProvider';
import { CatCursorHeaderControl } from './cat-cursor/CatCursorProvider';
import type { MainSectionType, TaskTabType, UserSubTabType } from './Sidebar';
import {
  Menu,
  Home,
  Sun,
  Moon,
  LogOut,
  CalendarDays,
  Flag,
  Ticket,
  Columns3,
  Trophy,
  History,
  FolderGit2,
  Users,
  Plus,
  RefreshCw,
  Clock,
  RotateCcw,
  X,
  Megaphone,
  ChevronDown,
  Video,
  Search,
  Snowflake,
} from 'lucide-react';
import { AppNotification } from '../types/notification';
import {
  DB_ROOT_NODE,
  IS_TEST_DB,
  PROD_DB_ROOT_NODE,
  isLocalTestDbEnvironment,
  syncProdToTestDatabase,
} from '../lib/firebase';

export type { MainSectionType, TaskTabType, UserSubTabType };

interface HeaderProps {
  activeMainSection: MainSectionType;
  setActiveMainSection: (section: MainSectionType) => void;
  activeTaskTab: string;
  setActiveTaskTab: (tab: string) => void;
  activeUserSubTab?: UserSubTabType;
  setActiveUserSubTab?: (tab: UserSubTabType) => void;
  activeAwardsSubTab?: 'LEADERBOARD' | 'BONUS_MINUS';
  onChangeAwardsSubTab?: (sub: 'LEADERBOARD' | 'BONUS_MINUS') => void;
  onSelectTask?: (taskId: string, notification?: AppNotification) => void;
  onCreateTask?: () => void;
  onOpenGlobalSearch?: () => void;
  onOpenWhatsNew?: () => void;
  onOpenMobileMenu?: () => void;
  isProfileModalOpenExternal?: boolean;
  setIsProfileModalOpenExternal?: (open: boolean) => void;
  profileTargetAccount?: string | null;
  setProfileTargetAccount?: (account: string | null) => void;
}

const SECTION_LABELS: Record<MainSectionType, string> = {
  tasks: 'Quản Lý Task',
  meetings: 'Phòng Họp',
  resources: 'Quản Lý Resource',
  users: 'Hệ Thống',
};

const USER_TAB_LABELS: Record<UserSubTabType, string> = {
  USERS: 'Danh Sách Thành Viên',
  ROLES: 'Role & Chuyên Môn',
  PERMISSIONS: 'Phân Quyền',
};

const TASK_TAB_LABELS: Record<string, string> = {
  schedule: 'Work Schedules',
  milestones: 'Milestones & Break Tasks',
  tickets: 'Request',
  kanban: 'Bảng Kanban',
  awards: 'Thưởng & Cảnh Báo',
  history: 'Lịch Sử Công Việc',
  trash: 'Thùng Rác',
  nextweek: 'Định Nghĩa Tuần Sau',
};

export const Header: React.FC<HeaderProps> = ({
  activeMainSection,
  setActiveMainSection,
  activeTaskTab,
  setActiveTaskTab,
  activeUserSubTab = 'USERS',
  setActiveUserSubTab,
  activeAwardsSubTab = 'LEADERBOARD',
  onChangeAwardsSubTab,
  onSelectTask,
  onCreateTask,
  onOpenGlobalSearch,
  onOpenWhatsNew,
  onOpenMobileMenu,
  isProfileModalOpenExternal,
  setIsProfileModalOpenExternal,
  profileTargetAccount,
  setProfileTargetAccount,
}) => {
  const {
    currentUser,
    logout,
    theme: currentTheme,
    toggleTheme,
    tickets,
    selectedWeek,
    selectedYear,
    simulatedTime,
    setSimulatedTime,
    resetSimulatedTime,
    confirmDialog,
    hasPermission,
  } = useApp();
  const canUseMeetings = hasPermission('meeting_access', currentUser);

  const [internalProfileOpen, setInternalProfileOpen] = useState(false);
  const [canShowLocalSync, setCanShowLocalSync] = useState(false);
  const [isSyncingTestDb, setIsSyncingTestDb] = useState(false);

  // Local-only Time Simulator popover state (strictly gated by isLocalTestDbEnvironment)
  const [isTimeSimOpen, setIsTimeSimOpen] = useState(false);
  const [isTimeOverridden, setIsTimeOverridden] = useState(false);
  const [customDateTimeInput, setCustomDateTimeInput] = useState('');
  const timeSimRef = useRef<HTMLDivElement>(null);

  const formatForDateTimeLocal = (d: Date): string => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  useEffect(() => {
    const parsed = new Date(simulatedTime);
    if (!Number.isNaN(parsed.getTime())) {
      setCustomDateTimeInput(formatForDateTimeLocal(parsed));
    }
  }, [simulatedTime]);

  useEffect(() => {
    if (!isTimeSimOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (timeSimRef.current && !timeSimRef.current.contains(e.target as Node)) {
        setIsTimeSimOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsTimeSimOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isTimeSimOpen]);

  const applySimulatedDate = (targetDate: Date, label?: string) => {
    const localIso = formatForDateTimeLocal(targetDate);
    setSimulatedTime(localIso);
    setCustomDateTimeInput(localIso);
    setIsTimeOverridden(true);
    const pad = (n: number) => String(n).padStart(2, '0');
    const pretty = `${pad(targetDate.getHours())}:${pad(targetDate.getMinutes())} ${pad(targetDate.getDate())}/${pad(targetDate.getMonth() + 1)}/${targetDate.getFullYear()}`;
    sahoToast.info(label ? `Giả lập: ${label} (${pretty})` : `Đã giả lập thời gian: ${pretty}`);
  };

  const handleJumpWeekSundayTime = (hours: number, minutes: number, label: string) => {
    const d = getWeekDeadline(selectedWeek, selectedYear);
    d.setHours(hours, minutes, 0, 0);
    applySimulatedDate(d, `Tuần ${selectedWeek} · ${label}`);
  };

  const handleShiftSimulatedTime = (deltaMinutes: number, label: string) => {
    const base = new Date(simulatedTime);
    const validBase = Number.isNaN(base.getTime()) ? new Date() : base;
    validBase.setMinutes(validBase.getMinutes() + deltaMinutes);
    applySimulatedDate(validBase, label);
  };

  const handleResetToRealTime = () => {
    resetSimulatedTime();
    setIsTimeOverridden(false);
    sahoToast.success('Đã quay lại thời gian thực tế!');
  };

  useEffect(() => {
    setCanShowLocalSync(isLocalTestDbEnvironment());
  }, []);

  const handleSyncProdToTestDb = () => {
    if (isSyncingTestDb || !isLocalTestDbEnvironment()) return;
    confirmDialog({
      title: 'Sync Data từ Production → Test DB',
      message: `Clone toàn bộ dữ liệu mới nhất từ database gốc (${PROD_DB_ROOT_NODE}) sang database thử nghiệm (${DB_ROOT_NODE})?\n\n• Dữ liệu gốc (${PROD_DB_ROOT_NODE}) hoàn toàn KHÔNG bị thay đổi.\n• Dữ liệu trong ${DB_ROOT_NODE} sẽ được thay bằng bản sao mới nhất (đồng thời làm bản backup).`,
      confirmText: 'Sync Data ngay',
      type: 'info',
      onConfirm: async () => {
        setIsSyncingTestDb(true);
        try {
          const res = await syncProdToTestDatabase();
          sahoToast.success(
            `Đã đồng bộ Production → ${DB_ROOT_NODE}: ${res.tasksCount} task, ${res.usersCount} thành viên, ${res.milestonesCount} milestone.`
          );
        } catch (err) {
          console.error('[Sync Data] Error:', err);
          sahoToast.error(
            err instanceof Error
              ? err.message
              : 'Không thể đồng bộ dữ liệu từ Production sang Test DB.'
          );
        } finally {
          setIsSyncingTestDb(false);
        }
      },
    });
  };

  const isProfileOpen =
    isProfileModalOpenExternal !== undefined
      ? isProfileModalOpenExternal
      : internalProfileOpen;
  const setProfileOpen =
    setIsProfileModalOpenExternal !== undefined
      ? setIsProfileModalOpenExternal
      : setInternalProfileOpen;

  // Always reflect the active operational week (immediately advances after Chốt Tuần!)
  const currentWeek = selectedWeek;
  const {
    activeEvent,
    fxEnabled,
    toggleFx,
    isLocalhost,
    previewEventId,
    setPreviewEventId,
  } = useSeasonalEvent();

  // Count open tickets for current user's team / user (for mobile bottom bar badge)
  const openTicketsCount =
    currentUser && tickets
      ? tickets.filter((t) => {
        if (t.status !== 'Open') return false;
        const userAccount = (currentUser.account || '').toLowerCase();
        if (t.fromAccount.toLowerCase() === userAccount) return false;

        const isToMyTeam = currentUser.specializations?.some((s) => {
          const a = s.trim().toLowerCase();
          const b = t.toRole.trim().toLowerCase();
          return (
            a === b ||
            (a === 'design' && b === 'designer') ||
            (a === 'designer' && b === 'design')
          );
        });
        const isAssignedToMe = Boolean(
          t.assignedTo && t.assignedTo.toLowerCase() === userAccount
        );

        return isToMyTeam || isAssignedToMe;
      }).length
      : 0;

  const isAdmin = currentUser?.role === 'Admin';
  const resolvedUserTab: UserSubTabType = isAdmin ? activeUserSubTab : 'USERS';

  const sectionLabel = SECTION_LABELS[activeMainSection];

  const subTabLabel =
    activeMainSection === 'tasks'
      ? TASK_TAB_LABELS[activeTaskTab]
      : activeMainSection === 'users'
      ? USER_TAB_LABELS[resolvedUserTab]
      : null;

  return (
    <>
      {/* Saho Page Header (Breadcrumb Left, Actions Right) */}
      <header className="sticky top-0 z-20 bg-[#F3F4F7]/90 dark:bg-[#1B1B1C]/92 backdrop-blur-md border-b border-[#E8E9EF] dark:border-[#2E3033]">
        <HeaderLightsGarland />
        <div className="w-full px-3 sm:px-4 lg:px-5 h-[56px] flex items-center justify-between gap-3">
          {/* Left: Mobile Drawer Trigger + Saho Breadcrumb */}
          <div className="flex items-center gap-2.5 min-w-0">
            {onOpenMobileMenu && (
              <button
                type="button"
                onClick={onOpenMobileMenu}
                aria-label="Mở menu điều hướng"
                className="lg:hidden w-8 h-8 rounded-[8px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 flex items-center justify-center text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF] hover:text-[#1890FF] transition cursor-pointer shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>
            )}

            <nav aria-label="Breadcrumb" className="flex items-center text-[13px] sm:text-[14px] min-w-0">
              <button
                type="button"
                onClick={() => {
                  setActiveMainSection('tasks');
                  setActiveTaskTab('schedule');
                }}
                title="Về Work Schedules"
                className="p-1 rounded-[6px] text-[#838899] hover:text-[#1890FF] hover:bg-[rgba(64,169,255,0.08)] transition cursor-pointer shrink-0"
              >
                <Home className="w-4 h-4" />
              </button>

              <span className="px-2 text-[#A2A6B4] select-none shrink-0">/</span>

              <button
                type="button"
                onClick={() => setActiveMainSection(activeMainSection)}
                className={`truncate cursor-pointer transition ${subTabLabel
                  ? 'text-[#838899] hover:text-[#1890FF] font-normal hidden sm:inline'
                  : 'text-[#1D202A] dark:text-slate-100 font-medium'
                  }`}
              >
                {sectionLabel}
              </button>

              {subTabLabel && (
                <>
                  <span className="px-2 text-[#A2A6B4] select-none shrink-0 hidden sm:inline">
                    /
                  </span>
                  {activeMainSection === 'tasks' &&
                  activeTaskTab === 'awards' &&
                  activeAwardsSubTab === 'BONUS_MINUS' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onChangeAwardsSubTab?.('LEADERBOARD')}
                        className="text-[#838899] hover:text-[#1890FF] font-normal truncate cursor-pointer transition hidden sm:inline"
                      >
                        {subTabLabel}
                      </button>
                      <span className="px-2 text-[#A2A6B4] select-none shrink-0 hidden sm:inline">
                        /
                      </span>
                      <span className="font-medium text-[#1D202A] dark:text-slate-100 truncate">
                        Bonus &amp; Minus
                      </span>
                    </>
                  ) : (
                    <span className="font-medium text-[#1D202A] dark:text-slate-100 truncate">
                      {subTabLabel}
                    </span>
                  )}
                </>
              )}
            </nav>
          </div>

          {/* Center: Global Search Trigger Pill (Desktop) */}
          {currentUser && onOpenGlobalSearch && (
            <button
              type="button"
              onClick={onOpenGlobalSearch}
              title="Tìm kiếm nhanh toàn hệ thống (Ctrl + K)"
              className="hidden md:flex flex-1 max-w-[420px] xl:max-w-[480px] mx-2 h-[34px] px-3 rounded-[10px] bg-white/90 dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] hover:border-[#1890FF]/60 dark:hover:border-[#1890FF]/60 items-center justify-between gap-2 text-left transition cursor-pointer group shadow-[0_1px_2px_rgba(29,32,42,0.03)]"
            >
              <span className="flex items-center gap-2 min-w-0 text-[12px] text-[#838899] group-hover:text-[#5B6070] dark:group-hover:text-slate-300 truncate">
                <Search className="w-3.5 h-3.5 text-[#838899] group-hover:text-[#1890FF] transition shrink-0" />
                <span className="truncate">Tìm task, chưa gán, thành viên, phòng họp...</span>
              </span>
              <kbd className="px-1.5 py-0.5 rounded-[5px] bg-[#F3F4F7] dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#3C4043] text-[10px] font-mono font-semibold text-[#838899] shrink-0">
                Ctrl K
              </kbd>
            </button>
          )}

          {/* Right: Quick Search (Mobile) + Quick Create Task + Sheet Week Indicator + Notification + Theme + Profile */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {currentUser && onOpenGlobalSearch && (
              <button
                type="button"
                onClick={onOpenGlobalSearch}
                title="Tìm kiếm toàn hệ thống (Ctrl + K)"
                aria-label="Tìm kiếm toàn hệ thống"
                className="md:hidden w-8 h-8 rounded-[8px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF] hover:text-[#1890FF] flex items-center justify-center transition cursor-pointer shrink-0 active:scale-95"
              >
                <Search className="w-3.5 h-3.5" />
              </button>
            )}
            {currentUser && onCreateTask && (
              <button
                type="button"
                onClick={onCreateTask}
                title="Tạo Task Mới"
                className="inline-flex items-center gap-1.5 h-[30px] px-2.5 sm:px-3 bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[12px] font-medium rounded-[8px] shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition active:scale-95 shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline whitespace-nowrap">Tạo Task Mới</span>
              </button>
            )}
            {IS_TEST_DB && (
              <div ref={timeSimRef} className="relative inline-flex items-center">
                {canShowLocalSync ? (
                  <>
                    {/* Unified compact TEST DB & Local Dev Tools trigger pill */}
                    <button
                      type="button"
                      onClick={() => setIsTimeSimOpen((prev) => !prev)}
                      title={`Công cụ môi trường Test (${DB_ROOT_NODE}): Sync Data, What's New, Giả lập giờ`}
                      className={`inline-flex items-center gap-1.5 h-[30px] px-2 sm:px-2.5 rounded-[8px] border text-[11px] font-bold font-mono transition active:scale-95 cursor-pointer whitespace-nowrap ${
                        isTimeOverridden
                          ? 'bg-purple-50 dark:bg-purple-950/60 border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-300'
                          : 'bg-amber-50 dark:bg-amber-950/50 border-amber-300/80 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:border-amber-400'
                      }`}
                    >
                      <span
                        className={`w-[6px] h-[6px] rounded-full animate-pulse shrink-0 ${
                          isTimeOverridden ? 'bg-purple-500' : 'bg-amber-500'
                        }`}
                      />
                      <span className="sm:hidden">TEST</span>
                      <span className="hidden sm:inline">
                        {isTimeOverridden
                          ? (() => {
                              const d = new Date(simulatedTime);
                              if (Number.isNaN(d.getTime())) return 'TEST DB';
                              const p = (n: number) => String(n).padStart(2, '0');
                              return `TEST · ${p(d.getHours())}:${p(d.getMinutes())}`;
                            })()
                          : 'TEST DB'}
                      </span>
                      <ChevronDown
                        className={`w-3 h-3 shrink-0 transition-transform duration-150 ${
                          isTimeSimOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {isTimeSimOpen && (
                      <div className="fixed left-3 right-3 top-[58px] mx-auto max-w-[340px] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[316px] sm:max-w-none bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[12px] shadow-[0_12px_32px_rgba(29,32,42,0.16)] p-3.5 z-50 space-y-3">
                        <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E8E9EF] dark:border-slate-800">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-6 h-6 rounded-[6px] bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                              <Clock className="w-3.5 h-3.5" />
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[#1D202A] dark:text-slate-100 leading-tight truncate">
                                Công cụ Test ({DB_ROOT_NODE})
                              </p>
                              <p className="text-[10px] text-[#838899]">
                                {isTimeOverridden ? 'Đang chạy giờ giả lập' : 'Đang dùng giờ thực tế'}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setIsTimeSimOpen(false)}
                            className="p-1 text-[#A2A6B4] hover:text-[#1D202A] dark:hover:text-slate-200 rounded cursor-pointer shrink-0"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* Quick Dev Actions Row: Sync Data + What's New */}
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            disabled={isSyncingTestDb}
                            onClick={() => {
                              setIsTimeSimOpen(false);
                              handleSyncProdToTestDb();
                            }}
                            title={`Clone toàn bộ dữ liệu từ ${PROD_DB_ROOT_NODE} (Production) vào ${DB_ROOT_NODE}`}
                            className="h-8 px-2.5 rounded-[8px] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-[#E6F7FF] dark:hover:bg-sky-950/60 border border-[#E8E9EF] dark:border-slate-700 hover:border-[#1890FF] text-[11px] font-semibold text-[#1D202A] dark:text-slate-200 hover:text-[#1890FF] inline-flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isSyncingTestDb ? 'animate-spin text-[#1890FF]' : ''}`} />
                            <span>{isSyncingTestDb ? 'Đang sync...' : 'Sync Data'}</span>
                          </button>

                          {onOpenWhatsNew && (
                            <button
                              type="button"
                              onClick={() => {
                                setIsTimeSimOpen(false);
                                onOpenWhatsNew();
                              }}
                              className="h-8 px-2.5 rounded-[8px] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-[#E6F7FF] dark:hover:bg-sky-950/60 border border-[#E8E9EF] dark:border-slate-700 hover:border-[#1890FF] text-[11px] font-semibold text-[#1D202A] dark:text-slate-200 hover:text-[#1890FF] inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                            >
                              <Megaphone className="w-3.5 h-3.5 text-[#1890FF] shrink-0" />
                              <span>What&apos;s New</span>
                            </button>
                          )}
                        </div>

                        {/* Current simulated clock readout */}
                        <div className="px-2.5 py-2 rounded-[8px] bg-[#F8FAFB] dark:bg-slate-800/80 border border-[#E8E9EF] dark:border-slate-700 flex items-center justify-between text-[11px]">
                          <span className="text-[#838899]">Giờ hiện tại:</span>
                          <span className="font-mono font-bold text-[#1D202A] dark:text-slate-100">
                            {(() => {
                              const d = new Date(simulatedTime);
                              return Number.isNaN(d.getTime())
                                ? simulatedTime
                                : d.toLocaleString('vi-VN', {
                                    weekday: 'short',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    day: '2-digit',
                                    month: '2-digit',
                                    year: 'numeric',
                                  });
                            })()}
                          </span>
                        </div>

                        {/* Quick Sunday Milestone Presets for active selectedWeek */}
                        <div className="space-y-1.5">
                          <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#838899] block">
                            Mốc nhanh Tuần {selectedWeek} (Chủ Nhật)
                          </span>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleJumpWeekSundayTime(11, 55, 'CN 11:55')}
                              className="px-2 py-1.5 rounded-[7px] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-purple-50 dark:hover:bg-purple-950/50 border border-[#E8E9EF] dark:border-slate-700 hover:border-purple-300 text-[11px] font-medium text-[#1D202A] dark:text-slate-200 text-left transition cursor-pointer"
                            >
                              <span className="block font-bold font-mono text-[11px]">CN 11:55</span>
                              <span className="text-[9.5px] text-[#838899]">Trước cổng báo cáo</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleJumpWeekSundayTime(12, 5, 'CN 12:05')}
                              className="px-2 py-1.5 rounded-[7px] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 border border-[#E8E9EF] dark:border-slate-700 hover:border-emerald-300 text-[11px] font-medium text-[#1D202A] dark:text-slate-200 text-left transition cursor-pointer"
                            >
                              <span className="block font-bold font-mono text-[11px] text-[#0AB185]">CN 12:05</span>
                              <span className="text-[9.5px] text-[#838899]">Mở báo cáo đúng hạn</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleJumpWeekSundayTime(21, 55, 'CN 21:55')}
                              className="px-2 py-1.5 rounded-[7px] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-amber-50 dark:hover:bg-amber-950/50 border border-[#E8E9EF] dark:border-slate-700 hover:border-amber-300 text-[11px] font-medium text-[#1D202A] dark:text-slate-200 text-left transition cursor-pointer"
                            >
                              <span className="block font-bold font-mono text-[11px] text-[#FA8C16]">CN 21:55</span>
                              <span className="text-[9.5px] text-[#838899]">Trước hạn 5 phút</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleJumpWeekSundayTime(22, 5, 'CN 22:05')}
                              className="px-2 py-1.5 rounded-[7px] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-rose-50 dark:hover:bg-rose-950/50 border border-[#E8E9EF] dark:border-slate-700 hover:border-rose-300 text-[11px] font-medium text-[#1D202A] dark:text-slate-200 text-left transition cursor-pointer"
                            >
                              <span className="block font-bold font-mono text-[11px] text-[#FF4D4F]">CN 22:05</span>
                              <span className="text-[9.5px] text-[#838899]">Sau 22h · Chốt tuần</span>
                            </button>
                          </div>
                        </div>

                        {/* Step controls */}
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleShiftSimulatedTime(-60, '-1 giờ')}
                            className="flex-1 h-[28px] rounded-[6px] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-[#E6F7FF] border border-[#E8E9EF] dark:border-slate-700 text-[11px] font-semibold text-[#49526A] dark:text-slate-300 hover:text-[#1890FF] cursor-pointer transition"
                          >
                            -1 giờ
                          </button>
                          <button
                            type="button"
                            onClick={() => handleShiftSimulatedTime(60, '+1 giờ')}
                            className="flex-1 h-[28px] rounded-[6px] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-[#E6F7FF] border border-[#E8E9EF] dark:border-slate-700 text-[11px] font-semibold text-[#49526A] dark:text-slate-300 hover:text-[#1890FF] cursor-pointer transition"
                          >
                            +1 giờ
                          </button>
                          <button
                            type="button"
                            onClick={() => handleShiftSimulatedTime(24 * 60, '+1 ngày')}
                            className="flex-1 h-[28px] rounded-[6px] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-[#E6F7FF] border border-[#E8E9EF] dark:border-slate-700 text-[11px] font-semibold text-[#49526A] dark:text-slate-300 hover:text-[#1890FF] cursor-pointer transition"
                          >
                            +1 ngày
                          </button>
                        </div>

                        {/* Custom DateTime Picker */}
                        <div className="space-y-1.5 pt-2 border-t border-[#E8E9EF] dark:border-slate-800">
                          <span className="text-[10.5px] font-semibold text-[#838899] block">
                            Chọn ngày &amp; giờ tùy chỉnh:
                          </span>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="datetime-local"
                              value={customDateTimeInput}
                              onChange={(e) => setCustomDateTimeInput(e.target.value)}
                              className="flex-1 h-[30px] px-2 bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[6px] text-[11px] font-mono text-[#1D202A] dark:text-slate-100 focus:outline-none focus:border-[#1890FF]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const d = new Date(customDateTimeInput);
                                if (!Number.isNaN(d.getTime())) {
                                  applySimulatedDate(d);
                                }
                              }}
                              className="h-[30px] px-2.5 rounded-[6px] bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[11px] font-semibold transition active:scale-95 cursor-pointer shrink-0"
                            >
                              Đặt
                            </button>
                          </div>
                        </div>

                        {/* Reset to Real Time */}
                        <button
                          type="button"
                          onClick={handleResetToRealTime}
                          className="w-full h-[30px] inline-flex items-center justify-center gap-1.5 rounded-[7px] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-[#FFF2F0] dark:hover:bg-rose-950/40 border border-[#E8E9EF] dark:border-slate-700 hover:border-[#FFCCC7] text-[11px] font-semibold text-[#49526A] dark:text-slate-300 hover:text-[#FF4D4F] transition cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Quay về giờ thực tế</span>
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <span
                    title={`Đang kết nối dữ liệu thử nghiệm Firebase (${DB_ROOT_NODE}) — không ảnh hưởng dữ liệu thật`}
                    className="inline-flex items-center gap-1.5 h-[30px] px-2 sm:px-2.5 rounded-[8px] bg-amber-50 dark:bg-amber-950/50 border border-amber-300/80 dark:border-amber-800 text-[11px] font-bold text-amber-700 dark:text-amber-300 font-mono"
                  >
                    <span className="w-[6px] h-[6px] rounded-full bg-amber-500 animate-pulse" />
                    <span className="sm:hidden">TEST</span>
                    <span className="hidden sm:inline">TEST DB</span>
                  </span>
                )}
              </div>
            )}
            <span
              title={activeEvent && fxEnabled ? activeEvent.greeting : undefined}
              className="hidden md:inline-flex items-center gap-1.5 h-[30px] px-2.5 rounded-[8px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 text-[12px] font-medium text-[#838899] dark:text-slate-300"
            >
              {activeEvent && fxEnabled ? (
                <span className="text-[13px] leading-none" aria-hidden="true">
                  {activeEvent.badgeEmoji}
                </span>
              ) : (
                <span className="w-[6px] h-[6px] rounded-full bg-[#1890FF]" />
              )}
              <span>Tuần {currentWeek}</span>
            </span>

            {activeEvent && (
              <button
                type="button"
                onClick={toggleFx}
                title={
                  fxEnabled
                    ? `Tắt hiệu ứng ${activeEvent.name}`
                    : `Bật hiệu ứng ${activeEvent.name}`
                }
                aria-label={
                  fxEnabled
                    ? `Tắt hiệu ứng ${activeEvent.name}`
                    : `Bật hiệu ứng ${activeEvent.name}`
                }
                className={`w-8 h-8 rounded-[8px] border flex items-center justify-center transition cursor-pointer ${
                  fxEnabled
                    ? activeEvent.id === 'new-year'
                      ? 'bg-rose-50 dark:bg-rose-950/45 border-rose-200 dark:border-rose-800/70 hover:border-rose-300'
                      : 'bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800 text-[#1890FF] dark:text-sky-300'
                    : 'bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-800 text-[#838899] hover:text-[#1890FF] hover:border-[#1890FF]'
                }`}
              >
                {activeEvent.id === 'new-year' ? (
                  <PeachBlossomBranchIcon className="w-[18px] h-[18px]" active={fxEnabled} />
                ) : (
                  <Snowflake className="w-4 h-4" />
                )}
              </button>
            )}

            {/* Localhost-only preview switcher for testing upcoming Tết Dương Lịch without affecting production */}
            {isLocalhost && (
              <button
                type="button"
                onClick={() =>
                  setPreviewEventId(previewEventId === 'new-year' ? null : 'new-year')
                }
                title={
                  previewEventId === 'new-year'
                    ? 'Đang xem thử Tết Dương Lịch (chỉ hiện trên localhost) — bấm để quay về sự kiện theo ngày'
                    : 'Xem thử giao diện Tết Dương Lịch (chỉ hiện trên localhost)'
                }
                className={`hidden sm:inline-flex items-center gap-1 h-[30px] px-2 rounded-[8px] border text-[11px] font-semibold transition cursor-pointer ${
                  previewEventId === 'new-year'
                    ? 'bg-red-50 dark:bg-red-950/50 border-red-300 dark:border-red-800 text-red-600 dark:text-red-300'
                    : 'bg-white dark:bg-slate-900 border-dashed border-[#CBD5E1] dark:border-slate-700 text-[#64748B] dark:text-slate-300 hover:border-amber-400 hover:text-amber-600'
                }`}
              >
                <span aria-hidden="true">{previewEventId === 'new-year' ? '🎆' : '🧧'}</span>
                <span>{previewEventId === 'new-year' ? 'Test: Tết DL ×' : 'Test Tết DL'}</span>
              </button>
            )}

            <NotificationBell onSelectTask={onSelectTask} />

            {/* Desktop/Tablet quick theme button (complementing sidebar switch) */}
            <button
              type="button"
              onClick={toggleTheme}
              title={
                currentTheme === 'dark'
                  ? 'Chuyển sang Giao diện Sáng'
                  : 'Chuyển sang Giao diện Tối'
              }
              className="w-8 h-8 rounded-[8px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 hover:border-[#1890FF] text-[#838899] hover:text-[#1890FF] dark:text-slate-300 flex items-center justify-center transition cursor-pointer"
            >
              {currentTheme === 'dark' ? (
                <Sun className="w-4 h-4 text-[#FFA940]" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            <CatCursorHeaderControl />

            {currentUser && (
              <button
                type="button"
                onClick={() => {
                  setProfileTargetAccount?.(null);
                  setProfileOpen(true);
                }}
                title="Hồ sơ cá nhân"
                className="lg:hidden h-8 px-1.5 rounded-[8px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 flex items-center gap-1.5 cursor-pointer"
              >
                <UserAvatar user={currentUser} size="xs" shape="circle" showStatus isOnline />
              </button>
            )}

            <button
              type="button"
              onClick={logout}
              title="Đăng xuất"
              className="lg:hidden w-8 h-8 rounded-[8px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 hover:border-[#FF4D4F] text-[#838899] hover:text-[#FF4D4F] flex items-center justify-center transition cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mobile Quick Main Section Strip (lightweight essentials only — Resource hidden on mobile) */}
        <div className="md:hidden border-t border-[#E8E9EF] dark:border-[#2E3033] bg-[#F8FAFB] dark:bg-[#1B1B1C] px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveMainSection('tasks')}
            className={`px-3 py-1 rounded-[8px] text-xs font-medium whitespace-nowrap transition cursor-pointer ${activeMainSection === 'tasks'
              ? 'bg-[#1890FF] text-white'
              : 'bg-white dark:bg-slate-900 text-[#838899] border border-[#E8E9EF] dark:border-slate-800'
              }`}
          >
            Quản Lý Task
          </button>
          {canUseMeetings && (
            <button
              type="button"
              onClick={() => setActiveMainSection('meetings')}
              className={`flex items-center gap-1 px-3 py-1 rounded-[8px] text-xs font-medium whitespace-nowrap transition cursor-pointer ${activeMainSection === 'meetings'
                ? 'bg-[#1890FF] text-white'
                : 'bg-white dark:bg-slate-900 text-[#838899] border border-[#E8E9EF] dark:border-slate-800'
                }`}
            >
              <Video className="w-3.5 h-3.5" />
              <span>Phòng Họp</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveMainSection('users')}
            className={`flex items-center gap-1 px-3 py-1 rounded-[8px] text-xs font-medium whitespace-nowrap transition cursor-pointer ${activeMainSection === 'users'
              ? 'bg-[#1890FF] text-white'
              : 'bg-white dark:bg-slate-900 text-[#838899] border border-[#E8E9EF] dark:border-slate-800'
              }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Hệ Thống</span>
          </button>
        </div>

        {/* Mobile System Sub-Tab Strip for Admin */}
        {activeMainSection === 'users' && isAdmin && (
          <div className="md:hidden border-t border-[#E8E9EF] dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'USERS', label: 'Thành viên' },
                { id: 'ROLES', label: 'Role & Chuyên môn' },
                { id: 'PERMISSIONS', label: 'Phân quyền' },
              ] as { id: UserSubTabType; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveUserSubTab?.(tab.id)}
                className={`px-2.5 py-1 rounded-[6px] text-[11px] font-medium whitespace-nowrap transition cursor-pointer ${
                  resolvedUserTab === tab.id
                    ? 'bg-[#E6F7FF] text-[#1890FF] border border-[#91D5FF]'
                    : 'text-[#838899] hover:text-[#1D202A]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {/* Mobile Floating Bottom Navigation Bar for Task Sub-Tabs */}
      {activeMainSection === 'tasks' && (
        <nav
          aria-label="Menu tab công việc trên điện thoại"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-[#E8E9EF] dark:border-slate-800 shadow-[0_-4px_16px_rgba(29,32,42,0.06)] flex items-center justify-around px-1 py-1.5"
        >
          {[
            { id: 'schedule', label: 'Schedule', Icon: CalendarDays },
            { id: 'milestones', label: 'Milestone', Icon: Flag, dataTour: 'tab-milestones' },
            {
              id: 'tickets',
              label: 'Request',
              Icon: Ticket,
              badge: openTicketsCount > 0 ? openTicketsCount : undefined,
            },
            { id: 'awards', label: 'Thưởng', Icon: Trophy },
          ].map((item) => {
            const IconComp = item.Icon;
            const isActive = activeTaskTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-tour={item.dataTour}
                onClick={() => setActiveTaskTab(item.id)}
                className={`flex flex-col items-center justify-center flex-1 py-1 px-0.5 rounded-[8px] transition-all cursor-pointer relative ${isActive
                  ? 'bg-[#1890FF] text-white'
                  : 'text-[#838899] dark:text-slate-400 hover:text-[#1D202A]'
                  }`}
              >
                <div className="relative">
                  <IconComp className="w-4 h-4" />
                  {item.badge !== undefined && (
                    <span className="absolute -top-1.5 -right-2 min-w-[14px] h-[14px] px-0.5 bg-[#FF4D4F] text-white text-[9px] font-bold rounded-full flex items-center justify-center">
                      {item.badge}
                    </span>
                  )}
                </div>
                <span className={`text-[10px] mt-0.5 ${isActive ? 'font-bold' : 'font-medium'}`}>
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Shared Profile & Password Modal (supports both own profile & `/profile/:account`) */}
      <UserProfileModal
        isOpen={isProfileOpen}
        targetAccount={profileTargetAccount}
        onSwitchAccount={(acc) => setProfileTargetAccount?.(acc)}
        onClose={() => {
          setProfileOpen(false);
          setProfileTargetAccount?.(null);
        }}
      />
    </>
  );
};

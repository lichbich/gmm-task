import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { Task, WeeklyHistoryArchive, WeeklyAwardSummary, TaskStatus, isTaskUnworked, Ticket, getUserRoleColorClass, isUserAdminOrPM, getUserLevelRank, isSpecializationMatchingRole, getMemberTaskEffort } from '../types/task';
import { TaskDetailModal } from './TaskDetailModal';
import { TaskDiscussionModal } from './TaskDiscussionModal';
import { TicketDetailModal } from './TicketDetailModal';
import { Dropdown } from './common/Dropdown';
import { UserAvatar } from './common/UserAvatar';
import { TaskShareButton } from './common/TaskShareButton';
import { TaskSupportersBadge } from './common/TaskSupportersBadge';
import { FormattedTaskTitle } from './common/FormattedTaskTitle';
import { stripMarkdownForSearch } from '../lib/textFormattingHelper';
import { buildFinalizedWeekMeta, calculateTaskAccumulatedEffort, getTaskForWeekView, getWeeklyHistoryKey, normalizeActivityLogsList, roundEffortStat } from '../lib/taskEffortHelper';
import { getEffectiveTaskCode } from '../lib/taskCodeHelper';
import { resolveTaskDisplayRole } from '../lib/taskPrefixHelper';
import { readUrlFilterParam, useSyncFilterUrl } from '../lib/sahoUrl';
import {
  History,
  FolderArchive,
  Calendar,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  Filter,
  Flame,
  Award,
  AlertTriangle,
  MessageSquare,
  FileText,
  User,
  Flag,
  FolderOpen,
  ArrowRight,
  Sparkles,
  Info,
  RotateCcw,
  Ticket as TicketIcon,
  X,
} from 'lucide-react';

interface WorkHistoryViewProps {
  onOpenTaskModal?: (task?: Task, defaultWeek?: number, defaultAssignee?: string) => void;
  isActive?: boolean;
}

const normalizeSearchText = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();

const getPriorityRank = (priority?: string): number => {
  if (priority === 'High') return 1;
  if (priority === 'Low') return 3;
  return 2; // Medium or undefined
};

const sortByPriority = (a: Task, b: Task): number => {
  const rankA = getPriorityRank(a.priority);
  const rankB = getPriorityRank(b.priority);
  if (rankA !== rankB) {
    return rankA - rankB;
  }
  const titleA = stripMarkdownForSearch(a.title);
  const titleB = stripMarkdownForSearch(b.title);
  const cmpTitle = titleA.localeCompare(titleB, undefined, { sensitivity: 'base', numeric: true });
  if (cmpTitle !== 0) return cmpTitle;
  return (a.id || '').localeCompare(b.id || '');
};

export const getWeekDateRangeStr = (weekNo: number, year: number = 2026): { startDate: string; endDate: string; label: string } => {
  // Convert Google Sheet cumulative week (e.g. Week 93) to ISO week (e.g. Week 38)
  const isoWeekNo = weekNo > 50 ? weekNo - 55 : weekNo;

  const jan4 = new Date(year, 0, 4);
  const dayOfWeek = jan4.getDay() || 7;
  const firstMonday = new Date(jan4);
  firstMonday.setDate(jan4.getDate() - dayOfWeek + 1);

  const start = new Date(firstMonday);
  start.setDate(firstMonday.getDate() + (isoWeekNo - 1) * 7);

  const end = new Date(start);
  end.setDate(start.getDate() + 6);

  const formatDate = (d: Date) => {
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${day}/${month}/${yyyy}`;
  };

  const startStr = formatDate(start);
  const endStr = formatDate(end);
  return {
    startDate: startStr,
    endDate: endStr,
    label: `Tuần ${weekNo} (${startStr.slice(0, 5)} - ${endStr.slice(0, 5)})`,
  };
};

export const getWeekSundayNoon = (weekNo: number, year: number = 2026): Date => {
  const isoWeekNo = weekNo > 50 ? weekNo - 55 : weekNo;

  const jan4 = new Date(year, 0, 4);
  const dayOfWeek = jan4.getDay() || 7;
  const firstMonday = new Date(jan4);
  firstMonday.setDate(jan4.getDate() - dayOfWeek + 1);

  const start = new Date(firstMonday);
  start.setDate(firstMonday.getDate() + (isoWeekNo - 1) * 7);

  const sundayNoon = new Date(start);
  sundayNoon.setDate(start.getDate() + 6);
  sundayNoon.setHours(12, 0, 0, 0); // 12:00 Sunday
  return sundayNoon;
};

export const getWeekDeadline = (weekNo: number, year: number = 2026): Date => {
  const isoWeekNo = weekNo > 50 ? weekNo - 55 : weekNo;

  const jan4 = new Date(year, 0, 4);
  const dayOfWeek = jan4.getDay() || 7;
  const firstMonday = new Date(jan4);
  firstMonday.setDate(jan4.getDate() - dayOfWeek + 1);

  const start = new Date(firstMonday);
  start.setDate(firstMonday.getDate() + (isoWeekNo - 1) * 7);

  const deadline = new Date(start);
  deadline.setDate(start.getDate() + 6);
  deadline.setHours(22, 0, 0, 0); // 22:00 Sunday
  return deadline;
};

const WorkHistoryViewInner: React.FC<WorkHistoryViewProps> = ({
  onOpenTaskModal,
  isActive = true,
}) => {
  const {
    tasks,
    users,
    weeklyArchives,
    loadArchiveWeekSnapshot,
    getWeeklyAwardsForWeek,
    selectedWeek,
    selectedYear,
    simulatedTime,
    finishWeekAndRollover,
    rollbackWeekArchive,
    currentUser,
    confirmDialog,
    roles,
    milestones,
    hasUnreadNote,
    tickets,
  } = useApp();

  const [initialUrlWeek] = useState<number | null>(() => {
    const raw = readUrlFilterParam('/history', 'week');
    if (!raw) return null;
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  });
  const [selectedArchiveId, setSelectedArchiveId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>(
    () => readUrlFilterParam('/history', 'q') || ''
  );
  const [roleFilter, setRoleFilter] = useState<string>(
    () => readUrlFilterParam('/history', 'role') || 'ALL'
  );
  const [memberFilter, setMemberFilter] = useState<string>(
    () => readUrlFilterParam('/history', 'member') || 'ALL'
  );
  const [viewingDetailTask, setViewingDetailTask] = useState<Task | null>(null);
  const [viewingTicket, setViewingTicket] = useState<Ticket | null>(null);
  const [discussingTask, setDiscussingTask] = useState<Task | null>(null);
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );

  React.useEffect(() => {
    const updateViewport = () => setIsDesktopViewport(window.innerWidth >= 768);
    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
  }, []);

  const milestoneByIdMap = React.useMemo(() => {
    const map = new Map<string, (typeof milestones)[number]>();
    milestones.forEach((m) => map.set(m.id, m));
    return map;
  }, [milestones]);

  const ticketLookup = React.useMemo(() => {
    const byId = new Map<string, Ticket>();
    const byTaskId = new Map<string, Ticket>();
    tickets.forEach((tk) => {
      byId.set(tk.id, tk);
      if (tk.createdTaskId) byTaskId.set(tk.createdTaskId, tk);
    });
    return { byId, byTaskId };
  }, [tickets]);

  const finalizedWeekMeta = React.useMemo(
    () => buildFinalizedWeekMeta(weeklyArchives),
    [weeklyArchives]
  );

  const getLinkedTicket = (t: Task): Ticket | undefined => {
    if (t.ticketId) {
      const found = ticketLookup.byId.get(t.ticketId);
      if (found) return found;
    }
    const byCreated = ticketLookup.byTaskId.get(t.id);
    if (byCreated) return byCreated;
    return tickets.find(
      (tk) => tk.code && t.title && (t.title.includes(`[${tk.code}]`) || t.title.includes(tk.code))
    );
  };

  const handleTaskClick = (t: Task) => {
    const linkedTicket = getLinkedTicket(t);
    if (linkedTicket) {
      setViewingTicket(linkedTicket);
    } else {
      setViewingDetailTask(t);
    }
  };

  // Ensure archives are unique by (weekNumber, year)
  const uniqueArchives = React.useMemo(() => {
    const map = new Map<string, WeeklyHistoryArchive>();
    weeklyArchives.forEach((a) => {
      const key = `${a.weekNumber}_${a.year || 2026}`;
      const existing = map.get(key);
      if (!existing || (a.archivedAt && existing.archivedAt && new Date(a.archivedAt).getTime() > new Date(existing.archivedAt).getTime())) {
        map.set(key, a);
      }
    });
    return Array.from(map.values()).sort((a, b) => a.weekNumber - b.weekNumber);
  }, [weeklyArchives]);

  // If archives exist and no manual selection yet, prefer URL ?week=N or fall back to latest archive
  const activeArchive =
    uniqueArchives.find((a) => a.id === selectedArchiveId) ||
    (initialUrlWeek ? uniqueArchives.find((a) => a.weekNumber === initialUrlWeek) : undefined) ||
    (uniqueArchives.length > 0 ? uniqueArchives[uniqueArchives.length - 1] : null);

  // On-demand single-week raw snapshot state: holds ONLY the single currently selected week in RAM
  // and immediately drops the previous week when switching weeks or unmounting this tab.
  const [loadedWeekState, setLoadedWeekState] = useState<{
    archiveId: string;
    tasks: Task[];
    loading: boolean;
  }>({ archiveId: '', tasks: [], loading: false });

  React.useEffect(() => {
    const targetId = activeArchive?.id || '';
    if (!targetId) {
      setLoadedWeekState({ archiveId: '', tasks: [], loading: false });
      return;
    }

    if (activeArchive?.tasksSnapshot && activeArchive.tasksSnapshot.length > 0) {
      setLoadedWeekState({ archiveId: targetId, tasks: activeArchive.tasksSnapshot, loading: false });
      return;
    }

    let cancelled = false;
    setLoadedWeekState({ archiveId: targetId, tasks: [], loading: true });

    loadArchiveWeekSnapshot(targetId)
      .then((weekTasks) => {
        if (cancelled) return;
        setLoadedWeekState({ archiveId: targetId, tasks: weekTasks, loading: false });
      })
      .catch(() => {
        if (cancelled) return;
        setLoadedWeekState({ archiveId: targetId, tasks: [], loading: false });
      });

    return () => {
      cancelled = true;
    };
  }, [activeArchive?.id, activeArchive?.archivedAt, activeArchive?.tasksSnapshot, loadArchiveWeekSnapshot]);

  // Clear selected week's snapshot from memory on tab unmount
  React.useEffect(() => {
    return () => {
      setLoadedWeekState({ archiveId: '', tasks: [], loading: false });
    };
  }, []);

  const isSelectedWeekLoading = Boolean(
    activeArchive && (loadedWeekState.archiveId !== activeArchive.id || loadedWeekState.loading)
  );

  const latestArchiveWeek =
    uniqueArchives.length > 0 ? uniqueArchives[uniqueArchives.length - 1].weekNumber : undefined;

  // Sync filters to /history URL query string so filtered links can be shared or reloaded cleanly
  useSyncFilterUrl(
    isActive,
    '/history',
    {
      week:
        activeArchive && activeArchive.weekNumber !== latestArchiveWeek
          ? String(activeArchive.weekNumber)
          : undefined,
      role: roleFilter !== 'ALL' ? roleFilter : undefined,
      member: memberFilter !== 'ALL' ? memberFilter : undefined,
      q: searchQuery.trim() || undefined,
    },
    { debounceKeys: ['q'], debounceMs: 300 }
  );

  // Use the same canonical award/penalty evaluation as AwardLeaderboard (Top 3 + Chưa báo cáo / Báo cáo muộn)
  const activeWeekAwardByAccountMap = React.useMemo(() => {
    const map = new Map<string, WeeklyAwardSummary>();
    if (!activeArchive) return map;
    const list = getWeeklyAwardsForWeek(activeArchive.weekNumber, activeArchive.year || 2026);
    list.forEach((a) => {
      map.set(a.account.trim().toLowerCase(), a);
    });
    return map;
  }, [activeArchive, getWeeklyAwardsForWeek]);

  const formatAwardBonus = (award?: WeeklyAwardSummary): string => {
    if (!award) return '';
    if (award.bonusAmount && award.bonusAmount > 0) return `+${Math.round(award.bonusAmount / 1000)}K`;
    if (award.topEffortRank === 1) return '+100K';
    if (award.topEffortRank === 2) return '+50K';
    if (award.topEffortRank === 3) return '+20K';
    return '';
  };

  // Evaluate report status (Đúng hạn / Báo cáo muộn / Chưa báo cáo) FOR EACH INDIVIDUAL TASK ROW
  // so that only the exact late/missing task displays the violation badge instead of flagging all tasks!
  const getTaskReportStatusInArchive = (
    task: Task,
    weekNo: number,
    year: number,
    isContainerParent: boolean = false
  ): { isMissing: boolean; isLate: boolean } => {
    // Container parent tasks with subtasks are aggregated automatically — only leaf tasks & subtasks carry violations
    if (isContainerParent) {
      return { isMissing: false, isLate: false };
    }

    const sundayNoonMs = getWeekSundayNoon(weekNo, year).getTime();
    const deadlineMs = getWeekDeadline(weekNo, year).getTime();
    const weekStartMs = deadlineMs - 7 * 24 * 60 * 60 * 1000;

    const submittedMs = task.lastSubmittedAt ? new Date(task.lastSubmittedAt).getTime() : null;
    const hasValidSubmit = submittedMs !== null && !Number.isNaN(submittedMs);
    const isCompleted100 = (task.completionPercentage || 0) >= 100;
    const isSubmittedInWindow = hasValidSubmit && submittedMs! >= sundayNoonMs;
    const isTaskReported = isCompleted100 || isSubmittedInWindow;

    const hadOnTimeReport = normalizeActivityLogsList(task.activityLogs as any).some((log) => {
      if (log.actionType !== 'REPORT_SUBMIT' || !log.timestamp) return false;
      const ts = new Date(log.timestamp).getTime();
      return !Number.isNaN(ts) && ts >= weekStartMs && ts <= deadlineMs;
    });

    const isCompleted100BeforeDeadline =
      isCompleted100 && (!hasValidSubmit || submittedMs! <= deadlineMs);

    const isMissing = !isTaskReported;
    const isLate =
      isTaskReported &&
      !isCompleted100BeforeDeadline &&
      (Boolean(task.isSubmittedLate) ||
        (hasValidSubmit && submittedMs! > deadlineMs && !hadOnTimeReport));

    return { isMissing, isLate };
  };

  // PO & Admin & PM check: PO, Admin, PM can finalize week & create archives
  const isPOOrAdmin = (u?: any): boolean => {
    if (!u) return false;
    if (isUserAdminOrPM(u) || u.role === 'PO') return true;
    const specs = u.specializations || [];
    return specs.some((s: string) => s.toUpperCase() === 'PO');
  };

  // Show "Chốt Tuần" button ONLY from 22:00 Sunday of `selectedWeek` onward (and if not yet archived)
  const selectedWeekDeadlineMs = React.useMemo(
    () => getWeekDeadline(selectedWeek, selectedYear).getTime(),
    [selectedWeek, selectedYear]
  );
  const isSelectedWeekArchived = React.useMemo(
    () =>
      uniqueArchives.some(
        (a) => a.weekNumber === selectedWeek && (a.year || 2026) === selectedYear
      ),
    [uniqueArchives, selectedWeek, selectedYear]
  );

  // Rollback cutoff for `activeArchive`: 00:00 Monday immediately following that week's Sunday
  const activeArchiveRollbackCutoffMs = React.useMemo(() => {
    if (!activeArchive) return 0;
    const sundayDeadline = getWeekDeadline(activeArchive.weekNumber, activeArchive.year || 2026);
    const nextMondayStart = new Date(sundayDeadline);
    nextMondayStart.setDate(nextMondayStart.getDate() + 1);
    nextMondayStart.setHours(0, 0, 0, 0);
    return nextMondayStart.getTime();
  }, [activeArchive]);

  const timeAnchorRef = React.useRef<{ simMs: number; realMs: number }>({
    simMs: new Date(simulatedTime).getTime(),
    realMs: Date.now(),
  });
  const [isAtOrPastFinalizeTime, setIsAtOrPastFinalizeTime] = useState<boolean>(() => {
    const parsed = new Date(simulatedTime).getTime();
    const nowMs = Number.isNaN(parsed) ? Date.now() : parsed;
    return nowMs >= selectedWeekDeadlineMs;
  });
  const [isBeforeNextMondayForActiveArchive, setIsBeforeNextMondayForActiveArchive] = useState<boolean>(() => {
    if (!activeArchiveRollbackCutoffMs) return false;
    const parsed = new Date(simulatedTime).getTime();
    const nowMs = Number.isNaN(parsed) ? Date.now() : parsed;
    return nowMs < activeArchiveRollbackCutoffMs;
  });

  React.useEffect(() => {
    const parsed = new Date(simulatedTime).getTime();
    timeAnchorRef.current = {
      simMs: Number.isNaN(parsed) ? Date.now() : parsed,
      realMs: Date.now(),
    };
    const checkTime = () => {
      const elapsed = Math.max(0, Date.now() - timeAnchorRef.current.realMs);
      const virtualNowMs = timeAnchorRef.current.simMs + elapsed;
      const reachedFinalize = virtualNowMs >= selectedWeekDeadlineMs;
      const beforeMonday =
        activeArchiveRollbackCutoffMs > 0 && virtualNowMs < activeArchiveRollbackCutoffMs;
      setIsAtOrPastFinalizeTime((prev) => (prev === reachedFinalize ? prev : reachedFinalize));
      setIsBeforeNextMondayForActiveArchive((prev) =>
        prev === beforeMonday ? prev : beforeMonday
      );
      return reachedFinalize && !beforeMonday;
    };

    if (checkTime()) return;
    // Lightweight client-side check so Finalize appears at 22:00 CN and Rollback hides at 00:00 Monday
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (checkTime()) clearInterval(timer);
    }, 15000);
    return () => clearInterval(timer);
  }, [simulatedTime, selectedWeekDeadlineMs, activeArchiveRollbackCutoffMs]);

  const hasArchiveManageRole = isPOOrAdmin(currentUser);
  // Rule: Rollback is ONLY allowed for the immediately previous week AND strictly before Monday 00:00!
  const canRollbackActiveArchive =
    hasArchiveManageRole &&
    Boolean(activeArchive) &&
    activeArchive!.weekNumber === selectedWeek - 1 &&
    (activeArchive!.year || 2026) === selectedYear &&
    isBeforeNextMondayForActiveArchive;
  const canFinalizeWeek =
    hasArchiveManageRole && !isSelectedWeekArchived && isAtOrPastFinalizeTime;

  const handleRollover = () => {
    const range = getWeekDateRangeStr(selectedWeek, selectedYear);
    confirmDialog({
      title: `Chốt Lịch Sử & Kết Thúc Tuần ${selectedWeek}`,
      message: `Bạn có chắc chắn muốn chốt lịch sử công việc Tuần ${selectedWeek} (${range.startDate} đến ${range.endDate})?\n\n• Tất cả log công việc có tiến độ/effort Tuần ${selectedWeek} sẽ được lưu trữ vào Lịch Sử Công Việc.\n• Các công việc HOÀN THÀNH (100%) và CÔNG VIỆC LÀM DỞ (>0%) sẽ được lưu lại trong lịch sử.\n• Các công việc CHƯA LÀM TÍ NÀO (0% & 0h) sẽ được tự động xóa khỏi tuần cũ và chuyển sang Tuần ${selectedWeek + 1} cho người được phân công (không đưa vào Lịch sử để tránh rác hệ thống).\n• Hệ thống sẽ chuyển ngay sang Tuần ${selectedWeek + 1} để cả team bắt đầu công việc tuần mới.`,
      confirmText: `Kết thúc Tuần ${selectedWeek}`,
      cancelText: 'Hủy bỏ',
      type: 'warning',
      onConfirm: () => {
        finishWeekAndRollover();
        setSelectedArchiveId('');
      },
    });
  };

  // Determine tasks list for selected archive (ONLY loads the single selected week on demand)
  const archivedTasksSnapshot: Task[] = React.useMemo(() => {
    if (!activeArchive) return [];
    const archiveYear = activeArchive.year || 2026;
    const weekKey = getWeeklyHistoryKey(activeArchive.weekNumber, archiveYear);
    const snapshot =
      loadedWeekState.archiveId === activeArchive.id ? loadedWeekState.tasks : [];
    if (loadedWeekState.archiveId !== activeArchive.id || loadedWeekState.loading) {
      return [];
    }

    const findMatchingLiveTask = (snapTask: Task): Task | undefined => {
      // 1. Exact ID match
      const byId = tasks.find((t) => t.id === snapTask.id);
      if (byId) return byId;

      // 2. Consolidated parentTaskId chain match
      if (snapTask.parentTaskId) {
        const byParentChain = tasks.find((t) => t.id === snapTask.parentTaskId);
        if (byParentChain) return byParentChain;
      }

      // 3. Canonical code match (for consolidated legacy clones with different clone IDs)
      const snapCode = (snapTask.code || '').trim().toLowerCase();
      if (snapCode) {
        const byCode = tasks.find(
          (t) =>
            t.code &&
            t.code.trim().toLowerCase() === snapCode &&
            Boolean(t.subtaskParentId || t.isSubtask) === Boolean(snapTask.subtaskParentId || snapTask.isSubtask)
        );
        if (byCode) return byCode;
      }

      // 4. Normalized (title + role + assigneeAccount) match when task has weeklyHistory entry for this week
      const snapTitle = (snapTask.title || '').trim().toLowerCase();
      const snapRole = (snapTask.role || '').trim().toLowerCase();
      const snapAssignee = (snapTask.assigneeAccount || '').trim().toLowerCase();
      if (snapTitle) {
        const bySignature = tasks.find((t) => {
          if (!t.weeklyHistory?.[weekKey]) return false;
          const tTitle = (t.title || '').trim().toLowerCase();
          const tRole = (t.role || '').trim().toLowerCase();
          const tAssignee = (t.assigneeAccount || '').trim().toLowerCase();
          return tTitle === snapTitle && tRole === snapRole && tAssignee === snapAssignee;
        });
        if (bySignature) return bySignature;
      }

      return undefined;
    };

    const map = new Map<string, Task>();
    // 1. Seed frozen snapshot items keyed by canonical task ID; NEVER overwrite snapshot week metrics with moved live task state.
    // Only pick structural metadata (code, subtask links) or Admin-edited `weeklyHistory[weekKey]` if present.
    snapshot.forEach((snapTask) => {
      const liveTask = findMatchingLiveTask(snapTask);
      const lockedEntry = liveTask?.weeklyHistory?.[weekKey];
      if (liveTask && lockedEntry) {
        const projected = getTaskForWeekView(liveTask, activeArchive.weekNumber, archiveYear);
        if (projected) {
          map.set(liveTask.id, projected);
          return;
        }
      }
      const canonicalKey = liveTask?.id || snapTask.id;
      if (!map.has(canonicalKey)) {
        map.set(canonicalKey, {
          ...snapTask,
          id: canonicalKey,
          code: liveTask?.code || snapTask.code,
          subtaskParentId: liveTask?.subtaskParentId ?? snapTask.subtaskParentId,
          subtaskParentTitle: liveTask?.subtaskParentTitle ?? snapTask.subtaskParentTitle,
        });
      }
    });

    // 2. Also include any task in `tasks` whose `weeklyHistory[weekKey]` or active week matches activeArchive
    tasks.forEach((t) => {
      const projected = getTaskForWeekView(t, activeArchive.weekNumber, archiveYear);
      if (!projected) return;
      const isAssigned =
        (projected.assigneeAccount && projected.assigneeAccount.trim() !== '') ||
        (projected.supporterAccounts && projected.supporterAccounts.length > 0);
      if (!isAssigned) return;
      if (t.weeklyHistory?.[weekKey] || !map.has(t.id)) {
        map.set(t.id, projected);
      }
    });

    // EXCLUDE 0% & 0h unworked tasks from historical log display
    return Array.from(map.values()).filter(
      (t) =>
        ((t.assigneeAccount && t.assigneeAccount.trim() !== '') ||
          (t.supporterAccounts && t.supporterAccounts.length > 0)) &&
        !isTaskUnworked(t)
    );
  }, [activeArchive, loadedWeekState, tasks]);

  // Identify parent tasks that have subtasks in this archived week so we never double-count their effort
  const archivedParentIdsWithSubtasks = React.useMemo(() => {
    const set = new Set<string>();
    archivedTasksSnapshot.forEach((t) => {
      if (t.subtaskParentId) set.add(t.subtaskParentId);
    });
    return set;
  }, [archivedTasksSnapshot]);

  // Dynamic role order synced 100% with Admin's configured role order in AppContext (identical to WorkScheduleTable)
  const sortedRoles = React.useMemo(() => {
    return [...roles].sort((a, b) => {
      const orderA = typeof a.order === 'number' ? a.order : 999;
      const orderB = typeof b.order === 'number' ? b.order : 999;
      return orderA - orderB;
    });
  }, [roles]);

  const getRoleOrderRank = React.useCallback(
    (roleCode?: string): number => {
      if (!roleCode) return 999;
      const rNorm = roleCode.trim().toLowerCase();
      const idx = sortedRoles.findIndex(
        (r) =>
          r.code.toLowerCase() === rNorm ||
          isSpecializationMatchingRole(r.code, roleCode)
      );
      if (idx !== -1) {
        return typeof sortedRoles[idx].order === 'number'
          ? (sortedRoles[idx].order as number)
          : idx + 1;
      }
      return 999;
    },
    [sortedRoles]
  );

  // Fast lookup map: lowercase account -> User object (for name search & member dropdown)
  const userByAccLowerMap = React.useMemo(() => {
    const map = new Map<string, (typeof users)[number]>();
    users.forEach((u) => {
      if (u.account) {
        map.set(u.account.trim().toLowerCase(), u);
      }
    });
    return map;
  }, [users]);

  // Build searchable Member dropdown options from members active in the selected archived week
  const memberDropdownOptions = React.useMemo(() => {
    const participantMap = new Map<string, { account: string; name: string; specs: string[]; role?: string }>();

    const registerAccount = (rawAcc?: string) => {
      const clean = (rawAcc || '').trim();
      if (!clean || clean.toLowerCase() === 'unassigned') return;
      const key = clean.toLowerCase();
      if (participantMap.has(key)) return;
      const u = userByAccLowerMap.get(key);
      participantMap.set(key, {
        account: u?.account || clean,
        name: u?.name || clean,
        specs: u?.specializations && u.specializations.length > 0 ? u.specializations : [],
        role: u?.role,
      });
    };

    archivedTasksSnapshot.forEach((t) => {
      if (roleFilter !== 'ALL') {
        const taskCanonicalRole = resolveTaskDisplayRole(t.title, t.role, roles) || t.role;
        if (!isSpecializationMatchingRole(taskCanonicalRole, roleFilter)) {
          return;
        }
      }
      registerAccount(t.assigneeAccount);
      (t.supporterAccounts || []).forEach((sp) => registerAccount(sp));
    });

    // Keep currently selected member visible even if switching weeks/roles
    if (memberFilter !== 'ALL' && !participantMap.has(memberFilter.toLowerCase())) {
      registerAccount(memberFilter);
    }

    const sortedMembers = Array.from(participantMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name, 'vi')
    );

    return [
      { value: 'ALL', label: 'Tất cả Thành viên' },
      ...sortedMembers.map((m) => ({
        value: m.account,
        label: `${m.name} (${m.account})`,
        subLabel: m.specs.length > 0 ? `@${m.account} · ${m.specs.join(', ')}` : `@${m.account}`,
      })),
    ];
  }, [archivedTasksSnapshot, roleFilter, memberFilter, userByAccLowerMap, roles]);

  // Filter archived tasks by search (title, code, role, account & full Vietnamese name), role & member
  const filteredArchivedTasks = React.useMemo(() => {
    const qRaw = searchQuery.trim().toLowerCase();
    const qNorm = normalizeSearchText(searchQuery);
    const memberFilterLower = memberFilter !== 'ALL' ? memberFilter.trim().toLowerCase() : '';

    const matchesMemberText = (acc?: string): boolean => {
      if (!acc) return false;
      const accLower = acc.trim().toLowerCase();
      if (accLower.includes(qRaw) || normalizeSearchText(acc).includes(qNorm)) return true;
      const u = userByAccLowerMap.get(accLower);
      if (u?.name) {
        if (u.name.toLowerCase().includes(qRaw) || normalizeSearchText(u.name).includes(qNorm)) {
          return true;
        }
      }
      return false;
    };

    return archivedTasksSnapshot.filter((t) => {
      if (roleFilter !== 'ALL') {
        const taskCanonicalRole = resolveTaskDisplayRole(t.title, t.role, roles) || t.role;
        if (!isSpecializationMatchingRole(taskCanonicalRole, roleFilter)) return false;
      }

      if (memberFilterLower) {
        const isPrimary = (t.assigneeAccount || '').trim().toLowerCase() === memberFilterLower;
        const isSupporter = (t.supporterAccounts || []).some(
          (sp) => sp.trim().toLowerCase() === memberFilterLower
        );
        if (!isPrimary && !isSupporter) return false;
      }

      if (qRaw) {
        const matchTitle =
          t.title.toLowerCase().includes(qRaw) || normalizeSearchText(t.title).includes(qNorm);
        const matchCode = (t.code || '').toLowerCase().includes(qRaw);
        const matchRole = t.role.toLowerCase().includes(qRaw);
        const matchAssignee = matchesMemberText(t.assigneeAccount);
        const matchSupporter = (t.supporterAccounts || []).some((sp) => matchesMemberText(sp));
        if (!matchTitle && !matchCode && !matchRole && !matchAssignee && !matchSupporter) {
          return false;
        }
      }
      return true;
    });
  }, [archivedTasksSnapshot, roleFilter, memberFilter, searchQuery, userByAccLowerMap, roles]);

  // Precompute accumulated effort once for all currently filtered archived tasks (avoids O(N*A) inside row loops)
  const archivedAccumulatedEffortMap = React.useMemo(() => {
    const map = new Map<string, ReturnType<typeof calculateTaskAccumulatedEffort>>();
    filteredArchivedTasks.forEach((t) => {
      map.set(t.id, calculateTaskAccumulatedEffort(t, tasks, weeklyArchives, finalizedWeekMeta));
    });
    return map;
  }, [filteredArchivedTasks, tasks, weeklyArchives, finalizedWeekMeta]);

  // Group filtered archived tasks strictly by each task's prefix/canonical role
  const tasksByRole = React.useMemo(() => {
    const roleMap = new Map<string, Task[]>();

    const findMatchingRoleKey = (roleCode: string): string => {
      for (const k of roleMap.keys()) {
        if (isSpecializationMatchingRole(k, roleCode)) {
          return k;
        }
      }
      return roleCode;
    };

    filteredArchivedTasks.forEach((t) => {
      const taskCanonicalRole = resolveTaskDisplayRole(t.title, t.role, roles) || t.role;
      const primaryKey = findMatchingRoleKey(taskCanonicalRole);
      const list = roleMap.get(primaryKey);
      if (list) {
        if (!list.some((item) => item.id === t.id)) {
          list.push(t);
        }
      } else {
        const existing = roleMap.get(taskCanonicalRole) || [];
        if (!existing.some((item) => item.id === t.id)) {
          existing.push(t);
        }
        roleMap.set(taskCanonicalRole, existing);
      }
    });

    const groups: [string, Task[]][] = Array.from(roleMap.entries()).filter(([_, list]) => list.length > 0);

    groups.sort(([roleA], [roleB]) => {
      const rankA = getRoleOrderRank(roleA);
      const rankB = getRoleOrderRank(roleB);
      if (rankA !== rankB) return rankA - rankB;
      return roleA.localeCompare(roleB);
    });

    return groups;
  }, [filteredArchivedTasks, roles, getRoleOrderRank]);

  const completedCount = React.useMemo(() => {
    if (isSelectedWeekLoading && activeArchive) {
      return activeArchive.completedTasksCount || 0;
    }
    return archivedTasksSnapshot.filter((t) => (t.completionPercentage || 0) >= 100).length;
  }, [isSelectedWeekLoading, activeArchive, archivedTasksSnapshot]);

  const rolledOverCount = React.useMemo(() => {
    if (isSelectedWeekLoading && activeArchive) {
      return activeArchive.rolledOverTasksCount || 0;
    }
    return archivedTasksSnapshot.filter((t) => (t.completionPercentage || 0) < 100).length;
  }, [isSelectedWeekLoading, activeArchive, archivedTasksSnapshot]);

  const activeRangeStr = activeArchive
    ? getWeekDateRangeStr(activeArchive.weekNumber, activeArchive.year)
    : getWeekDateRangeStr(selectedWeek, selectedYear);

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="saho-hero-card border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base sm:text-xl font-bold text-[#1D202A] dark:text-slate-100 tracking-tight flex items-center gap-2">
                <History className="w-5 h-5 sm:w-6 sm:h-6 text-[#1890FF]" />
                <span className="sm:hidden">Lịch Sử Công Việc</span>
                <span className="hidden sm:inline">Lịch Sử Công Việc & Nhật Ký Hoạt Động Tuần</span>
              </h2>
              <span className="text-xs font-medium px-2.5 py-0.5 rounded-[12px] bg-[rgba(24,144,255,0.14)] text-[#1890FF]">
                Log Đã Lưu
              </span>
            </div>
            <p className="text-xs text-[#838899] dark:text-slate-400 mt-1">
              Quản lý và tra cứu toàn bộ log bảng công việc đã lưu trữ của nhóm theo từng tuần cho tất cả các Role (BA, Design, FE, BE, QA).
            </p>
          </div>

          {/* Action Button: End Current Week & Rollover (Admin & PO only) */}
          {canFinalizeWeek && (
            <button
              onClick={handleRollover}
              className="flex items-center gap-2 h-[36px] px-4 bg-[#1890FF] hover:bg-[#40A9FF] text-white text-xs font-medium rounded-[8px] shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition active:scale-95 shrink-0 cursor-pointer"
              title="Chốt dữ liệu tuần hiện tại, lưu vào lịch sử và chuyển task dở sang tuần tiếp theo"
            >
              <RefreshCw className="w-4 h-4" />
              Chốt Tuần {selectedWeek} & Lưu Lịch Sử
            </button>
          )}
        </div>

        {/* Informational Workflow Cards */}
        <div className="bg-white/80 dark:bg-slate-900/90 p-4 rounded-[8px] border border-[#E8E9EF] dark:border-slate-800 text-xs text-[#838899] dark:text-slate-300 space-y-2">
          <div className="flex items-center gap-2 text-[#1D202A] dark:text-sky-300 font-bold">
            <Info className="w-4 h-4 text-[#1890FF] dark:text-sky-400 shrink-0" />
            Quy trình tổng kết tuần và lưu lịch sử công việc (Weekly Rollover Workflow):
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            <div className="bg-[#F8FAFB] dark:bg-slate-900 p-3 rounded-[8px] border border-[#E8E9EF] dark:border-slate-800 text-[#1D202A] dark:text-slate-300">
              <span className="font-bold text-[#1890FF] dark:text-sky-400 block mb-1">1. Báo cáo & Kiểm tra tuần</span>
              Đến hạn 22:00 Chủ Nhật, thành viên hoàn thành báo cáo số giờ & % tiến độ. Admin/Leader kiểm tra công việc trong tuần.
            </div>
            <div className="bg-[#F8FAFB] dark:bg-slate-900 p-3 rounded-[8px] border border-[#E8E9EF] dark:border-slate-800 text-[#1D202A] dark:text-slate-300">
              <span className="font-bold text-[#1890FF] dark:text-sky-400 block mb-1">2. Chốt & Lưu lịch sử</span>
              Nhấn <strong>Chốt Tuần</strong>: Toàn bộ bảng log công việc tuần sẽ được đưa vào phần Lịch Sử này để lưu trữ vĩnh viễn.
            </div>
            <div className="bg-[#F8FAFB] dark:bg-slate-900 p-3 rounded-[8px] border border-[#E8E9EF] dark:border-slate-800 text-[#1D202A] dark:text-slate-300">
              <span className="font-bold text-[#1890FF] dark:text-sky-400 block mb-1">3. Chuyển task dở & Tuần mới</span>
              Công việc dở dang tự động đẩy sang tuần mới. Leader define/assign thêm task mới cho cả team làm tiếp.
            </div>
          </div>
        </div>
      </div>

      {/* Integrated Week Archive Section Container */}
      <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] relative">
        {/* Header & Controls Toolbar */}
        <div className="p-4 sm:p-5 border-b border-[#E8E9EF] dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3 relative z-10">
          <div className="flex items-center gap-2">
            <FolderArchive className="w-5 h-5 text-[#FFA940] shrink-0" />
            <h3 className="text-sm font-bold text-[#1D202A] dark:text-slate-100">
              <span className="sm:hidden">Nhật Ký Tuần ({uniqueArchives.length})</span>
              <span className="hidden sm:inline">Danh Sách Nhật Ký Các Tuần Đã Lưu Trữ ({uniqueArchives.length})</span>
            </h3>
          </div>

          {/* Search, Week Selector Dropdown, Member Filter & Role Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[210px] sm:min-w-[230px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#838899] pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm task, tên hoặc @account..."
                className="w-full h-[32px] pl-8 pr-7 bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] text-xs text-[#1D202A] dark:text-slate-200 placeholder:text-[#A2A6B4] focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-[#1890FF] focus:shadow-[0_0_0_3px_#E6F7FF] transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#A2A6B4] hover:text-[#1D202A] dark:hover:text-slate-200 p-0.5 cursor-pointer"
                  title="Xóa từ khóa tìm kiếm"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Week Selector Dropdown */}
            {uniqueArchives.length > 0 && (
              <Dropdown
                value={activeArchive?.id || ''}
                onChange={(val) => setSelectedArchiveId(val)}
                options={uniqueArchives.map((archive) => {
                  const range = getWeekDateRangeStr(archive.weekNumber, archive.year);
                  return {
                    value: archive.id,
                    label: `Tuần ${archive.weekNumber} (${range.startDate} - ${range.endDate})`,
                  };
                })}
                buttonClassName="font-semibold text-[#1890FF]"
              />
            )}

            {/* Searchable Member Filter Dropdown */}
            <Dropdown
              value={memberFilter}
              onChange={setMemberFilter}
              options={memberDropdownOptions}
              searchable
              icon={<User className="w-3.5 h-3.5 text-[#838899]" />}
              buttonClassName={`min-w-[165px] max-w-[230px] ${
                memberFilter !== 'ALL' ? 'border-[#1890FF] text-[#1890FF] font-semibold' : ''
              }`}
            />

            {/* Role Filter Dropdown (synced with Admin role order) */}
            <Dropdown
              value={roleFilter}
              onChange={setRoleFilter}
              options={[
                { value: 'ALL', label: 'Tất cả Role' },
                ...sortedRoles.map((r) => ({ value: r.code, label: `Role: ${r.code}` })),
              ]}
            />

            {(searchQuery.trim() !== '' || memberFilter !== 'ALL' || roleFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setMemberFilter('ALL');
                  setRoleFilter('ALL');
                }}
                className="inline-flex items-center gap-1 h-[32px] px-2.5 text-xs font-medium text-[#838899] hover:text-[#FF4D4F] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-[#FFF2F0] dark:hover:bg-rose-950/40 border border-[#E8E9EF] dark:border-slate-700 hover:border-[#FFCCC7] rounded-[8px] transition cursor-pointer shrink-0"
                title="Đặt lại toàn bộ bộ lọc"
              >
                <X className="w-3.5 h-3.5" />
                <span>Xóa lọc</span>
              </button>
            )}
          </div>
        </div>

        {/* Content Body Wrapper (overflow-hidden ONLY on bottom content) */}
        <div className="overflow-hidden rounded-b-[12px]">
          {uniqueArchives.length === 0 ? (
          <div className="py-12 text-center bg-[#F8FAFB] dark:bg-slate-900 text-xs text-[#838899] space-y-2">
            <History className="w-8 h-8 text-[#A2A6B4] mx-auto" />
            <p className="font-semibold text-[#1D202A] dark:text-slate-200">Chưa có bản lưu lịch sử tuần nào</p>
            <p className="text-[11px] max-w-md mx-auto text-[#A2A6B4]">
              Vào Chủ Nhật cuối tuần, sau khi thành viên hoàn tất báo cáo, PO hoặc Admin hãy nhấn <strong>"Chốt Tuần & Lưu Lịch Sử"</strong> ở trên để tổng kết và lưu trữ vĩnh viễn.
            </p>
          </div>
        ) : activeArchive ? (
          <div>
            {/* Integrated Saho Azure Summary Banner */}
            <div className="bg-gradient-to-r from-[#096DD9] via-[#1890FF] to-[#1D202A] text-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-0.5 rounded-[4px] bg-white/20 text-white font-mono font-bold text-xs uppercase tracking-wider">
                    NHẬT KÝ LỊCH SỬ TUẦN {activeArchive.weekNumber} ({activeArchive.year})
                  </span>
                  <span className="text-xs text-sky-100 font-medium">
                    Thời gian: {activeRangeStr.startDate} đến {activeRangeStr.endDate}
                  </span>
                </div>
                <p className="text-xs text-sky-100/90 mt-1">
                  Đã lưu trữ lúc: {new Date(activeArchive.archivedAt).toLocaleString('vi-VN')}
                </p>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="bg-white/12 px-3.5 py-1.5 rounded-[8px] border border-white/15 text-center min-w-[90px]">
                  <span className="text-[10px] text-sky-100 block uppercase font-medium">Hoàn thành</span>
                  <span className="text-xs sm:text-sm font-bold text-emerald-300">
                    {completedCount} Task
                  </span>
                </div>

                <div className="bg-white/12 px-3.5 py-1.5 rounded-[8px] border border-white/15 text-center min-w-[90px]">
                  <span className="text-[10px] text-sky-100 block uppercase font-medium">Chuyển tuần sau</span>
                  <span className="text-xs sm:text-sm font-bold text-amber-300">
                    {rolledOverCount} Task
                  </span>
                </div>

                {canRollbackActiveArchive && (
                  <button
                    type="button"
                    onClick={() => rollbackWeekArchive(activeArchive.weekNumber, activeArchive.year || 2026)}
                    className="flex items-center gap-1.5 h-[34px] px-3 bg-[#FF4D4F] hover:bg-[#ff7875] text-white text-xs font-medium rounded-[8px] transition active:scale-95 cursor-pointer shrink-0"
                    title={`Hoàn tác / Rollback Tuần ${activeArchive.weekNumber}, khôi phục lại toàn bộ dữ liệu vào bảng công việc`}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Rollback Tuần {activeArchive.weekNumber}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Task Log Table Container */}
            <div>

            {isSelectedWeekLoading ? (
              <div className="py-12 flex items-center justify-center gap-2.5 text-xs font-medium text-[#838899] dark:text-slate-400">
                <div className="w-4 h-4 rounded-full border-2 border-[#1890FF] border-t-transparent animate-spin" />
                <span>Đang tải dữ liệu Tuần {activeArchive.weekNumber}...</span>
              </div>
            ) : filteredArchivedTasks.length === 0 ? (
              <div className="py-12 text-center text-[#A2A6B4] text-xs italic">
                Không tìm thấy công việc nào phù hợp trong bản lưu Tuần {activeArchive.weekNumber}.
              </div>
            ) : (
              <>
                {/* DESKTOP VIEW: Table (mounted only on md+ viewports) */}
                {isDesktopViewport && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px] border-collapse">
                    <thead>
                      <tr className="h-[40px] bg-[rgba(73,82,106,0.03)] dark:bg-slate-800/80 border-b border-[#E8E9EF] dark:border-slate-700 text-[12px] font-semibold text-[#838899] uppercase tracking-wide">
                        <th className="py-3 px-4 w-12 text-center">STT</th>
                        <th className="py-3 px-4 min-w-[240px]">TASK NAME</th>
                        <th className="py-3 px-3 text-center">ROLE</th>
                        <th className="py-3 px-3 text-center">EFFORT (H)</th>
                        <th className="py-3 px-3 text-center">STATUS</th>
                        <th className="py-3 px-3">ACCOUNT</th>
                        <th className="py-3 px-3 min-w-[120px]">TIẾN ĐỘ (%)</th>
                        <th className="py-3 px-3 text-center">THƯỞNG / PHẠT</th>
                        <th className="py-3 px-4 text-center w-20">THAO TÁC</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-medium">
                      {(() => {
                        let runningStt = 0;
                        return tasksByRole.map(([roleCode, roleTasks]) => {
                          const tasksByAccountMap = new Map<string, Task[]>();
                        roleTasks.forEach((t) => {
                          const primaryAcc = (t.assigneeAccount || '').trim();
                          let assignedToAnyAccount = false;

                          // 1. Primary assignee (task already belongs strictly to `roleCode` by prefix/role)
                          if (primaryAcc && primaryAcc.toLowerCase() !== 'unassigned') {
                            const primaryUser = users.find((u) => u.account.trim().toLowerCase() === primaryAcc.toLowerCase());
                            const targetPrimaryAcc = primaryUser?.account || primaryAcc;
                            const list = tasksByAccountMap.get(targetPrimaryAcc) || [];
                            if (!list.some((item) => item.id === t.id)) {
                              list.push(t);
                              tasksByAccountMap.set(targetPrimaryAcc, list);
                            }
                            assignedToAnyAccount = true;
                          }

                          // 2. Collab members appear inside THIS task's own role group
                          if (t.supporterAccounts && t.supporterAccounts.length > 0) {
                            t.supporterAccounts.forEach((supAcc) => {
                              const cleanSupAcc = supAcc.trim();
                              if (!cleanSupAcc) return;
                              if (primaryAcc && cleanSupAcc.toLowerCase() === primaryAcc.toLowerCase()) return;
                              const supUser = users.find((u) => u.account.trim().toLowerCase() === cleanSupAcc.toLowerCase());
                              const targetAcc = supUser?.account || cleanSupAcc;
                              const list = tasksByAccountMap.get(targetAcc) || [];
                              if (!list.some((item) => item.id === t.id)) {
                                list.push(t);
                                tasksByAccountMap.set(targetAcc, list);
                              }
                              assignedToAnyAccount = true;
                            });
                          }

                          // 3. Fallback: unassigned task
                          if (!assignedToAnyAccount) {
                            const unassignedKey = '';
                            const list = tasksByAccountMap.get(unassignedKey) || [];
                            if (!list.some((item) => item.id === t.id)) {
                              list.push(t);
                              tasksByAccountMap.set(unassignedKey, list);
                            }
                          }
                        });

                        const accountGroups = Array.from(tasksByAccountMap.entries())
                          .filter(([acc]) =>
                            memberFilter === 'ALL'
                              ? true
                              : acc.trim().toLowerCase() === memberFilter.trim().toLowerCase()
                          )
                          .sort(([accA], [accB]) => {
                            if (!accA) return 1;
                            if (!accB) return -1;
                            const userA = users.find((u) => u.account.trim().toLowerCase() === accA.toLowerCase());
                            const userB = users.find((u) => u.account.trim().toLowerCase() === accB.toLowerCase());

                            const rankA = getUserLevelRank(userA?.role);
                            const rankB = getUserLevelRank(userB?.role);

                            if (rankA !== rankB) {
                              return rankA - rankB;
                            }

                            return accA.localeCompare(accB, undefined, { sensitivity: 'base' });
                          });

                        if (accountGroups.length === 0) return null;

                        const roleTotalEffort = roundEffortStat(
                          accountGroups.reduce((accTotal, [acc, accTasks]) => {
                            return (
                              accTotal +
                              accTasks.reduce((mTotal, curr) => {
                                if (archivedParentIdsWithSubtasks.has(curr.id)) return mTotal;
                                return (
                                  mTotal +
                                  (curr.completionPercentage === 0
                                    ? 0
                                    : getMemberTaskEffort(curr, acc))
                                );
                              }, 0)
                            );
                          }, 0)
                        );

                        const totalRoleTaskCount = accountGroups.reduce((accTotal, [_, accTasks]) => accTotal + accTasks.length, 0);

                        return (
                          <React.Fragment key={roleCode}>
                            {/* Role Group Header */}
                            <tr className="bg-indigo-50/50 border-y border-indigo-100/80">
                              <td colSpan={9} className="py-2.5 px-4">
                                <div className="flex items-center justify-between">
                                  <span className="font-bold text-indigo-900 text-xs uppercase tracking-wide">
                                    Role: {roleCode} ({totalRoleTaskCount} đầu việc)
                                  </span>
                                  <span className="text-[11px] text-indigo-600 font-semibold">
                                    Tổng Effort: {roleTotalEffort}h
                                  </span>
                                </div>
                              </td>
                            </tr>

                            {/* Account Groups inside this Role */}
                            {accountGroups.map(([acc, accTasks], accIdx) => (
                              <React.Fragment key={`acc-group-${roleCode}-${acc || 'unassigned'}`}>
                                {accIdx > 0 && (
                                  <tr className="h-4 bg-slate-50/60 dark:bg-slate-900/90 border-y border-slate-100/80 dark:border-slate-800 select-none">
                                    <td colSpan={9} className="h-4 p-0 border-0 bg-slate-50/60 dark:bg-slate-900/90"></td>
                                  </tr>
                                )}
                                {[...accTasks].sort(sortByPriority).map((t) => {
                                  runningStt++;
                                  const displayIdx = runningStt;
                                  const milestone = t.milestoneId ? milestoneByIdMap.get(t.milestoneId) : undefined;
                                  const unreadNotes = hasUnreadNote(t);
                                  const effectiveEffort = t.completionPercentage === 0 ? 0 : getMemberTaskEffort(t, acc || t.assigneeAccount);
                                  const accEffort =
                                    archivedAccumulatedEffortMap.get(t.id) ||
                                    calculateTaskAccumulatedEffort(t, tasks, weeklyArchives, finalizedWeekMeta);
                                  const currentAcc = acc || t.assigneeAccount;
                                  const assigneeUser = currentAcc
                                    ? userByAccLowerMap.get(currentAcc.trim().toLowerCase())
                                    : undefined;

                                  return (
                                    <tr
                                      key={`${t.id}-${currentAcc}`}
                                      className="hover:bg-slate-50/80 transition-colors group"
                                    >
                                      <td className="py-3 px-4 text-center text-slate-400 font-mono text-[11px] font-medium">
                                        {displayIdx}
                                      </td>

                                      <td className="py-3 px-4">
                                        <div className="space-y-1">
                                          <div className="flex items-center gap-1.5 flex-wrap">
                                            <span
                                              onClick={() => handleTaskClick(t)}
                                              className="font-bold text-slate-800 hover:text-indigo-600 transition cursor-pointer leading-snug"
                                            >
                                              <FormattedTaskTitle title={t.title} />
                                            </span>

                                            {(archivedParentIdsWithSubtasks.has(t.id) || t.isParentTask) && (
                                              <span
                                                className="inline-flex items-center px-1.5 py-0.5 rounded bg-[rgba(24,144,255,0.10)] dark:bg-sky-950/80 text-[#1890FF] dark:text-sky-300 font-semibold text-[9.5px] shrink-0"
                                              >
                                                Main task
                                              </span>
                                            )}

                                            {(() => {
                                              const linkedTicket = getLinkedTicket(t);
                                              const isTicketTask = Boolean(linkedTicket || t.ticketId || (t.title && t.title.startsWith('[REQ-')));
                                              if (!isTicketTask) return null;
                                              return (
                                                <span
                                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-50 border border-purple-200 text-purple-700 font-bold text-[10px] shrink-0 shadow-2xs"
                                                  title="Ticket yêu cầu liên team"
                                                >
                                                  <TicketIcon className="w-3 h-3 text-purple-600 shrink-0" />
                                                  Ticket yêu cầu
                                                </span>
                                              );
                                            })()}

                                            {/* High Priority Badge */}
                                            {t.priority === 'High' && (
                                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-red-100 border border-red-200 text-red-700 font-bold text-[10px] shrink-0 shadow-2xs">
                                                <Flame className="w-3 h-3 text-red-500 fill-red-500" />
                                                Ưu tiên cao
                                              </span>
                                            )}
                                          </div>

                                          <div className="flex items-center gap-2 text-[10px] text-slate-400 flex-wrap">
                                            {milestone ? (
                                              <span className="inline-flex items-center gap-1 text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-100">
                                                <Flag className="w-2.5 h-2.5 text-indigo-500 shrink-0" />
                                                {milestone.title}
                                              </span>
                                            ) : (
                                              <span className="inline-flex items-center gap-1 text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded">
                                                <FolderOpen className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                                Ngoài Milestone
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      </td>

                                      <td className="py-3 px-3 text-center">
                                        <span className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded text-[10px] font-bold border border-slate-200">
                                          {t.role}
                                        </span>
                                      </td>

                                      <td className="py-3 px-3 text-center font-mono">
                                        {!(archivedParentIdsWithSubtasks.has(t.id) || t.isParentTask) && (
                                          <div className="flex flex-col items-center">
                                            <span className="font-bold text-indigo-600 dark:text-indigo-400">
                                              {effectiveEffort}h
                                            </span>
                                            {accEffort.hasMultiWeekHistory && (
                                              <span
                                                className="inline-block mt-0.5 px-1.5 py-0.2 rounded text-[9px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 dark:bg-indigo-950 dark:text-indigo-300 dark:border-indigo-800 cursor-default"
                                                title={`Tổng Effort qua ${accEffort.chainTaskCount} tuần: ${accEffort.totalEffort}h (${accEffort.weeklyBreakdown.map((wb) => `T${wb.weekNumber}: ${wb.effort}h`).join(' + ')})`}
                                              >
                                                Tổng: {accEffort.totalEffort}h
                                              </span>
                                            )}
                                          </div>
                                        )}
                                      </td>

                                      <td className="py-3 px-3 text-center">
                                        {!(archivedParentIdsWithSubtasks.has(t.id) || t.isParentTask) && (
                                          <span
                                            className={`inline-block whitespace-nowrap px-2.5 py-1 rounded-full text-[10px] font-extrabold border ${
                                              t.status === 'Done'
                                                ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                                : t.status === 'In Progress'
                                                ? 'bg-blue-50 text-blue-700 border-blue-300'
                                                : 'bg-slate-100 text-slate-700 border-slate-300'
                                            }`}
                                          >
                                            {t.status}
                                          </span>
                                        )}
                                      </td>

                                      <td className="py-3 px-3">
                                        <div className="flex flex-col gap-1">
                                          <div className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-200">
                                            <UserAvatar
                                              user={assigneeUser}
                                              account={currentAcc}
                                              size="xs"
                                              shape="circle"
                                              animate={false}
                                              animateOnHover={false}
                                              animateEmotion={false}
                                            />
                                            <span className={`truncate ${currentAcc ? getUserRoleColorClass(assigneeUser?.role) : 'text-slate-400 italic'}`}>
                                              {currentAcc || 'Chưa phân công'}
                                            </span>
                                          </div>
                                          {t.supporterAccounts && t.supporterAccounts.length > 0 && (
                                            <div className="pt-0.5">
                                              <TaskSupportersBadge
                                                supporterAccounts={t.supporterAccounts}
                                                users={users}
                                                primaryAssignee={t.assigneeAccount}
                                                currentViewingAccount={acc}
                                                size="xs"
                                                disableAvatarAnimation
                                              />
                                            </div>
                                          )}
                                        </div>
                                      </td>

                                      <td className="py-3 px-3">
                                        {!(archivedParentIdsWithSubtasks.has(t.id) || t.isParentTask) && (
                                          <div className="space-y-1">
                                            <div className="flex justify-between text-[10px] text-slate-500 font-bold">
                                              <span>{t.completionPercentage}%</span>
                                            </div>
                                            <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200">
                                              <div
                                                className={`h-full transition-all duration-300 ${
                                                  t.completionPercentage === 100
                                                    ? 'bg-emerald-500'
                                                    : t.completionPercentage > 0
                                                    ? 'bg-indigo-500'
                                                    : 'bg-slate-300'
                                                }`}
                                                style={{ width: `${t.completionPercentage}%` }}
                                              />
                                            </div>
                                          </div>
                                        )}
                                      </td>

                                      <td className="py-3 px-3 text-center">
                                        {(() => {
                                          const assigneeAward = activeWeekAwardByAccountMap.get(
                                            (currentAcc || '').trim().toLowerCase()
                                          );
                                          const isTopEffort = Boolean(assigneeAward?.isTopEffort);
                                          const { isMissing, isLate: isLateSub } =
                                            getTaskReportStatusInArchive(
                                              t,
                                              activeArchive.weekNumber,
                                              activeArchive.year || 2026,
                                              archivedParentIdsWithSubtasks.has(t.id)
                                            );
                                          const bonusLabel = formatAwardBonus(assigneeAward);

                                          return (
                                            <div className="flex items-center justify-center gap-1 flex-wrap">
                                              {isTopEffort && (
                                                <span
                                                  className="px-2 py-0.5 bg-emerald-100 text-emerald-700 border border-emerald-300 text-[10px] font-bold rounded-full inline-flex items-center gap-1 whitespace-nowrap"
                                                  title={`Top ${assigneeAward?.topEffortRank || ''} Effort (${assigneeAward?.totalEffort || 0}h)`}
                                                >
                                                  <Award className="w-3 h-3 text-emerald-600 shrink-0" />
                                                  <span>
                                                    Top {assigneeAward?.topEffortRank || 1}
                                                    {bonusLabel ? ` (${bonusLabel})` : ''}
                                                  </span>
                                                </span>
                                              )}
                                              {isMissing && (
                                                <span
                                                  className="px-2 py-0.5 bg-red-100 text-red-700 border border-red-300 text-[10px] font-bold rounded-full inline-flex items-center gap-1 whitespace-nowrap"
                                                  title={assigneeAward?.penaltyReason || 'Chưa báo cáo trước 22:00 CN'}
                                                >
                                                  <AlertTriangle className="w-3 h-3 text-red-500 shrink-0" />
                                                  <span>Chưa báo cáo</span>
                                                </span>
                                              )}
                                              {isLateSub && (
                                                <span
                                                  className="px-2 py-0.5 bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-bold rounded-full inline-flex items-center gap-1 whitespace-nowrap"
                                                  title={assigneeAward?.penaltyReason || 'Báo cáo muộn sau 22:00 CN'}
                                                >
                                                  <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                                                  <span>Báo cáo muộn</span>
                                                </span>
                                              )}
                                              {!isTopEffort && !isMissing && !isLateSub && (
                                                <span className="text-[10px] text-slate-400 font-normal">
                                                  Đúng hạn
                                                </span>
                                              )}
                                            </div>
                                          );
                                        })()}
                                      </td>

                                      <td className="py-3 px-4 text-center">
                                        <div className="flex items-center justify-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                                          <TaskShareButton task={t} variant="icon" align="right" />
                                          <button
                                            onClick={() => setDiscussingTask(t)}
                                            className={`p-1.5 rounded-lg border transition ${
                                              unreadNotes
                                                ? 'bg-amber-100 text-amber-700 border-amber-300 hover:bg-amber-200'
                                                : 'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200'
                                            }`}
                                            title="Xem luồng trao đổi & ghi chú"
                                          >
                                            <MessageSquare className="w-3.5 h-3.5" />
                                          </button>
                                        </div>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </React.Fragment>
                            ))}
                          </React.Fragment>
                        );
                      });
                    })()}
                    </tbody>
                  </table>
                </div>
                )}

                {/* MOBILE VIEW: History Cards (mounted only on <md viewports) */}
                {!isDesktopViewport && (
                <div className="space-y-3 p-3">
                  {(() => {
                    let mobileRunningStt = 0;
                    return tasksByRole.map(([roleCode, roleTasks]) => {
                    const tasksByAccountMap = new Map<string, Task[]>();
                    roleTasks.forEach((t) => {
                      const primaryAcc = (t.assigneeAccount || '').trim();
                      let assignedToAnyAccount = false;

                      // 1. Primary assignee (task already belongs strictly to `roleCode` by prefix/role)
                      if (primaryAcc && primaryAcc.toLowerCase() !== 'unassigned') {
                        const primaryUser = users.find((u) => u.account.trim().toLowerCase() === primaryAcc.toLowerCase());
                        const targetPrimaryAcc = primaryUser?.account || primaryAcc;
                        const list = tasksByAccountMap.get(targetPrimaryAcc) || [];
                        if (!list.some((item) => item.id === t.id)) {
                          list.push(t);
                          tasksByAccountMap.set(targetPrimaryAcc, list);
                        }
                        assignedToAnyAccount = true;
                      }

                      // 2. Collab members appear inside THIS task's own role group
                      if (t.supporterAccounts && t.supporterAccounts.length > 0) {
                        t.supporterAccounts.forEach((supAcc) => {
                          const cleanSupAcc = supAcc.trim();
                          if (!cleanSupAcc) return;
                          if (primaryAcc && cleanSupAcc.toLowerCase() === primaryAcc.toLowerCase()) return;
                          const supUser = users.find((u) => u.account.trim().toLowerCase() === cleanSupAcc.toLowerCase());
                          const targetAcc = supUser?.account || cleanSupAcc;
                          const list = tasksByAccountMap.get(targetAcc) || [];
                          if (!list.some((item) => item.id === t.id)) {
                            list.push(t);
                            tasksByAccountMap.set(targetAcc, list);
                          }
                          assignedToAnyAccount = true;
                        });
                      }

                      // 3. Fallback: unassigned task
                      if (!assignedToAnyAccount) {
                        const unassignedKey = '';
                        const list = tasksByAccountMap.get(unassignedKey) || [];
                        if (!list.some((item) => item.id === t.id)) {
                          list.push(t);
                          tasksByAccountMap.set(unassignedKey, list);
                        }
                      }
                    });

                    const accountGroups = Array.from(tasksByAccountMap.entries())
                      .filter(([acc]) =>
                        memberFilter === 'ALL'
                          ? true
                          : acc.trim().toLowerCase() === memberFilter.trim().toLowerCase()
                      )
                      .sort(([accA], [accB]) => {
                        if (!accA) return 1;
                        if (!accB) return -1;
                        const userA = users.find((u) => u.account.trim().toLowerCase() === accA.toLowerCase());
                        const userB = users.find((u) => u.account.trim().toLowerCase() === accB.toLowerCase());
                        const rankA = getUserLevelRank(userA?.role);
                        const rankB = getUserLevelRank(userB?.role);
                        if (rankA !== rankB) return rankA - rankB;
                        return accA.localeCompare(accB, undefined, { sensitivity: 'base' });
                      });

                    if (accountGroups.length === 0) return null;

                    const roleTotalEffort = roundEffortStat(
                      accountGroups.reduce((accTotal, [acc, accTasks]) => {
                        return (
                          accTotal +
                          accTasks.reduce((mTotal, curr) => {
                            if (archivedParentIdsWithSubtasks.has(curr.id)) return mTotal;
                            return (
                              mTotal +
                              (curr.completionPercentage === 0
                                ? 0
                                : getMemberTaskEffort(curr, acc))
                            );
                          }, 0)
                        );
                      }, 0)
                    );

                    const totalRoleTaskCount = accountGroups.reduce((accTotal, [_, accTasks]) => accTotal + accTasks.length, 0);

                    return (
                      <div key={`mobile-hist-${roleCode}`} className="space-y-2.5">
                        <div className="bg-indigo-50/70 dark:bg-indigo-950/60 p-2.5 rounded-xl border border-indigo-100 dark:border-indigo-800 flex items-center justify-between text-xs font-bold text-indigo-900 dark:text-indigo-200">
                          <span>Role: {roleCode} ({totalRoleTaskCount} task)</span>
                          <span className="font-mono text-indigo-600 dark:text-indigo-400">
                            {roleTotalEffort}h
                          </span>
                        </div>

                        <div className="space-y-3">
                          {accountGroups.map(([acc, accTasks]) => (
                            <div key={`mobile-acc-${roleCode}-${acc || 'unassigned'}`} className="space-y-2">
                              {[...accTasks].sort(sortByPriority).map((t) => {
                                mobileRunningStt++;
                                const milestone = milestones.find((m) => m.id === t.milestoneId);
                                const unreadNotes = hasUnreadNote(t);
                                const currentAcc = acc || t.assigneeAccount;
                                const assigneeAward = activeWeekAwardByAccountMap.get(
                                  (currentAcc || '').trim().toLowerCase()
                                );
                                const isTopEffort = Boolean(assigneeAward?.isTopEffort);
                                const { isMissing, isLate: isLateSub } =
                                  getTaskReportStatusInArchive(
                                    t,
                                    activeArchive.weekNumber,
                                    activeArchive.year || 2026,
                                    archivedParentIdsWithSubtasks.has(t.id)
                                  );
                                const bonusLabel = formatAwardBonus(assigneeAward);
                                const effectiveEffort = t.completionPercentage === 0 ? 0 : getMemberTaskEffort(t, currentAcc);
                                const accEffort =
                                  archivedAccumulatedEffortMap.get(t.id) ||
                                  calculateTaskAccumulatedEffort(t, tasks, weeklyArchives, finalizedWeekMeta);
                                const assigneeUser = currentAcc
                                  ? userByAccLowerMap.get(currentAcc.trim().toLowerCase())
                                  : undefined;

                                return (
                                  <div
                                    key={`mobile-${t.id}-${currentAcc}`}
                                    onClick={() => handleTaskClick(t)}
                                    className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl p-3 space-y-2 shadow-2xs cursor-pointer"
                                  >
                                    <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className="text-[10px] font-mono text-slate-400 font-bold bg-slate-100 dark:bg-slate-700 px-1.5 py-0.5 rounded">
                                          #{mobileRunningStt}
                                        </span>
                                        {(() => {
                                          const linkedTicket = getLinkedTicket(t);
                                          const isTicketTask = Boolean(linkedTicket || t.ticketId || (t.title && t.title.startsWith('[REQ-')));
                                          if (!isTicketTask) return null;
                                          return (
                                            <span
                                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 font-bold text-[9px]"
                                              title="Ticket yêu cầu liên team"
                                            >
                                              <TicketIcon className="w-2.5 h-2.5 text-purple-600 shrink-0" />
                                              Ticket yêu cầu
                                            </span>
                                          );
                                        })()}
                                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                          {t.role}
                                        </span>
                                        {t.priority === 'High' && (
                                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-red-100 text-red-700 font-bold text-[9px]">
                                            <Flame className="w-2.5 h-2.5 text-red-500 fill-red-500" />
                                            Ưu tiên cao
                                          </span>
                                        )}
                                      </div>

                                      <span
                                        className={`px-2 py-0.5 rounded-full text-[9px] font-extrabold border ${
                                          t.status === 'Done'
                                            ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                            : t.status === 'In Progress'
                                            ? 'bg-blue-50 text-blue-700 border-blue-300'
                                            : 'bg-slate-100 text-slate-700 border-slate-300'
                                        }`}
                                      >
                                        {t.status}
                                      </span>
                                    </div>

                                    <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100 line-clamp-2">
                                      <FormattedTaskTitle title={t.title} />
                                    </h4>

                                    <div className="flex items-center justify-between text-[11px] pt-1 border-t border-slate-100 dark:border-slate-700/80">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                                          <UserAvatar
                                            user={assigneeUser}
                                            account={currentAcc}
                                            size="xs"
                                            shape="circle"
                                            animate={false}
                                            animateOnHover={false}
                                            animateEmotion={false}
                                          />
                                          <span className={currentAcc ? getUserRoleColorClass(assigneeUser?.role) : 'text-slate-400 italic'}>
                                            {currentAcc || 'Chưa phân công'}
                                          </span>
                                        </div>
                                        {t.supporterAccounts && t.supporterAccounts.length > 0 && (
                                          <TaskSupportersBadge
                                            supporterAccounts={t.supporterAccounts}
                                            users={users}
                                            primaryAssignee={t.assigneeAccount}
                                            currentViewingAccount={acc}
                                            size="xs"
                                            disableAvatarAnimation
                                          />
                                        )}
                                      </div>

                                      <div className="flex items-center gap-2">
                                        <div className="text-right">
                                          <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400">
                                            {effectiveEffort}h
                                          </span>
                                          {accEffort.hasMultiWeekHistory && (
                                            <span className="text-[9.5px] font-bold text-indigo-600 dark:text-indigo-400 font-mono block">
                                              (Tổng: {accEffort.totalEffort}h)
                                            </span>
                                          )}
                                        </div>
                                        <span className="text-slate-400 font-mono">
                                          ({t.completionPercentage}%)
                                        </span>
                                      </div>
                                    </div>

                                    {(isTopEffort || isMissing || isLateSub) && (
                                      <div className="flex items-center gap-1 pt-1 flex-wrap">
                                        {isTopEffort && (
                                          <span className="px-2 py-0.5 bg-emerald-100 text-emerald-700 border border-emerald-300 text-[9px] font-bold rounded-full inline-flex items-center gap-1">
                                            <Award className="w-3 h-3 text-emerald-600" />
                                            <span>
                                              Top {assigneeAward?.topEffortRank || 1}
                                              {bonusLabel ? ` (${bonusLabel})` : ''}
                                            </span>
                                          </span>
                                        )}
                                        {isMissing && (
                                          <span className="px-2 py-0.5 bg-red-100 text-red-700 border border-red-300 text-[9px] font-bold rounded-full inline-flex items-center gap-1">
                                            <AlertTriangle className="w-3 h-3 text-red-500" /> Chưa báo cáo
                                          </span>
                                        )}
                                        {isLateSub && (
                                          <span className="px-2 py-0.5 bg-amber-100 text-amber-800 border border-amber-300 text-[9px] font-bold rounded-full inline-flex items-center gap-1">
                                            <Clock className="w-3 h-3 text-amber-600" /> Báo cáo muộn
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  });
                })()}
                </div>
                )}
              </>
            )}
            </div>
          </div>
        ) : null}
        </div>
      </div>

      {/* Task Discussion Modal */}
      <TaskDiscussionModal
        task={discussingTask}
        isOpen={!!discussingTask}
        onClose={() => setDiscussingTask(null)}
        onOpenFullDetail={(t) => handleTaskClick(t)}
      />

      {/* Task Detail View Modal */}
      {viewingDetailTask && (
        <TaskDetailModal
          task={viewingDetailTask}
          isOpen={!!viewingDetailTask}
          onClose={() => setViewingDetailTask(null)}
          onSelectTask={(t) => setViewingDetailTask(t)}
          initialViewedWeek={activeArchive?.weekNumber}
          initialViewedYear={activeArchive?.year || 2026}
          onEditTask={(t) => {
            setViewingDetailTask(null);
            onOpenTaskModal?.(
              t,
              t.requestedWeekNumber || t.weekNumber,
              t.assignmentRequestedBy || t.assigneeAccount
            );
          }}
        />
      )}

      {/* Ticket Detail Modal */}
      <TicketDetailModal
        ticket={viewingTicket}
        isOpen={!!viewingTicket}
        onClose={() => setViewingTicket(null)}
      />
    </div>
  );
};

export const WorkHistoryView = React.memo(WorkHistoryViewInner);

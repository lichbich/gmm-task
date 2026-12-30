import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useApp } from '../context/AppContext';
import {
  Task,
  TaskStatus,
  Specialization,
  Milestone,
  Ticket,
  User,
  getEffectiveTaskStatus,
  normalizeRoleToken,
  isSpecializationMatchingRole,
  getUserRoleColorClass,
  getUserRoleInSpec,
  getUserLevelRank,
  isUserPM,
  isUserAdminOrPM,
  getTodayDateOnlyString,
  formatDateOnlyDisplay,
  getMemberTaskEffort,
} from '../types/task';
import { WeeklyReportModal } from './WeeklyReportModal';
import { TaskDetailModal } from './TaskDetailModal';
import { TaskDiscussionModal } from './TaskDiscussionModal';
import { TicketDetailModal } from './TicketDetailModal';
import { buildFinalizedWeekMeta, calculateTaskAccumulatedEffort, getTaskForWeekView, roundEffortStat } from '../lib/taskEffortHelper';
import { getEffectiveTaskCode } from '../lib/taskCodeHelper';
import { resolveTaskDisplayRole } from '../lib/taskPrefixHelper';
import {
  Search,
  Plus,
  Edit2,
  AlertTriangle,
  AlertCircle,
  Award,
  Clock,
  UserCheck,
  Globe,
  Lock,
  MessageSquare,
  UserX,
  Users,
  Flag,
  FolderOpen,
  Trash2,
  FileText,
  Flame,
  CalendarPlus,
  SlidersHorizontal,
  RotateCcw,
  X,
  Ticket as TicketIcon,
  Sparkles,
  ShieldCheck,
  ArrowUp,
  CornerDownRight,
  ChevronRight,
  ChevronDown,
  Layers,
  Link2,
  GitPullRequest,
} from 'lucide-react';
import { Dropdown, DropdownOption } from './common/Dropdown';
import { ActionMenu, ActionMenuItem } from './common/ActionMenu';
import { SahoProgressLine, SahoStatusTag } from './common/SahoControls';
import { NextWeekDefineView } from './NextWeekDefineView';
import { UserAvatar } from './common/UserAvatar';
import { sahoToast } from './common/SahoToast';
import { getTaskShareUrl, getTaskMRTemplateText, copyTextToClipboard } from '../lib/taskLinkHelper';
import { RoleUnassignedMembersTag } from './common/RoleUnassignedMembersTag';
import { TaskSupportersBadge } from './common/TaskSupportersBadge';
import { AssignTaskToMemberModal } from './common/AssignTaskToMemberModal';
import { FormattedTaskTitle } from './common/FormattedTaskTitle';
import { stripMarkdownForSearch } from '../lib/textFormattingHelper';
import { getWeekDeadline, getWeekSundayNoon } from './WorkHistoryView';
import { Modal } from './common/Modal';
import { AIWeeklySummaryModal } from './AIWeeklySummaryModal';
import { isAIFeatureEnabled } from '../lib/geminiService';
import { isSubtask, isParentTask, getSubtasksOfParent, calculateParentMetrics } from '../lib/subtaskHelper';
import { readUrlFilterParam, useSyncFilterUrl, subscribeSahoRoutePopState } from '../lib/sahoUrl';
import { usePinnedAccordion } from '../hooks/usePinnedAccordion';

interface WorkScheduleTableProps {
  onOpenTaskModal?: (
    task?: Task,
    defaultWeek?: number,
    defaultAssignee?: string,
    defaultRole?: string,
    initialSubtaskParent?: Task
  ) => void;
  isActive?: boolean;
}

const WorkScheduleTableInner: React.FC<WorkScheduleTableProps> = ({
  onOpenTaskModal,
  isActive = true,
}) => {
  const {
    tasks,
    users,
    milestones,
    currentUser,
    weeklyAwards,
    canReportTask,
    canDeleteTask,
    updateTask,
    deleteTask,
    confirmDialog,
    hasUnreadNote,
    markNoteAsRead,
    roles,
    selectedWeek,
    selectedYear,
    simulatedTime,
    weeklyArchives,
    rollbackWeekArchive,
    tickets,
    isUserAllowedAI,
  } = useApp();

  // Sub-tabs state: URL ?view= -> sessionStorage -> 'MY_TASKS'
  const [subTab, setSubTabState] = useState<'MY_TASKS' | 'ALL_TASKS' | 'DEFINE_NEXT_WEEK'>(() => {
    if (typeof window !== 'undefined') {
      try {
        const urlView = readUrlFilterParam('/work-schedules', 'view');
        if (urlView === 'all') return 'ALL_TASKS';
        if (urlView === 'next') return 'DEFINE_NEXT_WEEK';
        if (urlView === 'mine') return 'MY_TASKS';
        localStorage.removeItem('saho_schedule_subtab');
        const saved = sessionStorage.getItem('saho_schedule_subtab');
        if (saved === 'MY_TASKS' || saved === 'ALL_TASKS' || saved === 'DEFINE_NEXT_WEEK') return saved;
      } catch {}
    }
    return 'MY_TASKS';
  });

  const setSubTab = (newSubTab: 'MY_TASKS' | 'ALL_TASKS' | 'DEFINE_NEXT_WEEK') => {
    setSubTabState(newSubTab);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('saho_schedule_subtab', newSubTab);
      } catch {}
    }
  };

  type WorkScheduleTabFilters = {
    searchQuery: string;
    role: string;
    account: string;
    milestone: string;
    status: string;
  };

  const [tabFilters, setTabFilters] = useState<{
    MY_TASKS: WorkScheduleTabFilters;
    ALL_TASKS: WorkScheduleTabFilters;
  }>(() => {
    const emptyFilters: WorkScheduleTabFilters = {
      searchQuery: '',
      role: 'ALL',
      account: 'ALL',
      milestone: 'ALL',
      status: 'ALL',
    };
    const urlQ = readUrlFilterParam('/work-schedules', 'q') || '';
    const urlRole = readUrlFilterParam('/work-schedules', 'role') || 'ALL';
    const urlMember = readUrlFilterParam('/work-schedules', 'member') || 'ALL';
    const urlMilestone = readUrlFilterParam('/work-schedules', 'milestone') || 'ALL';
    const urlStatus = readUrlFilterParam('/work-schedules', 'status') || 'ALL';

    if (subTab === 'ALL_TASKS') {
      return {
        MY_TASKS: { ...emptyFilters },
        ALL_TASKS: {
          searchQuery: urlQ,
          role: urlRole,
          account: urlMember,
          milestone: urlMilestone,
          status: urlStatus,
        },
      };
    }

    return {
      MY_TASKS: {
        searchQuery: urlQ,
        role: 'ALL',
        account: 'ALL',
        milestone: urlMilestone,
        status: urlStatus,
      },
      ALL_TASKS: { ...emptyFilters },
    };
  });

  const activeFilterTab: 'MY_TASKS' | 'ALL_TASKS' =
    subTab === 'ALL_TASKS' ? 'ALL_TASKS' : 'MY_TASKS';
  const currentFilters = tabFilters[activeFilterTab];

  const searchQuery = currentFilters.searchQuery;
  const selectedRole = activeFilterTab === 'ALL_TASKS' ? currentFilters.role : 'ALL';
  const selectedAccount = activeFilterTab === 'ALL_TASKS' ? currentFilters.account : 'ALL';
  const selectedMilestone = currentFilters.milestone;
  const selectedStatus = currentFilters.status;

  const updateCurrentTabFilters = useCallback(
    (patch: Partial<WorkScheduleTabFilters>) => {
      setTabFilters((prev) => ({
        ...prev,
        [activeFilterTab]: {
          ...prev[activeFilterTab],
          ...patch,
        },
      }));
    },
    [activeFilterTab]
  );

  const setSearchQuery = useCallback(
    (val: string) => updateCurrentTabFilters({ searchQuery: val }),
    [updateCurrentTabFilters]
  );
  const setSelectedRole = useCallback(
    (val: string) =>
      setTabFilters((prev) => ({
        ...prev,
        ALL_TASKS: { ...prev.ALL_TASKS, role: val },
      })),
    []
  );
  const setSelectedAccount = useCallback(
    (val: string) =>
      setTabFilters((prev) => ({
        ...prev,
        ALL_TASKS: { ...prev.ALL_TASKS, account: val },
      })),
    []
  );
  const setSelectedMilestone = useCallback(
    (val: string) => updateCurrentTabFilters({ milestone: val }),
    [updateCurrentTabFilters]
  );
  const setSelectedStatus = useCallback(
    (val: string) => updateCurrentTabFilters({ status: val }),
    [updateCurrentTabFilters]
  );
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);

  // Sync active filters to /work-schedules URL query string
  useSyncFilterUrl(
    isActive,
    '/work-schedules',
    {
      view:
        subTab === 'ALL_TASKS'
          ? 'all'
          : subTab === 'DEFINE_NEXT_WEEK'
          ? 'next'
          : undefined,
      role: subTab === 'ALL_TASKS' && selectedRole !== 'ALL' ? selectedRole : undefined,
      member: subTab === 'ALL_TASKS' && selectedAccount !== 'ALL' ? selectedAccount : undefined,
      milestone: selectedMilestone !== 'ALL' ? selectedMilestone : undefined,
      status: selectedStatus !== 'ALL' ? selectedStatus : undefined,
      q: searchQuery.trim() || undefined,
    },
    { debounceKeys: ['q'], debounceMs: 300 }
  );

  const [reportingTask, setReportingTask] = useState<Task | null>(null);
  const [viewingDetailTask, setViewingDetailTask] = useState<Task | null>(null);
  const [viewingTicket, setViewingTicket] = useState<Ticket | null>(null);
  const [discussingTask, setDiscussingTask] = useState<Task | null>(null);
  const [collapsedParentIds, setCollapsedParentIds] = useState<Set<string>>(new Set());
  const { bottomCushion: accordionBottomCushion, prepareToggle: prepareAccordionToggle } = usePinnedAccordion();

  const handleCopyTaskShare = async (task: Task, type: 'link' | 'mr') => {
    const effectiveCode =
      (task.code && task.code.trim()) ||
      getEffectiveTaskCode(task, tasks, milestones, roles) ||
      task.id.replace(/^tsk-/, '');
    const taskWithCode = { ...task, code: effectiveCode };
    const textToCopy =
      type === 'link' ? getTaskShareUrl(taskWithCode) : getTaskMRTemplateText(taskWithCode);
    const ok = await copyTextToClipboard(textToCopy);
    if (ok) {
      sahoToast.success(
        type === 'link' ? 'Đã sao chép link task' : 'Đã sao chép mẫu MR',
        type === 'link'
          ? 'Sẵn sàng dán vào Telegram, Zalo hoặc tài liệu.'
          : 'Mẫu Merge Request đã được lưu vào clipboard.'
      );
    } else {
      sahoToast.error('Không thể sao chép vào clipboard');
    }
  };

  const buildTaskActionMenuItems = (
    task: Task,
    isParentRow: boolean,
    isNestedSubtask?: boolean
  ): ActionMenuItem[] => {
    const canManage =
      currentUser?.role === 'Leader' ||
      currentUser?.role === 'Advisor' ||
      isUserAdminOrPM(currentUser);
    const canDel = canManage || canDeleteTask(task);

    const items: ActionMenuItem[] = [
      {
        key: 'share-link',
        label: 'Chia sẻ link task',
        icon: <Link2 className="w-3.5 h-3.5 text-[#1890FF]" />,
        onClick: () => handleCopyTaskShare(task, 'link'),
      },
      {
        key: 'copy-mr',
        label: 'Copy mẫu MR',
        icon: <GitPullRequest className="w-3.5 h-3.5 text-[#838899]" />,
        onClick: () => handleCopyTaskShare(task, 'mr'),
      },
    ];

    if (canManage && isParentRow && !isNestedSubtask) {
      items.push({
        key: 'add-subtask',
        label: 'Tạo subtask mới',
        icon: <CornerDownRight className="w-3.5 h-3.5 text-[#838899]" />,
        dataTour: 'quick-add-subtask-btn',
        onClick: () =>
          onOpenTaskModal?.(undefined, task.weekNumber || selectedWeek, undefined, task.role, task),
      });
    }

    if (canManage) {
      items.push({
        key: 'edit',
        label: 'Chỉnh sửa task',
        icon: <Edit2 className="w-3.5 h-3.5 text-[#838899]" />,
        onClick: () => onOpenTaskModal?.(task),
      });
    }

    if (canDel) {
      items.push({
        key: 'delete',
        label: 'Chuyển vào thùng rác',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        dividerBefore: true,
        onClick: () => {
          confirmDialog({
            title: 'Chuyển đầu việc vào Thùng rác',
            message: `Bạn có chắc chắn muốn chuyển đầu việc "${task.title}" vào Thùng rác? Đầu việc sẽ được lưu trong 30 ngày và có thể khôi phục bất cứ lúc nào.`,
            confirmText: 'Chuyển vào thùng rác',
            type: 'danger',
            onConfirm: () => deleteTask(task.id),
          });
        },
      });
    }

    return items;
  };

  const toggleParentCollapse = (collapseKey: string) => {
    const isCurrentlyCollapsed = collapsedParentIds.has(collapseKey);
    const willCollapse = !isCurrentlyCollapsed;

    // Measure total pixel height of subtask rows belonging to this Main task so bottom cushion pins the Main task in place
    let subtreeHeight = 0;
    if (typeof document !== 'undefined') {
      const safeKey =
        typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
          ? CSS.escape(collapseKey)
          : collapseKey.replace(/"/g, '\\"');
      const nodes = document.querySelectorAll<HTMLElement>(`[data-subtask-of="${safeKey}"]`);
      nodes.forEach((node) => {
        if (willCollapse) {
          subtreeHeight += node.getBoundingClientRect().height;
        } else {
          const inner = node.querySelector<HTMLElement>('[data-subtask-inner]');
          subtreeHeight += inner ? inner.scrollHeight : 64;
        }
      });
    }
    prepareAccordionToggle(willCollapse, subtreeHeight || 120);

    setCollapsedParentIds((prev) => {
      const next = new Set(prev);
      if (next.has(collapseKey)) {
        next.delete(collapseKey);
      } else {
        next.add(collapseKey);
      }
      return next;
    });
  };

  const [assigningMember, setAssigningMember] = useState<{
    user: User;
    roleCode: string;
    roleLabel: string;
    unassignedTasks: Task[];
  } | null>(null);

  // Check if a user belongs to a specific role/specialization (Admins are excluded from unassigned member alerts)
  const isUserInRoleGroup = useCallback((u: User, roleCode: string): boolean => {
    if (!u || u.disabled || u.status === 'disabled') return false;
    // Admins are system administrators, excluded from unassigned member alerts
    if (u.role === 'Admin') return false;
    if (!roleCode || roleCode === 'ALL') return true;

    // Check specializations with exact normalized matching
    const hasSpec = (u.specializations || []).some((spec) => {
      return isSpecializationMatchingRole(spec, roleCode);
    });
    return hasSpec;
  }, []);

  // Check if currentUser has permission to manage/assign tasks for a role
  const canManageRoleGroup = useCallback(
    (roleCode: string): boolean => {
      if (!currentUser) return false;
      if (currentUser.role === 'Admin' || isUserPM(currentUser)) return true;
      if (currentUser.role === 'Leader' || currentUser.role === 'Advisor') {
        if (!currentUser.specializations || currentUser.specializations.length === 0) return true;
        return currentUser.specializations.some((spec) => {
          return isSpecializationMatchingRole(spec, roleCode);
        });
      }
      return false;
    },
    [currentUser]
  );

  // Pre-indexed lookup maps for O(1) instantaneous access across all rows and cards
  const subtasksByParentIdMap = useMemo(() => {
    const map = new Map<string, Task[]>();
    tasks.forEach((t) => {
      if (t.subtaskParentId) {
        const list = map.get(t.subtaskParentId) || [];
        list.push(t);
        map.set(t.subtaskParentId, list);
      }
    });
    return map;
  }, [tasks]);

  const parentMetricsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof calculateParentMetrics>>();
    tasks.forEach((t) => {
      const subtasks = subtasksByParentIdMap.get(t.id);
      if (subtasks && subtasks.length > 0) {
        map.set(t.id, calculateParentMetrics(t, subtasks));
      }
    });
    return map;
  }, [tasks, subtasksByParentIdMap]);

  const userByAccountMap = useMemo(() => {
    const map = new Map<string, User>();
    users.forEach((u) => {
      if (u.account) {
        map.set(u.account.trim().toLowerCase(), u);
      }
    });
    return map;
  }, [users]);

  const milestoneByIdMap = useMemo(() => {
    const map = new Map<string, Milestone>();
    milestones.forEach((m) => {
      map.set(m.id, m);
    });
    return map;
  }, [milestones]);

  const ticketLookup = useMemo(() => {
    const byId = new Map<string, Ticket>();
    const byTaskId = new Map<string, Ticket>();
    tickets.forEach((tk) => {
      byId.set(tk.id, tk);
      if (tk.createdTaskId) byTaskId.set(tk.createdTaskId, tk);
    });
    return { byId, byTaskId };
  }, [tickets]);

  const finalizedWeekMeta = useMemo(
    () => buildFinalizedWeekMeta(weeklyArchives),
    [weeklyArchives]
  );

  const accumulatedEffortMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof calculateTaskAccumulatedEffort>>();
    tasks.forEach((t) => {
      map.set(t.id, calculateTaskAccumulatedEffort(t, tasks, weeklyArchives, finalizedWeekMeta));
    });
    return map;
  }, [tasks, weeklyArchives, finalizedWeekMeta]);

  // Precompute unassigned members and unassigned tasks for all roles in selectedWeek & selectedYear
  const roleUnassignedDataMap = useMemo(() => {
    const map = new Map<string, { unassignedMembers: User[]; unassignedTasks: Task[] }>();
    const weekTasks = tasks
      .map((t) => getTaskForWeekView(t, selectedWeek, selectedYear))
      .filter((t): t is Task => Boolean(t));
    const busyAccountsSet = new Set<string>();
    weekTasks.forEach((t) => {
      if (t.assigneeAccount) {
        busyAccountsSet.add(t.assigneeAccount.trim().toLowerCase());
      }
      if (t.supporterAccounts) {
        t.supporterAccounts.forEach((s) => busyAccountsSet.add(s.trim().toLowerCase()));
      }
    });

    roles.forEach((r) => {
      const roleCode = r.code;
      const roleMembers = users.filter((u) => u.role !== 'Admin' && isUserInRoleGroup(u, roleCode));
      const unassignedMembers = roleMembers.filter((u) => !busyAccountsSet.has(u.account.trim().toLowerCase()));

      const unassignedTasks = tasks.filter((t) => {
        const isRoleMatch = isSpecializationMatchingRole(t.role, roleCode);
        const isUnassigned = !t.assigneeAccount || t.assigneeAccount.trim() === '';
        if (!isRoleMatch || !isUnassigned) return false;
        return !t.weekNumber || t.weekNumber <= selectedWeek;
      });

      map.set(roleCode, { unassignedMembers, unassignedTasks });
    });

    return map;
  }, [roles, users, tasks, selectedWeek, selectedYear, isUserInRoleGroup]);

  const getRoleUnassignedData = useCallback(
    (roleCode: string) => {
      return roleUnassignedDataMap.get(roleCode) || { unassignedMembers: [], unassignedTasks: [] };
    },
    [roleUnassignedDataMap]
  );

  const getLinkedTicket = useCallback(
    (t: Task): Ticket | undefined => {
      if (t.ticketId) {
        const found = ticketLookup.byId.get(t.ticketId);
        if (found) return found;
      }
      const foundByTaskId = ticketLookup.byTaskId.get(t.id);
      if (foundByTaskId) return foundByTaskId;

      if (t.title && t.title.includes('[')) {
        return tickets.find(
          (tk) =>
            (tk.code && (t.title.includes(`[${tk.code}]`) || t.title.includes(tk.code))) ||
            (t.ticketId && tk.id === t.ticketId)
        );
      }
      return undefined;
    },
    [tickets, ticketLookup]
  );

  const handleTaskClick = (t: Task) => {
    if (t.notes) markNoteAsRead(t.id, t.notes);

    // Check if task originates from a Ticket
    const linkedTicket = getLinkedTicket(t);

    if (linkedTicket) {
      setViewingTicket(linkedTicket);
    } else {
      setViewingDetailTask(t);
    }
  };

  const currentTimeMs = new Date(simulatedTime || Date.now()).getTime();
  const isSunday = new Date(currentTimeMs).getDay() === 0;
  const selectedWeekSundayNoonMs = useMemo(
    () => getWeekSundayNoon(selectedWeek, selectedYear).getTime(),
    [selectedWeek, selectedYear]
  );
  const selectedWeekDeadlineMs = useMemo(
    () => getWeekDeadline(selectedWeek, selectedYear).getTime(),
    [selectedWeek, selectedYear]
  );
  // Show "Đã báo cáo / Chưa báo cáo" in the Status column on Sunday once the report window opens (same trigger as Báo cáo feature)
  const isReportColumnMode = currentTimeMs >= selectedWeekSundayNoonMs;
  const isPastSelectedWeekDeadline = currentTimeMs > selectedWeekDeadlineMs;

  const isTaskReportedInWeek = useCallback(
    (t: Task): boolean => {
      const parentMetrics = parentMetricsMap.get(t.id) || null;
      const effStatus = parentMetrics ? parentMetrics.status : getEffectiveTaskStatus(t);
      const displayPct = parentMetrics
        ? parentMetrics.completionPercentage
        : (t.completionPercentage ?? 0);
      const isTaskDone = effStatus === 'Done' || t.status === 'Done' || displayPct >= 100;
      const sundayNoon = getWeekSundayNoon(t.weekNumber || selectedWeek, t.year || selectedYear);
      return (
        isTaskDone ||
        (!!t.lastSubmittedAt &&
          new Date(t.lastSubmittedAt).getTime() >= sundayNoon.getTime())
      );
    },
    [parentMetricsMap, selectedWeek, selectedYear]
  );

  // Force default 'MY_TASKS' on component mount or if not Sunday
  useEffect(() => {
    if (!isSunday && subTab === 'DEFINE_NEXT_WEEK') {
      setSubTab('MY_TASKS');
    }
  }, [isSunday, subTab]);

  // If user switches to a non-report week while filtering by REPORTED / UNREPORTED, reset status filter
  useEffect(() => {
    if (!isReportColumnMode && (selectedStatus === 'REPORTED' || selectedStatus === 'UNREPORTED')) {
      setSelectedStatus('ALL');
    }
  }, [isReportColumnMode, selectedStatus, setSelectedStatus]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (subTab === 'ALL_TASKS' && selectedRole !== 'ALL') count++;
    if (selectedMilestone !== 'ALL') count++;
    if (selectedStatus !== 'ALL') count++;
    if (subTab === 'ALL_TASKS' && selectedAccount !== 'ALL') count++;
    return count;
  }, [selectedRole, selectedMilestone, selectedStatus, selectedAccount, subTab]);

  const handleResetFilters = () => {
    setTabFilters((prev) => ({
      ...prev,
      [activeFilterTab]: {
        ...prev[activeFilterTab],
        role: 'ALL',
        account: 'ALL',
        milestone: 'ALL',
        status: 'ALL',
      },
    }));
  };

  const handleRoleChange = (roleCode: string) => {
    setTabFilters((prev) => ({
      ...prev,
      ALL_TASKS: {
        ...prev.ALL_TASKS,
        role: roleCode,
        account: 'ALL',
        milestone: 'ALL',
      },
    }));
  };

  const isMemberInRole = useCallback(
    (u: any, roleCode: string): boolean => {
      if (!u || u.disabled || u.status === 'disabled') return false;
      if (!roleCode || roleCode === 'ALL') return true;

      // 1. Check specializations match with normalized role
      const hasSpecMatch = (u.specializations || []).some((spec: string) => {
        return isSpecializationMatchingRole(spec, roleCode);
      });
      if (hasSpecMatch) return true;

      // 2. Check if user has any tasks assigned under this role (as assignee or supporter)
      const hasTaskInRole = tasks.some(
        (t) =>
          isSpecializationMatchingRole(t.role, roleCode) &&
          (t.assigneeAccount?.toLowerCase() === u.account.toLowerCase() ||
            (t.supporterAccounts && t.supporterAccounts.some((s) => s.toLowerCase() === u.account.toLowerCase())))
      );
      if (hasTaskInRole) return true;

      return false;
    },
    [tasks]
  );

  const isMilestoneInRole = useCallback(
    (m: Milestone, roleCode: string): boolean => {
      if (!roleCode || roleCode === 'ALL') return true;

      // 1. Check if milestone role matches
      if (m.role) {
        if (m.role.toLowerCase() === 'all' || isSpecializationMatchingRole(m.role, roleCode)) {
          return true;
        }
      }

      // 2. Check if any task in this milestone has the target role
      const hasTaskInRole = tasks.some(
        (t) => t.milestoneId === m.id && isSpecializationMatchingRole(t.role, roleCode)
      );
      if (hasTaskInRole) return true;

      return false;
    },
    [tasks]
  );

  // Dynamic role rank based on Admin configured order in AppContext (roles array is already sorted by order)
  const getRoleOrderRank = useCallback(
    (roleCode?: string): number => {
      if (!roleCode) return 999;
      const rNorm = roleCode.trim().toLowerCase();
      const idx = roles.findIndex(
        (r) =>
          r.code.toLowerCase() === rNorm ||
          isSpecializationMatchingRole(r.code, roleCode)
      );
      if (idx !== -1) {
        return typeof roles[idx].order === 'number' ? (roles[idx].order as number) : idx + 1;
      }
      return 999;
    },
    [roles]
  );

  const roleOptions: DropdownOption[] = useMemo(() => {
    const sortedRoles = [...roles].sort((a, b) => {
      const orderA = typeof a.order === 'number' ? a.order : 999;
      const orderB = typeof b.order === 'number' ? b.order : 999;
      return orderA - orderB;
    });

    return [
      { value: 'ALL', label: 'Tất cả Role' },
      ...sortedRoles.map((r) => ({
        value: r.code,
        label: r.name && r.name.toLowerCase() !== r.code.toLowerCase() ? `${r.code} (${r.name})` : r.code,
      })),
    ];
  }, [roles]);

  const accountOptions: DropdownOption[] = useMemo(
    () => [
      { value: 'ALL', label: 'Tất cả Thành Viên (Account)' },
      ...users
        .filter((u) => isMemberInRole(u, selectedRole))
        .map((u) => ({
          value: u.account,
          label: `${u.name} (${u.account})`,
          subLabel: `${u.role} • ${u.specializations?.join(', ') || ''}`,
        })),
    ],
    [users, selectedRole, isMemberInRole]
  );

  const milestoneOptions: DropdownOption[] = useMemo(
    () => [
      { value: 'ALL', label: 'Tất cả Milestone' },
      { value: 'NO_MILESTONE', label: '📌 Task Ngoài Milestone (Chưa gán)' },
      ...milestones
        .filter((m) => (subTab === 'ALL_TASKS' ? isMilestoneInRole(m, selectedRole) : true))
        .map((m) => ({
          value: m.id,
          label: `🚩 ${m.title}`,
        })),
    ],
    [milestones, selectedRole, isMilestoneInRole, subTab]
  );

  const statusOptions: DropdownOption[] = useMemo(() => {
    if (isReportColumnMode) {
      return [
        { value: 'ALL', label: 'Tất cả Trạng Thái' },
        { value: 'REPORTED', label: 'Đã báo cáo' },
        { value: 'UNREPORTED', label: 'Chưa báo cáo' },
        { value: 'To do', label: 'To do (Cần làm)' },
        { value: 'In Progress', label: 'In Progress (Đang làm)' },
        { value: 'Done', label: 'Done (Đã hoàn thành)' },
      ];
    }
    return [
      { value: 'ALL', label: 'Tất cả Trạng Thái' },
      { value: 'To do', label: 'To do (Cần làm)' },
      { value: 'In Progress', label: 'In Progress (Đang làm)' },
      { value: 'Done', label: 'Done (Đã hoàn thành)' },
    ];
  }, [isReportColumnMode]);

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

  // Filter & Sort Tasks by Priority (High -> Medium -> Low)
  const filteredTasks = useMemo(() => {
    return tasks
      .map((t) => getTaskForWeekView(t, selectedWeek, selectedYear))
      .filter((t): t is Task => Boolean(t))
      .filter((t) => {
        if (t.year && t.year !== selectedYear) {
          return false;
        }

        // Sub-tab filter: My Tasks default (includes primary assignee and supporters)
        if (subTab === 'MY_TASKS') {
          if (!currentUser) return false;
          const userAcc = currentUser.account.toLowerCase();
          const isAssignee = Boolean(t.assigneeAccount && t.assigneeAccount.toLowerCase() === userAcc);
          const isSupporter = Boolean(t.supporterAccounts && t.supporterAccounts.some((s) => s.toLowerCase() === userAcc));
          if (!isAssignee && !isSupporter) {
            return false;
          }
        }

        // Sub-tab filter: All Tasks only shows assigned tasks (tasks with an assignee or supporters)
        if (subTab === 'ALL_TASKS') {
          const acc = (t.assigneeAccount || '').trim();
          const hasSupporters = Boolean(t.supporterAccounts && t.supporterAccounts.length > 0);
          if ((!acc || acc.toLowerCase() === 'unassigned') && !hasSupporters) {
            return false;
          }
        }

        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          const taskCode = (t.code || getEffectiveTaskCode(t, tasks, milestones, roles) || '').toLowerCase();
          const taskTitle = stripMarkdownForSearch(t.title || '').toLowerCase();
          const matchTitle = taskTitle.includes(q);
          const matchCode = taskCode.includes(q);

          // Subtasks check: nếu task cha có subtask khớp mã hoặc tên
          const subtasks = subtasksByParentIdMap.get(t.id) || [];
          const matchSubtask = subtasks.some((st) => {
            const stCode = (st.code || getEffectiveTaskCode(st, tasks, milestones, roles) || '').toLowerCase();
            const stTitle = stripMarkdownForSearch(st.title || '').toLowerCase();
            return stCode.includes(q) || stTitle.includes(q);
          });

          if (!matchTitle && !matchCode && !matchSubtask) return false;
        }
        if (subTab === 'ALL_TASKS' && selectedRole !== 'ALL') {
          const taskCanonicalRole = resolveTaskDisplayRole(t.title, t.role, roles);
          if (!isSpecializationMatchingRole(taskCanonicalRole, selectedRole)) return false;
        }
        if (subTab === 'ALL_TASKS' && selectedAccount !== 'ALL') {
          const accLower = selectedAccount.toLowerCase();
          const isAssignee = Boolean(t.assigneeAccount && t.assigneeAccount.toLowerCase() === accLower);
          const isSupporter = Boolean(t.supporterAccounts && t.supporterAccounts.some((s) => s.toLowerCase() === accLower));
          if (!isAssignee && !isSupporter) return false;
        }
        if (selectedMilestone === 'NO_MILESTONE') {
          if (t.milestoneId && milestones.some((m) => m.id === t.milestoneId)) return false;
        } else if (selectedMilestone !== 'ALL') {
          if (t.milestoneId !== selectedMilestone) return false;
        }
        if (isReportColumnMode && selectedStatus === 'REPORTED') {
          const subs = subtasksByParentIdMap.get(t.id) || [];
          if (subs.length > 0 || t.isParentTask) {
            if (subs.length === 0 || !subs.some((st) => isTaskReportedInWeek(st))) return false;
          } else if (!isTaskReportedInWeek(t)) {
            return false;
          }
        } else if (isReportColumnMode && selectedStatus === 'UNREPORTED') {
          const subs = subtasksByParentIdMap.get(t.id) || [];
          if (subs.length > 0 || t.isParentTask) {
            if (subs.length === 0 || !subs.some((st) => !isTaskReportedInWeek(st))) return false;
          } else if (isTaskReportedInWeek(t)) {
            return false;
          }
        } else if (selectedStatus !== 'ALL') {
          const effStatus = getEffectiveTaskStatus(t);
          if (effStatus !== selectedStatus) return false;
        }
        return true;
      })
      .sort(sortByPriority);
  }, [tasks, selectedWeek, selectedYear, subTab, currentUser, searchQuery, selectedRole, selectedAccount, selectedMilestone, selectedStatus, milestones, users, roles, subtasksByParentIdMap, isReportColumnMode, isTaskReportedInWeek]);

  const ROLE_ORDER: Specialization[] = useMemo(() => {
    const sortedRoles = [...roles].sort((a, b) => {
      const orderA = typeof a.order === 'number' ? a.order : 999;
      const orderB = typeof b.order === 'number' ? b.order : 999;
      return orderA - orderB;
    });
    return sortedRoles.map((r) => r.code);
  }, [roles]);

  const getRoleConfig = (roleCode: string) => {
    const rObj = roles.find((r) => r.code.toLowerCase() === roleCode.toLowerCase());
    const color = rObj?.color || (roleCode.toLowerCase() === 'designer' || roleCode.toLowerCase() === 'design' ? 'amber' : roleCode.toLowerCase() === 'devops' ? 'cyan' : roleCode.toLowerCase() === 'ai' ? 'slate' : roleCode.toLowerCase() === 'po' ? 'purple' : 'indigo');

    // Chuẩn hóa và làm sạch tên chuyên môn, loại bỏ việc lặp lại mã role (ví dụ "BA (BA)" -> "Business Analyst (Nghiệp vụ)")
    const getCleanRoleDisplayName = (code: string, rawName?: string): string => {
      const uCode = code.toUpperCase();
      if (!rawName || rawName.trim().toLowerCase() === code.trim().toLowerCase() || rawName.trim().toLowerCase() === `${code.toLowerCase()} (${code.toLowerCase()})`) {
        if (uCode === 'BA') return 'Business Analyst (Nghiệp vụ)';
        if (uCode === 'FE' || uCode === 'FRONTEND') return 'Front-End Development';
        if (uCode === 'BE' || uCode === 'BACKEND') return 'Back-End Development';
        if (uCode === 'QA' || uCode === 'QC') return 'Quality Assurance (Kiểm thử)';
        if (uCode === 'SA') return 'System Architecture (Kiến trúc)';
        if (uCode === 'DEVOPS') return 'DevOps & Infrastructure';
        if (uCode === 'AI') return 'AI & Machine Learning';
        if (uCode === 'PO') return 'Product Owner';
        if (code.toLowerCase() === 'design' || code.toLowerCase() === 'designer') return 'UI/UX Design (Thiết kế)';
        return `Team ${code}`;
      }
      // Loại bỏ phần mã thừa trong ngoặc như "(FE)", "(BE)", "(BA)", "(QA)" nếu có
      let clean = rawName.replace(new RegExp(`\\s*\\(${code}\\)`, 'gi'), '').trim();
      return clean || rawName;
    };

    const cleanName = getCleanRoleDisplayName(roleCode, rObj?.name);
    const desktopLabel = cleanName;
    const mobileLabel = cleanName.replace(/\s*\([^)]*\)/gi, '').trim() || roleCode;

    const colorClasses: Record<string, { bg: string; text: string; badgeBg: string; border: string }> = {
      purple: {
        bg: 'bg-purple-50/95 dark:bg-purple-950/90',
        text: 'text-purple-900 dark:text-purple-200',
        badgeBg: 'bg-purple-100 text-purple-700 border-purple-300 dark:bg-purple-900/60 dark:text-purple-300 dark:border-purple-700',
        border: 'border-purple-200/80 dark:border-purple-900/40',
      },
      amber: {
        bg: 'bg-amber-50/95 dark:bg-amber-950/90',
        text: 'text-amber-900 dark:text-amber-200',
        badgeBg: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-900/60 dark:text-amber-300 dark:border-amber-700',
        border: 'border-amber-200/80 dark:border-amber-900/40',
      },
      blue: {
        bg: 'bg-blue-50/95 dark:bg-blue-950/90',
        text: 'text-blue-900 dark:text-blue-200',
        badgeBg: 'bg-blue-100 text-blue-700 border-blue-300 dark:bg-blue-900/60 dark:text-blue-300 dark:border-blue-700',
        border: 'border-blue-200/80 dark:border-blue-900/40',
      },
      emerald: {
        bg: 'bg-emerald-50/95 dark:bg-emerald-950/90',
        text: 'text-emerald-900 dark:text-emerald-200',
        badgeBg: 'bg-emerald-100 text-emerald-700 border-emerald-300 dark:bg-emerald-900/60 dark:text-emerald-300 dark:border-emerald-700',
        border: 'border-emerald-200/80 dark:border-emerald-900/40',
      },
      rose: {
        bg: 'bg-rose-50/95 dark:bg-rose-950/90',
        text: 'text-rose-900 dark:text-rose-200',
        badgeBg: 'bg-rose-100 text-rose-700 border-rose-300 dark:bg-rose-900/60 dark:text-rose-300 dark:border-rose-700',
        border: 'border-rose-200/80 dark:border-rose-900/40',
      },
      indigo: {
        bg: 'bg-[rgba(24,144,255,0.06)] dark:bg-sky-950/90',
        text: 'text-[#096DD9] dark:text-sky-200',
        badgeBg: 'bg-[rgba(24,144,255,0.14)] text-[#1890FF] border-[#1890FF]/30 dark:bg-sky-900/60 dark:text-sky-300 dark:border-sky-700',
        border: 'border-[#1890FF]/20 dark:border-sky-900/40',
      },
      cyan: {
        bg: 'bg-cyan-50/95 dark:bg-cyan-950/90',
        text: 'text-cyan-900 dark:text-cyan-200',
        badgeBg: 'bg-cyan-100 text-cyan-700 border-cyan-300 dark:bg-cyan-900/60 dark:text-cyan-300 dark:border-cyan-700',
        border: 'border-cyan-200/80 dark:border-cyan-900/40',
      },
      slate: {
        bg: 'bg-slate-100/95 dark:bg-slate-900/90',
        text: 'text-slate-900 dark:text-slate-100',
        badgeBg: 'bg-slate-200 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
        border: 'border-slate-300/80 dark:border-slate-800',
      },
    };

    return {
      label: desktopLabel,
      mobileLabel,
      ...(colorClasses[color] || colorClasses.indigo),
    };
  };

  // Group tasks by role in standard engineering lifecycle order for "ALL_TASKS"
  const groupedTasksByRole = useMemo(() => {
    const groups: { role: string; tasks: Task[] }[] = [];
    const roleMap = new Map<string, Task[]>();

    ROLE_ORDER.forEach((r) => roleMap.set(r, []));

    const findMatchingRoleKey = (roleCode: string): string => {
      if (roleMap.has(roleCode)) return roleCode;
      for (const k of roleMap.keys()) {
        if (isSpecializationMatchingRole(k, roleCode)) {
          return k;
        }
      }
      return roleCode;
    };

    filteredTasks.forEach((t) => {
      // Strictly place every task under the role matching its title prefix / task role
      // so tasks prefixed "FE | ..." NEVER spill into another team's row (e.g. OPS)
      // even when a collaborator holds multiple specializations.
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

    roleMap.forEach((tasksInRole, role) => {
      if (tasksInRole.length > 0) {
        groups.push({ role, tasks: [...tasksInRole].sort(sortByPriority) });
      }
    });

    groups.sort((a, b) => {
      const rankA = getRoleOrderRank(a.role);
      const rankB = getRoleOrderRank(b.role);
      return rankA - rankB;
    });

    return groups;
  }, [filteredTasks, ROLE_ORDER, roles, getRoleOrderRank]);

  const [activeRoleInView, setActiveRoleInView] = useState<string>('');
  const [showFloatingRoleBar, setShowFloatingRoleBar] = useState<boolean>(false);
  const [isAIWeeklySummaryOpen, setIsAIWeeklySummaryOpen] = useState<boolean>(false);

  useEffect(() => {
    return subscribeSahoRoutePopState(({ parsed, handledInPlace }) => {
      if (!handledInPlace && parsed.modal?.kind === 'ai-summary') {
        setIsAIWeeklySummaryOpen(true);
      }
    });
  }, []);
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const isProgrammaticScrollRef = useRef<boolean>(false);
  const scrollTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Progressive rendering state: initial 2 role groups or 25 my-tasks for instant initial mount
  const [visibleRoleCount, setVisibleRoleCount] = useState<number>(2);
  const [visibleMyTasksCount, setVisibleMyTasksCount] = useState<number>(25);
  const sentinelRef = useRef<HTMLDivElement>(null);

  // Responsive device rendering detection to prevent double DOM mount (Desktop table + Mobile cards)
  const [deviceType, setDeviceType] = useState<'desktop' | 'mobile' | 'all'>('all');

  useEffect(() => {
    const updateDevice = () => {
      setDeviceType(window.innerWidth >= 768 ? 'desktop' : 'mobile');
    };
    updateDevice();
    window.addEventListener('resize', updateDevice);
    return () => window.removeEventListener('resize', updateDevice);
  }, []);

  useEffect(() => {
    return () => {
      if (scrollTimeoutRef.current) {
        clearTimeout(scrollTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (subTab !== 'ALL_TASKS' || groupedTasksByRole.length === 0) {
      setShowFloatingRoleBar(false);
      return;
    }

    const handleScroll = () => {
      const container = tableContainerRef.current;
      if (!container) return;

      const isDesktop = window.innerWidth >= 768;
      const topOffset = isDesktop ? 116 : 104;
      const containerRect = container.getBoundingClientRect();

      // Show floating bar when scrolling through the table area
      const isInTableArea = containerRect.top <= 70 && containerRect.bottom >= topOffset + 100;
      setShowFloatingRoleBar(isInTableArea);

      // When smooth scrolling programmatically to a selected role, skip updating intermediate active roles to prevent flickering
      if (isProgrammaticScrollRef.current) return;

      if (isInTableArea) {
        let currentActive = groupedTasksByRole[0]?.role || '';
        for (const group of groupedTasksByRole) {
          const id = isDesktop ? `role-section-${group.role}` : `mobile-role-section-${group.role}`;
          const el = document.getElementById(id);
          if (el) {
            const rect = el.getBoundingClientRect();
            if (rect.top <= topOffset + 35) {
              currentActive = group.role;
            }
          }
        }
        setActiveRoleInView((prev) => (prev !== currentActive ? currentActive : prev));
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll, { passive: true });
    handleScroll();

    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
    };
  }, [subTab, groupedTasksByRole]);

  const scrollToRole = useCallback((roleCode: string) => {
    setVisibleRoleCount(9999);
    setTimeout(() => {
      const isDesktop = window.innerWidth >= 768;
      const id = isDesktop ? `role-section-${roleCode}` : `mobile-role-section-${roleCode}`;
      const el = document.getElementById(id);
      if (el) {
        const topOffset = isDesktop ? 120 : 110;
        const elementPosition = el.getBoundingClientRect().top + window.scrollY;
        const offsetPosition = Math.max(0, elementPosition - topOffset);

        // Lock scroll spy updates during smooth scroll
        isProgrammaticScrollRef.current = true;
        setActiveRoleInView(roleCode);

        if (scrollTimeoutRef.current) {
          clearTimeout(scrollTimeoutRef.current);
        }

        window.scrollTo({
          top: offsetPosition,
          behavior: 'smooth',
        });

        // Release lock once smooth scrolling completes
        scrollTimeoutRef.current = setTimeout(() => {
          isProgrammaticScrollRef.current = false;
        }, 650);
      }
    }, 40);
  }, []);

  const { totalEstimatedEffort, totalActualEffort } = useMemo(() => {
    const parentIdsInFiltered = new Set<string>();
    filteredTasks.forEach((st) => {
      if (st.subtaskParentId) parentIdsInFiltered.add(st.subtaskParentId);
    });
    let estSum = 0;
    let actSum = 0;
    const myAccLower = currentUser?.account?.toLowerCase() || '';
    const isMyTasks = subTab === 'MY_TASKS' && Boolean(myAccLower);

    filteredTasks.forEach((t) => {
      if (parentIdsInFiltered.has(t.id)) return;
      if (isMyTasks) {
        const isPrimary = t.assigneeAccount?.toLowerCase() === myAccLower;
        estSum += isPrimary ? t.estimatedEffort || 0 : getMemberTaskEffort(t, currentUser!.account);
        actSum += getMemberTaskEffort(t, currentUser!.account);
      } else {
        estSum += t.estimatedEffort || 0;
        actSum += t.actualEffort || 0;
      }
    });

    return {
      totalEstimatedEffort: roundEffortStat(estSum),
      totalActualEffort: roundEffortStat(actSum),
    };
  }, [filteredTasks, subTab, currentUser]);

  // Single-source precomputed data for Desktop Table, Mobile Cards, and STT numbering
  const preparedScheduleData = useMemo(() => {
    const map = new Map<string, number>();
    let count = 0;

    if (subTab === 'ALL_TASKS') {
      const preparedGroups = groupedTasksByRole.map((group) => {
        const cfg = getRoleConfig(group.role);
        const groupTotalEst = roundEffortStat(
          group.tasks.reduce((sum, item) => sum + (item.estimatedEffort || 0), 0)
        );
        const groupTotalActual = roundEffortStat(
          group.tasks.reduce((sum, item) => sum + (item.actualEffort || 0), 0)
        );
        const { unassignedMembers, unassignedTasks } = getRoleUnassignedData(group.role);

        const tasksByAccountMap = new Map<string, Task[]>();
        group.tasks.forEach((t) => {
          const primaryAcc = (t.assigneeAccount || '').trim();
          let assignedToAnyAccount = false;

          // 1. Primary assignee (task already strictly belongs to `group.role` by prefix/role)
          if (primaryAcc && primaryAcc.toLowerCase() !== 'unassigned') {
            const primaryUser = userByAccountMap.get(primaryAcc.toLowerCase());
            const targetPrimaryAcc = primaryUser?.account || primaryAcc;
            const list = tasksByAccountMap.get(targetPrimaryAcc) || [];
            if (!list.some((item) => item.id === t.id)) {
              list.push(t);
              tasksByAccountMap.set(targetPrimaryAcc, list);
            }
            assignedToAnyAccount = true;
          }

          // 2. Collab members appear inside THIS task's own role row (never spilling into another role row)
          if (t.supporterAccounts && t.supporterAccounts.length > 0) {
            t.supporterAccounts.forEach((supAcc) => {
              const cleanSupAcc = supAcc.trim();
              if (!cleanSupAcc) return;
              if (primaryAcc && cleanSupAcc.toLowerCase() === primaryAcc.toLowerCase()) return;
              const supUser = userByAccountMap.get(cleanSupAcc.toLowerCase());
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

        const rawAccountGroups = Array.from(tasksByAccountMap.entries())
          .filter(([acc]) =>
            selectedAccount === 'ALL'
              ? true
              : acc.trim().toLowerCase() === selectedAccount.trim().toLowerCase()
          )
          .sort(([accA], [accB]) => {
          if (!accA) return 1;
          if (!accB) return -1;
          const userA = userByAccountMap.get(accA.toLowerCase());
          const userB = userByAccountMap.get(accB.toLowerCase());

          const rankA = getUserLevelRank(userA?.role);
          const rankB = getUserLevelRank(userB?.role);

          if (rankA !== rankB) {
            return rankA - rankB;
          }

          return accA.localeCompare(accB, undefined, { sensitivity: 'base' });
        });

        const accountGroups = rawAccountGroups.map(([acc, accTasks]) => {
          const sortedAccTasks = [...accTasks].sort(sortByPriority);
          const rootAccTasks = sortedAccTasks.filter(
            (t) => !t.subtaskParentId || !sortedAccTasks.some((p) => p.id === t.subtaskParentId)
          );
          const visibleSubtasksMap = new Map<string, Task[]>();
          rootAccTasks.forEach((t) => {
            const taskSubtasks = subtasksByParentIdMap.get(t.id) || [];
            const visibleSubtasks = acc
              ? taskSubtasks.filter((st) => accTasks.some((at) => at.id === st.id))
              : taskSubtasks;
            visibleSubtasksMap.set(t.id, visibleSubtasks);

            if (!map.has(t.id)) {
              count++;
              map.set(t.id, count);
            }
          });

          const accUser = acc ? userByAccountMap.get(acc.toLowerCase()) : undefined;
          const accRole = accUser ? getUserRoleInSpec(accUser, group.role) : 'Member';

          return {
            acc,
            accUser,
            accRole,
            accTasks: sortedAccTasks,
            rootAccTasks,
            visibleSubtasksMap,
          };
        });

        return {
          role: group.role,
          cfg,
          groupTotalEst,
          groupTotalActual,
          unassignedMembers,
          unassignedTasks,
          accountGroups,
        };
      });

      return {
        taskSttMap: map,
        roleGroups: preparedGroups,
        myTasks: null,
      };
    } else {
      // MY_TASKS
      const rootFilteredTasks = filteredTasks.filter(
        (t) => !t.subtaskParentId || !filteredTasks.some((p) => p.id === t.subtaskParentId)
      );
      const visibleSubtasksMap = new Map<string, Task[]>();
      rootFilteredTasks.forEach((t) => {
        count++;
        map.set(t.id, count);
        const taskSubtasks = subtasksByParentIdMap.get(t.id) || [];
        const visibleSubtasks = taskSubtasks.filter((st) => filteredTasks.some((ft) => ft.id === st.id));
        visibleSubtasksMap.set(t.id, visibleSubtasks);
      });

      return {
        taskSttMap: map,
        roleGroups: [],
        myTasks: {
          rootFilteredTasks,
          visibleSubtasksMap,
        },
      };
    }
  }, [
    subTab,
    groupedTasksByRole,
    filteredTasks,
    userByAccountMap,
    getRoleUnassignedData,
    subtasksByParentIdMap,
    selectedAccount,
  ]);

  const taskSttMap = preparedScheduleData.taskSttMap;

  // Check if any filter or search is active
  const isFilterActive = useMemo(() => {
    return (
      searchQuery.trim() !== '' ||
      (subTab === 'ALL_TASKS' && selectedRole !== 'ALL') ||
      (subTab === 'ALL_TASKS' && selectedAccount !== 'ALL') ||
      selectedMilestone !== 'ALL' ||
      selectedStatus !== 'ALL'
    );
  }, [searchQuery, selectedRole, selectedAccount, selectedMilestone, selectedStatus, subTab]);

  // Reset progressive counts when subTab, week, or year changes
  useEffect(() => {
    setVisibleRoleCount(2);
    setVisibleMyTasksCount(25);
  }, [subTab, selectedWeek, selectedYear]);

  // Displayed groups for progressive rendering (initial 2 groups, loads next 2 on scroll)
  const displayedRoleGroups = useMemo(() => {
    if (isFilterActive || visibleRoleCount >= preparedScheduleData.roleGroups.length) {
      return preparedScheduleData.roleGroups;
    }
    return preparedScheduleData.roleGroups.slice(0, visibleRoleCount);
  }, [preparedScheduleData.roleGroups, visibleRoleCount, isFilterActive]);

  // Displayed root tasks for MY_TASKS progressive rendering (initial 25 tasks, loads next 25 on scroll)
  const displayedMyTasks = useMemo(() => {
    const rootTasks = preparedScheduleData.myTasks?.rootFilteredTasks || [];
    if (isFilterActive || visibleMyTasksCount >= rootTasks.length) {
      return rootTasks;
    }
    return rootTasks.slice(0, visibleMyTasksCount);
  }, [preparedScheduleData.myTasks?.rootFilteredTasks, visibleMyTasksCount, isFilterActive]);

  const hasMoreItems = useMemo(() => {
    if (isFilterActive) return false;
    if (subTab === 'ALL_TASKS') {
      return visibleRoleCount < preparedScheduleData.roleGroups.length;
    }
    return visibleMyTasksCount < (preparedScheduleData.myTasks?.rootFilteredTasks.length || 0);
  }, [
    isFilterActive,
    subTab,
    visibleRoleCount,
    preparedScheduleData.roleGroups.length,
    visibleMyTasksCount,
    preparedScheduleData.myTasks?.rootFilteredTasks.length,
  ]);

  // IntersectionObserver to load next batch seamlessly 400px before user reaches the bottom
  useEffect(() => {
    if (!hasMoreItems) return;
    const el = sentinelRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          if (subTab === 'ALL_TASKS') {
            setVisibleRoleCount((prev) => Math.min(prev + 2, preparedScheduleData.roleGroups.length));
          } else if (subTab === 'MY_TASKS') {
            setVisibleMyTasksCount((prev) =>
              Math.min(prev + 25, preparedScheduleData.myTasks?.rootFilteredTasks.length || 0)
            );
          }
        }
      },
      { rootMargin: '400px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [
    hasMoreItems,
    subTab,
    preparedScheduleData.roleGroups.length,
    preparedScheduleData.myTasks?.rootFilteredTasks.length,
  ]);

  const getStatusBadge = (status: TaskStatus) => {
    switch (status) {
      case 'Done':
        return 'bg-[rgba(10,177,133,0.16)] text-[#0AB185] border-transparent dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800/80 font-medium';
      case 'In Progress':
        return 'bg-[rgba(24,144,255,0.16)] text-[#1890FF] border-transparent dark:bg-sky-950/80 dark:text-sky-300 dark:border-sky-800/80 font-medium';
      default:
        return 'bg-[rgba(162,166,180,0.16)] text-[#838899] border-transparent dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 font-medium';
    }
  };

  const getRoleStyle = (role: string) => {
    switch (role) {
      case 'BA':
        return 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/80 dark:text-purple-300 dark:border-purple-800/80';
      case 'Designer':
      case 'Design':
        return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/80 dark:text-amber-300 dark:border-amber-800/80';
      case 'FE':
        return 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/80 dark:text-blue-300 dark:border-blue-800/80';
      case 'BE':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-800/80';
      case 'DevOps':
        return 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/80 dark:text-cyan-300 dark:border-cyan-800/80';
      case 'AI':
        return 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
      case 'PO':
        return 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/80 dark:text-purple-300 dark:border-purple-800/80';
      case 'QA':
        return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-800/80';
      default:
        return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
    }
  };

  const isTopEffortAccount = (acc: string) => {
    if (!acc) return false;
    const award = weeklyAwards.find((w) => w.account === acc);
    return award?.isTopEffort || false;
  };

  // Reusable task row renderer with subtask tree hierarchy support
  const renderTaskRow = (
    t: Task,
    displayIdx: number,
    forAccount?: string,
    isNestedSubtask?: boolean,
    hasVisibleSubtasks?: boolean,
    isLastSubtask?: boolean,
    collapseKey?: string,
    isSubtaskCollapsed?: boolean
  ) => {
    const todayStr = getTodayDateOnlyString(simulatedTime);
    const sundayNoon = getWeekSundayNoon(t.weekNumber || selectedWeek, t.year || selectedYear);
    const nowTime = new Date(simulatedTime).getTime();
    const isReportWindowOpen = nowTime >= sundayNoon.getTime();

    const taskSubtasks = subtasksByParentIdMap.get(t.id) || [];
    const hasSub = taskSubtasks.length > 0;
    const isParent = hasSub || Boolean(t.isParentTask);
    const isSub = Boolean(t.isSubtask || t.subtaskParentId);
    const parentMetrics = parentMetricsMap.get(t.id) || null;
    const effectiveCollapseKey = collapseKey || t.id;
    const isCollapsed = collapsedParentIds.has(effectiveCollapseKey);

    const effStatus = parentMetrics
      ? parentMetrics.status
      : getEffectiveTaskStatus(t);
    const accEffort = accumulatedEffortMap.get(t.id) || calculateTaskAccumulatedEffort(t, tasks, weeklyArchives, finalizedWeekMeta);
    const displayEst = parentMetrics
      ? parentMetrics.totalEstimatedEffort
      : (t.estimatedEffort ?? 0);
    const displayActual = parentMetrics
      ? parentMetrics.totalActualEffort
      : (t.actualEffort ?? displayEst);
    const displayPct = parentMetrics
      ? parentMetrics.completionPercentage
      : (t.completionPercentage ?? 0);

    const isTaskDone = effStatus === 'Done' || t.status === 'Done' || displayPct >= 100;
    // A task is officially reported if it is Done 100% OR submitted at/after Sunday 12:00 PM of that week
    const isReported =
      isTaskDone ||
      (!!t.lastSubmittedAt &&
        new Date(t.lastSubmittedAt).getTime() >= sundayNoon.getTime());

    const isAssignedToMe = canReportTask(t);
    const hasEndDate = Boolean(t.endDate && t.endDate.trim());
    const isOverdue = hasEndDate && !isTaskDone && t.endDate! < todayStr;
    const isDueToday = hasEndDate && !isTaskDone && t.endDate! === todayStr;
    const linkedTicket = getLinkedTicket(t);
    const isTicketTask = Boolean(linkedTicket || t.ticketId || (t.title && t.title.startsWith('[REQ-')));
    const showTreeStemDown = Boolean(hasSub && hasVisibleSubtasks && !isCollapsed);
    const subCollapsed = Boolean(isNestedSubtask && isSubtaskCollapsed);
    const subCellBorder = isNestedSubtask
      ? subCollapsed
        ? 'border-t border-transparent transition-colors duration-200'
        : 'border-t border-slate-100/70 dark:border-slate-800/60 transition-colors duration-200'
      : '';

    // Smooth CSS Grid slide accordion wrapper for nested subtask table cells
    const wrapSubCell = (
      content: React.ReactNode,
      innerPaddingClass: string,
      extraInnerClass: string = ''
    ) =>
      isNestedSubtask ? (
        <div
          className={`grid transition-[grid-template-rows,opacity] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
            subCollapsed ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100'
          }`}
        >
          <div className="overflow-hidden min-h-0">
            <div data-subtask-inner className={`${innerPaddingClass} ${extraInnerClass}`}>
              {content}
            </div>
          </div>
        </div>
      ) : (
        content
      );

    return (
      <tr
        key={isNestedSubtask ? `${effectiveCollapseKey}-sub-${t.id}` : `${effectiveCollapseKey}-${t.id}`}
        data-subtask-of={isNestedSubtask ? effectiveCollapseKey : undefined}
        aria-hidden={subCollapsed || undefined}
        onClick={() => {
          if (subCollapsed) return;
          handleTaskClick(t);
        }}
        className={`transition-colors duration-200 group ${
          subCollapsed
            ? 'pointer-events-none'
            : 'hover:bg-[rgba(64,169,255,0.04)] dark:hover:bg-slate-800/70 cursor-pointer'
        } ${
          isNestedSubtask ? '!border-t-0 ' : ''
        }${
          isOverdue && !isParent && !subCollapsed
            ? 'bg-[rgba(255,77,79,0.05)] dark:bg-red-950/20'
            : ''
        }`}
      >
        {/* STT */}
        <td className={isNestedSubtask ? 'p-0' : 'py-3 px-4 text-center font-mono font-medium'}>
          {isNestedSubtask ? null : (
            <span className="text-[#838899] dark:text-slate-400">{displayIdx}</span>
          )}
        </td>

        {/* Task Name */}
        <td
          className={`relative font-medium text-slate-800 dark:text-slate-100 ${
            isNestedSubtask ? 'p-0' : 'py-3 px-4'
          }`}
        >
          {/* Parent downward vertical tree stem (fades smoothly on collapse/expand) */}
          {!isNestedSubtask && hasSub && hasVisibleSubtasks && (
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute left-[25.5px] top-[34px] bottom-0 w-[1.5px] bg-[#D0D5DF] dark:bg-slate-700 transition-opacity duration-200 ${
                showTreeStemDown ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}

          {wrapSubCell(
            <>
              {/* Nested subtask tree trunk + minimal arrow connector (slides cleanly with cell) */}
              {isNestedSubtask && (
                <>
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute left-[25.5px] top-0 w-[1.5px] bg-[#D0D5DF] dark:bg-slate-700 ${
                      isLastSubtask ? 'h-[calc(50%-5px)]' : 'bottom-0'
                    }`}
                  />
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 18 14"
                    fill="none"
                    className="pointer-events-none absolute left-[25.5px] top-1/2 -translate-y-1/2 w-[17px] h-[14px] text-[#C5CBD8] dark:text-slate-600"
                  >
                    {isLastSubtask ? (
                      <path
                        d="M0.75 0 V3 Q0.75 7 4.75 7 H15 M11.75 3.75 L15.25 7 L11.75 10.25"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ) : (
                      <path
                        d="M0.75 7 H15 M11.75 3.75 L15.25 7 L11.75 10.25"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}
                  </svg>
                </>
              )}

              <div className={isNestedSubtask ? 'flex flex-col gap-1' : 'flex items-start gap-2'}>
                {!isNestedSubtask && hasSub && hasVisibleSubtasks !== false && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleParentCollapse(effectiveCollapseKey);
                    }}
                    className="w-5 h-5 mt-0.5 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition text-[#838899] hover:text-[#1D202A] dark:text-slate-400 shrink-0 cursor-pointer"
                    title={isCollapsed ? 'Mở rộng xem các subtask' : 'Thu gọn các subtask'}
                  >
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        isCollapsed ? '-rotate-90' : 'rotate-0'
                      }`}
                    />
                  </button>
                )}

                <div className="min-w-0 flex-1 flex flex-col gap-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="line-clamp-2 font-semibold text-slate-800 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition">
                      <FormattedTaskTitle title={t.title} />
                    </span>
                    {hasSub && (
                      <span
                        onClick={(e) => {
                          e.stopPropagation();
                          if (hasVisibleSubtasks !== false) {
                            toggleParentCollapse(effectiveCollapseKey);
                          } else {
                            handleTaskClick(t);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[rgba(24,144,255,0.12)] dark:bg-sky-950/80 text-[#1890FF] dark:text-sky-300 font-medium text-[10px] shrink-0 cursor-pointer hover:bg-[rgba(24,144,255,0.2)]"
                        title={
                          hasVisibleSubtasks !== false
                            ? `${taskSubtasks.length} subtask trực thuộc. Bấm để ${isCollapsed ? 'mở rộng' : 'thu gọn'}`
                            : `${taskSubtasks.length} subtask trực thuộc (giao cho thành viên khác). Bấm để xem chi tiết Main task`
                        }
                      >
                        <Layers className="w-3 h-3 text-[#1890FF] dark:text-sky-400 shrink-0" />
                        {taskSubtasks.length} Subtask{hasVisibleSubtasks !== false && isCollapsed ? ' (đang ẩn)' : ''}
                      </span>
                    )}
                    {isParent && !hasSub && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[rgba(24,144,255,0.10)] dark:bg-sky-950/80 text-[#1890FF] dark:text-sky-300 font-medium text-[10px] shrink-0">
                        <FolderOpen className="w-3 h-3 shrink-0" />
                        Main task
                      </span>
                    )}
                    {isSub && !isNestedSubtask && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-[4px] bg-[rgba(24,144,255,0.10)] dark:bg-sky-950/80 text-[#1890FF] dark:text-sky-300 font-medium shrink-0">
                        ↳ Thuộc: {t.subtaskParentTitle || 'Main task'}
                      </span>
                    )}
                    {isTicketTask && (
                      <span
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[rgba(179,127,235,0.16)] dark:bg-purple-950/80 text-[#9254DE] dark:text-purple-300 font-medium text-[10px] shrink-0"
                        title="Nhiệm vụ được tạo từ Ticket yêu cầu liên team"
                      >
                        <TicketIcon className="w-3 h-3 text-[#9254DE] dark:text-purple-400 shrink-0" />
                        Ticket yêu cầu
                      </span>
                    )}
                    {t.priority === 'High' && (
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[rgba(255,77,79,0.16)] dark:bg-red-950/80 text-[#FF4D4F] dark:text-red-300 font-medium text-[10px] shrink-0"
                        title="Mức độ ưu tiên: Cao"
                      >
                        <Flame className="w-3 h-3 text-[#FF4D4F] fill-[#FF4D4F]" />
                        Ưu tiên cao
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(() => {
                      const milestone = t.milestoneId ? milestoneByIdMap.get(t.milestoneId) : undefined;
                      return milestone ? (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[rgba(24,144,255,0.10)] dark:bg-sky-950/80 text-[#096DD9] dark:text-sky-300 font-medium text-[10px]"
                          title={`Thuộc Milestone: ${milestone.title}`}
                        >
                          <Flag className="w-2.5 h-2.5 text-[#1890FF] dark:text-sky-400 shrink-0" />
                          {milestone.title}
                        </span>
                      ) : (
                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[#F3F4F7] dark:bg-slate-800 text-[#838899] dark:text-slate-400 text-[10px]"
                          title="Task độc lập, không gắn vào Milestone cụ thể"
                        >
                          <FolderOpen className="w-2.5 h-2.5 text-[#A2A6B4] shrink-0" />
                          Ngoài Milestone
                        </span>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </>,
            'py-2.5 pl-[46px] pr-4',
            'relative'
          )}
        </td>

        {/* Role Badge */}
        <td className={`${isNestedSubtask ? 'p-0' : 'py-3 px-3'} ${subCellBorder}`}>
          {wrapSubCell(
            <span
              className={`inline-block text-[10px] font-semibold px-2 py-0.5 rounded-[4px] border ${getRoleStyle(
                t.role
              )}`}
            >
              {t.role}
            </span>,
            'py-2.5 px-3'
          )}
        </td>

        {/* Effort (hidden on Main task rows) */}
        <td className={`${isNestedSubtask ? 'p-0' : 'py-3 px-3'} text-center font-mono ${subCellBorder}`}>
          {!isParent &&
            wrapSubCell(
              <div className="flex flex-col items-center">
                {(() => {
                  const currentEffort = forAccount
                    ? getMemberTaskEffort(t, forAccount)
                    : (isReported ? displayActual : (displayActual > 0 ? displayActual : displayEst));

                  if (isReported) {
                    return (
                      <>
                        <span className="font-bold text-[#1890FF] dark:text-sky-400">
                          {currentEffort}h
                        </span>
                        {displayEst !== undefined && currentEffort !== displayEst && (
                          <span className="text-[9px] text-slate-400 dark:text-slate-400">
                            est: {displayEst}h
                          </span>
                        )}
                      </>
                    );
                  }

                  if (currentEffort > 0) {
                    return (
                      <>
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {currentEffort}h
                        </span>
                        {displayEst !== undefined && currentEffort !== displayEst && (
                          <span className="text-[9px] text-slate-400 dark:text-slate-400">
                            est: {displayEst}h
                          </span>
                        )}
                      </>
                    );
                  }

                  return (
                    <>
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {displayEst}h
                      </span>
                      <span className="text-[9px] text-slate-400 dark:text-slate-500">
                        (est)
                      </span>
                    </>
                  );
                })()}

                {accEffort.hasMultiWeekHistory && (
                  <span
                    className="inline-block mt-0.5 px-1.5 py-0.2 rounded-[4px] text-[9px] font-bold bg-[rgba(24,144,255,0.12)] text-[#1890FF] dark:bg-sky-950/80 dark:text-sky-300 cursor-default"
                    title={`Tổng Effort qua ${accEffort.chainTaskCount} tuần: ${accEffort.totalEffort}h (${accEffort.weeklyBreakdown.map(wb => `T${wb.weekNumber}: ${wb.effort}h`).join(' + ')})`}
                  >
                    Tổng: {accEffort.totalEffort}h
                  </span>
                )}
              </div>,
              'py-2.5 px-3'
            )}
        </td>

        {/* Status / Sunday Report Status (hidden on Main task rows for clean list view) */}
        <td className={`${isNestedSubtask ? 'p-0' : 'py-3 px-3'} text-center ${subCellBorder}`}>
          {!isParent &&
            wrapSubCell(
              isReportColumnMode ? (
                <SahoStatusTag
                  variant={isReported ? 'success' : isPastSelectedWeekDeadline ? 'danger' : 'warning'}
                  showDot
                >
                  {isReported ? 'Đã báo cáo' : 'Chưa báo cáo'}
                </SahoStatusTag>
              ) : (
                <SahoStatusTag
                  variant={effStatus === 'Done' ? 'success' : effStatus === 'In Progress' ? 'info' : 'neutral'}
                  showDot
                >
                  {effStatus}
                </SahoStatusTag>
              ),
              'py-2.5 px-3'
            )}
        </td>

        {/* Account & Supporters */}
        <td className={`${isNestedSubtask ? 'p-0' : 'py-3 px-3'} font-medium ${subCellBorder}`}>
          {wrapSubCell(
            <div className="space-y-1">
              {(() => {
                const primaryAcc = t.assigneeAccount || (hasSub ? t.subtaskReviewerAccount : '');
                const collabs =
                  parentMetrics && parentMetrics.collaboratorAccounts.length > 0
                    ? parentMetrics.collaboratorAccounts
                    : (t.supporterAccounts || []);
                const isForAccountSupporter = Boolean(
                  forAccount &&
                  collabs.some((s) => s.trim().toLowerCase() === forAccount.trim().toLowerCase())
                );
                const displayAcc =
                  forAccount && (!isSub || isForAccountSupporter || !primaryAcc)
                    ? forAccount
                    : primaryAcc;

                if (displayAcc) {
                  const userObj = userByAccountMap.get(displayAcc.toLowerCase());
                  const userRole = userObj ? getUserRoleInSpec(userObj, t.role) : 'Member';
                  const isAccountDisabled = Boolean(
                    userObj && (userObj.disabled || userObj.status === 'disabled')
                  );
                  return (
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <UserAvatar
                          user={userObj}
                          account={displayAcc}
                          size="xs"
                          shape="circle"
                          animate={false}
                          animateOnHover={true}
                          animateEmotion={false}
                        />
                        <span className={getUserRoleColorClass(userRole)}>{displayAcc}</span>
                        {isAccountDisabled && (
                          <span
                            className="px-1.5 py-0.2 rounded bg-rose-50 dark:bg-rose-950/80 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[9px] font-bold shrink-0"
                            title="Tài khoản đã bị khóa — task chưa hoàn thành sẽ tự động hủy phụ trách từ tuần tiếp theo"
                          >
                            Đã khóa
                          </span>
                        )}
                      </div>

                      {collabs.length > 0 && (
                        <div className="pt-0.5">
                          <TaskSupportersBadge
                            supporterAccounts={collabs}
                            users={users}
                            primaryAssignee={primaryAcc}
                            currentViewingAccount={forAccount}
                            size="sm"
                          />
                        </div>
                      )}
                    </div>
                  );
                }

                return (
                  <div className="space-y-1">
                    <span className="text-amber-600 dark:text-amber-400 font-semibold flex items-center gap-1 text-[11px]">
                      <UserX className="w-3.5 h-3.5" /> Task trống
                    </span>
                    {collabs.length > 0 && (
                      <div className="pt-0.5">
                        <TaskSupportersBadge
                          supporterAccounts={collabs}
                          users={users}
                          size="sm"
                        />
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>,
            'py-2.5 px-3'
          )}
        </td>

        {/* Completion Progress Bar (hidden on Main task rows) */}
        <td className={`${isNestedSubtask ? 'p-0' : 'py-3 px-3'} ${subCellBorder}`}>
          {!isParent &&
            wrapSubCell(
              <SahoProgressLine
                value={displayPct}
                size="md"
                status={displayPct === 100 ? 'success' : displayPct > 0 ? 'normal' : 'normal'}
              />,
              'py-2.5 px-3'
            )}
        </td>

        {/* End Date (Hạn hoàn thành) */}
        <td className={`${isNestedSubtask ? 'p-0' : 'py-3 px-3'} text-center ${subCellBorder}`}>
          {wrapSubCell(
            hasEndDate ? (
              isOverdue ? (
                <span
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono bg-red-100 dark:bg-red-950/80 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-800 shadow-2xs"
                  title={`Quá hạn hoàn thành (${formatDateOnlyDisplay(t.endDate)})`}
                >
                  <AlertCircle className="w-3 h-3 text-red-600 dark:text-red-400 shrink-0" />
                  <span>{formatDateOnlyDisplay(t.endDate)}</span>
                </span>
              ) : isDueToday ? (
                <span
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold font-mono bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 shadow-2xs"
                  title={`Hạn chót hôm nay (${formatDateOnlyDisplay(t.endDate)})`}
                >
                  <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>{formatDateOnlyDisplay(t.endDate)}</span>
                </span>
              ) : isTaskDone ? (
                <span
                  className="inline-flex items-center justify-center gap-1 px-2 py-0.5 text-[11px] font-medium font-mono text-slate-500 dark:text-slate-400"
                  title={`Đã hoàn thành: ${formatDateOnlyDisplay(t.endDate)}`}
                >
                  <span>{formatDateOnlyDisplay(t.endDate)}</span>
                </span>
              ) : (
                <span
                  className="inline-flex items-center justify-center gap-1 px-2 py-0.5 text-[11px] font-semibold font-mono text-slate-700 dark:text-slate-300"
                  title={`Hạn hoàn thành: ${formatDateOnlyDisplay(t.endDate)}`}
                >
                  <span>{formatDateOnlyDisplay(t.endDate)}</span>
                </span>
              )
            ) : (
              <span className="text-slate-300 dark:text-slate-600 font-mono text-xs font-normal" title="Chưa đặt hạn hoàn thành">
                -
              </span>
            ),
            'py-2.5 px-3'
          )}
        </td>

        {/* Action Buttons */}
        <td
          className={`${isNestedSubtask ? 'p-0' : 'py-3 px-4'} text-right ${subCellBorder}`}
          onClick={(e) => e.stopPropagation()}
        >
          {wrapSubCell(
            <div className="flex items-center justify-end gap-1.5">
              {/* Note & Discussion Button for all members - Glows yellow when there's an unread note */}
              {(() => {
                const isUnread = hasUnreadNote(t);
                return (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      markNoteAsRead(t.id, t.notes);
                      setDiscussingTask(t);
                    }}
                    className={`relative p-1.5 rounded-xl transition-all shadow-xs active:scale-95 cursor-pointer ${
                      isUnread
                        ? 'bg-amber-400 hover:bg-amber-500 text-amber-950 font-bold ring-2 ring-amber-300 dark:ring-amber-400 ring-offset-1 dark:ring-offset-slate-900 shadow-amber-400/40 animate-pulse'
                        : t.notes
                        ? 'bg-slate-100 dark:bg-slate-800 hover:bg-amber-50 dark:hover:bg-slate-700 text-slate-600 dark:text-amber-400'
                        : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-400 dark:text-slate-400'
                    }`}
                    title={
                      isUnread
                        ? 'Có trao đổi / ghi chú mới chưa đọc! Bấm để xem'
                        : 'Ghi chú & Trao đổi luồng task'
                    }
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    {isUnread && (
                      <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-amber-500 rounded-full border-2 border-white dark:border-slate-900 shadow-xs" />
                    )}
                  </button>
                );
              })()}

              {/* ONLY RENDER BÁO CÁO BUTTON IF TASK IS ASSIGNED TO CURRENT USER OR CURRENT USER IS SUPPORTER! HIDE COMPLETELY FOR OTHERS */}
              {isAssignedToMe && (
                <button
                  onClick={() => setReportingTask(t)}
                  className={`whitespace-nowrap inline-flex items-center gap-1.5 h-[28px] px-2.5 rounded-[8px] text-xs font-medium active:scale-95 transition-all cursor-pointer ${
                    isReported
                      ? 'bg-[rgba(10,177,133,0.14)] hover:bg-[#0AB185] text-[#088E6A] dark:text-emerald-300 hover:text-white'
                      : isReportWindowOpen
                      ? 'bg-[#1890FF] hover:bg-[#40A9FF] text-white'
                      : 'bg-[rgba(24,144,255,0.10)] dark:bg-sky-950/80 hover:bg-[#1890FF] text-[#1890FF] dark:text-sky-300 hover:text-white'
                  }`}
                  title={
                    isReported
                      ? `Đã nộp báo cáo tuần (${t.actualEffort || 0}h). Bấm để cập nhật lại nếu cần`
                      : isReportWindowOpen
                      ? 'Cổng báo cáo tuần đang mở (12h - 22h CN). Bấm để nộp báo cáo tuần'
                      : 'Cập nhật tiến độ task (Cổng nộp báo cáo tuần mở từ 12:00 trưa Chủ Nhật)'
                  }
                >
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {isReported ? 'Đã báo cáo' : isReportWindowOpen ? 'Báo cáo' : 'Cập nhật'}
                  </span>
                </button>
              )}

              {/* 3-Dots Action Menu Trigger (Share, Add Subtask, Edit, Delete) */}
              <ActionMenu
                items={buildTaskActionMenuItems(t, isParent, isNestedSubtask)}
                size="sm"
              />
            </div>,
            'py-2.5 px-4'
          )}
        </td>
      </tr>
    );
  };

  const renderMobileTaskCard = (
    t: Task,
    displayIdx: number,
    forAccount?: string,
    isNestedSubtask?: boolean,
    hasVisibleSubtasks?: boolean,
    collapseKey?: string
  ) => {
    const todayStr = getTodayDateOnlyString(simulatedTime);
    const isAssignedToMe = canReportTask(t);
    const sundayNoon = getWeekSundayNoon(t.weekNumber || selectedWeek, t.year || selectedYear);
    const nowTime = new Date(simulatedTime).getTime();
    const isReportWindowOpen = nowTime >= sundayNoon.getTime();

    const taskSubtasks = subtasksByParentIdMap.get(t.id) || [];
    const hasSub = taskSubtasks.length > 0;
    const isParent = hasSub || Boolean(t.isParentTask);
    const isSub = Boolean(t.isSubtask || t.subtaskParentId);
    const parentMetrics = parentMetricsMap.get(t.id) || null;
    const effectiveCollapseKey = collapseKey || t.id;
    const isCollapsed = collapsedParentIds.has(effectiveCollapseKey);

    const effStatus = parentMetrics
      ? parentMetrics.status
      : getEffectiveTaskStatus(t);
    const accEffort = accumulatedEffortMap.get(t.id) || calculateTaskAccumulatedEffort(t, tasks, weeklyArchives, finalizedWeekMeta);
    const displayEst = parentMetrics
      ? parentMetrics.totalEstimatedEffort
      : (t.estimatedEffort ?? 0);
    const displayActual = parentMetrics
      ? parentMetrics.totalActualEffort
      : (t.actualEffort ?? displayEst);
    const displayPct = parentMetrics
      ? parentMetrics.completionPercentage
      : (t.completionPercentage ?? 0);

    const isTaskDone = effStatus === 'Done' || t.status === 'Done' || displayPct >= 100;
    const isReported =
      isTaskDone ||
      (!!t.lastSubmittedAt &&
        new Date(t.lastSubmittedAt).getTime() >= sundayNoon.getTime());

    const hasEndDate = Boolean(t.endDate && t.endDate.trim());
    const isOverdue = hasEndDate && !isTaskDone && t.endDate! < todayStr;
    const isDueToday = hasEndDate && !isTaskDone && t.endDate! === todayStr;

    const unread = hasUnreadNote(t);
    const milestone = t.milestoneId ? milestoneByIdMap.get(t.milestoneId) : undefined;
    const linkedTicket = getLinkedTicket(t);
    const isTicketTask = Boolean(linkedTicket || t.ticketId || (t.title && t.title.startsWith('[REQ-')));

    return (
      <div
        key={t.id}
        className={`bg-white dark:bg-slate-900 border rounded-2xl p-4 shadow-xs space-y-3 transition-all ${
          isOverdue
            ? 'border-red-300 dark:border-red-900/60 bg-red-50/15 dark:bg-red-950/15'
            : isTaskDone
            ? 'border-emerald-200/80 dark:border-emerald-900/40 bg-emerald-50/15 dark:bg-emerald-950/10'
            : t.priority === 'High'
            ? 'border-red-200/80 dark:border-red-900/40 bg-red-50/10 dark:bg-red-950/10'
            : 'border-slate-200/90 dark:border-slate-800'
        }`}
      >
        {/* Top Header: STT, Role, Priority, Status */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {!isNestedSubtask && (
              <span className="font-mono text-xs font-bold text-[#838899] bg-[#F3F4F7] dark:bg-slate-800 px-2 py-0.5 rounded-[4px]">
                #{displayIdx}
              </span>
            )}
            {hasSub && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (hasVisibleSubtasks !== false) {
                    toggleParentCollapse(effectiveCollapseKey);
                  } else {
                    handleTaskClick(t);
                  }
                }}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[rgba(24,144,255,0.12)] text-[#1890FF] font-semibold text-[10px]"
                title={
                  hasVisibleSubtasks !== false
                    ? `${taskSubtasks.length} subtask trực thuộc. Bấm để ${isCollapsed ? 'mở rộng' : 'thu gọn'}`
                    : `${taskSubtasks.length} subtask trực thuộc (giao cho thành viên khác). Bấm để xem chi tiết Main task`
                }
              >
                <Layers className="w-3 h-3 text-[#1890FF] shrink-0" />
                {taskSubtasks.length} Subtask{hasVisibleSubtasks !== false ? (isCollapsed ? ' ▶' : ' ▼') : ''}
              </button>
            )}
            {isSub && !isNestedSubtask && (
              <span className="text-[10px] px-2 py-0.5 rounded-[4px] bg-[rgba(24,144,255,0.10)] text-[#1890FF] font-semibold">
                ↳ Thuộc: {t.subtaskParentTitle || 'Main task'}
              </span>
            )}
            {isTicketTask && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-100 dark:bg-purple-950/70 border border-purple-300 dark:border-purple-700 text-purple-700 dark:text-purple-300 font-bold text-[10px]">
                <TicketIcon className="w-3 h-3 text-purple-600 dark:text-purple-400 shrink-0" />
                Ticket yêu cầu
              </span>
            )}
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${getRoleStyle(t.role)}`}>
              {t.role}
            </span>
            {t.priority === 'High' ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-100 dark:bg-red-950/70 border border-red-300 dark:border-red-700 text-red-700 dark:text-red-300 font-bold text-[10px]">
                <Flame className="w-3 h-3 text-red-500 fill-red-500" />
                Ưu tiên cao
              </span>
            ) : t.priority === 'Low' ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 font-medium text-[10px]">
                Ưu tiên thấp
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-400 font-medium text-[10px]">
                Ưu tiên bình thường
              </span>
            )}
          </div>

          {!isParent && (
            isReportColumnMode ? (
              <SahoStatusTag
                variant={isReported ? 'success' : isPastSelectedWeekDeadline ? 'danger' : 'warning'}
                showDot
                size="sm"
              >
                {isReported ? 'Đã báo cáo' : 'Chưa báo cáo'}
              </SahoStatusTag>
            ) : (
              <span className={`whitespace-nowrap px-2.5 py-0.5 text-[10px] font-bold rounded-full border ${getStatusBadge(effStatus)}`}>
                {effStatus}
              </span>
            )
          )}
        </div>

        {/* Task Title (Clickable) */}
        <div>
          <button
            onClick={() => handleTaskClick(t)}
            className="text-left font-bold text-[#1D202A] dark:text-slate-100 text-sm hover:text-[#1890FF] dark:hover:text-sky-400 transition-colors block w-full leading-snug cursor-pointer"
          >
            <FormattedTaskTitle title={t.title} />
          </button>

          {/* Milestone Info */}
          <div className="mt-1.5 flex items-center gap-2">
            {milestone ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[rgba(24,144,255,0.10)] text-[#096DD9] dark:text-sky-300 text-[10px] font-medium">
                <Flag className="w-3 h-3 text-[#1890FF] shrink-0" />
                {milestone.title}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-slate-500 dark:text-slate-400 text-[10px]">
                <FolderOpen className="w-3 h-3 text-slate-400 shrink-0" />
                Ngoài Milestone
              </span>
            )}
          </div>
        </div>

        {/* Stats Box: Assignee, Supporters, Effort (non-parent), Progress (non-parent), End Date */}
        <div className="bg-slate-50/80 dark:bg-slate-800/60 p-2.5 rounded-xl border border-slate-100 dark:border-slate-800 space-y-2">
          <div className="flex items-center justify-between text-xs gap-2">
            {/* Assignee & Supporters (always visible on both Main task and regular task) */}
            <div className="space-y-1">
              <div className="flex items-center gap-1.5">
                {(() => {
                  const primaryAcc = t.assigneeAccount || (hasSub ? t.subtaskReviewerAccount : '');
                  const collabs =
                    parentMetrics && parentMetrics.collaboratorAccounts.length > 0
                      ? parentMetrics.collaboratorAccounts
                      : (t.supporterAccounts || []);
                  const isForAccountSupporter = Boolean(
                    forAccount &&
                    collabs.some((s) => s.trim().toLowerCase() === forAccount.trim().toLowerCase())
                  );
                  const displayAcc =
                    forAccount && (!isSub || isForAccountSupporter || !primaryAcc)
                      ? forAccount
                      : primaryAcc;
                  if (displayAcc) {
                    const userObj = userByAccountMap.get(displayAcc.toLowerCase());
                    const userRole = userObj ? getUserRoleInSpec(userObj, t.role) : 'Member';
                    return (
                      <>
                        <UserAvatar
                          user={userObj}
                          account={displayAcc}
                          size="xs"
                          shape="circle"
                          animate={false}
                          animateOnHover={true}
                          animateEmotion={false}
                        />
                        <span className={`text-xs ${getUserRoleColorClass(userRole)}`}>
                          {displayAcc}
                        </span>
                      </>
                    );
                  }
                  return (
                    <span className="text-amber-600 dark:text-amber-400 font-semibold flex items-center gap-1 text-[11px]">
                      <UserX className="w-3 h-3" /> Chưa giao
                    </span>
                  );
                })()}
              </div>

              {(() => {
                const collabs =
                  parentMetrics && parentMetrics.collaboratorAccounts.length > 0
                    ? parentMetrics.collaboratorAccounts
                    : (t.supporterAccounts || []);
                return collabs.length > 0 ? (
                  <TaskSupportersBadge
                    supporterAccounts={collabs}
                    users={users}
                    primaryAssignee={t.assigneeAccount || t.subtaskReviewerAccount}
                    currentViewingAccount={forAccount}
                    size="xs"
                  />
                ) : null;
              })()}
            </div>

            {/* Effort (hidden on Main task) */}
            {!isParent && (
              <div className="text-right">
                <span className="text-[11px] text-[#838899] mr-1">Effort:</span>
                <span className="font-mono font-bold text-[#1890FF] dark:text-sky-400 text-xs">
                  {(() => {
                    const currentEffort = forAccount
                      ? getMemberTaskEffort(t, forAccount)
                      : (isReported ? displayActual : (displayActual > 0 ? displayActual : displayEst));
                    return `${currentEffort}h`;
                  })()}
                </span>
                {displayEst !== undefined && (
                  <span className="text-[10px] text-[#A2A6B4] ml-1 font-mono">
                    (est: {displayEst}h)
                  </span>
                )}
                {accEffort.hasMultiWeekHistory && (
                  <div className="text-[9.5px] font-bold text-[#1890FF] dark:text-sky-400 font-mono">
                    (Tổng: {accEffort.totalEffort}h)
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Progress Bar (hidden on Main task) */}
          {!isParent && (
            <SahoProgressLine value={displayPct} size="sm" status={displayPct === 100 ? 'success' : 'normal'} />
          )}

          {/* End Date row */}
          {(!isParent || hasEndDate) && (
            <div className="flex items-center justify-between text-xs pt-1.5 border-t border-slate-100 dark:border-slate-800">
              <span className="text-[11px] text-slate-400 dark:text-slate-400">Hạn chót (End Date):</span>
              {hasEndDate ? (
                isOverdue ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-bold font-mono bg-red-100 dark:bg-red-950/80 text-red-700 dark:text-red-300 border border-red-300 dark:border-red-800">
                    <AlertCircle className="w-3 h-3 text-red-600 dark:text-red-400 shrink-0" />
                    {formatDateOnlyDisplay(t.endDate)} (Quá hạn)
                  </span>
                ) : isDueToday ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-bold font-mono bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                    <Clock className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                    {formatDateOnlyDisplay(t.endDate)} (Hôm nay)
                  </span>
                ) : isTaskDone ? (
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {formatDateOnlyDisplay(t.endDate)}
                  </span>
                ) : (
                  <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-300">
                    {formatDateOnlyDisplay(t.endDate)}
                  </span>
                )
              ) : (
                <span className="text-xs font-mono text-slate-400 dark:text-slate-500">-</span>
              )}
            </div>
          )}
        </div>

        {/* Action Buttons Row */}
        <div className="flex items-center justify-between pt-1 border-t border-slate-100 dark:border-slate-800 gap-2">
          {/* Discussion Button */}
          <button
            onClick={() => {
              markNoteAsRead(t.id, t.notes);
              setDiscussingTask(t);
            }}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition active:scale-95 cursor-pointer ${
              unread
                ? 'bg-amber-400 text-amber-950 font-bold ring-2 ring-amber-300 animate-pulse'
                : t.notes
                ? 'bg-amber-50 dark:bg-slate-800 text-amber-700 dark:text-amber-400 border border-amber-200 dark:border-slate-700'
                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Thảo luận</span>
            {unread && <span className="w-2 h-2 rounded-full bg-red-500" />}
          </button>

          <div className="flex items-center gap-1.5">
            {/* Báo cáo Button (For Assignee) */}
            {isAssignedToMe && (
              <button
                onClick={() => setReportingTask(t)}
                className={`inline-flex items-center gap-1.5 h-[32px] px-3 rounded-[8px] text-xs font-medium active:scale-95 transition-all cursor-pointer ${
                  isReported
                    ? 'bg-[#0AB185] text-white hover:bg-[#088E6A]'
                    : isReportWindowOpen
                    ? 'bg-[#1890FF] text-white hover:bg-[#40A9FF]'
                    : 'bg-[rgba(24,144,255,0.12)] text-[#1890FF]'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>{isReported ? 'Đã báo cáo' : isReportWindowOpen ? 'Báo cáo' : 'Cập nhật'}</span>
              </button>
            )}

            {/* 3-Dots Action Menu Trigger */}
            <ActionMenu
              items={buildTaskActionMenuItems(t, isParent, isNestedSubtask)}
              size="md"
              buttonClassName="bg-[#F3F4F7] dark:bg-slate-800 text-[#838899] hover:text-[#1D202A]"
            />
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Dynamic Floating Sticky Role Bar (Option 2 - Linear / Notion style) */}
      {subTab === 'ALL_TASKS' && groupedTasksByRole.length > 0 && (
        <div
          className={`fixed top-[64px] left-0 right-0 z-30 flex justify-center px-3 pointer-events-none transition-all duration-300 ease-out transform ${
            showFloatingRoleBar && activeRoleInView
              ? 'opacity-100 scale-100 translate-y-0 visible'
              : 'opacity-0 scale-90 -translate-y-3 invisible'
          }`}
          aria-hidden={!showFloatingRoleBar}
        >
          <div
            className={`${
              showFloatingRoleBar && activeRoleInView ? 'pointer-events-auto' : 'pointer-events-none'
            } bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200/90 dark:border-slate-700/90 shadow-xl shadow-slate-900/10 dark:shadow-black/50 rounded-2xl px-3 py-1.5 sm:px-4 sm:py-2 flex items-center gap-2 sm:gap-3 w-fit max-w-[calc(100vw-1.5rem)] sm:max-w-[calc(100vw-3rem)] overflow-x-auto no-scrollbar transition-transform duration-300 ease-out`}
          >
            {/* Active Role Indicator */}
            {(() => {
              const activeGroup =
                groupedTasksByRole.find((g) => g.role === activeRoleInView) || groupedTasksByRole[0];
              if (!activeGroup) return null;
              const cfg = getRoleConfig(activeGroup.role);
              const groupTotalEst = roundEffortStat(
                activeGroup.tasks.reduce((sum, item) => sum + (item.estimatedEffort || 0), 0)
              );
              const groupTotalActual = roundEffortStat(
                activeGroup.tasks.reduce((sum, item) => sum + (item.actualEffort || 0), 0)
              );
              const displayEffort = activeGroup.tasks.some((item) => !!item.lastSubmittedAt)
                ? groupTotalActual
                : groupTotalEst;

              return (
                <div
                  key={`active-role-indicator-${activeGroup.role}`}
                  className="flex items-center gap-2 shrink-0 pr-1 animate-role-blur"
                >
                  <span
                    className={`px-2 py-0.5 rounded-md text-[10px] sm:text-xs font-black border transition-colors ${cfg.badgeBg}`}
                  >
                    {activeGroup.role}
                  </span>
                  <div className="hidden sm:flex flex-col">
                    <span className={`text-xs font-bold ${cfg.text} leading-tight truncate max-w-[200px]`}>
                      {cfg.label}
                    </span>
                    <span className="text-[10px] text-[#838899] font-medium">
                      {activeGroup.tasks.length} đầu việc •{' '}
                      <strong className="text-[#1890FF] font-mono">
                        {displayEffort}h
                      </strong>
                    </span>
                  </div>
                  <span className="sm:hidden text-[11px] font-bold text-[#1D202A] dark:text-slate-200">
                    {activeGroup.tasks.length} task •{' '}
                    <strong className="text-[#1890FF] font-mono">
                      {displayEffort}h
                    </strong>
                  </span>
                </div>
              );
            })()}

            {/* Subtle Vertical Divider */}
            <div className="h-5 w-px bg-[#E8E9EF] dark:bg-slate-700 shrink-0 mx-0.5" />

            {/* Quick Role Switcher Pills */}
            <div className="flex items-center gap-1 min-w-0 overflow-x-auto no-scrollbar">
              {groupedTasksByRole.map((group) => {
                const isActive = group.role === activeRoleInView;
                return (
                  <button
                    key={`quick-role-${group.role}`}
                    onClick={() => scrollToRole(group.role)}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] text-[11px] font-medium transition-all active:scale-95 cursor-pointer whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-[#1890FF] text-white'
                        : 'bg-[#F3F4F7] hover:bg-[#E8E9EF] dark:bg-slate-800 text-[#838899] dark:text-slate-300'
                    }`}
                    title={`Nhảy tới nhóm ${group.role}`}
                  >
                    <span>{group.role}</span>
                    <span
                      className={`text-[9px] px-1.5 py-0.2 rounded-full font-bold transition-colors ${
                        isActive
                          ? 'bg-[#096DD9] text-white'
                          : 'bg-[#E8E9EF] dark:bg-slate-700 text-[#838899]'
                      }`}
                    >
                      {group.tasks.length}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Subtle Vertical Divider */}
            <div className="h-5 w-px bg-[#E8E9EF] dark:bg-slate-700 shrink-0 mx-0.5" />

            {/* Quick Scroll to Top button on floating bar */}
            <button
              type="button"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className="flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-[11px] font-medium text-[#838899] hover:text-[#1890FF] bg-[#F8FAFB] hover:bg-[rgba(64,169,255,0.08)] border border-[#E8E9EF] dark:border-slate-700 transition-all active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
              title="Cuộn lên đầu trang"
            >
              <ArrowUp className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Lên đầu</span>
            </button>
          </div>
        </div>
      )}

      {/* Header Banner + Saho KPI Stat Strip (inspired by Figma Page-Employee-Profile) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
        {/* Left Hero Card (6 cols on xl) */}
        <div className="xl:col-span-6 saho-hero-card border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg sm:text-xl font-bold text-[#1D202A] dark:text-slate-100 tracking-tight">
                  Work Schedules
                </h2>
                <SahoStatusTag variant="info">
                  Tuần {selectedWeek}
                </SahoStatusTag>
              </div>
              <p className="text-[13px] text-[#838899] dark:text-slate-400 mt-1">
                Quản lý tiến độ, giờ làm thực tế (Effort) và trao đổi ghi chú công việc.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {isUserAllowedAI(currentUser, 'weeklyReport') && (
                <button
                  type="button"
                  onClick={() => setIsAIWeeklySummaryOpen(true)}
                  className="inline-flex items-center gap-1.5 h-[32px] px-3.5 bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[13px] font-medium rounded-[8px] shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition-all active:scale-95 cursor-pointer"
                  title={`Sử dụng AI Gemini để phân tích toàn bộ tiến độ, hiệu suất và rủi ro Tuần ${selectedWeek}`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>AI Báo Cáo Tuần {selectedWeek}</span>
                </button>
              )}

              {(isUserAdminOrPM(currentUser) || currentUser?.specializations?.includes('PO')) &&
                weeklyArchives.some((a) => a.weekNumber === selectedWeek && (a.year || 2026) === selectedYear) && (
                  <button
                    type="button"
                    onClick={() => rollbackWeekArchive(selectedWeek, selectedYear)}
                    className="inline-flex items-center gap-1.5 h-[32px] px-3 bg-white dark:bg-slate-900 hover:bg-[rgba(255,77,79,0.08)] text-[#FF4D4F] border border-[#FF4D4F]/35 text-xs font-medium rounded-[8px] transition active:scale-95 cursor-pointer"
                    title={`Rollback / Hoàn tác chốt Tuần ${selectedWeek}, khôi phục lại toàn bộ dữ liệu task để kiểm tra lại`}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Rollback Tuần {selectedWeek}</span>
                  </button>
                )}
            </div>
          </div>

          {/* Saho Tab Navigation Bar */}
          <div className="flex items-center gap-1 bg-white/85 dark:bg-slate-900/80 p-1 rounded-[8px] border border-[#E8E9EF] dark:border-slate-800 w-full sm:w-fit overflow-x-auto no-scrollbar">
            <button
              onClick={() => setSubTab('MY_TASKS')}
              className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 h-[30px] px-3 rounded-[6px] text-[13px] font-medium transition-all active:scale-95 whitespace-nowrap cursor-pointer ${
                subTab === 'MY_TASKS'
                  ? 'bg-[#1890FF] text-white shadow-xs'
                  : 'text-[#838899] dark:text-slate-300 hover:text-[#1890FF] hover:bg-[rgba(64,169,255,0.08)]'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Task Của Tôi</span>
            </button>
            <button
              onClick={() => setSubTab('ALL_TASKS')}
              className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 h-[30px] px-3 rounded-[6px] text-[13px] font-medium transition-all active:scale-95 whitespace-nowrap cursor-pointer ${
                subTab === 'ALL_TASKS'
                  ? 'bg-[#1890FF] text-white shadow-xs'
                  : 'text-[#838899] dark:text-slate-300 hover:text-[#1890FF] hover:bg-[rgba(64,169,255,0.08)]'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Tất Cả Công Việc</span>
            </button>
            {isSunday && (
              <button
                onClick={() => setSubTab('DEFINE_NEXT_WEEK')}
                className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 h-[30px] px-3 rounded-[6px] text-[13px] font-medium transition-all active:scale-95 whitespace-nowrap cursor-pointer ${
                  subTab === 'DEFINE_NEXT_WEEK'
                    ? 'bg-[#1890FF] text-white shadow-xs'
                    : 'text-[#838899] dark:text-slate-300 hover:text-[#1890FF] hover:bg-[rgba(64,169,255,0.08)]'
                }`}
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                <span>Define Tuần {selectedWeek + 1}</span>
              </button>
            )}
          </div>
        </div>

        {/* Right KPI Cards (4 Saho Stat Cards matching Card-Analyze-EmployeeProfile) */}
        {(() => {
          const doneCount = filteredTasks.filter((t) => getEffectiveTaskStatus(t) === 'Done').length;
          const inProgCount = filteredTasks.filter((t) => getEffectiveTaskStatus(t) === 'In Progress').length;
          const hasAnyReported = filteredTasks.some((t) => !!t.lastSubmittedAt);
          const displayEffort = hasAnyReported ? totalActualEffort : totalEstimatedEffort;
          const pctDone = filteredTasks.length > 0 ? Math.round((doneCount / filteredTasks.length) * 100) : 0;

          return (
            <div className="xl:col-span-6 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4 gap-3">
              <div className="bg-[#F8FAFB] dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[8px] p-3 flex flex-col justify-between min-h-[104px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200 truncate">
                    Tổng đầu việc
                  </span>
                  <Layers className="w-4 h-4 text-[#1890FF] shrink-0" />
                </div>
                <div>
                  <p className="text-[26px] font-bold text-[#1D202A] dark:text-white leading-tight tabular-nums">
                    {filteredTasks.length}
                  </p>
                  <p className="text-[11px] text-[#A2A6B4] mt-0.5">Theo bộ lọc</p>
                </div>
              </div>

              <div className="bg-[#F8FAFB] dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[8px] p-3 flex flex-col justify-between min-h-[104px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200 truncate">
                    Đang làm
                  </span>
                  <Clock className="w-4 h-4 text-[#FFA940] shrink-0" />
                </div>
                <div>
                  <p className="text-[26px] font-bold text-[#1D202A] dark:text-white leading-tight tabular-nums">
                    {inProgCount}
                  </p>
                  <p className="text-[11px] text-[#1890FF] font-medium mt-0.5">In Progress</p>
                </div>
              </div>

              <div className="bg-[#F8FAFB] dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[8px] p-3 flex flex-col justify-between min-h-[104px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200 truncate">
                    Hoàn thành
                  </span>
                  <ShieldCheck className="w-4 h-4 text-[#0AB185] shrink-0" />
                </div>
                <div>
                  <p className="text-[26px] font-bold text-[#1D202A] dark:text-white leading-tight tabular-nums">
                    {doneCount}
                  </p>
                  <p className="text-[11px] text-[#0AB185] font-bold mt-0.5">{pctDone}% hoàn tất</p>
                </div>
              </div>

              <div className="bg-[#F8FAFB] dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[8px] p-3 flex flex-col justify-between min-h-[104px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200 truncate">
                    Tổng Effort
                  </span>
                  <Award className="w-4 h-4 text-[#0AB185] shrink-0" />
                </div>
                <div>
                  <p className="text-[26px] font-bold text-[#1890FF] dark:text-sky-400 leading-tight tabular-nums font-mono">
                    {displayEffort}h
                  </p>
                  <p className="text-[11px] text-[#A2A6B4] mt-0.5 font-mono">
                    est: {totalEstimatedEffort}h
                  </p>
                </div>
              </div>
            </div>
          );
        })()}
      </div>

      {subTab === 'DEFINE_NEXT_WEEK' && isSunday ? (
        <NextWeekDefineView onOpenTaskModal={(t, w, a) => onOpenTaskModal?.(t, w, a)} />
      ) : (
        <>
          {/* Filter Toolbar (Figma Input h-[32px] + Dropdowns) */}
          <div className="bg-[#F8FAFB] dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-3 sm:p-4 space-y-3">
            {/* MOBILE COMPACT SEARCH & FILTER BUTTON ROW (< sm) */}
            <div className="flex sm:hidden items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#838899] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Tìm kiếm task, mã task..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full h-[34px] bg-white dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] pl-9 pr-8 text-[13px] text-[#1D202A] dark:text-slate-200 placeholder-[#838899] focus:outline-none focus:border-[#1890FF] focus:shadow-[0_0_0_3px_#E6F7FF]"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#A2A6B4] hover:text-[#1D202A] p-0.5"
                    title="Xóa tìm kiếm"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Round Filter Button */}
              <button
                onClick={() => setIsMobileFilterOpen(true)}
                className={`relative w-[34px] h-[34px] rounded-[8px] flex items-center justify-center border transition-all shrink-0 cursor-pointer active:scale-95 ${
                  activeFilterCount > 0
                    ? 'bg-[#1890FF] border-[#1890FF] text-white'
                    : 'bg-white hover:border-[#A2A6B4] border-[#E8E9EF] text-[#838899]'
                }`}
                title="Mở bộ lọc tìm kiếm"
              >
                <SlidersHorizontal className="w-4 h-4" />
                {activeFilterCount > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#FF4D4F] text-white text-[9px] font-bold flex items-center justify-center border-2 border-white">
                    {activeFilterCount}
                  </span>
                )}
              </button>
            </div>

            {/* DESKTOP INLINE FILTER GRID (>= sm) */}
            <div
              className={`hidden sm:grid gap-2.5 ${
                subTab === 'ALL_TASKS'
                  ? 'grid-cols-2 md:grid-cols-4 lg:grid-cols-5'
                  : 'grid-cols-3'
              }`}
            >
              {/* Search */}
              <div className="relative col-span-1 md:col-span-1">
                <Search className="w-4 h-4 text-[#838899] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Tìm kiếm task, mã task..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full h-[32px] bg-white dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] pl-9 pr-8 text-[13px] text-[#1D202A] dark:text-slate-200 placeholder-[#838899] focus:outline-none focus:border-[#1890FF] focus:shadow-[0_0_0_3px_#E6F7FF] transition"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#A2A6B4] hover:text-[#1D202A] p-0.5 cursor-pointer"
                    title="Xóa tìm kiếm"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Role Filter (only on ALL_TASKS) */}
              {subTab === 'ALL_TASKS' && (
                <div className="w-full">
                  <Dropdown
                    value={selectedRole}
                    onChange={handleRoleChange}
                    options={roleOptions}
                    className="w-full"
                  />
                </div>
              )}

              {/* Account Filter */}
              {subTab === 'ALL_TASKS' && (
                <div className="w-full">
                  <Dropdown
                    value={selectedAccount}
                    onChange={setSelectedAccount}
                    options={accountOptions}
                    className="w-full"
                  />
                </div>
              )}

              {/* Milestone Filter */}
              <div className="w-full">
                <Dropdown
                  value={selectedMilestone}
                  onChange={setSelectedMilestone}
                  options={milestoneOptions}
                  className="w-full"
                />
              </div>

              {/* Status Filter */}
              <div className="w-full">
                <Dropdown
                  value={selectedStatus}
                  onChange={(val) => setSelectedStatus(val as TaskStatus | 'ALL')}
                  options={statusOptions}
                  className="w-full"
                />
              </div>
            </div>
          </div>

          {/* Task List Container (Observed by tableContainerRef for Floating Bar detection) */}
          <div ref={tableContainerRef} style={{ overflowAnchor: 'none' }} className="space-y-4">
            {/* DESKTOP VIEW: Saho Table Grid */}
            {(deviceType === 'desktop' || deviceType === 'all') && (
              <div className="hidden md:block bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] overflow-hidden shadow-[0_1px_2px_rgba(29,32,42,0.03)]">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px] border-collapse">
                    <thead className="h-[40px] bg-[rgba(73,82,106,0.03)] dark:bg-slate-800/70 border-b border-[#E8E9EF] dark:border-slate-800 text-[#838899] dark:text-slate-400 text-[12px] font-semibold uppercase tracking-wide">
                      <tr>
                        <th className="py-3.5 px-4 w-12 text-center">STT</th>
                        <th className="py-3.5 px-4 min-w-[280px]">Task Name (Bấm xem chi tiết)</th>
                        <th className="py-3.5 px-3 w-24">Role</th>
                        <th className="py-3.5 px-3 w-24 text-center">Effort (h)</th>
                        <th className={`py-3.5 px-3 text-center ${isReportColumnMode ? 'w-32' : 'w-28'}`}>
                          {isReportColumnMode ? 'Báo cáo' : 'Status'}
                        </th>
                        <th className="py-3.5 px-3 w-36">Account</th>
                        <th className="py-3.5 px-3 w-36">Tiến độ (%)</th>
                        <th className="py-3.5 px-3 w-36 text-center">End Date</th>
                        <th className="py-3.5 px-4 min-w-[130px] w-36 text-right">Thao tác</th>
                      </tr>
                    </thead>

                    {filteredTasks.length === 0 ? (
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                        <tr>
                          <td colSpan={9} className="py-12 text-center text-slate-400">
                            {subTab === 'MY_TASKS'
                              ? 'Bạn chưa được phân công đầu việc nào phù hợp với bộ lọc.'
                              : 'Không tìm thấy đầu việc nào phù hợp.'}
                          </td>
                        </tr>
                      </tbody>
                    ) : subTab === 'ALL_TASKS' ? (
                      displayedRoleGroups.map((group) => {
                        const cfg = group.cfg;
                        const groupTotalEst = group.groupTotalEst;
                        const groupTotalActual = group.groupTotalActual;
                        const totalRoleTaskCount = group.accountGroups.reduce((acc, ag) => acc + ag.accTasks.length, 0);

                        return (
                          <tbody key={`role-group-${group.role}`} className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                            {/* Role Section Header */}
                            <tr id={`role-section-${group.role}`} className="scroll-mt-20 select-none">
                              <td colSpan={9} className={`py-2.5 px-4 ${cfg.bg} border-y ${cfg.border} shadow-2xs`}>
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2.5">
                                  <span className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold border ${cfg.badgeBg}`}>
                                    {group.role}
                                  </span>
                                  <span className={`text-xs font-bold ${cfg.text} tracking-tight`}>
                                    {cfg.label}
                                  </span>
                                  <span className="text-[10px] text-slate-600 dark:text-slate-300 font-semibold bg-white/90 dark:bg-slate-800/90 px-2 py-0.5 rounded-full border border-slate-200/70 dark:border-slate-700">
                                    {totalRoleTaskCount} đầu việc
                                  </span>
                                  {group.unassignedMembers.length > 0 && (
                                    <RoleUnassignedMembersTag
                                      roleCode={group.role}
                                      roleLabel={cfg.label}
                                      unassignedUsers={group.unassignedMembers}
                                      unassignedTasksCount={group.unassignedTasks.length}
                                      selectedWeek={selectedWeek}
                                      selectedYear={selectedYear}
                                      canManage={canManageRoleGroup(group.role)}
                                      onOpenAssignModal={(targetUser) => {
                                        setAssigningMember({
                                          user: targetUser,
                                          roleCode: group.role,
                                          roleLabel: cfg.label,
                                          unassignedTasks: group.unassignedTasks,
                                        });
                                      }}
                                    />
                                  )}
                                </div>

                                <div className="flex items-center gap-3 text-xs">
                                  <span className="text-slate-600 dark:text-slate-400 text-[11px]">
                                    Tổng Effort:{' '}
                                    <strong className="text-indigo-600 dark:text-indigo-400 font-mono font-bold">
                                      {groupTotalActual > 0 ? groupTotalActual : groupTotalEst}h
                                    </strong>
                                    {groupTotalActual > 0 && groupTotalActual !== groupTotalEst && (
                                      <span className="text-slate-400 dark:text-slate-400 font-mono ml-1">
                                        (est: {groupTotalEst}h)
                                      </span>
                                    )}
                                  </span>
                                </div>
                              </div>
                            </td>
                          </tr>

                          {/* Group Tasks by Account */}
                          {group.accountGroups.map((accGroup, accIdx) => (
                            <React.Fragment key={`acc-group-${group.role}-${accGroup.acc || 'unassigned'}`}>
                              {accIdx > 0 && (
                                <tr className="h-4 bg-slate-50/60 dark:bg-slate-900/90 border-y border-slate-100/80 dark:border-slate-800 select-none">
                                  <td colSpan={9} className="h-4 p-0 border-0 bg-slate-50/60 dark:bg-slate-900/90"></td>
                                </tr>
                              )}
                              {accGroup.rootAccTasks.map((t) => {
                                const displayIdx = taskSttMap.get(t.id) || 1;
                                const visibleSubtasks = accGroup.visibleSubtasksMap.get(t.id) || [];
                                const rowCollapseKey = `${group.role}:${accGroup.acc || 'unassigned'}:${t.id}`;
                                const isCollapsed = collapsedParentIds.has(rowCollapseKey);
                                return (
                                  <React.Fragment key={rowCollapseKey}>
                                    {renderTaskRow(
                                      t,
                                      displayIdx,
                                      accGroup.acc || undefined,
                                      false,
                                      visibleSubtasks.length > 0,
                                      false,
                                      rowCollapseKey
                                    )}
                                    {visibleSubtasks.map((st, stIdx) =>
                                      renderTaskRow(
                                        st,
                                        displayIdx,
                                        accGroup.acc || undefined,
                                        true,
                                        false,
                                        stIdx === visibleSubtasks.length - 1,
                                        rowCollapseKey,
                                        isCollapsed
                                      )
                                    )}
                                  </React.Fragment>
                                );
                              })}
                            </React.Fragment>
                          ))}
                        </tbody>
                      );
                    })
                  ) : (
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                      {displayedMyTasks.map((t, idx) => {
                        const displayIdx = taskSttMap.get(t.id) || (idx + 1);
                        const visibleSubtasks = preparedScheduleData.myTasks?.visibleSubtasksMap.get(t.id) || [];
                        const rowCollapseKey = `mine:${t.id}`;
                        const isCollapsed = collapsedParentIds.has(rowCollapseKey);
                        return (
                          <React.Fragment key={rowCollapseKey}>
                            {renderTaskRow(
                              t,
                              displayIdx,
                              currentUser?.account,
                              false,
                              visibleSubtasks.length > 0,
                              false,
                              rowCollapseKey
                            )}
                            {visibleSubtasks.map((st, stIdx) =>
                              renderTaskRow(
                                st,
                                displayIdx,
                                currentUser?.account,
                                true,
                                false,
                                stIdx === visibleSubtasks.length - 1,
                                rowCollapseKey,
                                isCollapsed
                              )
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  )}

                  {/* Table Footer Totals */}
                  <tfoot>
                    <tr className="bg-[#F8FAFB] dark:bg-slate-800/60 border-t border-[#E8E9EF] dark:border-slate-800 text-[#1D202A] dark:text-slate-200 font-semibold">
                      <td colSpan={3} className="py-3 px-4 text-right uppercase text-[11px] tracking-wider text-[#838899]">
                        Tổng Cộng ({filteredTasks.length} task):
                      </td>
                      <td className="py-3 px-3 text-center font-mono text-[#1890FF] font-bold">
                        {filteredTasks.some((t) => !!t.lastSubmittedAt)
                          ? `${totalActualEffort}h`
                          : `${totalEstimatedEffort}h`}
                        {filteredTasks.some((t) => !!t.lastSubmittedAt) &&
                          totalActualEffort !== totalEstimatedEffort && (
                            <span className="text-[10px] text-slate-400 font-normal ml-1 font-mono">
                              (est: {totalEstimatedEffort}h)
                            </span>
                          )}
                      </td>
                      <td colSpan={5}></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
            )}

          {/* MOBILE VIEW: Card List */}
          {(deviceType === 'mobile' || deviceType === 'all') && (
            <div className="md:hidden space-y-3">
              {filteredTasks.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-slate-400 text-xs">
                  {subTab === 'MY_TASKS'
                    ? 'Bạn chưa được phân công đầu việc nào phù hợp với bộ lọc.'
                    : 'Không tìm thấy đầu việc nào phù hợp.'}
                </div>
              ) : subTab === 'ALL_TASKS' ? (
                displayedRoleGroups.map((group) => {
                  const cfg = group.cfg;
                  const groupTotalEst = group.groupTotalEst;
                  const groupTotalActual = group.groupTotalActual;
                  const totalRoleTaskCount = group.accountGroups.reduce((acc, ag) => acc + ag.accTasks.length, 0);

                  return (
                    <div key={`mobile-role-${group.role}`} className="space-y-2.5">
                      {/* Mobile Role Group Header */}
                      <div
                        id={`mobile-role-section-${group.role}`}
                        className={`scroll-mt-16 ${cfg.bg} border ${cfg.border} p-2.5 sm:p-3 rounded-2xl flex items-center justify-between shadow-2xs gap-2 flex-wrap`}
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-wrap">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border shrink-0 ${cfg.badgeBg}`}>
                            {group.role}
                          </span>
                          <span className={`text-xs font-bold ${cfg.text} truncate`}>
                            {cfg.mobileLabel}
                          </span>
                          {group.unassignedMembers.length > 0 && (
                            <RoleUnassignedMembersTag
                              roleCode={group.role}
                              roleLabel={cfg.mobileLabel}
                              unassignedUsers={group.unassignedMembers}
                              unassignedTasksCount={group.unassignedTasks.length}
                              selectedWeek={selectedWeek}
                              selectedYear={selectedYear}
                              canManage={canManageRoleGroup(group.role)}
                              onOpenAssignModal={(targetUser) => {
                                setAssigningMember({
                                  user: targetUser,
                                  roleCode: group.role,
                                  roleLabel: cfg.label,
                                  unassignedTasks: group.unassignedTasks,
                                });
                              }}
                            />
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] shrink-0">
                          <span className="bg-white/90 dark:bg-slate-800 px-2.5 py-0.5 rounded-full font-semibold text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 whitespace-nowrap">
                            {totalRoleTaskCount} task
                          </span>
                          <span className="font-mono font-bold text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                            {groupTotalActual > 0 ? groupTotalActual : groupTotalEst}h
                          </span>
                        </div>
                      </div>

                      {/* Account Subgroups / Task Cards */}
                      <div className="space-y-2.5">
                        {group.accountGroups.map((accGroup) => (
                          <div key={`mobile-acc-${group.role}-${accGroup.acc || 'unassigned'}`} className="space-y-2">
                            {group.accountGroups.length > 1 && (
                              <div className="flex items-center gap-2 pt-1">
                                {!accGroup.acc ? (
                                  <span className="text-[11px] font-bold bg-amber-50 dark:bg-amber-950/60 px-2.5 py-0.5 rounded-full border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300">
                                    👤 Chưa giao ({accGroup.accTasks.length})
                                  </span>
                                ) : (
                                  <span className={`text-[11px] font-bold bg-slate-100 dark:bg-slate-800 px-2.5 py-0.5 rounded-full border border-slate-200 dark:border-slate-700 ${getUserRoleColorClass(accGroup.accRole)}`}>
                                    👤 {accGroup.acc} ({accGroup.accTasks.length})
                                  </span>
                                )}
                                <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
                              </div>
                            )}
                            {accGroup.rootAccTasks.map((t) => {
                              const displayIdx = taskSttMap.get(t.id) || 1;
                              const visibleSubtasks = accGroup.visibleSubtasksMap.get(t.id) || [];
                              const rowCollapseKey = `mobile:${group.role}:${accGroup.acc || 'unassigned'}:${t.id}`;
                              const isCollapsed = collapsedParentIds.has(rowCollapseKey);
                              return (
                                <React.Fragment key={rowCollapseKey}>
                                  {renderMobileTaskCard(t, displayIdx, accGroup.acc || undefined, false, visibleSubtasks.length > 0, rowCollapseKey)}
                                  {visibleSubtasks.length > 0 && (
                                    <div
                                      data-subtask-of={rowCollapseKey}
                                      aria-hidden={isCollapsed || undefined}
                                      className={`grid transition-[grid-template-rows,opacity] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                                        isCollapsed ? 'grid-rows-[0fr] opacity-0 pointer-events-none' : 'grid-rows-[1fr] opacity-100'
                                      }`}
                                    >
                                      <div className="overflow-hidden min-h-0">
                                        <div data-subtask-inner className="pl-3.5 border-l-[1.5px] border-[#D0D5DF] dark:border-slate-700 space-y-2 pt-1">
                                          {visibleSubtasks.map((st) =>
                                            renderMobileTaskCard(st, displayIdx, accGroup.acc || undefined, true, false, rowCollapseKey)
                                          )}
                                        </div>
                                      </div>
                                    </div>
                                  )}
                                </React.Fragment>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })
              ) : (
                displayedMyTasks.map((t, idx) => {
                  const displayIdx = taskSttMap.get(t.id) || (idx + 1);
                  const visibleSubtasks = preparedScheduleData.myTasks?.visibleSubtasksMap.get(t.id) || [];
                  const rowCollapseKey = `mobile-mine:${t.id}`;
                  const isCollapsed = collapsedParentIds.has(rowCollapseKey);
                  return (
                    <React.Fragment key={rowCollapseKey}>
                      {renderMobileTaskCard(t, displayIdx, currentUser?.account, false, visibleSubtasks.length > 0, rowCollapseKey)}
                      {visibleSubtasks.length > 0 && (
                        <div
                          data-subtask-of={rowCollapseKey}
                          aria-hidden={isCollapsed || undefined}
                          className={`grid transition-[grid-template-rows,opacity] duration-[240ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                            isCollapsed ? 'grid-rows-[0fr] opacity-0 pointer-events-none' : 'grid-rows-[1fr] opacity-100'
                          }`}
                        >
                          <div className="overflow-hidden min-h-0">
                            <div data-subtask-inner className="pl-3.5 border-l-[1.5px] border-[#D0D5DF] dark:border-slate-700 space-y-2 pt-1">
                              {visibleSubtasks.map((st) =>
                                renderMobileTaskCard(st, displayIdx, currentUser?.account, true, false, rowCollapseKey)
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </React.Fragment>
                  );
                })
              )}

              {/* Mobile Summary Card */}
              {filteredTasks.length > 0 && (
                <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-4 flex items-center justify-between">
                  <span className="text-xs font-bold text-[#838899] dark:text-slate-300">
                    Tổng cộng ({filteredTasks.length} task):
                  </span>
                  <div className="text-right">
                    <span className="font-mono font-bold text-[#1890FF] dark:text-sky-400 text-sm">
                      {filteredTasks.some((t) => !!t.lastSubmittedAt) ? `${totalActualEffort}h` : `${totalEstimatedEffort}h`}
                    </span>
                    {filteredTasks.some((t) => !!t.lastSubmittedAt) && totalActualEffort !== totalEstimatedEffort && (
                      <span className="text-[10px] text-[#A2A6B4] font-normal ml-1 font-mono">
                        (est: {totalEstimatedEffort}h)
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Progressive Loading Sentinel Indicator */}
          {hasMoreItems && (
            <div
              ref={sentinelRef}
              className="w-full py-4 flex items-center justify-center gap-2 text-xs text-[#838899] dark:text-slate-400 select-none animate-pulse"
            >
              <div className="w-4 h-4 border-2 border-[#1890FF] border-t-transparent rounded-full animate-spin" />
              <span>Đang hiển thị thêm công việc...</span>
              <button
                type="button"
                onClick={() => {
                  setVisibleRoleCount(preparedScheduleData.roleGroups.length);
                  setVisibleMyTasksCount(preparedScheduleData.myTasks?.rootFilteredTasks.length || 9999);
                }}
                className="ml-2 text-[#1890FF] dark:text-sky-400 underline hover:text-[#40A9FF] font-semibold cursor-pointer"
              >
                (Tải tất cả ngay)
              </button>
            </div>
          )}
            {/* Dynamic bottom cushion so collapsing Main tasks near the bottom never shifts their position */}
            {accordionBottomCushion > 0 && (
              <div style={{ height: accordionBottomCushion }} aria-hidden="true" />
            )}
          </div>
        </>
      )}

      {/* MOBILE FILTER MODAL / BOTTOM SHEET */}
      <Modal
        isOpen={isMobileFilterOpen}
        onClose={() => setIsMobileFilterOpen(false)}
        size="md"
        bodyClassName="space-y-4 text-xs"
        icon={
          <div className="w-8 h-8 rounded-[8px] bg-[rgba(24,144,255,0.12)] dark:bg-sky-950/60 text-[#1890FF] dark:text-[#40A9FF] flex items-center justify-center">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
        }
        title="Bộ Lọc Công Việc"
        description={activeFilterCount > 0 ? `Đang chọn ${activeFilterCount} bộ lọc` : 'Tất cả điều kiện mặc định'}
        footer={
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleResetFilters}
              className="saho-modal-btn-secondary flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Đặt lại
            </button>

            <button
              type="button"
              onClick={() => setIsMobileFilterOpen(false)}
              className="saho-modal-btn-primary flex-1 text-center"
            >
              Áp Dụng ({filteredTasks.length} task)
            </button>
          </div>
        }
      >
        {/* Role Filter (if ALL_TASKS) */}
        {subTab === 'ALL_TASKS' && (
          <div className="space-y-1.5">
            <label className="font-bold text-slate-700 dark:text-slate-200 block">
              Vị Trí Chuyên Môn (Role):
            </label>
            <Dropdown
              value={selectedRole}
              onChange={handleRoleChange}
              options={roleOptions}
              className="w-full"
              buttonClassName="py-2.5 px-3 text-xs bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 font-medium"
            />
          </div>
        )}

        {/* Account Filter (if ALL_TASKS) */}
        {subTab === 'ALL_TASKS' && (
          <div className="space-y-1.5">
            <label className="font-bold text-slate-700 dark:text-slate-200 block">
              Thành Viên Phụ Trách:
            </label>
            <Dropdown
              value={selectedAccount}
              onChange={setSelectedAccount}
              options={accountOptions}
              className="w-full"
              buttonClassName="py-2.5 px-3 text-xs bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 font-medium"
            />
          </div>
        )}

        {/* Milestone Filter */}
        <div className="space-y-1.5">
          <label className="font-bold text-slate-700 dark:text-slate-200 block">
            Cột Mốc (Milestone):
          </label>
          <Dropdown
            value={selectedMilestone}
            onChange={setSelectedMilestone}
            options={milestoneOptions}
            className="w-full"
            buttonClassName="py-2.5 px-3 text-xs bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 font-medium"
          />
        </div>

        {/* Status Filter */}
        <div className="space-y-1.5">
          <label className="font-bold text-slate-700 dark:text-slate-200 block">
            Trạng Thái Task:
          </label>
          <Dropdown
            value={selectedStatus}
            onChange={(val) => setSelectedStatus(val as TaskStatus | 'ALL')}
            options={statusOptions}
            className="w-full"
            buttonClassName="py-2.5 px-3 text-xs bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 font-medium"
          />
        </div>
      </Modal>

      {/* Task Discussion Modal (Only Notes & Stream) */}
      <TaskDiscussionModal
        task={discussingTask}
        isOpen={!!discussingTask}
        onClose={() => setDiscussingTask(null)}
        onOpenFullDetail={(t) => handleTaskClick(t)}
      />

      {/* Task Detail Modal with Notes */}
      <TaskDetailModal
        task={viewingDetailTask}
        isOpen={!!viewingDetailTask}
        onClose={() => setViewingDetailTask(null)}
        onOpenReport={(t) => {
          setViewingDetailTask(null);
          setReportingTask(t);
        }}
        onEditTask={(t) => {
          setViewingDetailTask(null);
          onOpenTaskModal?.(
            t,
            t.requestedWeekNumber || t.weekNumber,
            t.assignmentRequestedBy || t.assigneeAccount
          );
        }}
        onSelectTask={(t) => setViewingDetailTask(t)}
        onOpenCreateSubtask={(parent) => {
          setViewingDetailTask(null);
          onOpenTaskModal?.(
            undefined,
            parent.weekNumber || selectedWeek,
            undefined,
            parent.role,
            parent
          );
        }}
      />

      {/* Ticket Detail Modal */}
      <TicketDetailModal
        ticket={viewingTicket}
        isOpen={!!viewingTicket}
        onClose={() => setViewingTicket(null)}
      />

      {/* Weekly Report Modal */}
      <WeeklyReportModal
        task={reportingTask}
        isOpen={!!reportingTask}
        onClose={() => setReportingTask(null)}
      />

      {/* Assign Task to Unassigned Member Modal */}
      {assigningMember && (
        <AssignTaskToMemberModal
          isOpen={!!assigningMember}
          targetUser={assigningMember.user}
          roleCode={assigningMember.roleCode}
          roleLabel={assigningMember.roleLabel}
          unassignedTasks={assigningMember.unassignedTasks}
          selectedWeek={selectedWeek}
          selectedYear={selectedYear}
          onClose={() => setAssigningMember(null)}
          onAssignTask={(task, user) => {
            updateTask(task.id, {
              assigneeAccount: user.account,
              weekNumber: selectedWeek,
              year: selectedYear,
            });
            setAssigningMember(null);
          }}
          onCreateNewTask={(user, roleCode) => {
            setAssigningMember(null);
            onOpenTaskModal?.(undefined, selectedWeek, user.account, roleCode);
          }}
        />
      )}

      {/* AI Executive Weekly Summary Modal */}
      <AIWeeklySummaryModal
        isOpen={isAIWeeklySummaryOpen}
        onClose={() => setIsAIWeeklySummaryOpen(false)}
        weekNumber={selectedWeek}
        year={selectedYear}
        tasks={tasks}
      />
    </div>
  );
};

export const WorkScheduleTable = React.memo(WorkScheduleTableInner);

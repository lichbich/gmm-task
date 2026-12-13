import React, { useState, useMemo, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../context/AppContext';
import {
  parseSahoRoute,
  pushPageUrl,
  useSyncModalUrl,
  readUrlFilterParam,
  buildFilterUrl,
  useSyncFilterUrl,
  subscribeSahoRoutePopState,
} from '../lib/sahoUrl';
import {
  Milestone,
  Task,
  TaskStatus,
  Specialization,
  Ticket,
  User,
  isSpecializationMatchingRole,
  isRoleMatched,
  isUserDisabled,
  normalizeRoleToken,
  getUserRoleColorClass,
  isUserPM,
  isUserAdminOrPM,
  getTodayDateOnlyString,
} from '../types/task';
import { TaskModal } from './TaskModal';
import { TaskDetailModal } from './TaskDetailModal';
import { TaskDiscussionModal } from './TaskDiscussionModal';
import { TicketDetailModal } from './TicketDetailModal';
import {
  ListOrdered,
  Plus,
  Check,
  CheckCircle2,
  UserCheck,
  GripVertical,
  Edit2,
  Trash2,
  Layers,
  Inbox,
  Flag,
  FolderOpen,
  MessageSquare,
  FileText,
  Flame,
  Copy,
  ChevronDown,
  ChevronUp,
  Calendar,
  Clock,
  Ticket as TicketIcon,
  CornerDownRight,
  ChevronRight,
  Search,
  X,
  Target,
  Package,
  ShieldCheck,
  ArrowRight,
  Hand,
  User as UserIcon,
  MoreVertical,
} from 'lucide-react';
import { Dropdown } from './common/Dropdown';
import { DatePicker } from './common/DatePicker';
import { SahoCheckbox, SahoProgressLine, SahoStatusTag } from './common/SahoControls';
import { UserAvatar } from './common/UserAvatar';
import { isSubtask, isParentTask, getSubtasksOfParent, calculateParentMetrics } from '../lib/subtaskHelper';
import { getEffectiveTaskCode } from '../lib/taskCodeHelper';
import { RoleUnassignedMembersTag } from './common/RoleUnassignedMembersTag';
import { FormattedTaskTitle } from './common/FormattedTaskTitle';
import { stripMarkdownForSearch } from '../lib/textFormattingHelper';
import { AssignTaskToMemberModal } from './common/AssignTaskToMemberModal';

// Helper to parse deliverable lines/bullets/commas into individual clean items
const parseDeliverables = (raw?: string): string[] => {
  if (!raw || !raw.trim()) return [];
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const items: string[] = [];

  for (const line of lines) {
    const cleanLine = line.replace(/^[-•*–—\d+.)\]]+\s*/, '').trim();
    if (!cleanLine) continue;

    if (lines.length === 1 && (cleanLine.includes(',') || cleanLine.includes(';'))) {
      const subItems = cleanLine
        .split(/[,;]/)
        .map((s) => s.trim().replace(/^[-•*–—\d+.)\]]+\s*/, ''))
        .filter(Boolean);
      items.push(...subItems);
    } else {
      items.push(cleanLine);
    }
  }

  return items;
};

// Helper to format deadline and compute relative status (overdue, urgent, upcoming)
const formatDeadlineBadge = (deadlineStr?: string) => {
  if (!deadlineStr || !deadlineStr.trim()) return null;
  const raw = deadlineStr.trim();
  const parts = raw.split('-');
  let d: Date;
  if (parts.length === 3) {
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);
    d = new Date(y, m, day);
  } else {
    d = new Date(raw);
  }

  if (isNaN(d.getTime())) {
    return {
      text: `Hạn chót: ${raw}`,
      isOverdue: false,
      isUrgent: false,
      daysDiff: null,
    };
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(d);
  target.setHours(0, 0, 0, 0);

  const diffMs = target.getTime() - today.getTime();
  const daysDiff = Math.round(diffMs / (1000 * 60 * 60 * 24));

  const day = String(target.getDate()).padStart(2, '0');
  const month = String(target.getMonth() + 1).padStart(2, '0');
  const year = target.getFullYear();
  const dateFormatted = `${day}/${month}/${year}`;

  if (daysDiff < 0) {
    return {
      text: `Hạn chót: ${dateFormatted} (Quá hạn ${Math.abs(daysDiff)} ngày)`,
      isOverdue: true,
      isUrgent: false,
      daysDiff,
    };
  } else if (daysDiff === 0) {
    return {
      text: `Hạn chót: ${dateFormatted} (Hôm nay)`,
      isOverdue: false,
      isUrgent: true,
      daysDiff: 0,
    };
  } else if (daysDiff <= 3) {
    return {
      text: `Hạn chót: ${dateFormatted} (Còn ${daysDiff} ngày)`,
      isOverdue: false,
      isUrgent: true,
      daysDiff,
    };
  } else {
    return {
      text: `Hạn chót: ${dateFormatted} (Còn ${daysDiff} ngày)`,
      isOverdue: false,
      isUrgent: false,
      daysDiff,
    };
  }
};

interface MilestonesViewProps {
  isActive?: boolean;
}

export const MilestonesView: React.FC<MilestonesViewProps> = ({ isActive = true }) => {
  const {
    milestones,
    addMilestone,
    updateMilestone,
    deleteMilestone,
    tasks,
    duplicateTask,
    updateTask,
    reorderTasksInMilestone,
    deleteTask,
    deleteTasks,
    currentUser,
    confirmDialog,
    hasUnreadNote,
    markNoteAsRead,
    canEditTask,
    roles,
    users,
    requestTaskAssignment,
    selectedWeek,
    selectedYear,
  } = useApp();

  // Sub-tabs: Milestones vs Ad-hoc tasks (Default to URL route -> localStorage -> ADHOC)
  const [subTab, setSubTabState] = useState<'MILESTONES' | 'ADHOC'>(() => {
    if (typeof window !== 'undefined') {
      try {
        const parsed = parseSahoRoute(window.location.pathname, window.location.search);
        if (parsed.milestoneSubTab) return parsed.milestoneSubTab;
        const saved = localStorage.getItem('saho_milestones_subtab');
        if (saved === 'MILESTONES' || saved === 'ADHOC') return saved;
      } catch {}
    }
    return 'ADHOC';
  });

  const MILESTONE_PATHS = ['/milestones', '/milestones/adhoc'];

  // Find default matching role for current user based on their specializations
  const getInitialRoleForUser = (): string => {
    if (!currentUser) return roles[0]?.code || 'BA';
    const userSpecs = currentUser.specializations || [];

    // 1. Check direct or fuzzy match in roles list
    for (const spec of userSpecs) {
      const directMatch = roles.find((r) => r.code.toLowerCase() === spec.toLowerCase());
      if (directMatch) return directMatch.code;

      const fuzzyMatch = roles.find(
        (r) => spec.toLowerCase().includes(r.code.toLowerCase()) || r.code.toLowerCase().includes(spec.toLowerCase())
      );
      if (fuzzyMatch) return fuzzyMatch.code;
    }

    // 2. Fallback to first role or BA
    return roles[0]?.code || 'BA';
  };

  const urlInitialRoleRef = useRef<string | null>(
    readUrlFilterParam(MILESTONE_PATHS, 'role')
  );
  const roleInitializedForUserRef = useRef<string | null>(
    urlInitialRoleRef.current ? '__url__' : null
  );

  const [adminSelectedRole, setAdminSelectedRole] = useState<string>(
    () => urlInitialRoleRef.current || 'BA'
  );

  // Initialize user's default role ONCE per logged-in user (never reset when Firebase refreshes roles,
  // and respect explicit ?role=... from the URL)
  React.useEffect(() => {
    if (!currentUser || roles.length === 0) return;

    if (roleInitializedForUserRef.current === '__url__') {
      // Normalize case if URL had e.g. ?role=des -> DES
      const matched = roles.find((r) =>
        isRoleMatched(r.code, adminSelectedRole, roles) ||
        isSpecializationMatchingRole(r.code, adminSelectedRole)
      );
      if (matched && matched.code !== adminSelectedRole) {
        setAdminSelectedRole(matched.code);
      }
      roleInitializedForUserRef.current = currentUser.id;
      return;
    }

    if (roleInitializedForUserRef.current === currentUser.id) return;

    const bestRole = getInitialRoleForUser();
    setAdminSelectedRole(bestRole);
    roleInitializedForUserRef.current = currentUser.id;
  }, [currentUser?.id, roles]);

  // Search query & Assignee filter initialized from URL query params
  const [searchQuery, setSearchQuery] = useState<string>(
    () => readUrlFilterParam(MILESTONE_PATHS, 'q') || ''
  );
  const [assigneeFilter, setAssigneeFilter] = useState<string>(
    () => readUrlFilterParam(MILESTONE_PATHS, 'member') || 'ALL'
  );

  const setSubTab = (newSubTab: 'MILESTONES' | 'ADHOC') => {
    setSubTabState(newSubTab);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('saho_milestones_subtab', newSubTab);
      } catch {}
      const targetBase = newSubTab === 'ADHOC' ? '/milestones/adhoc' : '/milestones';
      pushPageUrl(
        buildFilterUrl(targetBase, {
          role: adminSelectedRole,
          member: assigneeFilter !== 'ALL' ? assigneeFilter : undefined,
          q: searchQuery.trim() || undefined,
        })
      );
    }
  };

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    return subscribeSahoRoutePopState(({ parsed, search }) => {
      if (parsed.taskTab === 'milestones') {
        if (parsed.milestoneSubTab) {
          setSubTabState(parsed.milestoneSubTab);
        }
        const params = new URLSearchParams(search);
        const urlRole = params.get('role');
        if (urlRole) setAdminSelectedRole(urlRole);
        setAssigneeFilter(params.get('member') || 'ALL');
        setSearchQuery(params.get('q') || '');
      }
    });
  }, []);

  // Keep active filters synced to URL query string
  useSyncFilterUrl(
    isActive,
    subTab === 'ADHOC' ? '/milestones/adhoc' : '/milestones',
    {
      role: adminSelectedRole || undefined,
      member: assigneeFilter !== 'ALL' ? assigneeFilter : undefined,
      q: searchQuery.trim() || undefined,
    },
    { debounceKeys: ['q'], debounceMs: 300, matchPaths: MILESTONE_PATHS }
  );

  // Helper to normalize milestone title display
  const formatMilestoneTitle = (title: string, orderNumber: number): string => {
    if (!title) return `Milestone ${orderNumber}`;
    const match = title.match(/^Milestone\s+\d+\s*(:\s*.*)?$/i);
    if (match) {
      const rest = match[1] ? match[1] : '';
      return `Milestone ${orderNumber}${rest}`;
    }
    return title;
  };

  const [modalInitialRole, setModalInitialRole] = useState<Specialization | undefined>(undefined);
  const [modalDefaultAssignee, setModalDefaultAssignee] = useState<string | undefined>(undefined);
  const [modalDefaultWeek, setModalDefaultWeek] = useState<number | undefined>(undefined);

  const [isAddMsOpen, setIsAddMsOpen] = useState(false);
  const [msTitle, setMsTitle] = useState('');
  const [msGoal, setMsGoal] = useState('');
  const [msTimeline, setMsTimeline] = useState('');
  const [msDeadline, setMsDeadline] = useState('');
  const [msModuleCode, setMsModuleCode] = useState('');
  const [msDeliverable, setMsDeliverable] = useState('');

  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [parentTaskForSubtask, setParentTaskForSubtask] = useState<Task | null>(null);
  const [collapsedParentIds, setCollapsedParentIds] = useState<Set<string>>(new Set());
  const [targetMilestoneId, setTargetMilestoneId] = useState<string>('');
  const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
  const [viewingDetailTask, setViewingDetailTask] = useState<Task | null>(null);
  const [viewingTicket, setViewingTicket] = useState<Ticket | null>(null);
  const [discussingTask, setDiscussingTask] = useState<Task | null>(null);

  const toggleParentCollapse = (parentId: string) => {
    setCollapsedParentIds((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) {
        next.delete(parentId);
      } else {
        next.add(parentId);
      }
      return next;
    });
  };

  // Lắng nghe sự kiện đóng tất cả modal khi tour hướng dẫn bắt đầu
  React.useEffect(() => {
    const handleCloseAll = () => {
      setViewingDetailTask(null);
      setIsTaskModalOpen(false);
      setViewingTicket(null);
      setDiscussingTask(null);
      setIsAddMsOpen(false);
    };
    window.addEventListener('saho-close-all-modals', handleCloseAll);
    return () => window.removeEventListener('saho-close-all-modals', handleCloseAll);
  }, []);

  const [assigningMember, setAssigningMember] = useState<{
    user: User;
    roleCode: string;
    roleLabel: string;
    unassignedTasks: Task[];
  } | null>(null);

  // Check if a user belongs to a specific role/specialization (Admins are excluded from unassigned alerts)
  const isUserInRoleGroup = (u: User, roleCode: string): boolean => {
    if (!u || u.disabled || u.status === 'disabled') return false;
    if (u.role === 'Admin') return false;
    if (!roleCode || roleCode === 'ALL') return true;

    return (u.specializations || []).some((spec) => {
      return isSpecializationMatchingRole(spec, roleCode);
    });
  };

  const canManageRoleGroup = (roleCode: string): boolean => {
    if (!currentUser) return false;
    if (isUserAdminOrPM(currentUser)) return true;
    if (currentUser.role === 'Leader' || currentUser.role === 'Advisor') {
      if (!currentUser.specializations || currentUser.specializations.length === 0) return true;
      return currentUser.specializations.some((spec) => {
        return isSpecializationMatchingRole(spec, roleCode);
      });
    }
    return false;
  };

  const getRoleUnassignedData = (roleCode: string) => {
    // Users belonging to this role (strictly exclude Admins and disabled accounts)
    const roleMembers = users.filter((u) => u.role !== 'Admin' && isUserInRoleGroup(u, roleCode));

    // Tasks in the selected week & year
    const weekTasks = tasks.filter(
      (t) =>
        (t.weekNumber || selectedWeek) === selectedWeek && (t.year || selectedYear) === selectedYear
    );

    // Filter members who currently have 0 tasks assigned in this week (as primary or supporter)
    const unassignedMembers = roleMembers.filter((u) => {
      const uAcc = u.account.trim().toLowerCase();
      const hasAnyTask = weekTasks.some(
        (t) =>
          (t.assigneeAccount && t.assigneeAccount.trim().toLowerCase() === uAcc) ||
          (t.supporterAccounts && t.supporterAccounts.some((sp) => sp.trim().toLowerCase() === uAcc))
      );
      return !hasAnyTask;
    });

    // Unassigned tasks for this role across Backlog pool and current/past weeks
    const unassignedTasksInRole = tasks.filter((t) => {
      const isRoleMatch = isSpecializationMatchingRole(t.role, roleCode);
      const isUnassigned = !t.assigneeAccount || t.assigneeAccount.trim() === '';
      if (!isRoleMatch || !isUnassigned) return false;
      // Available if in Backlog (no week) OR created for current/past week
      return !t.weekNumber || t.weekNumber <= selectedWeek;
    });

    return {
      unassignedMembers,
      unassignedTasks: unassignedTasksInRole,
    };
  };

  const { tickets } = useApp();

  const getLinkedTicket = (t: Task): Ticket | undefined => {
    if (t.ticketId) {
      const found = tickets.find((tk) => tk.id === t.ticketId);
      if (found) return found;
    }
    return tickets.find(
      (tk) =>
        (tk.createdTaskId && tk.createdTaskId === t.id) ||
        (tk.code && t.title && (t.title.includes(`[${tk.code}]`) || t.title.includes(tk.code))) ||
        (t.ticketId && tk.id === t.ticketId)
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

  // Drag and drop state for milestone tasks
  const [draggedMilestoneTaskId, setDraggedMilestoneTaskId] = useState<string | null>(null);
  const [dragOverTaskId, setDragOverTaskId] = useState<string | null>(null);

  // Inline edit milestone state
  const [editingMilestoneId, setEditingMilestoneId] = useState<string | null>(null);
  const [editMsTitle, setEditMsTitle] = useState('');
  const [editMsGoal, setEditMsGoal] = useState('');
  const [editMsTimeline, setEditMsTimeline] = useState('');
  const [editMsDeadline, setEditMsDeadline] = useState('');
  const [editMsModuleCode, setEditMsModuleCode] = useState('');
  const [editMsDeliverable, setEditMsDeliverable] = useState('');

  // Expandable deliverables state (Set of milestone IDs whose deliverable items are fully expanded)
  const [expandedDeliverables, setExpandedDeliverables] = useState<Set<string>>(new Set());

  const toggleExpandDeliverable = (msId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpandedDeliverables((prev) => {
      const next = new Set(prev);
      if (next.has(msId)) next.delete(msId);
      else next.add(msId);
      return next;
    });
  };

  // Collapse / Expand milestones state
  const [collapsedMilestones, setCollapsedMilestones] = useState<Set<string>>(new Set());
  const [isAdhocCollapsed, setIsAdhocCollapsed] = useState(false);

  const toggleCollapseMilestone = (milestoneId: string) => {
    setCollapsedMilestones((prev) => {
      const next = new Set(prev);
      if (next.has(milestoneId)) {
        next.delete(milestoneId);
      } else {
        next.add(milestoneId);
      }
      return next;
    });
  };

  const handleCollapseAll = () => {
    setCollapsedMilestones(new Set(filteredMilestones.map((m) => m.id)));
  };

  const handleExpandAll = () => {
    setCollapsedMilestones(new Set());
  };
  const [editMsTargetDate, setEditMsTargetDate] = useState('');
  const [editMsRole, setEditMsRole] = useState<string>('BA');

  // Expanded state for Done task cards (by section/milestone ID) - default to empty Set (collapsed by default)
  const [expandedDoneSections, setExpandedDoneSections] = useState<Set<string>>(new Set());

  const toggleExpandDoneSection = (sectionId: string) => {
    setExpandedDoneSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) {
        next.delete(sectionId);
      } else {
        next.add(sectionId);
      }
      return next;
    });
  };

  // Selected task IDs for bulk operations in ADHOC tab
  const [selectedAdhocTaskIds, setSelectedAdhocTaskIds] = useState<Set<string>>(new Set());

  const toggleSelectAdhocTask = (taskId: string) => {
    setSelectedAdhocTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const handleToggleSelectAllAdhoc = (adhocList: Task[]) => {
    const allSelected =
      adhocList.length > 0 && adhocList.every((t) => selectedAdhocTaskIds.has(t.id));
    if (allSelected) {
      setSelectedAdhocTaskIds(new Set());
    } else {
      setSelectedAdhocTaskIds(new Set(adhocList.map((t) => t.id)));
    }
  };

  const handleDeleteSelectedAdhoc = () => {
    const ids = Array.from(selectedAdhocTaskIds);
    if (ids.length === 0) return;
    confirmDialog({
      title: 'Chuyển các task đã chọn vào Thùng rác',
      message: `Bạn có chắc chắn muốn chuyển ${ids.length} đầu việc tự do đã chọn vào Thùng rác? Các đầu việc sẽ được lưu trữ 30 ngày và có thể khôi phục bất cứ lúc nào.`,
      confirmText: `Chuyển vào thùng rác (${ids.length})`,
      type: 'danger',
      onConfirm: () => {
        deleteTasks(ids);
        setSelectedAdhocTaskIds(new Set());
      },
    });
  };

  const handleDeleteAllAdhoc = (adhocList: Task[]) => {
    if (adhocList.length === 0) return;
    confirmDialog({
      title: 'Chuyển TẤT CẢ task tự do vào Thùng rác',
      message: `Bạn có chắc chắn muốn chuyển toàn bộ ${adhocList.length} đầu việc tự do & phát sinh trong bộ lọc hiện tại vào Thùng rác? Các đầu việc sẽ được lưu trữ 30 ngày và có thể khôi phục bất cứ lúc nào.`,
      confirmText: `Chuyển vào thùng rác (${adhocList.length})`,
      type: 'danger',
      onConfirm: () => {
        const allIds = adhocList.map((t) => t.id);
        deleteTasks(allIds);
        setSelectedAdhocTaskIds(new Set());
      },
    });
  };

  // Role & Assignee filtering logic:
  const isTaskRoleMatch = (taskRole: Specialization): boolean => {
    const currentRole = adminSelectedRole || roles[0]?.code || 'BA';
    return isSpecializationMatchingRole(taskRole, currentRole);
  };

  const isTaskAssigneeMatch = (t: Task): boolean => {
    if (assigneeFilter === 'ALL') return true;
    if (assigneeFilter === 'UNASSIGNED') return !t.assigneeAccount;
    const isPrimary = t.assigneeAccount?.toLowerCase() === assigneeFilter.toLowerCase();
    const isSupporter = t.supporterAccounts?.some((sp) => sp.toLowerCase() === assigneeFilter.toLowerCase());
    return Boolean(isPrimary || isSupporter);
  };

  // PO & Admin & PM check: PO, Admin, PM can create/edit/delete Milestones!
  const isPOOrAdminOrPM = (u?: any): boolean => {
    if (!u) return false;
    if (isUserAdminOrPM(u)) return true;
    const specs = u.specializations || [];
    return specs.some((s: string) => s.toUpperCase() === 'PO');
  };

  const canCreateMilestone = isPOOrAdminOrPM(currentUser);

  // Check if a milestone matches current view filter (Milestones are common across all roles!)
  const isMilestoneRoleMatch = (ms: Milestone): boolean => {
    return true;
  };

  // Strictly match active (non-disabled) users whose specializations belong to the selected role
  const isMemberInRole = (u: User, roleCode: string): boolean => {
    if (!u || isUserDisabled(u)) return false;
    if (!roleCode || roleCode === 'ALL') return true;

    return (u.specializations || []).some(
      (spec: string) =>
        isRoleMatched(spec, roleCode, roles) || isSpecializationMatchingRole(spec, roleCode)
    );
  };

  // Floating 3-dots action menu state (rendered via Portal to avoid card overflow clipping)
  const [openActionMenu, setOpenActionMenu] = useState<{
    task: Task;
    milestoneId?: string;
    isNestedSubtask?: boolean;
    top: number;
    left: number;
  } | null>(null);
  const actionMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openActionMenu) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (actionMenuRef.current && actionMenuRef.current.contains(e.target as Node)) return;
      setOpenActionMenu(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenActionMenu(null);
    };
    const handleScrollOrResize = () => setOpenActionMenu(null);

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
    };
  }, [openActionMenu]);

  const handleToggleTaskActionMenu = (
    e: React.MouseEvent<HTMLButtonElement>,
    task: Task,
    milestoneId?: string,
    isNestedSubtask?: boolean
  ) => {
    e.stopPropagation();
    if (openActionMenu?.task.id === task.id) {
      setOpenActionMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const menuWidth = 208;
    const estimatedHeight = canEditTask(task) || isUserAdminOrPM(currentUser) ? 216 : 56;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUp = spaceBelow < estimatedHeight + 12 && rect.top > estimatedHeight;
    const top = openUp
      ? Math.max(12, rect.top - estimatedHeight - 6)
      : Math.min(window.innerHeight - estimatedHeight - 12, rect.bottom + 6);
    const left = Math.max(12, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12));

    setOpenActionMenu({ task, milestoneId, isNestedSubtask, top, left });
  };

  // Helper to sort active (non-Done) tasks: Newly created tasks on top!
  const sortActiveTasks = (list: Task[]) => {
    return [...list].sort((a, b) => {
      // 1. Compare createdAt timestamp if available (newest first)
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      if (timeA !== timeB && timeA > 0 && timeB > 0) {
        return timeB - timeA;
      }
      // 2. Fallback to numeric ID (e.g. tsk-15 vs tsk-2)
      const numA = parseInt(a.id.replace(/\D/g, ''), 10) || 0;
      const numB = parseInt(b.id.replace(/\D/g, ''), 10) || 0;
      if (numA !== numB) {
        return numB - numA;
      }
      return (a.orderInMilestone || 0) - (b.orderInMilestone || 0);
    });
  };

  // Checkbox toggle permission:
  // Admin, PM, Leader & Advisor can check any task
  // Member can ONLY check tasks assigned to themselves (as assignee or supporter)
  const canToggleTaskCheck = (t: Task): boolean => {
    if (!currentUser) return false;
    if (isUserAdminOrPM(currentUser) || currentUser.role === 'Leader' || currentUser.role === 'Advisor') return true;
    const isPrimary = t.assigneeAccount && t.assigneeAccount.toLowerCase() === currentUser.account.toLowerCase();
    const isSupporter = t.supporterAccounts && t.supporterAccounts.some((acc) => acc.toLowerCase() === currentUser.account.toLowerCase());
    return Boolean(isPrimary || isSupporter);
  };

  const getPriorityRank = (priority?: string): number => {
    if (priority === 'High') return 1;
    if (priority === 'Low') return 3;
    return 2;
  };

  // Deduplicate tasks by root task ID and (title + assignee + role) for Milestone & Ad-hoc views, picking the latest active version
  const deduplicateTasksForMilestoneView = (taskList: Task[]): Task[] => {
    const rootMap = new Map<string, Task>();
    const titleAssigneeMap = new Map<string, Task>();

    taskList.forEach((t) => {
      const rootId = t.parentTaskId || t.id;
      const titleKey = `${(t.title || '').trim().toLowerCase()}___${(t.assigneeAccount || '').trim().toLowerCase()}___${(t.role || '').trim().toLowerCase()}`;

      const existingByRoot = rootMap.get(rootId);
      const existingByTitle = titleAssigneeMap.get(titleKey);
      const existing = existingByRoot || existingByTitle;

      if (!existing) {
        rootMap.set(rootId, t);
        titleAssigneeMap.set(titleKey, t);
      } else {
        // Pick the version with higher weekNumber or newer updatedAt
        const weekCurr = t.weekNumber || 0;
        const weekExisting = existing.weekNumber || 0;
        let shouldUseCurrent = false;

        if (weekCurr > weekExisting) {
          shouldUseCurrent = true;
        } else if (weekCurr === weekExisting) {
          const timeCurr = t.updatedAt ? new Date(t.updatedAt).getTime() : 0;
          const timeExisting = existing.updatedAt ? new Date(existing.updatedAt).getTime() : 0;
          if (timeCurr >= timeExisting) {
            shouldUseCurrent = true;
          }
        }

        if (shouldUseCurrent) {
          const oldRootId = existing.parentTaskId || existing.id;
          rootMap.delete(oldRootId);
          rootMap.set(rootId, t);
          titleAssigneeMap.set(titleKey, t);
        }
      }
    });

    return Array.from(titleAssigneeMap.values());
  };

  // Pre-indexed lookups for instant O(1) performance in Milestones view
  const subtasksByParentIdMap = useMemo(() => {
    const map = new Map<string, Task[]>();
    const taskById = new Map<string, Task>();
    const parentByCode = new Map<string, Task>();

    tasks.forEach((t) => {
      taskById.set(t.id, t);
      if (t.code && !t.subtaskParentId && !t.isSubtask) {
        parentByCode.set(t.code.trim().toUpperCase(), t);
      }
    });

    tasks.forEach((t) => {
      if (!t.subtaskParentId && !t.isSubtask) return;
      let resolvedParentId = t.subtaskParentId || '';
      if ((!resolvedParentId || !taskById.has(resolvedParentId)) && t.code && t.code.includes('.')) {
        const baseCode = t.code.split('.')[0].trim().toUpperCase();
        const fallbackParent = parentByCode.get(baseCode);
        if (fallbackParent) {
          resolvedParentId = fallbackParent.id;
        }
      }
      if (resolvedParentId) {
        const list = map.get(resolvedParentId) || [];
        list.push(t);
        map.set(resolvedParentId, list);
      }
    });
    return map;
  }, [tasks]);

  const usersByAccountMap = useMemo(() => {
    const map = new Map<string, User>();
    users.forEach((u) => {
      if (u.account) {
        map.set(u.account.trim().toLowerCase(), u);
      }
    });
    return map;
  }, [users]);

  // Task search matching logic (Search by task title or standardized task code, including child subtasks)
  const isTaskSearchMatch = (t: Task): boolean => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    const taskCode = (t.code || getEffectiveTaskCode(t, tasks, milestones, roles) || '').toLowerCase();
    const taskTitle = stripMarkdownForSearch(t.title || '').toLowerCase();
    if (taskCode.includes(q) || taskTitle.includes(q)) return true;

    // Subtasks check: nếu t là task cha, kiểm tra xem có subtask con nào khớp không
    const subtasks = subtasksByParentIdMap.get(t.id) || [];
    return subtasks.some((st) => {
      const stCode = (st.code || getEffectiveTaskCode(st, tasks, milestones, roles) || '').toLowerCase();
      const stTitle = stripMarkdownForSearch(st.title || '').toLowerCase();
      return stCode.includes(q) || stTitle.includes(q);
    });
  };

  // Filtered milestones and adhoc tasks (strictly from Week 95 onwards for active operational views)
  const filteredMilestones = useMemo(() => {
    return milestones
      .filter((ms) => {
        if (!isMilestoneRoleMatch(ms)) return false;
        if (!searchQuery.trim()) return true;
        const q = searchQuery.trim().toLowerCase();
        if (ms.title.toLowerCase().includes(q)) return true;
        return tasks.some(
          (t) =>
            (t.weekNumber === undefined || t.weekNumber >= 95) &&
            t.milestoneId === ms.id &&
            isTaskRoleMatch(t.role) &&
            isTaskAssigneeMatch(t) &&
            isTaskSearchMatch(t)
        );
      })
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }, [milestones, searchQuery, tasks, roles, adminSelectedRole, assigneeFilter, subtasksByParentIdMap]);

  const filteredAdhocTasks = useMemo(() => {
    return deduplicateTasksForMilestoneView(
      tasks.filter(
        (t) =>
          (t.weekNumber === undefined || t.weekNumber >= 95) &&
          (!t.milestoneId || !milestones.some((m) => m.id === t.milestoneId)) &&
          isTaskRoleMatch(t.role) &&
          isTaskAssigneeMatch(t) &&
          isTaskSearchMatch(t)
      )
    );
  }, [tasks, milestones, adminSelectedRole, roles, assigneeFilter, searchQuery, subtasksByParentIdMap]);

  const canManageMilestone = (ms: Milestone): boolean => {
    return isPOOrAdminOrPM(currentUser);
  };

  const handleCreateMilestone = (e: React.FormEvent) => {
    e.preventDefault();
    if (!msTitle.trim()) return;

    addMilestone({
      title: msTitle,
      goal: msGoal,
      description: msGoal,
      timeline: msTimeline,
      deadline: msDeadline,
      targetDate: msDeadline,
      moduleCode: msModuleCode,
      deliverable: msDeliverable,
      status: 'In Progress',
      role: 'ALL',
    });
    setMsTitle('');
    setMsGoal('');
    setMsTimeline('');
    setMsDeadline('');
    setMsModuleCode('');
    setMsDeliverable('');
    setIsAddMsOpen(false);
  };

  const handleStartEditMilestone = (ms: Milestone) => {
    setEditingMilestoneId(ms.id);
    setEditMsTitle(ms.title);
    setEditMsGoal(ms.goal || ms.description || '');
    setEditMsTimeline(ms.timeline || '');
    setEditMsDeadline(ms.deadline || ms.targetDate || '');
    setEditMsModuleCode(ms.moduleCode || '');
    setEditMsDeliverable(ms.deliverable || '');
  };

  const handleSaveMilestone = (msId: string) => {
    updateMilestone(msId, {
      title: editMsTitle,
      goal: editMsGoal,
      description: editMsGoal,
      timeline: editMsTimeline,
      deadline: editMsDeadline,
      targetDate: editMsDeadline,
      moduleCode: editMsModuleCode,
      deliverable: editMsDeliverable,
    });
    setEditingMilestoneId(null);
  };

  const milestoneFormUrl =
    subTab === 'MILESTONES' && isAddMsOpen
      ? '/milestones/create'
      : editingMilestoneId
      ? `/milestones/${encodeURIComponent(editingMilestoneId)}/edit`
      : null;

  useSyncModalUrl(
    Boolean(milestoneFormUrl),
    milestoneFormUrl,
    () => {
      setIsAddMsOpen(false);
      setEditingMilestoneId(null);
    },
    editingMilestoneId ? 'Sửa Milestone' : isAddMsOpen ? 'Tạo Milestone Mới' : undefined
  );

  const deepLinkMsHandledRef = React.useRef(false);
  React.useEffect(() => {
    if (typeof window === 'undefined' || deepLinkMsHandledRef.current) return;
    const parsed = parseSahoRoute(window.location.pathname, window.location.search);
    if (parsed.modal?.kind === 'milestone-create') {
      deepLinkMsHandledRef.current = true;
      setSubTabState('MILESTONES');
      setIsAddMsOpen(true);
    } else if (parsed.modal?.kind === 'milestone-edit' && parsed.modal.id && milestones.length > 0) {
      deepLinkMsHandledRef.current = true;
      const found = milestones.find((m) => m.id === parsed.modal?.id);
      if (found) {
        setSubTabState('MILESTONES');
        handleStartEditMilestone(found);
      }
    }
  }, [milestones]);

  React.useEffect(() => {
    return subscribeSahoRoutePopState(({ parsed, handledInPlace }) => {
      if (handledInPlace || !parsed.modal) return;
      if (parsed.modal.kind === 'milestone-create') {
        setSubTabState('MILESTONES');
        setIsAddMsOpen(true);
      } else if (parsed.modal.kind === 'milestone-edit' && parsed.modal.id) {
        const found = milestones.find((m) => m.id === parsed.modal?.id);
        if (found) {
          setSubTabState('MILESTONES');
          handleStartEditMilestone(found);
        }
      }
    });
  }, [milestones]);

  // Helper to check if a task is fully Done in Milestone/Adhoc (Must be >= 100% progress)
  const isTaskDoneInMilestone = (t: Task): boolean => {
    if (t.completionPercentage !== undefined) {
      return t.completionPercentage >= 100;
    }
    return t.status === 'Done';
  };

  // Toggle Done checkbox: Completed tasks automatically pushed to bottom
  const handleToggleTaskDone = (t: Task) => {
    if (!canToggleTaskCheck(t)) {
      confirmDialog({
        title: 'Không có quyền thao tác',
        message: 'Bạn chỉ có quyền đánh dấu hoàn thành cho các đầu việc được phân công cho mình.',
        confirmText: 'Đã hiểu',
        type: 'warning',
        cancelText: 'Đóng',
        onConfirm: () => {},
      });
      return;
    }
    const isDone = isTaskDoneInMilestone(t);
    const todayStr = getTodayDateOnlyString();

    if (isDone) {
      updateTask(t.id, {
        status: 'In Progress',
        completionPercentage: 0,
        endDate: undefined,
        updatedAt: new Date().toISOString(),
      });
    } else {
      updateTask(t.id, {
        status: 'Done',
        completionPercentage: 100,
        endDate: t.endDate || todayStr,
        updatedAt: new Date().toISOString(),
      });
    }
  };

  const handleDeleteTaskFromMilestone = (t: Task) => {
    confirmDialog({
      title: 'Chuyển đầu việc vào Thùng rác',
      message: `Bạn có chắc chắn muốn chuyển đầu việc "${t.title}" vào Thùng rác? Đầu việc sẽ được lưu trữ trong 30 ngày và có thể khôi phục bất cứ lúc nào.`,
      confirmText: 'Chuyển vào thùng rác',
      type: 'danger',
      onConfirm: () => {
        deleteTask(t.id);
      },
    });
  };

  // Drag and drop reorder within milestone
  const handleReorderMilestoneTasks = (
    milestoneId: string,
    sourceTaskId: string,
    targetTaskId: string
  ) => {
    const currentMsTasks = tasks
      .filter((t) => t.milestoneId === milestoneId && isTaskRoleMatch(t.role))
      .sort((a, b) => {
        const aDone = isTaskDoneInMilestone(a);
        const bDone = isTaskDoneInMilestone(b);
        if (aDone !== bDone) return aDone ? 1 : -1;
        return (a.orderInMilestone || 0) - (b.orderInMilestone || 0);
      });

    const sourceIndex = currentMsTasks.findIndex((t) => t.id === sourceTaskId);
    const targetIndex = currentMsTasks.findIndex((t) => t.id === targetTaskId);
    if (sourceIndex === -1 || targetIndex === -1 || sourceIndex === targetIndex) return;

    const newOrdered = [...currentMsTasks];
    const [moved] = newOrdered.splice(sourceIndex, 1);
    newOrdered.splice(targetIndex, 0, moved);

    const orderedIds = newOrdered.map((t) => t.id);
    reorderTasksInMilestone(milestoneId, orderedIds);
  };

  const handleOpenBreakTaskForMilestone = (milestoneId: string, milestoneRole?: Specialization) => {
    setEditingTask(null);
    setTargetMilestoneId(milestoneId);
    const userRole = getInitialRoleForUser();
    const effectiveRole =
      (adminSelectedRole as Specialization) ||
      (userRole as Specialization) ||
      (milestoneRole && milestoneRole !== 'ALL' ? milestoneRole : undefined) ||
      'BA';
    setModalInitialRole(effectiveRole as Specialization);
    setModalDefaultAssignee(undefined);
    setModalDefaultWeek(undefined);
    setIsTaskModalOpen(true);
  };

  const handleOpenCreateAdhocTask = () => {
    setEditingTask(null);
    setTargetMilestoneId('');
    const userRole = getInitialRoleForUser();
    const effectiveRole = (adminSelectedRole as Specialization) || (userRole as Specialization) || 'BA';
    setModalInitialRole(effectiveRole as Specialization);
    setModalDefaultAssignee(undefined);
    setModalDefaultWeek(undefined);
    setIsTaskModalOpen(true);
  };

  const renderTaskRow = (
    t: Task,
    idx: number,
    isDone: boolean,
    milestoneId?: string,
    isNestedSubtask?: boolean,
    isLastSubtask?: boolean,
    parentHasDragHandle?: boolean
  ) => {
    const isDragging = draggedMilestoneTaskId === t.id;
    const isOver = dragOverTaskId === t.id && !isDragging;
    const canToggle = canToggleTaskCheck(t);
    const isUnread = hasUnreadNote(t);
    const isUnassigned = !t.assigneeAccount || t.assigneeAccount.trim() === '';
    const isRequested = Boolean(t.assignmentRequestedBy && t.assignmentRequestStatus === 'PENDING');
    const isMyPendingRequest = isRequested && Boolean(currentUser?.account && t.assignmentRequestedBy?.toLowerCase() === currentUser.account.toLowerCase());
    const isOtherPendingRequest = isRequested && !isMyPendingRequest;
    const isMember = currentUser?.role === 'Member';

    // Subtask hierarchy logic
    const taskSubtasks = subtasksByParentIdMap.get(t.id) || [];
    const hasSub = taskSubtasks.length > 0;
    const isParent = hasSub || Boolean(t.isParentTask);
    const isCollapsed = searchQuery.trim() ? false : collapsedParentIds.has(t.id);
    const parentMetrics = hasSub ? calculateParentMetrics(t, taskSubtasks) : null;
    const isSub = Boolean(t.isSubtask || t.subtaskParentId);
    const visibleChildSubtasks = hasSub ? taskSubtasks.filter((st) => isTaskSearchMatch(st)) : [];
    const showTreeStemDown = hasSub && !isCollapsed && visibleChildSubtasks.length > 0;
    const canDragRow = Boolean(
      !isNestedSubtask &&
      !isDone &&
      milestoneId &&
      (currentUser?.role === 'Leader' || currentUser?.role === 'Advisor' || isUserAdminOrPM(currentUser))
    );
    const treeUsesDragOffset = isNestedSubtask ? Boolean(parentHasDragHandle) : canDragRow;
    const treeLeftClass = treeUsesDragOffset ? 'left-[50px]' : 'left-[24px]';
    const nestedPaddingClass = treeUsesDragOffset ? 'pl-[74px]' : 'pl-[48px]';
    const displayEst = (hasSub && parentMetrics)
      ? parentMetrics.totalEstimatedEffort
      : t.estimatedEffort;
    const displayActual = (hasSub && parentMetrics)
      ? parentMetrics.totalActualEffort
      : (t.actualEffort || 0);
    const displayPct = (hasSub && parentMetrics)
      ? parentMetrics.completionPercentage
      : (t.completionPercentage || 0);
    const effStatus = (hasSub && parentMetrics)
      ? parentMetrics.status
      : (t.status || 'To do');
    const isEffectiveDone = effStatus === 'Done' || displayPct >= 100 || isDone;

    const assigneeUser = !isUnassigned
      ? usersByAccountMap.get(t.assigneeAccount?.toLowerCase() || '')
      : undefined;
    const doneSubCount = hasSub
      ? taskSubtasks.filter((s) => s.status === 'Done' || (s.completionPercentage || 0) >= 100).length
      : 0;
    const canQuickTransfer =
      !isUnassigned &&
      !isDone &&
      ((t.assigneeAccount &&
        currentUser?.account &&
        t.assigneeAccount.toLowerCase() === currentUser.account.toLowerCase()) ||
        (t.supporterAccounts &&
          currentUser?.account &&
          t.supporterAccounts.some((s) => s.toLowerCase() === currentUser.account.toLowerCase())) ||
        currentUser?.role === 'Leader' ||
        currentUser?.role === 'Advisor' ||
        isUserAdminOrPM(currentUser)) &&
      ((t.weekNumber !== undefined && t.weekNumber < selectedWeek) || !t.weekNumber);

    return (
      <React.Fragment key={t.id}>
        {/* DESKTOP ROW VIEW (Saho Table Row Rhythm) */}
        <div
          draggable={!isDone && (currentUser?.role === 'Leader' || currentUser?.role === 'Advisor' || isUserAdminOrPM(currentUser))}
          onDragStart={(e) => {
            if (isDone) return;
            e.dataTransfer.setData('text/plain', t.id);
            e.dataTransfer.effectAllowed = 'move';
            setDraggedMilestoneTaskId(t.id);
          }}
          onDragOver={(e) => {
            if (isDone) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (dragOverTaskId !== t.id && draggedMilestoneTaskId !== t.id) {
              setDragOverTaskId(t.id);
            }
          }}
          onDragLeave={() => {
            if (dragOverTaskId === t.id) setDragOverTaskId(null);
          }}
          onDrop={(e) => {
            if (isDone || !milestoneId) return;
            e.preventDefault();
            e.stopPropagation();
            const sourceId = e.dataTransfer.getData('text/plain') || draggedMilestoneTaskId;
            setDragOverTaskId(null);
            setDraggedMilestoneTaskId(null);
            if (sourceId && sourceId !== t.id) {
              handleReorderMilestoneTasks(milestoneId, sourceId, t.id);
            }
          }}
          onDragEnd={() => {
            setDraggedMilestoneTaskId(null);
            setDragOverTaskId(null);
          }}
          onClick={() => handleTaskClick(t)}
          data-tour={hasSub || idx === 0 ? 'subtask-parent-row' : undefined}
          className={`relative py-3 transition-colors hidden md:flex items-center justify-between gap-4 text-xs cursor-pointer group select-none ${
            isNestedSubtask
              ? `${nestedPaddingClass} pr-4 !border-t-0 bg-white dark:bg-slate-900 hover:bg-[#F8FAFB] dark:hover:bg-slate-800/40`
              : isDone
              ? 'px-4 bg-[#F8FAFB]/45 dark:bg-slate-900/40 hover:bg-[#F8FAFB] dark:hover:bg-slate-800/40'
              : 'px-4 bg-white dark:bg-slate-900 hover:bg-[#F8FAFB] dark:hover:bg-slate-800/40'
          } ${
            isDragging ? 'opacity-35 bg-[rgba(24,144,255,0.06)] border border-dashed border-[#1890FF]' : ''
          } ${
            isOver ? 'border-t-2 border-t-[#1890FF] bg-[rgba(24,144,255,0.06)]' : ''
          }`}
          title={isDone ? 'Bấm để xem chi tiết task đã hoàn thành' : 'Kéo thả để sắp xếp thứ tự ưu tiên, hoặc bấm để xem chi tiết'}
        >
          {/* Minimal tree connector lines — starts cleanly below parent checkbox */}
          {!isNestedSubtask && showTreeStemDown && (
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute ${treeLeftClass} top-[calc(50%+13px)] bottom-0 w-[1.5px] bg-[#D0D5DF] dark:bg-slate-700`}
            />
          )}
          {isNestedSubtask && (
            <>
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute ${treeLeftClass} top-0 w-[1.5px] bg-[#D0D5DF] dark:bg-slate-700 ${
                  isLastSubtask ? 'h-[calc(50%-5px)]' : 'bottom-0'
                }`}
              />
              <svg
                aria-hidden="true"
                viewBox="0 0 18 14"
                fill="none"
                className={`pointer-events-none absolute ${treeLeftClass} top-1/2 -translate-y-1/2 w-[17px] h-[14px] text-[#C5CBD8] dark:text-slate-600`}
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
          {/* Left: Drag Handle, Checkbox, Index & Title */}
          <div className="flex items-center gap-3 flex-1 min-w-0">
            {canDragRow && (
              <div
                className="text-[#C7CBD6] group-hover:text-[#838899] hover:text-[#1D202A] cursor-grab active:cursor-grabbing p-0.5 -ml-1 transition-colors shrink-0"
                title="Kéo thả để sắp xếp thứ tự ưu tiên"
                onClick={(e) => e.stopPropagation()}
              >
                <GripVertical className="w-3.5 h-3.5" />
              </div>
            )}

            <button
              type="button"
              disabled={milestoneId ? !canToggle : false}
              onClick={(e) => {
                e.stopPropagation();
                if (!milestoneId) {
                  toggleSelectAdhocTask(t.id);
                } else {
                  handleToggleTaskDone(t);
                }
              }}
              className={`w-[17px] h-[17px] rounded-[5px] flex items-center justify-center transition-all shrink-0 ${
                !milestoneId
                  ? selectedAdhocTaskIds.has(t.id)
                    ? 'bg-[#1890FF] border-[1.5px] border-[#1890FF] text-white shadow-[0_1px_2px_rgba(24,144,255,0.28)]'
                    : 'border-[1.5px] border-[#C7CBD6] dark:border-slate-600 hover:border-[#1890FF] hover:bg-[#E6F7FF] text-transparent hover:text-[#40A9FF] cursor-pointer active:scale-90'
                  : !canToggle
                  ? 'cursor-not-allowed opacity-40 ' +
                    (isDone
                      ? 'bg-[#0AB185]/70 border-[1.5px] border-[#0AB185] text-white'
                      : 'border-[1.5px] border-[#E8E9EF] bg-[#F8FAFB] text-transparent')
                  : 'active:scale-90 cursor-pointer ' +
                    (isDone
                      ? 'bg-[#0AB185] border-[1.5px] border-[#088E6A] text-white shadow-2xs'
                      : 'border-[1.5px] border-[#C7CBD6] dark:border-slate-600 hover:border-[#0AB185] hover:bg-[#E6F7F3] text-transparent hover:text-[#0AB185]')
              }`}
              title={
                !milestoneId
                  ? selectedAdhocTaskIds.has(t.id)
                    ? 'Bỏ chọn task này'
                    : 'Chọn task để chuyển nhanh vào thùng rác'
                  : !canToggle
                  ? 'Chỉ người được giao việc, hỗ trợ hoặc Leader/Admin/PM mới có quyền đánh dấu hoàn thành'
                  : isDone
                  ? 'Đánh dấu chưa hoàn thành'
                  : 'Đánh dấu đã hoàn thành'
              }
            >
              <Check className={`w-3 h-3 ${(!milestoneId ? selectedAdhocTaskIds.has(t.id) : isDone) ? 'stroke-[3]' : 'stroke-[2]'}`} />
            </button>

            {!isNestedSubtask && (
              <span className="w-6 text-center font-mono text-[#A2A6B4] font-medium shrink-0 text-[11px] tabular-nums">
                #{idx + 1}
              </span>
            )}

            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                {hasSub && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleParentCollapse(t.id);
                    }}
                    className="w-5 h-5 rounded-[6px] flex items-center justify-center hover:bg-[rgba(24,144,255,0.1)] text-[#1890FF] transition cursor-pointer shrink-0"
                    title={isCollapsed ? `Mở rộng ${taskSubtasks.length} subtask` : 'Thu gọn subtask'}
                  >
                    {isCollapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                )}
                <span
                  className={`text-[13px] font-semibold transition-colors truncate ${
                    isDone
                      ? 'line-through text-[#A2A6B4] dark:text-slate-500'
                      : 'text-[#1D202A] dark:text-slate-100 group-hover:text-[#1890FF]'
                  }`}
                >
                  <FormattedTaskTitle title={t.title} />
                </span>
                <SahoStatusTag variant="info" shape="tag" size="sm" className="shrink-0">
                  {t.role}
                </SahoStatusTag>
                {hasSub && (
                  <SahoStatusTag variant="neutral" shape="tag" size="sm" className="shrink-0">
                    <Layers className="w-2.5 h-2.5 text-[#1890FF]" />
                    <span>
                      {doneSubCount}/{taskSubtasks.length} subtasks
                    </span>
                  </SahoStatusTag>
                )}
                {isParent && !hasSub && (
                  <SahoStatusTag variant="info" shape="tag" size="sm" className="shrink-0">
                    <FolderOpen className="w-2.5 h-2.5" />
                    <span>Main task</span>
                  </SahoStatusTag>
                )}
                {isSub && !isNestedSubtask && (
                  <SahoStatusTag variant="neutral" shape="tag" size="sm" className="shrink-0 max-w-[180px] truncate">
                    ↳ {t.subtaskParentTitle || 'Main task'}
                  </SahoStatusTag>
                )}
                {(() => {
                  const linkedTicket = getLinkedTicket(t);
                  const isTicketTask = Boolean(linkedTicket || t.ticketId || (t.title && t.title.startsWith('[REQ-')));
                  if (!isTicketTask) return null;
                  return (
                    <SahoStatusTag variant="purple" shape="tag" size="sm" className="shrink-0">
                      <TicketIcon className="w-2.5 h-2.5" />
                      <span>Ticket</span>
                    </SahoStatusTag>
                  );
                })()}
                {t.priority === 'High' && (
                  <SahoStatusTag variant="danger" shape="tag" size="sm" className="shrink-0">
                    <Flame className="w-2.5 h-2.5" />
                    <span>Ưu tiên cao</span>
                  </SahoStatusTag>
                )}
              </div>

              {t.description && (
                <p
                  className={`text-[11px] line-clamp-1 mt-0.5 ${
                    isDone ? 'text-[#A2A6B4] line-through' : 'text-[#838899] dark:text-slate-400'
                  }`}
                >
                  {t.description.replace(/[-*#\r\n]+/g, ' ').trim()}
                </p>
              )}
            </div>
          </div>

          {/* Right Structured Columns: Adhoc Assign, Assignee, Effort, Status, Actions (Transfer + 3-dots) */}
          <div className="flex items-center gap-3 shrink-0" onClick={(e) => e.stopPropagation()}>
            {/* Adhoc Quick Assign to Milestone Dropdown */}
            {!milestoneId && (currentUser?.role === 'Leader' || currentUser?.role === 'Advisor' || isUserAdminOrPM(currentUser)) && (
              <div className="w-[168px] shrink-0" onClick={(e) => e.stopPropagation()}>
                <Dropdown
                  value=""
                  onChange={(newMsId) => {
                    if (newMsId) {
                      updateTask(t.id, { milestoneId: newMsId });
                    }
                  }}
                  placeholder="Gán vào Milestone..."
                  options={filteredMilestones.map((m) => ({
                    value: m.id,
                    label: m.title,
                  }))}
                  size="sm"
                  className="w-full"
                  buttonClassName="w-full h-[28px] py-0 px-2.5 text-[11px] font-medium text-[#1D202A] dark:text-slate-200 bg-white dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 hover:border-[#1890FF]"
                />
              </div>
            )}

            {/* Assignee Cell (hidden on Main task rows) */}
            <div className="w-[144px] flex items-center gap-2 min-w-0">
              {!isParent && (
                isMyPendingRequest ? (
                  <SahoStatusTag variant="warning" size="sm" className="truncate">
                    Bạn xin nhận (T{t.requestedWeekNumber || selectedWeek})
                  </SahoStatusTag>
                ) : isOtherPendingRequest ? (
                  <SahoStatusTag variant="warning" size="sm" className="truncate">
                    @{t.assignmentRequestedBy} xin nhận
                  </SahoStatusTag>
                ) : isUnassigned ? (
                  <span className="text-[11px] text-[#A2A6B4] italic flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 border border-dashed border-[#C7CBD6] dark:border-slate-700 inline-flex items-center justify-center shrink-0">
                      <UserIcon className="w-3 h-3 text-[#A2A6B4]" />
                    </span>
                    <span>Chưa gán</span>
                  </span>
                ) : (
                  <div className="flex items-center gap-2 min-w-0">
                    <UserAvatar user={assigneeUser} account={t.assigneeAccount} size="xs" />
                    <span
                      className={`text-[12px] font-medium truncate ${getUserRoleColorClass(assigneeUser?.role)}`}
                      title={assigneeUser?.name ? `${assigneeUser.name} (@${t.assigneeAccount})` : t.assigneeAccount}
                    >
                      {t.assigneeAccount}
                    </span>
                  </div>
                )
              )}
            </div>

            {/* Effort Cell (hidden on Main task rows) */}
            <div
              data-tour={hasSub || idx === 0 ? 'subtask-metrics-cell' : undefined}
              className="w-[56px] text-right font-mono font-semibold text-[12px] text-[#1D202A] dark:text-slate-200 tabular-nums shrink-0"
              title={
                isParent
                  ? undefined
                  : displayActual > 0
                  ? `Thực tế ${displayActual}h / Ước tính ${displayEst}h`
                  : `Ước tính ${displayEst}h`
              }
            >
              {!isParent ? `${displayEst}h` : ''}
            </div>

            {/* Status Pill (hidden on Main task rows) */}
            <div className="w-[120px] flex justify-end shrink-0">
              {!isParent && (
                isEffectiveDone ? (
                  <SahoStatusTag variant="success" showDot size="sm">
                    Done
                  </SahoStatusTag>
                ) : effStatus === 'In Progress' || displayPct > 0 ? (
                  <SahoStatusTag variant="info" showDot size="sm">
                    {displayPct > 0 ? `In Progress · ${displayPct}%` : 'In Progress'}
                  </SahoStatusTag>
                ) : (
                  <SahoStatusTag variant="neutral" showDot size="sm">
                    {effStatus}
                  </SahoStatusTag>
                )
              )}
            </div>

            {/* Action Column: Transfer to Current Week / Claim + 3-Dots Action Menu */}
            <div className="w-[132px] flex items-center justify-end gap-1.5 shrink-0">
              {/* Quick Transfer to Current Week right beside 3-dots */}
              {canQuickTransfer && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    confirmDialog({
                      title: `Chuyển sang Tuần ${selectedWeek}`,
                      message: `Bạn có muốn chuyển công việc "${t.title}" từ ${t.weekNumber ? `Tuần ${t.weekNumber}` : 'Kho Backlog'} sang Tuần ${selectedWeek} (Tuần hiện tại) để tiếp tục thực hiện không?`,
                      confirmText: `Chuyển Tuần ${selectedWeek}`,
                      type: 'info',
                      onConfirm: () => {
                        updateTask(t.id, {
                          weekNumber: selectedWeek,
                          year: selectedYear,
                          requestedWeekNumber: undefined,
                        });
                      },
                    });
                  }}
                  className="h-[26px] px-2 bg-[#E6F7FF] hover:bg-[#BAE7FF] dark:bg-sky-950/60 dark:hover:bg-sky-900/70 text-[#1890FF] dark:text-sky-300 border border-[#BAE7FF] dark:border-sky-800/70 text-[11px] font-medium rounded-[6px] transition active:scale-95 inline-flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
                  title={`Chuyển đầu việc này sang Tuần ${selectedWeek} (Tuần hiện tại) để tiếp tục làm việc`}
                >
                  <ArrowRight className="w-3 h-3" />
                  <span>Tuần {selectedWeek}</span>
                </button>
              )}

              {/* Quick Request Button for Member on Unassigned Task */}
              {!canQuickTransfer && isUnassigned && !isDone && isMember && (
                isMyPendingRequest ? (
                  <SahoStatusTag variant="warning" size="sm">
                    <Clock className="w-3 h-3" />
                    <span>Chờ duyệt</span>
                  </SahoStatusTag>
                ) : !isRequested ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!currentUser?.account) return;
                      confirmDialog({
                        title: 'Yêu cầu nhận task',
                        message: `Bạn có muốn gửi yêu cầu nhận task "${t.title}" để thực hiện trong Tuần ${selectedWeek} không?`,
                        confirmText: 'Gửi yêu cầu',
                        type: 'info',
                        onConfirm: () => {
                          requestTaskAssignment(t.id, currentUser.account, selectedWeek);
                        },
                      });
                    }}
                    className="h-[26px] px-2.5 bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[11px] font-medium rounded-[6px] transition active:scale-95 inline-flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
                    title={`Gửi yêu cầu nhận task này cho Tuần ${selectedWeek}`}
                  >
                    <Hand className="w-3 h-3" />
                    <span>Xin nhận</span>
                  </button>
                ) : null
              )}

              {/* 3-Dots Action Menu Trigger (Figma Table Action Column) */}
              <button
                type="button"
                onClick={(e) => handleToggleTaskActionMenu(e, t, milestoneId, isNestedSubtask)}
                className={`relative w-7 h-7 rounded-[6px] flex items-center justify-center transition active:scale-95 cursor-pointer shrink-0 ${
                  openActionMenu?.task.id === t.id
                    ? 'bg-[#E6F7FF] text-[#1890FF] dark:bg-sky-950/70'
                    : isUnread
                    ? 'bg-amber-100 text-amber-800 hover:bg-amber-200 dark:bg-amber-950/60 dark:text-amber-300'
                    : 'text-[#838899] hover:text-[#1D202A] hover:bg-[#F3F4F7] dark:hover:bg-slate-800'
                }`}
                title={isUnread ? 'Thao tác (có trao đổi mới chưa đọc)' : 'Thao tác'}
                aria-label="Mở menu thao tác"
              >
                <MoreVertical className="w-4 h-4" />
                {isUnread && (
                  <span className="absolute top-0.5 right-0.5 w-2 h-2 bg-[#FF4D4F] rounded-full ring-2 ring-white dark:ring-slate-900" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* MOBILE CARD VIEW (Saho Clean Card) */}
        <div
          onClick={() => handleTaskClick(t)}
          className={`md:hidden p-3.5 transition-colors space-y-2.5 cursor-pointer ${
            isNestedSubtask
              ? 'pl-7 bg-white dark:bg-slate-900 border-l-[1.5px] border-l-[#D0D5DF] dark:border-l-slate-700'
              : isDone
              ? 'bg-[#F8FAFB]/60 dark:bg-slate-900/50 border-l-2 border-l-[#0AB185]'
              : 'bg-white dark:bg-slate-900'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={milestoneId ? !canToggle : false}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!milestoneId) {
                    toggleSelectAdhocTask(t.id);
                  } else {
                    handleToggleTaskDone(t);
                  }
                }}
                className={`w-[18px] h-[18px] rounded-[5px] flex items-center justify-center transition-all shrink-0 ${
                  !milestoneId
                    ? selectedAdhocTaskIds.has(t.id)
                      ? 'bg-[#1890FF] border-[1.5px] border-[#1890FF] text-white shadow-[0_1px_2px_rgba(24,144,255,0.28)]'
                      : 'border-[1.5px] border-[#C7CBD6] hover:border-[#1890FF] hover:bg-[#E6F7FF] text-transparent hover:text-[#40A9FF] cursor-pointer active:scale-90'
                    : !canToggle
                    ? 'cursor-not-allowed opacity-40 ' +
                      (isDone
                        ? 'bg-[#0AB185]/70 border-[1.5px] border-[#0AB185] text-white'
                        : 'border-[1.5px] border-[#E8E9EF] bg-[#F8FAFB] text-transparent')
                    : 'active:scale-90 cursor-pointer ' +
                      (isDone
                        ? 'bg-[#0AB185] border-[1.5px] border-[#088E6A] text-white shadow-2xs'
                        : 'border-[1.5px] border-[#C7CBD6] hover:border-[#0AB185] hover:bg-[#E6F7F3] text-transparent hover:text-[#0AB185]')
                }`}
                title={
                  !milestoneId
                    ? selectedAdhocTaskIds.has(t.id)
                      ? 'Bỏ chọn task này'
                      : 'Chọn task để chuyển nhanh vào thùng rác'
                    : !canToggle
                    ? 'Chỉ người được giao việc, hỗ trợ hoặc Leader/Admin/PM mới có quyền đánh dấu hoàn thành'
                    : isDone
                    ? 'Đánh dấu chưa hoàn thành'
                    : 'Đánh dấu đã hoàn thành'
                }
              >
                <Check className={`w-3 h-3 ${(!milestoneId ? selectedAdhocTaskIds.has(t.id) : isDone) ? 'stroke-[3]' : 'stroke-[2]'}`} />
              </button>
              <span className="font-mono text-[#A2A6B4] font-medium text-xs tabular-nums">
                #{idx + 1}
              </span>
              <SahoStatusTag variant="info" shape="tag" size="sm">
                {t.role}
              </SahoStatusTag>
              {(() => {
                const linkedTicket = getLinkedTicket(t);
                const isTicketTask = Boolean(linkedTicket || t.ticketId || (t.title && t.title.startsWith('[REQ-')));
                if (!isTicketTask) return null;
                return (
                  <SahoStatusTag variant="purple" shape="tag" size="sm">
                    <TicketIcon className="w-2.5 h-2.5" />
                    <span>Ticket</span>
                  </SahoStatusTag>
                );
              })()}
              {t.priority === 'High' && (
                <SahoStatusTag variant="danger" shape="tag" size="sm">
                  <Flame className="w-2.5 h-2.5" />
                  <span>Ưu tiên cao</span>
                </SahoStatusTag>
              )}
            </div>

            {!isParent && (
              isEffectiveDone ? (
                <SahoStatusTag variant="success" showDot size="sm" className="shrink-0">
                  Done
                </SahoStatusTag>
              ) : effStatus === 'In Progress' || displayPct > 0 ? (
                <SahoStatusTag variant="info" showDot size="sm" className="shrink-0">
                  {displayPct > 0 ? `${displayPct}%` : 'In Progress'}
                </SahoStatusTag>
              ) : (
                <SahoStatusTag variant="neutral" showDot size="sm" className="shrink-0">
                  {effStatus}
                </SahoStatusTag>
              )
            )}
          </div>

          <h4 className={`text-[13px] font-semibold leading-snug ${isDone ? 'line-through text-[#A2A6B4]' : 'text-[#1D202A] dark:text-slate-100'}`}>
            <FormattedTaskTitle title={t.title} />
          </h4>

          {t.description && (
            <p className="text-[11px] text-[#838899] line-clamp-1 truncate">
              {t.description.replace(/[-*#\r\n]+/g, ' ').trim()}
            </p>
          )}

          {!milestoneId && (currentUser?.role === 'Leader' || currentUser?.role === 'Advisor' || isUserAdminOrPM(currentUser)) && (
            <div className="bg-[#F8FAFB] dark:bg-slate-800/60 p-2 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 flex items-center justify-between gap-2" onClick={(e) => e.stopPropagation()}>
              <span className="text-[11px] text-[#838899] font-medium shrink-0">Gán vào:</span>
              <Dropdown
                value=""
                onChange={(newMsId) => {
                  if (newMsId) {
                    updateTask(t.id, { milestoneId: newMsId });
                  }
                }}
                placeholder="Chọn Milestone..."
                options={filteredMilestones.map((m) => ({
                  value: m.id,
                  label: m.title,
                }))}
                size="sm"
                className="flex-1"
                buttonClassName="py-1 px-2 text-[11px] font-medium text-[#1D202A] bg-white border-[#E8E9EF]"
              />
            </div>
          )}

          <div className="flex items-center justify-between text-xs pt-2 border-t border-[#E8E9EF]/80 dark:border-slate-800 gap-2 flex-wrap">
            <div className="text-[11px] text-[#838899] flex items-center gap-2 flex-wrap">
              {!isParent && (
                <>
                  {isMyPendingRequest ? (
                    <SahoStatusTag variant="warning" size="sm">Bạn đã xin nhận</SahoStatusTag>
                  ) : isOtherPendingRequest ? (
                    <SahoStatusTag variant="warning" size="sm">@{t.assignmentRequestedBy} xin nhận</SahoStatusTag>
                  ) : isUnassigned ? (
                    <span className="text-[#A2A6B4] italic">Chưa gán</span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <UserAvatar user={assigneeUser} account={t.assigneeAccount} size="xs" />
                      <strong className={getUserRoleColorClass(assigneeUser?.role)}>{t.assigneeAccount}</strong>
                    </span>
                  )}
                  <span className="text-[#D0D5DF]">•</span>
                  <span className="font-mono font-semibold text-[#1D202A] dark:text-slate-200">{displayEst}h</span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              {isUnassigned && !isDone && isMember && (
                isMyPendingRequest ? (
                  <SahoStatusTag variant="warning" size="sm">Chờ duyệt</SahoStatusTag>
                ) : !isRequested ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!currentUser?.account) return;
                      confirmDialog({
                        title: 'Yêu cầu nhận task',
                        message: `Bạn có muốn gửi yêu cầu nhận task "${t.title}" để thực hiện trong Tuần ${selectedWeek} không?`,
                        confirmText: 'Gửi yêu cầu',
                        type: 'info',
                        onConfirm: () => {
                          requestTaskAssignment(t.id, currentUser.account, selectedWeek);
                        },
                      });
                    }}
                    className="h-[26px] px-2.5 bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[11px] font-medium rounded-[6px] transition active:scale-95 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Hand className="w-3 h-3" />
                    <span>Xin nhận</span>
                  </button>
                ) : null
              )}

              {canQuickTransfer && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    confirmDialog({
                      title: `Chuyển sang Tuần ${selectedWeek}`,
                      message: `Bạn có muốn chuyển công việc "${t.title}" sang Tuần ${selectedWeek} để tiếp tục thực hiện không?`,
                      confirmText: `Chuyển Tuần ${selectedWeek}`,
                      type: 'info',
                      onConfirm: () => {
                        updateTask(t.id, {
                          weekNumber: selectedWeek,
                          year: selectedYear,
                          requestedWeekNumber: undefined,
                        });
                      },
                    });
                  }}
                  className="h-[26px] px-2 bg-[#E6F7FF] text-[#1890FF] border border-[#BAE7FF] text-[10px] font-medium rounded-[6px] transition active:scale-95 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  title={`Chuyển sang Tuần ${selectedWeek} để tiếp tục làm việc`}
                >
                  <ArrowRight className="w-3 h-3" />
                  <span>Tuần {selectedWeek}</span>
                </button>
              )}

              <button
                type="button"
                onClick={(e) => handleToggleTaskActionMenu(e, t, milestoneId, isNestedSubtask)}
                className={`relative w-7 h-7 rounded-[6px] flex items-center justify-center transition active:scale-95 cursor-pointer ${
                  openActionMenu?.task.id === t.id
                    ? 'bg-[#E6F7FF] text-[#1890FF]'
                    : isUnread
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#838899]'
                }`}
                title="Thao tác"
              >
                <MoreVertical className="w-4 h-4" />
                {isUnread && (
                  <span className="absolute top-0.5 right-0.5 w-2 h-2 bg-[#FF4D4F] rounded-full ring-2 ring-white" />
                )}
              </button>
            </div>
          </div>
        </div>

        {/* NESTED SUBTASKS ACCORDION LIST */}
        {showTreeStemDown && (
          visibleChildSubtasks.map((st, sIdx) =>
            renderTaskRow(
              st,
              sIdx,
              st.status === 'Done' || (st.completionPercentage || 0) >= 100,
              milestoneId,
              true,
              sIdx === visibleChildSubtasks.length - 1,
              canDragRow
            )
          )
        )}
      </React.Fragment>
    );
  };

  const milestoneSummaryStats = useMemo(() => {
    const msIdSet = new Set(filteredMilestones.map((m) => m.id));
    const allMsTasks = deduplicateTasksForMilestoneView(
      tasks.filter(
        (t) =>
          (t.weekNumber === undefined || t.weekNumber >= 95) &&
          Boolean(t.milestoneId && msIdSet.has(t.milestoneId)) &&
          isTaskRoleMatch(t.role) &&
          isTaskAssigneeMatch(t) &&
          isTaskSearchMatch(t)
      )
    );
    const doneTasks = allMsTasks.filter((t) => isTaskDoneInMilestone(t));
    const activeTasksCount = allMsTasks.length - doneTasks.length;
    const totalEffort = allMsTasks.reduce((sum, t) => sum + (t.estimatedEffort || 0), 0);
    const pctDone = allMsTasks.length > 0 ? Math.round((doneTasks.length / allMsTasks.length) * 100) : 0;

    const adhocDone = filteredAdhocTasks.filter((t) => isTaskDoneInMilestone(t));
    const adhocActiveCount = filteredAdhocTasks.length - adhocDone.length;
    const adhocEffort = filteredAdhocTasks.reduce((sum, t) => sum + (t.estimatedEffort || 0), 0);
    const adhocPctDone =
      filteredAdhocTasks.length > 0 ? Math.round((adhocDone.length / filteredAdhocTasks.length) * 100) : 0;

    return {
      milestoneCount: filteredMilestones.length,
      totalMsTasks: allMsTasks.length,
      activeMsTasksCount: activeTasksCount,
      doneMsTasksCount: doneTasks.length,
      msPctDone: pctDone,
      msTotalEffort: totalEffort,
      adhocTotal: filteredAdhocTasks.length,
      adhocActiveCount,
      adhocDoneCount: adhocDone.length,
      adhocPctDone,
      adhocEffort,
    };
  }, [filteredMilestones, filteredAdhocTasks, tasks, adminSelectedRole, assigneeFilter, searchQuery]);

  return (
    <div className="space-y-4">
      {/* Header Banner + Saho KPI Stat Strip (matching Figma Page-Employee-Profile & WorkScheduleTable) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3.5 items-stretch">
        {/* Left Hero Card (6 cols on xl) */}
        <div className="xl:col-span-6 saho-hero-card border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg sm:text-xl font-bold text-[#1D202A] dark:text-slate-100 tracking-tight">
                  <span className="sm:hidden">Milestones</span>
                  <span className="hidden sm:inline">Milestones & Break Tasks</span>
                </h2>
                <SahoStatusTag variant="info">
                  {canCreateMilestone ? 'PO, Admin & PM' : 'Leader & Thành viên'}
                </SahoStatusTag>
              </div>
              <p className="text-[13px] text-[#838899] dark:text-slate-400 mt-1">
                Quản lý cột mốc dự án, phân rã đầu việc và theo dõi tiến độ bàn giao.
              </p>
            </div>
          </div>

          {/* Saho Tab Navigation Bar */}
          <div className="flex items-center gap-1 bg-white/85 dark:bg-slate-900/80 p-1 rounded-[8px] border border-[#E8E9EF] dark:border-slate-800 w-full sm:w-fit overflow-x-auto no-scrollbar">
            <button
              onClick={() => setSubTab('MILESTONES')}
              className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 h-[30px] px-3 rounded-[6px] text-[13px] font-medium transition-all active:scale-95 whitespace-nowrap cursor-pointer ${
                subTab === 'MILESTONES'
                  ? 'bg-[#1890FF] text-white shadow-xs'
                  : 'text-[#838899] dark:text-slate-300 hover:text-[#1890FF] hover:bg-[rgba(64,169,255,0.08)]'
              }`}
            >
              <Flag className="w-3.5 h-3.5" />
              <span className="sm:hidden">Milestones</span>
              <span className="hidden sm:inline">Cột Mốc Milestone</span>
              <span
                className={`text-[11px] px-1.5 py-0.2 rounded-full font-semibold tabular-nums ${
                  subTab === 'MILESTONES'
                    ? 'bg-white/20 text-white'
                    : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#838899]'
                }`}
              >
                {filteredMilestones.length}
              </span>
            </button>
            <button
              onClick={() => setSubTab('ADHOC')}
              className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 h-[30px] px-3 rounded-[6px] text-[13px] font-medium transition-all active:scale-95 whitespace-nowrap cursor-pointer ${
                subTab === 'ADHOC'
                  ? 'bg-[#1890FF] text-white shadow-xs'
                  : 'text-[#838899] dark:text-slate-300 hover:text-[#1890FF] hover:bg-[rgba(64,169,255,0.08)]'
              }`}
            >
              <Inbox className="w-3.5 h-3.5" />
              <span className="sm:hidden">Task Tự Do</span>
              <span className="hidden sm:inline">Task Tự Do & Phát Sinh</span>
              <span
                className={`text-[11px] px-1.5 py-0.2 rounded-full font-semibold tabular-nums ${
                  subTab === 'ADHOC'
                    ? 'bg-white/20 text-white'
                    : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#838899]'
                }`}
              >
                {filteredAdhocTasks.length}
              </span>
            </button>
          </div>
        </div>

        {/* Right KPI Cards (4 Saho Stat Cards matching Figma Card-Analyze-EmployeeProfile) */}
        <div className="xl:col-span-6 grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4 gap-3">
          {subTab === 'MILESTONES' ? (
            <>
              <div className="bg-[#F8FAFB] dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[8px] p-3 flex flex-col justify-between min-h-[104px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200 truncate">
                    Tổng cột mốc
                  </span>
                  <Flag className="w-4 h-4 text-[#1890FF] shrink-0" />
                </div>
                <div>
                  <p className="text-[26px] font-bold text-[#1D202A] dark:text-white leading-tight tabular-nums">
                    {milestoneSummaryStats.milestoneCount}
                  </p>
                  <p className="text-[11px] text-[#A2A6B4] mt-0.5">Theo bộ lọc</p>
                </div>
              </div>

              <div className="bg-[#F8FAFB] dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[8px] p-3 flex flex-col justify-between min-h-[104px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200 truncate">
                    Đầu việc
                  </span>
                  <Layers className="w-4 h-4 text-[#1890FF] shrink-0" />
                </div>
                <div>
                  <p className="text-[26px] font-bold text-[#1D202A] dark:text-white leading-tight tabular-nums">
                    {milestoneSummaryStats.totalMsTasks}
                  </p>
                  <p className="text-[11px] text-[#1890FF] font-medium mt-0.5">
                    {milestoneSummaryStats.activeMsTasksCount} đang mở
                  </p>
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
                    {milestoneSummaryStats.doneMsTasksCount}
                  </p>
                  <p className="text-[11px] text-[#0AB185] font-bold mt-0.5">
                    {milestoneSummaryStats.msPctDone}% hoàn tất
                  </p>
                </div>
              </div>

              <div className="bg-[#F8FAFB] dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[8px] p-3 flex flex-col justify-between min-h-[104px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200 truncate">
                    Tổng Effort
                  </span>
                  <Clock className="w-4 h-4 text-[#0AB185] shrink-0" />
                </div>
                <div>
                  <p className="text-[26px] font-bold text-[#1890FF] dark:text-sky-400 leading-tight tabular-nums font-mono">
                    {milestoneSummaryStats.msTotalEffort}h
                  </p>
                  <p className="text-[11px] text-[#A2A6B4] mt-0.5">Ước tính (Est)</p>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="bg-[#F8FAFB] dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[8px] p-3 flex flex-col justify-between min-h-[104px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200 truncate">
                    Task tự do
                  </span>
                  <Inbox className="w-4 h-4 text-[#1890FF] shrink-0" />
                </div>
                <div>
                  <p className="text-[26px] font-bold text-[#1D202A] dark:text-white leading-tight tabular-nums">
                    {milestoneSummaryStats.adhocTotal}
                  </p>
                  <p className="text-[11px] text-[#A2A6B4] mt-0.5">Ngoài milestone</p>
                </div>
              </div>

              <div className="bg-[#F8FAFB] dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[8px] p-3 flex flex-col justify-between min-h-[104px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200 truncate">
                    Đang mở
                  </span>
                  <Layers className="w-4 h-4 text-[#FFA940] shrink-0" />
                </div>
                <div>
                  <p className="text-[26px] font-bold text-[#1D202A] dark:text-white leading-tight tabular-nums">
                    {milestoneSummaryStats.adhocActiveCount}
                  </p>
                  <p className="text-[11px] text-[#1890FF] font-medium mt-0.5">Chưa hoàn thành</p>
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
                    {milestoneSummaryStats.adhocDoneCount}
                  </p>
                  <p className="text-[11px] text-[#0AB185] font-bold mt-0.5">
                    {milestoneSummaryStats.adhocPctDone}% hoàn tất
                  </p>
                </div>
              </div>

              <div className="bg-[#F8FAFB] dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[8px] p-3 flex flex-col justify-between min-h-[104px]">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-200 truncate">
                    Tổng Effort
                  </span>
                  <Clock className="w-4 h-4 text-[#0AB185] shrink-0" />
                </div>
                <div>
                  <p className="text-[26px] font-bold text-[#1890FF] dark:text-sky-400 leading-tight tabular-nums font-mono">
                    {milestoneSummaryStats.adhocEffort}h
                  </p>
                  <p className="text-[11px] text-[#A2A6B4] mt-0.5">Ước tính (Est)</p>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Standalone Filter Toolbar (matching Figma 182571:13904 & WorkScheduleTable) */}
      <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1 min-w-0">
          {/* Search Input (34px height) */}
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-[#838899] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              placeholder="Tìm kiếm task, mã task, milestone..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-[34px] bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] pl-9 pr-8 text-[13px] text-[#1D202A] dark:text-slate-100 placeholder-[#838899] focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-[#1890FF] focus:shadow-[0_0_0_3px_#E6F7FF] transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#A2A6B4] hover:text-[#1D202A] p-0.5 cursor-pointer"
                title="Xóa tìm kiếm"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Unassigned Team Members Tag */}
          {(() => {
            const { unassignedMembers, unassignedTasks } = getRoleUnassignedData(adminSelectedRole);
            if (unassignedMembers.length === 0) return null;
            const roleObj = roles.find((r) => isSpecializationMatchingRole(r.code, adminSelectedRole));
            return (
              <RoleUnassignedMembersTag
                roleCode={adminSelectedRole}
                roleLabel={roleObj?.name || adminSelectedRole}
                unassignedUsers={unassignedMembers}
                unassignedTasksCount={unassignedTasks.length}
                selectedWeek={selectedWeek}
                selectedYear={selectedYear}
                canManage={canManageRoleGroup(adminSelectedRole)}
                onOpenAssignModal={(targetUser) => {
                  setAssigningMember({
                    user: targetUser,
                    roleCode: adminSelectedRole,
                    roleLabel: roleObj?.name || adminSelectedRole,
                    unassignedTasks,
                  });
                }}
              />
            );
          })()}
        </div>

        {/* Right Filter Dropdowns & Collapse Controls */}
        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
          {/* Member / Assignee Filter Dropdown */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-[#838899] shrink-0 hidden sm:inline">
              Thành viên:
            </span>
            <Dropdown
              value={assigneeFilter}
              onChange={setAssigneeFilter}
              options={[
                { value: 'ALL', label: 'Tất cả thành viên' },
                { value: 'UNASSIGNED', label: 'Chưa phân công' },
                ...users
                  .filter((u) => isMemberInRole(u, adminSelectedRole))
                  .map((u) => ({
                    value: u.account,
                    label: u.name ? `${u.name} (@${u.account})` : `@${u.account}`,
                  })),
              ]}
              size="sm"
              buttonClassName="h-[34px] py-0 px-3 text-xs font-medium bg-white dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF]"
            />
          </div>

          {/* Role Selector Dropdown */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-medium text-[#838899] shrink-0 hidden sm:inline">
              Role:
            </span>
            <Dropdown
              value={adminSelectedRole}
              onChange={(val) => {
                setAdminSelectedRole(val);
                setAssigneeFilter('ALL');
              }}
              options={roles.map((r) => ({
                value: r.code,
                label: `Role ${r.code}`,
              }))}
              size="sm"
              buttonClassName="h-[34px] py-0 px-3 text-xs font-medium bg-white dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF]"
            />
          </div>

          {/* Create Adhoc Task Button placed right beside Role filter */}
          {subTab === 'ADHOC' && (
            <>
              <div className="h-5 w-px bg-[#E8E9EF] dark:bg-slate-800 hidden sm:block mx-0.5" />
              <button
                type="button"
                onClick={handleOpenCreateAdhocTask}
                className="inline-flex items-center gap-1.5 h-[34px] px-3.5 bg-[#1890FF] hover:bg-[#40A9FF] text-white text-xs font-medium rounded-[8px] shadow-[0_2px_6px_rgba(24,144,255,0.28)] transition active:scale-95 shrink-0 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Tạo Task Tự Do</span>
              </button>
            </>
          )}

          {/* Collapse / Expand All Controls & Create Milestone CTA (Milestones Tab) */}
          {subTab === 'MILESTONES' && (filteredMilestones.length > 0 || canCreateMilestone) && (
            <>
              <div className="h-5 w-px bg-[#E8E9EF] dark:bg-slate-800 hidden sm:block mx-0.5" />
              <div className="flex items-center gap-1.5">
                {filteredMilestones.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={handleCollapseAll}
                      className="h-[34px] px-2.5 text-xs font-medium text-[#838899] hover:text-[#1890FF] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-[rgba(24,144,255,0.06)] border border-[#E8E9EF] dark:border-slate-700 hover:border-[#1890FF]/40 rounded-[8px] transition active:scale-95 cursor-pointer inline-flex items-center gap-1"
                      title="Thu gọn tất cả các Milestone"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">Thu gọn</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExpandAll}
                      className="h-[34px] px-2.5 text-xs font-medium text-[#838899] hover:text-[#1890FF] bg-[#F8FAFB] dark:bg-slate-800 hover:bg-[rgba(24,144,255,0.06)] border border-[#E8E9EF] dark:border-slate-700 hover:border-[#1890FF]/40 rounded-[8px] transition active:scale-95 cursor-pointer inline-flex items-center gap-1"
                      title="Mở rộng tất cả các Milestone"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">Mở rộng</span>
                    </button>
                  </>
                )}
                {canCreateMilestone && (
                  <button
                    type="button"
                    onClick={() => setIsAddMsOpen(true)}
                    className="inline-flex items-center gap-1.5 h-[34px] px-3.5 bg-[#1890FF] hover:bg-[#40A9FF] text-white text-xs font-medium rounded-[8px] shadow-[0_2px_6px_rgba(24,144,255,0.28)] transition active:scale-95 shrink-0 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tạo Milestone</span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Add Milestone Form (Saho Card) */}
      {subTab === 'MILESTONES' && isAddMsOpen && (
        <form
          onSubmit={handleCreateMilestone}
          className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-5 shadow-xs space-y-4 tab-content-animate"
        >
          <div className="flex items-center justify-between border-b border-[#E8E9EF] dark:border-slate-800 pb-3">
            <h3 className="text-sm font-bold text-[#1D202A] dark:text-slate-100 flex items-center gap-2">
              <span className="w-7 h-7 rounded-[8px] bg-[#E6F7FF] dark:bg-sky-950/60 text-[#1890FF] flex items-center justify-center">
                <Flag className="w-3.5 h-3.5" />
              </span>
              Tạo Cột Mốc Milestone Mới
            </h3>
            <button
              type="button"
              onClick={() => setIsAddMsOpen(false)}
              className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[#838899] hover:text-[#1D202A] hover:bg-[#F3F4F7] transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="text-xs font-medium text-[#49526A] dark:text-slate-300 block mb-1">
                Tên cột mốc <span className="text-[#FF4D4F]">*</span>
              </label>
              <input
                type="text"
                placeholder="VD: 1. Foundation"
                value={msTitle}
                onChange={(e) => setMsTitle(e.target.value)}
                className="w-full h-[34px] bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-3 text-xs font-semibold text-[#1D202A] dark:text-slate-100 focus:bg-white focus:outline-none focus:border-[#1890FF] focus:shadow-[0_0_0_3px_#E6F7FF]"
                required
              />
            </div>
            <div>
              <label className="text-xs font-medium text-[#49526A] dark:text-slate-300 block mb-1">
                Timeline (Thời gian dự kiến)
              </label>
              <input
                type="text"
                placeholder="VD: (2-3 tuần) hoặc Tuần 1-3"
                value={msTimeline}
                onChange={(e) => setMsTimeline(e.target.value)}
                className="w-full h-[34px] bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-3 text-xs text-[#1D202A] dark:text-slate-200 focus:bg-white focus:outline-none focus:border-[#1890FF] focus:shadow-[0_0_0_3px_#E6F7FF]"
              />
            </div>
            <DatePicker
              label="Deadline (Hạn chót xong)"
              value={msDeadline}
              onChange={(dateStr) => setMsDeadline(dateStr)}
              placeholder="Chọn hạn chót..."
              size="md"
            />
            <div>
              <label className="text-xs font-medium text-[#49526A] dark:text-slate-300 block mb-1">
                Module Code (Mã module)
              </label>
              <input
                type="text"
                placeholder="VD: HR_001, SC_002, FA_005"
                value={msModuleCode}
                onChange={(e) => setMsModuleCode(e.target.value)}
                className="w-full h-[34px] bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-3 text-xs font-mono text-[#1D202A] dark:text-slate-200 focus:bg-white focus:outline-none focus:border-[#1890FF] focus:shadow-[0_0_0_3px_#E6F7FF]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium text-[#49526A] dark:text-slate-300 block mb-1">
                Goal (Mục tiêu của Milestone)
              </label>
              <textarea
                rows={3}
                placeholder="VD: Xây dựng nền tảng dùng chung cho toàn bộ ERP..."
                value={msGoal}
                onChange={(e) => setMsGoal(e.target.value)}
                className="w-full bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-3 py-2 text-xs text-[#1D202A] dark:text-slate-200 focus:bg-white focus:outline-none focus:border-[#1890FF] focus:shadow-[0_0_0_3px_#E6F7FF] resize-none"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-[#49526A] dark:text-slate-300">
                  Deliverable (Sản phẩm bàn giao)
                </label>
                <span className="text-[11px] text-[#A2A6B4]">Xuống dòng cho mỗi sản phẩm</span>
              </div>
              <textarea
                rows={3}
                placeholder={`VD:\nLogin\nPhân quyền\nUpload file\nGửi email...`}
                value={msDeliverable}
                onChange={(e) => setMsDeliverable(e.target.value)}
                className="w-full bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-3 py-2 text-xs text-[#1D202A] dark:text-slate-200 focus:bg-white focus:outline-none focus:border-[#1890FF] focus:shadow-[0_0_0_3px_#E6F7FF] resize-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setIsAddMsOpen(false)}
              className="h-[32px] px-3.5 bg-white dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[#49526A] dark:text-slate-300 text-xs font-medium rounded-[8px] hover:bg-[#F3F4F7] transition active:scale-95 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              className="h-[32px] px-4 bg-[#1890FF] hover:bg-[#40A9FF] text-white text-xs font-medium rounded-[8px] shadow-[0_2px_6px_rgba(24,144,255,0.28)] transition active:scale-95 cursor-pointer"
            >
              Lưu Milestone
            </button>
          </div>
        </form>
      )}

      {/* TAB 1: MILESTONES LIST */}
      {subTab === 'MILESTONES' && (
        <div className="space-y-3.5 tab-content-animate">
          {filteredMilestones.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-12 text-center text-[#838899] text-xs flex flex-col items-center gap-2">
              <div className="w-11 h-11 rounded-[12px] bg-[#F3F4F7] dark:bg-slate-800 flex items-center justify-center mb-1">
                <FolderOpen className="w-5 h-5 text-[#A2A6B4]" />
              </div>
              <span className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-200">
                {searchQuery.trim()
                  ? `Không tìm thấy cột mốc hoặc đầu việc nào phù hợp với "${searchQuery}".`
                  : 'Chưa có cột mốc Milestone nào thuộc chuyên môn / bộ lọc này.'}
              </span>
              <span className="text-[#838899]">
                {searchQuery.trim() ? (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="mt-1 text-[#1890FF] hover:text-[#40A9FF] font-semibold underline cursor-pointer"
                  >
                    Xóa từ khóa tìm kiếm
                  </button>
                ) : currentUser?.role === 'Leader' || currentUser?.role === 'Advisor' || isUserAdminOrPM(currentUser) ? (
                  'Hãy bấm "Tạo Milestone" để thiết lập cột mốc và phân rã đầu việc.'
                ) : (
                  'Cột mốc và đầu việc của chuyên môn này sẽ xuất hiện khi Leader phân bổ.'
                )}
              </span>
            </div>
          ) : (
            filteredMilestones.map((ms, index) => {
              const msOrderNumber = index + 1;
              const displayTitle = formatMilestoneTitle(ms.title, msOrderNumber);
              const msTasksAll = deduplicateTasksForMilestoneView(
                tasks.filter(
                  (t) =>
                    (t.weekNumber === undefined || t.weekNumber >= 95) &&
                    t.milestoneId === ms.id &&
                    isTaskRoleMatch(t.role) &&
                    isTaskAssigneeMatch(t) &&
                    isTaskSearchMatch(t)
                )
              );
              const activeMsTasks = sortActiveTasks(msTasksAll.filter((t) => !isTaskDoneInMilestone(t)));
              const doneMsTasks = msTasksAll.filter((t) => isTaskDoneInMilestone(t));

              const totalHours = msTasksAll.reduce((acc, t) => acc + (t.estimatedEffort || 0), 0);
              const doneCount = doneMsTasks.length;
              const progress = msTasksAll.length > 0 ? Math.round((doneCount / msTasksAll.length) * 100) : 0;
              const isEditing = editingMilestoneId === ms.id;
              const isCollapsed = searchQuery.trim() ? false : collapsedMilestones.has(ms.id);
              const isDoneCollapsed = searchQuery.trim() ? false : !expandedDoneSections.has(ms.id);
              const deliverableItems = parseDeliverables(ms.deliverable);
              const isDeliverableExpanded = expandedDeliverables.has(ms.id);
              const visibleDeliverables = isDeliverableExpanded ? deliverableItems : deliverableItems.slice(0, 4);
              const hasMoreDeliverables = deliverableItems.length > 4;
              const deadlineInfo = formatDeadlineBadge(ms.deadline || ms.targetDate);
              const visibleActiveRootTasks = activeMsTasks.filter(
                (t) => !t.subtaskParentId || !activeMsTasks.some((p) => p.id === t.subtaskParentId)
              );

              return (
                <div
                  key={ms.id}
                  className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] overflow-hidden shadow-[0_1px_2px_rgba(29,32,42,0.03)] transition-shadow hover:shadow-[0_4px_12px_rgba(29,32,42,0.05)]"
                >
                  {/* Milestone Header Bar (Clean Saho Surface) */}
                  <div
                    onClick={() => {
                      if (!isEditing) {
                        toggleCollapseMilestone(ms.id);
                      }
                    }}
                    className={`bg-white dark:bg-slate-900 hover:bg-[#F8FAFB] dark:hover:bg-slate-800/40 p-4 sm:px-5 sm:py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 transition-colors cursor-pointer select-none ${
                      isCollapsed ? '' : 'border-b border-[#E8E9EF] dark:border-slate-800'
                    }`}
                    title={isCollapsed ? 'Bấm để mở rộng danh sách task trong Milestone' : 'Bấm để thu gọn Milestone'}
                  >
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                        <div className="w-7 h-7 rounded-[8px] bg-[#E6F7FF] dark:bg-sky-950/60 border border-[#BAE7FF] dark:border-sky-800/60 flex items-center justify-center text-[#1890FF] font-bold text-xs tabular-nums">
                          {msOrderNumber}
                        </div>
                        <div className="w-6 h-6 rounded-[6px] text-[#838899] hover:text-[#1D202A] hover:bg-[#F3F4F7] dark:hover:bg-slate-800 flex items-center justify-center transition">
                          <ChevronDown
                            className={`w-4 h-4 transition-transform duration-200 ${
                              isCollapsed ? '-rotate-90' : 'rotate-0'
                            }`}
                          />
                        </div>
                      </div>

                      <div className="flex-1 min-w-0" onClick={(e) => isEditing && e.stopPropagation()}>
                        {isEditing ? (
                          <div className="space-y-2.5 bg-[#F8FAFB] dark:bg-slate-800/60 p-3.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700">
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                              <div>
                                <label className="text-[11px] font-medium text-[#49526A] dark:text-slate-300 block mb-1">
                                  Tên cột mốc:
                                </label>
                                <input
                                  value={editMsTitle}
                                  onChange={(e) => setEditMsTitle(e.target.value)}
                                  placeholder="Milestone (Tên cột mốc)..."
                                  className="w-full h-[32px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-2.5 text-xs font-semibold text-[#1D202A] dark:text-slate-100 focus:outline-none focus:border-[#1890FF]"
                                />
                              </div>
                              <div>
                                <label className="text-[11px] font-medium text-[#49526A] dark:text-slate-300 block mb-1">
                                  Thời gian dự kiến:
                                </label>
                                <input
                                  value={editMsTimeline}
                                  onChange={(e) => setEditMsTimeline(e.target.value)}
                                  placeholder="Timeline (VD: (2-3 tuần))..."
                                  className="w-full h-[32px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-2.5 text-xs text-[#1D202A] dark:text-slate-200 focus:outline-none focus:border-[#1890FF]"
                                />
                              </div>
                              <DatePicker
                                label="Hạn chót xong:"
                                value={editMsDeadline}
                                onChange={(dateStr) => setEditMsDeadline(dateStr)}
                                placeholder="Chọn hạn chót..."
                                size="sm"
                              />
                              <div>
                                <label className="text-[11px] font-medium text-[#49526A] dark:text-slate-300 block mb-1">
                                  Mã module:
                                </label>
                                <input
                                  value={editMsModuleCode}
                                  onChange={(e) => setEditMsModuleCode(e.target.value)}
                                  placeholder="Module Code (VD: HR_001)..."
                                  className="w-full h-[32px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-2.5 text-xs font-mono text-[#1D202A] dark:text-slate-200 focus:outline-none focus:border-[#1890FF]"
                                />
                              </div>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                              <div>
                                <label className="text-[11px] font-medium text-[#49526A] dark:text-slate-300 block mb-1">
                                  Mục tiêu (Goal):
                                </label>
                                <textarea
                                  rows={2}
                                  value={editMsGoal}
                                  onChange={(e) => setEditMsGoal(e.target.value)}
                                  placeholder="Goal (Mục tiêu của Milestone)..."
                                  className="w-full bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-2.5 py-1.5 text-xs text-[#1D202A] dark:text-slate-200 focus:outline-none focus:border-[#1890FF] resize-none"
                                />
                              </div>
                              <div>
                                <div className="flex items-center justify-between mb-1">
                                  <label className="text-[11px] font-medium text-[#49526A] dark:text-slate-300">
                                    Sản phẩm bàn giao (Deliverable):
                                  </label>
                                  <span className="text-[10px] text-[#A2A6B4]">Xuống dòng mỗi mục</span>
                                </div>
                                <textarea
                                  rows={2}
                                  value={editMsDeliverable}
                                  onChange={(e) => setEditMsDeliverable(e.target.value)}
                                  placeholder="Deliverable (Sản phẩm bàn giao - mỗi dòng 1 mục)..."
                                  className="w-full bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-2.5 py-1.5 text-xs text-[#1D202A] dark:text-slate-200 focus:outline-none focus:border-[#1890FF] resize-none"
                                />
                              </div>
                            </div>
                            <div className="flex justify-end gap-2 pt-1">
                              <button
                                onClick={() => setEditingMilestoneId(null)}
                                className="h-[30px] px-3 bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 text-[#49526A] dark:text-slate-300 text-xs font-medium rounded-[8px] hover:bg-[#F3F4F7] transition cursor-pointer"
                              >
                                Hủy
                              </button>
                              <button
                                onClick={() => handleSaveMilestone(ms.id)}
                                className="h-[30px] px-3.5 bg-[#1890FF] hover:bg-[#40A9FF] text-white text-xs font-medium rounded-[8px] transition cursor-pointer"
                              >
                                Lưu thay đổi
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <h3 className="text-[15px] font-bold text-[#1D202A] dark:text-slate-100 tracking-tight">
                                {displayTitle}
                              </h3>
                              {ms.timeline && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-[6px] bg-[#F3F4F7] dark:bg-slate-800 text-[#49526A] dark:text-slate-300">
                                  <Clock className="w-3 h-3 text-[#838899]" />
                                  <span>{ms.timeline}</span>
                                </span>
                              )}
                              {deadlineInfo && (
                                <SahoStatusTag
                                  variant={
                                    deadlineInfo.isOverdue
                                      ? 'danger'
                                      : deadlineInfo.isUrgent
                                      ? 'warning'
                                      : 'info'
                                  }
                                  size="sm"
                                  shape="pill"
                                >
                                  <Calendar className="w-3 h-3 shrink-0" />
                                  <span>{deadlineInfo.text}</span>
                                </SahoStatusTag>
                              )}
                              {ms.moduleCode && (
                                <span className="inline-flex items-center gap-1 text-[11px] font-mono font-medium px-2 py-0.5 rounded-[6px] bg-[#F8FAFB] dark:bg-slate-800/80 text-[#49526A] dark:text-slate-300 border border-[#E8E9EF] dark:border-slate-700">
                                  <Package className="w-3 h-3 text-[#838899]" />
                                  <span>{ms.moduleCode}</span>
                                </span>
                              )}
                              <span className="text-[11px] font-medium text-[#838899]">
                                • {msTasksAll.length} đầu việc
                              </span>
                              {isCollapsed && (
                                <SahoStatusTag variant="neutral" size="sm">
                                  Đã thu gọn
                                </SahoStatusTag>
                              )}
                            </div>

                            {/* Goal */}
                            {(ms.goal || ms.description) && (
                              <p className="text-xs text-[#838899] dark:text-slate-400 flex items-start gap-1.5 leading-relaxed">
                                <Target className="w-3.5 h-3.5 text-[#1890FF] shrink-0 mt-0.5" />
                                <span>
                                  <span className="font-semibold text-[#49526A] dark:text-slate-300">Goal:</span>{' '}
                                  {ms.goal || ms.description}
                                </span>
                              </p>
                            )}

                            {/* Deliverables as subtle Saho chips */}
                            {deliverableItems.length > 0 ? (
                              <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                                <span className="text-[11px] font-medium text-[#838899] mr-0.5">
                                  Deliverable:
                                </span>
                                {visibleDeliverables.map((item, idx) => (
                                  <span
                                    key={idx}
                                    className="inline-flex items-center gap-1.5 text-[11px] font-medium bg-[#F8FAFB] dark:bg-slate-800/80 text-[#1D202A] dark:text-slate-200 border border-[#E8E9EF] dark:border-slate-700 px-2 py-0.5 rounded-[6px]"
                                  >
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185] shrink-0" />
                                    <span>{item}</span>
                                  </span>
                                ))}
                                {hasMoreDeliverables && (
                                  <button
                                    type="button"
                                    onClick={(e) => toggleExpandDeliverable(ms.id, e)}
                                    className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[#1890FF] hover:text-[#40A9FF] bg-[#E6F7FF]/70 dark:bg-sky-950/50 hover:bg-[#E6F7FF] px-2 py-0.5 rounded-[6px] transition active:scale-95 cursor-pointer"
                                    title={isDeliverableExpanded ? 'Thu gọn bớt danh sách sản phẩm bàn giao' : 'Xem toàn bộ sản phẩm bàn giao'}
                                  >
                                    {isDeliverableExpanded ? 'Thu gọn' : `+${deliverableItems.length - 4} mục khác`}
                                  </button>
                                )}
                              </div>
                            ) : ms.deliverable ? (
                              <p className="text-xs text-[#49526A] dark:text-slate-300 flex items-center gap-1.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185] shrink-0" />
                                <span className="font-medium text-[#838899]">Deliverable:</span>
                                <span>{ms.deliverable}</span>
                              </p>
                            ) : null}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right Metrics + Actions Cluster */}
                    <div className="flex items-center justify-between lg:justify-end gap-4 text-xs shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-[#E8E9EF] dark:border-slate-800" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center gap-4">
                        {/* Progress bar (Figma SahoProgressLine) */}
                        <div className="w-28 sm:w-32">
                          <div className="flex items-center justify-between text-[11px] mb-1">
                            <span className="text-[#838899]">Tiến độ</span>
                            <span
                              className={`font-semibold tabular-nums ${
                                progress >= 100
                                  ? 'text-[#0AB185]'
                                  : progress > 0
                                  ? 'text-[#1890FF]'
                                  : 'text-[#838899]'
                              }`}
                            >
                              {progress}%
                            </span>
                          </div>
                          <SahoProgressLine value={progress} showLabel={false} size="sm" />
                        </div>

                        <div className="h-7 w-px bg-[#E8E9EF] dark:bg-slate-800 hidden sm:block" />

                        {/* Effort summary */}
                        <div className="text-right min-w-[52px]">
                          <span className="text-[#838899] block text-[10px]">Effort</span>
                          <span className="font-bold text-[13px] text-[#1D202A] dark:text-slate-100 font-mono tabular-nums">
                            {totalHours}h
                          </span>
                        </div>
                      </div>

                      {!isEditing && (
                        <div className="flex items-center gap-1.5">
                          {canManageMilestone(ms) && (
                            <>
                              <button
                                onClick={() => handleStartEditMilestone(ms)}
                                className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[#838899] hover:text-[#1890FF] hover:bg-[rgba(24,144,255,0.08)] transition cursor-pointer"
                                title="Sửa milestone"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => {
                                  confirmDialog({
                                    title: 'Xác nhận xóa Milestone',
                                    message: `Bạn có chắc chắn muốn xóa cột mốc "${ms.title}"? Tất cả các đầu việc trong milestone này cũng sẽ bị xóa vĩnh viễn.`,
                                    confirmText: 'Xác nhận xóa',
                                    type: 'danger',
                                    onConfirm: () => deleteMilestone(ms.id),
                                  });
                                }}
                                className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[#838899] hover:text-[#FF4D4F] hover:bg-[rgba(255,77,79,0.08)] transition cursor-pointer"
                                title="Xóa milestone"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => handleOpenBreakTaskForMilestone(ms.id, ms.role)}
                            className="h-[32px] px-3 bg-[#1890FF] hover:bg-[#40A9FF] text-white rounded-[8px] font-medium transition inline-flex items-center gap-1.5 shadow-[0_1px_4px_rgba(24,144,255,0.28)] active:scale-95 cursor-pointer text-xs whitespace-nowrap"
                            title={`Tạo và break task trực tiếp vào ${ms.title}`}
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Break Task</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Tasks List inside Milestone */}
                  <div
                    className={`accordion-wrapper ${
                      isCollapsed ? 'accordion-closed' : 'accordion-open'
                    }`}
                  >
                    <div className="accordion-content">
                      {/* Slim Table Column Header (Desktop) */}
                      {visibleActiveRootTasks.length > 0 && (
                        <div className="hidden md:flex items-center justify-between gap-4 px-4 h-8 bg-[#F8FAFB] dark:bg-slate-800/50 border-b border-[#E8E9EF] dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-[#838899]">
                          <span>Đầu việc ({activeMsTasks.length})</span>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="w-[144px]">Phụ trách</span>
                            <span className="w-[56px] text-right">Effort</span>
                            <span className="w-[120px] text-right">Trạng thái</span>
                            <span className="w-[132px] text-right">Thao tác</span>
                          </div>
                        </div>
                      )}

                      <div className="divide-y divide-[#E8E9EF]/80 dark:divide-slate-800">
                        {msTasksAll.length === 0 ? (
                          <div className="py-8 text-center text-[#A2A6B4] text-xs">
                            Chưa có đầu việc nào được break trong cột mốc này cho bộ lọc hiện tại.
                          </div>
                        ) : activeMsTasks.length === 0 && doneMsTasks.length > 0 ? (
                          <div className="py-5 text-center text-[#0AB185] font-medium text-xs bg-[rgba(10,177,133,0.04)] flex items-center justify-center gap-1.5">
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Tất cả các đầu việc trong cột mốc này đã hoàn thành</span>
                          </div>
                        ) : (
                          visibleActiveRootTasks.map((t, idx) => renderTaskRow(t, idx, false, ms.id))
                        )}
                      </div>

                      {/* Sleek Integrated Completed Tasks Footer Accordion */}
                      {doneMsTasks.length > 0 && (
                        <div className="border-t border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB] dark:bg-slate-800/40">
                          <div
                            onClick={() => toggleExpandDoneSection(ms.id)}
                            className="px-4 py-2.5 flex items-center justify-between cursor-pointer select-none hover:bg-[#F3F4F7] dark:hover:bg-slate-800/70 transition-colors"
                            title={isDoneCollapsed ? 'Bấm để mở rộng các công việc đã hoàn thành' : 'Bấm để thu gọn'}
                          >
                            <div className="flex items-center gap-2">
                              <CheckCircle2 className="w-4 h-4 text-[#0AB185] shrink-0" />
                              <span className="text-xs font-semibold text-[#1D202A] dark:text-slate-200">
                                Đã hoàn thành ({doneMsTasks.length})
                              </span>
                              <SahoStatusTag variant="success" size="sm">
                                {doneMsTasks.reduce((acc, t) => acc + (t.estimatedEffort || 0), 0)}h effort
                              </SahoStatusTag>
                            </div>

                            <div className="flex items-center gap-1 text-xs font-medium text-[#838899] hover:text-[#1D202A]">
                              <span>{isDoneCollapsed ? 'Mở rộng' : 'Thu gọn'}</span>
                              <ChevronDown
                                className={`w-4 h-4 transition-transform duration-200 ${
                                  isDoneCollapsed ? '-rotate-90' : 'rotate-0'
                                }`}
                              />
                            </div>
                          </div>

                          {!isDoneCollapsed && (
                            <div className="divide-y divide-[#E8E9EF]/70 dark:divide-slate-800 bg-white dark:bg-slate-900 border-t border-[#E8E9EF] dark:border-slate-800">
                              {doneMsTasks
                                .filter((t) => !t.subtaskParentId || !doneMsTasks.some((p) => p.id === t.subtaskParentId))
                                .map((t, idx) => renderTaskRow(t, idx, true, ms.id))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 2: AD-HOC & UNASSIGNED MILESTONE TASKS VIEW */}
      {subTab === 'ADHOC' && (() => {
        const adhocActiveTasks = sortActiveTasks(filteredAdhocTasks.filter((t) => !isTaskDoneInMilestone(t)));
        const adhocDoneTasks = filteredAdhocTasks.filter((t) => isTaskDoneInMilestone(t));
        const isAdhocDoneCollapsed = searchQuery.trim() ? false : !expandedDoneSections.has('adhoc');
        const adhocProgress =
          filteredAdhocTasks.length > 0
            ? Math.round((adhocDoneTasks.length / filteredAdhocTasks.length) * 100)
            : 0;
        const adhocTotalEffort = filteredAdhocTasks.reduce((acc, t) => acc + (t.estimatedEffort || 0), 0);
        const visibleAdhocActiveRoot = adhocActiveTasks.filter(
          (t) => !t.subtaskParentId || !adhocActiveTasks.some((p) => p.id === t.subtaskParentId)
        );

        return (
          <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] overflow-hidden shadow-[0_1px_2px_rgba(29,32,42,0.03)] tab-content-animate">
            {/* Adhoc Section Header (Unified with Milestone Cards) */}
            <div
              onClick={() => setIsAdhocCollapsed(!isAdhocCollapsed)}
              className={`bg-white dark:bg-slate-900 hover:bg-[#F8FAFB] dark:hover:bg-slate-800/40 p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 transition-colors cursor-pointer select-none ${
                isAdhocCollapsed ? '' : 'border-b border-[#E8E9EF] dark:border-slate-800'
              }`}
              title={isAdhocCollapsed ? 'Bấm để mở rộng' : 'Bấm để thu gọn'}
            >
              <div className="flex items-start gap-3">
                <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
                  <div className="w-7 h-7 rounded-[8px] bg-[#E6F7FF] dark:bg-sky-950/60 border border-[#BAE7FF] dark:border-sky-800/60 flex items-center justify-center text-[#1890FF]">
                    <Inbox className="w-4 h-4" />
                  </div>
                  <div className="w-6 h-6 rounded-[6px] text-[#838899] hover:text-[#1D202A] hover:bg-[#F3F4F7] dark:hover:bg-slate-800 flex items-center justify-center transition">
                    <ChevronDown
                      className={`w-4 h-4 transition-transform duration-200 ${
                        isAdhocCollapsed ? '-rotate-90' : 'rotate-0'
                      }`}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-[15px] font-bold text-[#1D202A] dark:text-slate-100 tracking-tight">
                      Task Tự Do & Phát Sinh (Ngoài Milestone)
                    </h3>
                    <span className="text-[11px] font-medium text-[#838899]">
                      • {filteredAdhocTasks.length} đầu việc
                    </span>
                    {isAdhocCollapsed && (
                      <SahoStatusTag variant="neutral" size="sm">
                        Đã thu gọn
                      </SahoStatusTag>
                    )}
                  </div>
                  <p className="text-xs text-[#838899] mt-0.5">
                    Các task phát sinh độc lập, chưa gắn vào cột mốc cụ thể. Leader có thể gán nhanh vào Milestone bất kỳ tại đây.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between lg:justify-end gap-4 text-xs shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-[#E8E9EF] dark:border-slate-800" onClick={(e) => e.stopPropagation()}>
                <div className="w-28 sm:w-32">
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="text-[#838899]">Tiến độ</span>
                    <span
                      className={`font-semibold tabular-nums ${
                        adhocProgress >= 100
                          ? 'text-[#0AB185]'
                          : adhocProgress > 0
                          ? 'text-[#1890FF]'
                          : 'text-[#838899]'
                      }`}
                    >
                      {adhocProgress}%
                    </span>
                  </div>
                  <SahoProgressLine value={adhocProgress} showLabel={false} size="sm" />
                </div>

                <div className="h-7 w-px bg-[#E8E9EF] dark:bg-slate-800 hidden sm:block" />

                <div className="text-right min-w-[52px]">
                  <span className="text-[#838899] block text-[10px]">Effort</span>
                  <span className="font-bold text-[13px] text-[#1D202A] dark:text-slate-100 font-mono tabular-nums">
                    {adhocTotalEffort}h
                  </span>
                </div>
              </div>
            </div>

            {/* Adhoc Tasks List */}
            <div
              className={`accordion-wrapper ${
                isAdhocCollapsed && !searchQuery.trim() ? 'accordion-closed' : 'accordion-open'
              }`}
            >
              <div className="accordion-content">
                {/* Quick Bulk Delete Toolbar */}
                {filteredAdhocTasks.length > 0 && (
                  <div className="px-4 py-2.5 bg-[#F8FAFB] dark:bg-slate-800/50 border-b border-[#E8E9EF] dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2.5">
                      {(() => {
                        const isAllSelected =
                          filteredAdhocTasks.length > 0 &&
                          filteredAdhocTasks.every((t) => selectedAdhocTaskIds.has(t.id));
                        return (
                          <SahoCheckbox
                            checked={isAllSelected}
                            onChange={() => handleToggleSelectAllAdhoc(filteredAdhocTasks)}
                            size="lg"
                            label={`Chọn tất cả (${filteredAdhocTasks.length} task)`}
                          />
                        );
                      })()}
                      {selectedAdhocTaskIds.size > 0 && (
                        <SahoStatusTag variant="info" size="sm">
                          Đã chọn {selectedAdhocTaskIds.size}
                        </SahoStatusTag>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {selectedAdhocTaskIds.size > 0 && (
                        <button
                          type="button"
                          onClick={handleDeleteSelectedAdhoc}
                          className="inline-flex items-center gap-1.5 h-[30px] px-3 bg-[#FF4D4F] hover:bg-[#ff7875] text-white rounded-[8px] font-medium text-xs transition active:scale-95 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Chuyển vào thùng rác ({selectedAdhocTaskIds.size})
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Slim Table Column Header (Desktop) for Adhoc */}
                {visibleAdhocActiveRoot.length > 0 && (
                  <div className="hidden md:flex items-center justify-between gap-4 px-4 h-8 bg-[#F8FAFB]/60 dark:bg-slate-800/40 border-b border-[#E8E9EF] dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-[#838899]">
                    <span>Đầu việc ({adhocActiveTasks.length})</span>
                    <div className="flex items-center gap-3 shrink-0">
                      {(currentUser?.role === 'Leader' || currentUser?.role === 'Advisor' || isUserAdminOrPM(currentUser)) && (
                        <span className="w-[168px]">Gán Milestone</span>
                      )}
                      <span className="w-[144px]">Phụ trách</span>
                      <span className="w-[56px] text-right">Effort</span>
                      <span className="w-[120px] text-right">Trạng thái</span>
                      <span className="w-[132px] text-right">Thao tác</span>
                    </div>
                  </div>
                )}

                <div className="divide-y divide-[#E8E9EF]/80 dark:divide-slate-800">
                  {filteredAdhocTasks.length === 0 ? (
                    <div className="py-12 text-center text-[#838899] text-xs flex flex-col items-center justify-center gap-2">
                      <div className="w-11 h-11 rounded-[12px] bg-[#F3F4F7] dark:bg-slate-800 flex items-center justify-center mb-1">
                        <FolderOpen className="w-5 h-5 text-[#A2A6B4]" />
                      </div>
                      <span className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-200">
                        {searchQuery.trim()
                          ? `Không tìm thấy task tự do nào phù hợp với "${searchQuery}".`
                          : 'Hiện không có task phát sinh ngoài milestone nào phù hợp.'}
                      </span>
                      <span className="text-[#838899]">
                        {searchQuery.trim() ? (
                          <button
                            onClick={() => setSearchQuery('')}
                            className="mt-1 text-[#1890FF] hover:text-[#40A9FF] font-semibold underline cursor-pointer"
                          >
                            Xóa từ khóa tìm kiếm
                          </button>
                        ) : (
                          'Tất cả các đầu việc hiện tại đều đã được gán vào Cột Mốc Milestone hoặc thuộc bộ lọc khác.'
                        )}
                      </span>
                    </div>
                  ) : adhocActiveTasks.length === 0 && adhocDoneTasks.length > 0 ? (
                    <div className="py-5 text-center text-[#0AB185] font-medium text-xs bg-[rgba(10,177,133,0.04)] flex items-center justify-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Tất cả các task tự do & phát sinh đã hoàn thành</span>
                    </div>
                  ) : (
                    visibleAdhocActiveRoot.map((t, idx) => renderTaskRow(t, idx, false))
                  )}
                </div>

                {/* Sleek Integrated Completed Tasks Footer Accordion */}
                {adhocDoneTasks.length > 0 && (
                  <div className="border-t border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB] dark:bg-slate-800/40">
                    <div
                      onClick={() => toggleExpandDoneSection('adhoc')}
                      className="px-4 py-2.5 flex items-center justify-between cursor-pointer select-none hover:bg-[#F3F4F7] dark:hover:bg-slate-800/70 transition-colors"
                      title={isAdhocDoneCollapsed ? 'Bấm để mở rộng các công việc đã hoàn thành' : 'Bấm để thu gọn'}
                    >
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-4 h-4 text-[#0AB185] shrink-0" />
                        <span className="text-xs font-semibold text-[#1D202A] dark:text-slate-200">
                          Đã hoàn thành ({adhocDoneTasks.length})
                        </span>
                        <SahoStatusTag variant="success" size="sm">
                          {adhocDoneTasks.reduce((acc, t) => acc + (t.estimatedEffort || 0), 0)}h effort
                        </SahoStatusTag>
                      </div>

                      <div className="flex items-center gap-1 text-xs font-medium text-[#838899] hover:text-[#1D202A]">
                        <span>{isAdhocDoneCollapsed ? 'Mở rộng' : 'Thu gọn'}</span>
                        <ChevronDown
                          className={`w-4 h-4 transition-transform duration-200 ${
                            isAdhocDoneCollapsed ? '-rotate-90' : 'rotate-0'
                          }`}
                        />
                      </div>
                    </div>

                    {!isAdhocDoneCollapsed && (
                      <div className="divide-y divide-[#E8E9EF]/70 dark:divide-slate-800 bg-white dark:bg-slate-900 border-t border-[#E8E9EF] dark:border-slate-800">
                        {adhocDoneTasks
                          .filter((t) => !t.subtaskParentId || !adhocDoneTasks.some((p) => p.id === t.subtaskParentId))
                          .map((t, idx) => renderTaskRow(t, idx, true))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Floating 3-Dots Task Action Menu (Portal) */}
      {openActionMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          (() => {
            const { task: menuTask, milestoneId: menuMsId, isNestedSubtask: menuIsSub, top, left } = openActionMenu;
            const menuUnread = hasUnreadNote(menuTask);
            const menuCanEdit = canEditTask(menuTask) || isUserAdminOrPM(currentUser);

            return (
              <div
                ref={actionMenuRef}
                style={{ top, left }}
                onClick={(e) => e.stopPropagation()}
                className="fixed z-[9999] w-52 bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[10px] shadow-[0_8px_24px_rgba(29,32,42,0.12)] py-1.5 text-xs select-none"
              >
                <button
                  type="button"
                  onClick={() => {
                    markNoteAsRead(menuTask.id, menuTask.notes);
                    setDiscussingTask(menuTask);
                    setOpenActionMenu(null);
                  }}
                  className="w-full px-3 py-2 text-left flex items-center justify-between gap-2 text-[#1D202A] dark:text-slate-200 hover:bg-[#F8FAFB] dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <MessageSquare className={`w-3.5 h-3.5 ${menuUnread ? 'text-amber-500' : menuTask.notes ? 'text-[#1890FF]' : 'text-[#838899]'}`} />
                    <span className="font-medium">Ghi chú & Trao đổi</span>
                  </span>
                  {menuUnread ? (
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                      Mới
                    </span>
                  ) : menuTask.notes ? (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#1890FF]" />
                  ) : null}
                </button>

                {menuCanEdit && (
                  <>
                    {!menuIsSub && (Boolean(menuTask.isParentTask) || tasks.some((st) => st.subtaskParentId === menuTask.id)) && (
                      <button
                        type="button"
                        data-tour="quick-add-subtask-btn"
                        onClick={() => {
                          setParentTaskForSubtask(menuTask);
                          setEditingTask(null);
                          setTargetMilestoneId(menuTask.milestoneId || menuMsId || '');
                          setModalInitialRole(menuTask.role);
                          setIsTaskModalOpen(true);
                          setOpenActionMenu(null);
                        }}
                        className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-[#1D202A] dark:text-slate-200 hover:bg-[#F8FAFB] dark:hover:bg-slate-800 transition-colors cursor-pointer"
                      >
                        <CornerDownRight className="w-3.5 h-3.5 text-[#838899]" />
                        <span className="font-medium">Tạo subtask mới</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        duplicateTask(menuTask.id);
                        setOpenActionMenu(null);
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-[#1D202A] dark:text-slate-200 hover:bg-[#F8FAFB] dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5 text-[#838899]" />
                      <span className="font-medium">Nhân bản task</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingTask(menuTask);
                        setTargetMilestoneId(menuTask.milestoneId || menuMsId || '');
                        setModalInitialRole(menuTask.role);
                        setIsTaskModalOpen(true);
                        setOpenActionMenu(null);
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-[#1D202A] dark:text-slate-200 hover:bg-[#F8FAFB] dark:hover:bg-slate-800 transition-colors cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-[#838899]" />
                      <span className="font-medium">Chỉnh sửa task</span>
                    </button>

                    <div className="my-1 border-t border-[#E8E9EF] dark:border-slate-800" />

                    <button
                      type="button"
                      onClick={() => {
                        setOpenActionMenu(null);
                        handleDeleteTaskFromMilestone(menuTask);
                      }}
                      className="w-full px-3 py-2 text-left flex items-center gap-2.5 text-[#FF4D4F] hover:bg-[rgba(255,77,79,0.08)] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="font-medium">Chuyển vào thùng rác</span>
                    </button>
                  </>
                )}
              </div>
            );
          })(),
          document.body
        )}

      {/* Task Discussion Modal (Only Notes & Stream) */}
      <TaskDiscussionModal
        task={discussingTask}
        isOpen={!!discussingTask}
        onClose={() => setDiscussingTask(null)}
        onOpenFullDetail={(t) => handleTaskClick(t)}
      />

      {/* Task Detail & Collaborative Notes Discussion Modal */}
      <TaskDetailModal
        task={viewingDetailTask}
        isOpen={!!viewingDetailTask}
        onClose={() => setViewingDetailTask(null)}
        onEditTask={(t) => {
          setViewingDetailTask(null);
          setEditingTask(t);
          setTargetMilestoneId(t.milestoneId || '');
          setModalInitialRole(t.role);
          setIsTaskModalOpen(true);
        }}
        onSelectTask={(t) => setViewingDetailTask(t)}
        onOpenCreateSubtask={(parent) => {
          setViewingDetailTask(null);
          setParentTaskForSubtask(parent);
          setEditingTask(null);
          setTargetMilestoneId(parent.milestoneId || '');
          setModalInitialRole(parent.role);
          setIsTaskModalOpen(true);
        }}
      />

      {/* Cross-team Ticket Detail Modal */}
      <TicketDetailModal
        ticket={viewingTicket}
        isOpen={!!viewingTicket}
        onClose={() => setViewingTicket(null)}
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
            setEditingTask(null);
            setTargetMilestoneId('');
            setModalInitialRole(roleCode as Specialization);
            setModalDefaultAssignee(user.account);
            setModalDefaultWeek(selectedWeek);
            setIsTaskModalOpen(true);
          }}
        />
      )}

      {/* Task Creation & Edit Modal with Strict Synchronization */}
      <TaskModal
        key={`${targetMilestoneId}-${editingTask?.id || 'new'}-${modalInitialRole || 'def'}-${modalDefaultAssignee || 'none'}-${parentTaskForSubtask?.id || 'nosub'}-${isTaskModalOpen}`}
        task={editingTask}
        isOpen={isTaskModalOpen}
        initialMilestoneId={targetMilestoneId}
        initialRole={modalInitialRole}
        defaultWeek={modalDefaultWeek}
        defaultAssignee={modalDefaultAssignee}
        initialSubtaskParent={parentTaskForSubtask}
        onOpenCreateSubtask={(parent) => {
          setParentTaskForSubtask(parent);
          setEditingTask(null);
          setTargetMilestoneId(parent.milestoneId || '');
          setModalInitialRole(parent.role);
          setIsTaskModalOpen(true);
        }}
        onSelectTaskToEdit={(st) => {
          setParentTaskForSubtask(null);
          setEditingTask(st);
          setTargetMilestoneId(st.milestoneId || '');
          setModalInitialRole(st.role);
          setIsTaskModalOpen(true);
        }}
        onClose={() => {
          setIsTaskModalOpen(false);
          setEditingTask(null);
          setParentTaskForSubtask(null);
          setModalInitialRole(undefined);
          setModalDefaultAssignee(undefined);
          setModalDefaultWeek(undefined);
          setTargetMilestoneId('');
        }}
      />
    </div>
  );
};

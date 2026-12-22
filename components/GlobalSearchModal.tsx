'use client';

import React, { useEffect, useMemo, useRef, useState, useCallback, useDeferredValue } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, MotionConfig } from 'framer-motion';
import {
  Search,
  X,
  CheckSquare,
  UserX,
  Flame,
  Ticket as TicketIcon,
  Flag,
  Video,
  FolderGit2,
  Calendar,
  CornerDownLeft,
  ArrowUp,
  ArrowDown,
  FileText,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useMeeting } from '../context/MeetingContext';
import { Task, Milestone, Ticket, User, ProjectResource, getEffectiveTaskStatus } from '../types/task';
import {
  MeetingRoomRecord,
  MeetingScheduleRecord,
  canUserSeeMeetingSchedule,
} from '../types/meeting';
import { UserAvatar } from './common/UserAvatar';
import { SahoStatusTag } from './common/SahoControls';
import {
  useSyncModalUrl,
  buildFilterUrl,
  markModalTransitionPending,
  closeOtherActiveModals,
} from '../lib/sahoUrl';

export type GlobalSearchFilter =
  | 'all'
  | 'unassigned'
  | 'in_progress'
  | 'high_priority'
  | 'tickets'
  | 'milestones'
  | 'meetings'
  | 'users'
  | 'resources';

export const GLOBAL_SEARCH_OPEN_EVENT = 'saho-open-global-search';

export function openGlobalSearch(initialFilter?: GlobalSearchFilter, initialQuery?: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(GLOBAL_SEARCH_OPEN_EVENT, {
      detail: { filter: initialFilter || 'all', query: initialQuery || '' },
    })
  );
}

interface GlobalSearchModalProps {
  onSelectTask: (task: Task) => void;
  onSelectTicket: (ticket: Ticket) => void;
  onSelectMilestone: (milestone: Milestone) => void;
  onSelectRoom: (room: MeetingRoomRecord) => void;
  onOpenMeetingsSchedule: () => void;
  onSelectUser: (user: User) => void;
  onSelectResource: (resource: ProjectResource) => void;
}

interface SearchResultItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  badgeText?: string;
  badgeVariant?: 'info' | 'success' | 'warning' | 'danger' | 'neutral';
  metaRight?: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

function normalizeVi(input: string): string {
  return (input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim();
}

const UNASSIGNED_PHRASES = [
  'chua gan',
  'chua phan cong',
  'chua co nguoi',
  'chua giao',
  'unassigned',
  'trong nguoi',
  'khong co nguoi',
];

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = React.memo(({
  onSelectTask,
  onSelectTicket,
  onSelectMilestone,
  onSelectRoom,
  onOpenMeetingsSchedule,
  onSelectUser,
  onSelectResource,
}) => {
  const {
    tasks,
    milestones,
    tickets,
    users,
    resources,
    currentUser,
    hasPermission,
  } = useApp();
  const { rooms, schedules } = useMeeting();
  const canUseMeetings = hasPermission('meeting_access', currentUser);

  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [activeFilter, setActiveFilter] = useState<GlobalSearchFilter>('all');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const onClose = useCallback(() => {
    setIsOpen(false);
  }, []);

  const searchModalUrl = useMemo(() => {
    if (!isOpen) return null;
    return buildFilterUrl('/search', {
      filter: activeFilter !== 'all' ? activeFilter : undefined,
      q: deferredQuery.trim() || undefined,
    });
  }, [isOpen, activeFilter, deferredQuery]);

  // Sync Global Search to `/search?filter=...&q=...` (pushes once on open, replaces while typing/filtering)
  useSyncModalUrl(
    isOpen,
    searchModalUrl,
    onClose,
    'Tìm Kiếm Nhanh',
    (_fullUrl, parsed) => {
      if (parsed.modal?.kind === 'search') {
        const nextFilter = (parsed.modal.filter as GlobalSearchFilter) || 'all';
        setActiveFilter(nextFilter);
        setQuery(parsed.modal.query || '');
        setSelectedIndex(0);
        return true;
      }
      return false;
    },
    { replaceOnUpdate: true }
  );

  // Self-contained open/toggle listeners so opening Global Search NEVER re-renders MainApp!
  useEffect(() => {
    if (!currentUser) return;
    const validFilters = new Set<GlobalSearchFilter>([
      'all',
      'unassigned',
      'in_progress',
      'high_priority',
      'tickets',
      'milestones',
      'meetings',
      'users',
      'resources',
    ]);
    const onOpenEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ filter?: GlobalSearchFilter; query?: string }>).detail;
      const resolvedFilter =
        detail?.filter && validFilters.has(detail.filter) ? detail.filter : 'all';
      closeOtherActiveModals();
      setQuery(detail?.query || '');
      setActiveFilter(resolvedFilter);
      setSelectedIndex(0);
      setIsOpen(true);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen((prev) => {
          if (!prev) {
            closeOtherActiveModals();
            setQuery('');
            setActiveFilter('all');
            setSelectedIndex(0);
          }
          return !prev;
        });
      }
    };
    window.addEventListener(GLOBAL_SEARCH_OPEN_EVENT, onOpenEvent);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(GLOBAL_SEARCH_OPEN_EVENT, onOpenEvent);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [currentUser]);

  // Horizontal pill bar drag-to-scroll + wheel-to-scroll + edge fade arrows
  const pillsRowRef = useRef<HTMLDivElement | null>(null);
  const [canScrollPillsLeft, setCanScrollPillsLeft] = useState(false);
  const [canScrollPillsRight, setCanScrollPillsRight] = useState(false);
  const [isDraggingPills, setIsDraggingPills] = useState(false);
  const dragStateRef = useRef<{ active: boolean; startX: number; startScrollLeft: number; moved: boolean }>({
    active: false,
    startX: 0,
    startScrollLeft: 0,
    moved: false,
  });

  const updatePillsScrollIndicators = useCallback(() => {
    const el = pillsRowRef.current;
    if (!el) return;
    setCanScrollPillsLeft(el.scrollLeft > 4);
    setCanScrollPillsRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const raf = requestAnimationFrame(() => {
      inputRef.current?.focus();
      updatePillsScrollIndicators();
    });
    const timer = setTimeout(updatePillsScrollIndicators, 180);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [isOpen, updatePillsScrollIndicators]);

  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener('resize', updatePillsScrollIndicators);
    return () => window.removeEventListener('resize', updatePillsScrollIndicators);
  }, [isOpen, updatePillsScrollIndicators]);

  const handlePillsMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = pillsRowRef.current;
    if (!el || e.button !== 0) return;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      moved: false,
    };
    setIsDraggingPills(true);
  };

  useEffect(() => {
    if (!isDraggingPills) return;
    const onMove = (e: MouseEvent) => {
      const el = pillsRowRef.current;
      const st = dragStateRef.current;
      if (!el || !st.active) return;
      const dx = e.clientX - st.startX;
      if (Math.abs(dx) > 4) {
        st.moved = true;
      }
      if (st.moved) {
        el.scrollLeft = st.startScrollLeft - dx;
        updatePillsScrollIndicators();
      }
    };
    const onUp = () => {
      dragStateRef.current.active = false;
      setIsDraggingPills(false);
      // Clear moved flag on next tick so click handler knows if it was a drag
      setTimeout(() => {
        dragStateRef.current.moved = false;
      }, 0);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDraggingPills, updatePillsScrollIndicators]);

  const handlePillsWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = pillsRowRef.current;
    if (!el) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
      updatePillsScrollIndicators();
    }
  };

  const scrollPillsBy = (delta: number) => {
    const el = pillsRowRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  // Quick lookup maps
  const milestonesById = useMemo(() => {
    const m = new Map<string, Milestone>();
    milestones.forEach((ms) => m.set(ms.id, ms));
    return m;
  }, [milestones]);

  const usersByAccount = useMemo(() => {
    const m = new Map<string, User>();
    users.forEach((u) => {
      if (u.account) m.set(u.account.toLowerCase(), u);
    });
    return m;
  }, [users]);

  // Active (non-done) unassigned tasks count — skip computation when modal is closed
  const unassignedTasks = useMemo(() => {
    if (!isOpen) return [];
    return tasks
      .filter((t) => {
        const effStatus = getEffectiveTaskStatus(t);
        const hasAssignee = Boolean(t.assigneeAccount && t.assigneeAccount.trim());
        return !hasAssignee && effStatus !== 'Done';
      })
      .sort((a, b) => {
        const pScore = (p?: string) => (p === 'High' ? 0 : p === 'Medium' ? 1 : 2);
        const pa = pScore(a.priority);
        const pb = pScore(b.priority);
        if (pa !== pb) return pa - pb;
        return (b.weekNumber || 0) - (a.weekNumber || 0);
      });
  }, [isOpen, tasks]);

  const highPriorityActiveCount = useMemo(
    () =>
      isOpen
        ? tasks.filter((t) => t.priority === 'High' && getEffectiveTaskStatus(t) !== 'Done').length
        : 0,
    [isOpen, tasks]
  );

  const openTicketsCount = useMemo(
    () =>
      isOpen
        ? tickets.filter((tk) => tk.status === 'Open' || tk.status === 'In Progress').length
        : 0,
    [isOpen, tickets]
  );

  // Build categorized search results (only computes while open, uses deferredQuery for instant typing!)
  const results = useMemo<SearchResultItem[]>(() => {
    if (!isOpen) return [];
    const normQ = normalizeVi(deferredQuery);

    // Detect smart natural-language "chưa gán" intent even when filter === 'all'
    let wantsUnassignedFromQuery = false;
    let remainingQuery = normQ;
    for (const phrase of UNASSIGNED_PHRASES) {
      if (remainingQuery.includes(phrase)) {
        wantsUnassignedFromQuery = true;
        remainingQuery = remainingQuery.replace(phrase, '').trim();
        break;
      }
    }

    const tokens = remainingQuery
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean);

    const matchesAllTokens = (haystack: string): boolean => {
      if (tokens.length === 0) return true;
      const normHay = normalizeVi(haystack);
      return tokens.every((tok) => normHay.includes(tok));
    };

    const items: SearchResultItem[] = [];
    const effectiveFilter: GlobalSearchFilter =
      activeFilter === 'all' && wantsUnassignedFromQuery ? 'unassigned' : activeFilter;

    // 1. TASKS
    if (
      effectiveFilter === 'all' ||
      effectiveFilter === 'unassigned' ||
      effectiveFilter === 'in_progress' ||
      effectiveFilter === 'high_priority'
    ) {
      const candidateTasks = tasks.filter((t) => {
        const effStatus = getEffectiveTaskStatus(t);
        const isUnassigned = !t.assigneeAccount || !t.assigneeAccount.trim();
        if (effectiveFilter === 'unassigned') {
          if (!isUnassigned || effStatus === 'Done') return false;
        } else if (effectiveFilter === 'in_progress') {
          if (effStatus !== 'In Progress') return false;
        } else if (effectiveFilter === 'high_priority') {
          if (t.priority !== 'High' || effStatus === 'Done') return false;
        } else if (tokens.length === 0) {
          // On 'all' with empty query, show top active tasks (unassigned + in progress first)
          if (effStatus === 'Done') return false;
        }

        const ms = t.milestoneId ? milestonesById.get(t.milestoneId) : undefined;
        const assigneeUser = t.assigneeAccount
          ? usersByAccount.get(t.assigneeAccount.toLowerCase())
          : undefined;
        const searchable = [
          t.code || '',
          t.title || '',
          t.description || '',
          t.role || '',
          t.assigneeAccount || '',
          assigneeUser?.name || '',
          ms?.title || '',
          ms?.moduleCode || '',
          t.weekNumber ? `tuan ${t.weekNumber}` : 'backlog',
          effStatus,
          t.priority === 'High' ? 'uu tien cao high' : t.priority || '',
          isUnassigned ? 'chua gan unassigned' : '',
        ].join(' ');

        return matchesAllTokens(searchable);
      });

      const sortedTasks = [...candidateTasks].sort((a, b) => {
        // Exact code match floats to very top
        if (tokens.length > 0) {
          const aCode = normalizeVi(a.code || '');
          const bCode = normalizeVi(b.code || '');
          const aExact = aCode === remainingQuery ? 0 : aCode.includes(remainingQuery) ? 1 : 2;
          const bExact = bCode === remainingQuery ? 0 : bCode.includes(remainingQuery) ? 1 : 2;
          if (aExact !== bExact) return aExact - bExact;
        }
        const aUnassigned = !a.assigneeAccount?.trim() ? 0 : 1;
        const bUnassigned = !b.assigneeAccount?.trim() ? 0 : 1;
        if (effectiveFilter === 'unassigned' && aUnassigned !== bUnassigned) {
          return aUnassigned - bUnassigned;
        }
        const pRank = (p?: string) => (p === 'High' ? 0 : p === 'Medium' ? 1 : 2);
        if (pRank(a.priority) !== pRank(b.priority)) return pRank(a.priority) - pRank(b.priority);
        return (b.weekNumber || 0) - (a.weekNumber || 0);
      });

      const maxTasks =
        effectiveFilter === 'all' ? (tokens.length === 0 ? 5 : 10) : 40;

      sortedTasks.slice(0, maxTasks).forEach((t) => {
        const effStatus = getEffectiveTaskStatus(t);
        const isUnassigned = !t.assigneeAccount?.trim();
        const ms = t.milestoneId ? milestonesById.get(t.milestoneId) : undefined;
        const assigneeObj = t.assigneeAccount
          ? usersByAccount.get(t.assigneeAccount.toLowerCase())
          : undefined;
        const subParts = [
          t.code || null,
          t.role ? `Team ${t.role}` : null,
          ms?.title || 'Ngoài Milestone',
          t.weekNumber ? `Tuần ${t.weekNumber}` : 'Backlog',
          t.estimatedEffort ? `Est ${t.estimatedEffort}h` : null,
        ].filter(Boolean);

        items.push({
          id: `task-${t.id}`,
          group:
            effectiveFilter === 'unassigned'
              ? `Task chưa gán (${sortedTasks.length})`
              : effectiveFilter === 'in_progress'
                ? `Task đang làm (${sortedTasks.length})`
                : effectiveFilter === 'high_priority'
                  ? `Task ưu tiên cao (${sortedTasks.length})`
                  : 'Đầu việc (Tasks)',
          title: t.title,
          subtitle: subParts.join(' · '),
          badgeText: isUnassigned ? 'Chưa gán' : effStatus,
          badgeVariant: isUnassigned
            ? 'warning'
            : effStatus === 'Done'
              ? 'success'
              : effStatus === 'In Progress'
                ? 'info'
                : 'neutral',
          metaRight: isUnassigned
            ? t.priority === 'High'
              ? 'Ưu tiên cao'
              : undefined
            : assigneeObj?.name || `@${t.assigneeAccount}`,
          icon: isUnassigned ? (
            <UserX className="w-4 h-4 text-[#FA8C16]" />
          ) : (
            <CheckSquare className="w-4 h-4 text-[#1890FF]" />
          ),
          onSelect: () => {
            markModalTransitionPending(500);
            onClose();
            onSelectTask(t);
          },
        });
      });
    }

    // 2. REQUESTS / TICKETS
    if (effectiveFilter === 'all' || effectiveFilter === 'tickets') {
      const matchedTickets = tickets.filter((tk) => {
        if (effectiveFilter === 'all' && tokens.length === 0) return false;
        const searchable = [
          tk.code,
          tk.title,
          tk.description,
          tk.fromRole,
          tk.toRole,
          tk.fromName,
          tk.fromAccount,
          tk.assignedTo || '',
          tk.assignedToName || '',
          tk.status,
          tk.priority,
        ].join(' ');
        return matchesAllTokens(searchable);
      });

      const maxTickets = effectiveFilter === 'tickets' ? 30 : 5;
      matchedTickets.slice(0, maxTickets).forEach((tk) => {
        items.push({
          id: `ticket-${tk.id}`,
          group: 'Request liên team',
          title: `${tk.code ? `[${tk.code}] ` : ''}${tk.title}`,
          subtitle: `${tk.fromRole} → ${tk.toRole}${tk.assignedTo ? ` · @${tk.assignedTo}` : ' · Chưa nhận'}`,
          badgeText: tk.status,
          badgeVariant:
            tk.status === 'Resolved' || tk.status === 'Closed'
              ? 'success'
              : tk.status === 'In Progress'
                ? 'info'
                : tk.status === 'Rejected'
                  ? 'danger'
                  : 'warning',
          icon: <TicketIcon className="w-4 h-4 text-purple-500" />,
          onSelect: () => {
            markModalTransitionPending(500);
            onClose();
            onSelectTicket(tk);
          },
        });
      });
    }

    // 3. MILESTONES
    if (effectiveFilter === 'all' || effectiveFilter === 'milestones') {
      const matchedMs = milestones.filter((ms) => {
        if (effectiveFilter === 'all' && tokens.length === 0) return false;
        const searchable = [
          ms.title,
          ms.moduleCode || '',
          ms.goal || '',
          ms.description || '',
          ms.status,
          ms.role || '',
        ].join(' ');
        return matchesAllTokens(searchable);
      });

      const maxMs = effectiveFilter === 'milestones' ? 25 : 4;
      matchedMs.slice(0, maxMs).forEach((ms) => {
        const msTaskCount = tasks.filter((t) => t.milestoneId === ms.id).length;
        items.push({
          id: `ms-${ms.id}`,
          group: 'Milestones',
          title: ms.title,
          subtitle: [
            ms.moduleCode || null,
            `${msTaskCount} task`,
            ms.deadline ? `Hạn ${ms.deadline}` : null,
          ]
            .filter(Boolean)
            .join(' · '),
          badgeText: ms.status,
          badgeVariant:
            ms.status === 'Completed'
              ? 'success'
              : ms.status === 'In Progress'
                ? 'info'
                : 'neutral',
          icon: <Flag className="w-4 h-4 text-[#0AB185]" />,
          onSelect: () => {
            markModalTransitionPending(500);
            onClose();
            onSelectMilestone(ms);
          },
        });
      });
    }

    // 4. MEETINGS (Rooms + Schedules)
    if (canUseMeetings && (effectiveFilter === 'all' || effectiveFilter === 'meetings')) {
      const matchedRooms = rooms.filter((r) => {
        if (effectiveFilter === 'all' && tokens.length === 0) return false;
        const searchable = [r.title, r.description || '', r.roleCode || ''].join(' ');
        return matchesAllTokens(searchable);
      });

      const maxRooms = effectiveFilter === 'meetings' ? 15 : 4;
      matchedRooms.slice(0, maxRooms).forEach((r) => {
        const pCount = Object.keys(r.participants || {}).length;
        items.push({
          id: `room-${r.id}`,
          group: 'Phòng họp',
          title: r.title,
          subtitle: r.description || (r.roleCode ? `Team ${r.roleCode}` : 'Phòng họp Saho Task'),
          badgeText: pCount > 0 ? `Đang mở (${pCount})` : 'Đang đóng',
          badgeVariant: pCount > 0 ? 'success' : 'neutral',
          icon: <Video className="w-4 h-4 text-[#1890FF]" />,
          onSelect: () => {
            markModalTransitionPending(500);
            onClose();
            onSelectRoom(r);
          },
        });
      });

      const matchedSchedules = schedules.filter((sc: MeetingScheduleRecord) => {
        if (!canUserSeeMeetingSchedule(sc, currentUser?.account)) return false;
        if (effectiveFilter === 'all' && tokens.length === 0) return false;
        const searchable = [
          sc.topic,
          sc.roomTitle,
          sc.description || '',
          sc.date,
          sc.startTime,
          ...(sc.invitedAccounts || []),
        ].join(' ');
        return matchesAllTokens(searchable);
      });

      const maxSched = effectiveFilter === 'meetings' ? 10 : 3;
      matchedSchedules.slice(0, maxSched).forEach((sc) => {
        items.push({
          id: `sched-${sc.id}`,
          group: 'Lịch họp',
          title: sc.topic,
          subtitle: `${sc.date} · ${sc.startTime}–${sc.endTime} · ${sc.roomTitle}`,
          badgeText: 'Lịch họp',
          badgeVariant: 'info',
          icon: <Calendar className="w-4 h-4 text-[#0AB185]" />,
          onSelect: () => {
            markModalTransitionPending(500);
            onClose();
            onOpenMeetingsSchedule();
          },
        });
      });
    }

    // 5. USERS / MEMBERS
    if (effectiveFilter === 'all' || effectiveFilter === 'users') {
      const matchedUsers = users.filter((u) => {
        if (u.disabled || u.status === 'disabled') return false;
        if (effectiveFilter === 'all' && tokens.length === 0) return false;
        const searchable = [
          u.name || '',
          u.account || '',
          u.role || '',
          ...(u.specializations || []),
        ].join(' ');
        return matchesAllTokens(searchable);
      });

      const maxUsers = effectiveFilter === 'users' ? 25 : 4;
      matchedUsers.slice(0, maxUsers).forEach((u) => {
        const activeCount = tasks.filter(
          (t) =>
            t.assigneeAccount?.toLowerCase() === u.account.toLowerCase() &&
            getEffectiveTaskStatus(t) !== 'Done'
        ).length;
        items.push({
          id: `user-${u.id || u.account}`,
          group: 'Thành viên',
          title: u.name || u.account,
          subtitle: `@${u.account}${u.specializations?.length ? ` · ${u.specializations.join(', ')}` : ''}`,
          badgeText: u.role,
          badgeVariant: u.role === 'Admin' ? 'danger' : u.role === 'Leader' ? 'warning' : 'info',
          metaRight: `${activeCount} task đang mở`,
          icon: <UserAvatar user={u} account={u.account} size="xs" shape="circle" />,
          onSelect: () => {
            markModalTransitionPending(500);
            onClose();
            onSelectUser(u);
          },
        });
      });
    }

    // 6. PROJECT RESOURCES
    if (effectiveFilter === 'all' || effectiveFilter === 'resources') {
      const matchedRes = resources.filter((res) => {
        if (effectiveFilter === 'all' && tokens.length === 0) return false;
        const searchable = [
          res.name || '',
          res.content || '',
          res.tool || '',
          res.primaryLink || '',
          res.level || '',
        ].join(' ');
        return matchesAllTokens(searchable);
      });

      const maxRes = effectiveFilter === 'resources' ? 25 : 4;
      matchedRes.slice(0, maxRes).forEach((res) => {
        items.push({
          id: `res-${res.id}`,
          group: 'Tài nguyên (Resources)',
          title: res.name,
          subtitle: res.content || res.primaryLink,
          badgeText: res.tool || 'Link',
          badgeVariant: 'neutral',
          icon: <FolderGit2 className="w-4 h-4 text-amber-500" />,
          onSelect: () => {
            markModalTransitionPending(500);
            onClose();
            onSelectResource(res);
          },
        });
      });
    }

    return items;
  }, [
    isOpen,
    deferredQuery,
    activeFilter,
    tasks,
    milestones,
    tickets,
    users,
    resources,
    rooms,
    schedules,
    canUseMeetings,
    milestonesById,
    usersByAccount,
    onClose,
    onSelectTask,
    onSelectTicket,
    onSelectMilestone,
    onSelectRoom,
    onOpenMeetingsSchedule,
    onSelectUser,
    onSelectResource,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, activeFilter]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (results.length === 0) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % results.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev - 1 + results.length) % results.length);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = results[selectedIndex];
        if (chosen) chosen.onSelect();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, results, selectedIndex, onClose]);

  useEffect(() => {
    if (!listRef.current) return;
    const el = listRef.current.querySelector(`[data-search-idx="${selectedIndex}"]`);
    if (el) {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [selectedIndex]);

  if (typeof document === 'undefined') return null;

  const filterChips: Array<{
    key: GlobalSearchFilter;
    label: string;
    count?: number;
    accent?: 'amber' | 'blue' | 'rose';
  }> = [
    { key: 'all', label: 'Tất cả' },
    {
      key: 'unassigned',
      label: 'Task chưa gán',
      count: unassignedTasks.length,
      accent: 'amber',
    },
    { key: 'in_progress', label: 'Đang làm' },
    {
      key: 'high_priority',
      label: 'Ưu tiên cao',
      count: highPriorityActiveCount,
      accent: 'rose',
    },
    { key: 'tickets', label: 'Request', count: openTicketsCount },
    { key: 'milestones', label: 'Milestone' },
    ...(canUseMeetings ? [{ key: 'meetings' as GlobalSearchFilter, label: 'Phòng họp' }] : []),
    { key: 'users', label: 'Thành viên' },
    { key: 'resources', label: 'Resource' },
  ];

  // Group items preserving flat index for keyboard nav
  const groupedSections: Array<{ group: string; entries: Array<{ item: SearchResultItem; flatIdx: number }> }> = [];
  results.forEach((item, flatIdx) => {
    const existing = groupedSections.find((g) => g.group === item.group);
    if (existing) {
      existing.entries.push({ item, flatIdx });
    } else {
      groupedSections.push({ group: item.group, entries: [{ item, flatIdx }] });
    }
  });

  const showQuickOverviewCards = activeFilter === 'all' && !query.trim();

  return createPortal(
    <MotionConfig reducedMotion="user">
      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="global-search-backdrop"
            initial={{ opacity: 0 }}
            animate={{
              opacity: 1,
              transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
            }}
            exit={{
              opacity: 0,
              transition: { duration: 0.18, ease: [0.32, 0, 0.67, 0] },
            }}
            className="fixed inset-0 z-[140] flex items-start justify-center pt-[6vh] sm:pt-[10vh] px-3 sm:px-4 bg-[#0F172A]/32 dark:bg-black/58 backdrop-blur-[2px] will-change-[opacity]"
            onClick={onClose}
          >
            <motion.div
              key="global-search-dialog"
              initial={{ opacity: 0, scale: 0.96, y: -10 }}
              animate={{
                opacity: 1,
                scale: 1,
                y: 0,
                transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
              }}
              exit={{
                opacity: 0,
                scale: 0.96,
                y: -8,
                transition: { duration: 0.15, ease: [0.32, 0, 0.67, 0] },
              }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-[680px] rounded-[18px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#3C4043] shadow-[0_24px_64px_rgba(15,23,42,0.22)] dark:shadow-[0_24px_64px_rgba(0,0,0,0.62)] overflow-hidden flex flex-col max-h-[82dvh] will-change-[transform,opacity]"
            >
              {/* Top Search Input */}
              <div className="px-4 py-3.5 border-b border-[#E8E9EF]/80 dark:border-[#323438] flex items-center gap-3">
                <Search className="w-[18px] h-[18px] text-[#1890FF] shrink-0" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder='Tìm task, mã task, "chưa gán", thành viên, request, phòng họp...'
                  className="flex-1 min-w-0 bg-transparent text-[14.5px] text-[#1D202A] dark:text-slate-100 placeholder-[#838899] focus:outline-none"
                />
                <AnimatePresence>
                  {query && (
                    <motion.button
                      key="clear-q"
                      type="button"
                      initial={{ opacity: 0, scale: 0.75 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.75 }}
                      transition={{ duration: 0.12 }}
                      onClick={() => {
                        setQuery('');
                        inputRef.current?.focus();
                      }}
                      className="w-6 h-6 rounded-full hover:bg-[#F3F4F7] dark:hover:bg-[#292A2D] text-[#838899] flex items-center justify-center cursor-pointer"
                      title="Xóa từ khóa"
                    >
                      <X className="w-3.5 h-3.5" />
                    </motion.button>
                  )}
                </AnimatePresence>
                <button
                  type="button"
                  onClick={onClose}
                  className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-[6px] border border-[#E8E9EF] dark:border-[#3C4043] bg-[#F8FAFB] dark:bg-[#292A2D] text-[10.5px] font-mono text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200 transition cursor-pointer"
                >
                  ESC
                </button>
              </div>

              {/* Horizontal Drag / Wheel Scrollable Quick Filter Pills with Apple Sliding Active Pill */}
              <div className="relative border-b border-[#E8E9EF]/80 dark:border-[#323438] bg-[#FAFBFD]/80 dark:bg-[#1B1B1C]/80 shrink-0">
                {/* Left fade + quick arrow */}
                <AnimatePresence>
                  {canScrollPillsLeft && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.14 }}
                      className="absolute left-0 top-0 bottom-0 z-10 flex items-center pl-1.5 pr-4 bg-gradient-to-r from-[#FAFBFD] via-[#FAFBFD]/90 to-transparent dark:from-[#1B1B1C] dark:via-[#1B1B1C]/90 pointer-events-none"
                    >
                      <button
                        type="button"
                        onClick={() => scrollPillsBy(-180)}
                        title="Cuộn trái"
                        className="pointer-events-auto w-6 h-6 rounded-full bg-white dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#3C4043] shadow-xs text-[#5B6070] dark:text-slate-200 hover:text-[#1890FF] hover:border-[#1890FF] flex items-center justify-center transition cursor-pointer active:scale-90"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div
                  ref={pillsRowRef}
                  onMouseDown={handlePillsMouseDown}
                  onWheel={handlePillsWheel}
                  onScroll={updatePillsScrollIndicators}
                  className={`px-3.5 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar select-none ${
                    isDraggingPills ? 'cursor-grabbing' : 'cursor-grab'
                  }`}
                >
                  {filterChips.map((chip) => {
                    const isActive = activeFilter === chip.key;
                    const activeBgClass =
                      chip.accent === 'amber'
                        ? 'bg-[#FA8C16]'
                        : chip.accent === 'rose'
                          ? 'bg-[#FF4D4F]'
                          : 'bg-[#1890FF]';
                    return (
                      <button
                        key={chip.key}
                        type="button"
                        onClick={(e) => {
                          if (dragStateRef.current.moved) {
                            e.preventDefault();
                            return;
                          }
                          setActiveFilter(chip.key);
                          e.currentTarget.scrollIntoView({
                            behavior: 'smooth',
                            inline: 'center',
                            block: 'nearest',
                          });
                        }}
                        className={`relative h-7 px-2.5 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap border transition-all duration-150 ease-out cursor-pointer shrink-0 active:scale-[0.97] ${
                          isActive
                            ? `${activeBgClass} border-transparent text-white shadow-xs`
                            : 'bg-white dark:bg-[#292A2D] border-[#E8E9EF] dark:border-[#3C4043] text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF]/60 hover:text-[#1890FF]'
                        }`}
                      >
                        <span>{chip.label}</span>
                        {typeof chip.count === 'number' && chip.count > 0 && (
                          <span
                            className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums transition-colors ${
                              isActive
                                ? 'bg-white/25 text-white'
                                : chip.accent === 'amber'
                                  ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300'
                                  : chip.accent === 'rose'
                                    ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-600 dark:text-rose-300'
                                    : 'bg-[#F3F4F7] dark:bg-[#323438] text-[#838899]'
                            }`}
                          >
                            {chip.count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Right fade + quick arrow */}
                <AnimatePresence>
                  {canScrollPillsRight && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.14 }}
                      className="absolute right-0 top-0 bottom-0 z-10 flex items-center pr-1.5 pl-5 bg-gradient-to-l from-[#FAFBFD] via-[#FAFBFD]/90 to-transparent dark:from-[#1B1B1C] dark:via-[#1B1B1C]/90 pointer-events-none"
                    >
                      <button
                        type="button"
                        onClick={() => scrollPillsBy(180)}
                        title="Cuộn phải"
                        className="pointer-events-auto w-6 h-6 rounded-full bg-white dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#3C4043] shadow-xs text-[#5B6070] dark:text-slate-200 hover:text-[#1890FF] hover:border-[#1890FF] flex items-center justify-center transition cursor-pointer active:scale-90"
                      >
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Results Body with smooth Apple content transition */}
              <div
                ref={listRef}
                className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 custom-scrollbar"
              >
                {/* Quick PM/Leader Overview Shortcuts on empty All view */}
                <AnimatePresence initial={false}>
                  {showQuickOverviewCards && (
                    <motion.div
                      key="overview-cards"
                      initial={{ opacity: 0, y: -4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                      className="grid grid-cols-1 sm:grid-cols-3 gap-2"
                    >
                      <motion.button
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.985 }}
                        type="button"
                        onClick={() => setActiveFilter('unassigned')}
                        className="p-2.5 rounded-[11px] bg-amber-50/75 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 hover:border-amber-400 text-left flex items-center gap-2.5 transition-colors cursor-pointer group"
                      >
                        <div className="w-8 h-8 rounded-[8px] bg-amber-100 dark:bg-amber-900/50 text-amber-600 dark:text-amber-300 flex items-center justify-center shrink-0">
                          <UserX className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[12px] font-bold text-[#1D202A] dark:text-slate-100 group-hover:text-amber-600 dark:group-hover:text-amber-300 truncate">
                            Task chưa gán
                          </div>
                          <div className="text-[11px] text-[#838899] tabular-nums">
                            {unassignedTasks.length} đầu việc chưa có người
                          </div>
                        </div>
                      </motion.button>

                      <motion.button
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.985 }}
                        type="button"
                        onClick={() => setActiveFilter('high_priority')}
                        className="p-2.5 rounded-[11px] bg-rose-50/65 dark:bg-rose-950/25 border border-rose-200/80 dark:border-rose-800/60 hover:border-rose-400 text-left flex items-center gap-2.5 transition-colors cursor-pointer group"
                      >
                        <div className="w-8 h-8 rounded-[8px] bg-rose-100 dark:bg-rose-900/50 text-rose-600 dark:text-rose-300 flex items-center justify-center shrink-0">
                          <Flame className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[12px] font-bold text-[#1D202A] dark:text-slate-100 group-hover:text-rose-600 dark:group-hover:text-rose-300 truncate">
                            Ưu tiên cao
                          </div>
                          <div className="text-[11px] text-[#838899] tabular-nums">
                            {highPriorityActiveCount} task cần chú ý
                          </div>
                        </div>
                      </motion.button>

                      <motion.button
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.985 }}
                        type="button"
                        onClick={() => setActiveFilter('tickets')}
                        className="p-2.5 rounded-[11px] bg-[#F0F7FF] dark:bg-[#1890FF]/12 border border-[#BAE0FF] dark:border-[#1890FF]/35 hover:border-[#1890FF] text-left flex items-center gap-2.5 transition-colors cursor-pointer group"
                      >
                        <div className="w-8 h-8 rounded-[8px] bg-[#1890FF]/15 text-[#1890FF] flex items-center justify-center shrink-0">
                          <TicketIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-[12px] font-bold text-[#1D202A] dark:text-slate-100 group-hover:text-[#1890FF] truncate">
                            Request đang mở
                          </div>
                          <div className="text-[11px] text-[#838899] tabular-nums">
                            {openTicketsCount} yêu cầu liên team
                          </div>
                        </div>
                      </motion.button>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Categorized Results with smooth filter/query crossfade + Apple gliding active row */}
                <motion.div
                  key={`${activeFilter}::${query.trim().length > 0 ? 'q' : 'empty'}`}
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="space-y-3"
                >
                  {groupedSections.length === 0 ? (
                    <div className="py-10 text-center space-y-1.5 text-[#838899]">
                      <FileText className="w-7 h-7 mx-auto opacity-45" />
                      <div className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-200">
                        Không tìm thấy kết quả phù hợp
                      </div>
                      <div className="text-[11.5px]">
                        Thử gõ mã task (VD: MS02-BA-135), tên thành viên, hoặc gõ &ldquo;chưa gán BA&rdquo;.
                      </div>
                    </div>
                  ) : (
                    groupedSections.map((section) => (
                      <div key={section.group} className="space-y-1">
                        <div className="px-2 text-[10.5px] font-bold uppercase tracking-wider text-[#838899]">
                          {section.group}
                        </div>
                        <div className="space-y-0.5">
                          {section.entries.map(({ item, flatIdx }) => {
                            const isSelected = flatIdx === selectedIndex;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                data-search-idx={flatIdx}
                                onMouseEnter={() => setSelectedIndex(flatIdx)}
                                onClick={item.onSelect}
                                className={`w-full px-2.5 py-2 rounded-[11px] flex items-center justify-between gap-2.5 text-left transition-colors duration-100 cursor-pointer ${
                                  isSelected
                                    ? 'bg-[#F0F7FF] dark:bg-[#1890FF]/18 ring-1 ring-[#1890FF]/35'
                                    : 'hover:bg-[#F8FAFB] dark:hover:bg-[#292A2D]'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                  <div className="w-7 h-7 rounded-[8px] bg-[#F3F4F7] dark:bg-[#292A2D] flex items-center justify-center shrink-0">
                                    {item.icon}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <div className="text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                                      {item.title}
                                    </div>
                                    {item.subtitle && (
                                      <div className="text-[11px] text-[#838899] dark:text-[#9AA0A6] truncate">
                                        {item.subtitle}
                                      </div>
                                    )}
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {item.metaRight && (
                                    <span className="hidden sm:inline text-[11px] text-[#838899] truncate max-w-[115px]">
                                      {item.metaRight}
                                    </span>
                                  )}
                                  {item.badgeText && (
                                    <SahoStatusTag
                                      variant={item.badgeVariant || 'neutral'}
                                      shape="pill"
                                      size="sm"
                                    >
                                      {item.badgeText}
                                    </SahoStatusTag>
                                  )}
                                  {isSelected && (
                                    <CornerDownLeft className="w-3.5 h-3.5 text-[#1890FF] shrink-0 hidden sm:block" />
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </motion.div>
              </div>

              {/* Footer keyboard hints */}
              <div className="px-4 py-2 border-t border-[#E8E9EF]/80 dark:border-[#323438] bg-[#FAFBFD]/85 dark:bg-[#1B1B1C]/85 flex items-center justify-between gap-2 text-[11px] text-[#838899] shrink-0">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <ArrowUp className="w-3 h-3" />
                    <ArrowDown className="w-3 h-3" />
                    <span>Di chuyển</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <CornerDownLeft className="w-3 h-3" />
                    <span>Mở nhanh</span>
                  </span>
                </div>
                <span className="hidden sm:inline">
                  Mẹo: gõ <span className="font-mono text-[#1890FF]">chưa gán BA</span> hoặc kéo ngang thẻ lọc
                </span>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </MotionConfig>,
    document.body
  );
});

GlobalSearchModal.displayName = 'GlobalSearchModal';

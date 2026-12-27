'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { AppProvider, useApp } from '../context/AppContext';
import { MeetingProvider } from '../context/MeetingContext';
import { isUserAdminOrPO } from '../types/task';
import { Header, MainSectionType, UserSubTabType, LakehouseSubTabType } from './Header';
import { Sidebar } from './Sidebar';
import { LakehouseDashboardView } from './LakehouseDashboardView';
import { LakehouseArchitectureView } from './LakehouseArchitectureView';
import { SahoToaster } from './common/SahoToast';
import { WorkScheduleTable } from './WorkScheduleTable';
import { MilestonesView } from './MilestonesView';
import { TicketsView } from './TicketsView';
import { KanbanBoard } from './KanbanBoard';
import { AwardLeaderboard } from './AwardLeaderboard';
import { WorkHistoryView } from './WorkHistoryView';
import { TrashView } from './TrashView';
import { NextWeekDefineView } from './NextWeekDefineView';
import { UserManagementView } from './UserManagementView';
import { ResourceManagerView } from './ResourceManagerView';
import { MeetingsView } from './MeetingsView';
import { FloatingMeetingBar } from './FloatingMeetingBar';
import { TodayMeetingBanner } from './TodayMeetingBanner';
import { GlobalSearchModal, GlobalSearchFilter, openGlobalSearch } from './GlobalSearchModal';
import { TaskModal } from './TaskModal';
import { TaskDetailModal } from './TaskDetailModal';
import { TaskDiscussionModal } from './TaskDiscussionModal';
import { WeeklyReportModal } from './WeeklyReportModal';
import { LoginModal } from './LoginModal';
import { QuickResourceFloatingButton } from './QuickResourceFloatingButton';
import { ScrollToTopButton } from './ScrollToTopButton';
import { AutoUpdateBanner } from './AutoUpdateBanner';
import {
  WhatsNewModal,
  hasSeenCurrentWhatsNew,
  markCurrentWhatsNewSeen,
} from './WhatsNewModal';
import { AIAssistantDrawer } from './AIAssistantDrawer';
import { NewFeatureTourBanner } from './common/NewFeatureTourBanner';
import { Task } from '../types/task';
import {
  parseSahoRoute,
  getPagePath,
  getPageTitleForPath,
  pushPageUrl,
  replacePageUrl,
  setCurrentBasePath,
  findTaskByRouteIdentifier,
  subscribeSahoRoutePopState,
} from '../lib/sahoUrl';

const VALID_TASK_TABS = ['schedule', 'milestones', 'tickets', 'kanban', 'awards', 'history', 'trash', 'nextweek'];
const VALID_MAIN_SECTIONS: MainSectionType[] = ['tasks', 'meetings', 'resources', 'lakehouse', 'users'];

function getInitialMainSection(): MainSectionType {
  if (typeof window === 'undefined') return 'tasks';
  try {
    const parsed = parseSahoRoute(window.location.pathname, window.location.search);
    if (parsed.section && VALID_MAIN_SECTIONS.includes(parsed.section)) {
      return parsed.section;
    }
    localStorage.removeItem('saho_active_main_section');
    const saved = sessionStorage.getItem('saho_active_main_section') as MainSectionType;
    if (saved && VALID_MAIN_SECTIONS.includes(saved)) {
      return saved;
    }
  } catch { }
  return 'tasks';
}

function getInitialTaskTab(): string {
  if (typeof window === 'undefined') return 'schedule';
  try {
    const parsed = parseSahoRoute(window.location.pathname, window.location.search);
    if (parsed.taskTab && VALID_TASK_TABS.includes(parsed.taskTab)) {
      return parsed.taskTab;
    }
    localStorage.removeItem('saho_active_task_tab');
    const saved = sessionStorage.getItem('saho_active_task_tab');
    if (saved && VALID_TASK_TABS.includes(saved)) {
      return saved;
    }
  } catch { }
  return 'schedule';
}

function getInitialUserSubTab(): UserSubTabType {
  if (typeof window === 'undefined') return 'USERS';
  try {
    const parsed = parseSahoRoute(window.location.pathname, window.location.search);
    if (parsed.userSubTab) {
      return parsed.userSubTab;
    }
    const saved = sessionStorage.getItem('saho_active_user_tab') as UserSubTabType;
    if (saved === 'USERS' || saved === 'ROLES' || saved === 'PERMISSIONS') {
      return saved;
    }
  } catch { }
  return 'USERS';
}

function getInitialLakehouseSubTab(): LakehouseSubTabType {
  if (typeof window === 'undefined') return 'ANALYTICS';
  try {
    const parsed = parseSahoRoute(window.location.pathname, window.location.search);
    if (parsed.lakehouseSubTab) return parsed.lakehouseSubTab;
    const saved = sessionStorage.getItem('saho_active_lakehouse_tab') as LakehouseSubTabType;
    if (saved === 'ANALYTICS' || saved === 'ARCHITECTURE') return saved;
  } catch {}
  return 'ANALYTICS';
}

function getInitialAwardsSubTab(): 'LEADERBOARD' | 'BONUS_MINUS' {
  if (typeof window === 'undefined') return 'LEADERBOARD';
  try {
    const parsed = parseSahoRoute(window.location.pathname, window.location.search);
    if (parsed.awardsSubTab === 'BONUS_MINUS') return 'BONUS_MINUS';
  } catch {}
  return 'LEADERBOARD';
}

function MainApp() {
  const { authSession, isAuthHandoffInProgress, tasks, weeklyArchives, hasPermission } = useApp();
  const canUseMeetingsForSession = hasPermission('meeting_access', authSession);
  const canViewLakehouseDashboard = hasPermission('lakehouse_dashboard', authSession);
  const canViewLakehouseArchitecture = hasPermission('lakehouse_architecture', authSession);
  const canViewAnyLakehouse = canViewLakehouseDashboard || canViewLakehouseArchitecture;
  const canUseMeetingsRef = React.useRef(canUseMeetingsForSession);
  canUseMeetingsRef.current = canUseMeetingsForSession;
  const canViewLakehouseDashboardRef = React.useRef(canViewLakehouseDashboard);
  canViewLakehouseDashboardRef.current = canViewLakehouseDashboard;
  const canViewLakehouseArchitectureRef = React.useRef(canViewLakehouseArchitecture);
  canViewLakehouseArchitectureRef.current = canViewLakehouseArchitecture;
  const [activeMainSection, setActiveMainSection] = useState<MainSectionType>(getInitialMainSection);
  const [activeTaskTab, setActiveTaskTab] = useState<string>(getInitialTaskTab);
  const [activeUserSubTab, setActiveUserSubTab] = useState<UserSubTabType>(getInitialUserSubTab);
  const [activeLakehouseSubTab, setActiveLakehouseSubTab] =
    useState<LakehouseSubTabType>(getInitialLakehouseSubTab);
  const [activeAwardsSubTab, setActiveAwardsSubTab] = useState<'LEADERBOARD' | 'BONUS_MINUS'>(
    getInitialAwardsSubTab
  );
  const canManagePermissions =
    isUserAdminOrPO(authSession) || hasPermission('permissions_manage', authSession);
  const resolveAllowedUserSubTab = (tab: UserSubTabType): UserSubTabType => {
    if (authSession?.role === 'Admin') return tab;
    if (tab === 'PERMISSIONS' && canManagePermissions) return 'PERMISSIONS';
    return 'USERS';
  };
  const effectiveUserSubTab: UserSubTabType = resolveAllowedUserSubTab(activeUserSubTab);
  const effectiveLakehouseSubTab: LakehouseSubTabType =
    activeLakehouseSubTab === 'ARCHITECTURE' && canViewLakehouseArchitecture
      ? 'ARCHITECTURE'
      : canViewLakehouseDashboard
      ? 'ANALYTICS'
      : 'ARCHITECTURE';
  const [visitedTabs, setVisitedTabs] = useState<Set<string>>(() => new Set([getInitialTaskTab()]));
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      try {
        return localStorage.getItem('saho_sidebar_collapsed') === 'true';
      } catch { }
    }
    return false;
  });
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [profileTargetAccount, setProfileTargetAccount] = useState<string | null>(null);
  const [loginOverlayActive, setLoginOverlayActive] = useState(false);
  const [workspaceRevealed, setWorkspaceRevealed] = useState(true);

  const handleToggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('saho_sidebar_collapsed', String(next));
      } catch { }
      return next;
    });
  };

  useEffect(() => {
    setVisitedTabs((prev) => {
      if (prev.has(activeTaskTab)) return prev;
      const next = new Set(prev);
      next.add(activeTaskTab);
      return next;
    });
  }, [activeTaskTab]);

  const [selectedTaskForEdit, setSelectedTaskForEdit] = useState<Task | null>(null);
  const [selectedTaskForDetail, setSelectedTaskForDetail] = useState<Task | null>(null);
  const [discussingTask, setDiscussingTask] = useState<Task | null>(null);
  const [selectedTicketIdForView, setSelectedTicketIdForView] = useState<string | null>(null);
  const [initialMeetingRoomId, setInitialMeetingRoomId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const parsed = parseSahoRoute(window.location.pathname, window.location.search);
      return parsed.meetingRoomId || null;
    } catch {
      return null;
    }
  });
  const [reportingTask, setReportingTask] = useState<Task | null>(null);
  const [isWhatsNewOpen, setIsWhatsNewOpen] = useState<boolean>(false);
  const [isTaskModalOpen, setIsTaskModalOpen] = useState<boolean>(false);
  const [taskModalDefaultWeek, setTaskModalDefaultWeek] = useState<number | undefined>(undefined);
  const [taskModalDefaultAssignee, setTaskModalDefaultAssignee] = useState<string | undefined>(undefined);
  const [taskModalDefaultRole, setTaskModalDefaultRole] = useState<string | undefined>(undefined);
  const [taskModalDefaultMilestoneId, setTaskModalDefaultMilestoneId] = useState<string | undefined>(undefined);
  const [taskModalInitialSubtaskParent, setTaskModalInitialSubtaskParent] = useState<Task | null>(null);
  const deepLinkConsumedRef = React.useRef<boolean>(false);
  const wasAuthenticatedRef = React.useRef<boolean>(Boolean(authSession));
  const postLoginRedirectRef = React.useRef<string | null>(null);
  const tasksRef = React.useRef(tasks);
  const weeklyArchivesRef = React.useRef(weeklyArchives);

  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);

  useEffect(() => {
    weeklyArchivesRef.current = weeklyArchives;
  }, [weeklyArchives]);

  // Show What's New modal ONCE per app version — strictly AFTER authenticated workspace is revealed (never on Login page)
  const isAuthenticatedWorkspaceReady = Boolean(
    authSession?.account &&
      workspaceRevealed &&
      !loginOverlayActive &&
      !isAuthHandoffInProgress
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isAuthenticatedWorkspaceReady) {
      setIsWhatsNewOpen(false);
      return;
    }
    if (hasSeenCurrentWhatsNew()) return;

    const timer = setTimeout(() => {
      markCurrentWhatsNewSeen();
      setIsWhatsNewOpen(true);
    }, 650);
    return () => clearTimeout(timer);
  }, [isAuthenticatedWorkspaceReady]);

  const handleOpenTaskModal = (
    task?: Task,
    defaultWeek?: number,
    defaultAssignee?: string,
    defaultRole?: string,
    initialSubtaskParent?: Task,
    defaultMilestoneId?: string
  ) => {
    setSelectedTaskForEdit(task || null);
    setTaskModalDefaultWeek(defaultWeek);
    setTaskModalDefaultAssignee(defaultAssignee);
    setTaskModalDefaultRole(defaultRole);
    setTaskModalDefaultMilestoneId(defaultMilestoneId);
    setTaskModalInitialSubtaskParent(initialSubtaskParent || null);
    setIsTaskModalOpen(true);
  };

  // Đóng modal khi tour hướng dẫn được khởi động
  useEffect(() => {
    const handleCloseAll = () => {
      setSelectedTaskForDetail(null);
      setDiscussingTask(null);
      setIsTaskModalOpen(false);
      setSelectedTicketIdForView(null);
      setReportingTask(null);
    };
    window.addEventListener('saho-close-all-modals', handleCloseAll);
    return () => window.removeEventListener('saho-close-all-modals', handleCloseAll);
  }, []);

  const handleSelectTaskFromNotification = useCallback(
    (targetId: string, notif?: any) => {
      const cleanId = targetId ? String(targetId).trim() : '';

      // Check if this is a Meeting Invite notification
      if (notif?.url && String(notif.url).startsWith('/meetings')) {
        setActiveMainSection('meetings');
        return;
      }

      // Check if this is a Ticket notification
      const isTicket =
        Boolean(notif?.ticketId) ||
        cleanId.startsWith('ticket-') ||
        cleanId.startsWith('REQ-') ||
        notif?.type?.startsWith('TICKET_');

      if (isTicket) {
        setActiveMainSection('tasks');
        setActiveTaskTab('tickets');
        setSelectedTicketIdForView(notif?.ticketId || cleanId);
        return;
      }

      const rawId = cleanId.toLowerCase();
      const strippedId = rawId.replace(/^tsk-/, '');

      // 1. Search in current tasks
      let target = cleanId
        ? tasks.find((t) => {
          const tId = String(t.id).trim().toLowerCase();
          const tCode = String(t.code || '').trim().toLowerCase();
          return tId === rawId || tId.replace(/^tsk-/, '') === strippedId || (tCode && tCode === rawId);
        })
        : undefined;

      // 2. Search in weeklyArchives if not found in current tasks
      if (!target && cleanId && weeklyArchives) {
        for (const archive of weeklyArchives) {
          if (Array.isArray(archive.tasksSnapshot)) {
            const found = archive.tasksSnapshot.find((t: Task) => {
              const tId = String(t.id).trim().toLowerCase();
              const tCode = String(t.code || '').trim().toLowerCase();
              return tId === rawId || tId.replace(/^tsk-/, '') === strippedId || (tCode && tCode === rawId);
            });
            if (found) {
              target = found;
              break;
            }
          }
        }
      }

      // 3. Fallback search by title
      if (!target && notif) {
        const searchTitle = (notif.title || notif.body || '').toLowerCase();
        target = tasks.find((t) => t.title && searchTitle.includes(t.title.toLowerCase()));
      }

      if (target) {
        const isLeaderOrAdmin =
          authSession?.role === 'Leader' ||
          authSession?.role === 'Admin' ||
          authSession?.role === 'Advisor';

        const notifText = `${notif?.title || ''} ${notif?.body || ''}`.toLowerCase();
        const isRequestNotif =
          notifText.includes('yêu cầu nhận task') ||
          notifText.includes('gửi yêu cầu') ||
          notifText.includes('xin nhận task');

        const hasPendingRequest =
          Boolean(target.assignmentRequestedBy) && target.assignmentRequestStatus !== 'REJECTED';

        // When a Leader / Admin clicks a member's task request notification, open TaskModal directly
        // with the requester auto-selected so they can review and assign in 1 click!
        if (isLeaderOrAdmin && (isRequestNotif || hasPendingRequest)) {
          setSelectedTaskForDetail(null);
          handleOpenTaskModal(
            target,
            target.requestedWeekNumber || target.weekNumber,
            target.assignmentRequestedBy || target.assigneeAccount
          );
        } else {
          setSelectedTaskForDetail(target);
        }
      }
    },
    [tasks, weeklyArchives, authSession]
  );

  // Auto-handle notification click target from URL or ServiceWorker message
  useEffect(() => {
    if (typeof window === 'undefined') return;

    // 1. Check URL query parameters (e.g. from system notification tap or ?taskId= link).
    // Path-based deep links (/task/:id, /tasks/:id) are consumed once by the dedicated deepLinkConsumedRef effect below,
    // so we must NOT re-read window.location.pathname here (otherwise updating any task while a TaskDetailModal is open
    // would re-trigger this effect and open a duplicate modal).
    const params = new URLSearchParams(window.location.search);
    const openTaskId = params.get('openTaskId') || params.get('taskId') || params.get('task');
    const openTicketId = params.get('openTicketId') || params.get('ticketId') || params.get('ticket');
    const tab = params.get('tab');
    const sectionParam = params.get('section');

    if (openTicketId) {
      setActiveMainSection('tasks');
      setActiveTaskTab('tickets');
      setSelectedTicketIdForView(openTicketId);
      try {
        sessionStorage.setItem('saho_active_main_section', 'tasks');
        sessionStorage.setItem('saho_active_task_tab', 'tickets');
      } catch { }
      const url = new URL(window.location.href);
      url.searchParams.delete('openTicketId');
      url.searchParams.delete('ticketId');
      url.searchParams.delete('ticket');
      url.searchParams.delete('tab');
      url.searchParams.delete('section');
      window.history.replaceState({}, '', url.pathname + (url.search || ''));
    } else if (openTaskId && (tasks.length > 0 || (weeklyArchives && weeklyArchives.length > 0))) {
      setActiveMainSection('tasks');
      handleSelectTaskFromNotification(openTaskId);
      const url = new URL(window.location.href);
      url.searchParams.delete('openTaskId');
      url.searchParams.delete('taskId');
      url.searchParams.delete('task');
      url.searchParams.delete('tab');
      url.searchParams.delete('section');
      window.history.replaceState({}, '', url.pathname + (url.search || ''));
    } else if (tab || sectionParam) {
      const url = new URL(window.location.href);
      url.searchParams.delete('tab');
      url.searchParams.delete('section');
      window.history.replaceState({}, '', url.pathname + (url.search || ''));
    }

    // 2. Listen to message from Service Worker (when a notification is clicked while tab is already open)
    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'OPEN_TASK_NOTIFICATION') {
        if (event.data.ticketId) {
          setActiveMainSection('tasks');
          setActiveTaskTab('tickets');
          setSelectedTicketIdForView(event.data.ticketId);
        } else if (event.data.taskId) {
          handleSelectTaskFromNotification(event.data.taskId);
        }
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', handleSwMessage);
      return () => {
        navigator.serviceWorker.removeEventListener('message', handleSwMessage);
      };
    }
  }, [tasks, weeklyArchives, handleSelectTaskFromNotification]);

  const handleSetActiveTaskTab = (tab: string) => {
    if (tab !== 'tickets') {
      setSelectedTicketIdForView(null);
    }
    if (tab === 'awards') {
      setActiveAwardsSubTab('LEADERBOARD');
    }
    setActiveTaskTab(tab);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('saho_active_task_tab', tab);
      } catch { }
      pushPageUrl(getPagePath('tasks', tab));
    }
  };

  const handleSetAwardsSubTab = (sub: 'LEADERBOARD' | 'BONUS_MINUS') => {
    setActiveMainSection('tasks');
    setActiveTaskTab('awards');
    setActiveAwardsSubTab(sub);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('saho_active_main_section', 'tasks');
        sessionStorage.setItem('saho_active_task_tab', 'awards');
      } catch { }
      pushPageUrl(getPagePath('tasks', 'awards', sub));
    }
  };

  const handleSetActiveUserSubTab = (subTab: UserSubTabType) => {
    const resolved: UserSubTabType = resolveAllowedUserSubTab(subTab);
    setSelectedTicketIdForView(null);
    setActiveMainSection('users');
    setActiveUserSubTab(resolved);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('saho_active_main_section', 'users');
        sessionStorage.setItem('saho_active_user_tab', resolved);
      } catch { }
      pushPageUrl(getPagePath('users', activeTaskTab, resolved));
    }
  };

  const handleSetActiveLakehouseSubTab = (subTab: LakehouseSubTabType) => {
    const resolved: LakehouseSubTabType =
      subTab === 'ARCHITECTURE' && canViewLakehouseArchitecture
        ? 'ARCHITECTURE'
        : canViewLakehouseDashboard
        ? 'ANALYTICS'
        : 'ARCHITECTURE';
    setSelectedTicketIdForView(null);
    setActiveMainSection('lakehouse');
    setActiveLakehouseSubTab(resolved);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('saho_active_main_section', 'lakehouse');
        sessionStorage.setItem('saho_active_lakehouse_tab', resolved);
      } catch {}
      pushPageUrl(getPagePath('lakehouse', activeTaskTab, resolved));
    }
  };

  const handleSetActiveMainSection = (section: MainSectionType) => {
    if (section === 'lakehouse' && !canViewAnyLakehouse) {
      return;
    }
    if (section !== 'tasks') {
      setSelectedTicketIdForView(null);
    }
    setActiveMainSection(section);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('saho_active_main_section', section);
      } catch { }
      pushPageUrl(
        getPagePath(
          section,
          activeTaskTab,
          section === 'users'
            ? effectiveUserSubTab
            : section === 'lakehouse'
            ? effectiveLakehouseSubTab
            : undefined
        )
      );
    }
  };

  // Keep /login synced when unauthenticated, and base path + Browser Back/Forward URL sync active when authenticated
  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (!authSession) {
      const currentFull = window.location.pathname + window.location.search;
      if (
        !wasAuthenticatedRef.current &&
        window.location.pathname !== '/' &&
        window.location.pathname !== '/login' &&
        !postLoginRedirectRef.current
      ) {
        postLoginRedirectRef.current = currentFull;
      }

      if (wasAuthenticatedRef.current) {
        wasAuthenticatedRef.current = false;
        postLoginRedirectRef.current = null;
      }

      if (window.location.pathname !== '/login') {
        window.history.replaceState({ sahoLogin: true }, '', '/login');
      }
      document.title = getPageTitleForPath('/login');
      return;
    }

    wasAuthenticatedRef.current = true;
    if (postLoginRedirectRef.current) {
      window.history.replaceState({}, '', postLoginRedirectRef.current);
      postLoginRedirectRef.current = null;
    }

    const allowMeetingsForSession = canUseMeetingsForSession;
    const safeInitialSection =
      activeMainSection === 'meetings' && !allowMeetingsForSession ? 'tasks' : activeMainSection;
    if (safeInitialSection !== activeMainSection) {
      setActiveMainSection('tasks');
      setActiveTaskTab('schedule');
      setInitialMeetingRoomId(null);
      try {
        sessionStorage.setItem('saho_active_main_section', 'tasks');
      } catch {}
    }

    const initialParsed = parseSahoRoute(window.location.pathname, window.location.search);
    const defaultPath = getPagePath(
      safeInitialSection,
      activeTaskTab,
      safeInitialSection === 'users' ? effectiveUserSubTab : undefined
    );

    if (initialParsed.isRoot || initialParsed.isLogin) {
      replacePageUrl(defaultPath, getPageTitleForPath(defaultPath));
    } else if (!initialParsed.modal) {
      let targetPath =
        initialParsed.section === 'users' && authSession.role !== 'Admin'
          ? '/users'
          : window.location.pathname + window.location.search;
      if (initialParsed.section === 'meetings' && !allowMeetingsForSession) {
        setActiveMainSection('tasks');
        setActiveTaskTab('schedule');
        setInitialMeetingRoomId(null);
        targetPath = getPagePath('tasks', 'schedule');
      }
      if (
        initialParsed.section === 'lakehouse' &&
        !canViewLakehouseDashboardRef.current &&
        !canViewLakehouseArchitectureRef.current
      ) {
        setActiveMainSection('tasks');
        setActiveTaskTab('schedule');
        targetPath = getPagePath('tasks', 'schedule');
      }
      if (targetPath !== window.location.pathname + window.location.search) {
        replacePageUrl(targetPath, getPageTitleForPath(targetPath));
      } else {
        setCurrentBasePath(targetPath, getPageTitleForPath(window.location.pathname));
      }
    } else {
      setCurrentBasePath(defaultPath, getPageTitleForPath(defaultPath));
    }

    const unsubscribePop = subscribeSahoRoutePopState(({ parsed, handledInPlace, fullUrl, pathname }) => {
      if (parsed.isRoot || parsed.isLogin) {
        const fallback = getPagePath('tasks', 'schedule');
        setActiveMainSection('tasks');
        setActiveTaskTab('schedule');
        replacePageUrl(fallback, getPageTitleForPath(fallback));
        return;
      }

      if (parsed.section === 'meetings' && !canUseMeetingsRef.current) {
        const fallback = getPagePath('tasks', 'schedule');
        setActiveMainSection('tasks');
        setActiveTaskTab('schedule');
        setInitialMeetingRoomId(null);
        replacePageUrl(fallback, getPageTitleForPath(fallback));
        return;
      }

      if (
        parsed.section === 'lakehouse' &&
        !canViewLakehouseDashboardRef.current &&
        !canViewLakehouseArchitectureRef.current
      ) {
        const fallback = getPagePath('tasks', 'schedule');
        setActiveMainSection('tasks');
        setActiveTaskTab('schedule');
        replacePageUrl(fallback, getPageTitleForPath(fallback));
        return;
      }

      if (parsed.section && VALID_MAIN_SECTIONS.includes(parsed.section)) {
        setActiveMainSection(parsed.section);
        if (parsed.section === 'meetings') {
          setInitialMeetingRoomId(parsed.meetingRoomId || null);
        }
        if (parsed.section === 'lakehouse' && parsed.lakehouseSubTab) {
          setActiveLakehouseSubTab(parsed.lakehouseSubTab);
        }
      }
      if (parsed.taskTab && VALID_TASK_TABS.includes(parsed.taskTab)) {
        setActiveTaskTab(parsed.taskTab);
      }
      if (parsed.userSubTab) {
        setActiveUserSubTab(resolveAllowedUserSubTab(parsed.userSubTab));
      }
      if (parsed.taskTab === 'awards') {
        setActiveAwardsSubTab(parsed.awardsSubTab === 'BONUS_MINUS' ? 'BONUS_MINUS' : 'LEADERBOARD');
      }

      if (!parsed.modal) {
        setCurrentBasePath(fullUrl, getPageTitleForPath(pathname));
        return;
      }

      if (handledInPlace) return;

      const m = parsed.modal;
      if (m.kind === 'profile') {
        setProfileTargetAccount(m.id || null);
        setIsProfileModalOpen(true);
        return;
      }

      if (m.kind === 'search') {
        openGlobalSearch(m.filter as GlobalSearchFilter | undefined, m.query);
        return;
      }

      if (m.kind === 'request-detail' && m.id) {
        setSelectedTicketIdForView(m.id);
        return;
      }

      if (m.kind === 'task-create') {
        const parent = m.parentId
          ? findTaskByRouteIdentifier(m.parentId, tasksRef.current, weeklyArchivesRef.current)
          : undefined;
        handleOpenTaskModal(
          undefined,
          m.week && !Number.isNaN(m.week) ? m.week : undefined,
          m.assignee,
          m.role,
          parent,
          m.milestoneId
        );
        return;
      }

      if (
        (m.kind === 'task-detail' ||
          m.kind === 'task-edit' ||
          m.kind === 'task-update' ||
          m.kind === 'task-discuss') &&
        m.id
      ) {
        const target = findTaskByRouteIdentifier(m.id, tasksRef.current, weeklyArchivesRef.current);
        if (!target) return;
        if (m.kind === 'task-edit') {
          handleOpenTaskModal(target);
        } else if (m.kind === 'task-update') {
          setReportingTask(target);
        } else if (m.kind === 'task-discuss') {
          setDiscussingTask(target);
        } else {
          setSelectedTaskForDetail(target);
        }
      }
    });

    return unsubscribePop;
  }, [authSession]);

  // Deep-link initial consumption for /task/* and /profile routes
  useEffect(() => {
    if (typeof window === 'undefined' || !authSession || deepLinkConsumedRef.current) return;
    const parsed = parseSahoRoute(window.location.pathname, window.location.search);
    if (!parsed.modal) {
      deepLinkConsumedRef.current = true;
      return;
    }

    const m = parsed.modal;
    if (m.kind === 'profile') {
      deepLinkConsumedRef.current = true;
      setProfileTargetAccount(m.id || null);
      setIsProfileModalOpen(true);
      return;
    }

    if (m.kind === 'search') {
      deepLinkConsumedRef.current = true;
      openGlobalSearch(m.filter as GlobalSearchFilter | undefined, m.query);
      return;
    }

    if (m.kind === 'task-create') {
      if (m.parentId && tasks.length === 0) return;
      deepLinkConsumedRef.current = true;
      const parent = m.parentId
        ? findTaskByRouteIdentifier(m.parentId, tasks, weeklyArchives)
        : undefined;
      handleOpenTaskModal(
        undefined,
        m.week && !Number.isNaN(m.week) ? m.week : undefined,
        m.assignee,
        m.role,
        parent,
        m.milestoneId
      );
      return;
    }

    if (
      (m.kind === 'task-detail' ||
        m.kind === 'task-edit' ||
        m.kind === 'task-update' ||
        m.kind === 'task-discuss') &&
      m.id
    ) {
      if (tasks.length === 0 && (!weeklyArchives || weeklyArchives.length === 0)) return;
      const target = findTaskByRouteIdentifier(m.id, tasks, weeklyArchives);
      deepLinkConsumedRef.current = true;
      if (!target) return;
      if (m.kind === 'task-edit') {
        handleOpenTaskModal(target);
      } else if (m.kind === 'task-update') {
        setReportingTask(target);
      } else if (m.kind === 'task-discuss') {
        setDiscussingTask(target);
      } else {
        setSelectedTaskForDetail(target);
      }
    }
  }, [authSession, tasks, weeklyArchives]);

  return (
    <div
      suppressHydrationWarning
      style={{ '--saho-sidebar-width': sidebarCollapsed ? '68px' : '256px' } as React.CSSProperties}
      className="min-h-screen bg-[#F3F4F7] dark:bg-[#141414] text-[#1D202A] dark:text-[#E8EAED] font-sans antialiased selection:bg-[#E6F7FF] selection:text-[#096DD9] relative"
    >
      {/* Seamless Domain Migration Splash (suppresses LoginModal flash during one-time handoff) */}
      {isAuthHandoffInProgress && (
        <div className="fixed inset-0 z-50 bg-[#F3F4F7]/95 dark:bg-[#141414]/95 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center">
          <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[16px] px-6 py-5 shadow-[0_12px_32px_rgba(29,32,42,0.08)] max-w-sm w-full space-y-2.5">
            <div className="w-8 h-8 rounded-full border-2 border-[#1890FF] border-t-transparent animate-spin mx-auto" />
            <p className="text-sm font-bold text-[#1D202A] dark:text-slate-100">
              Đang đồng bộ phiên đăng nhập
            </p>
            <p className="text-xs text-[#838899] dark:text-slate-400">
              Đang chuyển sang <strong className="text-[#1890FF]">www.sahotask.site</strong>...
            </p>
          </div>
        </div>
      )}

      {/* Full-Screen Saho Login & Smooth Enter Transition */}
      {!isAuthHandoffInProgress && (!authSession || loginOverlayActive) && (
        <LoginModal
          isAuthenticated={Boolean(authSession)}
          onLoginStart={() => {
            setLoginOverlayActive(true);
            setWorkspaceRevealed(false);
          }}
          onLoginAbort={() => {
            setLoginOverlayActive(false);
            setWorkspaceRevealed(true);
          }}
          onLoginRevealStart={() => {
            setWorkspaceRevealed(true);
          }}
          onLoginTransitionEnd={() => {
            setLoginOverlayActive(false);
            setWorkspaceRevealed(true);
          }}
        />
      )}

      {authSession && (
        <div
          className={`w-full min-h-screen flex flex-col transition-opacity duration-500 ease-out ${workspaceRevealed ? 'opacity-100' : 'opacity-0'
            }`}
        >
          <Sidebar
            activeMainSection={activeMainSection}
            setActiveMainSection={handleSetActiveMainSection}
            activeTaskTab={activeTaskTab}
            setActiveTaskTab={handleSetActiveTaskTab}
            activeUserSubTab={effectiveUserSubTab}
            setActiveUserSubTab={handleSetActiveUserSubTab}
            activeLakehouseSubTab={effectiveLakehouseSubTab}
            setActiveLakehouseSubTab={handleSetActiveLakehouseSubTab}
            collapsed={sidebarCollapsed}
            onToggleCollapsed={handleToggleSidebarCollapsed}
            mobileOpen={mobileSidebarOpen}
            onCloseMobile={() => setMobileSidebarOpen(false)}
            onOpenProfile={() => {
              setProfileTargetAccount(null);
              setIsProfileModalOpen(true);
            }}
          />

          <div
            className={`flex-1 min-w-0 flex flex-col min-h-screen transition-[padding] duration-200 ${sidebarCollapsed ? 'lg:pl-[68px]' : 'lg:pl-[256px]'
              }`}
          >
            <Header
              activeMainSection={activeMainSection}
              setActiveMainSection={handleSetActiveMainSection}
              activeTaskTab={activeTaskTab}
              setActiveTaskTab={handleSetActiveTaskTab}
              activeUserSubTab={effectiveUserSubTab}
              setActiveUserSubTab={handleSetActiveUserSubTab}
              activeLakehouseSubTab={effectiveLakehouseSubTab}
              setActiveLakehouseSubTab={handleSetActiveLakehouseSubTab}
              activeAwardsSubTab={activeAwardsSubTab}
              onChangeAwardsSubTab={handleSetAwardsSubTab}
              onSelectTask={handleSelectTaskFromNotification}
              onCreateTask={() => handleOpenTaskModal()}
              onOpenGlobalSearch={() => openGlobalSearch()}
              onOpenWhatsNew={() => setIsWhatsNewOpen(true)}
              onOpenMobileMenu={() => setMobileSidebarOpen(true)}
              isProfileModalOpenExternal={isProfileModalOpen}
              setIsProfileModalOpenExternal={setIsProfileModalOpen}
              profileTargetAccount={profileTargetAccount}
              setProfileTargetAccount={setProfileTargetAccount}
            />

            <main
              className={`flex-1 w-full transition-opacity duration-500 ease-out ${
                activeMainSection === 'meetings'
                  ? 'max-w-none px-3 sm:px-4 lg:px-5 py-3 space-y-3'
                  : 'max-w-[1440px] mx-auto p-3 sm:p-5 lg:p-6 space-y-4 sm:space-y-5 pb-24 md:pb-8'
              } ${workspaceRevealed ? 'opacity-100' : 'opacity-0'}`}
            >
              {/* Today's Invited Meeting Reminder Slim Banner (Phương án 2) */}
              {canUseMeetingsForSession && (
                <TodayMeetingBanner
                  onOpenMeetingsTab={() => handleSetActiveMainSection('meetings')}
                  onJoinRoomAndNavigate={(roomId) => {
                    setInitialMeetingRoomId(roomId);
                    handleSetActiveMainSection('meetings');
                  }}
                />
              )}

              {/* MAIN SECTION 1: TASK MANAGEMENT */}
              {activeMainSection === 'tasks' && (
                <div>
                  {visitedTabs.has('schedule') && (
                    <div className={activeTaskTab === 'schedule' ? 'block' : 'hidden'}>
                      <WorkScheduleTable
                        onOpenTaskModal={handleOpenTaskModal}
                        isActive={activeMainSection === 'tasks' && activeTaskTab === 'schedule'}
                      />
                    </div>
                  )}
                  {visitedTabs.has('milestones') && (
                    <div className={activeTaskTab === 'milestones' ? 'block' : 'hidden'}>
                      <MilestonesView
                        isActive={activeMainSection === 'tasks' && activeTaskTab === 'milestones'}
                      />
                    </div>
                  )}
                  {visitedTabs.has('tickets') && (
                    <div className={activeTaskTab === 'tickets' ? 'block' : 'hidden'}>
                      <TicketsView
                        initialSelectedTicketId={selectedTicketIdForView}
                        onClearInitialTicketId={() => setSelectedTicketIdForView(null)}
                        isActive={activeMainSection === 'tasks' && activeTaskTab === 'tickets'}
                      />
                    </div>
                  )}
                  {visitedTabs.has('nextweek') && (
                    <div className={activeTaskTab === 'nextweek' ? 'block' : 'hidden'}>
                      <NextWeekDefineView onOpenTaskModal={handleOpenTaskModal} />
                    </div>
                  )}
                  {visitedTabs.has('kanban') && (
                    <div className={activeTaskTab === 'kanban' ? 'block' : 'hidden'}>
                      <KanbanBoard onOpenTaskModal={handleOpenTaskModal} />
                    </div>
                  )}
                  {visitedTabs.has('awards') && (
                    <div className={activeTaskTab === 'awards' ? 'block' : 'hidden'}>
                      <AwardLeaderboard
                        isActive={activeMainSection === 'tasks' && activeTaskTab === 'awards'}
                        activeSubTab={activeAwardsSubTab}
                        onChangeSubTab={handleSetAwardsSubTab}
                      />
                    </div>
                  )}
                  {visitedTabs.has('history') && (
                    <div className={activeTaskTab === 'history' ? 'block' : 'hidden'}>
                      <WorkHistoryView
                        onOpenTaskModal={handleOpenTaskModal}
                        isActive={activeTaskTab === 'history'}
                      />
                    </div>
                  )}
                  {visitedTabs.has('trash') && (
                    <div className={activeTaskTab === 'trash' ? 'block' : 'hidden'}>
                      <TrashView
                        isActive={activeMainSection === 'tasks' && activeTaskTab === 'trash'}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* MAIN SECTION 2: MEETINGS (Configurable via Admin -> Phân quyền) */}
              {activeMainSection === 'meetings' && canUseMeetingsForSession && (
                <div>
                  <MeetingsView
                    isActive={activeMainSection === 'meetings'}
                    initialRoomId={initialMeetingRoomId}
                    onClearInitialRoomId={() => setInitialMeetingRoomId(null)}
                    onNavigateToWorkSchedules={() => {
                      handleSetActiveMainSection('tasks');
                      handleSetActiveTaskTab('schedule');
                    }}
                    onCreateTaskFromActionItem={(_title, role) => {
                      handleOpenTaskModal(undefined, undefined, undefined, role);
                    }}
                  />
                </div>
              )}

              {/* MAIN SECTION 3: RESOURCE MANAGEMENT */}
              {activeMainSection === 'resources' && (
                <div>
                  <ResourceManagerView />
                </div>
              )}

              {/* MAIN SECTION 3.5: LAKEHOUSE ANALYTICS & ARCHITECTURE (Admin / RBAC configurable) */}
              {activeMainSection === 'lakehouse' && canViewAnyLakehouse && (
                <div>
                  {effectiveLakehouseSubTab === 'ARCHITECTURE' && canViewLakehouseArchitecture ? (
                    <LakehouseArchitectureView
                      canViewDashboard={canViewLakehouseDashboard}
                      onOpenDashboard={() => handleSetActiveLakehouseSubTab('ANALYTICS')}
                    />
                  ) : (
                    <LakehouseDashboardView
                      canViewArchitecture={canViewLakehouseArchitecture}
                      onOpenArchitecture={() => handleSetActiveLakehouseSubTab('ARCHITECTURE')}
                    />
                  )}
                </div>
              )}

              {/* MAIN SECTION 3: SYSTEM / USER MANAGEMENT */}
              {activeMainSection === 'users' && (
                <div>
                  <UserManagementView
                    activeSubTab={effectiveUserSubTab}
                    onChangeSubTab={handleSetActiveUserSubTab}
                  />
                </div>
              )}
            </main>
          </div>

          {/* Quick Resource Floating Action Button (hidden on mobile phones to keep call/modal space clear) */}
          <div className="hidden md:block">
            <QuickResourceFloatingButton
              onNavigateToResourceManager={() => handleSetActiveMainSection('resources')}
            />
          </div>

          {/* Scroll To Top Floating Button */}
          <ScrollToTopButton />

          {/* Task Creation / Edit Modal */}
          <TaskModal
            task={selectedTaskForEdit}
            isOpen={isTaskModalOpen}
            defaultWeek={taskModalDefaultWeek}
            defaultAssignee={taskModalDefaultAssignee}
            initialRole={taskModalDefaultRole}
            initialMilestoneId={taskModalDefaultMilestoneId}
            initialSubtaskParent={taskModalInitialSubtaskParent}
            onOpenReport={(t) => {
              setIsTaskModalOpen(false);
              setSelectedTaskForEdit(null);
              setReportingTask(t);
            }}
            onOpenCreateSubtask={(parent) => {
              handleOpenTaskModal(undefined, parent.weekNumber, undefined, parent.role, parent);
            }}
            onSelectTaskToEdit={(st) => {
              handleOpenTaskModal(st);
            }}
            onClose={() => {
              setIsTaskModalOpen(false);
              setSelectedTaskForEdit(null);
              setTaskModalDefaultWeek(undefined);
              setTaskModalDefaultAssignee(undefined);
              setTaskModalDefaultRole(undefined);
              setTaskModalDefaultMilestoneId(undefined);
              setTaskModalInitialSubtaskParent(null);
            }}
          />

          {/* Task Discussion Modal (from deep-link / popstate) */}
          <TaskDiscussionModal
            task={discussingTask}
            isOpen={!!discussingTask}
            onClose={() => setDiscussingTask(null)}
            onOpenFullDetail={(t) => {
              setDiscussingTask(null);
              setSelectedTaskForDetail(t);
            }}
          />

          {/* Task Detail Modal (from notifications / details / popstate) */}
          <TaskDetailModal
            task={selectedTaskForDetail}
            isOpen={!!selectedTaskForDetail}
            onClose={() => setSelectedTaskForDetail(null)}
            onSelectTask={(t) => setSelectedTaskForDetail(t)}
            onOpenCreateSubtask={(parent) => {
              setSelectedTaskForDetail(null);
              handleOpenTaskModal(undefined, parent.weekNumber, undefined, parent.role, parent);
            }}
            onOpenReport={(t) => {
              setSelectedTaskForDetail(null);
              setReportingTask(t);
            }}
            onEditTask={(taskToEdit) => {
              setSelectedTaskForDetail(null);
              handleOpenTaskModal(
                taskToEdit,
                taskToEdit.requestedWeekNumber || taskToEdit.weekNumber,
                taskToEdit.assignmentRequestedBy || taskToEdit.assigneeAccount
              );
            }}
          />

          {/* Weekly Report Modal */}
          <WeeklyReportModal
            task={reportingTask}
            isOpen={!!reportingTask}
            onClose={() => setReportingTask(null)}
          />

          {/* What's New Release Highlights Modal (strictly inside authenticated workspace, auto-opens once per version) */}
          {isAuthenticatedWorkspaceReady && (
            <WhatsNewModal
              isOpen={isWhatsNewOpen}
              onClose={() => {
                markCurrentWhatsNewSeen();
                setIsWhatsNewOpen(false);
              }}
            />
          )}

          {/* System-wide Global Search Command Palette (Ctrl + K — isolated state for zero MainApp re-render!) */}
          <GlobalSearchModal
            onSelectTask={(task) => setSelectedTaskForDetail(task)}
            onSelectTicket={(ticket) => {
              handleSetActiveMainSection('tasks');
              handleSetActiveTaskTab('tickets');
              setSelectedTicketIdForView(ticket.id);
            }}
            onSelectMilestone={() => {
              handleSetActiveMainSection('tasks');
              handleSetActiveTaskTab('milestones');
            }}
            onSelectRoom={(room) => {
              setInitialMeetingRoomId(room.id);
              handleSetActiveMainSection('meetings');
            }}
            onOpenMeetingsSchedule={() => {
              handleSetActiveMainSection('meetings');
            }}
            onSelectUser={(user) => {
              setProfileTargetAccount(user.account);
              setIsProfileModalOpen(true);
            }}
            onSelectResource={(res) => {
              if (res.primaryLink) {
                window.open(res.primaryLink, '_blank', 'noopener,noreferrer');
              } else {
                handleSetActiveMainSection('resources');
              }
            }}
          />
        </div>
      )}

      {/* Persistent Floating Meeting Bar (stays alive when switching to other tabs!) */}
      {authSession && canUseMeetingsForSession && (
        <FloatingMeetingBar
          isOnMeetingsTab={activeMainSection === 'meetings'}
          onReturnToMeeting={() => handleSetActiveMainSection('meetings')}
        />
      )}

      {/* Floating Auto Update Banner */}
      <AutoUpdateBanner />

      {/* Floating New Feature Tour Announcement Banner (Tạm thời ẩn theo yêu cầu) */}
      {/* <NewFeatureTourBanner setActiveTaskTab={handleSetActiveTaskTab} /> */}

      {/* Floating AI Project Intelligence Assistant (Admin/Leader) */}
      <AIAssistantDrawer />

      {/* Global Saho Toast Portal */}
      <SahoToaster />
    </div>
  );
}

export function MainAppClient() {
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return null;
  }

  return (
    <AppProvider>
      <MeetingProvider>
        <MainApp />
      </MeetingProvider>
    </AppProvider>
  );
}

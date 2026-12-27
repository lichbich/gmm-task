'use client';

import { useEffect, useRef } from 'react';
import type { MainSectionType } from '../components/Sidebar';
import type { Task, WeeklyHistoryArchive } from '../types/task';
import { PAGE_TITLES, getPageTitleForPath } from './sahoRoutesMeta';

export { PAGE_TITLES, getPageTitleForPath };

export type SahoModalRouteKind =
  | 'task-detail'
  | 'task-create'
  | 'task-edit'
  | 'task-update'
  | 'task-discuss'
  | 'milestone-create'
  | 'milestone-edit'
  | 'request-create'
  | 'request-detail'
  | 'resource-create'
  | 'resource-edit'
  | 'user-create'
  | 'user-detail'
  | 'user-edit'
  | 'profile'
  | 'search'
  | 'ai-summary';

export interface ParsedSahoRoute {
  section?: MainSectionType;
  taskTab?: string;
  userSubTab?: 'USERS' | 'ROLES' | 'PERMISSIONS';
  lakehouseSubTab?: 'ANALYTICS' | 'ARCHITECTURE';
  milestoneSubTab?: 'MILESTONES' | 'ADHOC';
  awardsSubTab?: 'LEADERBOARD' | 'BONUS_MINUS';
  meetingRoomId?: string;
  isRoot?: boolean;
  isLogin?: boolean;
  modal?: {
    kind: SahoModalRouteKind;
    id?: string;
    milestoneId?: string;
    assignee?: string;
    role?: string;
    parentId?: string;
    week?: number;
    filter?: string;
    query?: string;
  };
}

export const TASK_TAB_TO_PATH: Record<string, string> = {
  schedule: '/work-schedules',
  milestones: '/milestones',
  tickets: '/requests',
  kanban: '/kanban',
  awards: '/awards',
  history: '/history',
  trash: '/trash',
  nextweek: '/next-week',
};

const DEFAULT_BASE_PATH = '/work-schedules';
const BASE_PATH_STORAGE_KEY = 'saho_base_path';
let currentBasePathMemory = DEFAULT_BASE_PATH;

export function getCurrentBasePath(): string {
  if (typeof window === 'undefined') return DEFAULT_BASE_PATH;
  try {
    const stored = sessionStorage.getItem(BASE_PATH_STORAGE_KEY);
    if (stored && stored.startsWith('/')) {
      return stored;
    }
  } catch {}
  return currentBasePathMemory || DEFAULT_BASE_PATH;
}

export function setCurrentBasePath(path: string, title?: string) {
  currentBasePathMemory = path;
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(BASE_PATH_STORAGE_KEY, path);
  } catch {}
  if (title && typeof document !== 'undefined') {
    document.title = title;
  }
}

export function getPagePath(
  section: MainSectionType,
  taskTab: string,
  subTab?: string
): string {
  if (section === 'meetings') return '/meetings';
  if (section === 'resources') return '/resources';
  if (section === 'lakehouse') {
    if (subTab === 'ARCHITECTURE') return '/lakehouse/architecture';
    return '/lakehouse/analytics';
  }
  if (section === 'users') {
    if (subTab === 'ROLES') return '/users/roles';
    if (subTab === 'PERMISSIONS') return '/users/permissions';
    return '/users';
  }
  if (taskTab === 'milestones' && subTab === 'ADHOC') {
    return '/milestones/adhoc';
  }
  if (taskTab === 'awards' && subTab === 'BONUS_MINUS') {
    return '/awards/bonus-minus';
  }
  return TASK_TAB_TO_PATH[taskTab] || '/work-schedules';
}

export function pushPageUrl(path: string, title?: string) {
  if (typeof window === 'undefined') return;
  const resolvedTitle = title || getPageTitleForPath(path);
  setCurrentBasePath(path, resolvedTitle);
  const current = window.location.pathname + window.location.search;
  if (current !== path) {
    window.history.pushState({ sahoBasePath: path }, '', path);
  }
}

export function replacePageUrl(path: string, title?: string) {
  if (typeof window === 'undefined') return;
  const resolvedTitle = title || getPageTitleForPath(path);
  setCurrentBasePath(path, resolvedTitle);
  const current = window.location.pathname + window.location.search;
  if (current !== path) {
    window.history.replaceState({ sahoBasePath: path }, '', path);
  }
}

export function getTaskRouteIdentifier(task: Pick<Task, 'id' | 'code'>): string {
  const raw = (task.code && task.code.trim()) || task.id;
  return encodeURIComponent(raw);
}

export function findTaskByRouteIdentifier(
  identifier: string,
  tasks: Task[],
  weeklyArchives?: WeeklyHistoryArchive[]
): Task | undefined {
  const clean = decodeURIComponent(identifier).trim().toLowerCase();
  if (!clean) return undefined;
  const stripped = clean.replace(/^tsk-/, '');

  const matchFn = (t: Task) => {
    const tId = String(t.id || '').trim().toLowerCase();
    const tCode = String(t.code || '').trim().toLowerCase();
    return (
      tId === clean ||
      tId.replace(/^tsk-/, '') === stripped ||
      (tCode && tCode === clean)
    );
  };

  const matches = tasks.filter(matchFn);
  if (matches.length > 0) {
    if (matches.length === 1) return matches[0];
    return [...matches].sort((a, b) => {
      const parentScoreA = a.isParentTask ? 1 : 0;
      const parentScoreB = b.isParentTask ? 1 : 0;
      if (parentScoreA !== parentScoreB) return parentScoreB - parentScoreA;
      return (b.weekNumber || 0) - (a.weekNumber || 0);
    })[0];
  }

  let found: Task | undefined;
  if (weeklyArchives) {
    for (const arch of weeklyArchives) {
      if (Array.isArray(arch.tasksSnapshot)) {
        found = arch.tasksSnapshot.find(matchFn);
        if (found) break;
      }
    }
  }
  return found;
}

export function parseSahoRoute(pathname: string, search = ''): ParsedSahoRoute {
  const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  const segments = cleanPath.split('/').filter(Boolean).map((s) => decodeURIComponent(s));

  if (segments.length === 0) {
    return { isRoot: true };
  }

  const [first, second, third] = segments;
  const lowerFirst = first.toLowerCase();

  // /login
  if (lowerFirst === 'login') {
    return { isLogin: true };
  }

  // /profile and /profile/:account
  if (lowerFirst === 'profile') {
    return {
      modal: {
        kind: 'profile',
        id: second ? decodeURIComponent(second) : undefined,
      },
    };
  }

  // /search?filter=...&q=...
  if (lowerFirst === 'search') {
    return {
      modal: {
        kind: 'search',
        filter: params.get('filter') || undefined,
        query: params.get('q') || undefined,
      },
    };
  }

  // /work-schedules
  if (lowerFirst === 'work-schedules' || lowerFirst === 'schedule') {
    return { section: 'tasks', taskTab: 'schedule' };
  }

  // /milestones, /milestones/adhoc, /milestones/create, /milestones/:id/edit
  if (lowerFirst === 'milestones') {
    if (second === 'adhoc') {
      return { section: 'tasks', taskTab: 'milestones', milestoneSubTab: 'ADHOC' };
    }
    if (second === 'create') {
      return {
        section: 'tasks',
        taskTab: 'milestones',
        milestoneSubTab: 'MILESTONES',
        modal: { kind: 'milestone-create' },
      };
    }
    if (second && third === 'edit') {
      return {
        section: 'tasks',
        taskTab: 'milestones',
        milestoneSubTab: 'MILESTONES',
        modal: { kind: 'milestone-edit', id: second },
      };
    }
    return {
      section: 'tasks',
      taskTab: 'milestones',
      milestoneSubTab: params.get('tab') === 'adhoc' ? 'ADHOC' : 'MILESTONES',
    };
  }

  // /requests, /requests/create, /requests/:id
  if (lowerFirst === 'requests' || lowerFirst === 'tickets') {
    if (second === 'create') {
      return {
        section: 'tasks',
        taskTab: 'tickets',
        modal: { kind: 'request-create' },
      };
    }
    if (second) {
      return {
        section: 'tasks',
        taskTab: 'tickets',
        modal: { kind: 'request-detail', id: second },
      };
    }
    return { section: 'tasks', taskTab: 'tickets' };
  }

  // /kanban
  if (lowerFirst === 'kanban') {
    return { section: 'tasks', taskTab: 'kanban' };
  }

  // /awards, /awards/bonus-minus, /awards/ai-summary
  if (lowerFirst === 'awards') {
    if (second === 'ai-summary') {
      return {
        section: 'tasks',
        taskTab: 'awards',
        awardsSubTab: 'LEADERBOARD',
        modal: { kind: 'ai-summary' },
      };
    }
    if (second === 'bonus-minus' || second === 'bonus') {
      return { section: 'tasks', taskTab: 'awards', awardsSubTab: 'BONUS_MINUS' };
    }
    return { section: 'tasks', taskTab: 'awards', awardsSubTab: 'LEADERBOARD' };
  }

  // /history
  if (lowerFirst === 'history') {
    return { section: 'tasks', taskTab: 'history' };
  }

  // /trash
  if (lowerFirst === 'trash') {
    return { section: 'tasks', taskTab: 'trash' };
  }

  // /next-week
  if (lowerFirst === 'next-week' || lowerFirst === 'nextweek') {
    return { section: 'tasks', taskTab: 'nextweek' };
  }

  // /meetings, /meetings/:roomId
  if (lowerFirst === 'meetings' || lowerFirst === 'meeting') {
    return {
      section: 'meetings',
      meetingRoomId: second ? decodeURIComponent(second) : undefined,
    };
  }

  // /lakehouse, /lakehouse/analytics, /lakehouse/architecture
  if (lowerFirst === 'lakehouse') {
    if (second && second.toLowerCase() === 'architecture') {
      return { section: 'lakehouse', lakehouseSubTab: 'ARCHITECTURE' };
    }
    return { section: 'lakehouse', lakehouseSubTab: 'ANALYTICS' };
  }

  // /resources, /resources/create, /resources/:id/edit
  if (lowerFirst === 'resources') {
    if (second === 'create') {
      return { section: 'resources', modal: { kind: 'resource-create' } };
    }
    if (second && third === 'edit') {
      return { section: 'resources', modal: { kind: 'resource-edit', id: second } };
    }
    return { section: 'resources' };
  }

  // /users, /users/roles, /users/permissions, /users/create, /users/:account, /users/:account/edit
  if (lowerFirst === 'users') {
    if (second === 'roles') {
      return { section: 'users', userSubTab: 'ROLES' };
    }
    if (second === 'permissions') {
      return { section: 'users', userSubTab: 'PERMISSIONS' };
    }
    if (second === 'create') {
      return { section: 'users', userSubTab: 'USERS', modal: { kind: 'user-create' } };
    }
    if (second && third === 'edit') {
      return {
        section: 'users',
        userSubTab: 'USERS',
        modal: { kind: 'user-edit', id: second },
      };
    }
    if (second) {
      return {
        section: 'users',
        userSubTab: 'USERS',
        modal: { kind: 'user-detail', id: second },
      };
    }
    return { section: 'users', userSubTab: 'USERS' };
  }

  // /task/create, /task/:id, /task/:id/edit, /task/:id/update, /task/:id/discuss
  if (lowerFirst === 'task' || lowerFirst === 'tasks') {
    if (second === 'create') {
      const weekStr = params.get('week');
      return {
        section: 'tasks',
        modal: {
          kind: 'task-create',
          milestoneId: params.get('milestone') || undefined,
          assignee: params.get('assignee') || undefined,
          role: params.get('role') || undefined,
          parentId: params.get('parent') || undefined,
          week: weekStr ? Number(weekStr) : undefined,
        },
      };
    }
    if (second) {
      const action = (third || '').toLowerCase();
      if (action === 'edit') {
        return { section: 'tasks', modal: { kind: 'task-edit', id: second } };
      }
      if (action === 'update' || action === 'report') {
        return { section: 'tasks', modal: { kind: 'task-update', id: second } };
      }
      if (action === 'discuss') {
        return { section: 'tasks', modal: { kind: 'task-discuss', id: second } };
      }
      return { section: 'tasks', modal: { kind: 'task-detail', id: second } };
    }
  }

  return {};
}

export interface SahoRoutePopEvent {
  fullUrl: string;
  pathname: string;
  search: string;
  parsed: ParsedSahoRoute;
  handledInPlace: boolean;
}

type ModalPopListener = (fullUrl: string, parsed: ParsedSahoRoute) => boolean;
type RoutePopListener = (event: SahoRoutePopEvent) => void;

const modalPopListeners = new Set<ModalPopListener>();
const activeModalCloseHandlers = new Set<() => void>();
const routePopListeners = new Set<RoutePopListener>();
let globalPopStateAttached = false;

function handleGlobalPopState() {
  if (typeof window === 'undefined') return;
  const pathname = window.location.pathname;
  const search = window.location.search;
  const fullUrl = pathname + search;
  const parsed = parseSahoRoute(pathname, search);

  // Phase 1: Active modals either handle the transition in-place or close themselves first
  let handledInPlace = false;
  Array.from(modalPopListeners).forEach((listener) => {
    try {
      if (listener(fullUrl, parsed)) {
        handledInPlace = true;
      }
    } catch (err) {
      console.error('[sahoUrl] modal popstate listener error:', err);
    }
  });

  // Phase 2: Route/View listeners sync tabs, filters, and open any modal matching the target URL
  const event: SahoRoutePopEvent = {
    fullUrl,
    pathname,
    search,
    parsed,
    handledInPlace,
  };
  Array.from(routePopListeners).forEach((listener) => {
    try {
      listener(event);
    } catch (err) {
      console.error('[sahoUrl] route popstate listener error:', err);
    }
  });
}

function ensureGlobalPopStateAttached() {
  if (typeof window === 'undefined' || globalPopStateAttached) return;
  window.addEventListener('popstate', handleGlobalPopState);
  globalPopStateAttached = true;
}

/**
 * Subscribes to Phase 2 of Browser Back/Forward (`popstate`) — guaranteed to run AFTER
 * active modal close/in-place handlers so reopening a modal on Back/Forward never races with closing the previous one.
 */
export function subscribeSahoRoutePopState(listener: RoutePopListener): () => void {
  ensureGlobalPopStateAttached();
  routePopListeners.add(listener);
  return () => {
    routePopListeners.delete(listener);
  };
}

let modalTransitionUntilMs = 0;

/**
 * Call right before transitioning from one modal directly to another (e.g. TaskDetail -> TaskEdit,
 * GlobalSearch -> TaskDetail / Profile) so closing the outgoing modal does NOT overwrite its
 * browser history entry with `replaceState(base)` — keeping Back/Forward 100% intact!
 */
export function markModalTransitionPending(durationMs = 450) {
  modalTransitionUntilMs = Date.now() + durationMs;
}

/**
 * Cleanly closes any other currently-open URL-synced modals WITHOUT wiping their browser
 * history entries, so modal-to-modal navigation (e.g. Task A -> Global Search -> Task B / Profile)
 * never leaves stacked duplicate modals AND keeps Browser Back/Forward 100% deterministic.
 */
export function closeOtherActiveModals(exceptCloseFn?: () => void) {
  markModalTransitionPending(500);
  Array.from(activeModalCloseHandlers).forEach((fn) => {
    if (fn !== exceptCloseFn) {
      try {
        fn();
      } catch {}
    }
  });
}

function scheduleBaseUrlRestoreIfUnchanged(prevPushed: string) {
  if (typeof window === 'undefined') return;
  queueMicrotask(() => {
    if (typeof window === 'undefined') return;
    if (Date.now() < modalTransitionUntilMs) return;
    const nowFull = window.location.pathname + window.location.search;
    // Only restore base URL if no other modal pushed a new URL in the same render commit
    if (nowFull === prevPushed) {
      const base = getCurrentBasePath();
      window.history.replaceState({ sahoBasePath: base }, '', base);
      document.title = getPageTitleForPath(base);
    }
  });
}

/**
 * Synchronizes a modal open/close lifecycle with an intuitive browser URL
 * and coordinates Browser Back/Forward (`popstate`) cleanly across modal-to-modal and modal-to-page transitions.
 */
export function useSyncModalUrl(
  isOpen: boolean,
  modalUrl: string | null,
  onCloseFromPopState?: () => void,
  modalTitle?: string,
  onNavigateFromPopState?: (fullUrl: string, parsed: ParsedSahoRoute) => boolean,
  options?: { replaceOnUpdate?: boolean }
) {
  const pushedUrlRef = useRef<string | null>(null);
  const onCloseRef = useRef(onCloseFromPopState);
  const onNavigateRef = useRef(onNavigateFromPopState);
  const replaceOnUpdate = Boolean(options?.replaceOnUpdate);

  useEffect(() => {
    onCloseRef.current = onCloseFromPopState;
  }, [onCloseFromPopState]);

  useEffect(() => {
    onNavigateRef.current = onNavigateFromPopState;
  }, [onNavigateFromPopState]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (isOpen && modalUrl) {
      ensureGlobalPopStateAttached();
      const currentFull = window.location.pathname + window.location.search;
      if (currentFull !== modalUrl) {
        if (replaceOnUpdate && pushedUrlRef.current) {
          window.history.replaceState(
            { sahoModalUrl: modalUrl, sahoBasePath: getCurrentBasePath() },
            '',
            modalUrl
          );
        } else {
          window.history.pushState(
            { sahoModalUrl: modalUrl, sahoBasePath: getCurrentBasePath() },
            '',
            modalUrl
          );
        }
      }
      pushedUrlRef.current = modalUrl;

      if (modalTitle) {
        document.title = `${modalTitle} — Saho Task`;
      }

      const handleModalPop: ModalPopListener = (nowFull, parsed) => {
        if (!pushedUrlRef.current) return false;
        if (nowFull === pushedUrlRef.current) {
          return true;
        }
        if (onNavigateRef.current?.(nowFull, parsed)) {
          pushedUrlRef.current = nowFull;
          return true;
        }
        pushedUrlRef.current = null;
        if (!parsed.modal) {
          const base = getCurrentBasePath();
          document.title = getPageTitleForPath(base);
        }
        onCloseRef.current?.();
        return false;
      };

      const closeSelfForTransition = () => {
        pushedUrlRef.current = null;
        onCloseRef.current?.();
      };

      modalPopListeners.add(handleModalPop);
      activeModalCloseHandlers.add(closeSelfForTransition);
      return () => {
        modalPopListeners.delete(handleModalPop);
        activeModalCloseHandlers.delete(closeSelfForTransition);
      };
    } else if (!isOpen && pushedUrlRef.current) {
      const prevPushed = pushedUrlRef.current;
      pushedUrlRef.current = null;
      scheduleBaseUrlRestoreIfUnchanged(prevPushed);
    }
  }, [isOpen, modalUrl, modalTitle, replaceOnUpdate]);

  // Ensure URL cleans up cleanly on unmount if modal unmounts while still open
  useEffect(() => {
    return () => {
      if (typeof window === 'undefined' || !pushedUrlRef.current) return;
      const prevPushed = pushedUrlRef.current;
      pushedUrlRef.current = null;
      scheduleBaseUrlRestoreIfUnchanged(prevPushed);
    };
  }, []);
}

function normalizePathname(path: string): string {
  const clean = path.split('?')[0].replace(/\/+$/, '');
  return clean || '/';
}

/**
 * Reads a filter query parameter from the current browser URL ONLY when the current pathname
 * matches one of the view's expected paths (so a view never accidentally reads another view's params).
 */
export function readUrlFilterParam(
  expectedPaths: string | string[],
  key: string
): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const allowed = (Array.isArray(expectedPaths) ? expectedPaths : [expectedPaths]).map(
      normalizePathname
    );
    const currentPath = normalizePathname(window.location.pathname);
    if (!allowed.includes(currentPath)) return null;
    const val = new URLSearchParams(window.location.search).get(key);
    return val !== null && val !== '' ? val : null;
  } catch {
    return null;
  }
}

/**
 * Builds a clean URL with only non-empty filter query parameters attached.
 */
export function buildFilterUrl(
  basePath: string,
  params: Record<string, string | undefined | null>
): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      search.set(k, String(v).trim());
    }
  });
  const qs = search.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

/**
 * Synchronizes a view's filter state onto the browser URL query string using `replaceState`
 * (never polluting browser Back history) and updates `saho_base_path` so opening/closing modals
 * always restores the exact active filters.
 *
 * Safely no-ops when the view is hidden (`isActive === false`) or when a modal/login route is active.
 */
export function useSyncFilterUrl(
  isActive: boolean,
  basePath: string,
  params: Record<string, string | undefined | null>,
  options?: { debounceKeys?: string[]; debounceMs?: number; matchPaths?: string[] }
) {
  const debounceMs = options?.debounceMs ?? 300;
  const debounceKeysSet = new Set(options?.debounceKeys ?? []);
  const serializedParams = JSON.stringify(params);
  const serializedMatchPaths = JSON.stringify(options?.matchPaths ?? []);
  const prevDebounceSnapshotRef = useRef<string>('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !isActive) return;

    const parsedParams = JSON.parse(serializedParams) as Record<string, string | undefined | null>;
    const parsedMatchPaths = (JSON.parse(serializedMatchPaths) as string[]).map(normalizePathname);
    const debounceSnapshot = JSON.stringify(
      Object.fromEntries(
        Object.entries(parsedParams).filter(([k]) => debounceKeysSet.has(k))
      )
    );
    const onlyDebounceChanged =
      prevDebounceSnapshotRef.current !== '' &&
      prevDebounceSnapshotRef.current !== debounceSnapshot;
    prevDebounceSnapshotRef.current = debounceSnapshot;

    const applyUrl = () => {
      const normalizedBase = normalizePathname(basePath);
      const allowedPaths = parsedMatchPaths.length > 0
        ? Array.from(new Set([normalizedBase, ...parsedMatchPaths]))
        : [normalizedBase];
      const currentPathname = normalizePathname(window.location.pathname);
      const targetUrl = buildFilterUrl(normalizedBase, parsedParams);

      if (allowedPaths.includes(currentPathname)) {
        replacePageUrl(targetUrl, getPageTitleForPath(normalizedBase));
      } else {
        // A modal route (e.g. /task/:id) or /login may be active: never clobber the address bar,
        // only keep saho_base_path fresh if it points to this same view.
        const currentBasePath = normalizePathname(getCurrentBasePath());
        if (allowedPaths.includes(currentBasePath)) {
          setCurrentBasePath(targetUrl);
        }
      }
    };

    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    if (onlyDebounceChanged && debounceMs > 0) {
      timerRef.current = setTimeout(applyUrl, debounceMs);
    } else {
      applyUrl();
    }

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, basePath, serializedParams, serializedMatchPaths, debounceMs]);
}

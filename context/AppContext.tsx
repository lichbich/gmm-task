'use client';

import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { User, Milestone, Task, TaskStatus, TaskWeeklyHistoryEntry, WeeklyAwardSummary, WeeklyHistoryArchive, RoleItem, ProjectResource, TaskActivityLog, TicketActivityLog, UserRole, Specialization, isTaskUnworked, Ticket, TicketComment, TicketPriority, TicketStatus, getUserRoleInSpec, buildNormalizedSpecRoles, getTodayDateOnlyString, formatDateOnlyDisplay, normalizeOnboardDate, isUserPM, isUserAdminOrPM, isUserAdminOrPO, getMemberTaskEffort, isRoleMatched, getUserLevelRank, isUserDisabled, DeletedTaskRecord, TRASH_RETENTION_DAYS } from '../types/task';
import { sahoToast } from '../components/common/SahoToast';
import { triggerSeasonalBurst } from '../lib/seasonalEvents';
import {
  getWeeklyHistoryKey,
  buildWeeklyHistoryEntryFromTask,
  getTaskForWeekView,
  consolidateMultiWeekTaskClones,
  normalizeWeekNumberForYear,
  findWeeklyHistoryEntry,
  mergeTaskActivityLogs,
  normalizeActivityLogsList,
  toSafeActivityLogKey,
} from '../lib/taskEffortHelper';
import { INITIAL_PROJECT_RESOURCES } from '../lib/mockData';
import { database, ref, onValue, set, update, remove, get, DB_ROOT_NODE } from '../lib/firebase';
import {
  buildLiteArchiveMeta,
  readCachedWeeklyArchivesMeta,
  readCachedArchiveWeekSnapshot,
  writeCachedWeeklyArchivesSplit,
  writeCachedSingleArchiveWeek,
  writeCachedArchiveWeekSnapshotOnly,
  deleteCachedArchiveWeeks,
} from '../lib/weeklyArchivesCache';
import {
  MemberAvatarProfile,
  computeAllMemberAvatarProfiles,
} from '../lib/avatarHelper';
import { hashPassword, verifyPassword, generateTemporaryPassword } from '../lib/crypto';
import { ConfirmModal, ConfirmDialogOptions } from '../components/ConfirmModal';
import { AppNotification } from '../types/notification';
import { APP_VERSION, APP_RELEASE_NOTE } from '../lib/version';
import {
  registerDeviceForPushNotifications,
  sendPushNotification,
  playNotificationChime,
  showLocalBrowserNotification,
} from '../lib/notificationService';
import { extractMentions, extractDiscussionParticipants, parseNoteLine, splitNotesIntoEntries, formatNewNoteLine } from '../lib/notesHelper';
import { AIPermissionsConfig, DEFAULT_AI_ALLOWED_ACCOUNTS, isAIFeatureEnabled } from '../lib/geminiService';
import {
  SystemPermissionsMatrix,
  getDefaultPermissionsMatrix,
  checkUserSystemPermission,
  isRootAdminAccount,
  preserveRootAdminOnlyPermissions,
  pruneRedundantOverrides,
} from '../lib/permissionsHelper';
import { nativeReplaceHistoryUrl } from '../lib/sahoUrl';
import { ensureTaskTitlePrefix, resolveTaskDisplayRole } from '../lib/taskPrefixHelper';
import {
  getPinnedResourceIds,
  getCustomQuickLinks,
  mergeQuickResourcesIntoLocal,
} from '../lib/quickResourceHelper';
import {
  computeNotesFingerprint,
  sanitizeReadNotesTaskKey,
  getReadNotesStorageKey,
  loadLocalReadNotesMap,
  saveLocalReadNotesMap,
  syncReadNotesEntriesToFirebase,
  subscribeReadNotesFromFirebase,
  evaluateTaskHasUnreadNote,
} from '../lib/readNotesHelper';
import { calculateParentMetrics } from '../lib/subtaskHelper';
import {
  generateNextTaskCode,
  parseTaskCode,
  isValidTaskCode,
  promoteSubtasksToStandalone,
  enrichTasksWithHierarchicalCodes,
} from '../lib/taskCodeHelper';

export interface UpdateTaskNotesOptions {
  isRecall?: boolean;
  isEdit?: boolean;
  skipNotification?: boolean;
  newCommentContent?: string;
}

export function getCurrentISOWeekAndYear(d: Date = new Date()): { week: number; year: number } {
  const date = new Date(d.valueOf());
  const dayNum = (d.getDay() + 6) % 7;
  date.setDate(date.getDate() - dayNum + 3);
  const firstThursday = date.valueOf();
  date.setMonth(0, 1);
  if (date.getDay() !== 4) {
    date.setMonth(0, 1 + ((4 - date.getDay() + 7) % 7));
  }
  const isoWeekNumber = 1 + Math.round((firstThursday - date.valueOf()) / 604800000);
  // Sheet cumulative week system offset (+55 weeks offset: ISO week 38 (14/09-20/09/2026) -> Sheet week 93)
  const sheetWeekNumber = isoWeekNumber + 55;
  return { week: sheetWeekNumber, year: date.getFullYear() };
}

export const formatToLocalISOString = (date: Date = new Date()): string => {
  const pad = (n: number) => n.toString().padStart(2, '0');
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hours = pad(date.getHours());
  const minutes = pad(date.getMinutes());
  return `${year}-${month}-${day}T${hours}:${minutes}`;
};

export function getWeekSundayNoon(weekNo: number, year: number = 2026): Date {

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
}

export function getWeekDeadline(weekNo: number, year: number = 2026): Date {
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
}

// Roles are managed dynamically by Admin in Firebase (`/${DB_ROOT_NODE}/roles`) — never hardcoded.


interface LoginResult {
  success: boolean;
  firstTime?: boolean;
  user?: User;
  error?: string;
}

interface AppContextType {
  currentUser: User | null;
  authSession: User | null;
  isAuthHandoffInProgress: boolean;
  login: (account: string, password?: string) => Promise<LoginResult>;
  setupFirstTimePassword: (userId: string, newPassword: string) => Promise<boolean>;
  changePassword: (userId: string, currentPassword: string, newPassword: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  
  users: User[];
  addUser: (user: Omit<User, 'id'>) => Promise<{ user: User; tempPassword: string }>;
  updateUser: (id: string, user: Partial<User>) => void;
  batchImportUsers: (
    items: {
      member: {
        name: string;
        cccd: string;
        bankAccount: string;
        email: string;
        phone: string;
        account: string;
        role: UserRole;
        specializations: Specialization[];
        technologies: string;
        birthDate: string;
        onboardDate?: string;
      };
      existingUserId?: string;
    }[]
  ) => Promise<{
    createdCount: number;
    updatedCount: number;
    newCredentials: { id: string; name: string; account: string; tempPassword: string; isNewlyGenerated: boolean }[];
  }>;
  deleteUser: (id: string) => void;
  resetUserPassword: (userId: string) => Promise<{ success: boolean; tempPassword?: string; error?: string }>;
  resetAllUninitializedPasswords: () => Promise<{
    count: number;
    newlyGeneratedCount: number;
    results: { id: string; name: string; account: string; tempPassword: string; isNewlyGenerated: boolean }[];
  }>;
  
  roles: RoleItem[];
  addRole: (role: Omit<RoleItem, 'id'>) => void;
  updateRole: (id: string, updates: Partial<RoleItem>) => void;
  deleteRole: (id: string) => void;
  reorderRoles: (newRoles: RoleItem[]) => void;
  
  resources: ProjectResource[];
  addResource: (res: Omit<ProjectResource, 'id' | 'order'>) => void;
  updateResource: (id: string, updates: Partial<ProjectResource>) => void;
  deleteResource: (id: string) => void;
  
  milestones: Milestone[];
  addMilestone: (milestone: Omit<Milestone, 'id' | 'order'>) => void;
  updateMilestone: (id: string, milestone: Partial<Milestone>) => void;
  deleteMilestone: (id: string) => void;
  
  tasks: Task[];
  addTask: (task: Omit<Task, 'id' | 'orderInMilestone'>) => Task;
  addTasksBatch: (taskList: Omit<Task, 'id' | 'orderInMilestone'>[]) => Task[];
  createGroupWithSubtasks: (
    groupData: Omit<Task, 'id' | 'orderInMilestone'>,
    initialSubtasks?: Array<{
      title: string;
      description?: string;
      notes?: string;
      assigneeAccount?: string;
      supporterAccounts?: string[];
      estimatedEffort?: number;
      priority?: 'High' | 'Medium' | 'Low';
      weekNumber?: number;
      startDate?: string;
      endDate?: string;
    }>,
    existingTaskIdsToLink?: string[]
  ) => Task;
  wrapTaskIntoNewGroup: (
    taskId: string,
    groupTitle: string,
    groupDetails?: Partial<
      Pick<
        Task,
        | 'description'
        | 'notes'
        | 'milestoneId'
        | 'assigneeAccount'
        | 'supporterAccounts'
        | 'role'
        | 'priority'
        | 'weekNumber'
        | 'startDate'
        | 'endDate'
      >
    >
  ) => Task | null;
  dismissGroupLegacyEffort: (groupId: string) => void;
  duplicateTask: (id: string) => Task | undefined;
  updateTask: (id: string, updates: Partial<Task>, options?: { skipLog?: boolean }) => void;
  deleteTask: (id: string) => void;
  deleteTasks: (ids: string[]) => void;
  reorderTasksInMilestone: (milestoneId: string, taskIds: string[]) => void;
  
  submitTaskReport: (
    taskId: string,
    actualEffort: number,
    completionPercentage: number,
    status: TaskStatus,
    notes?: string,
    extraDates?: { startDate?: string; endDate?: string },
    reportingMemberAccount?: string
  ) => void;
  updateTaskNotes: (taskId: string, notes: string, options?: UpdateTaskNotesOptions) => void;
  
  canEditTask: (task: Task, user?: User | null) => boolean;
  canReportTask: (task: Task, user?: User | null) => boolean;
  canDeleteTask: (task: Task, user?: User | null) => boolean;
  
  simulatedTime: string;
  setSimulatedTime: (time: string) => void;
  resetSimulatedTime: () => void;
  
  weeklyAwards: WeeklyAwardSummary[];
  getWeeklyAwardsForWeek: (targetWeek: number, targetYear?: number) => WeeklyAwardSummary[];
  selectedWeek: number;
  setSelectedWeek: (week: number) => void;
  selectedYear: number;
  setSelectedYear: (year: number) => void;
  
  weeklyArchives: WeeklyHistoryArchive[];
  loadArchiveWeekSnapshot: (archiveId: string) => Promise<Task[]>;
  loadTaskAuditLogs: (taskId: string) => Promise<TaskActivityLog[]>;
  acquireTrashSubscription: () => () => void;
  memberAvatarProfiles: Map<string, MemberAvatarProfile>;
  finishWeekAndRollover: () => void;
  rollbackWeekArchive: (targetWeek: number, targetYear?: number) => void;
  transferTaskToNextWeek: (taskId: string, fromWeek: number, toWeek: number, year?: number) => void;
  undoTransferTaskToNextWeek: (taskId: string, backToWeek: number, year?: number) => void;
  adminUpdateTaskWeeklyHistory: (taskId: string, weekKey: string, updates: Partial<TaskWeeklyHistoryEntry>) => void;
  adminDeleteTaskWeeklyHistory: (taskId: string, weekKey: string) => void;
  releaseTasksOfDisabledUsers: (taskIds?: string[]) => number;

  // Task Trash (Soft-delete 30 days)
  deletedTasks: DeletedTaskRecord[];
  restoreDeletedTask: (taskId: string) => Promise<void>;
  restoreDeletedTasks: (taskIds: string[]) => Promise<void>;
  permanentlyDeleteTask: (taskId: string) => Promise<void>;
  emptyTrash: (taskIds?: string[]) => Promise<void>;
  
  resetToDefaultData: () => void;
  isFirebaseConnected: boolean;

  confirmDialog: (options: ConfirmDialogOptions) => void;
  hasUnreadNote: (task: Task) => boolean;
  markNoteAsRead: (taskId: string, notesContent?: string) => void;

  requestTaskAssignment: (taskId: string, memberAccount: string, targetWeek?: number) => void;
  approveTaskAssignment: (taskId: string) => void;
  rejectTaskAssignment: (taskId: string) => void;

  // Notification Center
  notifications: AppNotification[];
  unreadNotificationsCount: number;
  markNotificationAsRead: (id: string) => void;
  markAllNotificationsAsRead: () => void;
  requestNotificationPermission: () => Promise<void>;
  isPushEnabled: boolean;

  // Cross-Role Request Tickets System
  tickets: Ticket[];
  createTicket: (ticket: Omit<Ticket, 'id' | 'code' | 'createdAt' | 'comments'>) => Promise<Ticket>;
  updateTicket: (id: string, updates: Partial<Ticket>) => Promise<void>;
  deleteTicket: (id: string) => Promise<void>;
  assignTicket: (ticketId: string, assigneeAccount: string) => Promise<void>;
  resolveTicket: (ticketId: string, resolutionNote: string) => Promise<void>;
  closeTicket: (ticketId: string) => Promise<void>;
  reopenTicket: (ticketId: string) => Promise<void>;
  addTicketComment: (ticketId: string, content: string, attachments?: string[]) => Promise<void>;

  theme: 'light' | 'dark';
  toggleTheme: () => void;
  setTheme: (theme: 'light' | 'dark') => void;

  // AI & System Feature Permissions (Admin Exclusive Config)
  aiPermissions: AIPermissionsConfig | null;
  updateAIPermissions: (config: AIPermissionsConfig) => Promise<void>;
  isUserAllowedAI: (user?: User | null, feature?: 'assistant' | 'weeklyReport') => boolean;
  systemPermissions: SystemPermissionsMatrix | null;
  updateSystemPermissions: (matrix: SystemPermissionsMatrix) => Promise<void>;
  hasPermission: (featureKey: string, user?: User | null) => boolean;

  appVersion: string;
  broadcastSystemUpdate: (message?: string) => Promise<void>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const LOCAL_STORAGE_AUTH = 'gmm_task_auth_session_v2';
const LOCAL_STORAGE_TASKS_CACHE = 'saho_tasks_cache_backup_v2';
const LOCAL_STORAGE_DELETED_TASKS = 'saho_deleted_task_ids_v2';
const LOCAL_STORAGE_ROLES_CACHE = 'saho_roles_cache_v1';
const LOCAL_STORAGE_USERS_CACHE = 'saho_users_cache_v1';
const LOCAL_STORAGE_MILESTONES_CACHE = 'saho_milestones_cache_v1';

const getLocalRolesCache = (): RoleItem[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_ROLES_CACHE);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) return arr;
    }
  } catch (e) {
    console.warn('Failed to parse local roles cache', e);
  }
  return [];
};

const saveLocalRolesCache = (roleList: RoleItem[]) => {
  if (typeof window === 'undefined' || !Array.isArray(roleList)) return;
  try {
    localStorage.setItem(LOCAL_STORAGE_ROLES_CACHE, JSON.stringify(roleList));
  } catch (_) {}
};

const getLocalUsersCache = (): User[] => {
  if (typeof window === 'undefined') return [];
  try {
    // Only hydrate cached member directory when user already has an active session;
    // logged-out LoginScreen waits for live Firebase users for real password verification.
    if (!localStorage.getItem(LOCAL_STORAGE_AUTH)) return [];
    const raw = localStorage.getItem(LOCAL_STORAGE_USERS_CACHE);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) return arr;
    }
  } catch (e) {
    console.warn('Failed to parse local users cache', e);
  }
  return [];
};

const saveLocalUsersCache = (userList: User[]) => {
  if (typeof window === 'undefined' || !Array.isArray(userList)) return;
  try {
    // Security: never persist plaintext tempPassword or password hashes into localStorage cache
    const sanitized = userList.map((u) => {
      const { tempPassword: _omitTemp, password: rawPass, ...rest } = u;
      return {
        ...rest,
        password: rawPass && rawPass.trim() !== '' ? '__cached__' : '',
      };
    });
    localStorage.setItem(LOCAL_STORAGE_USERS_CACHE, JSON.stringify(sanitized));
  } catch (_) {}
};

const getLocalMilestonesCache = (): Milestone[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_MILESTONES_CACHE);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) return arr;
    }
  } catch (e) {
    console.warn('Failed to parse local milestones cache', e);
  }
  return [];
};

const saveLocalMilestonesCache = (msList: Milestone[]) => {
  if (typeof window === 'undefined' || !Array.isArray(msList)) return;
  try {
    localStorage.setItem(LOCAL_STORAGE_MILESTONES_CACHE, JSON.stringify(msList));
  } catch (_) {}
};

export const getLocalDeletedTaskIds = (): Set<string> => {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_DELETED_TASKS);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr);
    }
  } catch (e) {
    console.error('Failed to parse deleted task IDs', e);
  }
  return new Set();
};

export const addDeletedTaskId = (id: string) => {
  if (typeof window === 'undefined') return;
  try {
    const current = getLocalDeletedTaskIds();
    current.add(id);
    localStorage.setItem(LOCAL_STORAGE_DELETED_TASKS, JSON.stringify(Array.from(current)));
  } catch (e) {
    console.error('Failed to save deleted task ID', e);
  }
};

export const removeDeletedTaskIds = (ids: string[]) => {
  if (typeof window === 'undefined' || !ids || ids.length === 0) return;
  try {
    const current = getLocalDeletedTaskIds();
    ids.forEach((id) => current.delete(id));
    localStorage.setItem(LOCAL_STORAGE_DELETED_TASKS, JSON.stringify(Array.from(current)));
  } catch (e) {
    console.error('Failed to remove restored task IDs', e);
  }
};

export const getLocalTasksCache = (): Task[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_TASKS_CACHE);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length > 0) return arr;
    }
  } catch (e) {
    console.warn('Failed to parse local tasks cache', e);
  }
  return [];
};

const sanitizeTasksForLocalCache = (taskList: Task[], ultraLight: boolean = false): any[] => {
  return taskList.map((t) => {
    let cleanDesc = t.description || '';
    // Strip heavy base64 image strings from description in local cache to save localStorage MBs
    if (cleanDesc.includes('data:image/')) {
      cleanDesc = cleanDesc.replace(/data:image\/[a-zA-Z]+;base64,[^)"'\s]+/g, '[cached_image]');
    }
    if (ultraLight) {
      if (cleanDesc.length > 300) {
        cleanDesc = cleanDesc.substring(0, 300) + '...';
      }
      return {
        id: t.id,
        title: t.title,
        role: t.role,
        status: t.status,
        priority: t.priority,
        estimatedEffort: t.estimatedEffort,
        actualEffort: t.actualEffort,
        completionPercentage: t.completionPercentage,
        assigneeAccount: t.assigneeAccount,
        milestoneId: t.milestoneId,
        weekNumber: t.weekNumber,
        year: t.year,
        startDate: t.startDate,
        endDate: t.endDate,
        orderInMilestone: t.orderInMilestone,
        description: cleanDesc,
      };
    }
    if (cleanDesc.length > 3000) {
      cleanDesc = cleanDesc.substring(0, 3000) + '...';
    }
    return {
      ...t,
      description: cleanDesc,
      activityLogs: Array.isArray(t.activityLogs) ? t.activityLogs : undefined,
    };
  });
};

export const saveLocalTasksCache = (taskList: Task[]) => {
  if (typeof window === 'undefined' || !Array.isArray(taskList)) return;
  try {
    const sanitized = sanitizeTasksForLocalCache(taskList, false);
    localStorage.setItem(LOCAL_STORAGE_TASKS_CACHE, JSON.stringify(sanitized));
  } catch (err: any) {
    // Quota exceeded: clean legacy keys and save ultra-lightweight version
    try {
      const legacyKeys = ['saho_tasks_cache_backup_v1', 'saho_tasks_cache', 'gmm_task_auth_session_v1'];
      legacyKeys.forEach((k) => {
        try {
          localStorage.removeItem(k);
        } catch (_) {}
      });

      const ultraLight = sanitizeTasksForLocalCache(taskList, true);
      localStorage.setItem(LOCAL_STORAGE_TASKS_CACHE, JSON.stringify(ultraLight));
    } catch (innerErr) {
      // If still exceeded, clear the tasks cache key to preserve browser storage
      try {
        localStorage.removeItem(LOCAL_STORAGE_TASKS_CACHE);
      } catch (_) {}
      console.warn('LocalStorage quota exceeded for tasks cache backup, cleared to preserve storage.');
    }
  }
};

export const renumberMilestonesByRole = (rawMilestones: Milestone[]): { renumbered: Milestone[]; changed: boolean } => {
  let changed = false;
  const roleGroups: Record<string, Milestone[]> = {};

  // Group by role (default to Design if missing)
  rawMilestones.forEach((m) => {
    const roleKey = m.role && m.role !== 'ALL' ? m.role : 'Design';
    if (!roleGroups[roleKey]) roleGroups[roleKey] = [];
    roleGroups[roleKey].push(m);
  });

  const allRenumbered: Milestone[] = [];
  Object.keys(roleGroups).forEach((roleKey) => {
    const group = roleGroups[roleKey].sort((a, b) => (a.order || 0) - (b.order || 0));
    group.forEach((m, idx) => {
      const correctOrder = idx + 1;
      let newTitle = m.title;
      // If title starts with Milestone \d+: or Milestone \d+, update prefix to correctOrder
      const match = m.title.match(/^Milestone\s+(\d+)\s*(:\s*.*)?$/i);
      if (match) {
        const oldNum = parseInt(match[1], 10);
        const rest = match[2] ? match[2] : '';
        if (oldNum !== correctOrder) {
          newTitle = `Milestone ${correctOrder}${rest}`.trim();
        }
      }
      const roleAssigned = m.role && m.role !== 'ALL' ? m.role : (roleKey as Specialization);
      if (m.order !== correctOrder || m.title !== newTitle || m.role !== roleAssigned) {
        changed = true;
      }
      allRenumbered.push({
        ...m,
        order: correctOrder,
        title: newTitle,
        role: roleAssigned,
      });
    });
  });

  allRenumbered.sort((a, b) => {
    if (a.role !== b.role) return (a.role || '').localeCompare(b.role || '');
    return a.order - b.order;
  });

  return { renumbered: allRenumbered, changed };
};

/**
 * Re-synchronize parent task metrics (progress %, status, efforts, collaborators)
 * from its active subtasks within a tasks list array.
 */
export const syncParentTaskMetricsInList = (
  taskList: Task[],
  parentId: string,
  simulatedTime?: string
): { updatedList: Task[]; parentTaskUpdated: Task | null } => {
  if (!parentId || !parentId.trim()) return { updatedList: taskList, parentTaskUpdated: null };
  const parent = taskList.find((t) => t.id === parentId);
  if (!parent) {
    return { updatedList: taskList, parentTaskUpdated: null };
  }

  const subtasks = taskList.filter((t) => t.subtaskParentId === parentId);
  if (subtasks.length === 0 && !parent.isParentTask) {
    return { updatedList: taskList, parentTaskUpdated: null };
  }

  const metrics = calculateParentMetrics(parent, subtasks);

  const normW = parent.weekNumber
    ? normalizeWeekNumberForYear(parent.weekNumber, parent.year || 2026)
    : 0;
  const isCurrentWeekLocked = Boolean(
    normW && findWeeklyHistoryEntry(parent, normW, parent.year || 2026)
  );

  // Detect any legacy own effort that existed directly on this task before it became a Main task
  const rawActual = Number(parent.actualEffort) || 0;
  const rawMemberSum =
    parent.memberEfforts && typeof parent.memberEfforts === 'object'
      ? Math.round(
          Object.values(parent.memberEfforts).reduce((s, v) => s + (Number(v) || 0), 0) * 100
        ) / 100
      : 0;
  const prevLegacy = Number(parent.legacyParentEffort) || 0;
  const candidateLegacy = Math.max(prevLegacy, rawActual, rawMemberSum);
  const nextLegacyParentEffort =
    !parent.legacyEffortResolved && candidateLegacy > metrics.totalActualEffort
      ? Math.round(candidateLegacy * 100) / 100
      : undefined;

  const todayStr = getTodayDateOnlyString(simulatedTime);
  let nextStartDate = metrics.earliestStartDate || parent.startDate;
  let nextEndDate = metrics.latestEndDate || parent.endDate;
  if (metrics.status === 'In Progress' && !nextStartDate) {
    nextStartDate = todayStr;
  } else if (metrics.status === 'Done') {
    if (!nextStartDate) nextStartDate = todayStr;
    if (!nextEndDate) nextEndDate = todayStr;
  }

  const updatedParent: Task = {
    ...parent,
    isParentTask: true,
    isManualOverride: undefined,
    completionPercentage: metrics.completionPercentage,
    status: metrics.status,
    estimatedEffort: metrics.totalEstimatedEffort,
    actualEffort: isCurrentWeekLocked ? parent.actualEffort : metrics.totalActualEffort,
    memberEfforts:
      isCurrentWeekLocked
        ? parent.memberEfforts
        : Object.keys(metrics.memberEfforts).length > 0
        ? metrics.memberEfforts
        : undefined,
    legacyParentEffort: nextLegacyParentEffort,
    startDate: nextStartDate,
    endDate: nextEndDate,
    weeklyHistory: parent.weeklyHistory,
    supporterAccounts: metrics.collaboratorAccounts.length > 0 ? metrics.collaboratorAccounts : parent.supporterAccounts,
  };

  const nextList = taskList.map((t) => (t.id === parentId ? updatedParent : t));
  return { updatedList: nextList, parentTaskUpdated: updatedParent };
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [users, setUsers] = useState<User[]>(() => getLocalUsersCache());
  const [roles, setRoles] = useState<RoleItem[]>(() => getLocalRolesCache());
  const [resources, setResources] = useState<ProjectResource[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>(() => getLocalMilestonesCache());
  const [tasks, setTasks] = useState<Task[]>(() => getLocalTasksCache());
  const [weeklyArchives, setWeeklyArchives] = useState<WeeklyHistoryArchive[]>([]);
  const [deletedTasks, setDeletedTasks] = useState<DeletedTaskRecord[]>([]);
  const [authSession, setAuthSession] = useState<User | null>(null);
  const [isAuthHandoffInProgress, setIsAuthHandoffInProgress] = useState<boolean>(false);
  const [isFirebaseConnected, setIsFirebaseConnected] = useState<boolean>(false);
  const [confirmState, setConfirmState] = useState<ConfirmDialogOptions | null>(null);
  const hasRootSnapshotRef = useRef<boolean>(false);
  const hasConsolidatedClonesRef = useRef<boolean>(false);
  const healedSubtaskMilestoneIdsRef = useRef<Set<string>>(new Set());
  const purgedExpiredTrashRef = useRef<Set<string>>(new Set());
  const purgedExpiredNotifsRef = useRef<Set<string>>(new Set());
  const rolesRef = useRef<RoleItem[]>(roles);
  const milestonesRef = useRef<Milestone[]>(milestones);
  const weeklyArchivesRef = useRef<WeeklyHistoryArchive[]>(weeklyArchives);
  rolesRef.current = roles;
  milestonesRef.current = milestones;
  weeklyArchivesRef.current = weeklyArchives;
  const hasRunIntegrityShieldRef = useRef<boolean>(false);
  const localTasksSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDemandAuditLogsCacheRef = useRef<Map<string, TaskActivityLog[]>>(new Map());
  const [trashSubCount, setTrashSubCount] = useState<number>(0);

  const scheduleLocalTasksCacheSave = useCallback((taskList: Task[]) => {
    if (localTasksSaveTimerRef.current) clearTimeout(localTasksSaveTimerRef.current);
    localTasksSaveTimerRef.current = setTimeout(() => {
      localTasksSaveTimerRef.current = null;
      saveLocalTasksCache(taskList);
    }, 600);
  }, []);

  useEffect(() => {
    return () => {
      if (localTasksSaveTimerRef.current) {
        clearTimeout(localTasksSaveTimerRef.current);
        localTasksSaveTimerRef.current = null;
      }
    };
  }, []);

  const acquireTrashSubscription = useCallback(() => {
    setTrashSubCount((c) => c + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setTrashSubCount((c) => Math.max(0, c - 1));
    };
  }, []);

  const loadArchiveWeekSnapshot = useCallback(async (archiveId: string): Promise<Task[]> => {
    if (!archiveId) return [];
    try {
      const cached = await readCachedArchiveWeekSnapshot(DB_ROOT_NODE, archiveId);
      if (cached) return cached;
    } catch {}
    try {
      const snap = await get(ref(database, `${DB_ROOT_NODE}/weeklyArchives/${archiveId}/tasksSnapshot`));
      if (!snap.exists()) return [];
      const raw = snap.val();
      const list: Task[] = Array.isArray(raw)
        ? raw.filter(Boolean)
        : raw && typeof raw === 'object'
        ? (Object.values(raw).filter(Boolean) as Task[])
        : [];
      void writeCachedArchiveWeekSnapshotOnly(DB_ROOT_NODE, archiveId, list, 0);
      return list;
    } catch (err) {
      console.warn('Failed to load archive week snapshot:', archiveId, err);
      return [];
    }
  }, []);

  const loadTaskAuditLogs = useCallback(async (taskId: string): Promise<TaskActivityLog[]> => {
    if (!taskId) return [];
    const cached = onDemandAuditLogsCacheRef.current.get(taskId);
    if (cached) {
      onDemandAuditLogsCacheRef.current.delete(taskId);
      onDemandAuditLogsCacheRef.current.set(taskId, cached);
      return cached;
    }
    try {
      const snap = await get(ref(database, `${DB_ROOT_NODE}/taskAuditLogs/${taskId}`));
      const entries = snap.exists() ? normalizeActivityLogsList(snap.val()) : [];
      entries.forEach((entry) => {
        syncedAuditLogKeysRef.current.add(`${taskId}::${toSafeActivityLogKey(entry)}`);
      });
      const merged = mergeTaskActivityLogs(entries, taskAuditVaultRef.current[taskId]);
      // Bounded LRU cache (max 24 opened tasks) so audit history never bloats RAM
      const MAX_AUDIT_CACHE = 24;
      onDemandAuditLogsCacheRef.current.set(taskId, merged);
      taskAuditVaultRef.current[taskId] = merged;
      while (onDemandAuditLogsCacheRef.current.size > MAX_AUDIT_CACHE) {
        const oldestKey = onDemandAuditLogsCacheRef.current.keys().next().value;
        if (!oldestKey) break;
        onDemandAuditLogsCacheRef.current.delete(oldestKey);
        delete taskAuditVaultRef.current[oldestKey];
      }
      return merged;
    } catch (err) {
      console.warn('Failed to load task audit logs:', taskId, err);
      return taskAuditVaultRef.current[taskId] || [];
    }
  }, []);

  // Lazy-subscribe to `deletedTasks` ONLY while TrashView is mounted; release RAM immediately on leave
  useEffect(() => {
    if (trashSubCount <= 0) {
      setDeletedTasks([]);
      return;
    }
    const trashRef = ref(database, `${DB_ROOT_NODE}/deletedTasks`);
    const unsub = onValue(
      trashRef,
      (snap) => {
        const remoteDeletedTasks: Record<string, any> = snap.exists() ? snap.val() || {} : {};
        const localDeletedSet = getLocalDeletedTaskIds();
        const retentionMs = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
        const nowMs = Date.now();
        const expiredPurgeUpdates: Record<string, null> = {};
        const activeTrashRecords: DeletedTaskRecord[] = [];

        Object.entries(remoteDeletedTasks).forEach(([id, rawRec]) => {
          if (!rawRec || typeof rawRec !== 'object') return;
          const deletedMs = rawRec.deletedAt ? new Date(rawRec.deletedAt).getTime() : 0;
          const isExpired =
            deletedMs > 0 && !Number.isNaN(deletedMs) && nowMs - deletedMs >= retentionMs;

          if (isExpired) {
            if (!purgedExpiredTrashRef.current.has(id)) {
              purgedExpiredTrashRef.current.add(id);
              expiredPurgeUpdates[`${DB_ROOT_NODE}/deletedTasks/${id}`] = null;
            }
            localDeletedSet.delete(id);
            return;
          }

          localDeletedSet.add(id);
          if (rawRec.taskSnapshot && typeof rawRec.taskSnapshot === 'object') {
            activeTrashRecords.push({
              id: rawRec.id || id,
              deletedAt: rawRec.deletedAt || new Date().toISOString(),
              deletedBy: rawRec.deletedBy || 'user',
              deletedByName: rawRec.deletedByName,
              expiresAt:
                rawRec.expiresAt ||
                new Date((deletedMs || nowMs) + retentionMs).toISOString(),
              taskSnapshot: rawRec.taskSnapshot as Task,
            });
          }
        });

        if (Object.keys(expiredPurgeUpdates).length > 0) {
          update(ref(database), expiredPurgeUpdates).catch((err) =>
            console.warn('Auto-purge expired trash entries failed:', err)
          );
        }

        activeTrashRecords.sort(
          (a, b) => new Date(b.deletedAt).getTime() - new Date(a.deletedAt).getTime()
        );
        setDeletedTasks(activeTrashRecords);

        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(
              LOCAL_STORAGE_DELETED_TASKS,
              JSON.stringify(Array.from(localDeletedSet))
            );
          } catch (_) {}
        }
      },
      (err) => {
        console.warn('Trash listener warning:', err);
      }
    );
    return () => {
      unsub();
    };
  }, [trashSubCount]);

  // Cross-Role Request Tickets State
  const [tickets, setTickets] = useState<Ticket[]>([]);

  // Notification Center State
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [isPushEnabled, setIsPushEnabled] = useState(false);

  // AI Feature Permissions State
  const [aiPermissions, setAiPermissions] = useState<AIPermissionsConfig | null>(null);
  const [systemPermissions, setSystemPermissions] = useState<SystemPermissionsMatrix | null>(null);

  // Theme Management (Default: light, persisted in localStorage)
  const [theme, setThemeState] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const savedTheme = localStorage.getItem('saho_theme') as 'light' | 'dark' | null;
      if (savedTheme === 'dark' || savedTheme === 'light') {
        setThemeState(savedTheme);
        if (savedTheme === 'dark') {
          document.documentElement.classList.add('dark');
        } else {
          document.documentElement.classList.remove('dark');
        }
      } else {
        setThemeState('light');
        document.documentElement.classList.remove('dark');
      }
    } catch (e) {
      console.error('Failed to load theme preference', e);
    }
  }, []);

  const setTheme = (newTheme: 'light' | 'dark') => {
    setThemeState(newTheme);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('saho_theme', newTheme);
        if (newTheme === 'dark') {
          document.documentElement.classList.add('dark');
        } else {
          document.documentElement.classList.remove('dark');
        }
      } catch (e) {
        console.error('Failed to save theme preference', e);
      }
    }
  };

  const toggleTheme = () => {
    setTheme(theme === 'light' ? 'dark' : 'light');
  };

  const confirmDialog = (options: ConfirmDialogOptions) => {
    setConfirmState(options);
  };
  const closeConfirm = () => {
    setConfirmState(null);
  };

  // Read notes tracking for unread indicator (compact fingerprint + Firebase RTDB sync across tabs/devices)
  const [readNotesMap, setReadNotesMap] = useState<Record<string, string>>({});

  // Load local read notes + subscribe to Firebase RTDB + listen to cross-tab storage changes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const account = authSession?.account;
    setReadNotesMap(loadLocalReadNotesMap(account));

    const unsubscribeFirebase = subscribeReadNotesFromFirebase(account, (mergedMap) => {
      setReadNotesMap(mergedMap);
    });

    const storageKey = getReadNotesStorageKey(account);
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === storageKey) {
        setReadNotesMap(loadLocalReadNotesMap(account));
      }
    };
    window.addEventListener('storage', handleStorageChange);

    return () => {
      unsubscribeFirebase();
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [authSession?.account]);

  const markNoteAsRead = useCallback(
    (taskId: string, notesContent?: string) => {
      const task = tasks.find((t) => t.id === taskId);
      const rawContent = notesContent !== undefined ? notesContent : (task?.notes || '');
      const fp = computeNotesFingerprint(rawContent);
      if (!fp) return;

      const safeTaskKey = sanitizeReadNotesTaskKey(taskId);
      const safeParentKey = task?.parentTaskId ? sanitizeReadNotesTaskKey(task.parentTaskId) : null;
      if (!safeTaskKey) return;

      const entriesToSync: Record<string, string> = { [safeTaskKey]: fp };
      if (safeParentKey) {
        entriesToSync[safeParentKey] = fp;
      }

      setReadNotesMap((prev) => {
        const alreadySynced =
          prev[safeTaskKey] === fp && (!safeParentKey || prev[safeParentKey] === fp);
        if (alreadySynced) {
          return prev;
        }
        // Merge with latest localStorage so two open tabs never overwrite each other's read states
        const latestLocal = loadLocalReadNotesMap(authSession?.account);
        const updated = { ...latestLocal, ...prev, ...entriesToSync };
        saveLocalReadNotesMap(authSession?.account, updated);
        syncReadNotesEntriesToFirebase(authSession?.account, entriesToSync);
        return updated;
      });
    },
    [tasks, authSession?.account]
  );

  const hasUnreadNote = useCallback(
    (task: Task): boolean => {
      return evaluateTaskHasUnreadNote(task, readNotesMap, authSession);
    },
    [readNotesMap, authSession]
  );

  const [simulatedTime, setSimulatedTimeState] = useState<string>(
    formatToLocalISOString(new Date())
  );
  const isManualSimulatedTimeRef = useRef<boolean>(false);
  const simulatedTimeRef = useRef<string>(simulatedTime);
  simulatedTimeRef.current = simulatedTime;
  // Keep `simulatedTime` synced with the real browser clock every 30s (and on tab focus)
  // whenever Admin is NOT manually using Time Simulator — 100% client-side, 0 Vercel cost,
  // preventing stale 12:00 CN / 22:00 CN / midnight transitions on long-open tabs.
  useEffect(() => {
    const syncRealClock = () => {
      if (isManualSimulatedTimeRef.current) return;
      if (typeof document !== 'undefined' && document.hidden) return;
      const nowStr = formatToLocalISOString(new Date());
      if (simulatedTimeRef.current !== nowStr) {
        simulatedTimeRef.current = nowStr;
        setSimulatedTimeState(nowStr);
      }
    };
    const timer = setInterval(syncRealClock, 30_000);
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        syncRealClock();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    return () => {
      clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, []);
  // Immutable in-memory + Firebase append-only vault (`taskAuditLogs/{taskId}/{logKey}`)
  // so concurrent client writes or rollbacks can never overwrite or lose update logs.
  const taskAuditVaultRef = useRef<Record<string, TaskActivityLog[]>>({});
  const syncedAuditLogKeysRef = useRef<Set<string>>(new Set());

  const resolveActiveOperationalWeek = (
    archives: WeeklyHistoryArchive[],
    baseDate: Date = new Date()
  ): { week: number; year: number } => {
    const { week: calWeek, year } = getCurrentISOWeekAndYear(baseDate);
    let activeWeek = calWeek;
    for (let i = 0; i < 12; i++) {
      const isArchived = archives.some(
        (a) => a.weekNumber === activeWeek && (a.year || year) === year
      );
      if (!isArchived) break;
      activeWeek += 1;
    }
    return { week: activeWeek, year };
  };

  const initialWeekYear = getCurrentISOWeekAndYear();
  const [selectedWeek, setSelectedWeek] = useState<number>(initialWeekYear.week);
  const [selectedYear, setSelectedYear] = useState<number>(initialWeekYear.year);

  useEffect(() => {
    let savedUser: User | null = null;
    try {
      const savedSession = localStorage.getItem(LOCAL_STORAGE_AUTH);
      if (savedSession) {
        savedUser = JSON.parse(savedSession);
        setAuthSession(savedUser);
      }
    } catch (e) {
      console.error('Failed to load auth session', e);
    }

    if (typeof window === 'undefined') return;
    const host = window.location.hostname.toLowerCase();
    const CANONICAL_ORIGIN = 'https://www.sahotask.site';

    // 1. Legacy domain (`gmm-task.vercel.app` or apex `sahotask.site`) -> Secure One-Time Handoff to `www.sahotask.site`
    if (host === 'gmm-task.vercel.app' || host === 'sahotask.site') {
      setIsAuthHandoffInProgress(true);
      const targetUrl = new URL(
        window.location.pathname + window.location.search,
        CANONICAL_ORIGIN
      );
      const existingHash = window.location.hash ? window.location.hash.replace(/^#/, '') : '';

      (async () => {
        try {
          if (savedUser?.id && savedUser?.account && savedUser?.password) {
            const legacyPinned = getPinnedResourceIds(savedUser.account);
            const legacyCustomLinks = getCustomQuickLinks(savedUser.account);
            const res = await fetch('/api/auth/handoff', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'issue',
                userId: savedUser.id,
                account: savedUser.account,
                password: savedUser.password,
                quickResources:
                  legacyPinned.length > 0 || legacyCustomLinks.length > 0
                    ? {
                        pinnedIds: legacyPinned,
                        customLinks: legacyCustomLinks,
                      }
                    : undefined,
              }),
            });
            if (res.ok) {
              const data = await res.json();
              if (data?.success && data?.token) {
                const hashParams = new URLSearchParams(existingHash);
                hashParams.set('auth_handoff', data.token);
                targetUrl.hash = hashParams.toString();
              }
            }
          }
        } catch (err) {
          console.warn('[Auth Handoff] Issue failed, redirecting cleanly:', err);
        } finally {
          window.location.replace(targetUrl.toString());
        }
      })();
      return;
    }

    // 2. Canonical domain (`www.sahotask.site`) receiving `#auth_handoff=<one-time-token>`
    const rawHash = window.location.hash ? window.location.hash.replace(/^#/, '') : '';
    if (rawHash) {
      const hashParams = new URLSearchParams(rawHash);
      const handoffToken = hashParams.get('auth_handoff');
      if (handoffToken) {
        // Immediately scrub the one-time token from the browser URL bar & history
        hashParams.delete('auth_handoff');
        const remainingHash = hashParams.toString();
        const cleanUrl =
          window.location.pathname +
          window.location.search +
          (remainingHash ? `#${remainingHash}` : '');
        try {
          nativeReplaceHistoryUrl(cleanUrl);
        } catch {
          // ignore
        }

        setIsAuthHandoffInProgress(true);
        (async () => {
          try {
            const res = await fetch('/api/auth/handoff', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'consume', token: handoffToken }),
            });
            const data = await res.json().catch(() => null);
            if (res.ok && data?.success && data?.user) {
              // Always merge quick resources carried over from legacy domain (even if user already logged in on new domain)
              let syncedQuickTotal = 0;
              if (data.quickResources) {
                const merged = mergeQuickResourcesIntoLocal(
                  data.user.account,
                  data.quickResources,
                  { syncToFirebase: true }
                );
                syncedQuickTotal = merged.pinnedCount + merged.customCount;
              }
              // Preserve an existing active session on the new domain if user already logged in there
              if (!savedUser) {
                localStorage.setItem(LOCAL_STORAGE_AUTH, JSON.stringify(data.user));
                setAuthSession(data.user);
                sahoToast.success(
                  `Chào mừng @${data.user.account} đã chuyển sang www.sahotask.site!`
                );
              } else if (syncedQuickTotal > 0) {
                sahoToast.success(
                  `Đã đồng bộ ${syncedQuickTotal} Quick Resource từ domain cũ!`
                );
              }
            }
          } catch (err) {
            console.warn('[Auth Handoff] Consume failed:', err);
          } finally {
            setIsAuthHandoffInProgress(false);
          }
        })();
      }
    }
  }, []);

  // Subscribe to Firebase Realtime Database
  useEffect(() => {
    let isCancelled = false;

    // Fast-path bootstrap (~28 KB total) so roles, users, and milestones hydrate in ~200ms
    // instead of waiting for the full multi-MB root snapshot (tasks + weeklyArchives + notifications).
    Promise.all([
      get(ref(database, `${DB_ROOT_NODE}/roles`)).catch(() => null),
      get(ref(database, `${DB_ROOT_NODE}/users`)).catch(() => null),
      get(ref(database, `${DB_ROOT_NODE}/milestones`)).catch(() => null),
    ]).then(([rolesSnap, usersSnap, milestonesSnap]) => {
      if (isCancelled || hasRootSnapshotRef.current) return;

      if (rolesSnap && rolesSnap.exists()) {
        const roleList = Object.values(rolesSnap.val() || {}) as RoleItem[];
        const activeRoles = roleList.sort((a, b) => (a.order || 0) - (b.order || 0));
        setRoles(activeRoles);
        saveLocalRolesCache(activeRoles);
      }

      if (usersSnap && usersSnap.exists()) {
        const userList = Object.values(usersSnap.val() || {}) as User[];
        const formattedUsers = userList.map((u: any) => ({
          ...u,
          specializations: Array.isArray(u.specializations)
            ? u.specializations
            : u.specialization
            ? [u.specialization]
            : [],
        }));
        setUsers(formattedUsers);
        saveLocalUsersCache(formattedUsers);
      }

      if (milestonesSnap && milestonesSnap.exists()) {
        const milestoneList = Object.values(milestonesSnap.val() || {}) as Milestone[];
        const { renumbered } = renumberMilestonesByRole(milestoneList);
        setMilestones(renumbered);
        saveLocalMilestonesCache(renumbered);
      }
    });

    try {
      // Independent per-branch listeners (NO retained raw `branchData` closure copy, NO boot `deletedTasks`,
      // NO boot `taskAuditLogs`, and `weeklyArchives` stores ONLY lite metadata in RAM while full per-week
      // snapshots live in split IndexedDB entries loaded strictly on demand).
      const receivedCore = new Set<string>();
      let hasCheckedSeed = false;
      let coreUsersPresent = false;
      let coreTasksPresent = false;
      let coreMilestonesPresent = false;
      let pendingInitialRawTasks: Record<string, any> | null = null;
      let activeArchivesRequestId = 0;

      const markFirebaseReadyIfCoreLoaded = () => {
        if (
          receivedCore.has('users') &&
          receivedCore.has('roles') &&
          receivedCore.has('milestones') &&
          receivedCore.has('tasks')
        ) {
          if (!hasCheckedSeed) {
            hasCheckedSeed = true;
            if (!coreUsersPresent && !coreTasksPresent && !coreMilestonesPresent) {
              seedFirebaseMockData();
              return;
            }
          }
          hasRootSnapshotRef.current = true;
          setIsFirebaseConnected(true);
        }
      };

      const applyTasksBranch = (rawTasksVal: Record<string, any> | null) => {
        const activeMilestones = milestonesRef.current;
        const activeRoles = rolesRef.current;
        const archivesMeta = weeklyArchivesRef.current;

        const rawRemoteTasks: Task[] = rawTasksVal ? (Object.values(rawTasksVal) as Task[]) : [];
        const formattedRemoteTasks: Task[] = rawRemoteTasks.map((t: any) => {
          const weekNo =
            typeof t.weekNumber === 'number' && t.weekNumber <= 53 && (!t.year || t.year === 2026)
              ? t.weekNumber + 55
              : t.weekNumber;

          const pct = typeof t.completionPercentage === 'number' ? t.completionPercentage : 0;
          let taskStatus: TaskStatus = t.status || 'To do';
          if (pct >= 100) {
            if (taskStatus !== 'Done') taskStatus = 'Done';
          } else if (pct > 0) {
            if (taskStatus === 'To do') taskStatus = 'In Progress';
          } else if (pct === 0) {
            if (taskStatus === 'Done') taskStatus = 'To do';
          }

          const rawLogs = normalizeActivityLogsList(t.activityLogs);
          const cachedVault = taskAuditVaultRef.current[t.id];
          const finalLogs = cachedVault ? mergeTaskActivityLogs(rawLogs, cachedVault) : rawLogs;

          return {
            ...t,
            weekNumber: weekNo,
            status: taskStatus,
            completionPercentage: pct,
            activityLogs: finalLogs,
          };
        });

        // One-time anti-data-loss shield per session (without pinning localStorage JSON on every task edit).
        // Because `deletedTasks` is lazy-loaded, verify deletion tombstone on server before restoring.
        let localCachedCount = 0;
        if (!hasRunIntegrityShieldRef.current) {
          hasRunIntegrityShieldRef.current = true;
          const localCached = getLocalTasksCache();
          localCachedCount = localCached.length;
          if (localCached.length > 0) {
            const localDeletedSet = getLocalDeletedTaskIds();
            const remoteIds = new Set(formattedRemoteTasks.map((t) => t.id));
            localCached.forEach((cachedTask) => {
              if (!remoteIds.has(cachedTask.id) && !localDeletedSet.has(cachedTask.id)) {
                void get(ref(database, `${DB_ROOT_NODE}/deletedTasks/${cachedTask.id}`))
                  .then((snap) => {
                    if (isCancelled) return;
                    if (snap.exists()) {
                      addDeletedTaskId(cachedTask.id);
                    } else {
                      console.warn(
                        `🛡️ [DATA INTEGRITY SHIELD] Task "${cachedTask.title}" (${cachedTask.id}) was missing from database without deletion record. Auto-restoring to Firebase...`
                      );
                      set(
                        ref(database, `${DB_ROOT_NODE}/tasks/${cachedTask.id}`),
                        sanitizeForFirebase(cachedTask)
                      ).catch(console.error);
                    }
                  })
                  .catch(() => {});
              }
            });
          }
        }

        if (formattedRemoteTasks.length > 0) {
          const { enrichedTasks } = enrichTasksWithHierarchicalCodes(
            formattedRemoteTasks,
            activeMilestones,
            activeRoles
          );

          const normalizedTasks = enrichedTasks.map((t) => {
            const safeTitle = ensureTaskTitlePrefix(t.title, t.role, activeRoles);
            return safeTitle !== t.title ? { ...t, title: safeTitle } : t;
          });

          const {
            consolidatedTasks,
            removedCloneIds,
            updatedParentTasks,
            remappedSubtasks,
          } = consolidateMultiWeekTaskClones(normalizedTasks, archivesMeta);

          if (
            !hasConsolidatedClonesRef.current &&
            (removedCloneIds.length > 0 || updatedParentTasks.length > 0 || remappedSubtasks.length > 0)
          ) {
            hasConsolidatedClonesRef.current = true;
            const toPersistMap = new Map<string, Task>();
            updatedParentTasks.forEach((pt) => toPersistMap.set(pt.id, pt));
            remappedSubtasks.forEach((st) => toPersistMap.set(st.id, st));
            toPersistMap.forEach((item) => {
              saveTaskToFirebase(item).catch(console.error);
            });
            if (removedCloneIds.length > 0) {
              deleteMultipleTasksFromFirebase(removedCloneIds, 'system-consolidation').catch(console.error);
            }
          }

          const taskByIdMap = new Map<string, Task>();
          const subtasksByParent = new Map<string, Task[]>();
          consolidatedTasks.forEach((t) => {
            taskByIdMap.set(t.id, t);
            if (t.subtaskParentId) {
              const list = subtasksByParent.get(t.subtaskParentId) || [];
              list.push(t);
              subtasksByParent.set(t.subtaskParentId, list);
            }
          });
          const todayStr = getTodayDateOnlyString(simulatedTimeRef.current);
          const subtasksMilestoneToHeal: Task[] = [];
          const reconciledTasks = consolidatedTasks.map((t) => {
            if (t.subtaskParentId) {
              const parentTask = taskByIdMap.get(t.subtaskParentId);
              if (parentTask) {
                const parentMsId = parentTask.milestoneId || '';
                const childMsId = t.milestoneId || '';
                if (parentMsId !== childMsId) {
                  const healedChild: Task = { ...t, milestoneId: parentMsId };
                  if (!healedSubtaskMilestoneIdsRef.current.has(t.id)) {
                    healedSubtaskMilestoneIdsRef.current.add(t.id);
                    subtasksMilestoneToHeal.push(healedChild);
                  }
                  return healedChild;
                }
              }
            }

            const subtasks = subtasksByParent.get(t.id) || [];
            const isGroupTask = Boolean(t.isParentTask) || subtasks.length > 0;
            if (!isGroupTask) return t;
            const metrics = calculateParentMetrics({ ...t, isParentTask: true }, subtasks);
            const normW = t.weekNumber ? normalizeWeekNumberForYear(t.weekNumber, t.year || 2026) : 0;
            const isCurrentWeekLocked = Boolean(
              normW && findWeeklyHistoryEntry(t, normW, t.year || 2026)
            );

            const rawActual = Number(t.actualEffort) || 0;
            const rawMemberSum =
              t.memberEfforts && typeof t.memberEfforts === 'object'
                ? Math.round(
                    Object.values(t.memberEfforts).reduce((s, v) => s + (Number(v) || 0), 0) * 100
                  ) / 100
                : 0;
            const prevLegacy = Number(t.legacyParentEffort) || 0;
            const candidateLegacy = Math.max(prevLegacy, rawActual, rawMemberSum);
            const legacyParentEffort =
              !t.legacyEffortResolved && candidateLegacy > metrics.totalActualEffort
                ? Math.round(candidateLegacy * 100) / 100
                : undefined;

            let nextStartDate = metrics.earliestStartDate || t.startDate;
            let nextEndDate = metrics.latestEndDate || t.endDate;
            if (metrics.status === 'In Progress' && !nextStartDate) nextStartDate = todayStr;
            else if (metrics.status === 'Done') {
              if (!nextStartDate) nextStartDate = todayStr;
              if (!nextEndDate) nextEndDate = todayStr;
            }
            return {
              ...t,
              isParentTask: true,
              isManualOverride: undefined,
              completionPercentage: metrics.completionPercentage,
              status: metrics.status,
              estimatedEffort: metrics.totalEstimatedEffort,
              actualEffort: isCurrentWeekLocked ? t.actualEffort : metrics.totalActualEffort,
              memberEfforts: isCurrentWeekLocked
                ? t.memberEfforts
                : Object.keys(metrics.memberEfforts).length > 0
                ? metrics.memberEfforts
                : undefined,
              legacyParentEffort,
              startDate: nextStartDate,
              endDate: nextEndDate,
              weeklyHistory: t.weeklyHistory,
              supporterAccounts:
                metrics.collaboratorAccounts.length > 0 ? metrics.collaboratorAccounts : t.supporterAccounts,
            };
          });
          if (subtasksMilestoneToHeal.length > 0) {
            subtasksMilestoneToHeal.forEach((st) => {
              saveTaskToFirebase(st).catch(console.error);
            });
          }

          setTasks(reconciledTasks);
          scheduleLocalTasksCacheSave(reconciledTasks);
        } else if (rawRemoteTasks.length === 0 && localCachedCount === 0) {
          setTasks([]);
        }
      };

      const flushPendingInitialTasks = () => {
        if (
          pendingInitialRawTasks !== null &&
          receivedCore.has('roles') &&
          receivedCore.has('milestones')
        ) {
          const raw = pendingInitialRawTasks;
          pendingInitialRawTasks = null;
          applyTasksBranch(raw);
        }
      };

      const unsubs: Array<() => void> = [];

      unsubs.push(
        onValue(
          ref(database, `${DB_ROOT_NODE}/users`),
          (snap) => {
            if (isCancelled) return;
            const val = snap.exists() ? snap.val() : null;
            coreUsersPresent = Boolean(val);
            receivedCore.add('users');
            if (val) {
              const userList = Object.values(val) as User[];
              const formattedUsers = userList.map((u: any) => ({
                ...u,
                specializations: Array.isArray(u.specializations)
                  ? u.specializations
                  : u.specialization
                  ? [u.specialization]
                  : [],
              }));
              setUsers(formattedUsers);
              saveLocalUsersCache(formattedUsers);
            }
            markFirebaseReadyIfCoreLoaded();
          },
          (error) => console.warn('Firebase branch listener warning (users):', error)
        )
      );

      unsubs.push(
        onValue(
          ref(database, `${DB_ROOT_NODE}/roles`),
          (snap) => {
            if (isCancelled) return;
            const val = snap.exists() ? snap.val() : null;
            receivedCore.add('roles');
            if (val) {
              const roleList = Object.values(val) as RoleItem[];
              const activeRoles = roleList.sort((a, b) => (a.order || 0) - (b.order || 0));
              rolesRef.current = activeRoles;
              setRoles(activeRoles);
              saveLocalRolesCache(activeRoles);
            } else {
              rolesRef.current = [];
              setRoles([]);
              saveLocalRolesCache([]);
            }
            flushPendingInitialTasks();
            markFirebaseReadyIfCoreLoaded();
          },
          (error) => console.warn('Firebase branch listener warning (roles):', error)
        )
      );

      unsubs.push(
        onValue(
          ref(database, `${DB_ROOT_NODE}/milestones`),
          (snap) => {
            if (isCancelled) return;
            const val = snap.exists() ? snap.val() : null;
            coreMilestonesPresent = Boolean(val);
            receivedCore.add('milestones');
            if (val) {
              const milestoneList = Object.values(val) as Milestone[];
              const { renumbered, changed } = renumberMilestonesByRole(milestoneList);
              milestonesRef.current = renumbered;
              setMilestones(renumbered);
              saveLocalMilestonesCache(renumbered);
              if (changed) {
                syncMilestonesToFirebase(renumbered);
              }
            } else {
              milestonesRef.current = [];
              setMilestones([]);
              saveLocalMilestonesCache([]);
            }
            flushPendingInitialTasks();
            markFirebaseReadyIfCoreLoaded();
          },
          (error) => console.warn('Firebase branch listener warning (milestones):', error)
        )
      );

      unsubs.push(
        onValue(
          ref(database, `${DB_ROOT_NODE}/tasks`),
          (snap) => {
            if (isCancelled) return;
            const val = snap.exists() ? (snap.val() as Record<string, any>) : null;
            coreTasksPresent = Boolean(val);
            receivedCore.add('tasks');
            if (!receivedCore.has('roles') || !receivedCore.has('milestones')) {
              pendingInitialRawTasks = val || {};
            } else {
              pendingInitialRawTasks = null;
              applyTasksBranch(val);
            }
            markFirebaseReadyIfCoreLoaded();
          },
          (error) => console.warn('Firebase branch listener warning (tasks):', error)
        )
      );

      unsubs.push(
        onValue(
          ref(database, `${DB_ROOT_NODE}/resources`),
          (snap) => {
            if (isCancelled) return;
            const val = snap.exists() ? snap.val() : null;
            if (val) {
              const resList = Object.values(val) as ProjectResource[];
              setResources(resList.sort((a, b) => (a.order || 0) - (b.order || 0)));
            } else {
              const resObj: Record<string, any> = {};
              INITIAL_PROJECT_RESOURCES.forEach((r) => {
                resObj[r.id] = r;
              });
              set(ref(database, `${DB_ROOT_NODE}/resources`), resObj).catch(console.error);
              setResources(INITIAL_PROJECT_RESOURCES as ProjectResource[]);
            }
          },
          (error) => console.warn('Firebase branch listener warning (resources):', error)
        )
      );

      unsubs.push(
        onValue(
          ref(database, `${DB_ROOT_NODE}/tickets`),
          (snap) => {
            if (isCancelled) return;
            const val = snap.exists() ? snap.val() : null;
            if (val) {
              const ticketList = Object.values(val) as Ticket[];
              const formattedTickets = ticketList.map((t: any) => ({
                ...t,
                attachments: Array.isArray(t.attachments)
                  ? t.attachments
                  : t.attachments && typeof t.attachments === 'object'
                  ? Object.values(t.attachments)
                  : [],
                comments: Array.isArray(t.comments)
                  ? t.comments
                  : t.comments && typeof t.comments === 'object'
                  ? Object.values(t.comments)
                  : [],
                activityLogs: Array.isArray(t.activityLogs)
                  ? t.activityLogs
                  : t.activityLogs && typeof t.activityLogs === 'object'
                  ? Object.values(t.activityLogs)
                  : [],
              }));
              setTickets(
                formattedTickets.sort(
                  (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
                )
              );
            } else {
              setTickets([]);
            }
          },
          (error) => console.warn('Firebase branch listener warning (tickets):', error)
        )
      );

      unsubs.push(
        onValue(
          ref(database, `${DB_ROOT_NODE}/aiPermissions`),
          (snap) => {
            if (isCancelled) return;
            if (snap.exists()) {
              setAiPermissions(snap.val());
            } else {
              setAiPermissions({
                allowedAccounts: DEFAULT_AI_ALLOWED_ACCOUNTS,
                updatedAt: Date.now(),
              });
            }
          },
          (error) => console.warn('Firebase branch listener warning (aiPermissions):', error)
        )
      );

      unsubs.push(
        onValue(
          ref(database, `${DB_ROOT_NODE}/systemPermissions`),
          (snap) => {
            if (isCancelled) return;
            if (snap.exists()) {
              setSystemPermissions(snap.val());
            } else {
              setSystemPermissions(getDefaultPermissionsMatrix());
            }
          },
          (error) => console.warn('Firebase branch listener warning (systemPermissions):', error)
        )
      );

      // Listen ONLY to the 13-byte `meta/weeklyArchivesVersion` stamp.
      // Store ONLY lite metadata (~5 KB/week) in React state; full per-week `tasksSnapshot`
      // entries live split inside IndexedDB and are fetched strictly on demand in WorkHistoryView!
      const applyArchivesMetaAndWeek = (archivesMeta: WeeklyHistoryArchive[]) => {
        weeklyArchivesRef.current = archivesMeta;
        setWeeklyArchives(archivesMeta);
        const activeBaseDate = isManualSimulatedTimeRef.current
          ? new Date(simulatedTimeRef.current)
          : new Date();
        const resolvedWeekYear = resolveActiveOperationalWeek(
          archivesMeta,
          Number.isNaN(activeBaseDate.getTime()) ? new Date() : activeBaseDate
        );
        setSelectedWeek(resolvedWeekYear.week);
        setSelectedYear(resolvedWeekYear.year);
      };

      const unsubArchiveVersion = onValue(
        ref(database, `${DB_ROOT_NODE}/meta/weeklyArchivesVersion`),
        async (verSnap) => {
          const reqId = ++activeArchivesRequestId;
          const rawVer = verSnap.exists() ? Number(verSnap.val()) : 0;
          const remoteVersion = Number.isFinite(rawVer) && rawVer > 0 ? rawVer : 0;

          try {
            const cachedMeta = await readCachedWeeklyArchivesMeta(DB_ROOT_NODE);
            if (isCancelled || reqId !== activeArchivesRequestId) return;

            if (remoteVersion > 0 && cachedMeta && cachedMeta.version === remoteVersion) {
              applyArchivesMetaAndWeek(cachedMeta.archivesMeta);
              return;
            }

            const archSnap = await get(ref(database, `${DB_ROOT_NODE}/weeklyArchives`));
            if (isCancelled || reqId !== activeArchivesRequestId) return;

            const rawArchives = archSnap.exists() ? archSnap.val() : null;
            const archivesList = rawArchives
              ? (Object.values(rawArchives) as WeeklyHistoryArchive[])
              : [];
            const uniqueMap = new Map<string, WeeklyHistoryArchive>();
            archivesList.forEach((a) => {
              const key = `${a.weekNumber}_${a.year || 2026}`;
              const existing = uniqueMap.get(key);
              if (
                !existing ||
                (a.archivedAt &&
                  existing.archivedAt &&
                  new Date(a.archivedAt).getTime() > new Date(existing.archivedAt).getTime())
              ) {
                uniqueMap.set(key, a);
              }
            });
            const deduplicated = Array.from(uniqueMap.values()).sort(
              (a, b) => a.weekNumber - b.weekNumber
            );

            const nextVersion = remoteVersion > 0 ? remoteVersion : Date.now();
            let finalVersion = nextVersion;
            let archivesMeta: WeeklyHistoryArchive[];

            if (deduplicated.length < archivesList.length) {
              const bumpVer = Date.now();
              finalVersion = bumpVer;
              archivesMeta = await writeCachedWeeklyArchivesSplit(
                DB_ROOT_NODE,
                bumpVer,
                deduplicated
              );
              const keepIds = new Set(deduplicated.map((a) => a.id));
              const removalUpdates: Record<string, any> = {
                [`${DB_ROOT_NODE}/meta/weeklyArchivesVersion`]: bumpVer,
              };
              archivesList.forEach((a) => {
                if (a.id && !keepIds.has(a.id)) {
                  removalUpdates[`${DB_ROOT_NODE}/weeklyArchives/${a.id}`] = null;
                }
              });
              update(ref(database), removalUpdates).catch(console.error);
            } else {
              archivesMeta = await writeCachedWeeklyArchivesSplit(
                DB_ROOT_NODE,
                finalVersion,
                deduplicated
              );
              if (remoteVersion === 0) {
                set(ref(database, `${DB_ROOT_NODE}/meta/weeklyArchivesVersion`), finalVersion).catch(
                  console.error
                );
              }
            }

            if (isCancelled || reqId !== activeArchivesRequestId) return;
            applyArchivesMetaAndWeek(archivesMeta);
          } catch (err) {
            console.warn('Weekly archives version sync warning:', err);
          }
        },
        (error) => {
          console.warn('Firebase archive version listener warning:', error);
        }
      );
      unsubs.push(unsubArchiveVersion);

      return () => {
        isCancelled = true;
        pendingInitialRawTasks = null;
        unsubs.forEach((fn) => fn());
      };
    } catch (e) {
      console.error('Error connecting to Firebase RTDB', e);
    }
    return () => {
      isCancelled = true;
    };
  }, []);

  // Auto-sync assigned tickets to Tasks list if not yet present in tasks state
  useEffect(() => {
    if (!isFirebaseConnected || tickets.length === 0 || tasks.length === 0) return;

    let hasNewTasks = false;
    const newTasksToAdd: Task[] = [];
    const ticketUpdates: Record<string, Partial<Ticket>> = {};

    tickets.forEach((ticket) => {
      if (ticket.assignedTo && ticket.assignedTo.trim()) {
        const existingTask = tasks.find(
          (t) =>
            (ticket.createdTaskId && t.id === ticket.createdTaskId) ||
            (t.ticketId && t.ticketId === ticket.id)
        );

        if (!existingTask && !newTasksToAdd.some((t) => t.ticketId === ticket.id)) {
          const targetMilestone =
            milestones.find((m) => m.id === ticket.relatedMilestoneId) ||
            milestones.find((m) => isRoleMatched(m.role, ticket.toRole, roles)) ||
            milestones[0];

          const milestoneId = targetMilestone ? targetMilestone.id : 'ms-default';
          const milestoneTasks = [...tasks, ...newTasksToAdd].filter((t) => t.milestoneId === milestoneId);
          const taskPriority: 'High' | 'Medium' | 'Low' =
            ticket.priority === 'Urgent' || ticket.priority === 'High'
              ? 'High'
              : ticket.priority === 'Low'
              ? 'Low'
              : 'Medium';

          const newTaskId = `tsk-req-${ticket.id}`;
          const taskTitle = `[${ticket.code}] ${ticket.title}`;
          const taskDesc = `${ticket.description}${
            ticket.attachments && ticket.attachments.length > 0
              ? '\n\n📎 Link tài liệu đính kèm:\n' + ticket.attachments.join('\n')
              : ''
          }`;

          const newTask: Task = {
            id: newTaskId,
            title: taskTitle,
            description: taskDesc,
            role: ticket.toRole,
            priority: taskPriority,
            estimatedEffort: 2,
            actualEffort: 0,
            status: ticket.status === 'Resolved' || ticket.status === 'Closed' ? 'Done' : 'In Progress',
            assigneeAccount: ticket.assignedTo,
            milestoneId,
            orderInMilestone: milestoneTasks.length + 1,
            completionPercentage: ticket.status === 'Resolved' || ticket.status === 'Closed' ? 100 : 0,
            weekNumber: selectedWeek,
            year: selectedYear,
            ticketId: ticket.id,
            createdBy: `${ticket.fromName} (Request Ticket ${ticket.code})`,
            createdAt: ticket.createdAt,
            updatedBy: 'Hệ thống tự động đồng bộ',
            updatedAt: new Date().toISOString(),
            activityLogs: [
              {
                id: `log-sync-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
                timestamp: new Date().toISOString(),
                authorName: 'Hệ thống',
                authorAccount: 'system',
                authorRole: 'System',
                actionType: 'CREATE',
                summary: `Tự động đồng bộ task từ Request Ticket [${ticket.code}] do ${ticket.fromName} gửi sang`,
              },
            ],
          };

          newTasksToAdd.push(newTask);
          ticketUpdates[ticket.id] = {
            createdTaskId: newTaskId,
            createdTaskTitle: taskTitle,
          };
          hasNewTasks = true;
        }
      }
    });

    if (hasNewTasks) {
      const combined = [...tasks, ...newTasksToAdd];
      setTasks(combined);
      saveLocalTasksCache(combined);
      newTasksToAdd.forEach((t) => {
        saveTaskToFirebase(t).catch(console.error);
      });
      Object.entries(ticketUpdates).forEach(([tid, up]) => {
        updateTicket(tid, up);
      });
    }
  }, [isFirebaseConnected, tickets, tasks, milestones, selectedWeek, selectedYear]);

  // Real-time Multi-Device Session Invalidation:
  // When Admin resets a user's password, disables a user, or updates credentials in Firebase Realtime Database,
  // any active session on any device/browser for that member will immediately be logged out in real time.
  useEffect(() => {
    if (!authSession || users.length === 0) return;

    const currentUserInDb = users.find((u) => u.id === authSession.id);

    // Only enforce account-deletion logout once live Firebase data has arrived
    if (!currentUserInDb) {
      if (isFirebaseConnected) {
        logout();
      }
      return;
    }

    // Wait for real Firebase user record (not localStorage placeholder) before password/logout checks
    const isCachedPlaceholder = currentUserInDb.password === '__cached__';

    // 2. Account disabled by Admin
    if (currentUserInDb.disabled || currentUserInDb.status === 'disabled') {
      if (!isCachedPlaceholder || isFirebaseConnected) {
        logout();
      }
      return;
    }

    // 3. Password reset by Admin (firstLoginCompleted set back to false)
    if (!isCachedPlaceholder && currentUserInDb.firstLoginCompleted === false) {
      logout();
      return;
    }

    // 4. Password hash changed in DB (password reset or changed on another device)
    if (
      !isCachedPlaceholder &&
      currentUserInDb.password &&
      authSession.password &&
      currentUserInDb.password !== authSession.password
    ) {
      logout();
      return;
    }

    // 5. Account attributes changed (e.g. role, name, specializations, specializationRoles) -> synchronize local authSession
    if (
      !isCachedPlaceholder &&
      (currentUserInDb.name !== authSession.name ||
        currentUserInDb.role !== authSession.role ||
        currentUserInDb.account !== authSession.account ||
        JSON.stringify(currentUserInDb.specializations || []) !== JSON.stringify(authSession.specializations || []) ||
        JSON.stringify(currentUserInDb.specializationRoles || {}) !== JSON.stringify(authSession.specializationRoles || {}))
    ) {
      setAuthSession(currentUserInDb);
      try {
        localStorage.setItem(LOCAL_STORAGE_AUTH, JSON.stringify(currentUserInDb));
      } catch (e) {
        console.error('Failed to sync auth session', e);
      }
    }
  }, [users, authSession, isFirebaseConnected]);

  // Real-time Notifications Listener & FCM Auto-Registration
  useEffect(() => {
    if (!isFirebaseConnected || !authSession) {
      setNotifications([]);
      return;
    }

    // Check if browser notification permission is already granted and ensure Service Worker is active
    if (typeof window !== 'undefined') {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker
          .register('/firebase-messaging-sw.js', { scope: '/' })
          .catch(console.error);
      }
      if ('Notification' in window) {
        setIsPushEnabled(Notification.permission === 'granted');
        if (Notification.permission === 'granted') {
          registerDeviceForPushNotifications(authSession.account).catch(console.error);
        }
      }
    }

    const userAcc = authSession.account;
    const lowerAcc = userAcc.toLowerCase();
    let isInitial = true;

    let rawNotifs1: Record<string, AppNotification> = {};
    let rawNotifs2: Record<string, AppNotification> = {};

    const processAndSetNotifications = () => {
      const merged = { ...rawNotifs1, ...rawNotifs2 };
      const rawList = Object.values(merged) as AppNotification[];
      const seenIds = new Set<string>();
      const seenSignatures = new Set<string>();
      const list: AppNotification[] = [];

      // Auto-purge notifications older than 2 calendar months to keep Firebase & client memory lean
      const twoMonthsAgoDate = new Date();
      twoMonthsAgoDate.setMonth(twoMonthsAgoDate.getMonth() - 2);
      const retentionCutoffMs = twoMonthsAgoDate.getTime();
      const expiredIds: string[] = [];

      rawList.forEach((n) => {
        if (!n || !n.id) return;
        if (seenIds.has(n.id)) return;
        seenIds.add(n.id);

        const createdMs = new Date(n.createdAt).getTime();
        if (!Number.isNaN(createdMs) && createdMs < retentionCutoffMs) {
          if (!purgedExpiredNotifsRef.current.has(n.id)) {
            purgedExpiredNotifsRef.current.add(n.id);
            expiredIds.push(n.id);
          }
          return;
        }

        const timeWindow = Math.floor(createdMs / 3000);
        const signature = `${(n.targetAccount || '').toLowerCase()}_${n.title}_${n.body}_${n.taskId || ''}_${timeWindow}`;
        if (seenSignatures.has(signature)) return;
        seenSignatures.add(signature);

        list.push(n);
      });

      if (expiredIds.length > 0) {
        const purgePayload: Record<string, null> = {};
        expiredIds.forEach((id) => {
          purgePayload[`${DB_ROOT_NODE}/notifications/${userAcc}/${id}`] = null;
          if (lowerAcc !== userAcc) {
            purgePayload[`${DB_ROOT_NODE}/notifications/${lowerAcc}/${id}`] = null;
          }
        });
        update(ref(database), purgePayload).catch((err) => {
          console.warn('Auto-purge expired notifications warning:', err);
        });
      }

      list.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

      // If a new unread notification arrives in real-time
      if (!isInitial && list.length > 0) {
        const latest = list[0];
        const isRecent =
          new Date(latest.createdAt).getTime() > Date.now() - 15000;
        const isSelf =
          latest.senderAccount &&
          authSession?.account &&
          latest.senderAccount.trim().toLowerCase() === authSession.account.trim().toLowerCase();
        if (!latest.isRead && isRecent && !isSelf) {
          playNotificationChime();
          showLocalBrowserNotification(
            latest.title,
            latest.body,
            latest.url || (latest.taskId ? `/?openTaskId=${latest.taskId}` : '/'),
            latest.taskId ? `task-${latest.taskId}` : latest.id
          );
        }
      }

      setNotifications(list);
    };

    const notifRef1 = ref(database, `${DB_ROOT_NODE}/notifications/${userAcc}`);
    const unsubscribe1 = onValue(
      notifRef1,
      (snapshot) => {
        rawNotifs1 = snapshot.val() || {};
        processAndSetNotifications();
        isInitial = false;
      },
      (err) => {
        console.warn('Notifications listener warning:', err);
      }
    );

    let unsubscribe2 = () => {};
    if (lowerAcc !== userAcc) {
      const notifRef2 = ref(database, `${DB_ROOT_NODE}/notifications/${lowerAcc}`);
      unsubscribe2 = onValue(
        notifRef2,
        (snapshot) => {
          rawNotifs2 = snapshot.val() || {};
          processAndSetNotifications();
        },
        (err) => {
          console.warn('Notifications lower listener warning:', err);
        }
      );
    }

    return () => {
      unsubscribe1();
      unsubscribe2();
    };
  }, [isFirebaseConnected, authSession]);

  const unreadNotificationsCount = useMemo(() => {
    return notifications.filter((n) => !n.isRead).length;
  }, [notifications]);

  const markNotificationAsRead = async (notifId: string) => {
    if (!authSession) return;
    const updated = notifications.map((n) =>
      n.id === notifId ? { ...n, isRead: true } : n
    );
    setNotifications(updated);
    if (isFirebaseConnected) {
      update(
        ref(database, `${DB_ROOT_NODE}/notifications/${authSession.account}/${notifId}`),
        { isRead: true }
      ).catch(console.error);

      if (authSession.account.toLowerCase() !== authSession.account) {
        update(
          ref(database, `${DB_ROOT_NODE}/notifications/${authSession.account.toLowerCase()}/${notifId}`),
          { isRead: true }
        ).catch(console.error);
      }
    }
  };

  const markAllNotificationsAsRead = async () => {
    if (!authSession) return;
    const updated = notifications.map((n) => ({ ...n, isRead: true }));
    setNotifications(updated);
    if (isFirebaseConnected) {
      const updatesObj: Record<string, any> = {};
      notifications.forEach((n) => {
        if (!n.isRead) {
          updatesObj[
            `${DB_ROOT_NODE}/notifications/${authSession.account}/${n.id}/isRead`
          ] = true;
          if (authSession.account.toLowerCase() !== authSession.account) {
            updatesObj[
              `${DB_ROOT_NODE}/notifications/${authSession.account.toLowerCase()}/${n.id}/isRead`
            ] = true;
          }
        }
      });
      if (Object.keys(updatesObj).length > 0) {
        update(ref(database), updatesObj).catch(console.error);
      }
    }
  };

  const requestNotificationPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;

    try {
      const permission = await Notification.requestPermission();
      if (permission === 'granted') {
        setIsPushEnabled(true);
      } else {
        setIsPushEnabled(false);
        return;
      }
    } catch (e) {
      console.warn('requestPermission error:', e);
      if (Notification.permission === 'granted') {
        setIsPushEnabled(true);
      }
    }

    if (authSession && Notification.permission === 'granted') {
      registerDeviceForPushNotifications(authSession.account).catch(console.error);
    }
  };

  const seedFirebaseMockData = async () => {
    try {
      await set(ref(database, `${DB_ROOT_NODE}`), {
        users: {},
        roles: {},
      });
    } catch (e) {
      console.error('Failed to seed Firebase data', e);
    }
  };

  // Auth Operations
  const login = async (accountInput: string, passwordInput?: string): Promise<LoginResult> => {
    const targetUser = users.find(
      (u) => u.account.toLowerCase() === accountInput.trim().toLowerCase()
    );

    if (!targetUser) {
      return { success: false, error: 'Không tìm thấy tên tài khoản trong hệ thống.' };
    }

    if (targetUser.disabled || targetUser.status === 'disabled') {
      return { success: false, error: 'Tài khoản này đã bị vô hiệu hóa (Disabled). Vui lòng liên hệ Admin.' };
    }

    if (!passwordInput || !passwordInput.trim()) {
      return { success: false, error: 'Vui lòng nhập mật khẩu (Mật khẩu tạm thời do Admin cấp hoặc mật khẩu chính thức).' };
    }

    if (!targetUser.password) {
      return { success: false, error: 'Tài khoản chưa có mật khẩu khởi tạo. Vui lòng liên hệ Admin để nhận mật khẩu tạm thời.' };
    }

    const isMatch = await verifyPassword(passwordInput, targetUser.password);
    if (!isMatch) {
      return { success: false, error: 'Mật khẩu không chính xác.' };
    }

    // If first-time login with temporary password
    if (!targetUser.firstLoginCompleted) {
      return { success: true, firstTime: true, user: targetUser };
    }

    // Auto-migrate legacy plain text password to SHA-256 hash in Firebase
    const hashedPass = await hashPassword(passwordInput);
    if (targetUser.password !== hashedPass) {
      const migratedUser = { ...targetUser, password: hashedPass };
      setUsers((prev) => prev.map((u) => (u.id === targetUser.id ? migratedUser : u)));
      await set(ref(database, `${DB_ROOT_NODE}/users/${targetUser.id}`), migratedUser);
      setAuthSession(migratedUser);
      localStorage.setItem(LOCAL_STORAGE_AUTH, JSON.stringify(migratedUser));
      return { success: true, user: migratedUser };
    }

    setAuthSession(targetUser);
    localStorage.setItem(LOCAL_STORAGE_AUTH, JSON.stringify(targetUser));
    return { success: true, user: targetUser };
  };

  const setupFirstTimePassword = async (userId: string, newPassword: string): Promise<boolean> => {
    try {
      const updatedUser = users.find((u) => u.id === userId);
      if (!updatedUser) return false;

      const hashedPassword = await hashPassword(newPassword);
      const newUser: User = {
        ...updatedUser,
        password: hashedPassword,
        tempPassword: '',
        firstLoginCompleted: true,
      };

      setUsers((prev) => prev.map((u) => (u.id === userId ? newUser : u)));
      setAuthSession(newUser);
      localStorage.setItem(LOCAL_STORAGE_AUTH, JSON.stringify(newUser));

      await set(ref(database, `${DB_ROOT_NODE}/users/${userId}`), newUser);
      return true;
    } catch (e) {
      console.error('Failed to set password', e);
      return false;
    }
  };

  const changePassword = async (
    userId: string,
    currentPassword: string,
    newPassword: string
  ): Promise<{ success: boolean; error?: string }> => {
    try {
      const targetUser = users.find((u) => u.id === userId);
      if (!targetUser) {
        return { success: false, error: 'Không tìm thấy thông tin tài khoản.' };
      }

      // If user already has a password, verify current password with secure hashing
      if (targetUser.password) {
        const isCurrentMatch = await verifyPassword(currentPassword, targetUser.password);
        if (!isCurrentMatch) {
          return { success: false, error: 'Mật khẩu hiện tại không chính xác.' };
        }
      }

      if (!newPassword || newPassword.length < 4) {
        return { success: false, error: 'Mật khẩu mới phải có ít nhất 4 ký tự.' };
      }

      const hashedNewPassword = await hashPassword(newPassword);
      const updatedUser: User = {
        ...targetUser,
        password: hashedNewPassword,
        firstLoginCompleted: true,
      };

      setUsers((prev) => prev.map((u) => (u.id === userId ? updatedUser : u)));
      if (authSession?.id === userId) {
        setAuthSession(updatedUser);
        localStorage.setItem(LOCAL_STORAGE_AUTH, JSON.stringify(updatedUser));
      }

      await set(ref(database, `${DB_ROOT_NODE}/users/${userId}`), updatedUser);
      return { success: true };
    } catch (e: any) {
      console.error('Failed to change password', e);
      return { success: false, error: e?.message || 'Có lỗi xảy ra khi đổi mật khẩu.' };
    }
  };

  const logout = () => {
    setAuthSession(null);
    localStorage.removeItem(LOCAL_STORAGE_AUTH);
  };

  // Permission Checks:
  // Leader/Advisor of task's specific team, Admin, PM, or the task's assignee/supporter can edit task
  const canEditTask = (task: Task, user: User | null = authSession): boolean => {
    if (!user) return false;
    if (user.role === 'Admin' || isUserPM(user)) return true;
    const roleInTaskSpec = getUserRoleInSpec(user, task.role);
    if (roleInTaskSpec === 'Leader' || roleInTaskSpec === 'Advisor') return true;
    const isAssignee = Boolean(task.assigneeAccount && task.assigneeAccount.toLowerCase() === user.account.toLowerCase());
    const isSupporter = Boolean(task.supporterAccounts && task.supporterAccounts.some((s) => s.toLowerCase() === user.account.toLowerCase()));
    return isAssignee || isSupporter;
  };

  // REPORT PERMISSION: ASSIGNEE OR SUPPORTERS CAN REPORT THIS TASK!
  // Main tasks (`isParentTask` or tasks with subtasks) act strictly as folders and CANNOT be reported directly.
  const canReportTask = (task: Task, user: User | null = authSession): boolean => {
    if (!user || !task) return false;
    if (task.isParentTask || tasks.some((t) => t.subtaskParentId === task.id)) return false;
    const isAssignee = Boolean(task.assigneeAccount && task.assigneeAccount.toLowerCase() === user.account.toLowerCase());
    const isSupporter = Boolean(task.supporterAccounts && task.supporterAccounts.some((s) => s.toLowerCase() === user.account.toLowerCase()));
    return isAssignee || isSupporter;
  };

  // DELETE PERMISSION: Admin, PM, Leader/Advisor, OR the creator of the task can delete it
  const canDeleteTask = (task: Task, user: User | null = authSession): boolean => {
    if (!user || !task) return false;
    if (user.role === 'Admin' || isUserPM(user)) return true;
    if (user.role === 'Leader' || user.role === 'Advisor') return true;
    const roleInTaskSpec = getUserRoleInSpec(user, task.role);
    if (roleInTaskSpec === 'Leader' || roleInTaskSpec === 'Advisor') return true;

    const userAccountLower = (user.account || '').trim().toLowerCase();
    if (!userAccountLower) return false;

    // 1. Check CREATE activity log authorAccount
    if (Array.isArray(task.activityLogs) && task.activityLogs.length > 0) {
      const createLog = task.activityLogs.find((log) => log.actionType === 'CREATE');
      if (createLog?.authorAccount && createLog.authorAccount.trim().toLowerCase() === userAccountLower) {
        return true;
      }
    }

    // 2. Check task.createdBy string (e.g. "Nguyễn Thị Hằng (@HangNT)", "HangNT (Member)", "HangNT")
    if (task.createdBy) {
      const createdByLower = task.createdBy.trim().toLowerCase();
      if (
        createdByLower === userAccountLower ||
        createdByLower.includes(`(@${userAccountLower})`) ||
        createdByLower.includes(`@${userAccountLower}`) ||
        createdByLower.startsWith(`${userAccountLower} (`)
      ) {
        return true;
      }
      const userNameLower = (user.name || '').trim().toLowerCase();
      if (userNameLower && createdByLower === userNameLower) {
        return true;
      }
    }

    return false;
  };

  // Helper: remove undefined values so Firebase doesn't reject the payload
  // Note: <T,> trailing comma is required in .tsx to disambiguate from JSX
  const sanitizeForFirebase = <T,>(data: T): T =>
    JSON.parse(JSON.stringify(data, (_, v) => (v === undefined ? null : v)));

  const syncUsersToFirebase = async (newUsers: User[]) => {
    saveLocalUsersCache(newUsers);
    const obj: Record<string, User> = {};
    newUsers.forEach((u) => { obj[u.id] = sanitizeForFirebase(u); });
    await set(ref(database, `${DB_ROOT_NODE}/users`), obj);
  };

  const syncMilestonesToFirebase = async (newMs: Milestone[]) => {
    saveLocalMilestonesCache(newMs);
    const obj: Record<string, Milestone> = {};
    newMs.forEach((m) => { obj[m.id] = sanitizeForFirebase(m); });
    await set(ref(database, `${DB_ROOT_NODE}/milestones`), obj);
  };

  const toSafeCodeIndexKey = (code?: string): string =>
    String(code || '')
      .trim()
      .toUpperCase()
      .replace(/[.#$\[\]\/]/g, '_');

  const prepareTaskPersistencePayload = (task: Task, updatesObj: Record<string, any>) => {
    const mergedLogs = mergeTaskActivityLogs(task.activityLogs, taskAuditVaultRef.current[task.id]);
    taskAuditVaultRef.current[task.id] = mergedLogs;

    const taskWithFullLogs: Task = {
      ...task,
      activityLogs: mergedLogs,
    };

    updatesObj[`${DB_ROOT_NODE}/tasks/${task.id}`] = sanitizeForFirebase(taskWithFullLogs);
    const codeKey = toSafeCodeIndexKey(task.code);
    if (codeKey) {
      updatesObj[`${DB_ROOT_NODE}/taskCodeIndex/${codeKey}`] = task.id;
    }

    // Write every log not yet confirmed in `taskAuditLogs` using an immutable append-only key path
    // so concurrent clients editing the same task can never erase each other's logs.
    mergedLogs.forEach((log) => {
      const safeLogKey = toSafeActivityLogKey(log);
      const cacheKey = `${task.id}::${safeLogKey}`;
      if (!syncedAuditLogKeysRef.current.has(cacheKey)) {
        updatesObj[`${DB_ROOT_NODE}/taskAuditLogs/${task.id}/${safeLogKey}`] =
          sanitizeForFirebase(log);
        syncedAuditLogKeysRef.current.add(cacheKey);
      }
    });
  };

  const saveTaskToFirebase = async (task: Task) => {
    const updatesObj: Record<string, any> = {};
    prepareTaskPersistencePayload(task, updatesObj);
    await update(ref(database), updatesObj);
  };

  const updateTaskInFirebase = async (taskId: string, updates: Partial<Task>) => {
    const clean = sanitizeForFirebase(updates);
    await update(ref(database, `${DB_ROOT_NODE}/tasks/${taskId}`), clean);
    const codeKey = toSafeCodeIndexKey(updates.code);
    if (codeKey) {
      await set(ref(database, `${DB_ROOT_NODE}/taskCodeIndex/${codeKey}`), taskId);
    }
  };

  const deleteTaskFromFirebase = async (
    taskId: string,
    deletedBy?: string,
    taskSnapshot?: Task,
    deletedByName?: string
  ) => {
    const author = deletedBy || authSession?.account || 'user';
    const authorName = deletedByName || authSession?.name || author;
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();

    const trashLog: TaskActivityLog = {
      id: `log-trash-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName,
      authorAccount: author,
      authorRole: authSession?.role || 'Member',
      actionType: 'GENERAL_UPDATE',
      summary: `Chuyển đầu việc vào Thùng rác bởi @${author}`,
    };

    const fullSnap = taskSnapshot
      ? {
          ...taskSnapshot,
          activityLogs: mergeTaskActivityLogs(
            taskSnapshot.activityLogs,
            taskAuditVaultRef.current[taskId],
            [trashLog]
          ),
        }
      : undefined;

    if (fullSnap) {
      taskAuditVaultRef.current[taskId] = fullSnap.activityLogs || [trashLog];
    }

    const record: DeletedTaskRecord = {
      id: taskId,
      deletedAt: nowIso,
      deletedBy: author,
      ...(deletedByName || authSession?.name ? { deletedByName: deletedByName || authSession?.name } : {}),
      expiresAt,
      ...(fullSnap ? { taskSnapshot: sanitizeForFirebase(fullSnap) } : {}),
    };
    addDeletedTaskId(taskId);
    const trashLogKey = toSafeActivityLogKey(trashLog);
    syncedAuditLogKeysRef.current.add(`${taskId}::${trashLogKey}`);
    const updatesObj: Record<string, any> = {
      [`${DB_ROOT_NODE}/tasks/${taskId}`]: null,
      [`${DB_ROOT_NODE}/deletedTasks/${taskId}`]: sanitizeForFirebase(record),
      [`${DB_ROOT_NODE}/taskAuditLogs/${taskId}/${trashLogKey}`]: sanitizeForFirebase(trashLog),
    };
    await update(ref(database), updatesObj);
  };

  const deleteMultipleTasksFromFirebase = async (
    taskIds: string[],
    deletedBy?: string,
    snapshotsMap?: Map<string, Task>,
    deletedByName?: string
  ) => {
    if (!taskIds || taskIds.length === 0) return;
    const author = deletedBy || authSession?.account || 'user';
    const authorName = deletedByName || authSession?.name || author;
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();
    const updatesObj: Record<string, any> = {};
    taskIds.forEach((id) => {
      const snap = snapshotsMap?.get(id);
      const trashLog: TaskActivityLog = {
        id: `log-trash-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        authorName,
        authorAccount: author,
        authorRole: authSession?.role || 'Member',
        actionType: 'GENERAL_UPDATE',
        summary: `Chuyển đầu việc vào Thùng rác bởi @${author}`,
      };
      const fullSnap = snap
        ? {
            ...snap,
            activityLogs: mergeTaskActivityLogs(
              snap.activityLogs,
              taskAuditVaultRef.current[id],
              [trashLog]
            ),
          }
        : undefined;
      if (fullSnap) {
        taskAuditVaultRef.current[id] = fullSnap.activityLogs || [trashLog];
      }
      const record: DeletedTaskRecord = {
        id,
        deletedAt: nowIso,
        deletedBy: author,
        ...(deletedByName || authSession?.name ? { deletedByName: deletedByName || authSession?.name } : {}),
        expiresAt,
        ...(fullSnap ? { taskSnapshot: sanitizeForFirebase(fullSnap) } : {}),
      };
      const trashLogKey = toSafeActivityLogKey(trashLog);
      syncedAuditLogKeysRef.current.add(`${id}::${trashLogKey}`);
      updatesObj[`${DB_ROOT_NODE}/tasks/${id}`] = null;
      updatesObj[`${DB_ROOT_NODE}/deletedTasks/${id}`] = sanitizeForFirebase(record);
      updatesObj[`${DB_ROOT_NODE}/taskAuditLogs/${id}/${trashLogKey}`] =
        sanitizeForFirebase(trashLog);
      addDeletedTaskId(id);
    });
    await update(ref(database), updatesObj);
  };

  const syncTasksToFirebase = async (newTs: Task[]) => {
    if (!newTs || newTs.length === 0) return;
    const updatesObj: Record<string, any> = {};
    newTs.forEach((t) => {
      prepareTaskPersistencePayload(t, updatesObj);
    });
    await update(ref(database), updatesObj);
  };

  const saveSingleArchiveToFirebase = async (
    archiveRecord: WeeklyHistoryArchive,
    replacedIds: string[],
    updatedArchivesMeta: WeeklyHistoryArchive[]
  ) => {
    const nextVersion = Date.now();
    const updatesObj: Record<string, any> = {
      [`${DB_ROOT_NODE}/weeklyArchives/${archiveRecord.id}`]: sanitizeForFirebase(archiveRecord),
      [`${DB_ROOT_NODE}/meta/weeklyArchivesVersion`]: nextVersion,
    };
    replacedIds.forEach((id) => {
      if (id && id !== archiveRecord.id) {
        updatesObj[`${DB_ROOT_NODE}/weeklyArchives/${id}`] = null;
      }
    });
    await update(ref(database), updatesObj);
    await writeCachedSingleArchiveWeek(
      DB_ROOT_NODE,
      nextVersion,
      archiveRecord,
      updatedArchivesMeta,
      replacedIds
    );
  };

  const deleteArchivesFromFirebase = async (
    removedIds: string[],
    updatedArchivesMeta: WeeklyHistoryArchive[]
  ) => {
    const nextVersion = Date.now();
    const updatesObj: Record<string, any> = {
      [`${DB_ROOT_NODE}/meta/weeklyArchivesVersion`]: nextVersion,
    };
    removedIds.forEach((id) => {
      if (id) updatesObj[`${DB_ROOT_NODE}/weeklyArchives/${id}`] = null;
    });
    await update(ref(database), updatesObj);
    await deleteCachedArchiveWeeks(DB_ROOT_NODE, nextVersion, removedIds, updatedArchivesMeta);
  };

  const syncRolesToFirebase = async (newRoles: RoleItem[]) => {
    saveLocalRolesCache(newRoles);
    const obj: Record<string, RoleItem> = {};
    newRoles.forEach((r) => { obj[r.id] = sanitizeForFirebase(r); });
    await set(ref(database, `${DB_ROOT_NODE}/roles`), obj);
  };

  // User Management
  const addUser = async (userData: Omit<User, 'id'>): Promise<{ user: User; tempPassword: string }> => {
    const tempPassword = generateTemporaryPassword();
    const hashedPassword = await hashPassword(tempPassword);
    const newUser: User = {
      ...userData,
      id: `usr-${Date.now()}`,
      password: hashedPassword,
      tempPassword: tempPassword,
      firstLoginCompleted: false,
      disabled: false,
      status: 'active',
    };
    const updated = [...users, newUser];
    setUsers(updated);
    await syncUsersToFirebase(updated);
    return { user: newUser, tempPassword };
  };

  const resetUserPassword = async (userId: string): Promise<{ success: boolean; tempPassword?: string; error?: string }> => {
    if (!authSession || authSession.role !== 'Admin') {
      return { success: false, error: 'Chỉ Admin mới có quyền đặt lại mật khẩu tài khoản.' };
    }
    try {
      const targetUser = users.find((u) => u.id === userId);
      if (!targetUser) return { success: false, error: 'Không tìm thấy thông tin tài khoản.' };

      const tempPassword = generateTemporaryPassword();
      const hashedPassword = await hashPassword(tempPassword);
      const updatedUser: User = {
        ...targetUser,
        password: hashedPassword,
        tempPassword: tempPassword,
        firstLoginCompleted: false,
      };

      const updated = users.map((u) => (u.id === userId ? updatedUser : u));
      setUsers(updated);
      await syncUsersToFirebase(updated);
      return { success: true, tempPassword };
    } catch (e) {
      console.error('Failed to reset user password', e);
      return { success: false, error: 'Không thể tạo mật khẩu tạm thời mới.' };
    }
  };

  const resetAllUninitializedPasswords = async (): Promise<{
    count: number;
    newlyGeneratedCount: number;
    results: { id: string; name: string; account: string; tempPassword: string; isNewlyGenerated: boolean }[];
  }> => {
    if (!authSession || authSession.role !== 'Admin') {
      return { count: 0, newlyGeneratedCount: 0, results: [] };
    }
    try {
      const pendingUsers = users.filter((u) => {
        const isDisabled = u.disabled || u.status === 'disabled';
        if (isDisabled) return false;
        const hasOfficialPass = u.password && u.password.trim() !== '' && u.firstLoginCompleted === true;
        return !hasOfficialPass;
      });

      if (pendingUsers.length === 0) {
        return { count: 0, newlyGeneratedCount: 0, results: [] };
      }

      const results: { id: string; name: string; account: string; tempPassword: string; isNewlyGenerated: boolean }[] = [];
      const updatedMap = new Map<string, User>();
      let newlyGeneratedCount = 0;

      for (const u of pendingUsers) {
        // If user already has a temporary password, retain it! Do not regenerate.
        if (u.tempPassword && u.tempPassword.trim() !== '') {
          results.push({
            id: u.id,
            name: u.name,
            account: u.account,
            tempPassword: u.tempPassword,
            isNewlyGenerated: false,
          });
        } else {
          // Generate new temporary password for those who do not have one
          const tempPassword = generateTemporaryPassword();
          const hashedPassword = await hashPassword(tempPassword);
          const updatedUser: User = {
            ...u,
            password: hashedPassword,
            tempPassword: tempPassword,
            firstLoginCompleted: false,
          };
          updatedMap.set(u.id, updatedUser);
          newlyGeneratedCount++;
          results.push({
            id: u.id,
            name: u.name,
            account: u.account,
            tempPassword: tempPassword,
            isNewlyGenerated: true,
          });
        }
      }

      if (updatedMap.size > 0) {
        const newUsers = users.map((u) => updatedMap.get(u.id) || u);
        setUsers(newUsers);
        await syncUsersToFirebase(newUsers);
      }

      return { count: results.length, newlyGeneratedCount, results };
    } catch (e) {
      console.error('Failed to batch issue passwords', e);
      return { count: 0, newlyGeneratedCount: 0, results: [] };
    }
  };

  const updateUser = (id: string, userData: Partial<User>) => {
    const nowIso = new Date().toISOString();
    const updated = users.map((u) => {
      if (u.id !== id) return u;
      const merged: User = { ...u, ...userData };

      // Guarantee newly added teams ALWAYS default to 'Member' unless explicitly assigned by Admin
      if (Array.isArray(userData.specializations)) {
        const normalized = buildNormalizedSpecRoles(
          u,
          userData.specializations,
          userData.specializationRoles
        );
        merged.specializationRoles = normalized.specializationRoles;
        if (userData.role === 'Admin' || u.role === 'Admin') {
          merged.role = userData.role ?? u.role;
        } else {
          merged.role = normalized.role;
        }
      }

      if (userData.disabled === false || userData.status === 'active') {
        delete merged.disabledAt;
      } else if (
        (userData.disabled === true || userData.status === 'disabled') &&
        !merged.disabledAt
      ) {
        merged.disabledAt = nowIso;
      }
      return merged;
    });
    setUsers(updated);
    if (authSession?.id === id) {
      const nextSelf = updated.find((u) => u.id === id);
      if (nextSelf) {
        setAuthSession(nextSelf);
        localStorage.setItem(LOCAL_STORAGE_AUTH, JSON.stringify(nextSelf));
      }
    }
    syncUsersToFirebase(updated);
  };

  const batchImportUsers = async (
    items: {
      member: {
        name: string;
        cccd: string;
        bankAccount: string;
        email: string;
        phone: string;
        account: string;
        role: UserRole;
        specializations: Specialization[];
        technologies: string;
        birthDate: string;
        onboardDate?: string;
      };
      existingUserId?: string;
    }[]
  ): Promise<{
    createdCount: number;
    updatedCount: number;
    newCredentials: { id: string; name: string; account: string; tempPassword: string; isNewlyGenerated: boolean }[];
  }> => {
    try {
      let currentUsersList = [...users];
      let createdCount = 0;
      let updatedCount = 0;
      const newCredentials: { id: string; name: string; account: string; tempPassword: string; isNewlyGenerated: boolean }[] = [];

      for (const item of items) {
        const m = item.member;
        let existingUser: User | undefined;

        if (item.existingUserId) {
          existingUser = currentUsersList.find((u) => u.id === item.existingUserId);
        } else {
          const cleanAcc = m.account.toLowerCase();
          existingUser = currentUsersList.find(
            (u) =>
              (cleanAcc && u.account.toLowerCase() === cleanAcc) ||
              (m.email && u.email && u.email.toLowerCase() === m.email.toLowerCase()) ||
              (m.phone && u.phone && u.phone === m.phone) ||
              (m.cccd && u.cccd && u.cccd === m.cccd)
          );
        }

        if (existingUser) {
          // Update existing user
          const updatedUser: User = {
            ...existingUser,
            name: m.name || existingUser.name,
            account: m.account || existingUser.account,
            role: m.role || existingUser.role,
            specializations: m.specializations.length > 0 ? m.specializations : existingUser.specializations,
            cccd: m.cccd || existingUser.cccd,
            bankAccount: m.bankAccount || existingUser.bankAccount,
            email: m.email || existingUser.email,
            phone: m.phone || existingUser.phone,
            technologies: m.technologies || existingUser.technologies,
            birthDate: m.birthDate ? Number(m.birthDate) || m.birthDate : existingUser.birthDate,
            onboardDate: normalizeOnboardDate(m.onboardDate) || existingUser.onboardDate,
            status: 'active',
            disabled: false,
          };
          currentUsersList = currentUsersList.map((u) => (u.id === existingUser!.id ? updatedUser : u));
          updatedCount++;
        } else {
          // Create new user
          const tempPassword = generateTemporaryPassword();
          const hashedPassword = await hashPassword(tempPassword);
          const newUserId = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
          const newUser: User = {
            id: newUserId,
            name: m.name || 'Thành viên mới',
            account: m.account || `user${Math.floor(1000 + Math.random() * 9000)}`,
            role: m.role || 'Member',
            specializations: m.specializations.length > 0 ? m.specializations : ['BA'],
            cccd: m.cccd || '',
            bankAccount: m.bankAccount || '',
            email: m.email || '',
            phone: m.phone || '',
            technologies: m.technologies || '',
            birthDate: m.birthDate ? Number(m.birthDate) || m.birthDate : undefined,
            onboardDate: normalizeOnboardDate(m.onboardDate) || undefined,
            password: hashedPassword,
            tempPassword: tempPassword,
            firstLoginCompleted: false,
            disabled: false,
            status: 'active',
          };
          currentUsersList.push(newUser);
          createdCount++;
          newCredentials.push({
            id: newUser.id,
            name: newUser.name,
            account: newUser.account,
            tempPassword: tempPassword,
            isNewlyGenerated: true,
          });
        }
      }

      setUsers(currentUsersList);
      await syncUsersToFirebase(currentUsersList);

      return { createdCount, updatedCount, newCredentials };
    } catch (e) {
      console.error('Failed to batch import users', e);
      return { createdCount: 0, updatedCount: 0, newCredentials: [] };
    }
  };

  // Soft-disable User (preserve current week & past task history; unfinished tasks auto-unassign on next week rollover)
  const deleteUser = (id: string) => {
    const targetUser = users.find((u) => u.id === id);
    if (!targetUser) return;

    const nowIso = new Date().toISOString();
    const updatedUsers = users.map((u) =>
      u.id === id
        ? { ...u, disabled: true, status: 'disabled' as const, disabledAt: u.disabledAt || nowIso }
        : u
    );
    setUsers(updatedUsers);
    syncUsersToFirebase(updatedUsers);

    // If disabling currently logged in user, log out
    if (authSession?.id === id) {
      logout();
    }
  };

  // Role Management (CRUD)
  const addRole = (roleData: Omit<RoleItem, 'id'>) => {
    const cleanCode = roleData.code.trim().toUpperCase();
    const newRole: RoleItem = {
      ...roleData,
      code: cleanCode,
      name: roleData.name.trim(),
      id: `role-${cleanCode.toLowerCase().replace(/[^a-z0-9]/g, '')}-${Date.now()}`,
      order: roles.length + 1,
      createdAt: new Date().toISOString(),
    };
    const updated = [...roles, newRole];
    setRoles(updated);
    syncRolesToFirebase(updated);
  };

  const updateRole = (id: string, updates: Partial<RoleItem>) => {
    const oldRole = roles.find((r) => r.id === id);
    const updated = roles.map((r) => {
      if (r.id === id) {
        return {
          ...r,
          ...updates,
          code: updates.code ? updates.code.trim().toUpperCase() : r.code,
          name: updates.name ? updates.name.trim() : r.name,
        };
      }
      return r;
    });
    setRoles(updated);
    syncRolesToFirebase(updated);

    // If role code changed, cascade update users' specializations and tasks' role
    const newCode = updates.code ? updates.code.trim().toUpperCase() : undefined;
    if (oldRole && newCode && newCode !== oldRole.code) {
      const oldCode = oldRole.code;

      // Update users' specializations & specializationRoles keys
      const updatedUsers = users.map((u) => {
        const hasOldSpec = u.specializations && u.specializations.includes(oldCode);
        const hasOldSpecRoleKey =
          u.specializationRoles &&
          Object.keys(u.specializationRoles).some(
            (k) => k.trim().toLowerCase() === oldCode.trim().toLowerCase()
          );

        if (hasOldSpec || hasOldSpecRoleKey) {
          let nextSpecRoles = u.specializationRoles ? { ...u.specializationRoles } : undefined;
          if (nextSpecRoles) {
            Object.keys(nextSpecRoles).forEach((k) => {
              if (k.trim().toLowerCase() === oldCode.trim().toLowerCase() && k !== newCode) {
                nextSpecRoles![newCode] = nextSpecRoles![k];
                delete nextSpecRoles![k];
              }
            });
          }
          return {
            ...u,
            specializations: (u.specializations || []).map((s) => (s === oldCode ? newCode : s)),
            ...(nextSpecRoles ? { specializationRoles: nextSpecRoles } : {}),
          };
        }
        return u;
      });
      setUsers(updatedUsers);
      syncUsersToFirebase(updatedUsers);

      // Update tickets' fromRole / toRole when role code changes
      const affectedTickets = tickets.filter(
        (t) => t.fromRole === oldCode || t.toRole === oldCode
      );
      if (affectedTickets.length > 0) {
        const updatedTickets = tickets.map((t) =>
          t.fromRole === oldCode || t.toRole === oldCode
            ? {
                ...t,
                fromRole: t.fromRole === oldCode ? newCode : t.fromRole,
                toRole: t.toRole === oldCode ? newCode : t.toRole,
              }
            : t
        );
        setTickets(updatedTickets);
        affectedTickets.forEach((t) => {
          const nextTicket = {
            ...t,
            fromRole: t.fromRole === oldCode ? newCode : t.fromRole,
            toRole: t.toRole === oldCode ? newCode : t.toRole,
          };
          const clean = JSON.parse(
            JSON.stringify(nextTicket, (_, v) => (v === undefined ? null : v))
          );
          set(ref(database, `${DB_ROOT_NODE}/tickets/${t.id}`), clean).catch(console.error);
        });
      }

      // Update tasks' role, re-enrich codes and normalize titles
      const updatedTasks = tasks.map((t) => (t.role === oldCode ? { ...t, role: newCode } : t));
      const { enrichedTasks } = enrichTasksWithHierarchicalCodes(updatedTasks, milestones, updated);
      const fullyNormalized = enrichedTasks.map((t) => {
        if (t.role === newCode) {
          return { ...t, title: ensureTaskTitlePrefix(t.title, newCode, updated) };
        }
        return t;
      });
      setTasks(fullyNormalized);
      saveLocalTasksCache(fullyNormalized);
      const affectedTasks = fullyNormalized.filter((t) => t.role === newCode);
      if (affectedTasks.length > 0) {
        syncTasksToFirebase(affectedTasks).catch(console.error);
      }
    }
  };

  const deleteRole = (id: string) => {
    const targetRole = roles.find((r) => r.id === id);
    if (!targetRole) return;

    const roleCode = targetRole.code;
    const updatedRoles = roles.filter((r) => r.id !== id);
    setRoles(updatedRoles);
    syncRolesToFirebase(updatedRoles);

    // Remove role from users' specializations (fallback to remaining or first available role)
    const fallbackRoleCode = updatedRoles[0]?.code || 'BA';
    const updatedUsers = users.map((u) => {
      if (u.specializations && u.specializations.includes(roleCode)) {
        const remaining = u.specializations.filter((s) => s !== roleCode);
        return {
          ...u,
          specializations: remaining.length > 0 ? remaining : [fallbackRoleCode],
        };
      }
      return u;
    });
    setUsers(updatedUsers);
    syncUsersToFirebase(updatedUsers);
  };

  const reorderRoles = (newRoles: RoleItem[]) => {
    const updated = newRoles.map((r, idx) => ({
      ...r,
      order: idx + 1,
    }));
    setRoles(updated);
    syncRolesToFirebase(updated).catch(console.error);
  };

  // Resource Management
  const addResource = (resItem: Omit<ProjectResource, 'id' | 'order'>) => {
    const id = `res_${Date.now()}`;
    const newRes: ProjectResource = {
      ...resItem,
      id,
      order: resources.length + 1,
      createdAt: new Date().toISOString(),
    };
    const updated = [...resources, newRes];
    setResources(updated);
    set(ref(database, `${DB_ROOT_NODE}/resources/${id}`), newRes).catch(console.error);
  };

  const updateResource = (id: string, updates: Partial<ProjectResource>) => {
    const updated = resources.map((r) =>
      r.id === id ? { ...r, ...updates, updatedAt: new Date().toISOString() } : r
    );
    setResources(updated);
    const target = updated.find((r) => r.id === id);
    if (target) {
      set(ref(database, `${DB_ROOT_NODE}/resources/${id}`), target).catch(console.error);
    }
  };

  const deleteResource = (id: string) => {
    const updated = resources.filter((r) => r.id !== id);
    setResources(updated);
    set(ref(database, `${DB_ROOT_NODE}/resources/${id}`), null).catch(console.error);
  };

  // Milestone Management
  const addMilestone = (milestoneData: Omit<Milestone, 'id' | 'order'>) => {
    const targetRole = milestoneData.role && milestoneData.role !== 'ALL' ? milestoneData.role : 'Design';
    const currentRoleMs = milestones.filter((m) => (m.role || 'Design') === targetRole);
    const newMilestone: Milestone = {
      ...milestoneData,
      role: targetRole,
      id: `ms-${Date.now()}`,
      order: currentRoleMs.length + 1,
    };
    const updated = [...milestones, newMilestone];
    const { renumbered } = renumberMilestonesByRole(updated);
    setMilestones(renumbered);
    syncMilestonesToFirebase(renumbered);
  };

  const updateMilestone = (id: string, milestoneData: Partial<Milestone>) => {
    const updated = milestones.map((m) => (m.id === id ? { ...m, ...milestoneData } : m));
    const { renumbered } = renumberMilestonesByRole(updated);
    setMilestones(renumbered);
    syncMilestonesToFirebase(renumbered);
  };

  const deleteMilestone = (id: string) => {
    const updatedMs = milestones.filter((m) => m.id !== id);
    const tasksToDelete = tasks.filter((t) => t.milestoneId === id);
    const taskIdsToDelete = tasksToDelete.map((t) => t.id);
    const updatedTs = tasks.filter((t) => t.milestoneId !== id);
    const { renumbered } = renumberMilestonesByRole(updatedMs);
    setMilestones(renumbered);
    setTasks(updatedTs);
    saveLocalTasksCache(updatedTs);
    syncMilestonesToFirebase(renumbered);
    deleteMultipleTasksFromFirebase(taskIdsToDelete, authSession?.account).catch(console.error);
  };

  // Task Management
  const addTask = (taskData: Omit<Task, 'id' | 'orderInMilestone'>): Task => {
    // Subtask always inherits its Main task's Milestone
    const parentForNewSub = taskData.subtaskParentId
      ? tasks.find((p) => p.id === taskData.subtaskParentId)
      : undefined;
    const effectiveMilestoneId = parentForNewSub
      ? parentForNewSub.milestoneId || ''
      : taskData.milestoneId || '';

    const milestoneTasks = tasks.filter((t) => t.milestoneId === effectiveMilestoneId);
    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Admin';
    const authorAccount = authSession?.account || 'Admin';
    const authorRole = authSession?.role || 'Admin';
    const creatorDisplay = `${authorName} (@${authorAccount})`;
    const isCreatingGroup = Boolean(taskData.isParentTask);

    const assignedCode = taskData.code || generateNextTaskCode({
      milestoneId: effectiveMilestoneId,
      role: taskData.role,
      isSubtask: Boolean(taskData.isSubtask || taskData.subtaskParentId),
      subtaskParentId: taskData.subtaskParentId,
      existingTasks: tasks,
      milestones,
      roles,
    });

    const initialLog: TaskActivityLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName,
      authorAccount,
      authorRole,
      actionType: 'CREATE',
      summary: isCreatingGroup
        ? `Khởi tạo Main task mới [${assignedCode}]`
        : `Khởi tạo công việc mới [${assignedCode}]`,
    };

    const pct = isCreatingGroup ? 0 : (taskData.completionPercentage || 0);
    let initialStatus: TaskStatus = isCreatingGroup ? 'To do' : (taskData.status || 'To do');
    if (!isCreatingGroup) {
      if (pct > 0 && pct < 100 && initialStatus === 'To do') {
        initialStatus = 'In Progress';
      } else if (pct >= 100) {
        initialStatus = 'Done';
      } else if (pct === 0 && initialStatus === 'Done') {
        initialStatus = 'To do';
      }
    }

    const safeTitle = ensureTaskTitlePrefix(taskData.title, taskData.role, roles);

    const newTask: Task = {
      ...taskData,
      milestoneId: effectiveMilestoneId,
      code: assignedCode,
      title: safeTitle,
      id: `tsk-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      orderInMilestone: milestoneTasks.length + 1,
      status: initialStatus,
      estimatedEffort: isCreatingGroup
        ? 0
        : Math.min(24, Math.max(0, taskData.estimatedEffort !== undefined ? Number(taskData.estimatedEffort) || 0 : 2)),
      actualEffort: isCreatingGroup ? 0 : Math.min(24, Math.max(0, Number(taskData.actualEffort) || 0)),
      memberEfforts: isCreatingGroup ? undefined : taskData.memberEfforts,
      completionPercentage: pct,
      weekNumber: taskData.weekNumber !== undefined ? taskData.weekNumber : (taskData.assigneeAccount ? selectedWeek : undefined),
      year: taskData.year || selectedYear,
      createdBy: taskData.createdBy || creatorDisplay,
      createdAt: taskData.createdAt || nowIso,
      updatedBy: creatorDisplay,
      updatedAt: nowIso,
      priority: taskData.priority || 'Medium',
      activityLogs:
        Array.isArray(taskData.activityLogs) && taskData.activityLogs.length > 0
          ? taskData.activityLogs
          : [initialLog],
    };
    let updated = [...tasks, newTask];
    let parentToSync: Task | null = null;
    if (newTask.subtaskParentId) {
      const res = syncParentTaskMetricsInList(updated, newTask.subtaskParentId, simulatedTime);
      updated = res.updatedList;
      parentToSync = res.parentTaskUpdated;
    }
    setTasks(updated);
    saveLocalTasksCache(updated);
    saveTaskToFirebase(newTask).catch(console.error);
    if (parentToSync) {
      saveTaskToFirebase(parentToSync).catch(console.error);
    }

    // Push notification to assigned member (only if assigned to someone else)
    if (newTask.assigneeAccount) {
      const isSelf =
        newTask.assigneeAccount.trim().toLowerCase() ===
        (authSession?.account || '').trim().toLowerCase();
      if (!isSelf) {
        sendPushNotification({
          targetAccount: newTask.assigneeAccount,
          title: `📋 Bạn có task mới từ @${authSession?.account || 'Leader'}`,
          body: `[${newTask.role || 'Task'}] ${newTask.title}`,
          taskId: newTask.id,
          senderAccount: authSession?.account,
          senderName: authSession?.name,
          type: 'TASK_ASSIGNED',
        });
      }
    }
    return newTask;
  };

  const addTasksBatch = (taskDataList: Omit<Task, 'id' | 'orderInMilestone'>[]): Task[] => {
    if (!taskDataList || taskDataList.length === 0) return [];
    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Admin';
    const authorAccount = authSession?.account || 'Admin';
    const authorRole = authSession?.role || 'Admin';
    const creatorDisplay = `${authorName} (@${authorAccount})`;

    const createdList: Task[] = [];
    let workingList = [...tasks];

    taskDataList.forEach((taskData, idx) => {
      const effectiveMilestoneId = taskData.milestoneId || '';
      const milestoneTasks = workingList.filter((t) => t.milestoneId === effectiveMilestoneId);
      const assignedCode =
        taskData.code ||
        generateNextTaskCode({
          milestoneId: effectiveMilestoneId,
          role: taskData.role,
          isSubtask: false,
          existingTasks: workingList,
          milestones,
          roles,
        });

      const pct = taskData.completionPercentage ?? 0;
      let initialStatus: TaskStatus = taskData.status || 'To do';
      if (pct >= 100) {
        initialStatus = 'Done';
      } else if (pct > 0 && initialStatus === 'To do') {
        initialStatus = 'In Progress';
      }

      const safeTitle = ensureTaskTitlePrefix(taskData.title, taskData.role, roles);
      const initialLog: TaskActivityLog = {
        id: `log-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        authorName,
        authorAccount,
        authorRole,
        actionType: 'CREATE',
        summary: `Tự động tạo task họp [${assignedCode}] (${initialStatus} · ${pct}%)`,
      };

      const newTask: Task = {
        ...taskData,
        milestoneId: effectiveMilestoneId,
        code: assignedCode,
        title: safeTitle,
        id: `tsk-${Date.now()}-${idx}-${Math.random().toString(36).substring(2, 5)}`,
        orderInMilestone: milestoneTasks.length + 1,
        status: initialStatus,
        estimatedEffort: Math.min(
          24,
          Math.max(0, taskData.estimatedEffort !== undefined ? Number(taskData.estimatedEffort) || 0 : 1)
        ),
        actualEffort: Math.min(24, Math.max(0, Number(taskData.actualEffort) || 0)),
        memberEfforts: taskData.memberEfforts,
        completionPercentage: pct,
        weekNumber:
          taskData.weekNumber !== undefined
            ? taskData.weekNumber
            : taskData.assigneeAccount
            ? selectedWeek
            : undefined,
        year: taskData.year || selectedYear,
        createdBy: taskData.createdBy || creatorDisplay,
        createdAt: taskData.createdAt || nowIso,
        updatedBy: creatorDisplay,
        updatedAt: nowIso,
        priority: taskData.priority || 'Medium',
        activityLogs:
          Array.isArray(taskData.activityLogs) && taskData.activityLogs.length > 0
            ? taskData.activityLogs
            : [initialLog],
      };

      workingList = [...workingList, newTask];
      createdList.push(newTask);
      saveTaskToFirebase(newTask).catch(console.error);

      if (newTask.assigneeAccount) {
        const isSelf =
          newTask.assigneeAccount.trim().toLowerCase() ===
          (authSession?.account || '').trim().toLowerCase();
        if (!isSelf) {
          sendPushNotification({
            targetAccount: newTask.assigneeAccount,
            senderAccount: authorAccount,
            senderName: authorName,
            title: `Task họp tự động: ${newTask.title}`,
            body: `Đã ghi nhận ${newTask.actualEffort}h tham gia cuộc họp (100% Done).`,
            taskId: newTask.id,
            type: 'TASK_ASSIGNED',
            url: `/task/${encodeURIComponent(newTask.code || newTask.id)}`,
          }).catch(console.error);
        }
      }
    });

    setTasks(workingList);
    saveLocalTasksCache(workingList);
    return createdList;
  };

  // Atomic creation of a Main task along with detailed new subtasks and/or linked existing tasks
  const createGroupWithSubtasks = (
    groupData: Omit<Task, 'id' | 'orderInMilestone'>,
    initialSubtasks: Array<{
      title: string;
      description?: string;
      notes?: string;
      assigneeAccount?: string;
      supporterAccounts?: string[];
      estimatedEffort?: number;
      priority?: 'High' | 'Medium' | 'Low';
      weekNumber?: number;
      startDate?: string;
      endDate?: string;
    }> = [],
    existingTaskIdsToLink: string[] = []
  ): Task => {
    const milestoneTasks = tasks.filter((t) => t.milestoneId === groupData.milestoneId);
    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Admin';
    const authorAccount = authSession?.account || 'Admin';
    const authorRole = authSession?.role || 'Admin';
    const creatorDisplay = `${authorName} (@${authorAccount})`;

    const groupCode = groupData.code || generateNextTaskCode({
      milestoneId: groupData.milestoneId,
      role: groupData.role,
      isSubtask: false,
      existingTasks: tasks,
      milestones,
      roles,
    });

    const validSubs = initialSubtasks.filter((s) => s.title && s.title.trim());
    const validExistingIds = Array.from(new Set(existingTaskIdsToLink)).filter((id) => {
      const target = tasks.find((t) => t.id === id);
      if (!target) return false;
      if (target.isParentTask || target.subtaskParentId || target.isSubtask) return false;
      if (tasks.some((st) => st.subtaskParentId === target.id)) return false;
      return true;
    });
    const totalLinkedCount = validSubs.length + validExistingIds.length;

    const groupId = `tsk-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`;
    const groupTitle = ensureTaskTitlePrefix(groupData.title, groupData.role, roles);
    const groupLog: TaskActivityLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName,
      authorAccount,
      authorRole,
      actionType: 'CREATE',
      summary: `Khởi tạo Main task mới [${groupCode}]${totalLinkedCount > 0 ? ` với ${totalLinkedCount} subtask` : ''}`,
    };

    const newGroup: Task = {
      ...groupData,
      id: groupId,
      code: groupCode,
      title: groupTitle,
      isParentTask: true,
      isSubtask: false,
      subtaskParentId: undefined,
      subtaskParentTitle: undefined,
      subtaskReviewerAccount: undefined,
      isManualOverride: undefined,
      orderInMilestone: milestoneTasks.length + 1,
      estimatedEffort: 0,
      actualEffort: 0,
      memberEfforts: undefined,
      completionPercentage: 0,
      status: 'To do',
      weekNumber: groupData.weekNumber !== undefined ? groupData.weekNumber : (groupData.assigneeAccount ? selectedWeek : undefined),
      year: groupData.year || selectedYear,
      createdBy: groupData.createdBy || creatorDisplay,
      createdAt: groupData.createdAt || nowIso,
      updatedBy: creatorDisplay,
      updatedAt: nowIso,
      priority: groupData.priority || 'Medium',
      activityLogs: [groupLog],
    };

    let workingList: Task[] = [...tasks, newGroup];
    const modifiedTasks: Task[] = [];

    // 1. Link existing standalone tasks into the new Main task (preserving 100% effort & history)
    validExistingIds.forEach((existingId, idx) => {
      const src = workingList.find((t) => t.id === existingId);
      if (!src) return;
      const nextSubCode = generateNextTaskCode({
        milestoneId: newGroup.milestoneId,
        role: src.role || newGroup.role,
        isSubtask: true,
        subtaskParentId: newGroup.id,
        existingTasks: workingList.filter((item) => item.id !== src.id),
        milestones,
        roles,
      });
      const moveLog: TaskActivityLog = {
        id: `log-${Date.now() + idx + 1}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        authorName,
        authorAccount,
        authorRole,
        actionType: 'GENERAL_UPDATE',
        summary: `Gộp vào Main task [${groupCode}] "${groupTitle}" (Mã mới: ${nextSubCode})`,
      };
      const updatedSrc: Task = {
        ...src,
        milestoneId: newGroup.milestoneId,
        code: nextSubCode,
        isSubtask: true,
        subtaskParentId: newGroup.id,
        subtaskParentTitle: newGroup.title,
        subtaskReviewerAccount: newGroup.assigneeAccount || '',
        updatedBy: creatorDisplay,
        updatedAt: nowIso,
        activityLogs: [moveLog, ...(src.activityLogs || [])],
      };
      workingList = workingList.map((t) => (t.id === src.id ? updatedSrc : t));
      modifiedTasks.push(updatedSrc);
    });

    // 2. Create newly authored detailed subtasks inside the Main task
    validSubs.forEach((sub, idx) => {
      const subCode = generateNextTaskCode({
        milestoneId: newGroup.milestoneId,
        role: newGroup.role,
        isSubtask: true,
        subtaskParentId: newGroup.id,
        existingTasks: workingList,
        milestones,
        roles,
      });
      const subId = `tsk-${Date.now() + validExistingIds.length + idx + 1}-${Math.random().toString(36).substring(2, 6)}`;
      const subEst = Math.min(24, Math.max(0.1, Number(sub.estimatedEffort) || 2));
      const subAssignee = (sub.assigneeAccount || '').trim();
      const subSupporters = (sub.supporterAccounts || []).filter(
        (s) => !subAssignee || s.toLowerCase() !== subAssignee.toLowerCase()
      );
      const subTitle = ensureTaskTitlePrefix(sub.title.trim(), newGroup.role, roles);
      const subLog: TaskActivityLog = {
        id: `log-${Date.now() + validExistingIds.length + idx + 1}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        authorName,
        authorAccount,
        authorRole,
        actionType: 'CREATE',
        summary: `Khởi tạo Subtask [${subCode}] trong Main task [${groupCode}]`,
      };
      const subTask: Task = {
        id: subId,
        code: subCode,
        title: subTitle,
        description: sub.description || '',
        notes: sub.notes || undefined,
        role: newGroup.role,
        priority: sub.priority || newGroup.priority || 'Medium',
        estimatedEffort: subEst,
        actualEffort: 0,
        status: 'To do',
        assigneeAccount: subAssignee,
        supporterAccounts: subSupporters.length > 0 ? subSupporters : undefined,
        milestoneId: newGroup.milestoneId,
        orderInMilestone: milestoneTasks.length + 2 + idx,
        completionPercentage: 0,
        weekNumber:
          sub.weekNumber !== undefined
            ? sub.weekNumber
            : newGroup.weekNumber !== undefined
            ? newGroup.weekNumber
            : subAssignee
            ? selectedWeek
            : undefined,
        year: newGroup.year,
        startDate: sub.startDate || newGroup.startDate || undefined,
        endDate: sub.endDate || newGroup.endDate || undefined,
        isSubtask: true,
        subtaskParentId: newGroup.id,
        subtaskParentTitle: newGroup.title,
        subtaskReviewerAccount: newGroup.assigneeAccount || '',
        createdBy: creatorDisplay,
        createdAt: nowIso,
        updatedBy: creatorDisplay,
        updatedAt: nowIso,
        activityLogs: [subLog],
      };
      workingList = [...workingList, subTask];
      modifiedTasks.push(subTask);

      if (subAssignee) {
        const isSelf = subAssignee.toLowerCase() === (authSession?.account || '').trim().toLowerCase();
        if (!isSelf) {
          sendPushNotification({
            targetAccount: subAssignee,
            title: `📋 Bạn có subtask mới từ @${authSession?.account || 'Leader'}`,
            body: `[${subTask.role || 'Task'}] ${subTask.title}`,
            taskId: subTask.id,
            senderAccount: authSession?.account,
            senderName: authSession?.name,
            type: 'TASK_ASSIGNED',
          });
        }
      }
    });

    const synced = syncParentTaskMetricsInList(workingList, newGroup.id, simulatedTime);
    workingList = synced.updatedList;
    const finalGroup = synced.parentTaskUpdated || newGroup;

    setTasks(workingList);
    saveLocalTasksCache(workingList);
    syncTasksToFirebase([finalGroup, ...modifiedTasks]).catch(console.error);
    return finalGroup;
  };

  // Wrap an existing regular task inside a newly created Main task (preserving 100% of the task's effort & history)
  const wrapTaskIntoNewGroup = (
    taskId: string,
    groupTitle: string,
    groupDetails?: Partial<
      Pick<
        Task,
        | 'description'
        | 'notes'
        | 'milestoneId'
        | 'assigneeAccount'
        | 'supporterAccounts'
        | 'role'
        | 'priority'
        | 'weekNumber'
        | 'startDate'
        | 'endDate'
      >
    >
  ): Task | null => {
    const sourceTask = tasks.find((t) => t.id === taskId);
    if (!sourceTask || sourceTask.isParentTask || tasks.some((t) => t.subtaskParentId === taskId)) {
      return null;
    }

    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Admin';
    const authorAccount = authSession?.account || 'Admin';
    const authorRole = authSession?.role || 'Admin';
    const creatorDisplay = `${authorName} (@${authorAccount})`;

    const targetRole = groupDetails?.role || sourceTask.role;
    const targetMilestoneId =
      groupDetails && 'milestoneId' in groupDetails
        ? groupDetails.milestoneId || ''
        : sourceTask.milestoneId;
    const targetAssignee =
      groupDetails && 'assigneeAccount' in groupDetails
        ? groupDetails.assigneeAccount || ''
        : sourceTask.assigneeAccount || '';
    const targetSupporters = (groupDetails?.supporterAccounts || []).filter(
      (a) => !targetAssignee || a.toLowerCase() !== targetAssignee.toLowerCase()
    );
    const targetWeekNumber =
      groupDetails && 'weekNumber' in groupDetails
        ? groupDetails.weekNumber
        : sourceTask.weekNumber;

    const milestoneTasks = tasks.filter((t) => t.milestoneId === targetMilestoneId);
    const groupCode = generateNextTaskCode({
      milestoneId: targetMilestoneId,
      role: targetRole,
      isSubtask: false,
      existingTasks: tasks,
      milestones,
      roles,
    });

    const groupId = `tsk-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`;
    const safeGroupTitle = ensureTaskTitlePrefix(groupTitle.trim() || sourceTask.title, targetRole, roles);
    const groupLog: TaskActivityLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName,
      authorAccount,
      authorRole,
      actionType: 'CREATE',
      summary: `Khởi tạo Main task [${groupCode}] và gộp task [${sourceTask.code || sourceTask.id}] vào bên trong`,
    };

    const newGroup: Task = {
      id: groupId,
      code: groupCode,
      title: safeGroupTitle,
      description: groupDetails?.description ?? '',
      notes: groupDetails?.notes || undefined,
      role: targetRole,
      priority: groupDetails?.priority || sourceTask.priority || 'Medium',
      assigneeAccount: targetAssignee,
      supporterAccounts: targetSupporters.length > 0 ? targetSupporters : undefined,
      milestoneId: targetMilestoneId,
      orderInMilestone: sourceTask.orderInMilestone || milestoneTasks.length + 1,
      estimatedEffort: 0,
      actualEffort: 0,
      completionPercentage: 0,
      status: 'To do',
      weekNumber: targetWeekNumber,
      year: sourceTask.year || selectedYear,
      startDate: groupDetails?.startDate || undefined,
      endDate: groupDetails?.endDate || undefined,
      isParentTask: true,
      createdBy: creatorDisplay,
      createdAt: nowIso,
      updatedBy: creatorDisplay,
      updatedAt: nowIso,
      activityLogs: [groupLog],
    };

    const listWithGroup = [...tasks, newGroup];
    const nextSubCode = generateNextTaskCode({
      milestoneId: targetMilestoneId,
      role: sourceTask.role,
      isSubtask: true,
      subtaskParentId: newGroup.id,
      existingTasks: listWithGroup.filter((item) => item.id !== sourceTask.id),
      milestones,
      roles,
    });

    const moveLog: TaskActivityLog = {
      id: `log-${Date.now() + 1}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName,
      authorAccount,
      authorRole,
      actionType: 'GENERAL_UPDATE',
      summary: `Chuyển vào Main task [${groupCode}] "${safeGroupTitle}" (Mã mới: ${nextSubCode})`,
    };

    const updatedSource: Task = {
      ...sourceTask,
      milestoneId: targetMilestoneId,
      code: nextSubCode,
      isSubtask: true,
      subtaskParentId: newGroup.id,
      subtaskParentTitle: safeGroupTitle,
      subtaskReviewerAccount: newGroup.assigneeAccount || '',
      updatedBy: creatorDisplay,
      updatedAt: nowIso,
      activityLogs: [moveLog, ...(sourceTask.activityLogs || [])],
    };

    let finalTasks = listWithGroup.map((t) => (t.id === sourceTask.id ? updatedSource : t));
    const synced = syncParentTaskMetricsInList(finalTasks, newGroup.id, simulatedTime);
    finalTasks = synced.updatedList;
    const finalGroup = synced.parentTaskUpdated || newGroup;

    setTasks(finalTasks);
    saveLocalTasksCache(finalTasks);
    syncTasksToFirebase([finalGroup, updatedSource]).catch(console.error);
    sahoToast.success(`Đã tạo Main task [${groupCode}] và đưa task vào bên trong!`);
    return finalGroup;
  };

  // Acknowledge & clean up legacy own effort previously recorded on an existing Main task
  const dismissGroupLegacyEffort = (groupId: string) => {
    const target = tasks.find((t) => t.id === groupId);
    if (!target) return;
    const subtasks = tasks.filter((t) => t.subtaskParentId === groupId);
    const metrics = calculateParentMetrics({ ...target, isParentTask: true }, subtasks);
    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Thành viên';
    const authorAccount = authSession?.account || 'member';
    const authorRole = authSession?.role || 'Member';
    const logEntry: TaskActivityLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName,
      authorAccount,
      authorRole,
      actionType: 'GENERAL_UPDATE',
      summary: `Xác nhận đã sắp xếp lại effort cho các subtask và xóa effort riêng cũ trên Main task`,
    };
    const cleanedGroup: Task = {
      ...target,
      isParentTask: true,
      actualEffort: metrics.totalActualEffort,
      estimatedEffort: metrics.totalEstimatedEffort,
      memberEfforts: Object.keys(metrics.memberEfforts).length > 0 ? metrics.memberEfforts : undefined,
      legacyParentEffort: undefined,
      legacyEffortResolved: true,
      updatedBy: `${authorName} (@${authorAccount})`,
      updatedAt: nowIso,
      activityLogs: [logEntry, ...(target.activityLogs || [])],
    };
    const nextList = tasks.map((t) => (t.id === groupId ? cleanedGroup : t));
    setTasks(nextList);
    saveLocalTasksCache(nextList);
    saveTaskToFirebase(cleanedGroup).catch(console.error);
    sahoToast.success('Đã dọn effort riêng cũ trên Main task!');
  };

  const updateTask = (id: string, updates: Partial<Task>, options?: { skipLog?: boolean }) => {
    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Thành viên';
    const authorAccount = authSession?.account || 'member';
    const authorRole = authSession?.role || 'Member';
    const updaterDisplay = `${authorName} (@${authorAccount})`;

    // Guardrail: `weeklyHistory` map is strictly immutable in normal task updates
    // and can NEVER be modified by regular code paths (Admin-only via dedicated UI API).
    const { weeklyHistory: _ignoredWeeklyHistory, ...restUpdates } = updates;
    let targetTaskUpdated: Task | null = null;

    const targetObj = tasks.find((item) => item.id === id);
    const targetHasSubtasks = Boolean(targetObj?.isParentTask) || tasks.some((item) => item.subtaskParentId === id);

    let updated = tasks.map((t) => {
      if (t.id !== id) return t;

      const safeUpdates: Partial<Task> = { ...restUpdates };

      if (safeUpdates.title !== undefined || safeUpdates.role !== undefined) {
        const nextRole = safeUpdates.role || t.role;
        const rawTitle = safeUpdates.title !== undefined ? safeUpdates.title : t.title;
        safeUpdates.title = ensureTaskTitlePrefix(rawTitle, nextRole, roles);
      }

      // Parent container tasks with subtasks act strictly as folders:
      // never allow direct edits to effort, progress, status, or manual override.
      if (targetHasSubtasks) {
        delete safeUpdates.estimatedEffort;
        delete safeUpdates.actualEffort;
        delete safeUpdates.completionPercentage;
        delete safeUpdates.status;
        delete safeUpdates.memberEfforts;
        delete safeUpdates.isManualOverride;
        delete safeUpdates.lastSubmittedAt;
        delete safeUpdates.isSubmittedLate;
      } else {
        if (safeUpdates.estimatedEffort !== undefined) {
          safeUpdates.estimatedEffort = Math.min(24, Math.max(0, Number(safeUpdates.estimatedEffort) || 0));
        }
        if (safeUpdates.actualEffort !== undefined) {
          safeUpdates.actualEffort = Math.min(24, Math.max(0, Number(safeUpdates.actualEffort) || 0));
        }

        // If completionPercentage is explicitly set to 0 or is 0, ensure actualEffort is 0 and status is To do (cannot be Done)
        const effectivePct = safeUpdates.completionPercentage !== undefined ? safeUpdates.completionPercentage : (t.completionPercentage || 0);
        let nextStatus: TaskStatus = safeUpdates.status || t.status || 'To do';
        if (effectivePct === 0 || safeUpdates.actualEffort === 0) {
          safeUpdates.actualEffort = 0;
          if (safeUpdates.memberEfforts === undefined && t.memberEfforts) {
            const clearedMemberEfforts: Record<string, number> = {};
            Object.keys(t.memberEfforts).forEach((k) => { clearedMemberEfforts[k] = 0; });
            safeUpdates.memberEfforts = clearedMemberEfforts;
          }
          if (nextStatus === 'Done') {
            nextStatus = 'To do';
          }
        } else if (effectivePct >= 100) {
          nextStatus = 'Done';
        } else if (effectivePct > 0 && effectivePct < 100) {
          if (nextStatus === 'To do') {
            nextStatus = 'In Progress';
          }
        }
        safeUpdates.status = nextStatus;

        // Auto start date / end date handling when not explicitly provided
        const todayStr = getTodayDateOnlyString(simulatedTime);
        if (effectivePct > 0 || nextStatus === 'In Progress') {
          if (safeUpdates.startDate === undefined && !t.startDate) {
            safeUpdates.startDate = todayStr;
          }
        }
        if (effectivePct >= 100 || nextStatus === 'Done') {
          if (safeUpdates.startDate === undefined && !t.startDate) {
            safeUpdates.startDate = todayStr;
          }
          if (safeUpdates.endDate === undefined && !t.endDate) {
            safeUpdates.endDate = todayStr;
          }
        }
      }

      // Auto-assign week when assigning member to an unassigned or backlog task if weekNumber is not explicitly provided
      if (
        safeUpdates.assigneeAccount &&
        safeUpdates.assigneeAccount.trim() !== '' &&
        (!t.assigneeAccount || t.assigneeAccount.trim() === '' || !t.weekNumber) &&
        safeUpdates.weekNumber === undefined
      ) {
        safeUpdates.weekNumber = selectedWeek;
        safeUpdates.year = selectedYear;
      }

      // Hierarchical Task Code & Subtask->Parent Milestone Inheritance
      let nextCode = safeUpdates.code !== undefined ? safeUpdates.code : t.code;
      const isBecomingSubtask = safeUpdates.subtaskParentId && safeUpdates.subtaskParentId !== t.subtaskParentId;
      const isDetachingSubtask =
        (safeUpdates.subtaskParentId === '' || safeUpdates.subtaskParentId === null || safeUpdates.isSubtask === false) &&
        Boolean(t.subtaskParentId);
      const effectiveParentIdForMilestone = isBecomingSubtask
        ? safeUpdates.subtaskParentId
        : isDetachingSubtask
        ? undefined
        : safeUpdates.subtaskParentId !== undefined
        ? safeUpdates.subtaskParentId
        : t.subtaskParentId;
      // Whenever a task is attached to a Main task, it strictly follows that Main task's Milestone
      if (effectiveParentIdForMilestone) {
        const parentTaskObj = tasks.find((p) => p.id === effectiveParentIdForMilestone);
        if (parentTaskObj) {
          const parentMsId = parentTaskObj.milestoneId || '';
          if (isBecomingSubtask || (safeUpdates.milestoneId !== undefined && safeUpdates.milestoneId !== parentMsId)) {
            safeUpdates.milestoneId = parentMsId;
          }
        }
      }
      const isMilestoneChanged = safeUpdates.milestoneId !== undefined && safeUpdates.milestoneId !== t.milestoneId;
      const isRoleChanged = safeUpdates.role !== undefined && safeUpdates.role !== t.role;

      if (!safeUpdates.code && (isBecomingSubtask || isDetachingSubtask || isMilestoneChanged || isRoleChanged || !t.code)) {
        const effectiveMilestoneId = safeUpdates.milestoneId !== undefined ? safeUpdates.milestoneId : t.milestoneId;
        const effectiveRole = safeUpdates.role || t.role;
        const effectiveIsSubtask = isBecomingSubtask
          ? true
          : isDetachingSubtask
          ? false
          : Boolean(safeUpdates.isSubtask !== undefined ? safeUpdates.isSubtask : t.isSubtask);
        const effectiveParentId = isBecomingSubtask
          ? safeUpdates.subtaskParentId
          : isDetachingSubtask
          ? undefined
          : safeUpdates.subtaskParentId !== undefined
          ? safeUpdates.subtaskParentId
          : t.subtaskParentId;

        nextCode = generateNextTaskCode({
          milestoneId: effectiveMilestoneId,
          role: effectiveRole,
          isSubtask: effectiveIsSubtask,
          subtaskParentId: effectiveParentId,
          existingTasks: tasks.filter((item) => item.id !== t.id),
          milestones,
          roles,
        });
        safeUpdates.code = nextCode;
      }

      if (options?.skipLog) {
        targetTaskUpdated = {
          ...t,
          ...safeUpdates,
          code: nextCode,
          weeklyHistory: t.weeklyHistory,
          updatedAt: nowIso,
          updatedBy: updaterDisplay,
        };
        if ('weekNumber' in safeUpdates && (safeUpdates.weekNumber === undefined || safeUpdates.weekNumber === null)) {
          delete (targetTaskUpdated as any).weekNumber;
        }
        if ('requestedWeekNumber' in safeUpdates && (safeUpdates.requestedWeekNumber === undefined || safeUpdates.requestedWeekNumber === null)) {
          delete (targetTaskUpdated as any).requestedWeekNumber;
        }
        return targetTaskUpdated;
      }

      const changes: string[] = [];
      if (nextCode && nextCode !== t.code) {
        changes.push(`Mã task: "${t.code || 'Chưa có'}" ➔ "${nextCode}"`);
      }
      if (safeUpdates.status && safeUpdates.status !== t.status) {
        changes.push(`Trạng thái: "${t.status}" ➔ "${safeUpdates.status}"`);
      }
      if (safeUpdates.completionPercentage !== undefined && safeUpdates.completionPercentage !== t.completionPercentage) {
        changes.push(`Tiến độ: ${t.completionPercentage}% ➔ ${safeUpdates.completionPercentage}%`);
      }
      if (safeUpdates.actualEffort !== undefined && safeUpdates.actualEffort !== t.actualEffort) {
        changes.push(`Effort thực tế: ${t.actualEffort}h ➔ ${safeUpdates.actualEffort}h`);
      }
      if (safeUpdates.estimatedEffort !== undefined && safeUpdates.estimatedEffort !== t.estimatedEffort) {
        changes.push(`Effort ước tính: ${t.estimatedEffort}h ➔ ${safeUpdates.estimatedEffort}h`);
      }
      if (safeUpdates.startDate !== undefined && safeUpdates.startDate !== t.startDate) {
        changes.push(`Ngày bắt đầu: "${formatDateOnlyDisplay(t.startDate) || 'Chưa đặt'}" ➔ "${formatDateOnlyDisplay(safeUpdates.startDate) || 'Chưa đặt'}"`);
      }
      if (safeUpdates.endDate !== undefined && safeUpdates.endDate !== t.endDate) {
        changes.push(`Ngày hoàn thành: "${formatDateOnlyDisplay(t.endDate) || 'Chưa đặt'}" ➔ "${formatDateOnlyDisplay(safeUpdates.endDate) || 'Chưa đặt'}"`);
      }
      if (safeUpdates.assigneeAccount !== undefined && safeUpdates.assigneeAccount !== t.assigneeAccount) {
        changes.push(`Người phụ trách: ${t.assigneeAccount || 'Chưa gán'} ➔ ${safeUpdates.assigneeAccount || 'Chưa gán'}`);
      }
      if (safeUpdates.weekNumber !== undefined && safeUpdates.weekNumber !== t.weekNumber) {
        const oldW = t.weekNumber ? `Tuần ${t.weekNumber}` : 'Kho Backlog';
        const newW = safeUpdates.weekNumber ? `Tuần ${safeUpdates.weekNumber}` : 'Kho Backlog';
        changes.push(`Kế hoạch: ${oldW} ➔ ${newW}`);
      }
      if (safeUpdates.priority && safeUpdates.priority !== t.priority) {
        changes.push(`Độ ưu tiên: ${t.priority || 'Medium'} ➔ ${safeUpdates.priority}`);
      }
      if (safeUpdates.description !== undefined && safeUpdates.description !== t.description) {
        changes.push(`Cập nhật mô tả & hướng dẫn kỹ thuật`);
      }
      if (safeUpdates.title && safeUpdates.title !== t.title) {
        changes.push(`Đổi tiêu đề: "${safeUpdates.title}"`);
      }
      if (safeUpdates.notes !== undefined && safeUpdates.notes !== t.notes) {
        changes.push(`Cập nhật ghi chú trao đổi`);
      }
      if (safeUpdates.role && safeUpdates.role !== t.role) {
        changes.push(`Chuyên môn (Role): ${t.role} ➔ ${safeUpdates.role}`);
      }
      if (safeUpdates.assignmentRequestStatus && safeUpdates.assignmentRequestStatus !== t.assignmentRequestStatus) {
        if (safeUpdates.assignmentRequestStatus === 'PENDING') {
          changes.push(`Yêu cầu nhận task bởi @${safeUpdates.assignmentRequestedBy || authorAccount}`);
        } else if (safeUpdates.assignmentRequestStatus === 'APPROVED') {
          changes.push(`Duyệt phân công task cho @${t.assignmentRequestedBy || t.assigneeAccount}`);
        } else if (safeUpdates.assignmentRequestStatus === 'REJECTED') {
          changes.push(`Từ chối yêu cầu nhận task`);
        }
      }

      const summary = changes.length > 0 ? changes.join(' • ') : 'Cập nhật thông tin task';
      const logEntry: TaskActivityLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        authorName,
        authorAccount,
        authorRole,
        actionType: 'GENERAL_UPDATE',
        summary,
      };

      const existingLogs = Array.isArray(t.activityLogs) ? t.activityLogs : [];

      targetTaskUpdated = {
        ...t,
        ...safeUpdates,
        weeklyHistory: t.weeklyHistory,
        updatedAt: nowIso,
        updatedBy: updaterDisplay,
        activityLogs: [logEntry, ...existingLogs],
      };
      if ('weekNumber' in safeUpdates && (safeUpdates.weekNumber === undefined || safeUpdates.weekNumber === null)) {
        delete (targetTaskUpdated as any).weekNumber;
      }
      if ('requestedWeekNumber' in safeUpdates && (safeUpdates.requestedWeekNumber === undefined || safeUpdates.requestedWeekNumber === null)) {
        delete (targetTaskUpdated as any).requestedWeekNumber;
      }
      return targetTaskUpdated;
    });

    // Synchronize parent tasks if a subtask was updated or linked/unlinked
    const parentsToSync = new Set<string>();
    const currentTaskBeforeUpdate = tasks.find((t) => t.id === id);

    // Trigger festive completion burst when a task transitions to 100% / DONE
    if (targetTaskUpdated && currentTaskBeforeUpdate) {
      const wasDone =
        (currentTaskBeforeUpdate.completionPercentage ?? 0) >= 100 ||
        currentTaskBeforeUpdate.status === 'Done';
      const isNowDone =
        ((targetTaskUpdated as Task).completionPercentage ?? 0) >= 100 ||
        (targetTaskUpdated as Task).status === 'Done';
      if (!wasDone && isNowDone) {
        triggerSeasonalBurst();
      }
    }
    if (currentTaskBeforeUpdate?.subtaskParentId) {
      parentsToSync.add(currentTaskBeforeUpdate.subtaskParentId);
    }
    if (restUpdates.subtaskParentId) {
      parentsToSync.add(restUpdates.subtaskParentId);
    }
    if (targetTaskUpdated && (targetTaskUpdated as Task).subtaskParentId) {
      parentsToSync.add((targetTaskUpdated as Task).subtaskParentId!);
    }

    const parentsUpdated: Task[] = [];
    parentsToSync.forEach((parentId) => {
      if (parentId === id) return;
      const res = syncParentTaskMetricsInList(updated, parentId, simulatedTime);
      updated = res.updatedList;
      if (res.parentTaskUpdated) {
        parentsUpdated.push(res.parentTaskUpdated);
      }
    });

    // Propagate Main task milestoneId and/or code changes to ALL child subtasks
    if (targetTaskUpdated) {
      const updatedParent = targetTaskUpdated as Task;
      const parentCodeChanged =
        Boolean(currentTaskBeforeUpdate?.code) && updatedParent.code !== currentTaskBeforeUpdate?.code;
      const parentMilestoneChanged =
        (updatedParent.milestoneId || '') !== (currentTaskBeforeUpdate?.milestoneId || '');

      if (parentCodeChanged || parentMilestoneChanged) {
        const newParentCode = updatedParent.code || '';
        const baseParentCode = newParentCode ? newParentCode.split('.')[0] : '';
        const newParentMilestoneId = updatedParent.milestoneId || '';
        const targetMilestoneObj = newParentMilestoneId
          ? milestones.find((m) => m.id === newParentMilestoneId)
          : undefined;
        const msChangeSummary = targetMilestoneObj
          ? `Chuyển vào Milestone "${targetMilestoneObj.title}" theo Main task`
          : `Đưa ra Ngoài Milestone theo Main task`;

        const childrenToSync: Task[] = [];
        let subSeq = 0;
        updated = updated.map((item) => {
          if (item.subtaskParentId === id) {
            subSeq += 1;
            const parsed = parseTaskCode(item.code);
            const subIdx = parsed?.subIndex || subSeq;
            const newChildCode =
              baseParentCode && parentCodeChanged
                ? `${baseParentCode}.${String(subIdx).padStart(2, '0')}`
                : item.code;
            const childMilestoneDiff = (item.milestoneId || '') !== newParentMilestoneId;
            const childCodeDiff = Boolean(newChildCode && item.code !== newChildCode);

            if (childMilestoneDiff || childCodeDiff) {
              const childLogs = Array.isArray(item.activityLogs) ? item.activityLogs : [];
              const cascadeLog: TaskActivityLog | null = childMilestoneDiff
                ? {
                    id: `log-${Date.now()}-${subSeq}-${Math.random().toString(36).substring(2, 6)}`,
                    timestamp: nowIso,
                    authorName,
                    authorAccount,
                    authorRole,
                    actionType: 'GENERAL_UPDATE',
                    summary: childCodeDiff
                      ? `${msChangeSummary} • Mã task: "${item.code || 'Chưa có'}" ➔ "${newChildCode}"`
                      : msChangeSummary,
                  }
                : null;

              const childUpdated: Task = {
                ...item,
                milestoneId: newParentMilestoneId,
                code: newChildCode,
                updatedAt: nowIso,
                updatedBy: updaterDisplay,
                activityLogs: cascadeLog ? [cascadeLog, ...childLogs] : childLogs,
              };
              childrenToSync.push(childUpdated);
              return childUpdated;
            }
          }
          return item;
        });
        childrenToSync.forEach((c) => saveTaskToFirebase(c).catch(console.error));
      }
    }

    setTasks(updated);
    saveLocalTasksCache(updated);
    if (targetTaskUpdated) {
      saveTaskToFirebase(targetTaskUpdated).catch(console.error);
    }

    parentsUpdated.forEach((p) => {
      saveTaskToFirebase(p).catch(console.error);
    });

    // Push notification if assignee was changed or assigned
    const currentTask = tasks.find((t) => t.id === id);
    if (
      updates.assigneeAccount &&
      currentTask &&
      updates.assigneeAccount !== currentTask.assigneeAccount
    ) {
      const isSelf =
        updates.assigneeAccount.trim().toLowerCase() ===
        (authSession?.account || '').trim().toLowerCase();
      if (!isSelf) {
        sendPushNotification({
          targetAccount: updates.assigneeAccount,
          title: `🔄 Bạn được giao task từ @${authSession?.account || 'Leader'}`,
          body: `[${currentTask.role || 'Task'}] ${currentTask.title}`,
          taskId: id,
          senderAccount: authSession?.account,
          senderName: authSession?.name,
          type: 'TASK_ASSIGNED',
        });
      }
    }
  };

  const updateTaskNotes = (taskId: string, notes: string, options?: UpdateTaskNotesOptions) => {
    const task = tasks.find((t) => t.id === taskId);
    const rootId = task?.parentTaskId || taskId;
    const relatedTasks = tasks.filter((t) => t.id === taskId || t.id === rootId || t.parentTaskId === rootId);
    relatedTasks.forEach((t) => {
      updateTask(t.id, { notes }, { skipLog: t.id !== taskId });
      markNoteAsRead(t.id, notes);
    });

    // If this is a recall, edit, or explicit skip -> DO NOT dispatch any notifications!
    if (options?.skipNotification || options?.isRecall || options?.isEdit) {
      return;
    }

    if (!task) return;

    const currentAccount = (authSession?.account || '').trim().toLowerCase();

    // Determine the exact new comment content
    let rawCommentText = '';
    if (options?.newCommentContent && options.newCommentContent.trim()) {
      rawCommentText = options.newCommentContent.trim();
    } else {
      const lastLine = splitNotesIntoEntries(notes).pop() || '';
      const parsed = parseNoteLine(lastLine, authSession);
      // Safety check: only send notification if the last line was authored by the current user
      const isAuthoredByMe =
        parsed.isMyMessage ||
        (authSession?.name && parsed.baseAuthor.toLowerCase().includes(authSession.name.toLowerCase())) ||
        (authSession?.account && parsed.baseAuthor.toLowerCase().includes(authSession.account.toLowerCase()));

      if (!isAuthoredByMe) {
        return;
      }
      rawCommentText = parsed.messageBody.trim();
    }

    if (!rawCommentText) return;

    // Accounts newly tagged in this specific message
    const currentLineMentions = new Set(
      extractMentions(rawCommentText, users).map((a) => a.toLowerCase().trim())
    );

    // All participants in the discussion thread (assignee, creator, previous commenters, previously tagged)
    const allParticipants = extractDiscussionParticipants(notes, task, users);

    const alreadyNotified = new Set<string>();

    allParticipants.forEach((participantAcc) => {
      const lowerAcc = participantAcc.toLowerCase().trim();
      if (lowerAcc === currentAccount) return; // Don't notify the sender themselves
      if (alreadyNotified.has(lowerAcc)) return;

      alreadyNotified.add(lowerAcc);

      // If directly tagged in this latest message -> use mention notification style
      const isDirectlyTagged = currentLineMentions.has(lowerAcc);

      sendPushNotification({
        targetAccount: participantAcc,
        title: isDirectlyTagged
          ? `🏷️ @${authSession?.account || 'Thành viên'} đã nhắc tên bạn trong task`
          : `💬 @${authSession?.account || 'Thành viên'} vừa gửi phản hồi trong task`,
        body: `[${task.title}]: "${rawCommentText.slice(0, 80)}"`,
        taskId: taskId,
        senderAccount: authSession?.account,
        senderName: authSession?.name,
        type: 'TASK_NOTE',
      });
    });
  };

  const duplicateTask = (taskId: string): Task | undefined => {
    const taskToClone = tasks.find((t) => t.id === taskId);
    if (!taskToClone) return undefined;

    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Admin';
    const authorAccount = authSession?.account || 'Admin';
    const authorRole = authSession?.role || 'Admin';
    const creatorDisplay = `${authorName} (@${authorAccount})`;

    const initialLog: TaskActivityLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName,
      authorAccount,
      authorRole,
      actionType: 'CREATE',
      summary: `Khởi tạo bằng cách nhân bản từ task "${taskToClone.title}"`,
    };

    const milestoneTasks = taskToClone.milestoneId
      ? tasks.filter((t) => t.milestoneId === taskToClone.milestoneId)
      : [];

    const newCode = generateNextTaskCode({
      milestoneId: taskToClone.milestoneId,
      role: taskToClone.role,
      isSubtask: Boolean(taskToClone.isSubtask || taskToClone.subtaskParentId),
      subtaskParentId: taskToClone.subtaskParentId,
      existingTasks: tasks,
      milestones,
      roles,
    });

    const isSubtaskClone = Boolean(taskToClone.isSubtask || taskToClone.subtaskParentId);
    const clonedWeekNumber =
      taskToClone.weekNumber !== undefined ? selectedWeek : undefined;

    // Chỉ nhân bản đúng các thông tin cốt lõi (tiêu đề, mô tả, người phụ trách, giờ estimate, role, milestone/subtask),
    // tuyệt đối KHÔNG copy weeklyHistory, parentTaskId, memberEfforts, startDate/endDate, notes, activityLogs cũ...
    const newTask: Task = {
      id: `tsk-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      code: newCode,
      title: `${taskToClone.title} (Copy)`,
      description: taskToClone.description || '',
      role: taskToClone.role,
      priority: taskToClone.priority || 'Medium',
      assigneeAccount: taskToClone.assigneeAccount || '',
      estimatedEffort: Number(taskToClone.estimatedEffort) || 0,
      actualEffort: 0,
      status: 'To do',
      milestoneId: taskToClone.milestoneId || '',
      orderInMilestone: milestoneTasks.length + 1,
      completionPercentage: 0,
      ...(clonedWeekNumber !== undefined ? { weekNumber: clonedWeekNumber } : {}),
      year: selectedYear,
      notes: '',
      ...(isSubtaskClone
        ? {
            isSubtask: true,
            subtaskParentId: taskToClone.subtaskParentId,
            ...(taskToClone.subtaskParentTitle ? { subtaskParentTitle: taskToClone.subtaskParentTitle } : {}),
            ...(taskToClone.subtaskReviewerAccount ? { subtaskReviewerAccount: taskToClone.subtaskReviewerAccount } : {}),
          }
        : {}),
      createdBy: creatorDisplay,
      createdAt: nowIso,
      updatedBy: creatorDisplay,
      updatedAt: nowIso,
      activityLogs: [initialLog],
    };

    const originalIndex = tasks.findIndex((t) => t.id === taskId);
    const updated = [...tasks];
    if (originalIndex >= 0) {
      updated.splice(originalIndex + 1, 0, newTask);
    } else {
      updated.push(newTask);
    }

    setTasks(updated);
    saveLocalTasksCache(updated);
    saveTaskToFirebase(newTask).catch(console.error);
    return newTask;
  };

  const restoreTaskSnapshotsInternal = async (snapshots: Task[], silentToast: boolean = false) => {
    if (!snapshots || snapshots.length === 0) return;
    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Người dùng';
    const authorAccount = authSession?.account || 'user';
    const authorRole = authSession?.role || 'Member';

    const restoredList: Task[] = snapshots.map((snap) => {
      const logEntry: TaskActivityLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        authorName,
        authorAccount,
        authorRole,
        actionType: 'GENERAL_UPDATE',
        summary: 'Khôi phục đầu việc từ Thùng rác',
      };
      return {
        ...snap,
        updatedAt: nowIso,
        updatedBy: `${authorName} (@${authorAccount})`,
        activityLogs: [logEntry, ...(snap.activityLogs || [])],
      };
    });

    const restoredIds = restoredList.map((t) => t.id);
    const restoredIdSet = new Set(restoredIds);
    removeDeletedTaskIds(restoredIds);

    let parentsToSyncList: Task[] = [];
    setTasks((prev) => {
      const existingIds = new Set(prev.map((t) => t.id));
      let next = [...prev, ...restoredList.filter((t) => !existingIds.has(t.id))];
      const parentIds = new Set<string>();
      restoredList.forEach((t) => {
        if (t.subtaskParentId) parentIds.add(t.subtaskParentId);
      });
      parentIds.forEach((pid) => {
        const res = syncParentTaskMetricsInList(next, pid, simulatedTime);
        next = res.updatedList;
        if (res.parentTaskUpdated) parentsToSyncList.push(res.parentTaskUpdated);
      });
      saveLocalTasksCache(next);
      return next;
    });

    setDeletedTasks((prev) => prev.filter((r) => !restoredIdSet.has(r.id)));

    const updatesObj: Record<string, any> = {};
    restoredList.forEach((t) => {
      updatesObj[`${DB_ROOT_NODE}/tasks/${t.id}`] = sanitizeForFirebase(t);
      updatesObj[`${DB_ROOT_NODE}/deletedTasks/${t.id}`] = null;
    });
    parentsToSyncList.forEach((p) => {
      updatesObj[`${DB_ROOT_NODE}/tasks/${p.id}`] = sanitizeForFirebase(p);
    });
    await update(ref(database), updatesObj);

    if (!silentToast) {
      sahoToast.success(
        restoredList.length === 1
          ? 'Đã khôi phục đầu việc'
          : `Đã khôi phục ${restoredList.length} đầu việc`,
        restoredList.length === 1
          ? restoredList[0].title
          : 'Các đầu việc đã được đưa trở lại danh sách làm việc.'
      );
    }
  };

  const restoreDeletedTask = async (taskId: string) => {
    const rec = deletedTasks.find((r) => r.id === taskId);
    if (!rec?.taskSnapshot) return;
    await restoreTaskSnapshotsInternal([rec.taskSnapshot]);
  };

  const restoreDeletedTasks = async (taskIds: string[]) => {
    if (!taskIds || taskIds.length === 0) return;
    const idSet = new Set(taskIds);
    const snaps = deletedTasks
      .filter((r) => idSet.has(r.id) && r.taskSnapshot)
      .map((r) => r.taskSnapshot!);
    if (snaps.length === 0) return;
    await restoreTaskSnapshotsInternal(snaps);
  };

  const permanentlyDeleteTask = async (taskId: string) => {
    setDeletedTasks((prev) => prev.filter((r) => r.id !== taskId));
    removeDeletedTaskIds([taskId]);
    await remove(ref(database, `${DB_ROOT_NODE}/deletedTasks/${taskId}`));
    sahoToast.info('Đã xóa vĩnh viễn đầu việc khỏi Thùng rác');
  };

  const emptyTrash = async (taskIds?: string[]) => {
    const targetRecords =
      taskIds && taskIds.length > 0
        ? deletedTasks.filter((r) => taskIds.includes(r.id))
        : deletedTasks;
    if (targetRecords.length === 0) return;

    const targetIds = targetRecords.map((r) => r.id);
    const idSet = new Set(targetIds);
    setDeletedTasks((prev) => prev.filter((r) => !idSet.has(r.id)));
    removeDeletedTaskIds(targetIds);

    const updatesObj: Record<string, null> = {};
    targetIds.forEach((id) => {
      updatesObj[`${DB_ROOT_NODE}/deletedTasks/${id}`] = null;
    });
    await update(ref(database), updatesObj);
    sahoToast.info(`Đã dọn sạch ${targetIds.length} đầu việc khỏi Thùng rác`);
  };

  const deleteTask = (id: string) => {
    const taskToDelete = tasks.find((t) => t.id === id);
    if (!taskToDelete) return;
    const snapshotCopy: Task = JSON.parse(JSON.stringify(taskToDelete));

    // Rule 3: Detach & Promote subtasks when deleting a parent task
    const promotedSubtasks = promoteSubtasksToStandalone(
      id,
      tasks,
      milestones,
      {
        name: authSession?.name || 'Admin',
        account: authSession?.account || 'admin',
        role: authSession?.role || 'Admin',
      },
      roles
    );

    const promotedMap = new Map(promotedSubtasks.map((p) => [p.id, p]));
    let updated = tasks
      .filter((t) => t.id !== id)
      .map((t) => promotedMap.get(t.id) || t);

    let parentToSync: Task | null = null;
    if (taskToDelete?.subtaskParentId) {
      const res = syncParentTaskMetricsInList(updated, taskToDelete.subtaskParentId, simulatedTime);
      updated = res.updatedList;
      parentToSync = res.parentTaskUpdated;
    }

    const nowIso = new Date().toISOString();
    const trashRecord: DeletedTaskRecord = {
      id,
      deletedAt: nowIso,
      deletedBy: authSession?.account || 'user',
      deletedByName: authSession?.name,
      expiresAt: new Date(
        Date.now() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000
      ).toISOString(),
      taskSnapshot: snapshotCopy,
    };

    setTasks(updated);
    saveLocalTasksCache(updated);
    setDeletedTasks((prev) => [trashRecord, ...prev.filter((r) => r.id !== id)]);
    deleteTaskFromFirebase(id, authSession?.account, snapshotCopy, authSession?.name).catch(console.error);
    if (parentToSync) {
      saveTaskToFirebase(parentToSync).catch(console.error);
    }
    promotedSubtasks.forEach((p) => saveTaskToFirebase(p).catch(console.error));

    sahoToast.show({
      variant: 'warning',
      title: 'Đã chuyển vào Thùng rác',
      description: `"${taskToDelete.title}" • Tự xóa sau ${TRASH_RETENTION_DAYS} ngày`,
      duration: 15000,
      action: {
        label: 'Hoàn tác',
        onClick: () => {
          restoreTaskSnapshotsInternal([snapshotCopy]).catch(console.error);
        },
      },
    });
  };

  const deleteTasks = (ids: string[]) => {
    if (!ids || ids.length === 0) return;
    const idSet = new Set(ids);
    const snapshotsMap = new Map<string, Task>();
    const snapshotsList: Task[] = [];
    const parentsToSync = new Set<string>();
    tasks.forEach((t) => {
      if (idSet.has(t.id)) {
        const copy: Task = JSON.parse(JSON.stringify(t));
        snapshotsMap.set(t.id, copy);
        snapshotsList.push(copy);
        if (t.subtaskParentId) {
          parentsToSync.add(t.subtaskParentId);
        }
      }
    });
    if (snapshotsList.length === 0) return;

    // Rule 3: Detach & Promote subtasks for all deleted parents
    let promotedSubtasksTotal: Task[] = [];
    ids.forEach((pId) => {
      const promoted = promoteSubtasksToStandalone(
        pId,
        tasks,
        milestones,
        {
          name: authSession?.name || 'Admin',
          account: authSession?.account || 'admin',
          role: authSession?.role || 'Admin',
        },
        roles
      );
      if (promoted.length > 0) {
        promotedSubtasksTotal.push(...promoted);
      }
    });

    const promotedMap = new Map(promotedSubtasksTotal.map((p) => [p.id, p]));
    let updated = tasks
      .filter((t) => !idSet.has(t.id))
      .map((t) => promotedMap.get(t.id) || t);

    const parentsUpdated: Task[] = [];
    parentsToSync.forEach((parentId) => {
      if (!idSet.has(parentId)) {
        const res = syncParentTaskMetricsInList(updated, parentId, simulatedTime);
        updated = res.updatedList;
        if (res.parentTaskUpdated) parentsUpdated.push(res.parentTaskUpdated);
      }
    });

    const nowIso = new Date().toISOString();
    const expiresAt = new Date(
      Date.now() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();
    const newTrashRecords: DeletedTaskRecord[] = snapshotsList.map((snap) => ({
      id: snap.id,
      deletedAt: nowIso,
      deletedBy: authSession?.account || 'user',
      deletedByName: authSession?.name,
      expiresAt,
      taskSnapshot: snap,
    }));

    setTasks(updated);
    saveLocalTasksCache(updated);
    setDeletedTasks((prev) => [
      ...newTrashRecords,
      ...prev.filter((r) => !idSet.has(r.id)),
    ]);
    deleteMultipleTasksFromFirebase(ids, authSession?.account, snapshotsMap, authSession?.name).catch(console.error);
    parentsUpdated.forEach((p) => saveTaskToFirebase(p).catch(console.error));
    promotedSubtasksTotal.forEach((p) => saveTaskToFirebase(p).catch(console.error));

    sahoToast.show({
      variant: 'warning',
      title: `Đã chuyển ${snapshotsList.length} task vào Thùng rác`,
      description: `Tự xóa vĩnh viễn sau ${TRASH_RETENTION_DAYS} ngày`,
      duration: 15000,
      action: {
        label: 'Hoàn tác',
        onClick: () => {
          restoreTaskSnapshotsInternal(snapshotsList).catch(console.error);
        },
      },
    });
  };

  const reorderTasksInMilestone = (milestoneId: string, orderedTaskIds: string[]) => {
    const affectedTasks: Task[] = [];
    const updated = tasks.map((task) => {
      if (task.milestoneId !== milestoneId) return task;
      const newIndex = orderedTaskIds.indexOf(task.id);
      if (newIndex !== -1) {
        const u = { ...task, orderInMilestone: newIndex + 1 };
        affectedTasks.push(u);
        return u;
      }
      return task;
    });
    setTasks(updated);
    saveLocalTasksCache(updated);
    syncTasksToFirebase(affectedTasks).catch(console.error);
  };

  // Submit Task Report
  const submitTaskReport = (
    taskId: string,
    actualEffort: number,
    completionPercentage: number,
    status: TaskStatus,
    notes?: string,
    extraDates?: { startDate?: string; endDate?: string },
    reportingMemberAccount?: string
  ) => {
    const targetTask = tasks.find((t) => t.id === taskId);
    // Main tasks act strictly as folders — effort & progress come strictly from subtasks
    if (targetTask?.isParentTask || tasks.some((t) => t.subtaskParentId === taskId)) {
      sahoToast.info(
        'Main task tự động tổng hợp từ Subtask',
        'Không thể báo cáo trực tiếp trên Main task. Vui lòng cập nhật trên từng Subtask.'
      );
      return;
    }
    const isSelectedWeekFinalized = weeklyArchives.some(
      (a) =>
        normalizeWeekNumberForYear(a.weekNumber, a.year || 2026) ===
          normalizeWeekNumberForYear(selectedWeek, selectedYear) &&
        (a.year || 2026) === selectedYear
    );
    const selectedWeekKey = getWeeklyHistoryKey(selectedWeek, selectedYear);
    const isPrematurelyMovedToFutureWeek = Boolean(
      targetTask &&
        !isSelectedWeekFinalized &&
        targetTask.weekNumber !== undefined &&
        targetTask.weekNumber > selectedWeek &&
        (targetTask.year || selectedYear) === selectedYear &&
        Boolean(findWeeklyHistoryEntry(targetTask, selectedWeek, selectedYear))
    );

    const weekNo = isPrematurelyMovedToFutureWeek
      ? selectedWeek
      : targetTask?.weekNumber || selectedWeek;
    const year = targetTask?.year || selectedYear;
    const sundayNoon = getWeekSundayNoon(weekNo, year);
    const deadline = getWeekDeadline(weekNo, year);
    const now = isManualSimulatedTimeRef.current ? new Date(simulatedTime) : new Date();
    const nowIso = now.toISOString();
    const todayStr = getTodayDateOnlyString(formatToLocalISOString(now));

    const reportingAccount =
      reportingMemberAccount ||
      authSession?.account ||
      targetTask?.assigneeAccount ||
      'member';

    const estEffort = targetTask?.estimatedEffort || 0;

    // Handle memberEfforts map
    let nextMemberEfforts: Record<string, number> = { ...(targetTask?.memberEfforts || {}) };
    const hasExistingMemberEfforts = targetTask?.memberEfforts && Object.keys(targetTask.memberEfforts).length > 0;

    if (!hasExistingMemberEfforts) {
      if (targetTask?.assigneeAccount) {
        nextMemberEfforts[targetTask.assigneeAccount] = targetTask.actualEffort || 0;
      }
      if (targetTask?.supporterAccounts && Array.isArray(targetTask.supporterAccounts)) {
        targetTask.supporterAccounts.forEach((sup) => {
          if (sup && nextMemberEfforts[sup] === undefined) {
            nextMemberEfforts[sup] = 0;
          }
        });
      }
    }

    const prevMemberEffort = getMemberTaskEffort(targetTask, reportingAccount);

    if (completionPercentage === 0) {
      if (reportingAccount) {
        nextMemberEfforts[reportingAccount] = 0;
      }
    } else {
      const finalMemberEffort = Math.min(
        24,
        Math.max(
          0,
          actualEffort > 0
            ? actualEffort
            : (completionPercentage === 100 ? estEffort : 0)
        )
      );
      if (reportingAccount) {
        nextMemberEfforts[reportingAccount] = finalMemberEffort;
      }
    }

    const hasCollaborators =
      (targetTask?.supporterAccounts && targetTask.supporterAccounts.length > 0) ||
      Object.keys(nextMemberEfforts).length > 1;

    let finalTotalActualEffort: number;
    if (completionPercentage === 0) {
      finalTotalActualEffort = 0;
    } else if (hasCollaborators) {
      finalTotalActualEffort = Math.round(
        Object.values(nextMemberEfforts).reduce((sum, val) => sum + (Number(val) || 0), 0) * 100
      ) / 100;
    } else {
      finalTotalActualEffort = Math.min(
        24,
        Math.max(0, actualEffort > 0 ? actualEffort : (completionPercentage === 100 ? estEffort : 0))
      );
    }

    const isSundayNoonOrLater = now.getTime() >= sundayNoon.getTime();
    const isCompleted100 = completionPercentage >= 100;
    const finalStatus: TaskStatus =
      isSundayNoonOrLater || status === 'Done'
        ? 'Done'
        : isCompleted100
        ? 'Done'
        : completionPercentage > 0
        ? 'In Progress'
        : 'To do';

    const isDone = finalStatus === 'Done' || isCompleted100;
    // Task đạt 100% tiến trình (trong tuần) tự động được coi là đã báo cáo xong;
    // Task < 100% chỉ tính là nộp báo cáo tuần chính thức kể từ cổng báo cáo CN (>= 12:00 CN)
    const isOfficialReport = isCompleted100 || isSundayNoonOrLater;
    const isLate = now.getTime() > deadline.getTime();

    const authorName = authSession?.name || 'Người phụ trách';
    const authorAccount = authSession?.account || 'member';
    const authorRole = authSession?.role || 'Member';
    const updaterDisplay = `${authorName} (@${authorAccount})`;

    let updatedReportTask: Task | null = null;

    const updated = tasks.map((t) => {
      if (t.id !== taskId) return t;

      // Determine final start & end dates
      let finalStartDate = t.startDate;
      if (extraDates?.startDate !== undefined) {
        finalStartDate = extraDates.startDate;
      } else if (completionPercentage > 0 && !finalStartDate) {
        finalStartDate = todayStr;
      } else if (completionPercentage === 0 && !extraDates) {
        finalStartDate = '';
      }

      let finalEndDate = t.endDate;
      if (extraDates?.endDate !== undefined) {
        finalEndDate = extraDates.endDate;
      } else if (isDone && !finalEndDate) {
        finalEndDate = todayStr;
      } else if (!isDone && extraDates?.endDate === undefined && completionPercentage < 100) {
        finalEndDate = completionPercentage === 0 ? '' : t.endDate;
      }

      const changes: string[] = [];
      if (finalStatus !== t.status) {
        changes.push(`Trạng thái: "${t.status}" ➔ "${finalStatus}"`);
      }
      if (completionPercentage !== t.completionPercentage) {
        changes.push(`Tiến độ: ${t.completionPercentage}% ➔ ${completionPercentage}%`);
      }
      if (hasCollaborators) {
        const curMemberEff = nextMemberEfforts[reportingAccount] || 0;
        if (curMemberEff !== prevMemberEffort) {
          changes.push(`Effort @${reportingAccount}: ${prevMemberEffort}h ➔ ${curMemberEff}h (Tổng task: ${finalTotalActualEffort}h)`);
        }
      } else if (finalTotalActualEffort !== t.actualEffort) {
        changes.push(`Effort: ${t.actualEffort}h ➔ ${finalTotalActualEffort}h`);
      }
      if (finalStartDate !== t.startDate) {
        changes.push(`Ngày bắt đầu: "${formatDateOnlyDisplay(t.startDate) || 'Chưa đặt'}" ➔ "${formatDateOnlyDisplay(finalStartDate) || 'Chưa đặt'}"`);
      }
      if (finalEndDate !== t.endDate) {
        changes.push(`Ngày hoàn thành: "${formatDateOnlyDisplay(t.endDate) || 'Chưa đặt'}" ➔ "${formatDateOnlyDisplay(finalEndDate) || 'Chưa đặt'}"`);
      }
      if (notes !== undefined && notes !== t.notes) {
        changes.push(`Kèm ghi chú báo cáo`);
      }

      const summary = isOfficialReport
        ? `Nộp báo cáo tiến độ tuần: ${changes.length > 0 ? changes.join(' • ') : 'Cập nhật tiến độ tuần'}`
        : `Cập nhật tiến độ trong tuần: ${changes.length > 0 ? changes.join(' • ') : 'Cập nhật thông tin task'}`;

      const logEntry: TaskActivityLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        authorName,
        authorAccount,
        authorRole,
        actionType: isOfficialReport ? 'REPORT_SUBMIT' : 'GENERAL_UPDATE',
        summary,
      };

      const existingLogs = Array.isArray(t.activityLogs) ? t.activityLogs : [];

      const prevSubmittedMs = t.lastSubmittedAt ? new Date(t.lastSubmittedAt).getTime() : null;
      const hasPrevValidSubmit = prevSubmittedMs !== null && !Number.isNaN(prevSubmittedMs);
      const hadOnTimeReportLog = existingLogs.some((log) => {
        if (log.actionType !== 'REPORT_SUBMIT' || !log.timestamp) return false;
        const ts = new Date(log.timestamp).getTime();
        const weekStartMs = deadline.getTime() - 7 * 24 * 60 * 60 * 1000;
        return !Number.isNaN(ts) && ts >= weekStartMs && ts <= deadline.getTime();
      });
      const wasAlready100BeforeDeadline =
        (t.completionPercentage || 0) >= 100 &&
        (!hasPrevValidSubmit || prevSubmittedMs! <= deadline.getTime()) &&
        !t.isSubmittedLate;
      const wasReportedOnTimeBefore =
        (hasPrevValidSubmit &&
          prevSubmittedMs! >= sundayNoon.getTime() &&
          prevSubmittedMs! <= deadline.getTime() &&
          !t.isSubmittedLate) ||
        (hadOnTimeReportLog && !t.isSubmittedLate);

      // Rule:
      // - Task đã Done 100% từ trước 22:00 CN hoặc đã bấm báo cáo đúng hạn (12:00–22:00 CN) rồi,
      //   nếu sau 22:00 CN có chỉnh sửa/báo cáo lại -> KHÔNG bị đánh muộn & giữ mốc thời gian đúng hạn!
      // - Chưa xong 100% & chưa báo cáo trước 22:00 CN, nhưng bấm báo cáo sau 22:00 CN (trước khi chốt tuần) -> Báo cáo muộn.
      // - Cập nhật tiến độ trong tuần (< 100%, trước 12:00 CN) -> chưa tính báo cáo tuần chính thức.
      const alreadyOnTimeBeforeDeadline =
        wasAlready100BeforeDeadline || wasReportedOnTimeBefore;
      const nextLastSubmittedAt = isOfficialReport
        ? alreadyOnTimeBeforeDeadline
          ? t.lastSubmittedAt ||
            new Date(Math.min(now.getTime(), deadline.getTime())).toISOString()
          : now.toISOString()
        : t.lastSubmittedAt;
      const nextIsSubmittedLate = isOfficialReport
        ? alreadyOnTimeBeforeDeadline
          ? false
          : isLate
        : t.isSubmittedLate;

      // If this task was prematurely pushed to a future week (e.g. Week 107) before PO closed `selectedWeek` (Week 106),
      // heal it back into `selectedWeek`, preserve Leader's future plan in `plannedNextWeek`, and remove the unfinalized lock!
      let healedWeeklyHistory = t.weeklyHistory;
      if (isPrematurelyMovedToFutureWeek && t.weeklyHistory) {
        const cleaned = { ...t.weeklyHistory };
        delete cleaned[selectedWeekKey];
        healedWeeklyHistory = Object.keys(cleaned).length > 0 ? cleaned : undefined;
      }

      updatedReportTask = {
        ...t,
        ...(isPrematurelyMovedToFutureWeek
          ? {
              weekNumber: selectedWeek,
              year: selectedYear,
              plannedNextWeek: t.weekNumber,
              weeklyHistory: healedWeeklyHistory,
            }
          : {}),
        actualEffort: finalTotalActualEffort,
        memberEfforts: nextMemberEfforts,
        completionPercentage,
        status: finalStatus,
        startDate: finalStartDate,
        endDate: finalEndDate,
        notes: notes !== undefined ? notes : t.notes,
        lastSubmittedAt: nextLastSubmittedAt,
        isSubmittedLate: nextIsSubmittedLate,
        updatedAt: nowIso,
        updatedBy: updaterDisplay,
        activityLogs: [logEntry, ...existingLogs],
      };
      return updatedReportTask;
    });

    let finalTasksList = updated;
    let parentToSync: Task | null = null;
    if (targetTask?.subtaskParentId) {
      const res = syncParentTaskMetricsInList(finalTasksList, targetTask.subtaskParentId, simulatedTime);
      finalTasksList = res.updatedList;
      parentToSync = res.parentTaskUpdated;
    }

    setTasks(finalTasksList);
    saveLocalTasksCache(finalTasksList);
    if (updatedReportTask) {
      saveTaskToFirebase(updatedReportTask).catch(console.error);
    }
    if (parentToSync) {
      saveTaskToFirebase(parentToSync).catch(console.error);
    }
  };

  // Request task assignment from milestone / ad-hoc tasks (For Member)
  const requestTaskAssignment = (taskId: string, memberAccount: string, targetWeek?: number) => {
    const targetW = targetWeek !== undefined ? targetWeek : selectedWeek;
    updateTask(taskId, {
      assignmentRequestedBy: memberAccount,
      assignmentRequestStatus: 'PENDING',
      requestedWeekNumber: targetW,
      updatedAt: new Date().toISOString(),
    });

    // Determine the exact target role of this task dynamically from Admin-configured roles
    const task = tasks.find((t) => t.id === taskId);
    let targetRole = resolveTaskDisplayRole(task?.title, task?.role, roles);
    if (!targetRole && task?.milestoneId) {
      const parentMilestone = milestones.find((m) => m.id === task.milestoneId);
      if (parentMilestone?.role && parentMilestone.role !== 'ALL') {
        targetRole = parentMilestone.role;
      }
    }

    // Check if leader/advisor belongs strictly to this task's role
    const isLeaderOfRole = (u: any): boolean => {
      if (u.role !== 'Leader' && u.role !== 'Advisor') return false;
      if (!targetRole) return false; // If role is undetermined, do NOT broadcast to all leaders

      const specs: string[] = [
        ...(Array.isArray(u.specializations) ? u.specializations : []),
        ...(u.specialization ? [u.specialization] : []),
      ].filter(Boolean);

      return specs.some((s) => isRoleMatched(s, targetRole, roles));
    };

    const targetUsers = users.filter((u) => {
      if (u.disabled || u.status === 'disabled') return false;
      if (u.account.toLowerCase() === memberAccount.toLowerCase()) return false;

      // Only Leader / Advisor of the matching team/role receive assignment requests (Admin is excluded to avoid clutter)
      if (isLeaderOfRole(u)) return true;

      return false;
    });

    targetUsers.forEach((targetUser) => {
      sendPushNotification({
        targetAccount: targetUser.account,
        title: `✋ @${memberAccount} vừa gửi yêu cầu nhận task`,
        body: `Task: ${task?.title || 'Đầu việc mới'} (Tuần ${targetW})`,
        taskId: taskId,
        senderAccount: memberAccount,
        senderName: authSession?.name || memberAccount,
        type: 'TASK_ASSIGNED',
      });
    });

    // Bắn thông báo sang đúng Topic Role trên Telegram kèm nút Duyệt / Từ chối (chạy nền, không chặn UI)
    fetch('/api/telegram/notify-claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        taskId,
        requesterAccount: memberAccount,
        targetWeek: targetW,
        dbRootNode: DB_ROOT_NODE,
      }),
    }).catch((err) => console.warn('[Telegram notify-claim] skip:', err));
  };

  // Approve task assignment request (For Leader / Admin)
  const approveTaskAssignment = (taskId: string) => {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return;
    const requestedBy = task.assignmentRequestedBy;
    updateTask(taskId, {
      assigneeAccount: requestedBy || task.assigneeAccount,
      assignmentRequestStatus: 'APPROVED',
      weekNumber: task.requestedWeekNumber || selectedWeek,
      requestedWeekNumber: undefined,
      updatedAt: new Date().toISOString(),
    });

    if (requestedBy) {
      sendPushNotification({
        targetAccount: requestedBy,
        title: `✅ Yêu cầu nhận task đã được duyệt!`,
        body: `Leader đã duyệt cho bạn nhận task: ${task.title}`,
        taskId: taskId,
        senderAccount: authSession?.account,
        senderName: authSession?.name,
        type: 'TASK_APPROVED',
      });
    }

    // Đồng bộ gỡ nút duyệt trên tin nhắn Telegram (nếu có)
    if (task.telegramClaimMessage?.messageId) {
      fetch('/api/telegram/sync-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId,
          status: 'APPROVED',
          requesterAccount: requestedBy || task.assigneeAccount,
          actorAccount: authSession?.account,
          actorName: authSession?.name,
          dbRootNode: DB_ROOT_NODE,
        }),
      }).catch((err) => console.warn('[Telegram sync-status] skip:', err));
    }
  };

  // Reject task assignment request (For Leader / Admin)
  const rejectTaskAssignment = (taskId: string) => {
    const task = tasks.find((t) => t.id === taskId);
    const requestedBy = task?.assignmentRequestedBy;
    updateTask(taskId, {
      assignmentRequestStatus: 'REJECTED',
      assignmentRequestedBy: undefined,
      updatedAt: new Date().toISOString(),
    });

    // Đồng bộ gỡ nút duyệt trên tin nhắn Telegram (nếu có)
    if (task?.telegramClaimMessage?.messageId) {
      fetch('/api/telegram/sync-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId,
          status: 'REJECTED',
          requesterAccount: requestedBy,
          actorAccount: authSession?.account,
          actorName: authSession?.name,
          dbRootNode: DB_ROOT_NODE,
        }),
      }).catch((err) => console.warn('[Telegram sync-status] skip:', err));
    }
  };

  // Finish Week & Rollover Unfinished Tasks to Next Week (Admin, PM & PO only)
  const finishWeekAndRollover = () => {
    const isPOOrAdmin = (u?: any): boolean => {
      if (!u) return false;
      if (u.role === 'Admin' || u.role === 'PO' || isUserPM(u)) return true;
      const specs = u.specializations || [];
      return specs.some((s: string) => s.toUpperCase() === 'PO' || s.toUpperCase() === 'PM');
    };

    if (!isPOOrAdmin(authSession)) {
      confirmDialog({
        title: 'Không có quyền',
        message: 'Chỉ có Admin hoặc PO mới có quyền Chốt tuần và lưu trữ lịch sử công việc!',
        type: 'danger',
        confirmText: 'Đã hiểu',
        onConfirm: () => {},
      });
      return;
    }

    // Rule: Only allow finalizing a week starting from 22:00 Sunday of that week
    const effectiveNowMs = isManualSimulatedTimeRef.current
      ? new Date(simulatedTime).getTime()
      : Date.now();
    const weekDeadlineMs = getWeekDeadline(selectedWeek, selectedYear).getTime();
    if (!Number.isNaN(effectiveNowMs) && effectiveNowMs < weekDeadlineMs) {
      sahoToast.warning(
        `Chỉ có thể chốt Tuần ${selectedWeek} từ 22:00 Chủ Nhật trở đi!`
      );
      return;
    }

    // Prevent double-finalizing an already archived week
    const alreadyArchived = weeklyArchives.some(
      (a) => a.weekNumber === selectedWeek && (a.year || selectedYear) === selectedYear
    );
    if (alreadyArchived) {
      setSelectedWeek(selectedWeek + 1);
      return;
    }

    const nextWeek = selectedWeek + 1;
    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Admin';
    const authorAccount = authSession?.account || 'admin';
    const authorRole = authSession?.role || 'Admin';
    const weekKey = getWeeklyHistoryKey(selectedWeek, selectedYear);

    // Only assigned tasks are part of active weekly schedules & history (tasks with primary assignee or supporters)
    const currentWeekAssignedTasks = tasks.filter(
      (t) =>
        t.weekNumber === selectedWeek &&
        (t.year || selectedYear) === selectedYear &&
        ((t.assigneeAccount && t.assigneeAccount.trim() !== '') ||
          (t.supporterAccounts && t.supporterAccounts.length > 0))
    );

    // Separate tasks into worked (has progress/effort or Done) vs unworked (0% progress & 0h effort)
    const workedTasks = currentWeekAssignedTasks.filter((t) => !isTaskUnworked(t));

    const completedTasksCount = workedTasks.filter((t) => (t.completionPercentage || 0) >= 100 || t.status === 'Done').length;
    const rolledOverTasksCount = currentWeekAssignedTasks.length - completedTasksCount;

    // Create Archive Record for current week:
    const archiveRecord: WeeklyHistoryArchive = {
      id: `archive-${selectedWeek}-${Date.now()}`,
      weekNumber: selectedWeek,
      year: selectedYear,
      archivedAt: nowIso,
      completedTasksCount: completedTasksCount,
      rolledOverTasksCount: rolledOverTasksCount,
      awards: calculateWeeklyAwardsForWeek(selectedWeek, selectedYear, true),
      tasksSnapshot: JSON.parse(
        JSON.stringify(
          currentWeekAssignedTasks.map((t) => ({
            ...t,
            actualEffort: t.actualEffort || 0,
            activityLogs: mergeTaskActivityLogs(t.activityLogs, taskAuditVaultRef.current[t.id]),
          }))
        )
      ),
    };

    const replacedArchiveIds = weeklyArchives
      .filter((a) => a.weekNumber === selectedWeek && a.year === selectedYear)
      .map((a) => a.id);
    const liteArchiveRecord = buildLiteArchiveMeta(archiveRecord);
    const updatedArchives = [
      ...weeklyArchives.filter((a) => !(a.weekNumber === selectedWeek && a.year === selectedYear)),
      liteArchiveRecord,
    ].sort((a, b) => a.weekNumber - b.weekNumber);
    weeklyArchivesRef.current = updatedArchives;
    setWeeklyArchives(updatedArchives);
    saveSingleArchiveToFirebase(archiveRecord, replacedArchiveIds, updatedArchives).catch(
      console.error
    );

    // Single unique Task rollover:
    // - Freeze selectedWeek's metrics into `task.weeklyHistory[weekKey]` (immutable once archived).
    // - Unfinished tasks advance IN PLACE (same `id`, same `code`, preserving all `subtaskParentId` links).
    // - If an unfinished task's assignee is disabled, keep selectedWeek history intact,
    //   unassign the disabled user for nextWeek, and return it to unassigned Backlog (preserving status & progress).
    // - Finished tasks remain at selectedWeek with their frozen `weeklyHistory` entry recorded.
    // - Unassigned tasks in selectedWeek return to Backlog in place.
    const disabledAccountSet = new Set(
      users
        .filter((u) => isUserDisabled(u))
        .map((u) => u.account.trim().toLowerCase())
    );

    const changedTasks: Task[] = [];
    const newTasksList = tasks.map((t) => {
      const taskYear = t.year || selectedYear;
      if (t.weekNumber !== selectedWeek || taskYear !== selectedYear) {
        return t;
      }

      const isAssigned =
        (t.assigneeAccount && t.assigneeAccount.trim() !== '') ||
        (t.supporterAccounts && t.supporterAccounts.length > 0);

      if (!isAssigned) {
        const released: Task = { ...t };
        delete (released as any).weekNumber;
        changedTasks.push(released);
        return released;
      }

      const nextWeeklyHistory: Record<string, TaskWeeklyHistoryEntry> = {
        ...(t.weeklyHistory || {}),
      };

      if (!isTaskUnworked(t) && !nextWeeklyHistory[weekKey]) {
        const snapEntry = buildWeeklyHistoryEntryFromTask(t, nowIso, authorAccount);
        if (snapEntry) {
          nextWeeklyHistory[weekKey] = snapEntry;
        }
      }

      const isFinished =
        (t.completionPercentage !== undefined && t.completionPercentage >= 100) ||
        (t.completionPercentage === undefined && t.status === 'Done');

      if (isFinished) {
        const updatedDone: Task = {
          ...t,
          parentTaskId: undefined,
          plannedNextWeek: undefined,
          weeklyHistory:
            Object.keys(nextWeeklyHistory).length > 0 ? nextWeeklyHistory : t.weeklyHistory,
        };
        changedTasks.push(updatedDone);
        return updatedDone;
      }

      const isPrimaryDisabled = Boolean(
        t.assigneeAccount &&
          disabledAccountSet.has(t.assigneeAccount.trim().toLowerCase())
      );
      const existingSupporters = t.supporterAccounts || [];
      const activeSupporters = existingSupporters.filter(
        (acc) => !disabledAccountSet.has(acc.trim().toLowerCase())
      );
      const removedDisabledSupporters = existingSupporters.filter((acc) =>
        disabledAccountSet.has(acc.trim().toLowerCase())
      );

      const nextAssignee = isPrimaryDisabled ? '' : t.assigneeAccount;
      const hasRemainingOwner = Boolean(
        (nextAssignee && nextAssignee.trim() !== '') || activeSupporters.length > 0
      );

      const isProgress =
        (t.completionPercentage !== undefined && t.completionPercentage > 0) ||
        (t.actualEffort || 0) > 0;

      let rolloverSummary: string;
      if (isPrimaryDisabled && !hasRemainingOwner) {
        rolloverSummary = `Chốt Tuần ${selectedWeek}: Tài khoản phụ trách @${t.assigneeAccount} đã bị khóa — hủy phụ trách từ Tuần ${nextWeek} và trả về danh sách chưa phân công (giữ nguyên trạng thái & tiến độ ${t.completionPercentage || 0}%)`;
      } else if (isPrimaryDisabled && hasRemainingOwner) {
        rolloverSummary = `Chốt Tuần ${selectedWeek}: Tài khoản phụ trách @${t.assigneeAccount} đã bị khóa — gỡ phụ trách chính và chuyển tiếp sang Tuần ${nextWeek} cùng thành viên Collab còn lại (Tiến độ: ${t.completionPercentage || 0}%)`;
      } else if (removedDisabledSupporters.length > 0) {
        rolloverSummary = `Chốt Tuần ${selectedWeek} & chuyển tiếp sang Tuần ${nextWeek} (Tiến độ: ${t.completionPercentage || 0}%; đã gỡ Collab bị khóa: ${removedDisabledSupporters.map((a) => `@${a}`).join(', ')})`;
      } else {
        rolloverSummary = isProgress
          ? `Chốt Tuần ${selectedWeek} & chuyển tiếp trên cùng 1 task [${t.code || t.id}] sang Tuần ${nextWeek} (Tiến độ kế thừa: ${t.completionPercentage || 0}%)`
          : `Chốt Tuần ${selectedWeek} & chuyển task [${t.code || t.id}] sang Tuần ${nextWeek} (Chưa thực hiện - To do)`;
      }

      const rolloverLog: TaskActivityLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        authorName,
        authorAccount,
        authorRole,
        actionType: isPrimaryDisabled ? 'ASSIGNEE_CHANGE' : 'GENERAL_UPDATE',
        summary: rolloverSummary,
      };

      const rolledTask: Task = {
        ...t,
        parentTaskId: undefined,
        plannedNextWeek: undefined,
        assigneeAccount: nextAssignee,
        supporterAccounts: activeSupporters.length > 0 ? activeSupporters : undefined,
        ...(hasRemainingOwner ? { weekNumber: nextWeek, year: selectedYear } : {}),
        actualEffort: 0,
        memberEfforts: undefined,
        status: (t.completionPercentage || 0) > 0 ? 'In Progress' : 'To do',
        completionPercentage: t.completionPercentage || 0,
        lastSubmittedAt: undefined,
        isSubmittedLate: undefined,
        weeklyHistory:
          Object.keys(nextWeeklyHistory).length > 0 ? nextWeeklyHistory : t.weeklyHistory,
        updatedAt: nowIso,
        updatedBy: `${authorName} (@${authorAccount})`,
        activityLogs: [rolloverLog, ...(t.activityLogs || [])],
      };

      if (!hasRemainingOwner) {
        delete (rolledTask as any).weekNumber;
      }

      changedTasks.push(rolledTask);
      return rolledTask;
    });

    setTasks(newTasksList);
    saveLocalTasksCache(newTasksList);
    if (changedTasks.length > 0) {
      syncTasksToFirebase(changedTasks).catch(console.error);
    }

    setSelectedWeek(nextWeek);
    sahoToast.success(
      `Đã chốt Tuần ${selectedWeek} vào Lịch sử và chuyển sang Tuần ${nextWeek}!`
    );
  };

  // Single-task transfer to next week (from NextWeekDefineView)
  // Golden rule: NEVER freeze/lock `fromWeek` into `weeklyHistory` or move `weekNumber` away
  // while `fromWeek` has NOT been finalized by PO/Admin (`weeklyArchives`).
  // Instead, mark `plannedNextWeek: toWeek` so members can keep editing & reporting `fromWeek` normally!
  const transferTaskToNextWeek = (
    taskId: string,
    fromWeek: number,
    toWeek: number,
    year: number = selectedYear
  ) => {
    const t = tasks.find((item) => item.id === taskId);
    if (!t) return;
    const taskYear = t.year || year;
    if ((t.weekNumber === toWeek || t.plannedNextWeek === toWeek) && taskYear === year) return;

    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Leader';
    const authorAccount = authSession?.account || 'leader';
    const authorRole = authSession?.role || 'Leader';
    const fromKey = getWeeklyHistoryKey(fromWeek, year);

    const isFromWeekFinalized = weeklyArchives.some(
      (a) =>
        normalizeWeekNumberForYear(a.weekNumber, a.year || 2026) ===
          normalizeWeekNumberForYear(fromWeek, year) &&
        (a.year || 2026) === year
    );

    // Case 1 (Normal): Current week is still OPEN (PO has not closed the week yet).
    // Only tag `plannedNextWeek = toWeek` without touching current week progress, effort, or locking history!
    if (!isFromWeekFinalized && t.weekNumber === fromWeek) {
      const planLog: TaskActivityLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        authorName,
        authorAccount,
        authorRole,
        actionType: 'GENERAL_UPDATE',
        summary: `Đưa vào kế hoạch tiếp nối Tuần ${toWeek} (Tuần ${fromWeek} vẫn mở để chỉnh sửa & báo cáo cho đến khi PO chốt tuần)`,
      };
      const plannedTask: Task = {
        ...t,
        plannedNextWeek: toWeek,
        updatedAt: nowIso,
        updatedBy: `${authorName} (@${authorAccount})`,
        activityLogs: [planLog, ...(t.activityLogs || [])],
      };
      const nextList = tasks.map((item) => (item.id === taskId ? plannedTask : item));
      setTasks(nextList);
      saveLocalTasksCache(nextList);
      saveTaskToFirebase(plannedTask).catch(console.error);
      return;
    }

    // Case 2: `fromWeek` is already finalized in `weeklyArchives` -> perform real rollover into `toWeek`
    const nextWeeklyHistory: Record<string, TaskWeeklyHistoryEntry> = {
      ...(t.weeklyHistory || {}),
    };

    const hasWork =
      (t.actualEffort || 0) > 0 ||
      (t.completionPercentage || 0) > 0 ||
      t.status === 'Done';

    if (hasWork && !nextWeeklyHistory[fromKey]) {
      const snapEntry = buildWeeklyHistoryEntryFromTask(
        { ...t, weekNumber: fromWeek, year },
        nowIso,
        authorAccount
      );
      if (snapEntry) {
        nextWeeklyHistory[fromKey] = snapEntry;
      }
    }

    const disabledAccountSet = new Set(
      users
        .filter((u) => isUserDisabled(u))
        .map((u) => u.account.trim().toLowerCase())
    );
    const isPrimaryDisabled = Boolean(
      t.assigneeAccount &&
        disabledAccountSet.has(t.assigneeAccount.trim().toLowerCase())
    );
    const existingSupporters = t.supporterAccounts || [];
    const activeSupporters = existingSupporters.filter(
      (acc) => !disabledAccountSet.has(acc.trim().toLowerCase())
    );
    const nextAssignee = isPrimaryDisabled ? '' : t.assigneeAccount;
    const hasRemainingOwner = Boolean(
      (nextAssignee && nextAssignee.trim() !== '') || activeSupporters.length > 0
    );

    const logEntry: TaskActivityLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName,
      authorAccount,
      authorRole,
      actionType: isPrimaryDisabled ? 'ASSIGNEE_CHANGE' : 'GENERAL_UPDATE',
      summary: isPrimaryDisabled
        ? hasRemainingOwner
          ? `Tài khoản phụ trách @${t.assigneeAccount} đã bị khóa — gỡ phụ trách chính khi chuyển từ Tuần ${fromWeek} sang Tuần ${toWeek} (giữ nguyên tiến độ ${t.completionPercentage || 0}%)`
          : `Tài khoản phụ trách @${t.assigneeAccount} đã bị khóa — hủy phụ trách từ Tuần ${toWeek} và trả về danh sách chưa phân công (giữ nguyên trạng thái & tiến độ ${t.completionPercentage || 0}%)`
        : hasWork
        ? `Tiếp nối trên cùng 1 task từ Tuần ${fromWeek} sang Tuần ${toWeek} (Tiến độ: ${t.completionPercentage || 0}%, giữ nguyên bảng map Tuần ${fromWeek})`
        : `Chuyển công việc (0% tiến độ, 0h) từ Tuần ${fromWeek} sang Tuần ${toWeek} (To do)`,
    };

    const updatedTask: Task = {
      ...t,
      parentTaskId: undefined,
      plannedNextWeek: undefined,
      assigneeAccount: nextAssignee,
      supporterAccounts: activeSupporters.length > 0 ? activeSupporters : undefined,
      ...(hasRemainingOwner ? { weekNumber: toWeek, year } : {}),
      actualEffort: 0,
      memberEfforts: undefined,
      status: (t.completionPercentage || 0) > 0 ? 'In Progress' : 'To do',
      lastSubmittedAt: undefined,
      isSubmittedLate: undefined,
      weeklyHistory:
        Object.keys(nextWeeklyHistory).length > 0 ? nextWeeklyHistory : undefined,
      updatedAt: nowIso,
      updatedBy: `${authorName} (@${authorAccount})`,
      activityLogs: [logEntry, ...(t.activityLogs || [])],
    };

    if (!hasRemainingOwner) {
      delete (updatedTask as any).weekNumber;
    }

    const nextList = tasks.map((item) => (item.id === taskId ? updatedTask : item));
    setTasks(nextList);
    saveLocalTasksCache(nextList);
    saveTaskToFirebase(updatedTask).catch(console.error);

    if (isPrimaryDisabled && !hasRemainingOwner) {
      sahoToast.info(
        'Đã hủy phụ trách tài khoản bị khóa',
        `Task "${t.title}" đã trở về danh sách chưa phân công và giữ nguyên tiến độ ${t.completionPercentage || 0}%.`
      );
    }
  };

  // Release unfinished tasks currently still assigned to disabled accounts (keeps all status, progress & history intact)
  const releaseTasksOfDisabledUsers = (taskIds?: string[]): number => {
    const disabledAccountSet = new Set(
      users
        .filter((u) => isUserDisabled(u))
        .map((u) => u.account.trim().toLowerCase())
    );
    if (disabledAccountSet.size === 0) return 0;

    const filterSet = taskIds && taskIds.length > 0 ? new Set(taskIds) : null;
    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Admin';
    const authorAccount = authSession?.account || 'admin';
    const authorRole = authSession?.role || 'Admin';

    const changedTasks: Task[] = [];
    const nextList = tasks.map((t) => {
      if (filterSet && !filterSet.has(t.id)) return t;
      const isFinished =
        (t.completionPercentage !== undefined && t.completionPercentage >= 100) ||
        t.status === 'Done';
      if (isFinished) return t;

      const isPrimaryDisabled = Boolean(
        t.assigneeAccount &&
          disabledAccountSet.has(t.assigneeAccount.trim().toLowerCase())
      );
      const existingSupporters = t.supporterAccounts || [];
      const removedSupporters = existingSupporters.filter((acc) =>
        disabledAccountSet.has(acc.trim().toLowerCase())
      );

      if (!isPrimaryDisabled && removedSupporters.length === 0) return t;

      const activeSupporters = existingSupporters.filter(
        (acc) => !disabledAccountSet.has(acc.trim().toLowerCase())
      );
      const nextAssignee = isPrimaryDisabled ? '' : t.assigneeAccount;
      const hasRemainingOwner = Boolean(
        (nextAssignee && nextAssignee.trim() !== '') || activeSupporters.length > 0
      );

      const removedAccountsList = [
        ...(isPrimaryDisabled && t.assigneeAccount ? [`@${t.assigneeAccount}`] : []),
        ...removedSupporters.map((a) => `@${a}`),
      ];

      const logEntry: TaskActivityLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        authorName,
        authorAccount,
        authorRole,
        actionType: 'ASSIGNEE_CHANGE',
        summary: hasRemainingOwner
          ? `Gỡ phụ trách tài khoản đã khóa (${removedAccountsList.join(', ')}) — giữ nguyên trạng thái, tiến độ ${t.completionPercentage || 0}% & toàn bộ lịch sử`
          : `Gỡ phụ trách tài khoản đã khóa (${removedAccountsList.join(', ')}) — trả về task chưa có người phụ trách (giữ nguyên trạng thái, tiến độ ${t.completionPercentage || 0}% & lịch sử)`,
      };

      const updatedTask: Task = {
        ...t,
        assigneeAccount: nextAssignee,
        supporterAccounts: activeSupporters.length > 0 ? activeSupporters : undefined,
        updatedAt: nowIso,
        updatedBy: `${authorName} (@${authorAccount})`,
        activityLogs: [logEntry, ...(t.activityLogs || [])],
      };

      if (!hasRemainingOwner) {
        delete (updatedTask as any).weekNumber;
      }

      changedTasks.push(updatedTask);
      return updatedTask;
    });

    if (changedTasks.length === 0) {
      sahoToast.info('Không có task nào đang gắn với tài khoản đã khóa.');
      return 0;
    }

    setTasks(nextList);
    saveLocalTasksCache(nextList);
    syncTasksToFirebase(changedTasks).catch(console.error);
    sahoToast.success(
      `Đã gỡ phụ trách ${changedTasks.length} task`,
      'Các task đã chuyển về trạng thái chưa có người phụ trách và giữ nguyên toàn bộ trạng thái, tiến độ & lịch sử.'
    );
    return changedTasks.length;
  };

  // Single-task undo transfer back to previous week (also heals tasks prematurely pushed before PO closed week)
  const undoTransferTaskToNextWeek = (
    taskId: string,
    backToWeek: number,
    year: number = selectedYear
  ) => {
    const t = tasks.find((item) => item.id === taskId);
    if (!t) return;

    const nowIso = new Date().toISOString();
    const authorName = authSession?.name || 'Leader';
    const authorAccount = authSession?.account || 'leader';
    const authorRole = authSession?.role || 'Leader';

    // If task was only marked with `plannedNextWeek` and never moved out of `backToWeek`, just clear the tag!
    if (t.weekNumber === backToWeek && t.plannedNextWeek !== undefined) {
      const logEntry: TaskActivityLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: nowIso,
        authorName,
        authorAccount,
        authorRole,
        actionType: 'GENERAL_UPDATE',
        summary: `Gỡ khỏi kế hoạch Tuần ${t.plannedNextWeek} (tiếp tục ở Tuần ${backToWeek})`,
      };
      const cleanedTask: Task = {
        ...t,
        plannedNextWeek: undefined,
        updatedAt: nowIso,
        updatedBy: `${authorName} (@${authorAccount})`,
        activityLogs: [logEntry, ...(t.activityLogs || [])],
      };
      const nextList = tasks.map((item) => (item.id === taskId ? cleanedTask : item));
      setTasks(nextList);
      saveLocalTasksCache(nextList);
      saveTaskToFirebase(cleanedTask).catch(console.error);
      return;
    }

    const backKey = getWeeklyHistoryKey(backToWeek, year);
    const entry = t.weeklyHistory?.[backKey];
    const isFinalizedWeek = weeklyArchives.some(
      (a) =>
        normalizeWeekNumberForYear(a.weekNumber, a.year || 2026) ===
          normalizeWeekNumberForYear(backToWeek, year) &&
        (a.year || 2026) === year
    );

    const nextWeeklyHistory: Record<string, TaskWeeklyHistoryEntry> = {
      ...(t.weeklyHistory || {}),
    };
    if (!isFinalizedWeek) {
      delete nextWeeklyHistory[backKey];
    }

    const logEntry: TaskActivityLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName,
      authorAccount,
      authorRole,
      actionType: 'GENERAL_UPDATE',
      summary: `Hoàn tác chuyển tuần ➔ khôi phục task về Tuần ${backToWeek}`,
    };

    const restoredTask: Task = {
      ...t,
      parentTaskId: undefined,
      plannedNextWeek: undefined,
      weekNumber: backToWeek,
      year,
      actualEffort: entry ? entry.actualEffort : t.actualEffort,
      memberEfforts: entry ? entry.memberEfforts : t.memberEfforts,
      completionPercentage: entry ? entry.completionPercentage : t.completionPercentage,
      status: entry ? entry.status : t.status,
      lastSubmittedAt: entry ? entry.lastSubmittedAt : t.lastSubmittedAt,
      isSubmittedLate: entry ? entry.isSubmittedLate : t.isSubmittedLate,
      notes: entry && entry.notes !== undefined ? entry.notes : t.notes,
      weeklyHistory:
        Object.keys(nextWeeklyHistory).length > 0 ? nextWeeklyHistory : undefined,
      updatedAt: nowIso,
      updatedBy: `${authorName} (@${authorAccount})`,
      activityLogs: [logEntry, ...(t.activityLogs || [])],
    };

    const nextList = tasks.map((item) => (item.id === taskId ? restoredTask : item));
    setTasks(nextList);
    saveLocalTasksCache(nextList);
    saveTaskToFirebase(restoredTask).catch(console.error);
  };

  // Admin-only mutation API for the weeklyHistory map
  const adminUpdateTaskWeeklyHistory = (
    taskId: string,
    weekKey: string,
    updates: Partial<TaskWeeklyHistoryEntry>
  ) => {
    if (!authSession || authSession.role !== 'Admin') {
      sahoToast.error('Chỉ Admin mới có quyền chỉnh sửa bảng map lịch sử tuần!');
      return;
    }

    const target = tasks.find((t) => t.id === taskId);
    if (!target) return;

    const nowIso = new Date().toISOString();
    const updaterDisplay = `${authSession.name} (@${authSession.account})`;
    const existingEntry = target.weeklyHistory?.[weekKey];
    if (!existingEntry) return;

    const clampedEffort =
      updates.actualEffort !== undefined
        ? Math.min(24, Math.max(0, Number(updates.actualEffort) || 0))
        : existingEntry.actualEffort;
    const clampedEst =
      updates.estimatedEffort !== undefined
        ? Math.min(24, Math.max(0, Number(updates.estimatedEffort) || 0))
        : existingEntry.estimatedEffort;
    const clampedPct =
      updates.completionPercentage !== undefined
        ? Math.min(100, Math.max(0, Number(updates.completionPercentage) || 0))
        : existingEntry.completionPercentage;
    const nextStatus: TaskStatus = updates.status || existingEntry.status;

    const nextMemberEfforts =
      target.assigneeAccount && (!target.supporterAccounts || target.supporterAccounts.length === 0)
        ? { [target.assigneeAccount]: clampedEffort }
        : existingEntry.memberEfforts;

    const updatedEntry: TaskWeeklyHistoryEntry = {
      ...existingEntry,
      ...updates,
      weekKey,
      actualEffort: clampedEffort,
      estimatedEffort: clampedEst,
      completionPercentage: clampedPct,
      status: nextStatus,
      ...(nextMemberEfforts ? { memberEfforts: nextMemberEfforts } : {}),
      updatedByAdminAt: nowIso,
      updatedByAdminAccount: authSession.account,
    };

    const nextWeeklyHistory: Record<string, TaskWeeklyHistoryEntry> = {
      ...(target.weeklyHistory || {}),
      [weekKey]: updatedEntry,
    };

    // If Admin edited the weekKey matching the task's current active week,
    // also sync top-level actualEffort / estimatedEffort / completionPercentage / status
    // so Work Schedules, Milestones, and Task Detail header stay 100% consistent.
    const targetYear = target.year || 2026;
    const normalizedActiveWeek = target.weekNumber
      ? normalizeWeekNumberForYear(target.weekNumber, targetYear)
      : undefined;
    const activeWeekKey = normalizedActiveWeek
      ? getWeeklyHistoryKey(normalizedActiveWeek, targetYear)
      : null;
    const isEditingActiveWeek =
      (activeWeekKey !== null && activeWeekKey === weekKey) ||
      (normalizedActiveWeek !== undefined &&
        existingEntry.weekNumber !== undefined &&
        normalizeWeekNumberForYear(existingEntry.weekNumber, existingEntry.year || targetYear) ===
          normalizedActiveWeek);

    const logEntry: TaskActivityLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName: authSession.name,
      authorAccount: authSession.account,
      authorRole: authSession.role,
      actionType: 'GENERAL_UPDATE',
      summary: `[Admin] Chỉnh sửa bảng map lịch sử [${weekKey}]: Effort ${existingEntry.actualEffort}h ➔ ${clampedEffort}h • Tiến độ ${existingEntry.completionPercentage}% ➔ ${clampedPct}% (${nextStatus})`,
    };

    const updatedTask: Task = {
      ...target,
      ...(isEditingActiveWeek
        ? {
            actualEffort: clampedEffort,
            estimatedEffort: clampedEst,
            completionPercentage: clampedPct,
            status: nextStatus,
            ...(nextMemberEfforts ? { memberEfforts: nextMemberEfforts } : {}),
          }
        : {}),
      weeklyHistory: nextWeeklyHistory,
      updatedAt: nowIso,
      updatedBy: updaterDisplay,
      activityLogs: [logEntry, ...(target.activityLogs || [])],
    };

    const nextList = tasks.map((item) => (item.id === taskId ? updatedTask : item));
    setTasks(nextList);
    saveLocalTasksCache(nextList);
    saveTaskToFirebase(updatedTask).catch(console.error);
    sahoToast.success('Đã cập nhật bảng map lịch sử tuần!');
  };

  const adminDeleteTaskWeeklyHistory = (taskId: string, weekKey: string) => {
    if (!authSession || authSession.role !== 'Admin') {
      sahoToast.error('Chỉ Admin mới có quyền xóa mục trong bảng map lịch sử tuần!');
      return;
    }

    const target = tasks.find((t) => t.id === taskId);
    if (!target || !target.weeklyHistory?.[weekKey]) return;

    const nowIso = new Date().toISOString();
    const updaterDisplay = `${authSession.name} (@${authSession.account})`;
    const nextWeeklyHistory = { ...target.weeklyHistory };
    delete nextWeeklyHistory[weekKey];

    const logEntry: TaskActivityLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName: authSession.name,
      authorAccount: authSession.account,
      authorRole: authSession.role,
      actionType: 'GENERAL_UPDATE',
      summary: `[Admin] Xóa bản ghi [${weekKey}] khỏi bảng map lịch sử tuần`,
    };

    const updatedTask: Task = {
      ...target,
      weeklyHistory: Object.keys(nextWeeklyHistory).length > 0 ? nextWeeklyHistory : undefined,
      updatedAt: nowIso,
      updatedBy: updaterDisplay,
      activityLogs: [logEntry, ...(target.activityLogs || [])],
    };

    const nextList = tasks.map((item) => (item.id === taskId ? updatedTask : item));
    setTasks(nextList);
    saveLocalTasksCache(nextList);
    saveTaskToFirebase(updatedTask).catch(console.error);
    sahoToast.info('Đã xóa bản ghi tuần khỏi bảng map.');
  };

  // Rollback / Hoàn tác chốt tuần: Khôi phục lại dữ liệu task từ snapshot về đúng 1 task duy nhất ở targetWeek
  const rollbackWeekArchive = (targetWeek: number, targetYear: number = selectedYear) => {
    const isPOOrAdmin = (u?: any): boolean => {
      if (!u) return false;
      if (u.role === 'Admin' || u.role === 'PO' || isUserPM(u)) return true;
      const specs = u.specializations || [];
      return specs.some((s: string) => s.toUpperCase() === 'PO' || s.toUpperCase() === 'PM');
    };

    if (!isPOOrAdmin(authSession)) {
      confirmDialog({
        title: 'Không có quyền',
        message: 'Chỉ có Admin hoặc PO mới có quyền Rollback / Hoàn tác chốt tuần!',
        type: 'danger',
        confirmText: 'Đã hiểu',
        onConfirm: () => {},
      });
      return;
    }

    // Rule: Rollback is ONLY permitted for the immediately previous week AND before 00:00 Monday!
    const isImmediatelyPreviousWeek =
      targetWeek === selectedWeek - 1 && targetYear === selectedYear;
    const sundayDeadline = getWeekDeadline(targetWeek, targetYear);
    const nextMondayStart = new Date(sundayDeadline);
    nextMondayStart.setDate(nextMondayStart.getDate() + 1);
    nextMondayStart.setHours(0, 0, 0, 0);
    const effectiveNowMs = isManualSimulatedTimeRef.current
      ? new Date(simulatedTime).getTime()
      : Date.now();

    if (!isImmediatelyPreviousWeek || effectiveNowMs >= nextMondayStart.getTime()) {
      sahoToast.warning(
        `Chỉ có thể Rollback về tuần liền trước (${selectedWeek - 1}) trước 00:00 Thứ 2 sau ngày chốt tuần!`
      );
      return;
    }

    const targetArchive = weeklyArchives.find(
      (a) => a.weekNumber === targetWeek && (a.year || 2026) === targetYear
    );

    if (!targetArchive) {
      confirmDialog({
        title: 'Không tìm thấy lịch sử',
        message: `Không tìm thấy bản ghi lịch sử đã lưu trữ của Tuần ${targetWeek} (${targetYear}).`,
        type: 'warning',
        confirmText: 'Đóng',
        onConfirm: () => {},
      });
      return;
    }

    const approxSnapCount =
      targetArchive.tasksSnapshotCount ??
      targetArchive.tasksSnapshot?.length ??
      ((targetArchive.completedTasksCount || 0) + (targetArchive.rolledOverTasksCount || 0));

    confirmDialog({
      title: `Rollback / Hoàn tác Chốt Tuần ${targetWeek}`,
      message: `Bạn có chắc chắn muốn Rollback (Hoàn tác chốt tuần) cho Tuần ${targetWeek}? Toàn bộ dữ liệu task và báo cáo của Tuần ${targetWeek} sẽ được khôi phục nguyên vẹn 100% từ bản lưu trữ snapshot (${approxSnapCount} task) về chính các task duy nhất ban đầu.`,
      type: 'warning',
      confirmText: 'Rollback',
      onConfirm: async () => {
        const nextWeek = targetWeek + 1;
        const targetWeekKey = getWeeklyHistoryKey(targetWeek, targetYear);
        const snapshotTasks: Task[] =
          targetArchive.tasksSnapshot && targetArchive.tasksSnapshot.length > 0
            ? targetArchive.tasksSnapshot
            : await loadArchiveWeekSnapshot(targetArchive.id);
        const snapshotById = new Map<string, Task>();
        const snapshotRootToSnap = new Map<string, Task>();
        snapshotTasks.forEach((st) => {
          snapshotById.set(st.id, st);
          if (st.parentTaskId) snapshotRootToSnap.set(st.parentTaskId, st);
          snapshotRootToSnap.set(st.id, st);
        });

        const matchedTaskIds = new Set<string>();
        const changedTasks: Task[] = [];

        const nowIso = new Date().toISOString();
        const rollbackLogBase = {
          timestamp: nowIso,
          authorName: authSession?.name || 'Admin',
          authorAccount: authSession?.account || 'admin',
          authorRole: authSession?.role || 'Admin',
          actionType: 'GENERAL_UPDATE' as const,
          summary: `Hoàn tác (Rollback) chốt Tuần ${targetWeek} ➔ khôi phục trạng thái task từ bản snapshot`,
        };

        const restoredTasksList = tasks.map((t) => {
          const snap =
            snapshotById.get(t.id) ||
            (t.parentTaskId ? snapshotRootToSnap.get(t.parentTaskId) : undefined) ||
            snapshotRootToSnap.get(t.id);

          if (snap) {
            matchedTaskIds.add(snap.id);
            const nextWeeklyHistory = { ...(t.weeklyHistory || {}) };
            delete nextWeeklyHistory[targetWeekKey];

            const mergedLogs = mergeTaskActivityLogs(
              t.activityLogs,
              snap.activityLogs,
              taskAuditVaultRef.current[t.id],
              [
                {
                  id: `log-rb-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
                  ...rollbackLogBase,
                },
              ]
            );

            const restored: Task = {
              ...t,
              parentTaskId: undefined,
              weekNumber: targetWeek,
              year: targetYear,
              actualEffort: snap.actualEffort ?? 0,
              memberEfforts: snap.memberEfforts,
              completionPercentage: snap.completionPercentage ?? 0,
              status: snap.status || 'To do',
              lastSubmittedAt: snap.lastSubmittedAt,
              isSubmittedLate: snap.isSubmittedLate,
              weeklyHistory:
                Object.keys(nextWeeklyHistory).length > 0 ? nextWeeklyHistory : undefined,
              activityLogs: mergedLogs,
            };
            changedTasks.push(restored);
            return restored;
          }

          // Unworked tasks (0% & 0h) that were rolled over to nextWeek during that finalize
          if (
            t.weekNumber === nextWeek &&
            (t.year || 2026) === targetYear &&
            t.weeklyHistory?.[targetWeekKey]
          ) {
            const entry = t.weeklyHistory[targetWeekKey];
            const nextWeeklyHistory = { ...t.weeklyHistory };
            delete nextWeeklyHistory[targetWeekKey];
            const mergedLogs = mergeTaskActivityLogs(
              t.activityLogs,
              taskAuditVaultRef.current[t.id],
              [
                {
                  id: `log-rb-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
                  ...rollbackLogBase,
                },
              ]
            );
            const restored: Task = {
              ...t,
              parentTaskId: undefined,
              weekNumber: targetWeek,
              year: targetYear,
              actualEffort: entry.actualEffort ?? 0,
              memberEfforts: entry.memberEfforts,
              completionPercentage: entry.completionPercentage ?? 0,
              status: entry.status || 'To do',
              weeklyHistory:
                Object.keys(nextWeeklyHistory).length > 0 ? nextWeeklyHistory : undefined,
              activityLogs: mergedLogs,
            };
            changedTasks.push(restored);
            return restored;
          }

          return t;
        });

        // Re-insert any snapshot tasks that were missing from live tasks
        snapshotTasks.forEach((st) => {
          if (!matchedTaskIds.has(st.id) && !restoredTasksList.some((x) => x.id === st.id)) {
            const mergedLogs = mergeTaskActivityLogs(
              st.activityLogs,
              taskAuditVaultRef.current[st.id],
              [
                {
                  id: `log-rb-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
                  ...rollbackLogBase,
                },
              ]
            );
            const restored: Task = {
              ...st,
              parentTaskId: undefined,
              weekNumber: targetWeek,
              year: targetYear,
              activityLogs: mergedLogs,
            };
            restoredTasksList.push(restored);
            changedTasks.push(restored);
          }
        });

        // Remove targetWeek from weeklyArchives
        const removedIds = weeklyArchives
          .filter((a) => a.weekNumber === targetWeek && (a.year || 2026) === targetYear)
          .map((a) => a.id);
        const updatedArchives = weeklyArchives.filter(
          (a) => !(a.weekNumber === targetWeek && (a.year || 2026) === targetYear)
        );

        setTasks(restoredTasksList);
        saveLocalTasksCache(restoredTasksList);
        if (changedTasks.length > 0) {
          syncTasksToFirebase(changedTasks).catch(console.error);
        }

        weeklyArchivesRef.current = updatedArchives;
        setWeeklyArchives(updatedArchives);
        deleteArchivesFromFirebase(removedIds, updatedArchives).catch(console.error);

        setSelectedWeek(targetWeek);
      },
    });
  };

  const TOP_EFFORT_BONUSES: Record<1 | 2 | 3, number> = {
    1: 100000,
    2: 50000,
    3: 20000,
  };

  // Helper to apply Top 3 Effort ranking with TIES (Dense Ranking: 1: +100K, 2: +50K, 3: +20K).
  // All members sharing the 1st / 2nd / 3rd highest positive effort receive the same Top rank & bonus!
  const applyTopThreeEffortRanks = (
    list: WeeklyAwardSummary[],
    isFinalized: boolean
  ): WeeklyAwardSummary[] => {
    const sorted = [...list].sort((a, b) => {
      if (b.totalEffort !== a.totalEffort) return b.totalEffort - a.totalEffort;
      if (Boolean(a.isLate) !== Boolean(b.isLate)) return a.isLate ? 1 : -1;
      if (b.submittedCount !== a.submittedCount) return b.submittedCount - a.submittedCount;
      return a.userName.localeCompare(b.userName, 'vi');
    });

    // Distinct positive effort tiers in descending order (Dense Ranking)
    const distinctPositiveEfforts: number[] = [];
    sorted.forEach((item) => {
      if (item.totalEffort > 0 && !distinctPositiveEfforts.includes(item.totalEffort)) {
        distinctPositiveEfforts.push(item.totalEffort);
      }
    });

    const topEffortTierToRank = new Map<number, 1 | 2 | 3>();
    distinctPositiveEfforts.slice(0, 3).forEach((eff, idx) => {
      topEffortTierToRank.set(eff, (idx + 1) as 1 | 2 | 3);
    });

    return sorted.map((item) => {
      const rank = item.totalEffort > 0 ? topEffortTierToRank.get(item.totalEffort) : undefined;
      if (isFinalized && rank) {
        return {
          ...item,
          isTopEffort: true,
          topEffortRank: rank,
          bonusAmount: TOP_EFFORT_BONUSES[rank],
        };
      }
      return {
        ...item,
        isTopEffort: false,
        topEffortRank: undefined,
        bonusAmount: undefined,
      };
    });
  };

  // Helper to calculate weekly awards (with optional reward/penalty enablement)
  const calculateWeeklyAwardsForWeek = (
    targetWeek: number,
    targetYear: number,
    isFinalized: boolean = true
  ): WeeklyAwardSummary[] => {
    const currentWeekTasks = tasks
      .map((t) => getTaskForWeekView(t, targetWeek, targetYear))
      .filter((t): t is Task => Boolean(t));

    const sundayNoon = getWeekSundayNoon(targetWeek, targetYear);
    const deadline = getWeekDeadline(targetWeek, targetYear);
    const deadlineMs = deadline.getTime();
    const weekStartMs = deadlineMs - 7 * 24 * 60 * 60 * 1000;
    const now = isManualSimulatedTimeRef.current ? new Date(simulatedTime) : new Date();
    const isPastDeadline = now.getTime() > deadlineMs;

    const userEffortMap = new Map<
      string,
      {
        totalEffort: number;
        count: number;
        total: number;
        lateCount: number;
        hasUnsubmitted: boolean;
        lastSubmittedAt?: string;
      }
    >();

    // Filter active users only (exclude disabled/locked accounts)
    const activeUsers = users.filter((u) => !u.disabled && u.status !== 'disabled');

    activeUsers.forEach((u) => {
      userEffortMap.set(u.account, {
        totalEffort: 0,
        count: 0,
        total: 0,
        lateCount: 0,
        hasUnsubmitted: false,
      });
    });

    // Identify container parent tasks that have subtasks in this week so we NEVER double-count
    // parent effort (which is auto-aggregated from subtasks) or phantom parent task counts!
    const parentIdsWithSubtasks = new Set<string>();
    currentWeekTasks.forEach((t) => {
      if (t.subtaskParentId) {
        parentIdsWithSubtasks.add(t.subtaskParentId);
      }
    });

    currentWeekTasks.forEach((task) => {
      // Skip container parent tasks whose subtasks are already present in this week
      if (parentIdsWithSubtasks.has(task.id)) return;

      // Gather all distinct participants (assignee and supporters)
      const participantAccounts = new Set<string>();
      if (task.assigneeAccount && task.assigneeAccount.trim() !== '') {
        participantAccounts.add(task.assigneeAccount.trim().toLowerCase());
      }
      if (task.supporterAccounts && Array.isArray(task.supporterAccounts)) {
        task.supporterAccounts.forEach((sup) => {
          if (sup && sup.trim()) {
            participantAccounts.add(sup.trim().toLowerCase());
          }
        });
      }

      if (participantAccounts.size === 0) return;

      const submittedMs = task.lastSubmittedAt ? new Date(task.lastSubmittedAt).getTime() : null;
      const hasValidSubmitTime = submittedMs !== null && !Number.isNaN(submittedMs);
      const isCompleted100 = (task.completionPercentage || 0) >= 100;

      // Rule:
      // 1. Task đã hoàn thành 100% tiến trình từ trước 22:00 CN mặc định coi là đã báo cáo đúng hạn.
      // 2. Task < 100% phải bấm báo cáo trong cổng báo cáo CN (>= 12:00 CN):
      //    - Đã bấm trước 22:00 CN (dù sau 22:00 CN có cập nhật lại) -> Đúng hạn
      //    - Chưa bấm trước 22:00 CN mà bấm sau 22:00 CN (trước khi chốt tuần) -> Báo cáo muộn
      //    - Đến lúc chốt tuần vẫn chưa bấm báo cáo -> Chưa báo cáo
      const isSubmittedInReportWindow =
        hasValidSubmitTime && submittedMs! >= sundayNoon.getTime();
      const isTaskReported = isCompleted100 || isSubmittedInReportWindow;
      const hadOnTimeReport = normalizeActivityLogsList(
        task.activityLogs as TaskActivityLog[] | Record<string, TaskActivityLog> | undefined
      ).some((log) => {
        if (log.actionType !== 'REPORT_SUBMIT' || !log.timestamp) return false;
        const ts = new Date(log.timestamp).getTime();
        return !Number.isNaN(ts) && ts >= weekStartMs && ts <= deadlineMs;
      });
      const isCompleted100BeforeDeadline =
        isCompleted100 && (!hasValidSubmitTime || submittedMs! <= deadlineMs);
      const isTaskLateSubmission =
        isTaskReported &&
        !isCompleted100BeforeDeadline &&
        (Boolean(task.isSubmittedLate) ||
          (hasValidSubmitTime && submittedMs! > deadlineMs && !hadOnTimeReport));

      // Credit individual member effort and status to every participant
      activeUsers.forEach((u) => {
        if (!participantAccounts.has(u.account.toLowerCase())) return;

        const entry = userEffortMap.get(u.account) || {
          totalEffort: 0,
          count: 0,
          total: 0,
          lateCount: 0,
          hasUnsubmitted: false,
        };

        const memberEffort = task.completionPercentage === 0 ? 0 : getMemberTaskEffort(task, u.account);

        entry.total += 1;

        // Rule: Chỉ cộng effort của những task ĐÃ ĐƯỢC BÁO CÁO (task chưa báo cáo không cộng effort vì số liệu chưa xác nhận)
        if (isTaskReported) {
          entry.count += 1;
          entry.totalEffort = Math.round((entry.totalEffort + memberEffort) * 100) / 100;
          if (task.lastSubmittedAt) {
            entry.lastSubmittedAt = task.lastSubmittedAt;
          }
          if (isTaskLateSubmission) {
            entry.lateCount += 1;
          }
        } else {
          entry.hasUnsubmitted = true;
        }
        userEffortMap.set(u.account, entry);
      });
    });

    const awards: WeeklyAwardSummary[] = [];

    activeUsers.forEach((u) => {
      const stats = userEffortMap.get(u.account) || {
        totalEffort: 0,
        count: 0,
        total: 0,
        lateCount: 0,
        hasUnsubmitted: false,
      };

      const isMissingReport =
        (isPastDeadline || isFinalized) && stats.total > 0 && stats.count < stats.total;
      const isLateSubmission = stats.lateCount > 0;

      let penaltyType: 'LATE' | 'MISSING' | 'BOTH' | 'NONE' = 'NONE';
      let penaltyReason = '';

      if (isFinalized) {
        if (isMissingReport && isLateSubmission) {
          penaltyType = 'BOTH';
          penaltyReason = `Chưa báo cáo (${stats.count}/${stats.total} task) & Báo cáo muộn ${stats.lateCount} task sau 22:00 CN`;
        } else if (isMissingReport) {
          penaltyType = 'MISSING';
          penaltyReason = `Chưa báo cáo (${stats.count}/${stats.total} task) trước 22:00 CN`;
        } else if (isLateSubmission) {
          penaltyType = 'LATE';
          penaltyReason = `Báo cáo muộn ${stats.lateCount} task sau 22:00 CN`;
        }
      }

      // Rule 3: Người có effort cao nằm trong Top 3 nhưng không bấm báo cáo hoặc nộp muộn sau 22:00 CN vẫn bị tính lỗi và phạt bình thường
      awards.push({
        account: u.account,
        userName: u.name,
        role: u.role,
        specializations: u.specializations || ['BA'],
        totalEffort: stats.totalEffort,
        submittedCount: stats.count,
        totalTasks: stats.total,
        isTopEffort: false,
        isLate: isFinalized && (isLateSubmission || isMissingReport),
        lastSubmittedAt: stats.lastSubmittedAt,
        isMissingReport: isFinalized && isMissingReport,
        isLateSubmission: isFinalized && isLateSubmission,
        lateCount: isFinalized ? stats.lateCount : 0,
        penaltyType,
        penaltyReason,
      });
    });

    // Rule 2: Top 3 người có effort nhiều nhất (xếp từ nhiều tới ít: #1 +100K, #2 +50K, #3 +20K)
    return applyTopThreeEffortRanks(awards, isFinalized);
  };

  // Compute Weekly Award Summaries for any target week (without mutating global selectedWeek)
  const getWeeklyAwardsForWeek = (
    targetWeek: number,
    targetYear: number = selectedYear
  ): WeeklyAwardSummary[] => {
    const archive = weeklyArchives.find(
      (a) => a.weekNumber === targetWeek && (a.year || targetYear) === targetYear
    );

    if (archive && archive.awards) {
      const archYear = archive.year || targetYear;
      const weekKey = getWeeklyHistoryKey(targetWeek, archYear);
      const sundayNoonMs = getWeekSundayNoon(targetWeek, archYear).getTime();
      const deadlineMs = getWeekDeadline(targetWeek, archYear).getTime();
      const weekStartMs = deadlineMs - 7 * 24 * 60 * 60 * 1000;

      // Build the COMPLETE deduplicated task set for this archived week (matching WorkHistoryView):
      // Older archives' `tasksSnapshot` only stored Done (100%) tasks while rolled-over <100% tasks
      // (including tasks that WERE officially reported on Sunday!) have their frozen week state
      // stored inside `task.weeklyHistory[weekKey]`. Merging both guarantees <100% reported tasks
      // are NEVER dropped and legacy consolidated clones are NEVER double-counted.
      const snapshot = Array.isArray(archive.tasksSnapshot) ? archive.tasksSnapshot : [];
      const hasFullSnapshot = snapshot.length > 0;
      const precomputedStats = archive.snapshotAwardStats;
      const useLiteMetadata = !hasFullSnapshot && Boolean(precomputedStats);
      const lateCountByAcc = new Map<string, number>();
      const leafReportedEffortByAcc = new Map<string, number>();
      const leafTotalCountByAcc = new Map<string, number>();
      const leafReportedCountByAcc = new Map<string, number>();
      const parentContainerEffortByAcc = new Map<string, number>();
      const parentContainerTotalByAcc = new Map<string, number>();
      const parentContainerReportedByAcc = new Map<string, number>();
      let hasMergedArchivedTasks = false;

      if (useLiteMetadata && precomputedStats) {
        const snapshotIdSet = new Set(archive.snapshotTaskIds || []);
        const containerIdSet = new Set(archive.containerParentIds || []);
        hasMergedArchivedTasks = true;
        Object.entries(precomputedStats).forEach(([accLower, m]) => {
          if (m.lateCount) lateCountByAcc.set(accLower, m.lateCount);
          if (m.leafReportedEffort) leafReportedEffortByAcc.set(accLower, m.leafReportedEffort);
          if (m.leafTotalCount) leafTotalCountByAcc.set(accLower, m.leafTotalCount);
          if (m.leafReportedCount) leafReportedCountByAcc.set(accLower, m.leafReportedCount);
          if (m.parentContainerEffort) parentContainerEffortByAcc.set(accLower, m.parentContainerEffort);
          if (m.parentContainerTotal) parentContainerTotalByAcc.set(accLower, m.parentContainerTotal);
          if (m.parentContainerReported) parentContainerReportedByAcc.set(accLower, m.parentContainerReported);
        });
        // Merge any live task with a frozen `weeklyHistory` entry for this week that wasn't in `tasksSnapshot`
        tasks.forEach((t) => {
          if (!t || snapshotIdSet.has(t.id) || !findWeeklyHistoryEntry(t, targetWeek, archYear)) return;
          const projected = getTaskForWeekView(t, targetWeek, archYear);
          if (!projected) return;
          const submittedMs = projected.lastSubmittedAt
            ? new Date(projected.lastSubmittedAt).getTime()
            : null;
          const hasValidSubmit = submittedMs !== null && !Number.isNaN(submittedMs);
          const isCompleted100 = (projected.completionPercentage || 0) >= 100;
          const isSubmittedInWindow = hasValidSubmit && submittedMs! >= sundayNoonMs;
          const isTaskReported = isCompleted100 || isSubmittedInWindow;
          const isContainerParent = containerIdSet.has(projected.id);
          const participants = new Set<string>();
          if (projected.assigneeAccount && projected.assigneeAccount.trim()) {
            participants.add(projected.assigneeAccount.trim().toLowerCase());
          }
          if (Array.isArray(projected.supporterAccounts)) {
            projected.supporterAccounts.forEach((s) => {
              if (s && s.trim()) participants.add(s.trim().toLowerCase());
            });
          }
          if (isContainerParent) {
            participants.forEach((accLower) => {
              const eff =
                projected.completionPercentage === 0 ? 0 : getMemberTaskEffort(projected, accLower);
              parentContainerTotalByAcc.set(accLower, (parentContainerTotalByAcc.get(accLower) || 0) + 1);
              parentContainerEffortByAcc.set(
                accLower,
                Math.round(((parentContainerEffortByAcc.get(accLower) || 0) + eff) * 100) / 100
              );
              if (isTaskReported) {
                parentContainerReportedByAcc.set(
                  accLower,
                  (parentContainerReportedByAcc.get(accLower) || 0) + 1
                );
              }
            });
            return;
          }
          participants.forEach((accLower) => {
            leafTotalCountByAcc.set(accLower, (leafTotalCountByAcc.get(accLower) || 0) + 1);
            if (isTaskReported) {
              leafReportedCountByAcc.set(accLower, (leafReportedCountByAcc.get(accLower) || 0) + 1);
              const eff =
                projected.completionPercentage === 0 ? 0 : getMemberTaskEffort(projected, accLower);
              leafReportedEffortByAcc.set(
                accLower,
                Math.round(((leafReportedEffortByAcc.get(accLower) || 0) + eff) * 100) / 100
              );
            }
          });
          const hadOnTimeReport = normalizeActivityLogsList(
            projected.activityLogs as TaskActivityLog[] | Record<string, TaskActivityLog> | undefined
          ).some((log) => {
            if (log.actionType !== 'REPORT_SUBMIT' || !log.timestamp) return false;
            const ts = new Date(log.timestamp).getTime();
            return !Number.isNaN(ts) && ts >= weekStartMs && ts <= deadlineMs;
          });
          const isCompleted100BeforeDeadline =
            isCompleted100 && (!hasValidSubmit || submittedMs! <= deadlineMs);
          if (
            isTaskReported &&
            !isCompleted100BeforeDeadline &&
            (Boolean(projected.isSubmittedLate) ||
              (hasValidSubmit && submittedMs! > deadlineMs && !hadOnTimeReport))
          ) {
            participants.forEach((accLower) => {
              lateCountByAcc.set(accLower, (lateCountByAcc.get(accLower) || 0) + 1);
            });
          }
        });
      } else {
      const archivedTaskMap = new Map<string, Task>();

      const findMatchingLiveTask = (snapTask: Task): Task | undefined => {
        const byId = tasks.find((t) => t.id === snapTask.id);
        if (byId) return byId;
        if (snapTask.parentTaskId) {
          const byParent = tasks.find((t) => t.id === snapTask.parentTaskId);
          if (byParent) return byParent;
        }
        const snapCode = (snapTask.code || '').trim().toLowerCase();
        if (snapCode) {
          const byCode = tasks.find(
            (t) =>
              t.code &&
              t.code.trim().toLowerCase() === snapCode &&
              Boolean(t.subtaskParentId || t.isSubtask) ===
                Boolean(snapTask.subtaskParentId || snapTask.isSubtask)
          );
          if (byCode) return byCode;
        }
        const snapTitle = (snapTask.title || '').trim().toLowerCase();
        const snapRole = (snapTask.role || '').trim().toLowerCase();
        const snapAssignee = (snapTask.assigneeAccount || '').trim().toLowerCase();
        if (snapTitle) {
          return tasks.find((t) => {
            if (!t.weeklyHistory?.[weekKey]) return false;
            return (
              (t.title || '').trim().toLowerCase() === snapTitle &&
              (t.role || '').trim().toLowerCase() === snapRole &&
              (t.assigneeAccount || '').trim().toLowerCase() === snapAssignee
            );
          });
        }
        return undefined;
      };

      snapshot.forEach((snapTask) => {
        if (!snapTask) return;
        const liveTask = findMatchingLiveTask(snapTask);
        if (liveTask && findWeeklyHistoryEntry(liveTask, targetWeek, archYear)) {
          const projected = getTaskForWeekView(liveTask, targetWeek, archYear);
          if (projected) {
            archivedTaskMap.set(liveTask.id, projected);
            return;
          }
        }
        const canonicalKey = liveTask?.id || snapTask.id;
        if (!archivedTaskMap.has(canonicalKey)) {
          archivedTaskMap.set(canonicalKey, snapTask);
        }
      });

      tasks.forEach((t) => {
        if (!t || !findWeeklyHistoryEntry(t, targetWeek, archYear)) return;
        const projected = getTaskForWeekView(t, targetWeek, archYear);
        if (projected && !archivedTaskMap.has(t.id)) {
          archivedTaskMap.set(t.id, projected);
        }
      });

      const archivedWeekTasks = Array.from(archivedTaskMap.values());

      // Identify container parent tasks that have subtasks in this archived week
      // (their actualEffort is auto-aggregated from subtasks, so counting both double-counts effort!)
      const parentIdsWithSubtasks = new Set<string>();
      archivedWeekTasks.forEach((t) => {
        if (t && t.subtaskParentId) {
          parentIdsWithSubtasks.add(t.subtaskParentId);
        }
      });

      // Scan full archived week tasks (Done 100% + rolled-over <100% reported tasks) to:
      // 1) Compute leaf reported effort & counts WITHOUT double-counting container parents
      // 2) Track double-counted container parent effort/counts from legacy archives
      // 3) Accurately detect late submissions after 22:00 CN alongside missing reports
      hasMergedArchivedTasks = archivedWeekTasks.length > 0;

      if (hasMergedArchivedTasks) {
        archivedWeekTasks.forEach((snapTask) => {
          if (!snapTask) return;
          const submittedMs = snapTask.lastSubmittedAt
            ? new Date(snapTask.lastSubmittedAt).getTime()
            : null;
          const hasValidSubmit = submittedMs !== null && !Number.isNaN(submittedMs);
          const isCompleted100 = (snapTask.completionPercentage || 0) >= 100;
          const isSubmittedInWindow = hasValidSubmit && submittedMs! >= sundayNoonMs;
          const isTaskReported = isCompleted100 || isSubmittedInWindow;
          const isContainerParent = parentIdsWithSubtasks.has(snapTask.id);

          const participants = new Set<string>();
          if (snapTask.assigneeAccount && snapTask.assigneeAccount.trim()) {
            participants.add(snapTask.assigneeAccount.trim().toLowerCase());
          }
          if (Array.isArray(snapTask.supporterAccounts)) {
            snapTask.supporterAccounts.forEach((s) => {
              if (s && s.trim()) participants.add(s.trim().toLowerCase());
            });
          }

          if (isContainerParent) {
            // Record container parent metrics so legacy archives that counted them can be normalized
            participants.forEach((accLower) => {
              const eff =
                snapTask.completionPercentage === 0
                  ? 0
                  : getMemberTaskEffort(snapTask, accLower);
              parentContainerTotalByAcc.set(
                accLower,
                (parentContainerTotalByAcc.get(accLower) || 0) + 1
              );
              parentContainerEffortByAcc.set(
                accLower,
                Math.round(((parentContainerEffortByAcc.get(accLower) || 0) + eff) * 100) / 100
              );
              if (isTaskReported) {
                parentContainerReportedByAcc.set(
                  accLower,
                  (parentContainerReportedByAcc.get(accLower) || 0) + 1
                );
              }
            });
            return;
          }

          // Leaf task (regular task or subtask): count task & credit effort ONLY when reported
          participants.forEach((accLower) => {
            leafTotalCountByAcc.set(accLower, (leafTotalCountByAcc.get(accLower) || 0) + 1);
            if (isTaskReported) {
              leafReportedCountByAcc.set(
                accLower,
                (leafReportedCountByAcc.get(accLower) || 0) + 1
              );
              const eff =
                snapTask.completionPercentage === 0
                  ? 0
                  : getMemberTaskEffort(snapTask, accLower);
              const prevEff = leafReportedEffortByAcc.get(accLower) || 0;
              leafReportedEffortByAcc.set(accLower, Math.round((prevEff + eff) * 100) / 100);
            }
          });

          // Check if the task already reached 100% or had an on-time REPORT_SUBMIT before 22:00 CN
          const hadOnTimeReport = normalizeActivityLogsList(
            snapTask.activityLogs as TaskActivityLog[] | Record<string, TaskActivityLog> | undefined
          ).some((log) => {
            if (log.actionType !== 'REPORT_SUBMIT' || !log.timestamp) return false;
            const ts = new Date(log.timestamp).getTime();
            return !Number.isNaN(ts) && ts >= weekStartMs && ts <= deadlineMs;
          });

          // If task was already Done 100% BEFORE 22:00 CN (no post-deadline submit), it is on time
          const isCompleted100BeforeDeadline =
            isCompleted100 && (!hasValidSubmit || submittedMs! <= deadlineMs);

          const isTaskLate =
            isTaskReported &&
            !isCompleted100BeforeDeadline &&
            (Boolean(snapTask.isSubmittedLate) ||
              (hasValidSubmit && submittedMs! > deadlineMs && !hadOnTimeReport));

          if (!isTaskLate) return;

          participants.forEach((accLower) => {
            lateCountByAcc.set(accLower, (lateCountByAcc.get(accLower) || 0) + 1);
          });
        });
      }
      }

      // Exclude disabled accounts and normalize leaf reported-only effort, penalties & tied Top 3 ranks
      const enrichedArchiveAwards = archive.awards
        .filter(
          (w) =>
            !users.some(
              (u) =>
                u.account.toLowerCase() === w.account.toLowerCase() &&
                (u.disabled || u.status === 'disabled')
            )
        )
        .map((w) => {
          const accLower = w.account.trim().toLowerCase();
          const detectedLateCount = Math.max(w.lateCount || 0, lateCountByAcc.get(accLower) || 0);

          const leafTotal = leafTotalCountByAcc.get(accLower) || 0;
          const parentTotal = parentContainerTotalByAcc.get(accLower) || 0;
          const parentReported = parentContainerReportedByAcc.get(accLower) || 0;
          const parentEffort = parentContainerEffortByAcc.get(accLower) || 0;

          // Detect legacy archive rows that double-counted container parent tasks alongside subtasks
          const oldArchiveCountedParents =
            hasMergedArchivedTasks &&
            parentTotal > 0 &&
            w.totalTasks >= leafTotal + parentTotal;

          const effectiveTotalTasks = oldArchiveCountedParents
            ? Math.max(0, w.totalTasks - parentTotal)
            : w.totalTasks;
          const effectiveSubmittedCount = oldArchiveCountedParents
            ? Math.min(effectiveTotalTasks, Math.max(0, w.submittedCount - parentReported))
            : w.submittedCount;

          const isMissing = oldArchiveCountedParents
            ? effectiveTotalTasks > 0 && effectiveSubmittedCount < effectiveTotalTasks
            : Boolean(w.isMissingReport) ||
              (effectiveTotalTasks > 0 && effectiveSubmittedCount < effectiveTotalTasks);
          const isLateSub =
            Boolean(w.isLateSubmission) ||
            detectedLateCount > 0 ||
            (Boolean(w.isLate) && !isMissing && !oldArchiveCountedParents);
          const hasAnyPenalty = isMissing || isLateSub;

          // Base effort after removing any double-counted container parent effort from legacy archives
          const normalizedBaseEffort = oldArchiveCountedParents
            ? Math.max(0, Math.round((w.totalEffort - parentEffort) * 100) / 100)
            : w.totalEffort;

          // Reported-only effort rule for archived weeks:
          // - 0 tasks or 0 reported tasks -> 0h
          // - All leaf tasks reported -> keep normalized frozen effort (includes 100% & <100% reported)
          // - Has unreported leaf tasks -> only count effort from reported leaf tasks
          let effectiveReportedEffort = normalizedBaseEffort;
          if (effectiveTotalTasks === 0 || effectiveSubmittedCount === 0) {
            effectiveReportedEffort = 0;
          } else if (effectiveSubmittedCount < effectiveTotalTasks && hasMergedArchivedTasks) {
            const mergedReported = leafReportedEffortByAcc.get(accLower) ?? 0;
            effectiveReportedEffort = Math.min(normalizedBaseEffort, mergedReported);
          }

          let penaltyType: 'LATE' | 'MISSING' | 'BOTH' | 'NONE' = 'NONE';
          let penaltyReason = w.penaltyReason || '';
          if (isMissing && isLateSub) {
            penaltyType = 'BOTH';
            penaltyReason = `Chưa báo cáo (${effectiveSubmittedCount}/${effectiveTotalTasks} task) & Báo cáo muộn ${detectedLateCount || 1} task sau 22:00 CN`;
          } else if (isMissing) {
            penaltyType = 'MISSING';
            penaltyReason = `Chưa báo cáo (${effectiveSubmittedCount}/${effectiveTotalTasks} task) trước 22:00 CN`;
          } else if (isLateSub) {
            penaltyType = 'LATE';
            penaltyReason =
              detectedLateCount > 0
                ? `Báo cáo muộn ${detectedLateCount} task sau 22:00 CN`
                : 'Báo cáo muộn sau 22:00 CN';
          } else {
            penaltyReason = '';
          }

          return {
            ...w,
            totalEffort: effectiveReportedEffort,
            submittedCount: effectiveSubmittedCount,
            totalTasks: effectiveTotalTasks,
            isLate: hasAnyPenalty,
            isMissingReport: isMissing,
            isLateSubmission: isLateSub,
            lateCount: detectedLateCount,
            penaltyType,
            penaltyReason,
          };
        });

      return applyTopThreeEffortRanks(enrichedArchiveAwards, true);
    }

    return calculateWeeklyAwardsForWeek(targetWeek, targetYear, false);
  };

  // Compute Weekly Award Summaries for current global selectedWeek
  const computeWeeklyAwards = (): WeeklyAwardSummary[] => {
    return getWeeklyAwardsForWeek(selectedWeek, selectedYear);
  };

  // Ticket Management Operations
  const createTicket = async (
    ticketData: Omit<Ticket, 'id' | 'code' | 'createdAt' | 'comments' | 'activityLogs'>
  ): Promise<Ticket> => {
    const newId = `ticket-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const nextNum = tickets.length + 1;
    const code = `REQ-${String(nextNum).padStart(3, '0')}`;
    const now = new Date().toISOString();

    const initialLog: TicketActivityLog = {
      id: `log-ticket-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: now,
      authorName: ticketData.fromName,
      authorAccount: ticketData.fromAccount,
      authorRole: ticketData.fromUserRole || 'Member',
      actionType: 'CREATE',
      summary: `Khởi tạo yêu cầu hỗ trợ liên team (From Team ${ticketData.fromRole} ➔ Team ${ticketData.toRole})`,
    };

    const newTicket: Ticket = {
      ...ticketData,
      id: newId,
      code,
      comments: [],
      activityLogs: [initialLog],
      createdAt: now,
      updatedAt: now,
      attachments: ticketData.attachments || [],
    };

    const cleanTicket = JSON.parse(
      JSON.stringify(newTicket, (_, v) => (v === undefined ? null : v))
    );
    await set(ref(database, `${DB_ROOT_NODE}/tickets/${newId}`), cleanTicket);

    // Step 1: Strictly match active users who actually belong to `newTicket.toRole`
    // using live dynamic `roles` table (no hardcoded role codes, no substring `.includes()`).
    const candidates = users
      .filter((u) => {
        if (u.disabled || u.status === 'disabled') return false;
        if (u.account.toLowerCase() === newTicket.fromAccount.toLowerCase()) return false;

        const userSpecs = [
          ...(u.specializations || []),
          ...((u as any).specialization ? [(u as any).specialization] : []),
        ];
        return userSpecs.some((s) => isRoleMatched(s, newTicket.toRole, roles));
      })
      .map((u) => {
        const hasExplicitMap =
          Boolean(u.specializationRoles) &&
          Object.keys(u.specializationRoles || {}).length > 0;
        const specRoleEntry = u.specializationRoles
          ? Object.entries(u.specializationRoles).find(([k]) =>
              isRoleMatched(k, newTicket.toRole, roles)
            )
          : undefined;
        const roleInTarget = (
          specRoleEntry?.[1] ||
          (u.role === 'Admin' ? 'Admin' : hasExplicitMap ? 'Member' : u.role || 'Member')
        ) as UserRole;
        return {
          user: u,
          rank: getUserLevelRank(roleInTarget),
        };
      });

    // Step 2: Notify highest-ranking members in that exact role.
    // If the role has Admin (rank 1), Leader (rank 2) in that same role also receives notifications.
    let finalTargets: User[] = [];
    if (candidates.length > 0) {
      const highestRank = Math.min(...candidates.map((c) => c.rank));
      const maxRankToNotify = highestRank === 1 ? 2 : highestRank;
      finalTargets = candidates
        .filter((c) => c.rank <= maxRankToNotify)
        .map((c) => c.user);
    }

    finalTargets.forEach((user) => {
      sendPushNotification({
        targetAccount: user.account,
        title: `🎫 [${newTicket.code}] Yêu cầu mới từ team ${newTicket.fromRole} ➜ ${newTicket.toRole}`,
        body: `${newTicket.fromName}: "${newTicket.title}"`,
        ticketId: newTicket.id,
        senderAccount: newTicket.fromAccount,
        senderName: newTicket.fromName,
        type: 'TICKET_CREATED',
      }).catch(console.error);
    });

    return newTicket;
  };

  const updateTicket = async (
    id: string,
    updates: Partial<Ticket>,
    options?: { logActionType?: TicketActivityLog['actionType']; logSummary?: string; skipLog?: boolean }
  ): Promise<void> => {
    const currentTicket = tickets.find((t) => t.id === id);
    if (!currentTicket) return;

    const now = new Date().toISOString();
    const authorName = authSession?.name || 'Người dùng';
    const authorAccount = authSession?.account || 'member';
    const authorRole = authSession?.role || 'Member';

    let activityLogs = currentTicket.activityLogs || [];

    if (!options?.skipLog) {
      const changes: string[] = [];
      let actionType: TicketActivityLog['actionType'] = options?.logActionType || 'GENERAL_UPDATE';

      if (options?.logSummary) {
        changes.push(options.logSummary);
      } else {
        if (updates.status && updates.status !== currentTicket.status) {
          actionType = 'STATUS_CHANGE';
          changes.push(`Trạng thái: "${currentTicket.status}" ➔ "${updates.status}"`);
        }
        if (updates.assignedTo !== undefined && updates.assignedTo !== currentTicket.assignedTo) {
          actionType = 'ASSIGNEE_CHANGE';
          changes.push(
            `Phân công: ${currentTicket.assignedTo ? `@${currentTicket.assignedTo}` : 'Chưa phân công'} ➔ ${
              updates.assignedTo ? `@${updates.assignedTo}` : 'Chưa phân công'
            }`
          );
        }
        if (updates.priority && updates.priority !== currentTicket.priority) {
          actionType = 'PRIORITY_CHANGE';
          changes.push(`Mức độ ưu tiên: "${currentTicket.priority}" ➔ "${updates.priority}"`);
        }
        if (updates.title && updates.title !== currentTicket.title) {
          actionType = 'DESC_UPDATE';
          changes.push(`Đổi tiêu đề: "${updates.title}"`);
        }
        if (updates.description !== undefined && updates.description !== currentTicket.description) {
          actionType = 'DESC_UPDATE';
          changes.push(`Cập nhật nội dung yêu cầu chi tiết`);
        }
        if (updates.resolutionNote !== undefined && updates.resolutionNote !== currentTicket.resolutionNote) {
          actionType = 'RESOLVE';
          changes.push(`Cập nhật giải pháp / kết quả xử lý`);
        }
      }

      if (changes.length > 0) {
        const logEntry: TicketActivityLog = {
          id: `log-ticket-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          timestamp: now,
          authorName,
          authorAccount,
          authorRole,
          actionType,
          summary: changes.join(' • '),
        };
        activityLogs = [logEntry, ...activityLogs];
      }
    }

    const updatedTicket: Ticket = {
      ...currentTicket,
      ...updates,
      activityLogs,
      updatedAt: now,
    };

    const cleanTicket = JSON.parse(
      JSON.stringify(updatedTicket, (_, v) => (v === undefined ? null : v))
    );
    await set(ref(database, `${DB_ROOT_NODE}/tickets/${id}`), cleanTicket);

    // Synchronize updates with linked task if any
    const linkedTaskIndex = tasks.findIndex(
      (t) => (currentTicket.createdTaskId && t.id === currentTicket.createdTaskId) || (t.ticketId && t.ticketId === id)
    );
    if (linkedTaskIndex !== -1) {
      const existingTask = tasks[linkedTaskIndex];
      const taskUpdates: Partial<Task> = {};
      if (updates.title) {
        taskUpdates.title = `[${currentTicket.code}] ${updates.title}`;
      }
      if (updates.description !== undefined) {
        taskUpdates.description = updates.description;
      }
      if (updates.priority) {
        taskUpdates.priority = updates.priority === 'Urgent' ? 'High' : updates.priority === 'High' ? 'High' : updates.priority === 'Medium' ? 'Medium' : 'Low';
      }
      if (Object.keys(taskUpdates).length > 0) {
        const syncLog: TaskActivityLog = {
          id: `log-ticket-sync-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          timestamp: now,
          authorName,
          authorAccount,
          authorRole,
          actionType: 'GENERAL_UPDATE',
          summary: `Đồng bộ cập nhật từ Request [${currentTicket.code}]`,
        };
        const updatedTask: Task = {
          ...existingTask,
          ...taskUpdates,
          updatedBy: `${authorName} (@${authorAccount})`,
          updatedAt: now,
          activityLogs: [syncLog, ...(existingTask.activityLogs || [])],
        };
        const newTasks = [...tasks];
        newTasks[linkedTaskIndex] = updatedTask;
        setTasks(newTasks);
        saveLocalTasksCache(newTasks);
        await saveTaskToFirebase(updatedTask);
      }
    }
  };

  const deleteTicket = async (id: string): Promise<void> => {
    await remove(ref(database, `${DB_ROOT_NODE}/tickets/${id}`));
  };

  const assignTicket = async (ticketId: string, assigneeAccount: string): Promise<void> => {
    const ticket = tickets.find((t) => t.id === ticketId);
    if (!ticket) return;

    const assignee = assigneeAccount
      ? users.find((u) => u.account.toLowerCase() === assigneeAccount.toLowerCase())
      : undefined;
    const now = new Date().toISOString();

    let createdTaskId = ticket.createdTaskId;
    let createdTaskTitle = ticket.createdTaskTitle;

    // Automatically create or update Task in the assignee's task list
    if (assigneeAccount) {
      const existingTaskIndex = tasks.findIndex(
        (t) => (ticket.createdTaskId && t.id === ticket.createdTaskId) || (t.ticketId && t.ticketId === ticket.id)
      );

      if (existingTaskIndex !== -1) {
        const existingTask = tasks[existingTaskIndex];
        const existingWeek = existingTask.weekNumber || selectedWeek;
        const existingYear = existingTask.year || selectedYear;
        const isTicketActive =
          ticket.status !== 'Closed' &&
          ticket.status !== 'Resolved' &&
          ticket.status !== 'Rejected';
        const isTaskInPastWeek =
          existingYear < selectedYear ||
          (existingYear === selectedYear && existingWeek < selectedWeek);

        const authorName = authSession?.name || 'Leader';
        const authorAccount = authSession?.account || 'Leader';
        const authorRole = authSession?.role || 'Leader';
        const updaterDisplay = `${authorName} (@${authorAccount})`;

        // If the linked task is still in an older archived/closed week while the Request is active
        // and being reassigned now, preserve the old week's frozen work in `weeklyHistory` and
        // bring the task forward into the current `selectedWeek` so the new assignee immediately
        // sees it in "Work Schedules -> Task Của Tôi"!
        let nextWeeklyHistory = existingTask.weeklyHistory
          ? { ...existingTask.weeklyHistory }
          : undefined;

        if (isTicketActive && isTaskInPastWeek) {
          const oldWeekKey = getWeeklyHistoryKey(existingWeek, existingYear);
          if (!nextWeeklyHistory?.[oldWeekKey]) {
            const frozenEntry = buildWeeklyHistoryEntryFromTask(existingTask, now, authorAccount);
            if (frozenEntry) {
              nextWeeklyHistory = {
                ...(nextWeeklyHistory || {}),
                [oldWeekKey]: frozenEntry,
              };
            }
          }
        }

        const wasDoneInPastWeek =
          isTaskInPastWeek &&
          (existingTask.status === 'Done' || (existingTask.completionPercentage || 0) >= 100);

        const reassignLog: TaskActivityLog = {
          id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          timestamp: now,
          authorName,
          authorAccount,
          authorRole,
          actionType: 'GENERAL_UPDATE',
          summary:
            isTicketActive && isTaskInPastWeek
              ? `Phân công lại Request [${ticket.code}] sang @${assigneeAccount} và chuyển sang Tuần ${selectedWeek} (giữ nguyên lịch sử Tuần ${existingWeek})`
              : `Phân công lại Request [${ticket.code}] sang @${assigneeAccount}`,
        };

        const updatedTask: Task = {
          ...existingTask,
          assigneeAccount,
          role: ticket.toRole,
          ...(isTicketActive && isTaskInPastWeek
            ? {
                weekNumber: selectedWeek,
                year: selectedYear,
                actualEffort: 0,
                memberEfforts: undefined,
                lastSubmittedAt: undefined,
                isSubmittedLate: undefined,
                status: 'In Progress' as TaskStatus,
                completionPercentage: wasDoneInPastWeek
                  ? 0
                  : existingTask.completionPercentage || 0,
                endDate: wasDoneInPastWeek ? undefined : existingTask.endDate,
                weeklyHistory: nextWeeklyHistory,
              }
            : {
                status: existingTask.status === 'Done' ? 'Done' : 'In Progress',
              }),
          updatedBy: updaterDisplay,
          updatedAt: now,
          activityLogs: [reassignLog, ...(existingTask.activityLogs || [])],
        };
        const newTasks = [...tasks];
        newTasks[existingTaskIndex] = updatedTask;
        setTasks(newTasks);
        saveLocalTasksCache(newTasks);
        saveTaskToFirebase(updatedTask).catch(console.error);
        createdTaskId = updatedTask.id;
        createdTaskTitle = updatedTask.title;
      } else {
        const taskTitle = `[${ticket.code}] ${ticket.title}`;
        const taskDesc = `${ticket.description}${
          ticket.attachments && ticket.attachments.length > 0
            ? '\n\n📎 Link tài liệu đính kèm:\n' + ticket.attachments.join('\n')
            : ''
        }`;

        const targetMilestone =
          milestones.find((m) => m.id === ticket.relatedMilestoneId) ||
          milestones.find((m) => isRoleMatched(m.role, ticket.toRole, roles)) ||
          milestones[0];

        const milestoneId = targetMilestone ? targetMilestone.id : 'ms-default';
        const milestoneTasks = tasks.filter((t) => t.milestoneId === milestoneId);
        const taskPriority: 'High' | 'Medium' | 'Low' =
          ticket.priority === 'Urgent' || ticket.priority === 'High'
            ? 'High'
            : ticket.priority === 'Low'
            ? 'Low'
            : 'Medium';

        const newTaskId = `tsk-req-${Date.now()}`;
        const authorDisplay = `${authSession?.name || 'Leader'} (@${authSession?.account || 'Leader'})`;

        const initialLog: TaskActivityLog = {
          id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          timestamp: now,
          authorName: authSession?.name || 'Leader',
          authorAccount: authSession?.account || 'Leader',
          authorRole: authSession?.role || 'Leader',
          actionType: 'CREATE',
          summary: `Tự động tạo task từ Request Ticket [${ticket.code}] do ${ticket.fromName} (Team ${ticket.fromRole}) gửi sang`,
        };

        const newTask: Task = {
          id: newTaskId,
          title: taskTitle,
          description: taskDesc,
          role: ticket.toRole,
          priority: taskPriority,
          estimatedEffort: 2,
          actualEffort: 0,
          status: 'In Progress',
          assigneeAccount,
          milestoneId,
          orderInMilestone: milestoneTasks.length + 1,
          completionPercentage: 0,
          weekNumber: selectedWeek,
          year: selectedYear,
          ticketId: ticket.id,
          createdBy: `${authSession?.name || 'Leader'} (Request Ticket ${ticket.code})`,
          createdAt: now,
          updatedBy: authorDisplay,
          updatedAt: now,
          activityLogs: [initialLog],
        };

        const updatedTasks = [...tasks, newTask];
        setTasks(updatedTasks);
        saveLocalTasksCache(updatedTasks);
        saveTaskToFirebase(newTask).catch(console.error);
        createdTaskId = newTaskId;
        createdTaskTitle = taskTitle;
      }
    } else {
      const existingTaskIndex = tasks.findIndex(
        (t) => (ticket.createdTaskId && t.id === ticket.createdTaskId) || (t.ticketId && t.ticketId === ticket.id)
      );
      if (existingTaskIndex !== -1) {
        const prevTask = tasks[existingTaskIndex];
        const unassignLog: TaskActivityLog = {
          id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
          timestamp: now,
          authorName: authSession?.name || 'Leader',
          authorAccount: authSession?.account || 'leader',
          authorRole: authSession?.role || 'Leader',
          actionType: 'ASSIGNEE_CHANGE',
          summary: `Hủy phân công Request [${ticket.code}] (trước đó: ${prevTask.assigneeAccount ? `@${prevTask.assigneeAccount}` : 'Chưa gán'})`,
        };
        const updatedTask: Task = {
          ...prevTask,
          assigneeAccount: '',
          status: 'To do',
          updatedBy: `${authSession?.name || 'Leader'} (@${authSession?.account || 'leader'})`,
          updatedAt: now,
          activityLogs: [unassignLog, ...(prevTask.activityLogs || [])],
        };
        const newTasks = [...tasks];
        newTasks[existingTaskIndex] = updatedTask;
        setTasks(newTasks);
        saveLocalTasksCache(newTasks);
        saveTaskToFirebase(updatedTask).catch(console.error);
      }
    }

    const updates: Partial<Ticket> = {
      assignedTo: assigneeAccount || '',
      assignedToName: assignee?.name || '',
      createdTaskId: createdTaskId || '',
      createdTaskTitle: createdTaskTitle || '',
      status: assigneeAccount && ticket.status === 'Open' ? 'In Progress' : ticket.status,
      updatedAt: now,
    };

    await updateTicket(ticketId, updates, {
      logActionType: 'ASSIGNEE_CHANGE',
      logSummary: assigneeAccount
        ? `Phân công xử lý cho @${assigneeAccount} (${assignee?.name || ''})`
        : 'Hủy phân công người xử lý',
    });

    if (assignee && assignee.account.toLowerCase() !== authSession?.account.toLowerCase()) {
      sendPushNotification({
        targetAccount: assignee.account,
        title: `📋 Phân công xử lý request [${ticket.code}]`,
        body: `${authSession?.name || 'Leader'} đã giao task cho bạn: "${ticket.title}" (Tuần ${selectedWeek})`,
        ticketId: ticket.id,
        taskId: createdTaskId,
        senderAccount: authSession?.account || 'Leader',
        senderName: authSession?.name || 'Leader',
        type: 'TICKET_ASSIGNED',
      }).catch(console.error);
    }
  };

  const resolveTicket = async (ticketId: string, resolutionNote: string): Promise<void> => {
    const ticket = tickets.find((t) => t.id === ticketId);
    if (!ticket) return;

    const now = new Date().toISOString();
    const updates: Partial<Ticket> = {
      status: 'Resolved',
      resolutionNote,
      resolvedBy: authSession?.account,
      resolvedByName: authSession?.name,
      resolvedAt: now,
      updatedAt: now,
    };

    await updateTicket(ticketId, updates, {
      logActionType: 'RESOLVE',
      logSummary: `Đánh dấu đã giải quyết yêu cầu. Giải pháp: "${resolutionNote}"`,
    });

    // Also mark linked task as Done if exists
    const linkedTaskIndex = tasks.findIndex(
      (t) => (ticket.createdTaskId && t.id === ticket.createdTaskId) || (t.ticketId && t.ticketId === ticket.id)
    );
    if (linkedTaskIndex !== -1) {
      const linkedTask = tasks[linkedTaskIndex];
      const resolveLog: TaskActivityLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: now,
        authorName: authSession?.name || 'Thành viên',
        authorAccount: authSession?.account || 'member',
        authorRole: authSession?.role || 'Member',
        actionType: 'GENERAL_UPDATE',
        summary: `Hoàn tất qua Request [${ticket.code}]: Trạng thái "${linkedTask.status}" ➔ "Done" • Tiến độ ${linkedTask.completionPercentage || 0}% ➔ 100%`,
      };
      const formattedResolutionNote =
        resolutionNote && resolutionNote.trim()
          ? formatNewNoteLine(resolutionNote.trim(), authSession)
          : '';
      const nextNotes = formattedResolutionNote
        ? linkedTask.notes && linkedTask.notes.trim()
          ? `${linkedTask.notes.trim()}\n${formattedResolutionNote}`
          : formattedResolutionNote
        : linkedTask.notes;
      const updatedTask: Task = {
        ...linkedTask,
        status: 'Done',
        completionPercentage: 100,
        notes: nextNotes,
        lastSubmittedAt: linkedTask.lastSubmittedAt || now,
        updatedBy: `${authSession?.name || 'Thành viên'} (@${authSession?.account || 'member'})`,
        updatedAt: now,
        activityLogs: [resolveLog, ...(linkedTask.activityLogs || [])],
      };
      const newTasks = [...tasks];
      newTasks[linkedTaskIndex] = updatedTask;
      setTasks(newTasks);
      saveLocalTasksCache(newTasks);
      saveTaskToFirebase(updatedTask).catch(console.error);
    }

    if (ticket.fromAccount.toLowerCase() !== authSession?.account.toLowerCase()) {
      sendPushNotification({
        targetAccount: ticket.fromAccount,
        title: `✅ [${ticket.code}] Request của bạn đã được giải quyết!`,
        body: `${authSession?.name || 'Team ' + ticket.toRole}: "${resolutionNote.slice(0, 100)}"`,
        ticketId: ticket.id,
        senderAccount: authSession?.account,
        senderName: authSession?.name,
        type: 'TICKET_RESOLVED',
      }).catch(console.error);
    }
  };

  const closeTicket = async (ticketId: string): Promise<void> => {
    const ticket = tickets.find((t) => t.id === ticketId);
    if (!ticket) return;

    const now = new Date().toISOString();
    const updates: Partial<Ticket> = {
      status: 'Closed',
      closedAt: now,
      updatedAt: now,
    };

    await updateTicket(ticketId, updates, {
      logActionType: 'CLOSE',
      logSummary: 'Xác nhận hoàn thành & đóng yêu cầu hỗ trợ',
    });

    if (ticket.fromAccount.toLowerCase() !== authSession?.account.toLowerCase()) {
      sendPushNotification({
        targetAccount: ticket.fromAccount,
        title: `🔒 [${ticket.code}] Request đã hoàn tất và đóng`,
        body: `Ticket "${ticket.title}" đã được đóng bởi ${authSession?.name}.`,
        ticketId: ticket.id,
        senderAccount: authSession?.account,
        senderName: authSession?.name,
        type: 'TICKET_CLOSED',
      }).catch(console.error);
    }
  };

  const reopenTicket = async (ticketId: string): Promise<void> => {
    const ticket = tickets.find((t) => t.id === ticketId);
    if (!ticket) return;

    const now = new Date().toISOString();
    const updates: Partial<Ticket> = {
      status: 'In Progress',
      closedAt: undefined,
      resolvedAt: undefined,
      updatedAt: now,
    };

    await updateTicket(ticketId, updates, {
      logActionType: 'REOPEN',
      logSummary: 'Mở lại yêu cầu để tiếp tục xử lý / sửa đổi',
    });

    // Also reopen and bring linked task to the current active week (preserving past week's history)
    const linkedTaskIndex = tasks.findIndex(
      (t) => (ticket.createdTaskId && t.id === ticket.createdTaskId) || (t.ticketId && t.ticketId === ticket.id)
    );
    if (linkedTaskIndex !== -1) {
      const linkedTask = tasks[linkedTaskIndex];
      const oldWeek = linkedTask.weekNumber || selectedWeek;
      const oldYear = linkedTask.year || selectedYear;
      const isInPastWeek =
        oldYear < selectedYear || (oldYear === selectedYear && oldWeek < selectedWeek);

      const authorName = authSession?.name || 'Leader';
      const authorAccount = authSession?.account || 'Leader';
      const authorRole = authSession?.role || 'Leader';

      let nextWeeklyHistory = linkedTask.weeklyHistory
        ? { ...linkedTask.weeklyHistory }
        : undefined;
      if (isInPastWeek) {
        const oldWeekKey = getWeeklyHistoryKey(oldWeek, oldYear);
        if (!nextWeeklyHistory?.[oldWeekKey]) {
          const frozenEntry = buildWeeklyHistoryEntryFromTask(linkedTask, now, authorAccount);
          if (frozenEntry) {
            nextWeeklyHistory = {
              ...(nextWeeklyHistory || {}),
              [oldWeekKey]: frozenEntry,
            };
          }
        }
      }

      const reopenLog: TaskActivityLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        timestamp: now,
        authorName,
        authorAccount,
        authorRole,
        actionType: 'GENERAL_UPDATE',
        summary: isInPastWeek
          ? `Mở lại Request [${ticket.code}] — chuyển task sang Tuần ${selectedWeek} (giữ nguyên lịch sử Tuần ${oldWeek})`
          : `Mở lại Request [${ticket.code}] để tiếp tục xử lý`,
      };

      const updatedTask: Task = {
        ...linkedTask,
        status: 'In Progress',
        ...(isInPastWeek
          ? {
              weekNumber: selectedWeek,
              year: selectedYear,
              actualEffort: 0,
              memberEfforts: undefined,
              lastSubmittedAt: undefined,
              isSubmittedLate: undefined,
              completionPercentage:
                (linkedTask.completionPercentage || 0) >= 100
                  ? 0
                  : linkedTask.completionPercentage || 0,
              endDate: undefined,
              weeklyHistory: nextWeeklyHistory,
            }
          : {
              completionPercentage:
                (linkedTask.completionPercentage || 0) >= 100
                  ? 50
                  : linkedTask.completionPercentage || 0,
              endDate: undefined,
            }),
        updatedBy: `${authorName} (@${authorAccount})`,
        updatedAt: now,
        activityLogs: [reopenLog, ...(linkedTask.activityLogs || [])],
      };

      const newTasks = [...tasks];
      newTasks[linkedTaskIndex] = updatedTask;
      setTasks(newTasks);
      saveLocalTasksCache(newTasks);
      saveTaskToFirebase(updatedTask).catch(console.error);
    }
  };

  const addTicketComment = async (
    ticketId: string,
    content: string,
    attachments?: string[]
  ): Promise<void> => {
    const ticket = tickets.find((t) => t.id === ticketId);
    if (!ticket || !authSession) return;

    const now = new Date().toISOString();
    const newComment: TicketComment = {
      id: `comm-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      ticketId,
      authorAccount: authSession.account,
      authorName: authSession.name,
      authorRole: authSession.role,
      authorSpecialization: authSession.specializations?.[0] || 'Member',
      content,
      createdAt: now,
      attachments: attachments || [],
    };

    const logEntry: TicketActivityLog = {
      id: `log-ticket-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: now,
      authorName: authSession.name,
      authorAccount: authSession.account,
      authorRole: authSession.role,
      actionType: 'COMMENT_ADD',
      summary: `Gửi phản hồi trao đổi: "${content.replace(/\n/g, ' ').slice(0, 80)}${
        content.length > 80 ? '...' : ''
      }"`,
    };

    const updatedComments = [...(ticket.comments || []), newComment];
    const updatedActivityLogs = [logEntry, ...(ticket.activityLogs || [])];

    const cleanTicket = JSON.parse(
      JSON.stringify(
        {
          ...ticket,
          comments: updatedComments,
          activityLogs: updatedActivityLogs,
          updatedAt: now,
        },
        (_, v) => (v === undefined ? null : v)
      )
    );

    await set(ref(database, `${DB_ROOT_NODE}/tickets/${ticketId}`), cleanTicket);

    // Notify only participants of this specific request exchange (creator, assignee, and previous commenters)
    const recipientAccounts = new Set<string>();
    if (ticket.fromAccount) recipientAccounts.add(ticket.fromAccount);
    if (ticket.assignedTo) recipientAccounts.add(ticket.assignedTo);
    if (Array.isArray(ticket.comments)) {
      ticket.comments.forEach((c) => {
        if (c.authorAccount) recipientAccounts.add(c.authorAccount);
      });
    }

    // Also notify any members tagged via @mention in the comment
    const mentionedAccounts = extractMentions(content, users);
    mentionedAccounts.forEach((targetAcc) => {
      recipientAccounts.add(targetAcc);
    });

    // Exclude the current commenter
    recipientAccounts.forEach((acc) => {
      if (acc.toLowerCase().trim() === authSession.account.toLowerCase().trim()) {
        recipientAccounts.delete(acc);
      }
    });

    const directlyTaggedAccounts = new Set(
      mentionedAccounts.map((a) => a.toLowerCase().trim())
    );

    recipientAccounts.forEach((acc) => {
      const isDirectlyTagged = directlyTaggedAccounts.has(acc.toLowerCase().trim());
      sendPushNotification({
        targetAccount: acc,
        title: isDirectlyTagged
          ? `🏷️ [${ticket.code}] @${authSession.name} đã nhắc tên bạn trong ticket`
          : `💬 [${ticket.code}] Phản hồi mới từ ${authSession.name}`,
        body: `"${content.slice(0, 100)}"`,
        ticketId: ticket.id,
        senderAccount: authSession.account,
        senderName: authSession.name,
        type: 'TICKET_COMMENT',
      }).catch(console.error);
    });
  };

  const setSimulatedTime = (time: string) => {
    isManualSimulatedTimeRef.current = true;
    simulatedTimeRef.current = time;
    setSimulatedTimeState(time);
    const parsed = new Date(time);
    if (!Number.isNaN(parsed.getTime())) {
      const resolved = resolveActiveOperationalWeek(weeklyArchives, parsed);
      setSelectedWeek(resolved.week);
      setSelectedYear(resolved.year);
    }
  };
  const resetSimulatedTime = () => {
    isManualSimulatedTimeRef.current = false;
    const nowDate = new Date();
    const nowStr = formatToLocalISOString(nowDate);
    simulatedTimeRef.current = nowStr;
    setSimulatedTimeState(nowStr);
    const resolved = resolveActiveOperationalWeek(weeklyArchives, nowDate);
    setSelectedWeek(resolved.week);
    setSelectedYear(resolved.year);
  };

  const resetToDefaultData = () => {
    seedFirebaseMockData();
  };

  const updateAIPermissions = async (config: AIPermissionsConfig) => {
    try {
      const cleanConfig: AIPermissionsConfig = {
        ...config,
        allowedAccounts: Array.from(new Set((config.allowedAccounts || []).map((a) => a.trim()))),
        updatedAt: Date.now(),
        updatedBy: authSession?.account || 'admin',
      };
      await set(ref(database, `${DB_ROOT_NODE}/aiPermissions`), cleanConfig);
      setAiPermissions(cleanConfig);
    } catch (err) {
      console.error('Failed to update AI permissions in Firebase:', err);
      throw err;
    }
  };

  const updateSystemPermissions = async (matrix: SystemPermissionsMatrix) => {
    try {
      const prunedMatrix = pruneRedundantOverrides(matrix, users);
      const guardedMatrix =
        !isRootAdminAccount(authSession) && systemPermissions
          ? preserveRootAdminOnlyPermissions(systemPermissions, prunedMatrix)
          : prunedMatrix;
      const cleanMatrix = sanitizeForFirebase<SystemPermissionsMatrix>({
        rolePermissions: guardedMatrix.rolePermissions || {},
        teamOverrides: guardedMatrix.teamOverrides || {},
        teamRoleOverrides: guardedMatrix.teamRoleOverrides || {},
        userOverrides: guardedMatrix.userOverrides || {},
        auditLogs: (guardedMatrix.auditLogs || []).slice(0, 100),
        updatedAt: Date.now(),
        updatedBy: authSession?.account || 'admin',
      });
      await set(ref(database, `${DB_ROOT_NODE}/systemPermissions`), cleanMatrix);
      setSystemPermissions(cleanMatrix);

      // Auto-sync AI permissions for backward compatibility
      const allowedAI = new Set<string>(['admin']);
      users.forEach((u) => {
        if (
          checkUserSystemPermission(u, 'ai_assistant', cleanMatrix) ||
          checkUserSystemPermission(u, 'ai_weekly_report', cleanMatrix)
        ) {
          allowedAI.add(u.account);
        }
      });
      const aiPerms: AIPermissionsConfig = {
        allowedAccounts: Array.from(allowedAI),
        featurePermissions: Object.fromEntries(
          users.map((u) => [
            u.account,
            {
              assistant: checkUserSystemPermission(u, 'ai_assistant', cleanMatrix),
              weeklyReport: checkUserSystemPermission(u, 'ai_weekly_report', cleanMatrix),
            },
          ])
        ),
        updatedAt: Date.now(),
        updatedBy: authSession?.account || 'admin',
      };
      await set(ref(database, `${DB_ROOT_NODE}/aiPermissions`), aiPerms);
      setAiPermissions(aiPerms);
    } catch (err) {
      console.error('Failed to update system permissions in Firebase:', err);
      throw err;
    }
  };

  const hasPermission = useCallback(
    (featureKey: string, user?: User | null) => {
      const target = user || authSession;
      return checkUserSystemPermission(target, featureKey, systemPermissions);
    },
    [authSession, systemPermissions]
  );

  const isUserAllowedAI = useCallback(
    (user?: User | null, feature?: 'assistant' | 'weeklyReport') => {
      const target = user || authSession;
      if (systemPermissions) {
        const featKey = feature === 'weeklyReport' ? 'ai_weekly_report' : 'ai_assistant';
        return checkUserSystemPermission(target, featKey, systemPermissions);
      }
      return isAIFeatureEnabled(target, feature, aiPermissions);
    },
    [authSession, aiPermissions, systemPermissions]
  );

  const broadcastSystemUpdate = useCallback(async (message?: string) => {
    try {
      const configRef = ref(database, `${DB_ROOT_NODE}/systemConfig`);
      await update(configRef, {
        version: APP_VERSION,
        lastDeployTime: Date.now(),
        message: message || APP_RELEASE_NOTE,
      });
    } catch (err) {
      console.error('Failed to broadcast system update:', err);
    }
  }, []);

  // Defense-in-depth: strip plaintext temporary passwords from React context
  // for everyone except Admin and Product Owner (PO).
  const exposedUsers = useMemo(() => {
    if (isUserAdminOrPO(authSession)) return users;
    return users.map((u) => {
      if (!u.tempPassword) return u;
      const { tempPassword: _hiddenTempPassword, ...safeUser } = u;
      return safeUser;
    });
  }, [users, authSession]);

  const todayDateOnlyStr = useMemo(() => getTodayDateOnlyString(simulatedTime), [simulatedTime]);

  const memberAvatarProfiles = useMemo(
    () =>
      computeAllMemberAvatarProfiles(users, tasks, todayDateOnlyStr, selectedWeek, selectedYear),
    [users, tasks, todayDateOnlyStr, selectedWeek, selectedYear]
  );

  const memoizedWeeklyAwards = useMemo(
    () => getWeeklyAwardsForWeek(selectedWeek, selectedYear),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedWeek, selectedYear, tasks, users, weeklyArchives, simulatedTime]
  );

  return (
    <AppContext.Provider
      value={{
        currentUser: authSession,
        authSession,
        isAuthHandoffInProgress,
        login,
        setupFirstTimePassword,
        changePassword,
        logout,
        users: exposedUsers,
        addUser,
        updateUser,
        batchImportUsers,
        deleteUser,
        resetUserPassword,
        resetAllUninitializedPasswords,
        roles,
        addRole,
        updateRole,
        deleteRole,
        reorderRoles,
        resources,
        addResource,
        updateResource,
        deleteResource,
        milestones,
        addMilestone,
        updateMilestone,
        deleteMilestone,
        tasks,
        addTask,
        addTasksBatch,
        createGroupWithSubtasks,
        wrapTaskIntoNewGroup,
        dismissGroupLegacyEffort,
        duplicateTask,
        updateTask,
        deleteTask,
        deleteTasks,
        reorderTasksInMilestone,
        submitTaskReport,
        updateTaskNotes,
        canEditTask,
        canReportTask,
        canDeleteTask,
        simulatedTime,
        setSimulatedTime,
        resetSimulatedTime,
        weeklyAwards: memoizedWeeklyAwards,
        getWeeklyAwardsForWeek,
        selectedWeek,
        setSelectedWeek,
        selectedYear,
        setSelectedYear,
        weeklyArchives,
        loadArchiveWeekSnapshot,
        loadTaskAuditLogs,
        acquireTrashSubscription,
        memberAvatarProfiles,
        finishWeekAndRollover,
        rollbackWeekArchive,
        transferTaskToNextWeek,
        undoTransferTaskToNextWeek,
        adminUpdateTaskWeeklyHistory,
        adminDeleteTaskWeeklyHistory,
        releaseTasksOfDisabledUsers,
        deletedTasks,
        restoreDeletedTask,
        restoreDeletedTasks,
        permanentlyDeleteTask,
        emptyTrash,
        resetToDefaultData,
        isFirebaseConnected,
        confirmDialog,
        hasUnreadNote,
        markNoteAsRead,

        requestTaskAssignment,
        approveTaskAssignment,
        rejectTaskAssignment,

        // Cross-Role Request Tickets
        tickets,
        createTicket,
        updateTicket,
        deleteTicket,
        assignTicket,
        resolveTicket,
        closeTicket,
        reopenTicket,
        addTicketComment,

        notifications,
        unreadNotificationsCount,
        markNotificationAsRead,
        markAllNotificationsAsRead,
        requestNotificationPermission,
        isPushEnabled,

        theme,
        toggleTheme,
        setTheme,

        aiPermissions,
        updateAIPermissions,
        isUserAllowedAI,
        systemPermissions,
        updateSystemPermissions,
        hasPermission,

        appVersion: APP_VERSION,
        broadcastSystemUpdate,
      }}
    >
      {children}
      <ConfirmModal
        isOpen={!!confirmState}
        options={confirmState}
        onClose={closeConfirm}
      />
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};

export const useOptionalApp = () => {
  return useContext(AppContext);
};


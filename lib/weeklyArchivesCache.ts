import {
  ArchiveAccountSnapshotMetrics,
  Task,
  TaskActivityLog,
  WeeklyHistoryArchive,
  getMemberTaskEffort,
} from '../types/task';
import { normalizeActivityLogsList } from './taskEffortHelper';

const IDB_NAME = 'saho-task-archives-cache';
const IDB_STORE = 'archives';
const IDB_VERSION = 1;

export interface CachedWeeklyArchivesMetaEntry {
  version: number;
  archivesMeta: WeeklyHistoryArchive[];
}

export interface CachedWeeklyArchiveWeekEntry {
  version: number;
  archiveId: string;
  tasksSnapshot: Task[];
}

function getWeekDateBase(weekNo: number, year: number = 2026): Date {
  const isoWeekNo = weekNo > 50 ? weekNo - 55 : weekNo;
  const jan4 = new Date(year, 0, 4);
  const dayOfWeek = jan4.getDay() || 7;
  const firstMonday = new Date(jan4);
  firstMonday.setDate(jan4.getDate() - dayOfWeek + 1);
  const start = new Date(firstMonday);
  start.setDate(firstMonday.getDate() + (isoWeekNo - 1) * 7);
  return start;
}

function getWeekSundayNoonMs(weekNo: number, year: number = 2026): number {
  const sunday = getWeekDateBase(weekNo, year);
  sunday.setDate(sunday.getDate() + 6);
  sunday.setHours(12, 0, 0, 0);
  return sunday.getTime();
}

function getWeekDeadlineMs(weekNo: number, year: number = 2026): number {
  const sunday = getWeekDateBase(weekNo, year);
  sunday.setDate(sunday.getDate() + 6);
  sunday.setHours(22, 0, 0, 0);
  return sunday.getTime();
}

/**
 * Strip heavy `tasksSnapshot` arrays while preserving all precomputed award, penalty,
 * container-ID, and count metadata needed by Leaderboard / Profile / BonusMinus / AI Drawer.
 */
export function buildLiteArchiveMeta(archive: WeeklyHistoryArchive): WeeklyHistoryArchive {
  const snapshot = Array.isArray(archive.tasksSnapshot) ? archive.tasksSnapshot : [];
  if (snapshot.length === 0) {
    const { tasksSnapshot: _omit, ...rest } = archive;
    return rest;
  }

  const archYear = archive.year || 2026;
  const sundayNoonMs = getWeekSundayNoonMs(archive.weekNumber, archYear);
  const deadlineMs = getWeekDeadlineMs(archive.weekNumber, archYear);
  const weekStartMs = deadlineMs - 7 * 24 * 60 * 60 * 1000;

  const containerParentIdSet = new Set<string>();
  const parentIdsWithSubtasks = new Set<string>();
  const snapshotTaskIdSet = new Set<string>();
  let doneTasksSnapshotCount = 0;

  snapshot.forEach((t) => {
    if (!t) return;
    if (t.id) snapshotTaskIdSet.add(t.id);
    if (t.parentTaskId) snapshotTaskIdSet.add(t.parentTaskId);
    if (t.isParentTask && t.id) containerParentIdSet.add(t.id);
    if (t.subtaskParentId) {
      containerParentIdSet.add(t.subtaskParentId);
      parentIdsWithSubtasks.add(t.subtaskParentId);
    }
    if (t.status === 'Done') doneTasksSnapshotCount += 1;
  });

  const statsMap: Record<string, ArchiveAccountSnapshotMetrics> = {};
  const ensureMetric = (accLower: string): ArchiveAccountSnapshotMetrics => {
    if (!statsMap[accLower]) {
      statsMap[accLower] = {
        lateCount: 0,
        leafReportedEffort: 0,
        leafTotalCount: 0,
        leafReportedCount: 0,
        parentContainerEffort: 0,
        parentContainerTotal: 0,
        parentContainerReported: 0,
      };
    }
    return statsMap[accLower];
  };

  snapshot.forEach((snapTask) => {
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
      participants.forEach((accLower) => {
        const m = ensureMetric(accLower);
        const eff =
          snapTask.completionPercentage === 0 ? 0 : getMemberTaskEffort(snapTask, accLower);
        m.parentContainerTotal += 1;
        m.parentContainerEffort = Math.round((m.parentContainerEffort + eff) * 100) / 100;
        if (isTaskReported) {
          m.parentContainerReported += 1;
        }
      });
      return;
    }

    participants.forEach((accLower) => {
      const m = ensureMetric(accLower);
      m.leafTotalCount += 1;
      if (isTaskReported) {
        m.leafReportedCount += 1;
        const eff =
          snapTask.completionPercentage === 0 ? 0 : getMemberTaskEffort(snapTask, accLower);
        m.leafReportedEffort = Math.round((m.leafReportedEffort + eff) * 100) / 100;
      }
    });

    const hadOnTimeReport = normalizeActivityLogsList(
      snapTask.activityLogs as TaskActivityLog[] | Record<string, TaskActivityLog> | undefined
    ).some((log) => {
      if (log.actionType !== 'REPORT_SUBMIT' || !log.timestamp) return false;
      const ts = new Date(log.timestamp).getTime();
      return !Number.isNaN(ts) && ts >= weekStartMs && ts <= deadlineMs;
    });

    const isCompleted100BeforeDeadline =
      isCompleted100 && (!hasValidSubmit || submittedMs! <= deadlineMs);
    const isTaskLate =
      isTaskReported &&
      !isCompleted100BeforeDeadline &&
      (Boolean(snapTask.isSubmittedLate) ||
        (hasValidSubmit && submittedMs! > deadlineMs && !hadOnTimeReport));

    if (isTaskLate) {
      participants.forEach((accLower) => {
        ensureMetric(accLower).lateCount += 1;
      });
    }
  });

  const { tasksSnapshot: _omit, ...rest } = archive;
  return {
    ...rest,
    tasksSnapshotCount: snapshot.length,
    doneTasksSnapshotCount,
    containerParentIds: Array.from(containerParentIdSet),
    snapshotTaskIds: Array.from(snapshotTaskIdSet),
    snapshotAwardStats: statsMap,
  };
}

function openArchivesDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function metaKey(cacheKey: string): string {
  return `${cacheKey}::meta`;
}

function weekKey(cacheKey: string, archiveId: string): string {
  return `${cacheKey}::week::${archiveId}`;
}

export async function readCachedWeeklyArchivesMeta(
  cacheKey: string
): Promise<CachedWeeklyArchivesMetaEntry | null> {
  const db = await openArchivesDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(metaKey(cacheKey));
      req.onsuccess = () => {
        const val = req.result as CachedWeeklyArchivesMetaEntry | undefined;
        if (val && typeof val.version === 'number' && Array.isArray(val.archivesMeta)) {
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readCachedArchiveWeekSnapshot(
  cacheKey: string,
  archiveId: string
): Promise<Task[] | null> {
  if (!archiveId) return null;
  const db = await openArchivesDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(weekKey(cacheKey, archiveId));
      req.onsuccess = () => {
        const val = req.result as CachedWeeklyArchiveWeekEntry | undefined;
        if (val && Array.isArray(val.tasksSnapshot)) {
          resolve(val.tasksSnapshot);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function writeCachedWeeklyArchivesSplit(
  cacheKey: string,
  version: number,
  fullArchives: WeeklyHistoryArchive[]
): Promise<WeeklyHistoryArchive[]> {
  const archivesMeta = fullArchives.map((a) => buildLiteArchiveMeta(a));
  const db = await openArchivesDb();
  if (!db) return archivesMeta;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(
        { version, archivesMeta } satisfies CachedWeeklyArchivesMetaEntry,
        metaKey(cacheKey)
      );
      fullArchives.forEach((a) => {
        store.put(
          {
            version,
            archiveId: a.id,
            tasksSnapshot: Array.isArray(a.tasksSnapshot) ? a.tasksSnapshot : [],
          } satisfies CachedWeeklyArchiveWeekEntry,
          weekKey(cacheKey, a.id)
        );
      });
      // Remove legacy monolithic key if present to reclaim disk space
      try {
        store.delete(cacheKey);
      } catch {}
      tx.oncomplete = () => resolve(archivesMeta);
      tx.onerror = () => resolve(archivesMeta);
    } catch {
      resolve(archivesMeta);
    }
  });
}

export async function writeCachedSingleArchiveWeek(
  cacheKey: string,
  version: number,
  fullArchive: WeeklyHistoryArchive,
  updatedArchivesMeta: WeeklyHistoryArchive[],
  replacedIds: string[] = []
): Promise<void> {
  const db = await openArchivesDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(
        {
          version,
          archiveId: fullArchive.id,
          tasksSnapshot: Array.isArray(fullArchive.tasksSnapshot) ? fullArchive.tasksSnapshot : [],
        } satisfies CachedWeeklyArchiveWeekEntry,
        weekKey(cacheKey, fullArchive.id)
      );
      replacedIds.forEach((id) => {
        if (id && id !== fullArchive.id) {
          store.delete(weekKey(cacheKey, id));
        }
      });
      store.put(
        { version, archivesMeta: updatedArchivesMeta } satisfies CachedWeeklyArchivesMetaEntry,
        metaKey(cacheKey)
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function writeCachedArchiveWeekSnapshotOnly(
  cacheKey: string,
  archiveId: string,
  tasksSnapshot: Task[],
  version: number = 0
): Promise<void> {
  const db = await openArchivesDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(
        {
          version,
          archiveId,
          tasksSnapshot,
        } satisfies CachedWeeklyArchiveWeekEntry,
        weekKey(cacheKey, archiveId)
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function deleteCachedArchiveWeeks(
  cacheKey: string,
  version: number,
  removedIds: string[],
  updatedArchivesMeta: WeeklyHistoryArchive[]
): Promise<void> {
  const db = await openArchivesDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      removedIds.forEach((id) => {
        if (id) store.delete(weekKey(cacheKey, id));
      });
      store.put(
        { version, archivesMeta: updatedArchivesMeta } satisfies CachedWeeklyArchivesMetaEntry,
        metaKey(cacheKey)
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

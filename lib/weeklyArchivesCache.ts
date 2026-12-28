import type { WeeklyHistoryArchive } from '../types/task';

const IDB_NAME = 'saho-task-archives-cache';
const IDB_STORE = 'archives';
const IDB_VERSION = 1;

export interface CachedWeeklyArchivesEntry {
  version: number;
  archives: WeeklyHistoryArchive[];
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

export async function readCachedWeeklyArchives(
  cacheKey: string
): Promise<CachedWeeklyArchivesEntry | null> {
  const db = await openArchivesDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(cacheKey);
      req.onsuccess = () => {
        const val = req.result as CachedWeeklyArchivesEntry | undefined;
        if (val && typeof val.version === 'number' && Array.isArray(val.archives)) {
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

export async function writeCachedWeeklyArchives(
  cacheKey: string,
  version: number,
  archives: WeeklyHistoryArchive[]
): Promise<void> {
  const db = await openArchivesDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put({ version, archives } satisfies CachedWeeklyArchivesEntry, cacheKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

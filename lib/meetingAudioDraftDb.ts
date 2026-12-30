/**
 * Lightweight IndexedDB persistence for in-flight AI Record audio drafts.
 * Protects meeting recordings if the browser tab is accidentally closed before
 * the automatic background AI summary finishes uploading to Gemini.
 */

export interface PendingAiAudioSegment {
  blob: Blob;
  mimeType: string;
  startSec: number;
  endSec: number;
}

export interface PendingAiMeetingDraft {
  id: string;
  sessionLockKey: string;
  account: string;
  roomId: string;
  roomTitle: string;
  roomKind: string;
  roleCode?: string;
  scheduleId?: string;
  scheduleDate?: string;
  scheduleTopic?: string;
  captureStartedAt: number;
  callStartedAt: number;
  updatedAt: number;
  participants: string[];
  speakerTimeline: Array<{ speaker: string; startSec: number; endSec: number }>;
  chatMessages: Array<{ senderName: string; senderAccount: string; text: string }>;
  notes: string;
  segments: PendingAiAudioSegment[];
}

const DB_NAME = 'saho-meeting-ai-drafts';
const STORE_NAME = 'drafts';
const DB_VERSION = 1;
const DEFAULT_MAX_AGE_MS = 48 * 60 * 60 * 1000;

function openDraftDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      resolve(null);
      return;
    }
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function savePendingMeetingDraft(
  draft: PendingAiMeetingDraft
): Promise<void> {
  try {
    const db = await openDraftDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({
          ...draft,
          account: (draft.account || '').trim().toLowerCase(),
          updatedAt: draft.updatedAt || Date.now(),
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          resolve();
        };
      } catch {
        db.close();
        resolve();
      }
    });
  } catch {
    // ignore storage errors silently
  }
}

export async function listPendingMeetingDrafts(
  account: string
): Promise<PendingAiMeetingDraft[]> {
  const cleanAcc = (account || '').trim().toLowerCase();
  if (!cleanAcc) return [];
  try {
    const db = await openDraftDb();
    if (!db) return [];
    return await new Promise<PendingAiMeetingDraft[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
          db.close();
          const all = Array.isArray(req.result) ? (req.result as PendingAiMeetingDraft[]) : [];
          const mine = all
            .filter((d) => d && (d.account || '').trim().toLowerCase() === cleanAcc)
            .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
          resolve(mine);
        };
        req.onerror = () => {
          db.close();
          resolve([]);
        };
      } catch {
        db.close();
        resolve([]);
      }
    });
  } catch {
    return [];
  }
}

export async function deletePendingMeetingDraft(id: string): Promise<void> {
  if (!id) return;
  try {
    const db = await openDraftDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      } catch {
        db.close();
        resolve();
      }
    });
  } catch {
    // ignore
  }
}

export async function pruneExpiredMeetingDrafts(
  maxAgeMs: number = DEFAULT_MAX_AGE_MS
): Promise<void> {
  try {
    const db = await openDraftDb();
    if (!db) return;
    const cutoff = Date.now() - maxAgeMs;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => {
          const all = Array.isArray(req.result) ? (req.result as PendingAiMeetingDraft[]) : [];
          all.forEach((d) => {
            if (!d?.id || (d.updatedAt || 0) < cutoff) {
              if (d?.id) store.delete(d.id);
            }
          });
        };
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      } catch {
        db.close();
        resolve();
      }
    });
  } catch {
    // ignore
  }
}

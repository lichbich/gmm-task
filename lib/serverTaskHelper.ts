import type { Metadata } from 'next';
import { DB_ROOT_NODE, FIREBASE_DATABASE_URL } from './firebase';

const FIREBASE_REST_URL = `${FIREBASE_DATABASE_URL}/${DB_ROOT_NODE}`;

export const DEFAULT_SITE_TITLE = 'Saho Task System - Hệ thống quản lý task & báo cáo';
export const DEFAULT_SITE_DESCRIPTION = 'Hệ thống quản lý task, milestones và báo cáo tiến độ';

export interface TaskSummaryForMeta {
  id: string;
  code?: string;
  title: string;
  role?: string;
  assigneeName?: string;
  assigneeAccount?: string;
  status?: string;
  completionPercentage?: number;
  actualEffort?: number | string;
  estimatedEffort?: number | string;
  weekNumber?: number | string;
  dueDate?: string;
  deadline?: string;
  description?: string;
}

/**
 * Normalize a task code into a safe Firebase RTDB key (handles subtask codes like MS01-FE-001.1)
 */
export function toSafeTaskCodeKey(code: string): string {
  return String(code || '')
    .trim()
    .toUpperCase()
    .replace(/[.#$\[\]\/]/g, '_');
}

// Lightweight in-memory metadata index inside the Node serverless instance (30s TTL).
// Avoids Next.js's 2MB Data Cache limit on `/tasks.json` (which silently broke `/task/ADH-FE-084`!)
// and strips heavy fields (activityLogs, description) down to <80KB in RAM.
interface CachedTaskIndex {
  expiresAt: number;
  byKey: Map<string, TaskSummaryForMeta>;
}

const g = globalThis as unknown as { __sahoTaskMetaCache?: CachedTaskIndex };
const META_INDEX_TTL_MS = 30_000;

function pickSummary(t: any, fallbackId: string): TaskSummaryForMeta {
  return {
    id: String(t.id || fallbackId),
    code: t.code ? String(t.code).trim() : undefined,
    title: String(t.title || ''),
    role: t.role ? String(t.role).trim() : undefined,
    assigneeName: t.assigneeName ? String(t.assigneeName).trim() : undefined,
    assigneeAccount: t.assigneeAccount ? String(t.assigneeAccount).trim() : undefined,
    status: t.status ? String(t.status) : undefined,
    completionPercentage: t.completionPercentage !== undefined ? Number(t.completionPercentage) : 0,
    actualEffort: t.actualEffort,
    estimatedEffort: t.estimatedEffort,
    weekNumber: t.weekNumber,
    dueDate: t.dueDate || t.endDate,
    deadline: t.deadline,
  };
}

async function fetchTaskByExactKey(key: string): Promise<TaskSummaryForMeta | null> {
  try {
    const res = await fetch(`${FIREBASE_REST_URL}/tasks/${encodeURIComponent(key)}.json`, {
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && typeof data === 'object' && data.title) {
      return pickSummary(data, key);
    }
  } catch {
    // ignore and continue fallback chain
  }
  return null;
}

async function getLightTaskIndex(): Promise<Map<string, TaskSummaryForMeta> | null> {
  const now = Date.now();
  if (g.__sahoTaskMetaCache && g.__sahoTaskMetaCache.expiresAt > now) {
    return g.__sahoTaskMetaCache.byKey;
  }

  try {
    // IMPORTANT: Must use `cache: 'no-store'` because `/tasks.json` is ~2MB+ and exceeds
    // Next.js Data Cache's 2MB limit, which previously caused code-based URL lookups to fail!
    const allRes = await fetch(`${FIREBASE_REST_URL}/tasks.json`, {
      cache: 'no-store',
    });
    if (!allRes.ok) return null;

    const allTasks = await allRes.json();
    if (!allTasks || typeof allTasks !== 'object') return null;

    const byKey = new Map<string, TaskSummaryForMeta>();
    for (const [key, raw] of Object.entries(allTasks)) {
      if (!raw || typeof raw !== 'object' || !(raw as any).title) continue;
      const summary = pickSummary(raw, key);
      const idLower = summary.id.trim().toLowerCase();
      const idNoPrefix = idLower.replace(/^tsk-/, '');
      byKey.set(idLower, summary);
      byKey.set(idNoPrefix, summary);
      if (summary.code) {
        const codeLower = summary.code.toLowerCase();
        byKey.set(codeLower, summary);
        byKey.set(toSafeTaskCodeKey(summary.code).toLowerCase(), summary);
      }
    }

    g.__sahoTaskMetaCache = {
      expiresAt: now + META_INDEX_TTL_MS,
      byKey,
    };
    return byKey;
  } catch (err) {
    console.warn('[fetchTaskForMetadata] Failed to build task index:', err);
    return null;
  }
}

/**
 * Fetch task data directly on server via Firebase REST API (supports both task IDs & task codes like ADH-FE-084)
 */
export async function fetchTaskForMetadata(rawTaskId: string): Promise<TaskSummaryForMeta | null> {
  if (!rawTaskId) return null;

  let decoded = String(rawTaskId);
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw string if malformed URI encoding
  }

  const trimmed = decoded.trim();
  const cleanId = trimmed.replace(/^tsk-/, '');
  if (!cleanId) return null;

  const looksLikeTaskCode = /^[A-Z0-9]+-[A-Z0-9]+-\d+(\.\d+)?$/i.test(trimmed);

  try {
    // 1. If identifier looks like a task code (e.g. ADH-FE-084, MS01-DES-015), try O(1) `taskCodeIndex` first!
    if (looksLikeTaskCode) {
      const safeCodeKey = toSafeTaskCodeKey(trimmed);
      try {
        const idxRes = await fetch(
          `${FIREBASE_REST_URL}/taskCodeIndex/${encodeURIComponent(safeCodeKey)}.json`,
          { cache: 'no-store' }
        );
        if (idxRes.ok) {
          const mappedId = await idxRes.json();
          if (typeof mappedId === 'string' && mappedId.trim()) {
            const found = await fetchTaskByExactKey(mappedId.trim());
            if (found) return found;
          }
        }
      } catch {
        // Fallback to lightweight index below
      }
    } else {
      // 2. Direct ID lookup: try exact key and `tsk-` prefixed key
      const direct = await fetchTaskByExactKey(trimmed);
      if (direct) return direct;

      if (!trimmed.startsWith('tsk-')) {
        const prefixed = await fetchTaskByExactKey(`tsk-${cleanId}`);
        if (prefixed) return prefixed;
      }
    }

    // 3. Fallback: lightweight in-memory index (no 2MB Next.js cache error!)
    const index = await getLightTaskIndex();
    if (index) {
      const hit =
        index.get(trimmed.toLowerCase()) ||
        index.get(cleanId.toLowerCase()) ||
        index.get(toSafeTaskCodeKey(trimmed).toLowerCase());
      if (hit && hit.title) {
        return hit;
      }
    }
  } catch (err) {
    console.warn('[fetchTaskForMetadata] Error fetching task from Firebase:', err);
  }

  return null;
}

/**
 * Build dynamic Next.js Metadata for a task
 */
export function buildTaskMetadata(task: TaskSummaryForMeta | null, rawTaskId: string, baseUrl?: string): Metadata {
  const siteUrl = (baseUrl || process.env.NEXT_PUBLIC_SITE_URL || 'https://www.sahotask.site').replace(/\/+$/, '');

  if (!task) {
    return {
      title: DEFAULT_SITE_TITLE,
      description: DEFAULT_SITE_DESCRIPTION,
    };
  }

  const role = task.role ? String(task.role).trim() : '';
  const title = (task.title || 'Chi tiết Task').trim();
  const assignee = task.assigneeName || task.assigneeAccount || 'Chưa phân công';

  const pct = Number(task.completionPercentage) || 0;
  let statusText = task.status || 'To do';
  if (pct >= 100) statusText = 'Done';
  else if (pct > 0 && statusText === 'To do') statusText = 'In Progress';

  const effort = Number(task.actualEffort) || Number(task.estimatedEffort) || 0;
  const week = task.weekNumber ? `Tuần ${task.weekNumber}` : '';
  const deadline = task.dueDate || task.deadline || '';

  // Avoid duplicating `[FE] FE | ...` when title already starts with the role prefix
  const hasRolePrefix =
    role && new RegExp(`^\\[?${role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]?\\s*[|:]`, 'i').test(title);
  const displayTitle = role && !hasRolePrefix ? `[${role}] ${title}` : title;
  const codePrefix = task.code ? `[${task.code}] ` : '';

  const metaTitle = `${codePrefix}${displayTitle} | Saho Task`;
  const metaDesc = `👤 Phụ trách: ${assignee} • 📊 Trạng thái: ${statusText} (${pct}%) • ⏱️ Effort: ${effort}h${week ? ` • 📅 ${week}` : ''}${deadline ? ` • ⏰ Hạn: ${deadline}` : ''}`;

  const identifier =
    (task.code && String(task.code).trim()) || String(task.id || rawTaskId).replace(/^tsk-/, '');
  const taskUrl = `${siteUrl}/task/${encodeURIComponent(identifier)}`;

  // Construct dynamic Open Graph Image URL
  const ogImageParams = new URLSearchParams({
    title,
    role,
    assignee,
    status: statusText,
    progress: String(pct),
    effort: String(effort),
    week: String(task.weekNumber || ''),
  });
  const ogImageUrl = `${siteUrl}/api/og?${ogImageParams.toString()}`;

  return {
    title: metaTitle,
    description: metaDesc,
    // Keep internal task links out of Google search results while preserving OG previews in chat apps
    robots: {
      index: false,
      follow: false,
    },
    openGraph: {
      title: `${codePrefix}${displayTitle}`,
      description: `👤 Phụ trách: ${assignee} | 📊 ${statusText} (${pct}%) | ⏱️ ${effort}h${week ? ` | 📅 ${week}` : ''}`,
      url: taskUrl,
      siteName: 'Saho Task System',
      type: 'website',
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: `${codePrefix}${displayTitle}`,
      description: `👤 Phụ trách: ${assignee} | 📊 ${statusText} (${pct}%) | ⏱️ ${effort}h`,
      images: [ogImageUrl],
    },
  };
}

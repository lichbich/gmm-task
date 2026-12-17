import { Task, Milestone, Specialization, TaskActivityLog, RoleItem } from '../types/task';

/**
 * Match a role string strictly against Admin-managed dynamic roles from Firebase
 * (exact code, name, id, or slash-separated segment of name such as "QC / Tester").
 */
function findMatchingDynamicRole(roleStr: string, roles?: RoleItem[]): RoleItem | undefined {
  if (!roleStr || !roles || roles.length === 0) return undefined;
  const trimmed = roleStr.trim();
  const upper = trimmed.toUpperCase();
  const lower = trimmed.toLowerCase();

  // 1a. Exact code match (case-insensitive)
  const byCode = roles.find((r) => r.code?.trim().toUpperCase() === upper);
  if (byCode) return byCode;

  // 1b. Exact full name or id match (case-insensitive)
  const byNameOrId = roles.find(
    (r) =>
      r.name?.trim().toLowerCase() === lower ||
      r.id?.trim().toLowerCase() === lower
  );
  if (byNameOrId) return byNameOrId;

  // 1c. Exact match on a slash/parenthesis segment of Admin-defined role name (e.g. "Tester" in "QC / Tester")
  const byNameSegment = roles.find((r) => {
    if (!r.name) return false;
    const segments = r.name
      .split(/[\/(),-]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    return segments.includes(lower);
  });
  if (byNameSegment) return byNameSegment;

  return undefined;
}

/**
 * Convert role / specialization string to standardized Role Prefix.
 * 100% dynamic: resolves strictly against Admin-configured roles from Firebase,
 * never hardcoding or cross-mapping one role into another.
 */
export function getRolePrefix(role?: Specialization | string, roles?: RoleItem[]): string {
  if (!role) return 'ALL';
  const trimmed = role.trim();
  if (!trimmed) return 'ALL';

  const matched = findMatchingDynamicRole(trimmed, roles);
  if (matched?.code) {
    return matched.code.trim().toUpperCase();
  }

  // Clean fallback directly from the role string itself (no hardcoded role dictionary)
  const clean = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length >= 2) return clean.substring(0, 6);
  return trimmed.toUpperCase() || 'ALL';
}

/**
 * Derive Scope Prefix (e.g. MS01, MS02, FND, ADH) from Milestone
 */
export function getScopePrefix(milestoneId?: string, milestones?: Milestone[]): string {
  if (!milestoneId || !milestoneId.trim()) {
    return 'ADH'; // Ad-hoc task not attached to any milestone
  }

  const ms = milestones?.find((m) => m.id === milestoneId);
  if (!ms) {
    // If milestone id itself contains milestone numbering (e.g. 'ms-1', 'm1', 'ms-design-3')
    const match = milestoneId.match(/(?:ms|m)[^\d]*(\d+)/i) || milestoneId.match(/(\d+)/);
    if (match) {
      const num = parseInt(match[1], 10);
      return `MS${String(num).padStart(2, '0')}`;
    }
    return 'ADH';
  }

  // Numbered milestone purely: MS01, MS02, MS03...
  let order = ms.order !== undefined && ms.order !== null ? Number(ms.order) : undefined;
  if (order === undefined || isNaN(order) || order <= 0) {
    // Extract leading number from title (e.g. "1. Foundation [Design]" -> 1, "3. Warehouse..." -> 3)
    const titleMatch = ms.title?.match(/^(\d+)\./) || ms.title?.match(/Milestone\s*(\d+)/i) || ms.title?.match(/(\d+)/);
    if (titleMatch) {
      order = parseInt(titleMatch[1], 10);
    }
  }

  // Fallback to finding index in milestones array
  if ((order === undefined || isNaN(order) || order <= 0) && milestones && milestones.length > 0) {
    const idx = milestones.findIndex((m) => m.id === milestoneId);
    if (idx >= 0) {
      order = idx + 1;
    }
  }

  const finalOrder = order && order > 0 ? order : 1;
  return `MS${String(finalOrder).padStart(2, '0')}`;
}

export interface ParsedTaskCode {
  raw: string;
  scope: string;
  role: string;
  sequenceNumber: number;
  subIndex?: number;
  isSubtask: boolean;
  baseCode: string; // The code without subtask suffix
}

/**
 * Regex for standard Task Code:
 * Format: [SCOPE]-[ROLE]-[NUMBER][.SUB]
 * e.g. MS01-FE-015, MS01-FE-015.01, ADH-BE-008
 */
export const TASK_CODE_REGEX = /^([A-Z0-9]{2,6})-([A-Z0-9]{2,5})-(\d{3,4})(?:\.(\d{2}))?$/;

/**
 * Parse a task code string into structured components
 */
export function parseTaskCode(code?: string): ParsedTaskCode | null {
  if (!code || typeof code !== 'string') return null;
  const match = code.trim().toUpperCase().match(TASK_CODE_REGEX);
  if (!match) return null;

  const scope = match[1];
  const role = match[2];
  const sequenceNumber = parseInt(match[3], 10);
  const subIndex = match[4] ? parseInt(match[4], 10) : undefined;
  const isSubtask = subIndex !== undefined;
  const baseCode = `${scope}-${role}-${match[3]}`;

  return {
    raw: code.trim().toUpperCase(),
    scope,
    role,
    sequenceNumber,
    subIndex,
    isSubtask,
    baseCode,
  };
}

/**
 * Check if a code string conforms to the hierarchical standard
 */
export function isValidTaskCode(code?: string): boolean {
  return Boolean(parseTaskCode(code));
}

export interface GenerateTaskCodeOptions {
  milestoneId?: string;
  role: Specialization;
  isSubtask?: boolean;
  subtaskParentId?: string;
  existingTasks: Task[];
  milestones?: Milestone[];
  roles?: RoleItem[];
}

/**
 * Generate next hierarchical task code adhering to:
 * - Single Source of Truth
 * - Scope & Role Taxonomy
 * - Auto-increment within Scope (Method 1)
 * - Subtask inheritance: [ParentCode].[01..99]
 */
export function generateNextTaskCode(options: GenerateTaskCodeOptions): string {
  const { milestoneId, role, isSubtask, subtaskParentId, existingTasks, milestones, roles } = options;

  // Case 1: Subtask inheriting parent code
  if (isSubtask || (subtaskParentId && subtaskParentId.trim() !== '')) {
    const parentTask = existingTasks.find((t) => t.id === subtaskParentId);
    if (parentTask) {
      // Ensure parent has a valid code
      const parentCode = parentTask.code && isValidTaskCode(parentTask.code)
        ? parentTask.code.split('.')[0] // Strip any sub-index if parent was erroneously tagged
        : generateNextTaskCode({
            milestoneId: parentTask.milestoneId,
            role: parentTask.role,
            isSubtask: false,
            existingTasks: existingTasks.filter((t) => t.id !== parentTask.id),
            milestones,
            roles,
          });

      // Find all existing subtasks of this parent
      const siblingSubtasks = existingTasks.filter(
        (t) => t.subtaskParentId === parentTask.id && t.code && t.code.startsWith(parentCode)
      );

      let maxSubIndex = 0;
      siblingSubtasks.forEach((st) => {
        const parsed = parseTaskCode(st.code);
        if (parsed?.subIndex && parsed.subIndex > maxSubIndex) {
          maxSubIndex = parsed.subIndex;
        }
      });

      const nextSubIndex = maxSubIndex + 1;
      return `${parentCode}.${String(nextSubIndex).padStart(2, '0')}`;
    }
  }

  // Case 2: Standalone or Parent Task
  const scope = getScopePrefix(milestoneId, milestones);
  const roleCode = getRolePrefix(role, roles);
  const prefix = `${scope}-${roleCode}`;

  // Find all tasks with same prefix (ignore subtasks and sub-indices for sequence counting)
  let maxSeq = 0;
  existingTasks.forEach((t) => {
    if (!t.code) return;
    const parsed = parseTaskCode(t.code);
    if (parsed && parsed.scope === scope && parsed.role === roleCode) {
      if (parsed.sequenceNumber > maxSeq) {
        maxSeq = parsed.sequenceNumber;
      }
    }
  });

  const nextSeq = maxSeq + 1;
  return `${prefix}-${String(nextSeq).padStart(3, '0')}`;
}

/**
 * Ensure a task has a valid code. If missing or invalid, generate one.
 */
export function ensureTaskCode(
  task: Task,
  existingTasks: Task[],
  milestones?: Milestone[],
  roles?: RoleItem[]
): string {
  const targetScope = getScopePrefix(task.milestoneId, milestones);
  const targetRole = getRolePrefix(task.role, roles);
  const parsed = parseTaskCode(task.code);
  const isMatching =
    Boolean(parsed) &&
    parsed?.scope === targetScope &&
    parsed?.role === targetRole &&
    Boolean(parsed?.isSubtask) === Boolean(task.isSubtask || task.subtaskParentId);

  if (isMatching && task.code) {
    return task.code;
  }
  return generateNextTaskCode({
    milestoneId: task.milestoneId,
    role: task.role,
    isSubtask: Boolean(task.isSubtask || task.subtaskParentId),
    subtaskParentId: task.subtaskParentId,
    existingTasks,
    milestones,
    roles,
  });
}

/**
 * Resolves the effective standardized task code for any task.
 * Guarantees that:
 * 1. If the task already has a conforming code matching its current milestone and role, return it.
 * 2. If the task code is missing or outdated/mismatched, dynamically computes the compliant code.
 * 3. Never returns empty string or legacy raw timestamp ID.
 */
export function getEffectiveTaskCode(
  task?: Task | null,
  allTasks?: Task[],
  milestones?: Milestone[],
  roles?: RoleItem[]
): string {
  if (!task) return '';
  const targetScope = getScopePrefix(task.milestoneId, milestones);
  const targetRole = getRolePrefix(task.role, roles);
  const parsed = parseTaskCode(task.code);

  const isSubtask = Boolean(task.isSubtask || task.subtaskParentId);
  const isCodeMatching =
    Boolean(parsed) &&
    parsed?.scope === targetScope &&
    parsed?.role === targetRole &&
    Boolean(parsed?.isSubtask) === isSubtask;

  if (isCodeMatching && task.code) {
    return task.code;
  }

  // Generate on-the-fly valid code
  return generateNextTaskCode({
    milestoneId: task.milestoneId,
    role: task.role,
    isSubtask,
    subtaskParentId: task.subtaskParentId,
    existingTasks: (allTasks || []).filter((t) => t.id !== task.id),
    milestones,
    roles,
  });
}

/**
 * Promote subtasks to standalone tasks when parent is deleted (Rule 3: Detach & Promote)
 * Preserves 100% actualEffort, completionPercentage, logs, and assigns new standalone codes.
 */
export function promoteSubtasksToStandalone(
  deletedParentId: string,
  allTasks: Task[],
  milestones?: Milestone[],
  authorInfo?: { name: string; account: string; role?: string },
  roles?: RoleItem[]
): Task[] {
  const authorName = authorInfo?.name || 'Hệ thống';
  const authorAccount = authorInfo?.account || 'system';
  const authorRole = authorInfo?.role || 'System';
  const nowIso = new Date().toISOString();

  // Tasks excluding the parent task and any subtasks to be promoted
  const subtasksToPromote = allTasks.filter((t) => t.subtaskParentId === deletedParentId);
  if (subtasksToPromote.length === 0) return [];

  const currentPool = allTasks.filter((t) => t.id !== deletedParentId && t.subtaskParentId !== deletedParentId);
  const promotedList: Task[] = [];

  subtasksToPromote.forEach((subtask) => {
    const oldCode = subtask.code || 'Chưa có mã';
    const newStandaloneCode = generateNextTaskCode({
      milestoneId: subtask.milestoneId,
      role: subtask.role,
      isSubtask: false,
      existingTasks: [...currentPool, ...promotedList],
      milestones,
      roles,
    });

    const promotionLog: TaskActivityLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      timestamp: nowIso,
      authorName,
      authorAccount,
      authorRole,
      actionType: 'GENERAL_UPDATE',
      summary: `Tách thành việc độc lập do Main task bị xóa. Mã mới: [${newStandaloneCode}] (Mã cũ: [${oldCode}])`,
    };

    const promotedTask: Task = {
      ...subtask,
      code: newStandaloneCode,
      isSubtask: false,
      subtaskParentId: undefined,
      subtaskParentTitle: undefined,
      subtaskReviewerAccount: undefined,
      updatedAt: nowIso,
      updatedBy: `${authorName} (@${authorAccount})`,
      activityLogs: [promotionLog, ...(subtask.activityLogs || [])],
    };

    promotedList.push(promotedTask);
  });

  return promotedList;
}

/**
 * Ensure all tasks in a collection have valid hierarchical codes (Data migration / enrich helper)
 */
export function enrichTasksWithHierarchicalCodes(
  tasks: Task[],
  milestones?: Milestone[],
  roles?: RoleItem[]
): { enrichedTasks: Task[]; hasChanges: boolean } {
  let hasChanges = false;
  const standaloneTasks: Task[] = [];
  const subtasksList: Task[] = [];

  // Split into standalone and subtasks to assign in hierarchical order
  tasks.forEach((t) => {
    if (t.subtaskParentId || t.isSubtask) {
      subtasksList.push(t);
    } else {
      standaloneTasks.push(t);
    }
  });

  const finalStandalone: Task[] = [];
  standaloneTasks.forEach((t) => {
    const parsed = parseTaskCode(t.code);

    // If task already has a valid hierarchical standalone code, preserve it permanently!
    // Never auto-mutate or renumber existing valid codes in background sync.
    if (t.code && isValidTaskCode(t.code) && !parsed?.isSubtask) {
      finalStandalone.push(t);
      return;
    }

    // Only assign a new code if code is missing or format is invalid
    hasChanges = true;
    const newCode = generateNextTaskCode({
      milestoneId: t.milestoneId,
      role: t.role,
      isSubtask: false,
      existingTasks: [...tasks, ...finalStandalone],
      milestones,
      roles,
    });

    finalStandalone.push({ ...t, code: newCode });
  });

  const finalSubtasks: Task[] = [];
  subtasksList.forEach((st) => {
    const parent = finalStandalone.find((p) => p.id === st.subtaskParentId);
    const parsed = parseTaskCode(st.code);

    // If subtask already has a valid hierarchical subtask code, preserve it permanently!
    if (st.code && isValidTaskCode(st.code) && parsed?.isSubtask) {
      finalSubtasks.push(st);
      return;
    }

    if (parent && parent.code) {
      hasChanges = true;
      const allCurrent = [...tasks, ...finalStandalone, ...finalSubtasks];
      const newSubCode = generateNextTaskCode({
        milestoneId: st.milestoneId || parent.milestoneId,
        role: st.role,
        isSubtask: true,
        subtaskParentId: st.subtaskParentId,
        existingTasks: allCurrent,
        milestones,
        roles,
      });

      finalSubtasks.push({
        ...st,
        code: newSubCode,
        isSubtask: true,
      });
    } else {
      // Orphaned subtask -> promote to standalone
      hasChanges = true;
      const allCurrent = [...tasks, ...finalStandalone, ...finalSubtasks];
      const newCode = generateNextTaskCode({
        milestoneId: st.milestoneId,
        role: st.role,
        isSubtask: false,
        existingTasks: allCurrent,
        milestones,
        roles,
      });

      finalSubtasks.push({
        ...st,
        code: newCode,
        isSubtask: false,
        subtaskParentId: undefined,
        subtaskParentTitle: undefined,
        subtaskReviewerAccount: undefined,
      });
    }
  });

  // Re-order according to original list
  const lookup = new Map<string, Task>();
  [...finalStandalone, ...finalSubtasks].forEach((t) => lookup.set(t.id, t));

  const enrichedTasks = tasks.map((t) => lookup.get(t.id) || t);
  return { enrichedTasks, hasChanges };
}

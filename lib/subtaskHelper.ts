import { Task, TaskStatus, getMemberTaskEffort } from '../types/task';

export interface ParentMetrics {
  totalEstimatedEffort: number;
  totalActualEffort: number;
  completionPercentage: number;
  status: TaskStatus;
  collaboratorAccounts: string[];
  memberEfforts: Record<string, number>;
  earliestStartDate?: string;
  latestEndDate?: string;
}

/**
 * Kiểm tra xem một task có phải là Subtask trực thuộc một Main task hay không
 */
export function isSubtask(task?: Task | null): boolean {
  if (!task) return false;
  return Boolean(task.isSubtask || (task.subtaskParentId && task.subtaskParentId.trim() !== ''));
}

/**
 * Kiểm tra xem một task có phải là Main task (Task cha) hay không
 */
export function isParentTask(task?: Task | null, allTasks?: Task[]): boolean {
  if (!task) return false;
  if (task.isParentTask) return true;
  if (allTasks && allTasks.length > 0) {
    return allTasks.some((t) => t.subtaskParentId === task.id);
  }
  return false;
}

/**
 * Lấy danh sách các subtask trực thuộc một Main task
 */
export function getSubtasksOfParent(parentId: string, allTasks: Task[]): Task[] {
  if (!parentId || !allTasks) return [];
  return allTasks.filter((t) => t.subtaskParentId === parentId);
}

/**
 * Tính toán số liệu tổng hợp của Main task dựa trên các subtask con:
 * - Tổng Est / Actual Effort / memberEfforts = cộng dồn từ các subtask con
 * - % Tiến độ: bình quân gia quyền theo effort
 * - Trạng thái: Done nếu toàn bộ subtask Done, In Progress nếu có tiến độ, To do nếu 0%
 * - Danh sách Collab: tự động gom những người tham gia subtask
 */
export function calculateParentMetrics(parentTask: Task, subtasks: Task[]): ParentMetrics {
  if (!subtasks || subtasks.length === 0) {
    if (parentTask.isParentTask) {
      return {
        totalEstimatedEffort: 0,
        totalActualEffort: 0,
        completionPercentage: 0,
        status: 'To do',
        collaboratorAccounts: parentTask.supporterAccounts || [],
        memberEfforts: {},
        earliestStartDate: parentTask.startDate,
        latestEndDate: parentTask.endDate,
      };
    }
    return {
      totalEstimatedEffort: Number(parentTask.estimatedEffort) || 0,
      totalActualEffort: Number(parentTask.actualEffort) || 0,
      completionPercentage: Number(parentTask.completionPercentage) || 0,
      status: parentTask.status,
      collaboratorAccounts: parentTask.supporterAccounts || [],
      memberEfforts: parentTask.memberEfforts || {},
      earliestStartDate: parentTask.startDate,
      latestEndDate: parentTask.endDate,
    };
  }

  // Tập hợp danh sách người làm subtask làm Collab cho Main task
  const parentAssignee = (parentTask.assigneeAccount || '').trim().toLowerCase();
  const collabsSet = new Set<string>();

  // Giữ lại các supporter có sẵn nếu có
  (parentTask.supporterAccounts || []).forEach((acc) => {
    if (acc && acc.trim().toLowerCase() !== parentAssignee) {
      collabsSet.add(acc.trim());
    }
  });

  // Cộng dồn memberEfforts theo từng thành viên từ các subtask con
  const memberEffortMap = new Map<string, { displayKey: string; total: number }>();
  const addMemberEffort = (acc: string, val: number) => {
    const clean = (acc || '').trim();
    if (!clean || val <= 0) return;
    const lower = clean.toLowerCase();
    const prev = memberEffortMap.get(lower);
    const nextTotal = Math.round(((prev?.total || 0) + val) * 100) / 100;
    memberEffortMap.set(lower, { displayKey: prev?.displayKey || clean, total: nextTotal });
  };

  let earliestStartDate: string | undefined;
  let latestEndDate: string | undefined;

  subtasks.forEach((s) => {
    if (s.assigneeAccount && s.assigneeAccount.trim().toLowerCase() !== parentAssignee) {
      collabsSet.add(s.assigneeAccount.trim());
    }
    (s.supporterAccounts || []).forEach((sup) => {
      if (sup && sup.trim().toLowerCase() !== parentAssignee) {
        collabsSet.add(sup.trim());
      }
    });

    if (s.startDate && s.startDate.trim()) {
      if (!earliestStartDate || s.startDate < earliestStartDate) {
        earliestStartDate = s.startDate;
      }
    }
    if (s.endDate && s.endDate.trim()) {
      if (!latestEndDate || s.endDate > latestEndDate) {
        latestEndDate = s.endDate;
      }
    }

    // Tổng hợp effort theo thành viên của subtask
    const subParticipants = new Set<string>();
    if (s.assigneeAccount && s.assigneeAccount.trim()) {
      subParticipants.add(s.assigneeAccount.trim());
    }
    (s.supporterAccounts || []).forEach((sup) => {
      if (sup && sup.trim()) subParticipants.add(sup.trim());
    });
    if (s.memberEfforts && typeof s.memberEfforts === 'object') {
      Object.keys(s.memberEfforts).forEach((k) => {
        if (k && k.trim()) subParticipants.add(k.trim());
      });
    }
    subParticipants.forEach((acc) => {
      const eff = getMemberTaskEffort(s, acc);
      if (eff > 0) {
        addMemberEffort(acc, eff);
      }
    });
  });

  const memberEfforts: Record<string, number> = {};
  memberEffortMap.forEach(({ displayKey, total }) => {
    memberEfforts[displayKey] = total;
  });

  // 1. Tổng hợp Effort
  const totalEstimatedEffort = Math.round(
    subtasks.reduce((sum, s) => sum + (Number(s.estimatedEffort) || 0), 0) * 100
  ) / 100;

  const totalActualEffort = Math.round(
    subtasks.reduce((sum, s) => sum + (Number(s.actualEffort) || 0), 0) * 100
  ) / 100;

  // 2. Tính % Tiến độ bình quân theo trọng số effort
  const totalWeight = subtasks.reduce(
    (sum, s) => sum + (Number(s.estimatedEffort) || Number(s.actualEffort) || 1),
    0
  );

  let completionPercentage = 0;
  if (totalWeight > 0) {
    const weightedSum = subtasks.reduce((sum, s) => {
      const weight = Number(s.estimatedEffort) || Number(s.actualEffort) || 1;
      const pct = Number(s.completionPercentage) || 0;
      return sum + pct * weight;
    }, 0);
    completionPercentage = Math.round(weightedSum / totalWeight);
  } else {
    const sumPct = subtasks.reduce((sum, s) => sum + (Number(s.completionPercentage) || 0), 0);
    completionPercentage = Math.round(sumPct / subtasks.length);
  }

  // 3. Tính trạng thái
  let status: TaskStatus = 'To do';
  const allDone = subtasks.every((s) => s.status === 'Done' || (Number(s.completionPercentage) || 0) >= 100);
  const anyInProgress = subtasks.some(
    (s) => s.status === 'In Progress' || ((Number(s.completionPercentage) || 0) > 0 && (Number(s.completionPercentage) || 0) < 100)
  );

  if (allDone && completionPercentage >= 100) {
    status = 'Done';
  } else if (anyInProgress || completionPercentage > 0) {
    status = 'In Progress';
  } else {
    status = 'To do';
  }

  return {
    totalEstimatedEffort,
    totalActualEffort,
    completionPercentage,
    status,
    collaboratorAccounts: Array.from(collabsSet),
    memberEfforts,
    earliestStartDate: earliestStartDate || parentTask.startDate,
    latestEndDate: status === 'Done' ? (latestEndDate || parentTask.endDate) : parentTask.endDate,
  };
}

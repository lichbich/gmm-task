import React, { useState, useEffect, useCallback, useMemo, useRef, useDeferredValue } from 'react';
import { useApp } from '../context/AppContext';
import { useSyncModalUrl, getTaskRouteIdentifier, findTaskByRouteIdentifier } from '../lib/sahoUrl';
import { Task, Specialization, TaskStatus, TaskActivityLog, getUserRoleInSpec, getTodayDateOnlyString, formatDateOnlyDisplay, isUserPM, isUserAdminOrPM, isRoleMatched, getEffectiveTaskStatus } from '../types/task';
import { X, Save, Plus, Edit2, ShieldAlert, MessageSquare, FileText, CheckSquare, Image as ImageIcon, Loader2, AlertTriangle, Sparkles, Calendar, Users, UserPlus, Trash2, CornerDownRight, GitFork, Layers, ChevronDown, ChevronRight, ChevronUp, Check, Copy, Link2, User, Flag, FolderOpen, FolderPlus, History, Activity, Clock, UserCheck, CheckCircle2 } from 'lucide-react';
import { Modal } from './common/Modal';
import { sahoToast } from './common/SahoToast';
import { Dropdown, DropdownOption } from './common/Dropdown';
import { DatePicker } from './common/DatePicker';
import { UserAvatar } from './common/UserAvatar';
import { insertCheckboxToText, removeImageFromDescription } from '../lib/descriptionHelper';
import { uploadAndInsertImage, getImageFilesFromClipboard, getImageFilesFromDrop } from '../lib/imageUploadHelper';
import { ImageAttachmentStrip } from './common/ImageAttachmentStrip';
import { ImageLightbox } from './common/ImageLightbox';
import { DescriptionEditor } from './common/DescriptionEditor';
import { TaskTitleInput } from './common/TaskTitleInput';
import { AITaskChatBox } from './AITaskChatBox';
import { SubTaskSuggestion, requestAIEffortSuggestion, isAIFeatureEnabled } from '../lib/geminiService';
import { ensureTaskTitlePrefix, getRoleTaskPrefix } from '../lib/taskPrefixHelper';
import { isSubtask, isParentTask, getSubtasksOfParent, calculateParentMetrics } from '../lib/subtaskHelper';
import { generateNextTaskCode, getRolePrefix, parseTaskCode } from '../lib/taskCodeHelper';
import { LinkExistingTasksModal } from './common/LinkExistingTasksModal';
import { AddToGroupModal } from './common/AddToGroupModal';
import { DraftSubtaskModal, DraftSubtaskItem } from './common/DraftSubtaskModal';
import { PickExistingTasksModal } from './common/PickExistingTasksModal';
import { WeeklyReportModal } from './WeeklyReportModal';
import { getTaskChainActivityLogs } from '../lib/taskEffortHelper';
import { TaskNotesDraftSection, mergeDraftNoteBeforeSave } from './common/TaskNotesDraftSection';

const formatDateTime = (isoOrStr: string) => {
  if (!isoOrStr) return '';
  try {
    const d = new Date(isoOrStr);
    if (isNaN(d.getTime())) return isoOrStr;
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${hours}:${minutes} • ${day}/${month}/${year}`;
  } catch {
    return isoOrStr;
  }
};

const getActionBadge = (actionType: string) => {
  switch (actionType) {
    case 'CREATE':
      return {
        icon: <FileText className="w-3.5 h-3.5 text-indigo-500" />,
        label: 'Khởi tạo',
        badgeClass: 'bg-indigo-50 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-800/80',
      };
    case 'REPORT_SUBMIT':
      return {
        icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />,
        label: 'Báo cáo',
        badgeClass: 'bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/80',
      };
    case 'NOTE_ADD':
      return {
        icon: <MessageSquare className="w-3.5 h-3.5 text-purple-500" />,
        label: 'Ghi chú',
        badgeClass: 'bg-purple-50 dark:bg-purple-950/80 text-purple-700 dark:text-purple-300 border-purple-200/80 dark:border-purple-800/80',
      };
    case 'ASSIGNEE_CHANGE':
      return {
        icon: <UserCheck className="w-3.5 h-3.5 text-blue-500" />,
        label: 'Phân công',
        badgeClass: 'bg-blue-50 dark:bg-blue-950/80 text-blue-700 dark:text-blue-300 border-blue-200/80 dark:border-blue-800/80',
      };
    default:
      return {
        icon: <Activity className="w-3.5 h-3.5 text-amber-500" />,
        label: 'Cập nhật',
        badgeClass: 'bg-amber-50 dark:bg-amber-950/80 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/80',
      };
  }
};

interface TaskModalProps {
  task?: Task | null;
  isOpen: boolean;
  onClose: () => void;
  initialMilestoneId?: string;
  initialRole?: Specialization;
  defaultWeek?: number;
  defaultAssignee?: string;
  initialSubtaskParent?: Task | null;
  onOpenCreateSubtask?: (parentTask: Task) => void;
  onSelectTaskToEdit?: (task: Task) => void;
  onOpenReport?: (task: Task) => void;
}

export const TaskModal: React.FC<TaskModalProps> = ({
  task,
  isOpen,
  onClose,
  initialMilestoneId,
  initialRole,
  defaultWeek,
  defaultAssignee,
  initialSubtaskParent,
  onOpenCreateSubtask,
  onSelectTaskToEdit,
  onOpenReport,
}) => {
  const { addTask, createGroupWithSubtasks, updateTask, deleteTask, milestones, users, currentUser, confirmDialog, roles, selectedWeek, selectedYear, simulatedTime, isUserAllowedAI, tasks, weeklyArchives, canReportTask, canDeleteTask } = useApp();

  // Keep expensive calculations paused when closed while staying active during the 220ms close animation
  const [isModalMountedOrClosing, setIsModalMountedOrClosing] = useState(isOpen);
  useEffect(() => {
    if (isOpen) {
      setIsModalMountedOrClosing(true);
      return;
    }
    const timer = setTimeout(() => setIsModalMountedOrClosing(false), 250);
    return () => clearTimeout(timer);
  }, [isOpen]);
  const isModalActive = isOpen || isModalMountedOrClosing;

  // AI features enabled based on permission config (Default: Admin, LichDT, QuynhNV, NhiHT)
  const canUseAI = isUserAllowedAI(currentUser, 'assistant');

  const allRoleCodes = roles.map((r) => r.code);

  // Match a specialization string strictly against Admin-configured dynamic roles (no fuzzy substring hacks)
  const matchRoleCode = (spec: string): string => {
    const clean = (spec || '').trim();
    if (!clean) return '';
    const matched = roles.find((r) => isRoleMatched(r.code, clean, roles) || isRoleMatched(r.name, clean, roles));
    return matched?.code || clean;
  };

  // Compute allowed roles for the current user: Admin/PM can define any role, Leader/Advisor/Member strictly within their specializations
  const allowedRoles: Specialization[] =
    isUserAdminOrPM(currentUser)
      ? allRoleCodes
      : currentUser?.specializations && currentUser.specializations.length > 0
      ? Array.from(new Set(currentUser.specializations.map(matchRoleCode).filter(Boolean)))
      : allRoleCodes[0]
      ? [allRoleCodes[0]]
      : [];

  // Match target role strictly against allowedRoles using dynamic roles table
  const matchRoleInAllowed = (target?: string): Specialization | undefined => {
    if (!target) return undefined;
    const direct = allowedRoles.find((r) => r === target);
    if (direct) return direct;
    const matched = allowedRoles.find((r) => isRoleMatched(r, target, roles));
    if (matched) return matched;
    return undefined;
  };

  // Default role resolution: match initialRole -> match user specialization -> first allowed role
  const getUserDefaultRole = (): Specialization => {
    const userSpecs = currentUser?.specializations || [];
    for (const spec of userSpecs) {
      const match = matchRoleInAllowed(spec);
      if (match) return match;
    }
    return allowedRoles[0] || '';
  };

  const defaultRole: Specialization =
    matchRoleInAllowed(initialRole) || getUserDefaultRole();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [role, setRole] = useState<Specialization>(defaultRole);
  const [estimatedEffort, setEstimatedEffort] = useState<number | string>(2);
  const [actualEffort, setActualEffort] = useState<number | string>(0);
  const [completionPercentage, setCompletionPercentage] = useState<number>(0);
  const [assigneeAccount, setAssigneeAccount] = useState<string>('');
  const [supporterAccounts, setSupporterAccounts] = useState<string[]>([]);
  const [milestoneId, setMilestoneId] = useState<string>('');
  const [status, setStatus] = useState<TaskStatus>('To do');
  const [priority, setPriority] = useState<'High' | 'Medium' | 'Low'>('Medium');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [weekNumber, setWeekNumber] = useState<number | undefined>(undefined);
  const [notes, setNotes] = useState<string>('');
  const [draftNoteInput, setDraftNoteInput] = useState<string>('');
  const [isUploadingImage, setIsUploadingImage] = useState<boolean>(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Subtask system state
  const [isSubtaskMode, setIsSubtaskMode] = useState<boolean>(false);
  const [subtaskParentId, setSubtaskParentId] = useState<string>('');
  const [subtaskParentTitle, setSubtaskParentTitle] = useState<string>('');
  const [subtaskReviewerAccount, setSubtaskReviewerAccount] = useState<string>('');
  const [isLinkExistingModalOpen, setIsLinkExistingModalOpen] = useState<boolean>(false);
  const [isAddToGroupOpen, setIsAddToGroupOpen] = useState<boolean>(false);
  // Kiểu 1: Segmented toggle khi tạo mới (`Task` | `Main task`)
  const [createAsGroup, setCreateAsGroup] = useState<boolean>(false);
  // Mandatory subtasks when creating a new Main task (existing standalone tasks + full detailed new subtasks)
  const [draftSubtasks, setDraftSubtasks] = useState<DraftSubtaskItem[]>([]);
  const [selectedExistingSubtaskIds, setSelectedExistingSubtaskIds] = useState<string[]>([]);
  const [isDraftSubtaskModalOpen, setIsDraftSubtaskModalOpen] = useState<boolean>(false);
  const [editingDraftSubtask, setEditingDraftSubtask] = useState<DraftSubtaskItem | null>(null);
  const [isPickExistingModalOpen, setIsPickExistingModalOpen] = useState<boolean>(false);

  // Subtasks list for current task (if Main task)
  const existingSubtasks = task ? tasks.filter((t) => t.subtaskParentId === task.id) : [];
  const hasSubtasks = existingSubtasks.length > 0;
  const isGroupMode = Boolean(task ? (task.isParentTask || hasSubtasks) : createAsGroup);
  const parentMetrics = isGroupMode && task ? calculateParentMetrics(task, existingSubtasks) : null;

  const selectedExistingSubtasks = useMemo(
    () =>
      selectedExistingSubtaskIds
        .map((id) => tasks.find((t) => t.id === id))
        .filter((t): t is Task => Boolean(t)),
    [selectedExistingSubtaskIds, tasks]
  );
  const totalPendingMainSubtasks = draftSubtasks.length + selectedExistingSubtasks.length;
  const pendingMainTotalEst = useMemo(() => {
    const sumDraft = draftSubtasks.reduce((acc, s) => acc + (Number(s.estimatedEffort) || 0), 0);
    const sumExisting = selectedExistingSubtasks.reduce((acc, s) => acc + (Number(s.estimatedEffort) || 0), 0);
    return Math.round((sumDraft + sumExisting) * 100) / 100;
  }, [draftSubtasks, selectedExistingSubtasks]);

  // Internal fallback for WeeklyReportModal
  const [isInternalReportOpen, setIsInternalReportOpen] = useState<boolean>(false);

  const handleOpenReport = () => {
    if (isGroupMode) return;
    if (onOpenReport && task) {
      onClose();
      onOpenReport(task);
    } else if (task) {
      setIsInternalReportOpen(true);
    }
  };

  const effectiveDisplayPct = parentMetrics
    ? parentMetrics.completionPercentage
    : (task?.completionPercentage ?? 0);

  const effectiveDisplayStatus = parentMetrics
    ? parentMetrics.status
    : task
    ? getEffectiveTaskStatus(task)
    : 'To do';

  const canReportThisTask = Boolean(task && !isGroupMode && canReportTask(task, currentUser));

  // Helper to extract creation timestamp of a task
  const getTaskCreatedTime = (t: Task): number => {
    if (t.createdAt) {
      const time = new Date(t.createdAt).getTime();
      if (!isNaN(time) && time > 0) return time;
    }
    if (t.id && t.id.startsWith('tsk-')) {
      const match = t.id.match(/^tsk-(\d+)/);
      if (match) {
        const time = parseInt(match[1], 10);
        if (!isNaN(time) && time > 0) return time;
      }
    }
    if (t.updatedAt) {
      const time = new Date(t.updatedAt).getTime();
      if (!isNaN(time) && time > 0) return time;
    }
    const idx = tasks.indexOf(t);
    return idx >= 0 ? idx : 0;
  };

  // Candidate Main tasks only (regular tasks cannot be selected as parent)
  const potentialParentTasks = useMemo(() => {
    if (!isModalActive) return [];
    const parentIdSet = new Set<string>();
    const taskIndexMap = new Map<string, number>();
    tasks.forEach((item, idx) => {
      taskIndexMap.set(item.id, idx);
      if (item.subtaskParentId) parentIdSet.add(item.subtaskParentId);
    });

    const getFastCreatedTime = (t: Task): number => {
      if (t.createdAt) {
        const time = new Date(t.createdAt).getTime();
        if (!isNaN(time) && time > 0) return time;
      }
      if (t.id && t.id.startsWith('tsk-')) {
        const match = t.id.match(/^tsk-(\d+)/);
        if (match) {
          const time = parseInt(match[1], 10);
          if (!isNaN(time) && time > 0) return time;
        }
      }
      if (t.updatedAt) {
        const time = new Date(t.updatedAt).getTime();
        if (!isNaN(time) && time > 0) return time;
      }
      return taskIndexMap.get(t.id) ?? 0;
    };

    return tasks
      .filter((t) => {
        // Exclude itself
        if (task && t.id === task.id) return false;
        // Exclude current subtasks of this task (prevent circular hierarchy)
        if (task && t.subtaskParentId === task.id) return false;
        // Exclude any task that is already a subtask
        if (t.isSubtask || (t.subtaskParentId && t.subtaskParentId.trim() !== '')) return false;

        // Keep already selected parent even if roles differ
        if (subtaskParentId && t.id === subtaskParentId) return true;

        // Strictly ONLY Main tasks can contain subtasks
        if (!t.isParentTask && !parentIdSet.has(t.id)) return false;

        // Only suggest Main tasks matching current task's role
        if (role && !isRoleMatched(t.role, role, roles)) return false;

        return true;
      })
      .sort((a, b) => {
        // 1. Đẩy các task mới tạo nhất lên đầu danh sách (đặc biệt khi vừa tạo task bố xong tạo tiếp task con)
        const aCreated = getFastCreatedTime(a);
        const bCreated = getFastCreatedTime(b);
        if (aCreated !== bCreated) {
          return bCreated - aCreated;
        }

        // 2. Ưu tiên tuần hiện tại
        const aWeek = a.weekNumber || 0;
        const bWeek = b.weekNumber || 0;
        const targetWeek = weekNumber || selectedWeek || 0;
        const aSameWeek = aWeek === targetWeek ? 1 : 0;
        const bSameWeek = bWeek === targetWeek ? 1 : 0;
        if (aSameWeek !== bSameWeek) return bSameWeek - aSameWeek;
        if (bWeek !== aWeek) return bWeek - aWeek;

        // 3. Alphabetical
        return (a.title || '').localeCompare(b.title || '');
      });
  }, [isModalActive, tasks, task, role, roles, subtaskParentId, weekNumber, selectedWeek]);

  // Options formatted for common Dropdown component
  const parentDropdownOptions = useMemo<DropdownOption[]>(() => {
    const list: DropdownOption[] = [
      {
        value: '',
        label: '-- Không thuộc Main task --',
        subLabel: 'Task đứng độc lập',
      },
    ];

    potentialParentTasks.forEach((p) => {
      const weekStr = p.weekNumber ? `Tuần ${p.weekNumber}` : 'Backlog';
      const assigneeStr = p.assigneeAccount ? `@${p.assigneeAccount}` : 'Chưa gán';
      const statusStr = p.status ? ` • ${p.status}` : '';
      const createdTime = getTaskCreatedTime(p);
      const isVeryRecent = Date.now() - createdTime < 24 * 60 * 60 * 1000 && createdTime > 1000000;

      list.push({
        value: p.id,
        label: `[${p.role}] ${p.title}`,
        subLabel: `${weekStr} • Phụ trách: ${assigneeStr}${statusStr}`,
        badge: isVeryRecent ? (
          <span className="text-[10px] bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 font-semibold px-1.5 py-0.5 rounded-md border border-emerald-300/80 dark:border-emerald-700">
            Mới tạo
          </span>
        ) : undefined,
      });
    });

    return list;
  }, [potentialParentTasks]);

  const creatorDisplay = useMemo(() => {
    if (!task) return currentUser?.name || currentUser?.account || 'Bạn';
    if (task.createdBy) return task.createdBy;
    return 'Hệ thống';
  }, [task, currentUser]);

  const createdDateDisplay = useMemo(() => {
    if (!task) return 'Hôm nay (Tạo mới)';
    if (!task.createdAt) return 'Không rõ thời gian';
    try {
      const d = new Date(task.createdAt);
      if (isNaN(d.getTime())) return task.createdAt;
      return d.toLocaleDateString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });
    } catch {
      return task.createdAt;
    }
  }, [task]);

  const [isHistoryOpen, setIsHistoryOpen] = useState<boolean>(false);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);

  const previewCode = useMemo(() => {
    if (!isModalActive) return '';
    const expectedRolePrefix = getRolePrefix(role, roles);
    const parsed = parseTaskCode(task?.code);
    const isCodeRoleMatching = parsed && parsed.role === expectedRolePrefix;

    const isUnchanged =
      Boolean(task?.code) &&
      isCodeRoleMatching &&
      task?.milestoneId === milestoneId &&
      task?.role === role &&
      Boolean(task?.isSubtask || task?.subtaskParentId) === Boolean(isSubtaskMode || subtaskParentId) &&
      (task?.subtaskParentId || '') === (subtaskParentId || '');

    if (isUnchanged) return task!.code;

    return generateNextTaskCode({
      milestoneId: milestoneId,
      role: role,
      isSubtask: Boolean(isSubtaskMode || subtaskParentId),
      subtaskParentId: subtaskParentId,
      existingTasks: tasks.filter((t) => t.id !== task?.id),
      milestones,
      roles,
    });
  }, [isModalActive, task, milestoneId, role, isSubtaskMode, subtaskParentId, tasks, milestones, roles]);

  const assigneeUser = useMemo(() => {
    if (!task?.assigneeAccount) return null;
    return users.find((u) => u.account.toLowerCase() === task.assigneeAccount.toLowerCase()) || null;
  }, [task?.assigneeAccount, users]);

  const activityLogsList: TaskActivityLog[] = useMemo(() => {
    if (!isModalActive || !task) return [];
    return getTaskChainActivityLogs(task, tasks, weeklyArchives);
  }, [isModalActive, task, tasks, weeklyArchives]);

  // Mobile tab state ('form' | 'ai')
  const [activeMobileTab, setActiveMobileTab] = useState<'form' | 'ai'>('form');
  const [showAIChat, setShowAIChat] = useState<boolean>(false);

  // AI Effort Estimation & Breakdown state
  const [isAILoadingEffort, setIsAILoadingEffort] = useState<boolean>(false);
  const [aiEffortReasoning, setAiEffortReasoning] = useState<string | null>(null);
  const [aiEffortError, setAiEffortError] = useState<string | null>(null);

  // Helper to map AI suggested role to an existing allowed role in the project
  const mapAiRoleToAppRole = (aiRole: string): Specialization => {
    const norm = (aiRole || '').toLowerCase().trim();
    if (norm.includes('design') || norm.includes('ui') || norm.includes('ux') || norm.includes('thiết kế')) {
      return matchRoleInAllowed('Design') || matchRoleInAllowed('Designer') || defaultRole;
    }
    if (norm.includes('front') || norm === 'fe' || norm.includes('giao diện') || norm.includes('react')) {
      return matchRoleInAllowed('FE') || matchRoleInAllowed('Frontend') || defaultRole;
    }
    if (norm.includes('back') || norm === 'be' || norm.includes('máy chủ') || norm.includes('server') || norm.includes('api')) {
      return matchRoleInAllowed('BE') || matchRoleInAllowed('Backend') || defaultRole;
    }
    if (norm.includes('test') || norm.includes('qa') || norm.includes('qc') || norm.includes('kiểm thử')) {
      return matchRoleInAllowed('QA') || matchRoleInAllowed('Tester') || defaultRole;
    }
    if (norm === 'dev') {
      return matchRoleInAllowed('FE') || matchRoleInAllowed('BE') || defaultRole;
    }
    return matchRoleInAllowed(aiRole) || defaultRole;
  };

  const handleSuggestEffort = async () => {
    const taskTitle = title.trim();
    if (!taskTitle && !description.trim()) {
      setAiEffortError('Vui lòng nhập tên hoặc mô tả task để AI ước tính giờ.');
      return;
    }

    setIsAILoadingEffort(true);
    setAiEffortError(null);
    setAiEffortReasoning(null);

    try {
      const result = await requestAIEffortSuggestion(taskTitle || 'Đầu việc', description, role);
      if (result.error) {
        setAiEffortError(result.error);
      } else {
        setEstimatedEffort(result.estimatedEffort);
        setAiEffortReasoning(result.reasoning);
      }
    } catch (err: any) {
      setAiEffortError(err.message || 'Lỗi ước tính giờ.');
    } finally {
      setIsAILoadingEffort(false);
    }
  };

  const handleApplySingleTaskFromAI = (subTask: SubTaskSuggestion) => {
    setTitle(subTask.taskName);
    const targetRole = mapAiRoleToAppRole(subTask.role);
    setRole(targetRole);
    setEstimatedEffort(subTask.estimatedEffort);
    setDescription(subTask.description);
    setAiEffortReasoning(null);
    setAiEffortError(null);
    setActiveMobileTab('form');
  };

  const handleApplyFullBreakdownFromAI = (tasksList: SubTaskSuggestion[]) => {
    if (!tasksList || tasksList.length === 0) return;
    if (tasksList.length === 1) {
      handleApplySingleTaskFromAI(tasksList[0]);
      return;
    }
    const first = tasksList[0];
    setTitle(first.taskName);
    setRole(mapAiRoleToAppRole(first.role));
    setEstimatedEffort(first.estimatedEffort);

    const checklist = tasksList
      .map(
        (t) =>
          `- [ ] [${t.role}] ${t.taskName} (${t.estimatedEffort}h)\n  ${t.description.replace(/\n/g, '\n  ')}`
      )
      .join('\n\n');
    setDescription(checklist);
    setAiEffortReasoning(null);
    setAiEffortError(null);
    setActiveMobileTab('form');
  };

  const handleAppendChecklistFromAI = (tasksToAppend: SubTaskSuggestion[]) => {
    const checklist = tasksToAppend
      .map((t) => `- [ ] [${t.role}] ${t.taskName} (${t.estimatedEffort}h)\n  ${t.description.replace(/\n/g, '\n  ')}`)
      .join('\n\n');

    setDescription((prev) =>
      prev.trim() ? `${prev.trim()}\n\n### 📋 Danh sách Task con (Gemini):\n${checklist}` : `### 📋 Danh sách Task con (Gemini):\n${checklist}`
    );
    setActiveMobileTab('form');
  };

  const handleBatchCreateTasksFromAI = (tasksToCreate: SubTaskSuggestion[]) => {
    if (tasksToCreate.length === 0) return;

    confirmDialog({
      title: 'Tạo hàng loạt task con bằng AI',
      message: `Hệ thống sẽ tự động tạo ${tasksToCreate.length} đầu việc con tương ứng vào ${
        milestoneId
          ? `cột mốc "${milestones.find((m) => m.id === milestoneId)?.title || 'Milestone'}"`
          : 'dự án'
      } (Tuần ${defaultWeek || selectedWeek}). Bạn có muốn tiếp tục?`,
      confirmText: `Tạo ${tasksToCreate.length} task`,
      cancelText: 'Hủy',
      type: 'info',
      onConfirm: () => {
        for (const st of tasksToCreate) {
          const targetRole = mapAiRoleToAppRole(st.role);
          addTask({
            title: st.taskName,
            description: st.description,
            role: targetRole,
            estimatedEffort: st.estimatedEffort,
            actualEffort: 0,
            status: 'To do',
            priority: 'Medium',
            assigneeAccount: '',
            milestoneId: milestoneId || (initialMilestoneId !== undefined ? initialMilestoneId : ''),
            completionPercentage: 0,
            weekNumber: defaultWeek || selectedWeek,
            year: selectedYear,
          });
        }
        onClose();
      },
    });
  };

  const handleProgressChange = (newPct: number) => {
    const boundedPct = Math.max(0, Math.min(100, Math.round(newPct)));
    setCompletionPercentage(boundedPct);
    const currActual =
      typeof actualEffort === 'number'
        ? actualEffort
        : parseFloat(String(actualEffort).replace(',', '.')) || 0;
    const parsedEst =
      typeof estimatedEffort === 'number'
        ? estimatedEffort
        : parseFloat(String(estimatedEffort).replace(',', '.')) || 0;
    const todayStr = getTodayDateOnlyString(simulatedTime);

    if (boundedPct >= 100) {
      setStatus('Done');
      if (currActual === 0 && parsedEst > 0) {
        setActualEffort(parsedEst);
      }
      if (!startDate) setStartDate(todayStr);
      if (!endDate) setEndDate(todayStr);
    } else if (boundedPct > 0) {
      setStatus('In Progress');
      if (!startDate) setStartDate(todayStr);
    } else {
      setStatus('To do');
      setActualEffort(0);
      if (task) {
        setStartDate(task.startDate || '');
        setEndDate(task.endDate || '');
      }
    }
  };

  const handleStatusChange = (newStatus: TaskStatus) => {
    setStatus(newStatus);
    const todayStr = getTodayDateOnlyString(simulatedTime);
    if (newStatus === 'In Progress') {
      if (!startDate) setStartDate(todayStr);
    } else if (newStatus === 'Done') {
      if (!startDate) setStartDate(todayStr);
      if (!endDate) setEndDate(todayStr);
    }

    if (isUserAdminOrPM(currentUser)) {
      const currActual =
        typeof actualEffort === 'number'
          ? actualEffort
          : parseFloat(String(actualEffort).replace(',', '.')) || 0;
      const parsedEst =
        typeof estimatedEffort === 'number'
          ? estimatedEffort
          : parseFloat(String(estimatedEffort).replace(',', '.')) || 0;

      if (newStatus === 'Done') {
        setCompletionPercentage(100);
        if (currActual === 0 && parsedEst > 0) {
          setActualEffort(parsedEst);
        }
      } else if (newStatus === 'To do') {
        setCompletionPercentage(0);
        setActualEffort(0);
      } else if (newStatus === 'In Progress') {
        const nextPct = (completionPercentage === 0 || completionPercentage === 100) ? 50 : completionPercentage;
        setCompletionPercentage(nextPct);
      }
    }
  };

  const handleStartDateChange = (newStartDate: string) => {
    setStartDate(newStartDate);
    if (newStartDate && endDate && endDate < newStartDate) {
      setEndDate(newStartDate);
    }
  };

  const handleEndDateChange = (newEndDate: string) => {
    setEndDate(newEndDate);
    if (newEndDate && startDate && newEndDate < startDate) {
      setStartDate(newEndDate);
    }
  };

  const handleImageFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    for (let i = 0; i < files.length; i++) {
      try {
        await uploadAndInsertImage(files[i], setDescription, setIsUploadingImage);
      } catch (err: any) {
        alert(err.message || 'Lỗi xử lý tải ảnh');
      }
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handlePasteDescription = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const imageFiles = getImageFilesFromClipboard(e);
    if (imageFiles.length > 0) {
      e.preventDefault();
      for (const file of imageFiles) {
        try {
          await uploadAndInsertImage(file, setDescription, setIsUploadingImage);
        } catch (err: any) {
          alert(err.message || 'Lỗi xử lý tải ảnh');
        }
      }
    }
  };

  const handleDropDescription = async (e: React.DragEvent<HTMLTextAreaElement>) => {
    const imageFiles = getImageFilesFromDrop(e);
    if (imageFiles.length > 0) {
      e.preventDefault();
      for (const file of imageFiles) {
        try {
          await uploadAndInsertImage(file, setDescription, setIsUploadingImage);
        } catch (err: any) {
          alert(err.message || 'Lỗi xử lý tải ảnh');
        }
      }
    }
  };

  const checkDirtyAndConfirmClose = useCallback((): boolean => {
    let isDirty = false;
    const parsedActual =
      typeof actualEffort === 'number'
        ? actualEffort
        : parseFloat(String(actualEffort).replace(',', '.')) || 0;
    const isAdminOrPM = isUserAdminOrPM(currentUser);

    if (!task) {
      // Creating new task
      const defaultAssigneeVal =
        defaultAssignee !== undefined
          ? defaultAssignee
          : currentUser?.role === 'Member' && currentUser?.account
          ? currentUser.account
          : '';
      const defaultMilestoneVal = initialMilestoneId !== undefined ? initialMilestoneId : '';

      isDirty =
        title.trim() !== '' ||
        description.trim() !== '' ||
        notes.trim() !== '' ||
        draftNoteInput.trim() !== '' ||
        (estimatedEffort !== 2 && estimatedEffort !== '2') ||
        (isAdminOrPM && (parsedActual !== 0 || completionPercentage !== 0)) ||
        assigneeAccount !== defaultAssigneeVal ||
        supporterAccounts.length > 0 ||
        milestoneId !== defaultMilestoneVal;
    } else {
      // Editing existing task
      const origTitle = task.title || '';
      const origDesc = task.description || '';
      const origNotes = task.notes || '';
      const origEffort = task.estimatedEffort !== undefined ? task.estimatedEffort : 2;
      const origActualEffort = task.actualEffort !== undefined ? task.actualEffort : 0;
      const origCompletion =
        task.completionPercentage !== undefined
          ? task.completionPercentage
          : task.status === 'Done'
          ? 100
          : 0;
      const origAssignee =
        task.assigneeAccount ||
        task.assignmentRequestedBy ||
        (defaultAssignee !== undefined ? defaultAssignee : '');
      const origSupporters = (task.supporterAccounts || []).slice().sort().join(',');
      const currSupporters = supporterAccounts.slice().sort().join(',');
      const origMilestone = task.milestoneId || initialMilestoneId || '';
      const origRole = task.role || defaultRole;
      const origStatus = task.status || 'To do';
      const origPriority = task.priority || 'Medium';

      isDirty =
        title !== origTitle ||
        description !== origDesc ||
        notes !== origNotes ||
        draftNoteInput.trim() !== '' ||
        String(estimatedEffort) !== String(origEffort) ||
        assigneeAccount !== origAssignee ||
        currSupporters !== origSupporters ||
        milestoneId !== origMilestone ||
        role !== origRole ||
        (isAdminOrPM && status !== origStatus) ||
        priority !== origPriority ||
        startDate !== (task.startDate || '') ||
        endDate !== (task.endDate || '') ||
        (isAdminOrPM &&
          (parsedActual !== origActualEffort || completionPercentage !== origCompletion));
    }

    if (isDirty) {
      confirmDialog({
        title: 'Task đang điền dở dang',
        message: 'Bạn đang nhập thông tin công việc chưa lưu. Bạn có chắc chắn muốn hủy và thoát không? Mọi thông tin vừa nhập sẽ bị mất.',
        confirmText: 'Rời khỏi & Hủy',
        cancelText: 'Tiếp tục điền',
        type: 'warning',
        onConfirm: () => {
          onClose();
        },
      });
      return false;
    }
    return true;
  }, [
    task,
    title,
    description,
    notes,
    draftNoteInput,
    estimatedEffort,
    actualEffort,
    completionPercentage,
    startDate,
    endDate,
    assigneeAccount,
    supporterAccounts,
    milestoneId,
    role,
    status,
    priority,
    defaultAssignee,
    initialMilestoneId,
    defaultRole,
    currentUser,
    confirmDialog,
    onClose,
  ]);

  const handleRequestClose = useCallback(() => {
    if (checkDirtyAndConfirmClose()) {
      onClose();
    }
  }, [checkDirtyAndConfirmClose, onClose]);

  const taskModalUrl = !isOpen
    ? null
    : task
    ? `/task/${getTaskRouteIdentifier(task)}/edit`
    : initialSubtaskParent?.id
    ? `/task/create?parent=${encodeURIComponent(initialSubtaskParent.id)}`
    : initialMilestoneId
    ? `/task/create?milestone=${encodeURIComponent(initialMilestoneId)}`
    : '/task/create';

  useSyncModalUrl(
    isOpen,
    taskModalUrl,
    onClose,
    task ? `Sửa Task ${task.code || task.title}` : 'Tạo Task Mới',
    (_fullUrl, parsed) => {
      if (parsed.modal?.kind === 'task-edit' && parsed.modal.id && onSelectTaskToEdit) {
        const found = findTaskByRouteIdentifier(parsed.modal.id, tasks, weeklyArchives);
        if (found) {
          onSelectTaskToEdit(found);
          return true;
        }
      }
      return false;
    }
  );

  useEffect(() => {
    if (!isOpen) return;

    if (task) {
      setCreateAsGroup(Boolean(task.isParentTask));
      setDraftSubtasks([]);
      setSelectedExistingSubtaskIds([]);
      setIsDraftSubtaskModalOpen(false);
      setEditingDraftSubtask(null);
      setIsPickExistingModalOpen(false);
      const isSub = Boolean(task.isSubtask || (task.subtaskParentId && task.subtaskParentId.trim() !== ''));
      setIsSubtaskMode(isSub);
      setSubtaskParentId(task.subtaskParentId || '');
      setSubtaskParentTitle(task.subtaskParentTitle || '');
      setSubtaskReviewerAccount(task.subtaskReviewerAccount || '');

      const subtasksList = tasks.filter((t) => t.subtaskParentId === task.id);
      const metrics = subtasksList.length > 0 ? calculateParentMetrics(task, subtasksList) : null;

      const initialStatus = metrics ? metrics.status : (task.status || 'To do');
      const initialPct = metrics
        ? metrics.completionPercentage
        : task.completionPercentage !== undefined
        ? task.completionPercentage
        : task.status === 'Done'
        ? 100
        : 0;
      const initialEst = metrics
        ? metrics.totalEstimatedEffort
        : task.estimatedEffort !== undefined
        ? task.estimatedEffort
        : 2;
      const initialEffort = metrics
        ? metrics.totalActualEffort
        : task.actualEffort !== undefined
        ? task.actualEffort
        : 0;
      const initialStartDate = task.startDate || '';
      const initialEndDate = task.endDate || '';

      setTitle(task.title || '');
      setDescription(task.description || '');
      setRole(task.role || defaultRole);
      setEstimatedEffort(initialEst);
      setActualEffort(initialEffort);
      setCompletionPercentage(initialPct);
      // Auto-select assignee: use existing assignee, or fallback to member requesting task, or defaultAssignee
      const initialAssignee =
        task.assigneeAccount ||
        task.assignmentRequestedBy ||
        (defaultAssignee !== undefined ? defaultAssignee : '');
      setAssigneeAccount(initialAssignee);
      setSupporterAccounts(task.supporterAccounts ? [...task.supporterAccounts] : []);
      setMilestoneId(task.milestoneId || initialMilestoneId || '');
      setStatus(initialStatus);
      setPriority(task.priority || 'Medium');
      setStartDate(initialStartDate);
      setEndDate(initialEndDate);
      if (task.assignmentRequestStatus === 'PENDING' && task.requestedWeekNumber) {
        setWeekNumber(task.requestedWeekNumber);
      } else {
        setWeekNumber(task.weekNumber);
      }
      setNotes(task.notes || '');
      setDraftNoteInput('');
    } else {
      if (initialSubtaskParent) {
        setIsSubtaskMode(true);
        setSubtaskParentId(initialSubtaskParent.id);
        setSubtaskParentTitle(initialSubtaskParent.title);
        setSubtaskReviewerAccount(initialSubtaskParent.assigneeAccount || initialSubtaskParent.subtaskReviewerAccount || '');
        setMilestoneId(initialSubtaskParent.milestoneId || (initialMilestoneId !== undefined ? initialMilestoneId : ''));
        setWeekNumber(initialSubtaskParent.weekNumber || defaultWeek || selectedWeek);
        if (initialSubtaskParent.role) {
          setRole(matchRoleInAllowed(initialSubtaskParent.role) || defaultRole);
        }
      } else {
        setIsSubtaskMode(false);
        setSubtaskParentId('');
        setSubtaskParentTitle('');
        setSubtaskReviewerAccount('');
        if (defaultRole) {
          setRole(defaultRole);
        }
      }
      setCreateAsGroup(false);
      setDraftSubtasks([]);
      setSelectedExistingSubtaskIds([]);
      setIsDraftSubtaskModalOpen(false);
      setEditingDraftSubtask(null);
      setIsPickExistingModalOpen(false);
      setTitle('');
      setDescription('');
      setEstimatedEffort(2);
      setActualEffort(0);
      setCompletionPercentage(0);
      setStartDate('');
      setEndDate('');
      const initialAssigneeVal =
        defaultAssignee !== undefined
          ? defaultAssignee
          : currentUser?.role === 'Member' && currentUser?.account
          ? currentUser.account
          : '';
      setAssigneeAccount(initialAssigneeVal);
      setWeekNumber(initialAssigneeVal ? (defaultWeek || selectedWeek) : undefined);
      setSupporterAccounts([]);
      if (!initialSubtaskParent) {
        setMilestoneId(initialMilestoneId !== undefined ? initialMilestoneId : '');
      }
      setStatus('To do');
      setPriority('Medium');
      setNotes('');
      setDraftNoteInput('');
    }
    setAiEffortReasoning(null);
    setAiEffortError(null);
    setIsAILoadingEffort(false);
    setActiveMobileTab('form');
    setShowAIChat(false);
    setIsHistoryOpen(false);
  }, [isOpen, task?.id, initialSubtaskParent?.id]);

  // Keep selected role in sync if dynamic roles or user specializations finish hydrating after modal opens
  useEffect(() => {
    if (!isOpen || task || initialSubtaskParent) return;
    if (!defaultRole) return;
    if (!role || (allowedRoles.length > 0 && !allowedRoles.some((r) => isRoleMatched(r, role, roles)))) {
      setRole(defaultRole);
    }
  }, [isOpen, task, initialSubtaskParent, defaultRole, role, allowedRoles, roles]);

  const todayStr = getTodayDateOnlyString(simulatedTime);
  const userRoleInTaskSpec = getUserRoleInSpec(currentUser, role);
  const isMember = isUserAdminOrPM(currentUser) ? false : userRoleInTaskSpec === 'Member';

  // Filter active team members who hold the specialization matching the task's role (excluding locked accounts)
  const eligibleAssignees = users.filter((u) => {
    const isLocked = u.disabled || u.status === 'disabled';
    const isCurrentAssignee =
      task && task.assigneeAccount && u.account.toLowerCase() === task.assigneeAccount.toLowerCase();
    const isRequester =
      task &&
      task.assignmentRequestedBy &&
      u.account.toLowerCase() === task.assignmentRequestedBy.toLowerCase();
    const isDefault =
      defaultAssignee && u.account.toLowerCase() === defaultAssignee.toLowerCase();

    if (isLocked && !isCurrentAssignee && !isRequester && !isDefault) return false;

    // Always include requester or current assignee or defaultAssignee
    if (isCurrentAssignee || isRequester || isDefault) return true;

    return Boolean(
      role &&
        u.specializations &&
        u.specializations.some((spec) => isRoleMatched(spec, role, roles))
    );
  });

  // Candidate supporters: all active users excluding current assignee, prioritizing members in the same role first
  const eligibleSupporters = useMemo(() => {
    if (!isModalActive) return [];
    return users
      .filter((u) => {
        const isLocked = u.disabled || u.status === 'disabled';
        if (isLocked) return false;
        if (assigneeAccount && u.account.toLowerCase() === assigneeAccount.toLowerCase()) return false;
        return true;
      })
      .sort((a, b) => {
        const aSameRole = Boolean(
          role && (a.specializations || []).some((s) => isRoleMatched(s, role, roles))
        );
        const bSameRole = Boolean(
          role && (b.specializations || []).some((s) => isRoleMatched(s, role, roles))
        );
        if (aSameRole !== bSameRole) return aSameRole ? -1 : 1;
        const aIsAdmin = a.account.toLowerCase() === 'admin';
        const bIsAdmin = b.account.toLowerCase() === 'admin';
        if (aIsAdmin !== bIsAdmin) return aIsAdmin ? 1 : -1;
        return (a.account || '').localeCompare(b.account || '');
      });
  }, [isModalActive, users, assigneeAccount, role, roles]);

  const generateWeekOptions = (currentWeek: number) => {
    const opts = [];
    const minW = Math.max(93, currentWeek - 2);
    const maxW = currentWeek + 3;
    for (let w = minW; w <= maxW; w++) {
      const displayW = w <= 53 ? w + 55 : w;
      opts.push({
        value: String(w),
        label: `🗓️ Tuần ${displayW}${w === currentWeek ? ' (Tuần hiện tại)' : ''}`,
      });
    }
    return opts;
  };

  const handleToggleSupporter = (account: string) => {
    setSupporterAccounts((prev) => {
      const exists = prev.some((a) => a.toLowerCase() === account.toLowerCase());
      if (exists) {
        return prev.filter((a) => a.toLowerCase() !== account.toLowerCase());
      }
      return [...prev, account];
    });
  };

  const handleAssigneeChange = (newAssignee: string) => {
    setAssigneeAccount(newAssignee);
    if (newAssignee) {
      // Automatically remove from supporters if selected as main assignee
      setSupporterAccounts((prev) => prev.filter((a) => a.toLowerCase() !== newAssignee.toLowerCase()));
      // Auto-assign active week if currently in backlog
      if (weekNumber === undefined) {
        setWeekNumber(defaultWeek || selectedWeek);
      }
    }
  };

  const executeSave = (
    finalActualEffort: number,
    finalCompletionPercentage: number,
    finalStatus: TaskStatus
  ) => {
    const rawParsedEffort =
      typeof estimatedEffort === 'number'
        ? estimatedEffort
        : parseFloat(String(estimatedEffort).replace(',', '.')) || 0;
    const parsedEffort = Math.min(24, Math.max(0, rawParsedEffort));
    const safeActualEffort = Math.min(24, Math.max(0, finalActualEffort));
    const isAdminOrPM = isUserAdminOrPM(currentUser);
    const cleanSupporters = supporterAccounts.filter(
      (a) => !assigneeAccount || a.toLowerCase() !== assigneeAccount.toLowerCase()
    );
    const finalTitle = ensureTaskTitlePrefix(title, role, roles);

    if (task) {
      const isAssigned = Boolean(assigneeAccount && assigneeAccount.trim() !== '');
      const reqBy = task.assignmentRequestedBy;
      const isApprovingRequested =
        Boolean(reqBy && isAssigned && reqBy.toLowerCase() === assigneeAccount.toLowerCase());

      updateTask(task.id, {
        title: finalTitle,
        description,
        role,
        ...(!isGroupMode ? { estimatedEffort: parsedEffort, status: finalStatus } : {}),
        assigneeAccount,
        supporterAccounts: cleanSupporters.length > 0 ? cleanSupporters : undefined,
        milestoneId,
        priority,
        startDate: startDate.trim() || undefined,
        endDate: endDate.trim() || undefined,
        notes: mergeDraftNoteBeforeSave(notes, draftNoteInput, task.notes, currentUser),
        isParentTask: isGroupMode,
        isSubtask: isGroupMode ? false : isSubtaskMode,
        subtaskParentId: isGroupMode ? undefined : (isSubtaskMode ? subtaskParentId : undefined),
        subtaskParentTitle: isGroupMode ? undefined : (isSubtaskMode ? subtaskParentTitle : undefined),
        subtaskReviewerAccount: isGroupMode ? undefined : (isSubtaskMode ? subtaskReviewerAccount : undefined),
        isManualOverride: undefined,
        ...(isAdminOrPM && !isGroupMode
          ? {
              actualEffort: safeActualEffort,
              completionPercentage: finalCompletionPercentage,
              memberEfforts:
                safeActualEffort === 0
                  ? undefined
                  : cleanSupporters.length === 0 && assigneeAccount
                  ? { [assigneeAccount]: safeActualEffort }
                  : task.memberEfforts,
              ...(finalCompletionPercentage === 100 || finalStatus === 'Done'
                ? { lastSubmittedAt: task.lastSubmittedAt || new Date().toISOString() }
                : {}),
            }
          : {}),
        ...(isApprovingRequested || (isAssigned && task.assignmentRequestedBy)
          ? { assignmentRequestStatus: 'APPROVED' }
          : {}),
        weekNumber: weekNumber,
        requestedWeekNumber: undefined,
      });
    } else if (createAsGroup) {
      createGroupWithSubtasks(
        {
          title: finalTitle,
          description,
          role,
          estimatedEffort: 0,
          actualEffort: 0,
          status: 'To do',
          priority,
          assigneeAccount,
          supporterAccounts: cleanSupporters.length > 0 ? cleanSupporters : undefined,
          milestoneId,
          completionPercentage: 0,
          weekNumber: weekNumber,
          year: selectedYear,
          startDate: startDate.trim() || undefined,
          endDate: endDate.trim() || undefined,
          notes: mergeDraftNoteBeforeSave(notes, draftNoteInput, undefined, currentUser),
          isParentTask: true,
        },
        draftSubtasks.map((s) => ({
          title: s.title,
          description: s.description,
          notes: s.notes,
          assigneeAccount: s.assigneeAccount,
          supporterAccounts: s.supporterAccounts,
          estimatedEffort: s.estimatedEffort,
          priority: s.priority,
          weekNumber: s.weekNumber,
          startDate: s.startDate,
          endDate: s.endDate,
        })),
        selectedExistingSubtaskIds
      );
    } else {
      addTask({
        title: finalTitle,
        description,
        role,
        estimatedEffort: parsedEffort,
        actualEffort: safeActualEffort,
        status: finalStatus,
        priority,
        assigneeAccount,
        supporterAccounts: cleanSupporters.length > 0 ? cleanSupporters : undefined,
        milestoneId,
        completionPercentage: finalCompletionPercentage,
        weekNumber: weekNumber,
        year: selectedYear,
        startDate: startDate.trim() || undefined,
        endDate: endDate.trim() || undefined,
        notes: mergeDraftNoteBeforeSave(notes, draftNoteInput, undefined, currentUser),
        isSubtask: isSubtaskMode,
        subtaskParentId: isSubtaskMode ? subtaskParentId : undefined,
        subtaskParentTitle: isSubtaskMode ? subtaskParentTitle : undefined,
        subtaskReviewerAccount: isSubtaskMode ? subtaskReviewerAccount : undefined,
        ...(isAdminOrPM && (finalCompletionPercentage === 100 || finalStatus === 'Done')
          ? { lastSubmittedAt: new Date().toISOString() }
          : {}),
      });

      if (initialSubtaskParent) {
        updateTask(initialSubtaskParent.id, { isParentTask: true }, { skipLog: true });
      } else if (isSubtaskMode && subtaskParentId) {
        updateTask(subtaskParentId, { isParentTask: true }, { skipLog: true });
      }
    }
    onClose();
  };

  const normalizeTitleKey = useCallback((raw: string) => {
    return String(raw || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }, []);

  // Pre-index normalized task titles ONCE when modal opens or tasks/roles change (0ms per keystroke)
  const normalizedTaskTitleIndex = useMemo(() => {
    if (!isModalActive) return [];
    const index: Array<{ task: Task; key: string; prefixedKey: string }> = [];
    for (const existing of tasks) {
      if (!existing || !existing.title) continue;
      index.push({
        task: existing,
        key: normalizeTitleKey(existing.title),
        prefixedKey: normalizeTitleKey(ensureTaskTitlePrefix(existing.title, existing.role, roles)),
      });
    }
    return index;
  }, [isModalActive, tasks, roles, normalizeTitleKey]);

  const findDuplicateTitleMatch = useCallback(
    (rawTitle: string): Task | null => {
      const trimmed = rawTitle.trim();
      if (!trimmed || normalizedTaskTitleIndex.length === 0) return null;

      const candidateTitle = ensureTaskTitlePrefix(trimmed, role, roles);
      const candidateKey = normalizeTitleKey(candidateTitle);
      const rawKey = normalizeTitleKey(trimmed);
      const currentRootId = task ? task.parentTaskId || task.id : '';

      const matches: Task[] = [];
      for (const entry of normalizedTaskTitleIndex) {
        const existing = entry.task;
        if (task && existing.id === task.id) continue;
        // Bỏ qua các bản rollover cũ cùng chuỗi gốc (nếu còn tồn tại từ dữ liệu legacy)
        if (currentRootId && (existing.id === currentRootId || existing.parentTaskId === currentRootId)) {
          continue;
        }
        const sameTitle =
          entry.key === candidateKey ||
          entry.prefixedKey === candidateKey ||
          (entry.key === rawKey && isRoleMatched(existing.role, role, roles));
        if (sameTitle) matches.push(existing);
      }

      if (matches.length === 0) return null;

      // Ưu tiên chọn bản ghi trùng gần nhất (tuần mới nhất / cập nhật gần nhất)
      return matches.sort((a, b) => {
        const wDiff = (b.weekNumber || 0) - (a.weekNumber || 0);
        if (wDiff !== 0) return wDiff;
        const tA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
        const tB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
        return tB - tA;
      })[0];
    },
    [normalizedTaskTitleIndex, role, roles, task, normalizeTitleKey]
  );

  // Use deferred title for live duplicate banner so typing stays smooth
  const deferredTitle = useDeferredValue(title);
  const duplicateTitleMatch = useMemo(() => {
    if (!isModalActive) return null;
    return findDuplicateTitleMatch(deferredTitle);
  }, [isModalActive, deferredTitle, findDuplicateTitleMatch]);

  const computeCanMergeDuplicateAsCollab = useCallback(
    (match: Task | null): boolean => {
      if (!match) return false;
      const newAcc = (assigneeAccount || '').trim();
      const existingAcc = (match.assigneeAccount || '').trim();
      if (!newAcc || !existingAcc) return false;
      if (newAcc.toLowerCase() === existingAcc.toLowerCase()) return false;

      const alreadySupporter = (match.supporterAccounts || []).some(
        (s) => s.trim().toLowerCase() === newAcc.toLowerCase()
      );
      if (alreadySupporter) return false;

      // Nếu đang sửa 1 task cũ đã có tiến độ/effort thực tế thì không tự gộp xóa để tránh mất log công việc
      if (task && ((task.actualEffort || 0) > 0 || (task.completionPercentage || 0) > 0)) {
        return false;
      }

      return true;
    },
    [assigneeAccount, task]
  );

  // Kiểm tra xem task trùng tên có thể gộp thành Collab cho người phụ trách khác hay không
  const canMergeDuplicateAsCollab = useMemo(
    () => computeCanMergeDuplicateAsCollab(duplicateTitleMatch),
    [computeCanMergeDuplicateAsCollab, duplicateTitleMatch]
  );

  const mergeIntoDuplicateAsCollab = useCallback(
    (targetTask: Task) => {
      const newAcc = (assigneeAccount || '').trim();
      if (!newAcc) return;

      const existingPrimaryLower = (targetTask.assigneeAccount || '').trim().toLowerCase();
      const mergedSupporters: string[] = [...(targetTask.supporterAccounts || [])];
      const candidates = [newAcc, ...supporterAccounts];
      candidates.forEach((acc) => {
        const clean = (acc || '').trim();
        if (!clean) return;
        const lower = clean.toLowerCase();
        if (lower === existingPrimaryLower) return;
        if (!mergedSupporters.some((s) => s.trim().toLowerCase() === lower)) {
          mergedSupporters.push(clean);
        }
      });

      updateTask(targetTask.id, {
        supporterAccounts: mergedSupporters,
        ...(weekNumber && !targetTask.weekNumber ? { weekNumber } : {}),
      });

      // Nếu đang chỉnh sửa một bản copy chưa có tiến độ/effort nào thì dọn luôn bản copy thừa
      if (task && (task.actualEffort || 0) === 0 && (task.completionPercentage || 0) === 0) {
        deleteTask(task.id);
      }

      sahoToast.success(
        `Đã gộp @${newAcc} thành thành viên Collab vào task ${targetTask.code ? `[${targetTask.code}]` : `"${targetTask.title}"`}!`
      );
      onClose();
    },
    [assigneeAccount, supporterAccounts, weekNumber, task, updateTask, deleteTask, onClose]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    // Kiểm tra trùng tên đầu việc (đồng bộ theo title mới nhất, không dùng deferredTitle)
    const submitDuplicateMatch = findDuplicateTitleMatch(title);
    if (submitDuplicateMatch) {
      const submitCanMerge = computeCanMergeDuplicateAsCollab(submitDuplicateMatch);
      const existingAcc = (submitDuplicateMatch.assigneeAccount || '').trim();
      const existingStatusInfo = `${submitDuplicateMatch.status}${
        submitDuplicateMatch.weekNumber ? `, Tuần ${submitDuplicateMatch.weekNumber}` : ', Kho Backlog'
      }`;
      const existingCodeTag = submitDuplicateMatch.code ? ` (${submitDuplicateMatch.code})` : '';

      if (submitCanMerge) {
        const newAcc = assigneeAccount.trim();
        confirmDialog({
          title: 'Task bị trùng tên — Chuyển sang Collab?',
          message: `Đầu việc "${submitDuplicateMatch.title}"${existingCodeTag} đã tồn tại và đang do @${existingAcc} phụ trách chính (${existingStatusInfo}).\n\nBạn có muốn thêm @${newAcc} làm thành viên Collab vào đầu việc này thay vì tạo task trùng tên không?`,
          confirmText: 'Gộp Collab',
          cancelText: 'Đổi tên khác',
          type: 'warning',
          onConfirm: () => {
            mergeIntoDuplicateAsCollab(submitDuplicateMatch);
          },
        });
        return;
      }

      const alreadyCollab =
        assigneeAccount &&
        (submitDuplicateMatch.supporterAccounts || []).some(
          (s) => s.trim().toLowerCase() === assigneeAccount.trim().toLowerCase()
        );

      const detailReason = alreadyCollab
        ? `@${assigneeAccount.trim()} hiện đã là thành viên Collab trong đầu việc này rồi.`
        : existingAcc
        ? `Đầu việc này đang được giao cho @${existingAcc} (${existingStatusInfo}).`
        : `Đầu việc này hiện chưa được phân công (${existingStatusInfo}).`;

      confirmDialog({
        title: 'Tên đầu việc bị trùng',
        message: `Tên đầu việc "${submitDuplicateMatch.title}"${existingCodeTag} đã tồn tại.\n${detailReason}\n\nVui lòng đổi sang tên khác.`,
        confirmText: 'Đã hiểu',
        cancelText: 'Đóng',
        type: 'warning',
        onConfirm: () => {},
      });
      return;
    }

    const parsedEffort =
      typeof estimatedEffort === 'number'
        ? estimatedEffort
        : parseFloat(String(estimatedEffort).replace(',', '.')) || 0;

    const rawActualEffort =
      typeof actualEffort === 'number'
        ? actualEffort
        : parseFloat(String(actualEffort).replace(',', '.')) || 0;

    // Main task không có effort/tiến độ riêng nên bỏ qua kiểm tra trần 24h
    if (isGroupMode) {
      if (!task && totalPendingMainSubtasks === 0) {
        sahoToast.error('Main task cần có ít nhất 1 subtask (Thêm subtask hoặc Tạo subtask mới).');
        return;
      }
      executeSave(
        parentMetrics?.totalActualEffort ?? 0,
        parentMetrics?.completionPercentage ?? 0,
        parentMetrics?.status ?? 'To do'
      );
      return;
    }

    if (parsedEffort > 24) {
      alert('Số giờ ước tính (Est) không được vượt quá 24h!');
      return;
    }

    const isAdminOrPM = isUserAdminOrPM(currentUser);

    if (isAdminOrPM && rawActualEffort > 24) {
      alert('Số giờ thực tế (Effort) không được vượt quá 24h!');
      return;
    }

    if (isAdminOrPM && rawActualEffort > 0 && completionPercentage === 0) {
      confirmDialog({
        title: 'Nhắc nhở cập nhật % tiến độ',
        message: `Bạn đang nhập ${rawActualEffort}h làm việc nhưng phần trăm tiến độ vẫn để 0%.\n\n• Theo quy định, nếu tiến độ 0% (coi như chưa làm) thì số giờ làm việc thực tế sẽ tự động chuyển về 0h và trạng thái là "To do" (không thể đánh Done).\n• Bạn có muốn quay lại điều chỉnh % tiến độ không? Hoặc bấm "Vẫn lưu 0%" để lưu task chưa làm (số giờ sẽ tự động về 0h).`,
        confirmText: 'Vẫn lưu 0%',
        cancelText: 'Cập nhật lại',
        type: 'warning',
        onConfirm: () => {
          executeSave(0, 0, 'To do');
        },
      });
      return;
    }

    let parsedActualEffort = rawActualEffort;
    if (isAdminOrPM && completionPercentage === 100 && parsedActualEffort === 0) {
      parsedActualEffort = parsedEffort;
    }

    const finalActualEffort = isAdminOrPM
      ? completionPercentage === 0
        ? 0
        : parsedActualEffort
      : task
      ? task.actualEffort || 0
      : 0;

    const finalCompletionPercentage = isAdminOrPM
      ? completionPercentage
      : task
      ? task.completionPercentage !== undefined
        ? task.completionPercentage
        : task.status === 'Done'
        ? 100
        : 0
      : 0;

    const finalStatus = isAdminOrPM
      ? finalCompletionPercentage === 0
        ? 'To do'
        : finalCompletionPercentage === 100
        ? 'Done'
        : status
      : task
      ? task.status || 'To do'
      : 'To do';

    executeSave(finalActualEffort, finalCompletionPercentage, finalStatus);
  };

  const handleDelete = () => {
    if (!task) return;
    confirmDialog({
      title: 'Chuyển đầu việc vào Thùng rác',
      message: `Bạn có chắc chắn muốn chuyển đầu việc "${task.title}" vào Thùng rác? Đầu việc sẽ được lưu trữ trong 30 ngày và có thể khôi phục bất cứ lúc nào.`,
      confirmText: 'Chuyển vào thùng rác',
      type: 'danger',
      onConfirm: () => {
        deleteTask(task.id);
        onClose();
      },
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      onRequestClose={checkDirtyAndConfirmClose}
      size={showAIChat ? '7xl' : '6xl'}
      className="h-[90vh] sm:h-[92vh]"
      noBodyPadding
      noBodyScroll
      icon={
        <div className="w-9 h-9 rounded-[8px] bg-[rgba(24,144,255,0.14)] dark:bg-sky-950/80 flex items-center justify-center text-[#1890FF] dark:text-sky-400 font-bold shrink-0">
          {task ? <Edit2 className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
        </div>
      }
      title={
        <div className="flex items-center gap-2 flex-wrap">
          <span className="truncate">
            {task
              ? isGroupMode
                ? 'Chỉnh Sửa Main task'
                : 'Chỉnh Sửa & Phân Công Task'
              : createAsGroup
              ? 'Tạo Main task Mới'
              : milestoneId
              ? 'Break Task Mới từ Milestone'
              : 'Tạo Task Mới'}
          </span>
          {task?.code && previewCode === task.code ? (
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(task.code!);
                setCopiedCode(true);
                setTimeout(() => setCopiedCode(false), 2000);
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] font-mono text-xs font-bold bg-[rgba(24,144,255,0.12)] dark:bg-sky-950/80 text-[#1890FF] dark:text-sky-300 hover:bg-[rgba(24,144,255,0.2)] transition cursor-pointer active:scale-95"
              title="Bấm để sao chép mã task"
            >
              <span>{task.code}</span>
              {copiedCode ? <Check className="w-3 h-3 text-[#0AB185]" /> : <Copy className="w-3 h-3 opacity-60" />}
            </button>
          ) : (
            previewCode && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] font-mono text-[11px] font-bold bg-[rgba(24,144,255,0.12)] dark:bg-sky-950/80 text-[#1890FF] dark:text-sky-300"
                title={task ? 'Mã task mới dự kiến khi lưu thay đổi' : 'Mã định danh dự kiến khi khởi tạo'}
              >
                {task ? `Mã mới: ${previewCode}` : `Mã: ${previewCode}`}
              </span>
            )
          )}
        </div>
      }
      description="Thiết lập đầu việc, số giờ ước tính, phân công và ghi chú luồng task"
      headerExtra={
        canUseAI ? (
          <button
            type="button"
            onClick={() => {
              setShowAIChat((prev) => !prev);
              if (activeMobileTab === 'form') setActiveMobileTab('ai');
              else setActiveMobileTab('form');
            }}
            className={`h-[32px] px-3 rounded-[8px] text-xs font-medium flex items-center gap-1.5 transition cursor-pointer active:scale-95 ${
              showAIChat || activeMobileTab === 'ai'
                ? 'bg-[#1890FF] text-white'
                : 'bg-[rgba(24,144,255,0.10)] dark:bg-sky-950/80 text-[#1890FF] dark:text-sky-300 hover:bg-[rgba(24,144,255,0.18)]'
            }`}
            title={showAIChat ? 'Thu gọn AI Co-pilot Chat' : 'Mở AI Co-pilot trợ lý phân tích task'}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">AI Co-pilot</span>
            {(showAIChat || activeMobileTab === 'ai') && <span className="text-[10px] bg-white/20 px-1 rounded">Bật</span>}
          </button>
        ) : undefined
      }
      subHeader={
        canUseAI ? (
          <div className="md:hidden flex items-center border-b saho-modal-header px-4 py-2 gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveMobileTab('form')}
              className={`flex-1 py-1.5 text-xs font-bold rounded-xl transition ${
                activeMobileTab === 'form'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              📝 Thông Tin Task
            </button>
            <button
              type="button"
              onClick={() => setActiveMobileTab('ai')}
              className={`flex-1 py-1.5 text-xs font-bold rounded-xl transition flex items-center justify-center gap-1.5 ${
                activeMobileTab === 'ai'
                  ? 'bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>✨ AI Co-pilot Chat</span>
            </button>
          </div>
        ) : undefined
      }
      afterModal={
        <>
          {/* Image Lightbox preview */}
          <ImageLightbox
            isOpen={!!lightboxUrl}
            imageUrl={lightboxUrl}
            onClose={() => setLightboxUrl(null)}
          />

          {/* Link Existing Tasks Modal (Only for Main tasks) */}
          {task && isGroupMode && (
            <LinkExistingTasksModal
              parentTask={task}
              isOpen={isLinkExistingModalOpen}
              onClose={() => setIsLinkExistingModalOpen(false)}
            />
          )}

          {/* Add to Group Modal (For standalone regular tasks) */}
          {task && !isGroupMode && (
            <AddToGroupModal
              task={task}
              isOpen={isAddToGroupOpen}
              onClose={() => setIsAddToGroupOpen(false)}
              onSuccess={() => onClose()}
            />
          )}

          {/* Create / Edit Full Detailed Subtask while authoring a NEW Main task */}
          {!task && createAsGroup && (
            <>
              <DraftSubtaskModal
                isOpen={isDraftSubtaskModalOpen}
                onClose={() => {
                  setIsDraftSubtaskModalOpen(false);
                  setEditingDraftSubtask(null);
                }}
                onSave={(item) => {
                  setDraftSubtasks((prev) => {
                    const exists = prev.some((s) => s.id === item.id);
                    if (exists) {
                      return prev.map((s) => (s.id === item.id ? item : s));
                    }
                    return [...prev, item];
                  });
                }}
                role={role}
                parentTitle={title.trim() || undefined}
                defaultAssignee={assigneeAccount}
                defaultWeek={weekNumber}
                defaultPriority={priority}
                defaultStartDate={startDate}
                defaultEndDate={endDate}
                editingItem={editingDraftSubtask}
              />

              <PickExistingTasksModal
                isOpen={isPickExistingModalOpen}
                onClose={() => setIsPickExistingModalOpen(false)}
                role={role}
                selectedIds={selectedExistingSubtaskIds}
                onConfirm={(ids) => setSelectedExistingSubtaskIds(ids)}
              />
            </>
          )}

          {/* Internal Fallback Weekly Report Modal */}
          {isInternalReportOpen && task && (
            <WeeklyReportModal
              task={task}
              isOpen={isInternalReportOpen}
              onClose={() => setIsInternalReportOpen(false)}
            />
          )}
        </>
      }
    >
      {/* Body Container */}
      <div className="flex-1 overflow-hidden min-h-0 flex flex-col md:flex-row">
          {/* Optional Left Panel: Multi-turn AI Co-pilot Chatbox (Lazy-mounted only when opened) */}
          {canUseAI && (showAIChat || activeMobileTab === 'ai') && (
            <div className="w-full md:w-80 lg:w-96 shrink-0 border-b md:border-b-0 md:border-r border-[var(--saho-modal-divider)] flex flex-col h-full overflow-hidden saho-modal-subtle">
              <AITaskChatBox
                currentTitle={title}
                currentDescription={description}
                currentRole={role}
                milestoneTitle={milestones.find((m) => m.id === milestoneId)?.title}
                onApplySingleTask={handleApplySingleTaskFromAI}
                onApplyFullBreakdown={handleApplyFullBreakdownFromAI}
                onAppendChecklist={handleAppendChecklistFromAI}
                onBatchCreateTasks={handleBatchCreateTasksFromAI}
                canBatchCreate={
                  currentUser?.role === 'Admin' ||
                  currentUser?.role === 'Leader' ||
                  currentUser?.role === 'Advisor'
                }
              />
            </div>
          )}

          {/* Main Form Container */}
          <div
            className={`flex flex-col flex-1 h-full min-h-0 min-w-0 overflow-hidden ${
              canUseAI && activeMobileTab === 'ai' ? 'hidden md:flex' : 'flex'
            }`}
          >
            <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
              <div className="px-5 py-5 sm:px-6 sm:py-6 flex-1 overflow-y-auto overflow-x-hidden custom-scrollbar space-y-4 min-h-0 min-w-0">
                {/* Member Task Assignment Request Banner (Full width on top) */}
                {task?.assignmentRequestedBy && task.assignmentRequestStatus === 'PENDING' && (
                  <div className="p-3.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/90 dark:border-amber-800/80 rounded-2xl flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200 shadow-2xs animate-in fade-in duration-150">
                    <div className="w-7 h-7 rounded-xl bg-amber-100 dark:bg-amber-900/60 border border-amber-300 dark:border-amber-700 flex items-center justify-center text-sm shrink-0 mt-0.5">
                      ✋
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-amber-900 dark:text-amber-100 flex items-center gap-1.5 flex-wrap">
                        <span>Yêu cầu nhận task từ thành viên:</span>
                        <span className="bg-amber-200/90 dark:bg-amber-900 text-amber-950 dark:text-amber-100 px-1.5 py-0.5 rounded-md font-mono font-black">
                          @{task.assignmentRequestedBy}
                        </span>
                        {task.requestedWeekNumber && (
                          <span className="text-[11px] text-amber-800 dark:text-amber-300 font-medium">
                            (Tuần {task.requestedWeekNumber})
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90 mt-0.5 leading-relaxed">
                        Hệ thống đã tự động chọn <b>@{task.assignmentRequestedBy}</b> ở mục <b>Người phụ trách chính</b> bên phải. Bạn có thể kiểm tra mô tả, thời lượng rồi bấm <b>"Duyệt & Phân Công Task"</b> để hoàn tất.
                      </p>
                    </div>
                  </div>
                )}

                {/* Kiểu 1: Figma-style Segmented Toggle (`Task` | `Main task`) when creating new */}
                {!task && !initialSubtaskParent && (
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="inline-flex p-1 bg-[#F3F4F7] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[10px]">
                      <button
                        type="button"
                        onClick={() => setCreateAsGroup(false)}
                        className={`h-[34px] px-4 rounded-[8px] text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                          !createAsGroup
                            ? 'bg-white dark:bg-slate-900 text-[#1890FF] shadow-xs border border-[#E8E9EF]/80 dark:border-slate-700'
                            : 'text-[#838899] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200'
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Task</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCreateAsGroup(true);
                          setIsSubtaskMode(false);
                          setSubtaskParentId('');
                          setSubtaskParentTitle('');
                          setSubtaskReviewerAccount('');
                        }}
                        className={`h-[34px] px-4 rounded-[8px] text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                          createAsGroup
                            ? 'bg-white dark:bg-slate-900 text-[#1890FF] shadow-xs border border-[#E8E9EF]/80 dark:border-slate-700'
                            : 'text-[#838899] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200'
                        }`}
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>Main task</span>
                      </button>
                    </div>
                    {createAsGroup && (
                      <span className="text-[11px] text-[#838899] dark:text-slate-400">
                        Effort và tiến độ sẽ tự động cộng dồn từ các Subtask bên trong.
                      </span>
                    )}
                  </div>
                )}

                {/* Jira-style 2-Column Responsive Layout */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
                  {/* LEFT COLUMN: Main Content Flow (Task Title, Description & Checklist, Subtasks, Notes) */}
                  <div className="lg:col-span-7 xl:col-span-7 space-y-4 min-w-0">
                    {/* Task Title */}
                    <div className="saho-modal-card border rounded-[12px] p-3.5 sm:p-4 space-y-1.5 min-w-0">
                      <label className="text-xs font-bold text-slate-800 dark:text-slate-200 block">
                        {isGroupMode ? 'Tên Main task:' : 'Tên Đầu Việc:'} <span className="text-red-500">*</span>
                      </label>
                      <TaskTitleInput
                        role={role}
                        value={title}
                        onChange={setTitle}
                        required
                      />
                      {duplicateTitleMatch && (
                        <div className="mt-2 p-2.5 rounded-xl bg-amber-50/95 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-800/80 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                          <div className="flex-1 min-w-0 space-y-1">
                            <div className="font-semibold leading-snug">
                              Tên task đang trùng với{' '}
                              {duplicateTitleMatch.code && (
                                <span className="font-mono font-bold px-1 py-0.5 rounded bg-amber-200/70 dark:bg-amber-900/70 text-amber-950 dark:text-amber-100">
                                  {duplicateTitleMatch.code}
                                </span>
                              )}{' '}
                              — {duplicateTitleMatch.assigneeAccount ? `@${duplicateTitleMatch.assigneeAccount}` : 'Chưa phân công'}{' '}
                              ({duplicateTitleMatch.status}
                              {duplicateTitleMatch.weekNumber ? `, Tuần ${duplicateTitleMatch.weekNumber}` : ''})
                            </div>
                            <p className="text-[10.5px] text-amber-800/90 dark:text-amber-300/90 leading-relaxed">
                              {canMergeDuplicateAsCollab
                                ? `Khác người phụ trách: bạn có thể thêm @${assigneeAccount.trim()} làm Collab vào task này hoặc đổi sang tên khác.`
                                : 'Tên đầu việc đang bị trùng, vui lòng đổi sang tên khác.'}
                            </p>
                            {canMergeDuplicateAsCollab && (
                              <button
                                type="button"
                                onClick={() => mergeIntoDuplicateAsCollab(duplicateTitleMatch)}
                                className="mt-0.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-[11px] font-semibold transition active:scale-95 cursor-pointer"
                              >
                                <Users className="w-3 h-3 shrink-0" />
                                <span>Gộp @{assigneeAccount.trim()} làm Collab</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Chi Tiết Task (Mô tả & Checklist việc con) */}
                    <div className="saho-modal-card border rounded-[12px] p-3.5 sm:p-4 space-y-2 min-w-0">
                      <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        <span>Chi Tiết Task (Mô tả & Checklist việc con):</span>
                      </label>
                      <DescriptionEditor
                        value={description}
                        onChange={setDescription}
                        placeholder="Mô tả chi tiết nội dung đầu việc, hướng dẫn thực hiện, hoặc checklist việc con cho thành viên... (Gõ - [ ] Tên việc con, hoặc Paste / Kéo thả ảnh trực tiếp)"
                        minRows={4}
                        onPreviewImage={(url) => setLightboxUrl(url)}
                      />
                    </div>

                    {/* Mandatory Subtasks Section when creating a NEW Main task */}
                    {!task && createAsGroup && (
                      <div className="saho-modal-card border rounded-[12px] p-3.5 sm:p-4 space-y-3 min-w-0">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2">
                            <FolderOpen className="w-4 h-4 text-[#1890FF] shrink-0" />
                            <span className="font-bold text-xs text-[#1D202A] dark:text-slate-100">
                              Danh sách Subtask ({totalPendingMainSubtasks}) <span className="text-red-500">*</span>
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setIsPickExistingModalOpen(true)}
                              className="h-[30px] px-2.5 bg-[#F8FAFB] hover:bg-[#F3F4F7] dark:bg-slate-800 dark:hover:bg-slate-700 text-[#1D202A] dark:text-slate-200 text-xs font-semibold rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 hover:border-[#A2A6B4] transition flex items-center gap-1.5 cursor-pointer active:scale-95"
                            >
                              <Link2 className="w-3.5 h-3.5 text-[#1890FF]" />
                              <span>Thêm subtask</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDraftSubtask(null);
                                setIsDraftSubtaskModalOpen(true);
                              }}
                              className="h-[30px] px-2.5 bg-[rgba(24,144,255,0.10)] hover:bg-[rgba(24,144,255,0.18)] text-[#1890FF] dark:text-[#40A9FF] text-xs font-semibold rounded-[8px] border border-[rgba(24,144,255,0.28)] transition flex items-center gap-1.5 cursor-pointer active:scale-95"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Tạo subtask mới</span>
                            </button>
                          </div>
                        </div>

                        {totalPendingMainSubtasks === 0 ? (
                          <div className="py-4 px-4 text-center rounded-[10px] border border-dashed border-amber-300/90 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/20">
                            <p className="text-xs text-amber-900 dark:text-amber-200 font-medium">
                              Main task cần có ít nhất 1 subtask. Hãy chọn &quot;Thêm subtask&quot; hoặc &quot;Tạo subtask mới&quot; ở phía trên.
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-1.5 max-h-56 overflow-y-auto custom-scrollbar">
                            {/* Selected existing standalone tasks */}
                            {selectedExistingSubtasks.map((st) => (
                              <div
                                key={`existing-${st.id}`}
                                className="p-2.5 bg-[#F8FAFB] dark:bg-slate-800/70 border border-[#E8E9EF] dark:border-slate-700 rounded-[10px] flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <span className="text-[#838899] font-mono text-xs">↳</span>
                                  {st.code && (
                                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded font-bold bg-[rgba(24,144,255,0.10)] text-[#1890FF] shrink-0">
                                      {st.code}
                                    </span>
                                  )}
                                  <span className="font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                                    {st.title}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 shrink-0 text-[11px]">
                                  <span className="font-mono text-[#5A5F72] dark:text-slate-300">
                                    {st.actualEffort || 0}h / {st.estimatedEffort || 0}h
                                  </span>
                                  {st.assigneeAccount && (
                                    <span className="text-[#49526A] dark:text-slate-300 font-medium">
                                      @{st.assigneeAccount}
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSelectedExistingSubtaskIds((prev) =>
                                        prev.filter((id) => id !== st.id)
                                      )
                                    }
                                    className="p-1 text-[#A2A6B4] hover:text-rose-500 transition cursor-pointer"
                                    title="Bỏ chọn task này"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}

                            {/* Newly created detailed draft subtasks */}
                            {draftSubtasks.map((sub) => (
                              <div
                                key={sub.id}
                                onClick={() => {
                                  setEditingDraftSubtask(sub);
                                  setIsDraftSubtaskModalOpen(true);
                                }}
                                className="p-2.5 bg-white dark:bg-slate-850 border border-[#E8E9EF] dark:border-slate-700 hover:border-[#40A9FF] rounded-[10px] flex items-center justify-between gap-2 text-xs transition cursor-pointer group"
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <span className="text-[#1890FF] font-mono text-xs">↳</span>
                                  <span className="text-[10px] px-1.5 py-0.5 rounded font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shrink-0">
                                    Mới
                                  </span>
                                  <span className="font-semibold text-[#1D202A] dark:text-slate-100 group-hover:text-[#1890FF] truncate">
                                    {sub.title}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 shrink-0 text-[11px]">
                                  <span className="font-mono font-semibold text-[#1890FF]">
                                    {sub.estimatedEffort}h
                                  </span>
                                  <span className="text-[#49526A] dark:text-slate-300 font-medium">
                                    {sub.assigneeAccount ? `@${sub.assigneeAccount}` : 'Chưa gán'}
                                  </span>
                                  <Edit2 className="w-3 h-3 text-[#A2A6B4] group-hover:text-[#1890FF]" />
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setDraftSubtasks((prev) => prev.filter((item) => item.id !== sub.id));
                                    }}
                                    className="p-1 text-[#A2A6B4] hover:text-rose-500 transition cursor-pointer"
                                    title="Xóa subtask này"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Main task Linking Selector (Only for regular tasks, NOT Main tasks) */}
                    {!isGroupMode && (
                      <div className="p-3.5 sm:p-4 saho-modal-card border rounded-[12px] space-y-2 text-xs min-w-0">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <label className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 flex-wrap">
                            <span className="text-[#1890FF] font-mono text-sm font-bold">↳</span>
                            <span>Thuộc Main task</span>
                            {role && (
                              <span className="text-[10px] bg-[#E6F7FF] text-[#1890FF] dark:bg-sky-950/60 dark:text-sky-300 px-1.5 py-0.5 rounded-[4px] font-semibold">
                                Team {role}
                              </span>
                            )}
                          </label>
                          <div className="flex items-center gap-2">
                            {isSubtaskMode && (
                              <button
                                type="button"
                                onClick={() => {
                                  setIsSubtaskMode(false);
                                  setSubtaskParentId('');
                                  setSubtaskParentTitle('');
                                  setSubtaskReviewerAccount('');
                                }}
                                className="text-[11px] text-rose-600 hover:text-rose-700 dark:text-rose-400 font-medium underline cursor-pointer"
                              >
                                Tách ra độc lập
                              </button>
                            )}
                            {task && !isSubtaskMode && (
                              <button
                                type="button"
                                onClick={() => setIsAddToGroupOpen(true)}
                                className="h-[28px] px-2.5 text-[11px] text-[#1890FF] hover:bg-[#E6F7FF] dark:hover:bg-sky-950/60 font-semibold flex items-center gap-1 cursor-pointer bg-[#F8FAFB] dark:bg-slate-800 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 hover:border-[#91D5FF] transition"
                                title="Đưa task này vào một Main task có sẵn hoặc tạo Main task mới"
                              >
                                <FolderPlus className="w-3.5 h-3.5" />
                                <span>Add to Main task</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="relative">
                          <Dropdown
                            value={isSubtaskMode ? subtaskParentId : ''}
                            onChange={(val) => {
                              if (!val) {
                                setIsSubtaskMode(false);
                                setSubtaskParentId('');
                                setSubtaskParentTitle('');
                                setSubtaskReviewerAccount('');
                              } else {
                                const p = potentialParentTasks.find((item: Task) => item.id === val);
                                if (p) {
                                  setIsSubtaskMode(true);
                                  setSubtaskParentId(p.id);
                                  setSubtaskParentTitle(p.title);
                                  setSubtaskReviewerAccount(p.assigneeAccount || p.subtaskReviewerAccount || '');
                                  setMilestoneId(p.milestoneId || '');
                                }
                              }
                            }}
                            options={parentDropdownOptions}
                            searchable={true}
                            placeholder="Chọn Main task..."
                            className="w-full"
                            buttonClassName="w-full py-2 px-3 text-xs bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 font-medium rounded-xl text-slate-800 dark:text-slate-200 shadow-2xs hover:border-indigo-400 dark:hover:border-indigo-500 transition-colors"
                          />
                        </div>

                        {isSubtaskMode && (
                          <div className="text-[11px] text-[#1890FF] dark:text-sky-300 flex items-center gap-1.5 pt-0.5 bg-[#E6F7FF]/60 dark:bg-sky-950/40 p-2 rounded-[8px] border border-[#91D5FF]/60 dark:border-sky-800/50">
                            <span>✓ Thuộc Main task:</span>
                            <strong className="truncate max-w-xs">{subtaskParentTitle}</strong>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Main task Subtasks Management Panel (When editing an existing Main task) */}
                    {task && isGroupMode && (
                      <div className="p-3.5 sm:p-4 saho-modal-card border rounded-[12px] space-y-3 shadow-2xs min-w-0">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <div className="flex items-center gap-2">
                            <span className="w-7 h-7 rounded-[8px] bg-[#E6F7FF] dark:bg-sky-950 text-[#1890FF] dark:text-sky-300 font-bold flex items-center justify-center shrink-0">
                              <FolderOpen className="w-4 h-4" />
                            </span>
                            <div>
                              <span className="font-bold text-slate-800 dark:text-slate-100 text-xs block">
                                Main task • {existingSubtasks.length} subtask
                              </span>
                              <span className="text-[10.5px] text-slate-500 dark:text-slate-400">
                                Tự động cộng dồn effort và tiến độ từ các subtask
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            {task && (
                              <button
                                type="button"
                                onClick={() => setIsLinkExistingModalOpen(true)}
                                className="h-[28px] text-[11px] px-2.5 rounded-[8px] bg-white dark:bg-slate-800 hover:bg-[#F3F4F7] dark:hover:bg-slate-700 text-[#1D202A] dark:text-slate-300 border border-[#E8E9EF] dark:border-slate-700 font-semibold transition flex items-center gap-1 cursor-pointer active:scale-95"
                                title="Chọn thêm các task lẻ có sẵn để gộp vào Main task này"
                              >
                                <Link2 className="w-3 h-3 text-[#1890FF]" />
                                Thêm subtask
                              </button>
                            )}
                            {onOpenCreateSubtask && task && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenCreateSubtask(task);
                                }}
                                className="h-[28px] text-[11px] px-2.5 rounded-[8px] bg-[#1890FF] hover:bg-[#40A9FF] text-white font-semibold transition flex items-center gap-1 cursor-pointer active:scale-95"
                              >
                                <Plus className="w-3 h-3" />
                                Tạo subtask mới
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Summary metrics badge */}
                        {parentMetrics && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-white dark:bg-slate-850 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-700 shadow-2xs">
                            <div>
                              <span className="text-slate-400 dark:text-slate-400 block text-[10px]">Tổng Est:</span>
                              <span className="font-bold text-indigo-600 dark:text-indigo-400 font-mono text-xs">{parentMetrics.totalEstimatedEffort}h</span>
                            </div>
                            <div>
                              <span className="text-slate-400 dark:text-slate-400 block text-[10px]">Tổng Actual:</span>
                              <span className="font-bold text-emerald-600 dark:text-emerald-400 font-mono text-xs">{parentMetrics.totalActualEffort}h</span>
                            </div>
                            <div>
                              <span className="text-slate-400 dark:text-slate-400 block text-[10px]">Tiến độ tổng:</span>
                              <span className="font-bold text-slate-700 dark:text-slate-200 text-xs">{parentMetrics.completionPercentage}%</span>
                            </div>
                            <div>
                              <span className="text-slate-400 dark:text-slate-400 block text-[10px]">Trạng thái:</span>
                              <span className="font-bold text-slate-700 dark:text-slate-200 text-xs">{parentMetrics.status}</span>
                            </div>
                          </div>
                        )}

                        {/* Subtask list */}
                        <div className="space-y-1.5 max-h-48 overflow-y-auto custom-scrollbar">
                          {existingSubtasks.map((st) => (
                            <div
                              key={st.id}
                              onClick={() => {
                                if (onSelectTaskToEdit) {
                                  onClose();
                                  onSelectTaskToEdit(st);
                                }
                              }}
                              className="p-2.5 bg-white dark:bg-slate-850 border border-slate-200/90 dark:border-slate-700 rounded-xl flex items-center justify-between gap-2 text-xs hover:border-indigo-300 dark:hover:border-indigo-600 hover:bg-indigo-50/40 dark:hover:bg-slate-800 transition cursor-pointer group shadow-2xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-indigo-400 font-mono text-xs font-bold">↳</span>
                                {st.code && (
                                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded font-bold bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shrink-0">
                                    {st.code}
                                  </span>
                                )}
                                <span className="font-semibold text-slate-800 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition truncate">
                                  {st.title}
                                </span>
                                <span className="text-[10px] px-1.5 py-0.2 rounded bg-purple-50 dark:bg-purple-950 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800 font-semibold shrink-0">
                                  {st.role}
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0 text-[11px]">
                                <span className="font-mono text-slate-500 dark:text-slate-400">{st.estimatedEffort}h</span>
                                <span className={`px-2 py-0.5 rounded-full font-semibold text-[10px] ${
                                  st.status === 'Done' ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                }`}>
                                  {st.completionPercentage}%
                                </span>
                                <span className="font-medium text-slate-600 dark:text-slate-300">@{st.assigneeAccount || 'Trống'}</span>
                                <Edit2 className="w-3 h-3 text-slate-400 group-hover:text-indigo-600" />
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Dedicated Note & Discussion Field */}
                    <TaskNotesDraftSection
                      notes={notes}
                      onChangeNotes={setNotes}
                      draftInput={draftNoteInput}
                      onChangeDraftInput={setDraftNoteInput}
                      users={users}
                      currentUser={currentUser}
                      mentionContext={{
                        taskRole: role,
                        createdBy: task?.createdBy || currentUser?.account,
                        assigneeAccount,
                        supporterAccounts,
                      }}
                    />

                    {/* SECTION: Lịch Sử & Nhật Ký Cập Nhật (Activity Log) - Hiển thị khi đang chỉnh sửa task */}
                    {task && (
                      <div className="saho-modal-card border rounded-[12px] p-3.5 sm:p-4 space-y-3 min-w-0">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                            <History className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                            <span>Nhật Ký Cập Nhật (Activity Log):</span>
                            <span className="text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 px-2 py-0.5 rounded-full border border-indigo-100 dark:border-indigo-800/80">
                              {activityLogsList.length} logs
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setIsHistoryOpen(!isHistoryOpen)}
                            className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium flex items-center gap-1 transition cursor-pointer"
                          >
                            <span>{isHistoryOpen ? 'Thu gọn' : 'Xem lịch sử'}</span>
                            {isHistoryOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        </div>

                        {isHistoryOpen && (
                          <div className="bg-white dark:bg-slate-850 border border-slate-200/80 dark:border-slate-700/80 rounded-xl p-3 max-h-60 overflow-y-auto custom-scrollbar space-y-2.5">
                            {activityLogsList.length === 0 ? (
                              <div className="text-center py-4 text-slate-400 text-xs flex flex-col items-center gap-1">
                                <Activity className="w-5 h-5 text-slate-300 dark:text-slate-600" />
                                <span>Chưa có nhật ký hoạt động chi tiết nào.</span>
                              </div>
                            ) : (
                              activityLogsList.map((log) => {
                                const badge = getActionBadge(log.actionType);
                                return (
                                  <div
                                    key={log.id}
                                    className="bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 rounded-lg p-2.5 text-xs space-y-1.5 shadow-2xs hover:border-indigo-200 dark:hover:border-indigo-800/80 transition"
                                  >
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${badge.badgeClass}`}>
                                          {badge.icon}
                                          {badge.label}
                                        </span>
                                        <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                                          {log.authorName}
                                        </span>
                                        {log.authorAccount && (
                                          <span className="text-[11px] text-slate-400 font-mono">
                                            (@{log.authorAccount})
                                          </span>
                                        )}
                                        {log.authorRole && (
                                          <span className="text-[10px] px-1.5 py-0.2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded font-medium">
                                            {log.authorRole}
                                          </span>
                                        )}
                                      </div>

                                      <div className="flex items-center gap-1 text-[11px] text-slate-400 font-mono shrink-0">
                                        <Clock className="w-3 h-3 text-slate-400" />
                                        <span>{formatDateTime(log.timestamp)}</span>
                                      </div>
                                    </div>

                                    <p className="text-slate-600 dark:text-slate-300 text-xs leading-relaxed pl-1 border-l-2 border-slate-200 dark:border-slate-700">
                                      {log.summary}
                                    </p>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* RIGHT COLUMN: Sidebar (Creator banner, Metadata Card: Milestone, Assignee, Collab, Role, Est, Week, Priority, Status, Dates, Admin Progress) */}
                  <div className="lg:col-span-5 xl:col-span-5 space-y-3 min-w-0 lg:sticky lg:top-0">
                    {/* Creator & Creation Date Info Banner */}
                    <div className="bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-3 sm:p-3.5 text-xs text-slate-600 dark:text-slate-300">
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-xl bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold shrink-0">
                            <User className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-slate-400 dark:text-slate-400">{task ? 'Người tạo:' : 'Khởi tạo bởi:'}</span>
                              <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">{creatorDisplay}</span>
                            </div>
                            <div className="text-slate-500 dark:text-slate-400 font-mono text-[11px] flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              {createdDateDisplay}
                            </div>
                          </div>
                        </div>

                        <div className="shrink-0 flex items-center gap-2">
                          {weekNumber ? (
                            <span className="font-bold bg-indigo-50 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 px-2.5 py-1 rounded-xl border border-indigo-200/80 dark:border-indigo-800/80 text-xs">
                              Tuần {weekNumber <= 53 ? weekNumber + 55 : weekNumber} / {task?.year || selectedYear || 2026}
                            </span>
                          ) : (
                            <span className="font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                              Kho Backlog
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Comprehensive Metadata Section */}
                    <div className="space-y-2.5 saho-modal-card p-3.5 sm:p-4 rounded-[12px] border text-xs">
                      {/* Milestone Card (Full-width row on top) */}
                      <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0">
                        <label className="text-slate-400 dark:text-slate-400 block mb-1 text-[11px] font-medium">
                          Cột mốc Milestone:
                        </label>
                        {isSubtaskMode && subtaskParentId ? (
                          <div className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 rounded-xl px-3 py-2 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center justify-between gap-2 shadow-2xs">
                            <span className="truncate">
                              {milestoneId
                                ? `🚩 ${milestones.find((m) => m.id === milestoneId)?.title || 'Milestone'}`
                                : '📌 Ngoài Milestone (Task tự do)'}
                            </span>
                            <span className="text-[10px] text-[#1890FF] dark:text-sky-300 bg-[rgba(24,144,255,0.10)] dark:bg-sky-950/60 px-1.5 py-0.5 rounded-md font-medium shrink-0">
                              Theo Main task
                            </span>
                          </div>
                        ) : isMember && !task && !initialMilestoneId ? (
                          <div className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 rounded-xl px-3 py-2 text-slate-700 dark:text-slate-300 text-xs font-semibold flex items-center justify-between gap-2 shadow-2xs">
                            <span className="truncate">📌 Không gán Milestone (Task tự do)</span>
                            <span className="text-[10px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800 px-1.5 py-0.5 rounded-md font-medium shrink-0">
                              Tự Do
                            </span>
                          </div>
                        ) : (
                          <Dropdown
                            value={milestoneId}
                            onChange={setMilestoneId}
                            options={[
                              { value: '', label: '📌 Không gán Milestone (Task tự do / Phát sinh ngoài)' },
                              ...milestones.map((m) => ({
                                value: m.id,
                                label: `🚩 ${m.title}${m.role && m.role !== 'ALL' ? ` [${m.role}]` : ''}`,
                              })),
                            ]}
                            className="w-full"
                            buttonClassName="py-1.5 px-3 text-xs bg-slate-50 dark:bg-slate-800 border-slate-200/80 dark:border-slate-700 font-medium rounded-xl"
                          />
                        )}
                      </div>

                      {/* Assignee Card (Full-width row) */}
                      <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0">
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-slate-400 dark:text-slate-400 text-[11px] font-medium">
                            Người phụ trách chính:
                          </label>
                          <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-medium">
                            {eligibleAssignees.length} phù hợp
                          </span>
                        </div>
                        <Dropdown
                          value={assigneeAccount}
                          onChange={handleAssigneeChange}
                          options={[
                            { value: '', label: '-- Để trống (Chưa phân công) --' },
                            ...eligibleAssignees.map((u) => {
                              const isRequester =
                                task?.assignmentRequestedBy &&
                                task?.assignmentRequestStatus === 'PENDING' &&
                                u.account.toLowerCase() === task.assignmentRequestedBy.toLowerCase();
                              const uRoleInTask = getUserRoleInSpec(u, role);
                              return {
                                value: u.account,
                                label: `${u.account} - ${u.name}${isRequester ? ' ✋ (Đang xin nhận task)' : ''}`,
                                subLabel: `${uRoleInTask} • [${u.specializations.join(', ')}]`,
                              };
                            }),
                          ]}
                          className="w-full"
                          buttonClassName="py-1.5 px-3 text-xs bg-slate-50 dark:bg-slate-800 border-slate-200/80 dark:border-slate-700 font-medium rounded-xl"
                        />
                        {eligibleAssignees.length === 0 && (
                          <p className="text-[11px] text-amber-700 dark:text-amber-300 mt-1.5 p-2 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 rounded-lg flex items-center gap-1.5">
                            <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" /> Chưa có thành viên chuyên môn {role}.
                          </p>
                        )}
                      </div>

                      {/* Collab Card (Full-width row, placed right next to Assignee) */}
                      <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-slate-400 dark:text-slate-400 text-[11px] font-medium flex items-center gap-1.5">
                            <Users className="w-3.5 h-3.5 text-indigo-500" />
                            <span>Thành viên Collab ({supporterAccounts.length}):</span>
                          </label>
                          <span className="text-[10px] font-medium text-slate-400">
                            Hợp tác cùng làm
                          </span>
                        </div>

                        <Dropdown
                          value=""
                          onChange={(selectedAcc) => {
                            if (selectedAcc) handleToggleSupporter(selectedAcc);
                          }}
                          searchable
                          options={[
                            { value: '', label: '+ Thêm thành viên Collab...' },
                            ...eligibleSupporters
                              .filter((u) => !supporterAccounts.some((s) => s.toLowerCase() === u.account.toLowerCase()))
                              .map((u) => {
                                const isSameRole = (u.specializations || []).some(
                                  (s) => s.trim().toLowerCase() === (role || '').trim().toLowerCase()
                                );
                                return {
                                  value: u.account,
                                  label: `${u.account} - ${u.name}`,
                                  subLabel: `[${(u.specializations || []).join(', ')}]`,
                                  badge: isSameRole ? (
                                    <span className="px-1.5 py-0.5 rounded-[4px] bg-[#E6F7FF] dark:bg-sky-950 text-[#1890FF] dark:text-[#40A9FF] text-[10px] font-bold">
                                      {role}
                                    </span>
                                  ) : undefined,
                                };
                              }),
                          ]}
                          className="w-full"
                          buttonClassName="py-1.5 px-3 text-xs bg-slate-50 dark:bg-slate-800 border-slate-200/80 dark:border-slate-700 rounded-xl"
                        />

                        {supporterAccounts.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-0.5">
                            {supporterAccounts.map((supAcc) => {
                              const supUser = users.find((u) => u.account.toLowerCase() === supAcc.toLowerCase());
                              return (
                                <div
                                  key={supAcc}
                                  className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-slate-50 dark:bg-slate-800/80 border border-indigo-200/80 dark:border-indigo-800/80 rounded-xl text-xs"
                                >
                                  <UserAvatar
                                    user={supUser}
                                    account={supAcc}
                                    name={supUser?.name}
                                    size="xs"
                                    shape="circle"
                                  />
                                  <span className="font-bold text-[11px] text-slate-800 dark:text-slate-200">
                                    {supUser?.name || supAcc}
                                  </span>
                                  <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                                    Collab
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleToggleSupporter(supAcc)}
                                    className="p-0.5 text-slate-400 hover:text-rose-600 rounded-full transition cursor-pointer"
                                    title={`Bỏ Collab @${supAcc}`}
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Role & Estimated Effort (2-col grid) */}
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0">
                          <label className="text-slate-400 dark:text-slate-400 block mb-1 text-[11px] font-medium">
                            Role Phụ Trách:
                          </label>
                          {allowedRoles.length === 1 ? (
                            <div
                              className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 rounded-xl px-2.5 py-1.5 text-slate-800 dark:text-slate-200 text-xs font-semibold flex items-center justify-between gap-1 shadow-2xs h-[36px]"
                              title={`${role}${roles.find((ro) => ro.code === role)?.name && roles.find((ro) => ro.code === role)?.name.trim().toLowerCase() !== role.trim().toLowerCase() ? ` - ${roles.find((ro) => ro.code === role)?.name}` : ''} (Cố định theo chuyên môn)`}
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="w-2 h-2 rounded-full bg-indigo-600 shrink-0"></span>
                                <span className="font-bold text-indigo-700 dark:text-indigo-300 truncate">{role}</span>
                              </div>
                              <span className="text-[9.5px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950 px-1 py-0.2 rounded font-medium shrink-0">
                                Cố định
                              </span>
                            </div>
                          ) : (
                            <Dropdown
                              value={role}
                              onChange={(newRole) => {
                                const nextRole = newRole as Specialization;
                                setTitle((prevTitle) => ensureTaskTitlePrefix(prevTitle, nextRole, roles));
                                setRole(nextRole);
                                setAssigneeAccount('');
                              }}
                              options={allowedRoles.map((r) => {
                                const matched = roles.find((ro) => ro.code === r);
                                const displayLabel =
                                  matched?.name && matched.name.trim().toLowerCase() !== r.trim().toLowerCase()
                                    ? `${r} - ${matched.name}`
                                    : r;
                                return {
                                  value: r,
                                  label: displayLabel,
                                };
                              })}
                              className="w-full"
                              buttonClassName="py-1.5 px-2.5 text-xs bg-slate-50 dark:bg-slate-800 border-slate-200/80 dark:border-slate-700 rounded-xl font-medium h-[36px]"
                            />
                          )}
                        </div>

                        <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0">
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-slate-400 dark:text-slate-400 block text-[11px] font-medium">
                              Ước Tính Giờ:
                            </label>
                            {!isGroupMode && canUseAI && (
                              <button
                                type="button"
                                onClick={handleSuggestEffort}
                                disabled={isAILoadingEffort}
                                className="text-[10px] text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 font-bold flex items-center gap-0.5 cursor-pointer disabled:opacity-50 active:scale-95 transition"
                                title="AI Gemini gợi ý giờ"
                              >
                                {isAILoadingEffort ? (
                                  <Loader2 className="w-3 h-3 animate-spin text-indigo-600" />
                                ) : (
                                  <Sparkles className="w-3 h-3 text-indigo-600 dark:text-indigo-400 animate-pulse" />
                                )}
                                <span>Gợi ý</span>
                              </button>
                            )}
                          </div>
                          {isGroupMode ? (
                            <div
                              className="w-full bg-[#F8FAFB] dark:bg-slate-800/80 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-2.5 py-1.5 text-slate-700 dark:text-slate-200 text-xs flex items-center justify-between gap-1 h-[36px]"
                              title="Tổng giờ ước tính từ các Subtask"
                            >
                              <span className="font-mono font-bold text-[#1890FF] dark:text-sky-400">
                                {task ? (parentMetrics?.totalEstimatedEffort ?? 0) : pendingMainTotalEst}h
                              </span>
                            </div>
                          ) : (
                            <div className="relative">
                              <input
                                type="number"
                                step="any"
                                min="0.1"
                                max="24"
                                value={estimatedEffort}
                                onChange={(e) => {
                                  setEstimatedEffort(e.target.value);
                                  setAiEffortReasoning(null);
                                }}
                                placeholder="2.0"
                                className="w-full bg-slate-50 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 rounded-xl px-2.5 py-1.5 text-slate-800 dark:text-slate-100 text-xs focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-indigo-500 font-mono font-bold h-[36px]"
                                required
                              />
                              <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-mono text-slate-400 font-semibold pointer-events-none">h</span>
                            </div>
                          )}
                        </div>
                      </div>
                      {canUseAI && aiEffortReasoning && (
                        <div className="p-2 bg-indigo-50/80 dark:bg-indigo-950/60 border border-indigo-200/90 dark:border-indigo-800/80 rounded-xl text-[10.5px] text-indigo-900 dark:text-indigo-200 flex items-start gap-1.5 animate-in fade-in shadow-2xs">
                          <Sparkles className="w-3 h-3 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                          <div className="leading-snug">
                            <span className="font-bold">Lý do ({estimatedEffort}h):</span> {aiEffortReasoning}
                          </div>
                        </div>
                      )}
                      {canUseAI && aiEffortError && (
                        <div className="text-[10.5px] text-red-600 dark:text-red-400">
                          {aiEffortError}
                        </div>
                      )}

                      {/* Week & Priority (2-col grid) */}
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0">
                          <label className="text-slate-400 dark:text-slate-400 block mb-1 text-[11px] font-medium">
                            Kế hoạch (Tuần):
                          </label>
                          <Dropdown
                            value={weekNumber !== undefined ? String(weekNumber) : 'backlog'}
                            onChange={(val) => {
                              if (val === 'backlog') {
                                setWeekNumber(undefined);
                              } else {
                                setWeekNumber(Number(val));
                              }
                            }}
                            options={[
                              { value: 'backlog', label: '📦 Kho Backlog' },
                              ...generateWeekOptions(selectedWeek),
                            ]}
                            className="w-full"
                            buttonClassName="py-1.5 px-2.5 text-xs bg-slate-50 dark:bg-slate-800 border-slate-200/80 dark:border-slate-700 font-medium rounded-xl h-[36px]"
                          />
                        </div>

                        <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0">
                          <label className="text-slate-400 dark:text-slate-400 block mb-1 text-[11px] font-medium">
                            Mức Độ Ưu Tiên:
                          </label>
                          <Dropdown
                            value={priority}
                            onChange={(newPriority) => setPriority(newPriority as 'High' | 'Medium' | 'Low')}
                            options={[
                              { value: 'High', label: '🔴 Cao' },
                              { value: 'Medium', label: '🟡 Trung bình' },
                              { value: 'Low', label: '🟢 Thấp' },
                            ]}
                            className="w-full"
                            buttonClassName="py-1.5 px-2.5 text-xs bg-slate-50 dark:bg-slate-800 border-slate-200/80 dark:border-slate-700 font-medium rounded-xl h-[36px]"
                          />
                        </div>
                      </div>

                      {/* Read-only Status & Progress for Non-Admin/PM (only shown when editing existing task) */}
                      {!isUserAdminOrPM(currentUser) && task && (
                        <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0">
                          <div className="flex items-center justify-between mb-1.5">
                            <label className="text-slate-400 dark:text-slate-400 text-[11px] font-medium flex items-center gap-1">
                              <Activity className="w-3 h-3 text-indigo-500 shrink-0" />
                              <span>Trạng Thái & Tiến Độ:</span>
                            </label>
                            {canReportThisTask && (
                              <button
                                type="button"
                                onClick={handleOpenReport}
                                className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 font-bold flex items-center gap-1 transition cursor-pointer hover:underline"
                                title="Bấm để cập nhật % tiến độ và giờ làm thực tế"
                              >
                                <Clock className="w-3 h-3" />
                                <span>Cập nhật tiến độ</span>
                              </button>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-2 bg-slate-50 dark:bg-slate-800/80 px-3 py-2 rounded-xl border border-slate-200/60 dark:border-slate-700/60">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${
                                  effectiveDisplayStatus === 'Done'
                                    ? 'bg-emerald-500'
                                    : effectiveDisplayStatus === 'In Progress'
                                    ? 'bg-blue-500'
                                    : 'bg-slate-400'
                                }`}
                              />
                              <span className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">
                                {effectiveDisplayStatus === 'Done'
                                  ? 'Done (Đã hoàn thành)'
                                  : effectiveDisplayStatus === 'In Progress'
                                  ? 'In Progress (Đang làm)'
                                  : 'To do (Cần làm)'}
                              </span>
                            </div>
                            <span className="text-xs font-mono font-bold text-indigo-600 dark:text-indigo-400 shrink-0">
                              {effectiveDisplayPct}%
                            </span>
                          </div>
                          <p className="text-[10px] text-slate-400 dark:text-slate-500 mt-1.5">
                            {isGroupMode
                              ? 'Effort và tiến độ tự động cộng dồn từ các Subtask.'
                              : canReportThisTask
                              ? 'Bấm "Cập nhật tiến độ" để nhập % và giờ làm thực tế.'
                              : 'Tiến độ được cập nhật qua báo cáo thực tế bởi người phụ trách.'}
                          </p>
                        </div>
                      )}

                      {/* Start Date & End Date (2-col grid) */}
                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0">
                          <label className="text-slate-400 dark:text-slate-400 block mb-1 text-[11px] font-medium flex items-center gap-1">
                            <Calendar className="w-3 h-3 text-indigo-500 shrink-0" />
                            <span>Bắt đầu:</span>
                          </label>
                          <DatePicker
                            value={startDate}
                            onChange={handleStartDateChange}
                            placeholder="Chọn ngày..."
                            maxDate={endDate || undefined}
                          />
                        </div>

                        <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0">
                          <label className="text-slate-400 dark:text-slate-400 block mb-1 text-[11px] font-medium flex items-center gap-1">
                            <Calendar className="w-3 h-3 text-emerald-500 shrink-0" />
                            <span>Hạn hoàn thành:</span>
                          </label>
                          <DatePicker
                            value={endDate}
                            onChange={handleEndDateChange}
                            placeholder="Hạn xong..."
                            minDate={startDate || undefined}
                          />
                        </div>
                      </div>

                      {/* Admin/PM-only Progress & Actual Effort Control Box (hidden for Main tasks) */}
                      {isUserAdminOrPM(currentUser) && isGroupMode && (
                        <div className="p-3 bg-[#F8FAFB] dark:bg-slate-800/60 border border-[#E8E9EF] dark:border-slate-700 rounded-[10px] space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#1D202A] dark:text-slate-200 text-[11px] flex items-center gap-1.5">
                              <FolderOpen className="w-3.5 h-3.5 text-[#1890FF]" />
                              <span>Main task</span>
                            </span>
                            <span className="font-mono font-bold text-[#1890FF] dark:text-sky-400 text-[11px]">
                              {task ? (parentMetrics?.totalActualEffort ?? 0) : 0}h / {task ? (parentMetrics?.totalEstimatedEffort ?? 0) : pendingMainTotalEst}h
                            </span>
                          </div>
                          <p className="text-[11px] text-[#838899] dark:text-slate-400 leading-relaxed">
                            Effort, tiến độ và trạng thái tự động tính từ các Subtask bên trong.
                          </p>
                        </div>
                      )}
                      {isUserAdminOrPM(currentUser) && !isGroupMode && (
                        <div className="p-3 sm:p-3.5 bg-purple-50/70 dark:bg-purple-950/40 border border-purple-200/90 dark:border-purple-800/80 rounded-xl space-y-2.5 shadow-2xs animate-in fade-in duration-150">
                          <div className="flex items-center justify-between flex-wrap gap-1.5">
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-300 dark:bg-purple-900/60 dark:text-purple-200 dark:border-purple-700">
                              👑 Admin / PM Override
                            </span>
                            <span className="text-[10px] text-purple-700 dark:text-purple-300 font-medium">
                              Quản lý trạng thái & tiến độ
                            </span>
                          </div>

                          {/* Admin Status Dropdown */}
                          <div>
                            <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 block mb-1">
                              Trạng Thái:
                            </label>
                            <Dropdown
                              value={status}
                              onChange={(newStatus) => handleStatusChange(newStatus as TaskStatus)}
                              options={[
                                { value: 'To do', label: 'To do (Cần làm)' },
                                { value: 'In Progress', label: 'In Progress (Đang làm)' },
                                { value: 'Done', label: 'Done (Đã hoàn thành)' },
                              ]}
                              className="w-full"
                              buttonClassName="py-1.5 px-3 text-xs bg-white dark:bg-slate-900 border-purple-300/80 dark:border-purple-700 font-medium rounded-xl h-[36px]"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-0.5">
                            {/* Actual Effort Input */}
                            <div>
                              <div className="flex items-center justify-between mb-1">
                                <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                                  Giờ thực tế:
                                </label>
                                <span className="text-xs font-bold text-purple-700 dark:text-purple-300 font-mono">
                                  {typeof actualEffort === 'number'
                                    ? actualEffort
                                    : parseFloat(String(actualEffort).replace(',', '.')) || 0}{' '}
                                  giờ
                                </span>
                              </div>
                              <input
                                type="number"
                                step="any"
                                min="0"
                                max="24"
                                value={actualEffort}
                                onChange={(e) => setActualEffort(e.target.value)}
                                placeholder="0.0"
                                className="w-full bg-white dark:bg-slate-900 border border-purple-300/80 dark:border-purple-700 rounded-xl px-2.5 py-1.5 text-slate-800 dark:text-slate-100 text-xs font-mono font-bold focus:outline-none focus:border-purple-500 focus:ring-2 focus:ring-purple-200 transition"
                              />
                            </div>

                            {/* Completion Percentage Slider & Quick Buttons */}
                            <div>
                              <div className="flex items-center justify-between mb-1">
                                <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                                  Tiến độ (%):
                                </label>
                                <span className="text-xs font-bold text-purple-700 dark:text-purple-300 font-mono">
                                  {completionPercentage}%
                                </span>
                              </div>
                              <input
                                type="range"
                                min="0"
                                max="100"
                                step="5"
                                value={completionPercentage}
                                onChange={(e) => handleProgressChange(Number(e.target.value))}
                                className="w-full accent-[#1890FF] cursor-pointer h-2 bg-[#E6F7FF] dark:bg-sky-900 rounded-lg"
                              />
                              <div className="flex justify-between text-[10px] text-[#1890FF] dark:text-sky-400 font-mono font-semibold mt-0.5">
                                <button
                                  type="button"
                                  onClick={() => handleProgressChange(0)}
                                  className="hover:underline cursor-pointer"
                                >
                                  0%
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleProgressChange(25)}
                                  className="hover:underline cursor-pointer"
                                >
                                  25%
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleProgressChange(50)}
                                  className="hover:underline cursor-pointer"
                                >
                                  50%
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleProgressChange(75)}
                                  className="hover:underline cursor-pointer"
                                >
                                  75%
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleProgressChange(100)}
                                  className="hover:underline cursor-pointer"
                                >
                                  100%
                                </button>
                              </div>
                            </div>
                          </div>

                          {/* Warning if effort > 0 but completion percentage is 0 */}
                          {(typeof actualEffort === 'number'
                            ? actualEffort
                            : parseFloat(String(actualEffort).replace(',', '.')) || 0) > 0 &&
                            completionPercentage === 0 && (
                              <div className="p-2.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/90 dark:border-amber-800/80 rounded-xl flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200 animate-in fade-in duration-200">
                                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                                <div className="leading-tight text-[11px]">
                                  <span className="font-bold block text-amber-950 dark:text-amber-100">
                                    Tiến độ đang 0%:
                                  </span>
                                  Nếu giữ 0% khi lưu, hệ thống sẽ tự động đặt số giờ về 0h.
                                </div>
                              </div>
                            )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Fixed Footer */}
              <div className="px-3.5 py-3 sm:px-6 sm:py-4 border-t saho-modal-footer shrink-0 flex items-center justify-between gap-2 rounded-b-[12px]">
                {task && (userRoleInTaskSpec === 'Leader' || userRoleInTaskSpec === 'Advisor' || currentUser?.role === 'Admin' || isUserAdminOrPM(currentUser) || canDeleteTask(task)) ? (
                  <button
                    type="button"
                    onClick={handleDelete}
                    title="Chuyển vào thùng rác"
                    className="w-9 sm:w-auto sm:px-3.5 h-[36px] text-[#FF4D4F] dark:text-rose-400 bg-[rgba(255,77,79,0.08)] hover:bg-[rgba(255,77,79,0.14)] border border-[#FF4D4F]/35 rounded-[8px] text-xs font-semibold whitespace-nowrap transition flex items-center justify-center gap-1.5 shrink-0 active:scale-95 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Chuyển vào thùng rác</span>
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={handleRequestClose}
                    className="saho-modal-btn-secondary !px-3 sm:!px-4 whitespace-nowrap shrink-0"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={!task && createAsGroup && totalPendingMainSubtasks === 0}
                    title={
                      !task && createAsGroup && totalPendingMainSubtasks === 0
                        ? 'Vui lòng thêm ít nhất 1 subtask hoặc tạo subtask mới trước khi lưu Main task'
                        : undefined
                    }
                    className="flex items-center gap-1.5 sm:gap-2 h-[36px] px-3.5 sm:px-5 bg-[#1890FF] hover:bg-[#40A9FF] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-[8px] shadow-[0_2px_8px_rgba(24,144,255,0.28)] whitespace-nowrap shrink-0 transition active:scale-95 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                    <span className="hidden sm:inline">
                      {task
                        ? task.assignmentRequestedBy && (!task.assigneeAccount || task.assignmentRequestStatus === 'PENDING')
                          ? 'Duyệt & Phân Công Task'
                          : 'Cập Nhật Task'
                        : 'Lưu & Phân Công'}
                    </span>
                    <span className="sm:hidden">
                      {task
                        ? task.assignmentRequestedBy && (!task.assigneeAccount || task.assignmentRequestStatus === 'PENDING')
                          ? 'Duyệt'
                          : 'Cập nhật'
                        : 'Lưu task'}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
    </Modal>
  );
};

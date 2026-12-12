'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  Task,
  Specialization,
  isSpecializationMatchingRole,
  isUserAdminOrPM,
} from '../../types/task';
import { useApp } from '../../context/AppContext';
import { Modal } from './Modal';
import {
  FolderPlus,
  FolderOpen,
  Search,
  Check,
  Plus,
  FileText,
  MessageSquare,
  Users,
  Calendar,
  Flag,
  User,
  X,
} from 'lucide-react';
import { FormattedTaskTitle } from './FormattedTaskTitle';
import { UserAvatar } from './UserAvatar';
import { SahoCheckbox } from './SahoControls';
import { sahoToast } from './SahoToast';
import { Dropdown } from './Dropdown';
import { DatePicker } from './DatePicker';
import { DescriptionEditor } from './DescriptionEditor';
import { TaskTitleInput } from './TaskTitleInput';
import { ImageLightbox } from './ImageLightbox';
import { ensureTaskTitlePrefix, getRoleTaskPrefix } from '../../lib/taskPrefixHelper';
import { formatUntaggedNoteLines } from '../../lib/notesHelper';

interface AddToGroupModalProps {
  task: Task | null;
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: (targetGroup: Task) => void;
}

export const AddToGroupModal: React.FC<AddToGroupModalProps> = ({
  task,
  isOpen,
  onClose,
  onSuccess,
}) => {
  const {
    tasks,
    users,
    milestones,
    roles,
    currentUser,
    selectedWeek,
    selectedYear,
    updateTask,
    wrapTaskIntoNewGroup,
  } = useApp();

  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [searchTerm, setSearchTerm] = useState('');
  const [onlySameRole, setOnlySameRole] = useState(true);
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');

  // Full Main task creation fields (mirrors TaskModal Main task mode)
  const [newGroupTitle, setNewGroupTitle] = useState('');
  const [newGroupDescription, setNewGroupDescription] = useState('');
  const [newGroupNotes, setNewGroupNotes] = useState('');
  const [newGroupRole, setNewGroupRole] = useState<Specialization>('BA');
  const [newGroupMilestoneId, setNewGroupMilestoneId] = useState('');
  const [newGroupAssignee, setNewGroupAssignee] = useState('');
  const [newGroupSupporters, setNewGroupSupporters] = useState<string[]>([]);
  const [newGroupWeek, setNewGroupWeek] = useState<number | undefined>(undefined);
  const [newGroupPriority, setNewGroupPriority] = useState<'High' | 'Medium' | 'Low'>('Medium');
  const [newGroupStartDate, setNewGroupStartDate] = useState('');
  const [newGroupEndDate, setNewGroupEndDate] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const allRoleCodes = useMemo(() => roles.map((r) => r.code), [roles]);

  const allowedRoles: Specialization[] = useMemo(() => {
    if (isUserAdminOrPM(currentUser)) return allRoleCodes;
    const userSpecs = currentUser?.specializations || [];
    if (userSpecs.length > 0) {
      const matched = userSpecs.map((spec) => {
        const direct = roles.find((r) => r.code.toLowerCase() === spec.toLowerCase());
        return direct ? direct.code : spec;
      });
      return Array.from(new Set(matched));
    }
    return [allRoleCodes[0] || 'BA'];
  }, [currentUser, allRoleCodes, roles]);

  const milestoneByIdMap = useMemo(() => {
    const map = new Map<string, string>();
    milestones.forEach((m) => map.set(m.id, m.title));
    return map;
  }, [milestones]);

  // List only real Main tasks (`isParentTask === true` or already containing subtasks)
  const existingGroups = useMemo(() => {
    if (!task) return [];
    const parentIdSet = new Set<string>();
    tasks.forEach((t) => {
      if (t.subtaskParentId) parentIdSet.add(t.subtaskParentId);
    });

    return tasks
      .filter((t) => {
        if (t.id === task.id) return false;
        const isGroup = Boolean(t.isParentTask) || parentIdSet.has(t.id);
        if (!isGroup) return false;
        if (onlySameRole && task.role && !isSpecializationMatchingRole(t.role, task.role)) {
          return false;
        }
        if (searchTerm.trim()) {
          const q = searchTerm.trim().toLowerCase();
          const matchTitle = (t.title || '').toLowerCase().includes(q);
          const matchCode = (t.code || '').toLowerCase().includes(q);
          const matchAcc = (t.assigneeAccount || '').toLowerCase().includes(q);
          if (!matchTitle && !matchCode && !matchAcc) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aW = a.weekNumber || 0;
        const bW = b.weekNumber || 0;
        if (task.weekNumber) {
          const aMatch = aW === task.weekNumber ? 1 : 0;
          const bMatch = bW === task.weekNumber ? 1 : 0;
          if (aMatch !== bMatch) return bMatch - aMatch;
        }
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      });
  }, [tasks, task, onlySameRole, searchTerm]);

  const eligibleAssignees = useMemo(() => {
    return users.filter((u) => {
      const isLocked = u.disabled || u.status === 'disabled';
      const isCurrent =
        newGroupAssignee && u.account.toLowerCase() === newGroupAssignee.toLowerCase();
      if (isLocked && !isCurrent) return false;
      if (isCurrent) return true;
      return (u.specializations || []).some((s) =>
        isSpecializationMatchingRole(s, newGroupRole)
      );
    });
  }, [users, newGroupRole, newGroupAssignee]);

  // Prioritize members in the same role first for Collab selector
  const eligibleSupporters = useMemo(() => {
    const targetRoleLower = (newGroupRole || '').trim().toLowerCase();
    return users
      .filter((u) => {
        const isLocked = u.disabled || u.status === 'disabled';
        if (isLocked) return false;
        if (newGroupAssignee && u.account.toLowerCase() === newGroupAssignee.toLowerCase()) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aSameRole = (a.specializations || []).some(
          (s) => s.trim().toLowerCase() === targetRoleLower
        );
        const bSameRole = (b.specializations || []).some(
          (s) => s.trim().toLowerCase() === targetRoleLower
        );
        if (aSameRole !== bSameRole) return aSameRole ? -1 : 1;
        const aIsAdmin = a.account.toLowerCase() === 'admin';
        const bIsAdmin = b.account.toLowerCase() === 'admin';
        if (aIsAdmin !== bIsAdmin) return aIsAdmin ? 1 : -1;
        return (a.account || '').localeCompare(b.account || '');
      });
  }, [users, newGroupAssignee, newGroupRole]);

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

  useEffect(() => {
    if (!isOpen || !task) return;
    setSearchTerm('');
    setSelectedGroupId('');
    setOnlySameRole(true);
    setNewGroupTitle('');
    setNewGroupDescription('');
    setNewGroupNotes('');
    setNewGroupRole(task.role || allowedRoles[0] || 'BA');
    setNewGroupMilestoneId(task.milestoneId || '');
    setNewGroupAssignee(task.assigneeAccount || '');
    setNewGroupSupporters(
      (task.supporterAccounts || []).filter(
        (s) => !task.assigneeAccount || s.toLowerCase() !== task.assigneeAccount.toLowerCase()
      )
    );
    setNewGroupWeek(task.weekNumber);
    setNewGroupPriority(task.priority || 'Medium');
    setNewGroupStartDate(task.startDate || '');
    setNewGroupEndDate(task.endDate || '');
    setMode(existingGroups.length > 0 ? 'existing' : 'new');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, task?.id]);

  if (!task) return null;

  const handleToggleSupporter = (account: string) => {
    setNewGroupSupporters((prev) => {
      const exists = prev.some((a) => a.toLowerCase() === account.toLowerCase());
      if (exists) {
        return prev.filter((a) => a.toLowerCase() !== account.toLowerCase());
      }
      return [...prev, account];
    });
  };

  const handleConfirm = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (mode === 'existing') {
      const targetGroup = tasks.find((t) => t.id === selectedGroupId);
      if (!targetGroup) return;
      updateTask(task.id, {
        isSubtask: true,
        subtaskParentId: targetGroup.id,
        subtaskParentTitle: targetGroup.title,
        subtaskReviewerAccount: targetGroup.assigneeAccount || '',
      });
      sahoToast.success(`Đã đưa task vào Main task "${targetGroup.title}"!`);
      onSuccess?.(targetGroup);
      onClose();
      return;
    }

    const cleanTitle = newGroupTitle.trim();
    if (!cleanTitle) return;
    const formattedNotes = formatUntaggedNoteLines(newGroupNotes, undefined, currentUser);
    const createdGroup = wrapTaskIntoNewGroup(task.id, cleanTitle, {
      description: newGroupDescription,
      notes: formattedNotes,
      role: newGroupRole,
      milestoneId: newGroupMilestoneId,
      assigneeAccount: newGroupAssignee,
      supporterAccounts: newGroupSupporters,
      weekNumber: newGroupWeek,
      priority: newGroupPriority,
      startDate: newGroupStartDate.trim() || undefined,
      endDate: newGroupEndDate.trim() || undefined,
    });
    if (createdGroup) {
      onSuccess?.(createdGroup);
      onClose();
    }
  };

  const canSubmit =
    mode === 'existing' ? Boolean(selectedGroupId) : Boolean(newGroupTitle.trim());

  const creatorDisplay = currentUser ? `${currentUser.name}` : 'Admin';
  const rolePrefix = getRoleTaskPrefix(newGroupRole, roles);
  const displayWeekNum =
    newGroupWeek !== undefined
      ? newGroupWeek <= 53
        ? newGroupWeek + 55
        : newGroupWeek
      : null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size={mode === 'new' ? '5xl' : '2xl'}
      title={
        <div className="flex items-center gap-2">
          <FolderPlus className="w-5 h-5 text-[#1890FF]" />
          <span>Add to Main task</span>
        </div>
      }
      description={
        <span className="text-xs text-[#838899] dark:text-slate-400">
          Đưa đầu việc vào Main task để quản lý tập trung. Toàn bộ effort và lịch sử hiện tại được giữ nguyên.
        </span>
      }
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="saho-modal-btn-secondary"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => handleConfirm()}
            className="saho-modal-btn-primary px-4 font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>{mode === 'new' ? 'Tạo Main task & Đưa vào' : 'Add to Main task'}</span>
          </button>
        </div>
      }
      afterModal={
        <ImageLightbox
          isOpen={Boolean(lightboxUrl)}
          imageUrl={lightboxUrl}
          onClose={() => setLightboxUrl(null)}
        />
      }
    >
      <form onSubmit={handleConfirm} className="space-y-4">
        {/* Top bar: Segmented Toggle + Source Task Compact Preview */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="inline-flex items-center p-1 bg-[#F3F4F7] dark:bg-slate-800 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700 shrink-0 self-start">
            <button
              type="button"
              onClick={() => setMode('existing')}
              className={`h-[34px] px-3.5 rounded-[8px] text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                mode === 'existing'
                  ? 'bg-white dark:bg-slate-900 text-[#1890FF] shadow-xs border border-[#E8E9EF]/80 dark:border-slate-700'
                  : 'text-[#838899] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>Chọn Main task có sẵn</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('new')}
              className={`h-[34px] px-3.5 rounded-[8px] text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                mode === 'new'
                  ? 'bg-white dark:bg-slate-900 text-[#1890FF] shadow-xs border border-[#E8E9EF]/80 dark:border-slate-700'
                  : 'text-[#838899] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tạo Main task mới</span>
            </button>
          </div>

          {/* Source Task Pill Preview */}
          <div className="flex items-center gap-2 px-3 py-2 bg-[#F8FAFB] dark:bg-slate-800/70 border border-[#E8E9EF] dark:border-slate-700 rounded-[10px] min-w-0 flex-1">
            <span className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 font-bold text-[10px] shrink-0">
              {task.role}
            </span>
            {task.code && (
              <span className="font-mono text-[11px] text-[#1890FF] font-bold shrink-0">
                {task.code}
              </span>
            )}
            <span className="text-xs font-semibold text-[#1D202A] dark:text-slate-100 truncate flex-1">
              <FormattedTaskTitle title={task.title} />
            </span>
            <span className="text-[11px] font-mono text-[#838899] shrink-0 hidden sm:inline">
              {task.actualEffort || 0}h / {task.estimatedEffort || 0}h • {task.completionPercentage || 0}%
            </span>
          </div>
        </div>

        {mode === 'existing' ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="relative flex-1 min-w-[240px]">
                <Search className="w-4 h-4 text-[#A2A6B4] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Tìm Main task theo tên, mã hoặc người phụ trách..."
                  className="w-full h-[38px] pl-9 pr-3 bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] text-xs text-[#1D202A] dark:text-slate-100 placeholder-[#A2A6B4] focus:outline-none focus:border-[#1890FF] focus:ring-2 focus:ring-[#1890FF]/15 transition"
                />
              </div>
              <SahoCheckbox
                checked={onlySameRole}
                onChange={setOnlySameRole}
                label={
                  <span className="text-xs font-medium text-[#5A5F72] dark:text-slate-300">
                    Cùng team {task.role}
                  </span>
                }
              />
            </div>

            <div className="max-h-[380px] overflow-y-auto custom-scrollbar space-y-2 pr-1">
              {existingGroups.length === 0 ? (
                <div className="py-10 px-4 text-center bg-[#F8FAFB] dark:bg-slate-800/50 border border-dashed border-[#E8E9EF] dark:border-slate-700 rounded-[12px] space-y-2.5">
                  <FolderOpen className="w-7 h-7 text-[#C7CBD6] mx-auto" />
                  <p className="text-xs text-[#838899] dark:text-slate-400">
                    Chưa có Main task nào phù hợp.
                  </p>
                  <button
                    type="button"
                    onClick={() => setMode('new')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-[#E6F7FF] hover:bg-[#BAE7FF] text-[#1890FF] text-xs font-semibold transition cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tạo Main task mới ngay</span>
                  </button>
                </div>
              ) : (
                existingGroups.map((g) => {
                  const isSelected = selectedGroupId === g.id;
                  const subCount = tasks.filter((st) => st.subtaskParentId === g.id).length;
                  const ownerUser = g.assigneeAccount
                    ? users.find((u) => u.account.toLowerCase() === g.assigneeAccount.toLowerCase())
                    : undefined;
                  const msTitle = g.milestoneId ? milestoneByIdMap.get(g.milestoneId) : null;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setSelectedGroupId(g.id)}
                      className={`w-full text-left p-3.5 rounded-[12px] border transition flex items-center justify-between gap-3 cursor-pointer ${
                        isSelected
                          ? 'bg-[#E6F7FF]/70 dark:bg-sky-950/50 border-[#1890FF] ring-1 ring-[#1890FF]/30'
                          : 'bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-700 hover:border-[#40A9FF]'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <FolderOpen className="w-4 h-4 text-[#1890FF] shrink-0" />
                          {g.code && (
                            <span className="text-[10.5px] font-mono font-bold px-1.5 py-0.5 rounded bg-[rgba(24,144,255,0.10)] text-[#1890FF] shrink-0">
                              {g.code}
                            </span>
                          )}
                          <span className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 leading-snug">
                            <FormattedTaskTitle title={g.title} />
                          </span>
                        </div>
                        <div className="flex items-center gap-2.5 flex-wrap text-[11px] text-[#838899] dark:text-slate-400">
                          <span className="font-medium text-[#49526A] dark:text-slate-300">
                            {subCount} subtask
                          </span>
                          <span>•</span>
                          <span>
                            {g.weekNumber
                              ? `Tuần ${g.weekNumber <= 53 ? g.weekNumber + 55 : g.weekNumber}`
                              : 'Kho Backlog'}
                          </span>
                          {msTitle && (
                            <>
                              <span>•</span>
                              <span className="inline-flex items-center gap-1 text-[#096DD9] dark:text-sky-300">
                                <Flag className="w-3 h-3 text-[#1890FF]" />
                                <span className="truncate max-w-[200px]">{msTitle}</span>
                              </span>
                            </>
                          )}
                          {g.assigneeAccount && (
                            <>
                              <span>•</span>
                              <span className="inline-flex items-center gap-1.5">
                                <UserAvatar
                                  user={ownerUser}
                                  account={g.assigneeAccount}
                                  size="xs"
                                  shape="circle"
                                />
                                <span className="font-medium text-[#49526A] dark:text-slate-300">
                                  {g.assigneeAccount}
                                </span>
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      <div
                        className={`w-5 h-5 rounded-full border flex items-center justify-center shrink-0 transition ${
                          isSelected
                            ? 'bg-[#1890FF] border-[#1890FF] text-white'
                            : 'border-[#D0D3DD] dark:border-slate-600'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3" strokeWidth={3} />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          /* Full 2-Column Main Task Form — matches TaskModal Main task creation layout */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
            {/* LEFT COLUMN: Title, Detailed Description, Notes */}
            <div className="lg:col-span-7 space-y-3.5 min-w-0">
              {/* Main task title card */}
              <div className="saho-modal-card border rounded-[12px] p-3.5 sm:p-4 space-y-2 min-w-0">
                <label className="text-xs font-bold text-[#1D202A] dark:text-slate-200 block">
                  Tên Main task: <span className="text-red-500">*</span>
                </label>
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <TaskTitleInput
                      value={newGroupTitle}
                      onChange={setNewGroupTitle}
                      placeholder={`VD: ${rolePrefix} | Tên công việc...`}
                      required
                      autoFocus
                    />
                  </div>
                  {rolePrefix && (
                    <button
                      type="button"
                      onClick={() =>
                        setNewGroupTitle((prev) => ensureTaskTitlePrefix(prev, newGroupRole, roles))
                      }
                      className="h-[38px] px-2.5 rounded-[8px] bg-[#F8FAFB] hover:bg-[#E6F7FF] dark:bg-slate-800 dark:hover:bg-sky-950/60 border border-[#E8E9EF] dark:border-slate-700 hover:border-[#91D5FF] text-[#1890FF] text-xs font-bold shrink-0 transition cursor-pointer"
                      title={`Thêm tiền tố "${rolePrefix} | " vào đầu tên Main task`}
                    >
                      + {rolePrefix}
                    </button>
                  )}
                </div>
              </div>

              {/* Description Editor */}
              <div className="saho-modal-card border rounded-[12px] p-3.5 sm:p-4 space-y-2 min-w-0">
                <label className="text-xs font-bold text-[#1D202A] dark:text-slate-200 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-[#1890FF]" />
                  <span>Chi Tiết Task (Mô tả & Checklist việc con):</span>
                </label>
                <DescriptionEditor
                  value={newGroupDescription}
                  onChange={setNewGroupDescription}
                  placeholder="Mô tả chi tiết nội dung Main task, phạm vi, hướng dẫn thực hiện... (Gõ - [ ] Tên việc con, hoặc Paste / Kéo thả ảnh trực tiếp)"
                  minRows={4}
                  onPreviewImage={(url) => setLightboxUrl(url)}
                />
              </div>

              {/* Notes & Discussion */}
              <div className="saho-modal-card border rounded-[12px] p-3.5 sm:p-4 space-y-2 min-w-0">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#1D202A] dark:text-slate-200 flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5 text-[#1890FF]" />
                    <span>Ghi Chú & Trao Đổi Luồng Task:</span>
                  </label>
                  <span className="text-[10px] text-[#838899]">
                    Các thành viên cùng theo dõi & phản hồi
                  </span>
                </div>
                <textarea
                  rows={3}
                  placeholder="Nhập ghi chú yêu cầu, trao đổi luồng công việc hoặc cập nhật giữa các thành viên..."
                  value={newGroupNotes}
                  onChange={(e) => setNewGroupNotes(e.target.value)}
                  className="w-full bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[10px] p-3 text-[#1D202A] dark:text-slate-100 text-xs focus:outline-none focus:border-[#1890FF] focus:ring-2 focus:ring-[#1890FF]/15 transition resize-none leading-relaxed"
                />
              </div>
            </div>

            {/* RIGHT COLUMN: Sidebar Metadata (mirrors TaskModal right column) */}
            <div className="lg:col-span-5 space-y-3 min-w-0">
              {/* Creator & Week Banner */}
              <div className="bg-[#F8FAFB] dark:bg-slate-800/50 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-[10px] bg-[rgba(24,144,255,0.12)] text-[#1890FF] flex items-center justify-center shrink-0">
                      <User className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 flex-wrap">
                        <span className="text-[#838899]">Khởi tạo bởi:</span>
                        <span className="font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                          {creatorDisplay}
                        </span>
                      </div>
                      <div className="text-[#838899] font-mono text-[11px] flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        <span>Hôm nay (Tạo mới)</span>
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0">
                    {displayWeekNum ? (
                      <span className="font-bold bg-[rgba(24,144,255,0.12)] text-[#1890FF] px-2.5 py-1 rounded-[8px] text-[11px]">
                        Tuần {displayWeekNum} / {task.year || selectedYear || 2026}
                      </span>
                    ) : (
                      <span className="font-bold bg-[#F3F4F7] dark:bg-slate-800 text-[#5A5F72] dark:text-slate-300 px-2.5 py-1 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 text-[11px]">
                        Kho Backlog
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Metadata Card */}
              <div className="space-y-2.5 saho-modal-card p-3.5 rounded-[12px] border text-xs">
                {/* Milestone */}
                <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                  <label className="text-[#838899] block mb-1 text-[11px] font-medium">
                    Cột mốc Milestone:
                  </label>
                  <Dropdown
                    value={newGroupMilestoneId}
                    onChange={setNewGroupMilestoneId}
                    searchable
                    options={[
                      { value: '', label: '📌 Không gán Milestone (Task tự do / Phát sinh ngoài)' },
                      ...milestones.map((m) => ({
                        value: m.id,
                        label: `🚩 ${m.title}${m.role && m.role !== 'ALL' ? ` [${m.role}]` : ''}`,
                      })),
                    ]}
                    className="w-full"
                    buttonClassName="py-1.5 px-3 text-xs bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 font-medium rounded-[8px]"
                  />
                </div>

                {/* Primary Assignee */}
                <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[#838899] text-[11px] font-medium">
                      Người phụ trách chính:
                    </label>
                    <span className="text-[10px] font-semibold text-[#1890FF] bg-[rgba(24,144,255,0.10)] px-1.5 py-0.5 rounded-[4px]">
                      {eligibleAssignees.length} phù hợp
                    </span>
                  </div>
                  <Dropdown
                    value={newGroupAssignee}
                    onChange={(val) => {
                      setNewGroupAssignee(val);
                      if (val) {
                        setNewGroupSupporters((prev) =>
                          prev.filter((a) => a.toLowerCase() !== val.toLowerCase())
                        );
                      }
                    }}
                    searchable
                    options={[
                      { value: '', label: '-- Để trống (Chưa phân công) --' },
                      ...eligibleAssignees.map((u) => ({
                        value: u.account,
                        label: `${u.account} - ${u.name}`,
                        subLabel: `[${(u.specializations || []).join(', ')}]`,
                      })),
                    ]}
                    className="w-full"
                    buttonClassName="py-1.5 px-3 text-xs bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 font-medium rounded-[8px]"
                  />
                </div>

                {/* Collab Members (same-role prioritized first) */}
                <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0 space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-[#838899] text-[11px] font-medium flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[#1890FF]" />
                      <span>Thành viên Collab ({newGroupSupporters.length}):</span>
                    </label>
                    <span className="text-[10px] text-[#838899]">Hợp tác cùng làm</span>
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
                        .filter(
                          (u) =>
                            !newGroupSupporters.some(
                              (s) => s.toLowerCase() === u.account.toLowerCase()
                            )
                        )
                        .map((u) => {
                          const isSameRole = (u.specializations || []).some(
                            (s) =>
                              s.trim().toLowerCase() ===
                              (newGroupRole || '').trim().toLowerCase()
                          );
                          return {
                            value: u.account,
                            label: `${u.account} - ${u.name}`,
                            subLabel: `[${(u.specializations || []).join(', ')}]`,
                            badge: isSameRole ? (
                              <span className="px-1.5 py-0.5 rounded-[4px] bg-[#E6F7FF] dark:bg-sky-950 text-[#1890FF] dark:text-[#40A9FF] text-[10px] font-bold">
                                {newGroupRole}
                              </span>
                            ) : undefined,
                          };
                        }),
                    ]}
                    className="w-full"
                    buttonClassName="py-1.5 px-3 text-xs bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 rounded-[8px]"
                  />

                  {newGroupSupporters.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {newGroupSupporters.map((supAcc) => {
                        const supUser = users.find(
                          (u) => u.account.toLowerCase() === supAcc.toLowerCase()
                        );
                        return (
                          <div
                            key={supAcc}
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-full text-xs"
                          >
                            <UserAvatar
                              user={supUser}
                              account={supAcc}
                              name={supUser?.name}
                              size="xs"
                              shape="circle"
                            />
                            <span className="font-semibold text-[11px] text-[#1D202A] dark:text-slate-200">
                              {supUser?.name || supAcc}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleToggleSupporter(supAcc)}
                              className="p-0.5 text-[#A2A6B4] hover:text-rose-600 rounded-full transition cursor-pointer"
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

                {/* Role & Plan Week (2-col grid) */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                    <label className="text-[#838899] block mb-1 text-[11px] font-medium">
                      Role Phụ Trách:
                    </label>
                    {allowedRoles.length === 1 ? (
                      <div className="w-full bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-2.5 py-1.5 text-xs font-semibold flex items-center justify-between gap-1 h-[36px]">
                        <span className="font-bold text-[#1890FF] truncate">{newGroupRole}</span>
                        <span className="text-[9.5px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950 px-1 py-0.2 rounded font-medium shrink-0">
                          Cố định
                        </span>
                      </div>
                    ) : (
                      <Dropdown
                        value={newGroupRole}
                        onChange={(val) => {
                          const nextRole = val as Specialization;
                          setNewGroupRole(nextRole);
                          setNewGroupTitle((prev) =>
                            prev.trim() ? ensureTaskTitlePrefix(prev, nextRole, roles) : prev
                          );
                        }}
                        options={allowedRoles.map((r) => {
                          const matched = roles.find((ro) => ro.code === r);
                          const displayLabel =
                            matched?.name &&
                            matched.name.trim().toLowerCase() !== r.trim().toLowerCase()
                              ? `${r} - ${matched.name}`
                              : r;
                          return { value: r, label: displayLabel };
                        })}
                        className="w-full"
                        buttonClassName="py-1.5 px-2.5 text-xs bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 rounded-[8px] font-medium h-[36px]"
                      />
                    )}
                  </div>

                  <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                    <label className="text-[#838899] block mb-1 text-[11px] font-medium">
                      Kế hoạch (Tuần):
                    </label>
                    <Dropdown
                      value={newGroupWeek !== undefined ? String(newGroupWeek) : 'backlog'}
                      onChange={(val) => {
                        if (val === 'backlog') {
                          setNewGroupWeek(undefined);
                        } else {
                          setNewGroupWeek(Number(val));
                        }
                      }}
                      options={[
                        { value: 'backlog', label: '📦 Kho Backlog' },
                        ...generateWeekOptions(selectedWeek),
                      ]}
                      className="w-full"
                      buttonClassName="py-1.5 px-2.5 text-xs bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 font-medium rounded-[8px] h-[36px]"
                    />
                  </div>
                </div>

                {/* Priority */}
                <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                  <label className="text-[#838899] block mb-1 text-[11px] font-medium">
                    Mức Độ Ưu Tiên:
                  </label>
                  <Dropdown
                    value={newGroupPriority}
                    onChange={(val) => setNewGroupPriority(val as 'High' | 'Medium' | 'Low')}
                    options={[
                      { value: 'High', label: '🔴 Cao (Ưu tiên)' },
                      { value: 'Medium', label: '🟡 Trung bình' },
                      { value: 'Low', label: '⚪ Thấp' },
                    ]}
                    className="w-full"
                    buttonClassName="py-1.5 px-2.5 text-xs bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 font-medium rounded-[8px] h-[36px]"
                  />
                </div>

                {/* Start & End Dates (2-col grid) */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                    <label className="text-[#838899] block mb-1 text-[11px] font-medium">
                      Bắt đầu:
                    </label>
                    <DatePicker
                      value={newGroupStartDate}
                      onChange={(val) => {
                        setNewGroupStartDate(val);
                        if (val && newGroupEndDate && val > newGroupEndDate) {
                          setNewGroupEndDate(val);
                        }
                      }}
                      placeholder="Chọn ngày..."
                    />
                  </div>

                  <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                    <label className="text-[#838899] block mb-1 text-[11px] font-medium">
                      Hạn hoàn thành:
                    </label>
                    <DatePicker
                      value={newGroupEndDate}
                      onChange={setNewGroupEndDate}
                      placeholder="Hạn xong..."
                      minDate={newGroupStartDate || undefined}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
};

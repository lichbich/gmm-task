'use client';

import React, { useState, useMemo, useEffect } from 'react';
import {
  Specialization,
  isSpecializationMatchingRole,
} from '../../types/task';
import { useApp } from '../../context/AppContext';
import { Modal } from './Modal';
import {
  CornerDownRight,
  FileText,
  MessageSquare,
  Users,
  Calendar,
  User,
  X,
  Save,
  Plus,
} from 'lucide-react';
import { Dropdown } from './Dropdown';
import { DatePicker } from './DatePicker';
import { DescriptionEditor } from './DescriptionEditor';
import { TaskTitleInput } from './TaskTitleInput';
import { ImageLightbox } from './ImageLightbox';
import { UserAvatar } from './UserAvatar';
import { ensureTaskTitlePrefix, getRoleTaskPrefix } from '../../lib/taskPrefixHelper';
import { formatUntaggedNoteLines } from '../../lib/notesHelper';

export interface DraftSubtaskItem {
  id: string;
  title: string;
  description: string;
  notes: string;
  assigneeAccount: string;
  supporterAccounts: string[];
  estimatedEffort: number;
  priority: 'High' | 'Medium' | 'Low';
  weekNumber?: number;
  startDate?: string;
  endDate?: string;
}

interface DraftSubtaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (item: DraftSubtaskItem) => void;
  role: Specialization;
  parentTitle?: string;
  defaultAssignee?: string;
  defaultWeek?: number;
  defaultPriority?: 'High' | 'Medium' | 'Low';
  defaultStartDate?: string;
  defaultEndDate?: string;
  editingItem?: DraftSubtaskItem | null;
}

export const DraftSubtaskModal: React.FC<DraftSubtaskModalProps> = ({
  isOpen,
  onClose,
  onSave,
  role,
  parentTitle,
  defaultAssignee = '',
  defaultWeek,
  defaultPriority = 'Medium',
  defaultStartDate = '',
  defaultEndDate = '',
  editingItem = null,
}) => {
  const { users, roles, currentUser, selectedWeek, selectedYear } = useApp();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [assigneeAccount, setAssigneeAccount] = useState('');
  const [supporterAccounts, setSupporterAccounts] = useState<string[]>([]);
  const [estimatedEffort, setEstimatedEffort] = useState<string>('2');
  const [weekNumber, setWeekNumber] = useState<number | undefined>(undefined);
  const [priority, setPriority] = useState<'High' | 'Medium' | 'Low'>('Medium');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (editingItem) {
      setTitle(editingItem.title || '');
      setDescription(editingItem.description || '');
      setNotes(editingItem.notes || '');
      setAssigneeAccount(editingItem.assigneeAccount || '');
      setSupporterAccounts(editingItem.supporterAccounts || []);
      setEstimatedEffort(String(editingItem.estimatedEffort || 2));
      setWeekNumber(editingItem.weekNumber);
      setPriority(editingItem.priority || 'Medium');
      setStartDate(editingItem.startDate || '');
      setEndDate(editingItem.endDate || '');
    } else {
      setTitle('');
      setDescription('');
      setNotes('');
      setAssigneeAccount(defaultAssignee || '');
      setSupporterAccounts([]);
      setEstimatedEffort('2');
      setWeekNumber(defaultWeek !== undefined ? defaultWeek : (defaultAssignee ? selectedWeek : undefined));
      setPriority(defaultPriority || 'Medium');
      setStartDate(defaultStartDate || '');
      setEndDate(defaultEndDate || '');
    }
  }, [
    isOpen,
    editingItem,
    defaultAssignee,
    defaultWeek,
    defaultPriority,
    defaultStartDate,
    defaultEndDate,
    selectedWeek,
  ]);

  const eligibleAssignees = useMemo(() => {
    return users.filter((u) => {
      const isLocked = u.disabled || u.status === 'disabled';
      const isCurrent =
        assigneeAccount && u.account.toLowerCase() === assigneeAccount.toLowerCase();
      if (isLocked && !isCurrent) return false;
      if (isCurrent) return true;
      return (u.specializations || []).some((s) => isSpecializationMatchingRole(s, role));
    });
  }, [users, role, assigneeAccount]);

  const eligibleSupporters = useMemo(() => {
    const targetRoleLower = (role || '').trim().toLowerCase();
    return users
      .filter((u) => {
        const isLocked = u.disabled || u.status === 'disabled';
        if (isLocked) return false;
        if (assigneeAccount && u.account.toLowerCase() === assigneeAccount.toLowerCase()) {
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
  }, [users, assigneeAccount, role]);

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

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    const rawEst = parseFloat(String(estimatedEffort).replace(',', '.'));
    const safeEst = isNaN(rawEst) ? 2 : Math.min(24, Math.max(0.1, rawEst));
    if (rawEst > 24) {
      alert('Số giờ ước tính (Est) không được vượt quá 24h!');
      return;
    }

    const formattedTitle = ensureTaskTitlePrefix(trimmed, role, roles);
    const formattedNotes = notes.trim()
      ? formatUntaggedNoteLines(notes, editingItem?.notes, currentUser)
      : '';

    onSave({
      id: editingItem?.id || `draft-sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: formattedTitle,
      description,
      notes: formattedNotes,
      assigneeAccount,
      supporterAccounts: supporterAccounts.filter(
        (s) => !assigneeAccount || s.toLowerCase() !== assigneeAccount.toLowerCase()
      ),
      estimatedEffort: safeEst,
      priority,
      weekNumber,
      startDate: startDate.trim() || undefined,
      endDate: endDate.trim() || undefined,
    });
    onClose();
  };

  const rolePrefix = getRoleTaskPrefix(role, roles);
  const displayWeekNum =
    weekNumber !== undefined ? (weekNumber <= 53 ? weekNumber + 55 : weekNumber) : null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="5xl"
      title={
        <div className="flex items-center gap-2">
          <CornerDownRight className="w-5 h-5 text-[#1890FF]" />
          <span>{editingItem ? 'Chỉnh Sửa Subtask' : 'Tạo Subtask Mới'}</span>
          {parentTitle && (
            <span className="text-xs font-medium text-[#838899] truncate max-w-[320px]">
              • {parentTitle}
            </span>
          )}
        </div>
      }
      description={
        <span className="text-xs text-[#838899] dark:text-slate-400">
          Thiết lập chi tiết Subtask trực thuộc Main task. Subtask sẽ được khởi tạo cùng lúc khi lưu Main task.
        </span>
      }
      footer={
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="saho-modal-btn-secondary">
            Hủy
          </button>
          <button
            type="button"
            disabled={!title.trim()}
            onClick={() => handleSubmit()}
            className="saho-modal-btn-primary px-4 font-semibold flex items-center gap-1.5 disabled:opacity-50"
          >
            {editingItem ? <Save className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{editingItem ? 'Cập nhật Subtask' : 'Thêm Subtask vào Main task'}</span>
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
      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* LEFT COLUMN */}
        <div className="lg:col-span-7 space-y-3.5 min-w-0">
          {/* Title */}
          <div className="saho-modal-card border rounded-[12px] p-3.5 sm:p-4 space-y-2 min-w-0">
            <label className="text-xs font-bold text-[#1D202A] dark:text-slate-200 block">
              Tên Subtask: <span className="text-red-500">*</span>
            </label>
            <div className="flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <TaskTitleInput
                  value={title}
                  onChange={setTitle}
                  placeholder={`VD: ${rolePrefix} | Tên công việc chi tiết...`}
                  required
                  autoFocus
                />
              </div>
              {rolePrefix && (
                <button
                  type="button"
                  onClick={() => setTitle((prev) => ensureTaskTitlePrefix(prev, role, roles))}
                  className="h-[38px] px-2.5 rounded-[8px] bg-[#F8FAFB] hover:bg-[#E6F7FF] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 hover:border-[#91D5FF] text-[#1890FF] text-xs font-bold shrink-0 transition cursor-pointer"
                  title={`Thêm tiền tố "${rolePrefix} | " vào đầu tên Subtask`}
                >
                  + {rolePrefix}
                </button>
              )}
            </div>
          </div>

          {/* Detailed Description */}
          <div className="saho-modal-card border rounded-[12px] p-3.5 sm:p-4 space-y-2 min-w-0">
            <label className="text-xs font-bold text-[#1D202A] dark:text-slate-200 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-[#1890FF]" />
              <span>Chi Tiết Task (Mô tả & Checklist việc con):</span>
            </label>
            <DescriptionEditor
              value={description}
              onChange={setDescription}
              placeholder="Mô tả chi tiết nội dung đầu việc, hướng dẫn thực hiện, hoặc checklist việc con cho thành viên..."
              minRows={4}
              onPreviewImage={(url) => setLightboxUrl(url)}
            />
          </div>

          {/* Notes */}
          <div className="saho-modal-card border rounded-[12px] p-3.5 sm:p-4 space-y-2 min-w-0">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-[#1D202A] dark:text-slate-200 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-[#1890FF]" />
                <span>Ghi Chú & Trao Đổi Luồng Task:</span>
              </label>
              <span className="text-[10px] text-[#838899]">Các thành viên cùng theo dõi & phản hồi</span>
            </div>
            <textarea
              rows={3}
              placeholder="Nhập ghi chú yêu cầu, trao đổi luồng công việc..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[10px] p-3 text-[#1D202A] dark:text-slate-100 text-xs focus:outline-none focus:border-[#1890FF] focus:ring-2 focus:ring-[#1890FF]/15 transition resize-none leading-relaxed"
            />
          </div>
        </div>

        {/* RIGHT COLUMN */}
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
                      {currentUser?.name || 'Admin'}
                    </span>
                  </div>
                  <div className="text-[#838899] font-mono text-[11px] flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    <span>Team {role}</span>
                  </div>
                </div>
              </div>
              <div className="shrink-0">
                {displayWeekNum ? (
                  <span className="font-bold bg-[rgba(24,144,255,0.12)] text-[#1890FF] px-2.5 py-1 rounded-[8px] text-[11px]">
                    Tuần {displayWeekNum} / {selectedYear || 2026}
                  </span>
                ) : (
                  <span className="font-bold bg-[#F3F4F7] dark:bg-slate-800 text-[#5A5F72] dark:text-slate-300 px-2.5 py-1 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 text-[11px]">
                    Kho Backlog
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-2.5 saho-modal-card p-3.5 rounded-[12px] border text-xs">
            {/* Assignee */}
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
                value={assigneeAccount}
                onChange={(val) => {
                  setAssigneeAccount(val);
                  if (val) {
                    setSupporterAccounts((prev) =>
                      prev.filter((a) => a.toLowerCase() !== val.toLowerCase())
                    );
                    if (weekNumber === undefined) {
                      setWeekNumber(defaultWeek || selectedWeek);
                    }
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

            {/* Collab */}
            <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[#838899] text-[11px] font-medium flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#1890FF]" />
                  <span>Thành viên Collab ({supporterAccounts.length}):</span>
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
                        !supporterAccounts.some(
                          (s) => s.toLowerCase() === u.account.toLowerCase()
                        )
                    )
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
                buttonClassName="py-1.5 px-3 text-xs bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 rounded-[8px]"
              />

              {supporterAccounts.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {supporterAccounts.map((supAcc) => {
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
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Role & Est */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                <label className="text-[#838899] block mb-1 text-[11px] font-medium">
                  Role Phụ Trách:
                </label>
                <div className="w-full bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-2.5 py-1.5 text-xs font-semibold flex items-center justify-between gap-1 h-[36px]">
                  <span className="font-bold text-[#1890FF] truncate">{role}</span>
                  <span className="text-[9.5px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950 px-1 py-0.2 rounded font-medium shrink-0">
                    Theo Main
                  </span>
                </div>
              </div>

              <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                <label className="text-[#838899] block mb-1 text-[11px] font-medium">
                  Ước Tính Giờ (Est): <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <input
                    type="number"
                    step="any"
                    min="0.1"
                    max="24"
                    value={estimatedEffort}
                    onChange={(e) => setEstimatedEffort(e.target.value)}
                    placeholder="2.0"
                    className="w-full bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] px-2.5 py-1.5 text-[#1D202A] dark:text-slate-100 text-xs focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:border-[#1890FF] font-mono font-bold h-[36px]"
                    required
                  />
                  <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-mono text-[#838899] font-semibold pointer-events-none">
                    h
                  </span>
                </div>
              </div>
            </div>

            {/* Week & Priority */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                <label className="text-[#838899] block mb-1 text-[11px] font-medium">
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
                  buttonClassName="py-1.5 px-2.5 text-xs bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 font-medium rounded-[8px] h-[36px]"
                />
              </div>

              <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                <label className="text-[#838899] block mb-1 text-[11px] font-medium">
                  Mức Độ Ưu Tiên:
                </label>
                <Dropdown
                  value={priority}
                  onChange={(val) => setPriority(val as 'High' | 'Medium' | 'Low')}
                  options={[
                    { value: 'High', label: '🔴 Cao (Ưu tiên)' },
                    { value: 'Medium', label: '🟡 Trung bình' },
                    { value: 'Low', label: '⚪ Thấp' },
                  ]}
                  className="w-full"
                  buttonClassName="py-1.5 px-2.5 text-xs bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 font-medium rounded-[8px] h-[36px]"
                />
              </div>
            </div>

            {/* Start & End Dates */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-white dark:bg-slate-850 p-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700/80 min-w-0">
                <label className="text-[#838899] block mb-1 text-[11px] font-medium">
                  Bắt đầu:
                </label>
                <DatePicker
                  value={startDate}
                  onChange={(val) => {
                    setStartDate(val);
                    if (val && endDate && val > endDate) {
                      setEndDate(val);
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
                  value={endDate}
                  onChange={setEndDate}
                  placeholder="Hạn xong..."
                  minDate={startDate || undefined}
                />
              </div>
            </div>
          </div>
        </div>
      </form>
    </Modal>
  );
};

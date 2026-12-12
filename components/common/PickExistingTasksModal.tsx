'use client';

import React, { useState, useMemo, useEffect } from 'react';
import { Task, Specialization, isSpecializationMatchingRole } from '../../types/task';
import { useApp } from '../../context/AppContext';
import { Modal } from './Modal';
import { Search, Link2, CheckCircle2, FolderOpen } from 'lucide-react';
import { UserAvatar } from './UserAvatar';
import { SahoCheckbox } from './SahoControls';
import { FormattedTaskTitle } from './FormattedTaskTitle';

interface PickExistingTasksModalProps {
  isOpen: boolean;
  onClose: () => void;
  role: Specialization;
  selectedIds: string[];
  onConfirm: (selectedIds: string[]) => void;
}

export const PickExistingTasksModal: React.FC<PickExistingTasksModalProps> = ({
  isOpen,
  onClose,
  role,
  selectedIds,
  onConfirm,
}) => {
  const { tasks, users } = useApp();
  const [searchTerm, setSearchTerm] = useState('');
  const [onlySameRole, setOnlySameRole] = useState(true);
  const [localSelected, setLocalSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (isOpen) {
      setLocalSelected(new Set(selectedIds));
      setSearchTerm('');
      setOnlySameRole(true);
    }
  }, [isOpen, selectedIds]);

  // Only standalone regular tasks (NOT Main tasks, NOT already subtasks, NOT having subtasks)
  const candidateTasks = useMemo(() => {
    const parentIds = new Set<string>();
    tasks.forEach((t) => {
      if (t.subtaskParentId) parentIds.add(t.subtaskParentId);
    });

    return tasks
      .filter((t) => {
        if (t.isParentTask || parentIds.has(t.id)) return false;
        if (t.subtaskParentId || t.isSubtask) return false;
        if (onlySameRole && role && !isSpecializationMatchingRole(t.role, role)) {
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
        const aSel = localSelected.has(a.id) ? 1 : 0;
        const bSel = localSelected.has(b.id) ? 1 : 0;
        if (aSel !== bSel) return bSel - aSel;
        return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      });
  }, [tasks, onlySameRole, role, searchTerm, localSelected]);

  const toggleTask = (id: string) => {
    setLocalSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="2xl"
      title={
        <div className="flex items-center gap-2">
          <Link2 className="w-5 h-5 text-[#1890FF]" />
          <span>Chọn task có sẵn làm Subtask</span>
        </div>
      }
      description={
        <span className="text-xs text-[#838899] dark:text-slate-400">
          Chọn một hoặc nhiều task lẻ hiện có để gộp vào Main task này. Toàn bộ effort và lịch sử sẽ được giữ nguyên.
        </span>
      }
      footer={
        <div className="flex items-center justify-between gap-2 w-full">
          <span className="text-xs text-[#838899]">
            Đã chọn <strong className="text-[#1890FF]">{localSelected.size}</strong> task
          </span>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="saho-modal-btn-secondary">
              Hủy
            </button>
            <button
              type="button"
              onClick={() => {
                onConfirm(Array.from(localSelected));
                onClose();
              }}
              className="saho-modal-btn-primary px-4 font-semibold flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Xác nhận ({localSelected.size})</span>
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#A2A6B4] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm task theo tên, mã hoặc người làm..."
              className="w-full h-[38px] pl-9 pr-3 bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] text-xs text-[#1D202A] dark:text-slate-100 placeholder-[#A2A6B4] focus:outline-none focus:border-[#1890FF] focus:ring-2 focus:ring-[#1890FF]/15 transition"
            />
          </div>
          <SahoCheckbox
            checked={onlySameRole}
            onChange={setOnlySameRole}
            label={
              <span className="text-xs font-medium text-[#5A5F72] dark:text-slate-300">
                Cùng team {role}
              </span>
            }
          />
        </div>

        <div className="max-h-[380px] overflow-y-auto custom-scrollbar space-y-2 pr-1">
          {candidateTasks.length === 0 ? (
            <div className="py-10 px-4 text-center bg-[#F8FAFB] dark:bg-slate-800/50 border border-dashed border-[#E8E9EF] dark:border-slate-700 rounded-[12px] space-y-2">
              <FolderOpen className="w-7 h-7 text-[#C7CBD6] mx-auto" />
              <p className="text-xs text-[#838899] dark:text-slate-400">
                Không tìm thấy task lẻ nào phù hợp để gộp.
              </p>
            </div>
          ) : (
            candidateTasks.map((t: Task) => {
              const isSelected = localSelected.has(t.id);
              const owner = t.assigneeAccount
                ? users.find((u) => u.account.toLowerCase() === t.assigneeAccount.toLowerCase())
                : undefined;
              return (
                <div
                  key={t.id}
                  onClick={() => toggleTask(t.id)}
                  className={`p-3 rounded-[10px] border transition flex items-center justify-between gap-3 cursor-pointer ${
                    isSelected
                      ? 'bg-[#E6F7FF]/70 dark:bg-sky-950/50 border-[#1890FF] ring-1 ring-[#1890FF]/25'
                      : 'bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-700 hover:border-[#40A9FF]'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <div className="pt-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <SahoCheckbox checked={isSelected} onChange={() => toggleTask(t.id)} />
                    </div>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {t.code && (
                          <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[rgba(24,144,255,0.10)] text-[#1890FF] shrink-0">
                            {t.code}
                          </span>
                        )}
                        <span className="text-xs font-semibold text-[#1D202A] dark:text-slate-100 leading-snug">
                          <FormattedTaskTitle title={t.title} />
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-[#838899]">
                        <span className="font-mono">
                          {t.actualEffort || 0}h / {t.estimatedEffort || 0}h Est
                        </span>
                        <span>•</span>
                        <span>{t.completionPercentage || 0}%</span>
                        {t.weekNumber && (
                          <>
                            <span>•</span>
                            <span>Tuần {t.weekNumber <= 53 ? t.weekNumber + 55 : t.weekNumber}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {t.assigneeAccount ? (
                      <>
                        <UserAvatar user={owner} account={t.assigneeAccount} size="xs" shape="circle" />
                        <span className="text-[11px] font-medium text-[#49526A] dark:text-slate-300">
                          {t.assigneeAccount}
                        </span>
                      </>
                    ) : (
                      <span className="text-[10.5px] text-amber-600 font-medium">Chưa gán</span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </Modal>
  );
};

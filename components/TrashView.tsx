'use client';

import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  DeletedTaskRecord,
  TRASH_RETENTION_DAYS,
  isUserAdminOrPM,
  isRoleMatched,
  getUserRoleInSpec,
  getUserRoleColorClass,
} from '../types/task';
import { Dropdown, DropdownOption } from './common/Dropdown';
import { UserAvatar } from './common/UserAvatar';
import { FormattedTaskTitle } from './common/FormattedTaskTitle';
import { RichDescriptionViewer } from './common/RichDescriptionViewer';
import { Modal } from './common/Modal';
import {
  Trash2,
  RotateCcw,
  Search,
  X,
  Clock,
  Eye,
  AlertTriangle,
  Flag,
  FolderOpen,
  FileText,
  MessageSquare,
  Calendar,
} from 'lucide-react';

export const TrashView: React.FC = () => {
  const {
    currentUser,
    users,
    roles,
    milestones,
    deletedTasks,
    restoreDeletedTask,
    permanentlyDeleteTask,
    emptyTrash,
    confirmDialog,
  } = useApp();

  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [previewRecord, setPreviewRecord] = useState<DeletedTaskRecord | null>(null);

  const isAdminOrPM = isUserAdminOrPM(currentUser);
  const currentAccountLower = (currentUser?.account || '').trim().toLowerCase();

  // Admin/PM can permanently delete any trashed task;
  // Regular users (Leader/Advisor/Member) can permanently delete their own task that they moved to Trash themselves
  const canPermanentlyDelete = (rec: DeletedTaskRecord): boolean => {
    if (!currentUser) return false;
    if (isAdminOrPM) return true;
    const snap = rec.taskSnapshot;
    if (!snap || !currentAccountLower) return false;

    const isDeleter = rec.deletedBy.trim().toLowerCase() === currentAccountLower;
    if (!isDeleter) return false;

    const isAssignee = (snap.assigneeAccount || '').trim().toLowerCase() === currentAccountLower;
    if (isAssignee) return true;

    const isUnassigned = !snap.assigneeAccount || !snap.assigneeAccount.trim();
    if (isUnassigned) {
      const createdByLog = snap.activityLogs?.find((l) => l.actionType === 'CREATE');
      if (createdByLog?.authorAccount?.trim().toLowerCase() === currentAccountLower) {
        return true;
      }
      const createdByStr = (snap.createdBy || '').trim().toLowerCase();
      if (
        createdByStr === currentAccountLower ||
        createdByStr.startsWith(`${currentAccountLower} `) ||
        createdByStr.includes(`@${currentAccountLower}`) ||
        createdByStr.includes(`(${currentAccountLower})`)
      ) {
        return true;
      }
    }

    return false;
  };

  // Filter trashed tasks by permission scope
  const accessibleRecords = useMemo(() => {
    if (!currentUser) return [];
    return deletedTasks.filter((rec) => {
      const snap = rec.taskSnapshot;
      if (!snap) return false;
      if (isAdminOrPM) return true;

      const isDeleter = rec.deletedBy.trim().toLowerCase() === currentAccountLower;
      if (isDeleter) return true;

      const userRoleInTaskSpec = getUserRoleInSpec(currentUser, snap.role);
      const isLeaderOrAdvisor =
        userRoleInTaskSpec === 'Leader' || userRoleInTaskSpec === 'Advisor';
      if (isLeaderOrAdvisor) {
        const belongsToSpec = (currentUser.specializations || []).some((s) =>
          isRoleMatched(s, snap.role, roles)
        );
        if (belongsToSpec) return true;
      }

      return false;
    });
  }, [deletedTasks, currentUser, isAdminOrPM, currentAccountLower, roles]);

  const roleOptions: DropdownOption[] = useMemo(() => {
    const uniqueRoles = new Set<string>();
    accessibleRecords.forEach((r) => {
      if (r.taskSnapshot?.role) uniqueRoles.add(r.taskSnapshot.role);
    });
    const list = Array.from(uniqueRoles);
    return [
      { value: 'ALL', label: 'Tất cả Role' },
      ...list.map((code) => {
        const rItem = roles.find((r) => isRoleMatched(r.code, code, roles));
        return {
          value: code,
          label: rItem ? `${rItem.code} (${rItem.name})` : code,
        };
      }),
    ];
  }, [accessibleRecords, roles]);

  const filteredRecords = useMemo(() => {
    return accessibleRecords.filter((rec) => {
      const snap = rec.taskSnapshot!;
      if (roleFilter !== 'ALL' && !isRoleMatched(snap.role, roleFilter, roles)) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hit =
          (snap.title || '').toLowerCase().includes(q) ||
          (snap.code || '').toLowerCase().includes(q) ||
          (snap.assigneeAccount || '').toLowerCase().includes(q) ||
          (rec.deletedBy || '').toLowerCase().includes(q) ||
          (rec.deletedByName || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [accessibleRecords, roleFilter, searchQuery, roles]);

  const getDaysRemaining = (rec: DeletedTaskRecord): number => {
    const retentionMs = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const deletedMs = rec.deletedAt ? new Date(rec.deletedAt).getTime() : Date.now();
    const expiresMs = rec.expiresAt
      ? new Date(rec.expiresAt).getTime()
      : deletedMs + retentionMs;
    const diffDays = Math.ceil((expiresMs - Date.now()) / (24 * 60 * 60 * 1000));
    return Math.max(0, diffDays);
  };

  const formatDateTime = (iso?: string) => {
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      return `${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} • ${d.toLocaleDateString('vi-VN')}`;
    } catch {
      return '—';
    }
  };

  const handleRestore = (rec: DeletedTaskRecord) => {
    const title = rec.taskSnapshot?.title || rec.id;
    confirmDialog({
      title: 'Khôi phục đầu việc',
      message: `Bạn có muốn khôi phục đầu việc "${title}" trở lại danh sách công việc không? Toàn bộ mô tả, ghi chú và lịch sử sẽ được giữ nguyên.`,
      confirmText: 'Khôi phục',
      type: 'info',
      onConfirm: () => {
        restoreDeletedTask(rec.id).catch(console.error);
        if (previewRecord?.id === rec.id) setPreviewRecord(null);
      },
    });
  };

  const handlePermanentDelete = (rec: DeletedTaskRecord) => {
    const title = rec.taskSnapshot?.title || rec.id;
    confirmDialog({
      title: 'Xóa vĩnh viễn đầu việc',
      message: `Bạn có chắc chắn muốn xóa vĩnh viễn "${title}" khỏi cơ sở dữ liệu? Sau khi xóa vĩnh viễn sẽ không thể khôi phục được nữa.`,
      confirmText: 'Xóa vĩnh viễn',
      type: 'danger',
      onConfirm: () => {
        permanentlyDeleteTask(rec.id).catch(console.error);
        if (previewRecord?.id === rec.id) setPreviewRecord(null);
      },
    });
  };

  const handleEmptyTrash = () => {
    if (accessibleRecords.length === 0) return;
    confirmDialog({
      title: `Dọn sạch Thùng rác (${accessibleRecords.length} task)?`,
      message: `Toàn bộ ${accessibleRecords.length} đầu việc trong thùng rác sẽ bị xóa vĩnh viễn khỏi cơ sở dữ liệu và không thể khôi phục.`,
      confirmText: 'Dọn sạch Thùng rác',
      type: 'danger',
      onConfirm: () => {
        emptyTrash().catch(console.error);
      },
    });
  };

  const expiringSoonCount = useMemo(
    () => accessibleRecords.filter((r) => getDaysRemaining(r) <= 5).length,
    [accessibleRecords]
  );

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-white dark:bg-slate-900 rounded-[16px] border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-[12px] bg-rose-50 dark:bg-rose-950/60 border border-rose-200/80 dark:border-rose-800/80 text-rose-500 flex items-center justify-center shrink-0">
            <Trash2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-lg font-extrabold text-[#1D202A] dark:text-slate-100">
                Thùng Rác
              </h1>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                {accessibleRecords.length} đầu việc
              </span>
              {expiringSoonCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 dark:bg-rose-950/70 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800 inline-flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  {expiringSoonCount} sắp tự xóa
                </span>
              )}
            </div>
            <p className="text-xs text-[#838899] dark:text-slate-400 mt-0.5">
              Các đầu việc đã xóa được lưu trữ an toàn trong <strong>{TRASH_RETENTION_DAYS} ngày</strong> và tự động dọn khỏi cơ sở dữ liệu sau khi hết hạn.
            </p>
          </div>
        </div>

        {isAdminOrPM && accessibleRecords.length > 0 && (
          <button
            type="button"
            onClick={handleEmptyTrash}
            className="px-3.5 min-h-[36px] py-1.5 rounded-[8px] text-xs font-semibold text-[#FF4D4F] bg-[rgba(255,77,79,0.08)] hover:bg-[rgba(255,77,79,0.16)] border border-[rgba(255,77,79,0.28)] dark:border-rose-800/80 transition flex items-center justify-center gap-1.5 shrink-0 cursor-pointer active:scale-95"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Dọn sạch Thùng rác</span>
          </button>
        )}
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 rounded-[14px] border border-[#E8E9EF] dark:border-slate-800 p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm theo tên task, mã task, người phụ trách hoặc người xóa..."
            className="w-full bg-[#F8FAFB] dark:bg-slate-800/80 border border-[#E8E9EF] dark:border-slate-700 rounded-[10px] pl-8 pr-8 py-2 text-xs text-[#1D202A] dark:text-slate-100 placeholder:text-[#A2A6B4] focus:outline-none focus:border-[#1890FF] focus:bg-white dark:focus:bg-slate-900 transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="w-full sm:w-48 shrink-0">
          <Dropdown
            options={roleOptions}
            value={roleFilter}
            onChange={setRoleFilter}
            size="sm"
          />
        </div>
      </div>

      {/* Content */}
      {filteredRecords.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-[16px] border border-[#E8E9EF] dark:border-slate-800 py-14 px-4 text-center flex flex-col items-center justify-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center">
            <Trash2 className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-bold text-[#1D202A] dark:text-slate-100">
            {accessibleRecords.length === 0
              ? 'Thùng rác đang trống'
              : 'Không tìm thấy đầu việc phù hợp'}
          </h3>
          <p className="text-xs text-[#838899] dark:text-slate-400 max-w-sm">
            {accessibleRecords.length === 0
              ? `Các đầu việc bạn chuyển vào thùng rác sẽ xuất hiện tại đây và được giữ trong ${TRASH_RETENTION_DAYS} ngày để có thể khôi phục bất cứ lúc nào.`
              : 'Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc Role.'}
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-[16px] border border-[#E8E9EF] dark:border-slate-800 overflow-hidden shadow-2xs">
          {/* Desktop Table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-[#F8FAFB] dark:bg-slate-800/70 text-[#838899] dark:text-slate-400 font-bold uppercase tracking-wider border-b border-[#E8E9EF] dark:border-slate-800 text-[10.5px]">
                  <th className="py-3 px-4">ĐẦU VIỆC</th>
                  <th className="py-3 px-3 whitespace-nowrap">PHỤ TRÁCH</th>
                  <th className="py-3 px-3 whitespace-nowrap">TRẠNG THÁI</th>
                  <th className="py-3 px-3 whitespace-nowrap">NGƯỜI XÓA / THỜI GIAN</th>
                  <th className="py-3 px-3 whitespace-nowrap text-center">TỰ XÓA SAU</th>
                  <th className="py-3 px-4 whitespace-nowrap text-right">THAO TÁC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E9EF] dark:divide-slate-800/80">
                {filteredRecords.map((rec) => {
                  const snap = rec.taskSnapshot!;
                  const daysLeft = getDaysRemaining(rec);
                  const ms = snap.milestoneId
                    ? milestones.find((m) => m.id === snap.milestoneId)
                    : null;
                  const assigneeUser = snap.assigneeAccount
                    ? users.find(
                        (u) =>
                          u.account.toLowerCase() === snap.assigneeAccount.toLowerCase()
                      )
                    : undefined;
                  const assigneeRole = assigneeUser
                    ? getUserRoleInSpec(assigneeUser, snap.role)
                    : 'Member';
                  const deleterUser = users.find(
                    (u) => u.account.toLowerCase() === rec.deletedBy.toLowerCase()
                  );

                  return (
                    <tr
                      key={rec.id}
                      className="hover:bg-[#F8FAFB] dark:hover:bg-slate-800/40 transition"
                    >
                      <td className="py-3 px-4 max-w-[380px]">
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {snap.code && (
                              <span className="px-1.5 py-0.2 rounded bg-sky-50 dark:bg-sky-950/70 text-[#1890FF] dark:text-sky-300 border border-sky-200/80 dark:border-sky-800 font-mono text-[10px] font-bold">
                                {snap.code}
                              </span>
                            )}
                            <span className="px-1.5 py-0.2 rounded bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800 text-[10px] font-bold">
                              {snap.role}
                            </span>
                            {snap.weekNumber && (
                              <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-semibold">
                                Tuần {snap.weekNumber}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setPreviewRecord(rec)}
                            className="font-semibold text-[#1D202A] dark:text-slate-100 hover:text-[#1890FF] text-left leading-snug line-clamp-2 cursor-pointer"
                          >
                            <FormattedTaskTitle title={snap.title} />
                          </button>
                          <div className="flex items-center gap-1 text-[10.5px] text-[#838899] dark:text-slate-400">
                            {ms ? (
                              <>
                                <Flag className="w-3 h-3 text-indigo-400 shrink-0" />
                                <span className="truncate">{ms.title}</span>
                              </>
                            ) : (
                              <>
                                <FolderOpen className="w-3 h-3 text-slate-400 shrink-0" />
                                <span>Ngoài Milestone</span>
                              </>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {snap.assigneeAccount ? (
                          <div className="flex items-center gap-1.5">
                            <UserAvatar
                              user={assigneeUser}
                              account={snap.assigneeAccount}
                              size="xs"
                              shape="circle"
                            />
                            <span className={getUserRoleColorClass(assigneeRole)}>
                              {snap.assigneeAccount}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic text-[11px]">Chưa gán</span>
                        )}
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              snap.status === 'Done'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800'
                                : snap.status === 'In Progress'
                                ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950 dark:text-blue-300 dark:border-blue-800'
                                : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                            }`}
                          >
                            {snap.status}
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-slate-500">
                            {snap.completionPercentage || 0}%
                          </span>
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-semibold text-[#1D202A] dark:text-slate-200 text-[11.5px]">
                          {rec.deletedByName || deleterUser?.name || rec.deletedBy}{' '}
                          <span className="font-mono text-[10.5px] text-slate-400 font-normal">
                            (@{rec.deletedBy})
                          </span>
                        </div>
                        <div className="text-[10.5px] font-mono text-slate-400 flex items-center gap-1 mt-0.5">
                          <Clock className="w-3 h-3" />
                          <span>{formatDateTime(rec.deletedAt)}</span>
                        </div>
                      </td>

                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${
                            daysLeft <= 5
                              ? 'bg-rose-50 dark:bg-rose-950/70 text-rose-600 dark:text-rose-300 border-rose-200 dark:border-rose-800'
                              : daysLeft <= 10
                              ? 'bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          Còn {daysLeft} ngày
                        </span>
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setPreviewRecord(rec)}
                            className="p-1.5 rounded-[8px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition cursor-pointer"
                            title="Xem chi tiết bản lưu"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRestore(rec)}
                            className="px-2.5 py-1.5 rounded-[8px] bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px] font-bold transition inline-flex items-center gap-1 cursor-pointer active:scale-95"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Khôi phục</span>
                          </button>
                          {canPermanentlyDelete(rec) && (
                            <button
                              type="button"
                              onClick={() => handlePermanentDelete(rec)}
                              className="p-1.5 rounded-[8px] bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 transition cursor-pointer active:scale-95"
                              title="Xóa vĩnh viễn"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Card List */}
          <div className="md:hidden divide-y divide-[#E8E9EF] dark:divide-slate-800">
            {filteredRecords.map((rec) => {
              const snap = rec.taskSnapshot!;
              const daysLeft = getDaysRemaining(rec);
              return (
                <div key={`trash-mob-${rec.id}`} className="p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {snap.code && (
                          <span className="px-1.5 py-0.2 rounded bg-sky-50 dark:bg-sky-950/70 text-[#1890FF] font-mono text-[10px] font-bold">
                            {snap.code}
                          </span>
                        )}
                        <span className="px-1.5 py-0.2 rounded bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">
                          {snap.role}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPreviewRecord(rec)}
                        className="font-semibold text-xs text-[#1D202A] dark:text-slate-100 text-left leading-snug cursor-pointer"
                      >
                        <FormattedTaskTitle title={snap.title} />
                      </button>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                      Còn {daysLeft} ngày
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      Xóa bởi <strong>@{rec.deletedBy}</strong> • {formatDateTime(rec.deletedAt)}
                    </span>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setPreviewRecord(rec)}
                      className="px-2.5 py-1.5 rounded-[8px] bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold cursor-pointer"
                    >
                      Xem
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRestore(rec)}
                      className="px-3 py-1.5 rounded-[8px] bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Khôi phục</span>
                    </button>
                    {canPermanentlyDelete(rec) && (
                      <button
                        type="button"
                        onClick={() => handlePermanentDelete(rec)}
                        className="p-1.5 rounded-[8px] bg-rose-50 dark:bg-rose-950/60 text-rose-600 border border-rose-200 dark:border-rose-800 cursor-pointer"
                        title="Xóa vĩnh viễn"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Snapshot Preview Modal */}
      {previewRecord && previewRecord.taskSnapshot && (
        <Modal
          isOpen={!!previewRecord}
          onClose={() => setPreviewRecord(null)}
          size="2xl"
          eyebrow={
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-lg bg-rose-50 dark:bg-rose-950/80 text-rose-600 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-bold">
                Đang trong Thùng rác • Còn {getDaysRemaining(previewRecord)} ngày
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 text-xs font-semibold">
                {previewRecord.taskSnapshot.role}
              </span>
              {previewRecord.taskSnapshot.code && (
                <span className="px-2 py-0.5 rounded-lg bg-sky-50 dark:bg-sky-950/80 text-[#1890FF] font-mono text-xs font-bold">
                  {previewRecord.taskSnapshot.code}
                </span>
              )}
            </div>
          }
          title={
            <div className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 leading-snug pt-1">
              <FormattedTaskTitle title={previewRecord.taskSnapshot.title} />
            </div>
          }
          footer={
            <div className="flex items-center justify-between gap-2 flex-wrap">
              {canPermanentlyDelete(previewRecord) ? (
                <button
                  type="button"
                  onClick={() => handlePermanentDelete(previewRecord)}
                  className="px-3.5 min-h-[36px] py-1.5 text-[#FF4D4F] bg-[rgba(255,77,79,0.08)] hover:bg-[rgba(255,77,79,0.16)] border border-[rgba(255,77,79,0.28)] rounded-[8px] text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa vĩnh viễn</span>
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewRecord(null)}
                  className="saho-modal-btn-secondary"
                >
                  Đóng
                </button>
                <button
                  type="button"
                  onClick={() => handleRestore(previewRecord)}
                  className="min-h-[36px] py-1.5 px-4 bg-[#0AB185] hover:bg-[#088E6A] text-white text-xs font-semibold rounded-[8px] shadow-sm transition flex items-center gap-1.5 cursor-pointer active:scale-95"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Khôi phục đầu việc</span>
                </button>
              </div>
            </div>
          }
        >
          <div className="space-y-3.5 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="saho-modal-card border rounded-xl p-2.5">
                <span className="text-[10.5px] text-slate-400 block">Người phụ trách</span>
                <span className="font-bold text-slate-800 dark:text-slate-100 font-mono">
                  {previewRecord.taskSnapshot.assigneeAccount
                    ? `@${previewRecord.taskSnapshot.assigneeAccount}`
                    : 'Chưa gán'}
                </span>
              </div>
              <div className="saho-modal-card border rounded-xl p-2.5">
                <span className="text-[10.5px] text-slate-400 block">Trạng thái & Tiến độ</span>
                <span className="font-bold text-indigo-600 dark:text-indigo-400">
                  {previewRecord.taskSnapshot.status} ({previewRecord.taskSnapshot.completionPercentage || 0}%)
                </span>
              </div>
              <div className="saho-modal-card border rounded-xl p-2.5">
                <span className="text-[10.5px] text-slate-400 block">Effort</span>
                <span className="font-bold font-mono text-emerald-600 dark:text-emerald-400">
                  {previewRecord.taskSnapshot.actualEffort || 0}h / {previewRecord.taskSnapshot.estimatedEffort || 0}h
                </span>
              </div>
              <div className="saho-modal-card border rounded-xl p-2.5">
                <span className="text-[10.5px] text-slate-400 block">Người xóa</span>
                <span className="font-bold text-rose-600 dark:text-rose-400 font-mono">
                  @{previewRecord.deletedBy}
                </span>
              </div>
            </div>

            <div className="saho-modal-card border rounded-xl p-3.5 space-y-2">
              <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <FileText className="w-3.5 h-3.5 text-indigo-500" />
                <span>Mô tả chi tiết</span>
              </div>
              {previewRecord.taskSnapshot.description ? (
                <div className="bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 rounded-lg p-3">
                  <RichDescriptionViewer content={previewRecord.taskSnapshot.description} />
                </div>
              ) : (
                <p className="text-slate-400 italic">Không có mô tả.</p>
              )}
            </div>

            {previewRecord.taskSnapshot.notes && (
              <div className="saho-modal-card border rounded-xl p-3.5 space-y-1.5">
                <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                  <MessageSquare className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Ghi chú & Trao đổi đã lưu</span>
                </div>
                <pre className="whitespace-pre-wrap font-sans text-xs text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 rounded-lg p-3 max-h-40 overflow-y-auto custom-scrollbar">
                  {previewRecord.taskSnapshot.notes}
                </pre>
              </div>
            )}

            <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono">
              <Calendar className="w-3.5 h-3.5" />
              <span>Đã chuyển vào thùng rác lúc {formatDateTime(previewRecord.deletedAt)}</span>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};

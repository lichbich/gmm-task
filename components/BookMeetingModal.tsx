'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  CalendarPlus,
  MapPin,
  Plus,
  Users,
  Video,
  X,
  RotateCcw,
  Loader2,
  Check,
  AlertTriangle,
  FileText,
} from 'lucide-react';
import { Modal } from './common/Modal';
import { DatePicker } from './common/DatePicker';
import { TimePicker } from './common/TimePicker';
import { Dropdown, DropdownOption } from './common/Dropdown';
import { SahoRadio, SahoStatusTag } from './common/SahoControls';
import { UserAvatar } from './common/UserAvatar';
import {
  MeetingRecurrence,
  MeetingRoomKind,
  MeetingRoomRecord,
  MeetingScheduleRecord,
} from '../types/meeting';
import { User, RoleItem, isUserDisabled, isRoleMatched } from '../types/task';
import type { CreateMeetingScheduleInput } from '../context/MeetingContext';

interface BookMeetingModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialDateStr: string; // YYYY-MM-DD
  editingSchedule?: MeetingScheduleRecord | null;
  rooms: MeetingRoomRecord[];
  users: User[];
  roles: RoleItem[];
  currentUser: User | null;
  onCreateRoom: (input: {
    title: string;
    kind: MeetingRoomKind;
    roleCode?: string;
    description?: string;
  }) => Promise<MeetingRoomRecord | null>;
  onSave: (
    input: CreateMeetingScheduleInput,
    editingId?: string
  ) => Promise<boolean>;
}

function addOneHour(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return '10:00';
  const nextH = Math.min(23, h + 1);
  const nextM = h >= 23 ? 45 : m;
  return `${String(nextH).padStart(2, '0')}:${String(nextM).padStart(2, '0')}`;
}

function getDefaultStartEndTimes(): { start: string; end: string } {
  const now = new Date();
  let h = now.getHours();
  let m = Math.ceil((now.getMinutes() + 1) / 15) * 15;
  if (m >= 60) {
    m = 0;
    h = (h + 1) % 24;
  }
  if (h < 8 || h >= 22) {
    return { start: '09:00', end: '10:00' };
  }
  const start = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return { start, end: addOneHour(start) };
}

export const BookMeetingModal: React.FC<BookMeetingModalProps> = ({
  isOpen,
  onClose,
  initialDateStr,
  editingSchedule,
  rooms,
  users,
  roles,
  currentUser,
  onCreateRoom,
  onSave,
}) => {
  const [topic, setTopic] = useState('');
  const [date, setDate] = useState(initialDateStr);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [recurrence, setRecurrence] = useState<MeetingRecurrence>('one-time');
  const [roomId, setRoomId] = useState('');
  const [description, setDescription] = useState('');
  const [invitedAccounts, setInvitedAccounts] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Inline quick room creation right inside "Where"
  const [isQuickCreateRoomOpen, setIsQuickCreateRoomOpen] = useState(false);
  const [quickRoomTitle, setQuickRoomTitle] = useState('');
  const [quickRoomKind, setQuickRoomKind] = useState<MeetingRoomKind>('urgent');
  const [isCreatingQuickRoom, setIsCreatingQuickRoom] = useState(false);

  const resetForm = () => {
    setFormError(null);
    setIsQuickCreateRoomOpen(false);
    setQuickRoomTitle('');
    setQuickRoomKind('urgent');

    if (editingSchedule) {
      setTopic(editingSchedule.topic || '');
      setDate(editingSchedule.date || initialDateStr);
      setStartTime(editingSchedule.startTime || '09:00');
      setEndTime(editingSchedule.endTime || '10:00');
      setRecurrence(editingSchedule.recurrence || 'one-time');
      setRoomId(editingSchedule.roomId || rooms[0]?.id || '');
      setDescription(editingSchedule.description || '');
      setInvitedAccounts(editingSchedule.invitedAccounts || []);
    } else {
      const defaults = getDefaultStartEndTimes();
      setTopic('');
      setDate(initialDateStr);
      setStartTime(defaults.start);
      setEndTime(defaults.end);
      setRecurrence('one-time');
      setRoomId(rooms[0]?.id || '');
      setDescription('');
      setInvitedAccounts(currentUser?.account ? [currentUser.account] : []);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    resetForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editingSchedule?.id, initialDateStr]);

  const usersByAccount = useMemo(() => {
    const map = new Map<string, User>();
    users.forEach((u) => {
      if (u?.account) map.set(u.account.toLowerCase(), u);
    });
    return map;
  }, [users]);

  const roomOptions: DropdownOption<string>[] = useMemo(() => {
    return rooms.map((r) => {
      const pCount = Object.values(r.participants || {}).filter(
        (p) => Boolean(p && p.peerId && p.account)
      ).length;
      const subLabel =
        r.kind === 'all-hands'
          ? 'Toàn team'
          : r.kind === 'urgent'
          ? 'Họp khẩn cấp'
          : r.kind === 'transfer'
          ? 'Họp transfer'
          : r.roleCode
          ? `Team ${r.roleCode}`
          : 'Phòng theo team';
      const icon =
        r.kind === 'all-hands' ? (
          <Users className="w-3.5 h-3.5 text-[#1890FF]" />
        ) : r.kind === 'urgent' ? (
          <AlertTriangle className="w-3.5 h-3.5 text-[#FF4D4F]" />
        ) : r.kind === 'transfer' ? (
          <FileText className="w-3.5 h-3.5 text-[#D46B08]" />
        ) : (
          <Video className="w-3.5 h-3.5 text-[#1890FF]" />
        );
      return {
        value: r.id,
        label: r.title,
        subLabel,
        icon,
        badge:
          pCount > 0 ? (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[rgba(10,177,133,0.14)] text-[#0AB185] text-[10px] font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185]" />
              {pCount}
            </span>
          ) : undefined,
      };
    });
  }, [rooms]);

  const invitedLowerSet = useMemo(
    () => new Set(invitedAccounts.map((a) => a.toLowerCase())),
    [invitedAccounts]
  );

  // Invite Members searchable dropdown: team bulk-add options + individual users
  const memberInviteOptions: DropdownOption<string>[] = useMemo(() => {
    const opts: DropdownOption<string>[] = [];

    // 1. Add entire team/role shortcuts (only roles that still have uninvited members)
    const activeUsers = users.filter((u) => u && u.account && !isUserDisabled(u));
    const allUninvited = activeUsers.filter((u) => !invitedLowerSet.has(u.account.toLowerCase()));
    if (allUninvited.length > 1) {
      opts.push({
        value: '__team__:ALL',
        label: 'Mời toàn bộ thành viên',
        subLabel: `Thêm ${allUninvited.length} thành viên chưa mời`,
        icon: <Users className="w-3.5 h-3.5 text-[#1890FF]" />,
        badge: (
          <SahoStatusTag variant="info" shape="tag" size="sm">
            Tất cả
          </SahoStatusTag>
        ),
      });
    }

    roles.forEach((role) => {
      const code = role.code;
      const roleUninvited = activeUsers.filter((u) => {
        if (invitedLowerSet.has(u.account.toLowerCase())) return false;
        const specs = u.specializations || [];
        return specs.some((s) => isRoleMatched(s, code, roles));
      });
      if (roleUninvited.length > 0) {
        opts.push({
          value: `__team__:${code}`,
          label: `Mời cả team ${code}`,
          subLabel: `${role.name} · +${roleUninvited.length} thành viên`,
          icon: <Users className="w-3.5 h-3.5 text-[#0AB185]" />,
          badge: (
            <SahoStatusTag variant="success" shape="tag" size="sm">
              Team
            </SahoStatusTag>
          ),
        });
      }
    });

    // 2. Individual members not yet invited
    activeUsers
      .filter((u) => !invitedLowerSet.has(u.account.toLowerCase()))
      .sort((a, b) => (a.name || a.account).localeCompare(b.name || b.account, 'vi'))
      .forEach((u) => {
        const roleLabel =
          u.specializations && u.specializations.length > 0
            ? u.specializations.join(', ')
            : u.role || '';
        opts.push({
          value: u.account,
          label: u.name || u.account,
          subLabel: `@${u.account}${roleLabel ? ` · ${roleLabel}` : ''}`,
          icon: <UserAvatar user={u} account={u.account} size="xs" shape="circle" />,
        });
      });

    return opts;
  }, [users, roles, invitedLowerSet]);

  const handleAddInviteSelection = (val: string) => {
    if (!val) return;
    if (val === '__team__:ALL') {
      const activeAccs = users
        .filter((u) => u && u.account && !isUserDisabled(u))
        .map((u) => u.account);
      setInvitedAccounts((prev) => Array.from(new Set([...prev, ...activeAccs])));
      return;
    }
    if (val.startsWith('__team__:')) {
      const code = val.slice('__team__:'.length);
      const teamAccs = users
        .filter((u) => {
          if (!u?.account || isUserDisabled(u)) return false;
          const specs = u.specializations || [];
          return specs.some((s) => isRoleMatched(s, code, roles));
        })
        .map((u) => u.account);
      setInvitedAccounts((prev) => Array.from(new Set([...prev, ...teamAccs])));
      return;
    }
    setInvitedAccounts((prev) =>
      prev.some((a) => a.toLowerCase() === val.toLowerCase()) ? prev : [...prev, val]
    );
  };

  const handleRemoveInvited = (account: string) => {
    setInvitedAccounts((prev) => prev.filter((a) => a.toLowerCase() !== account.toLowerCase()));
  };

  const handleStartTimeChange = (nextStart: string) => {
    setStartTime(nextStart);
    if (endTime <= nextStart) {
      setEndTime(addOneHour(nextStart));
    }
  };

  const handleQuickCreateRoom = async () => {
    const clean = quickRoomTitle.trim();
    if (!clean || isCreatingQuickRoom) return;
    setIsCreatingQuickRoom(true);
    try {
      const created = await onCreateRoom({
        title: clean,
        kind: quickRoomKind,
      });
      if (created) {
        setRoomId(created.id);
        setQuickRoomTitle('');
        setIsQuickCreateRoomOpen(false);
      }
    } finally {
      setIsCreatingQuickRoom(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const cleanTopic = topic.trim();
    if (!cleanTopic) {
      setFormError('Vui lòng nhập chủ đề cuộc họp.');
      return;
    }
    if (!date) {
      setFormError('Vui lòng chọn ngày họp.');
      return;
    }
    if (endTime <= startTime) {
      setFormError('Giờ kết thúc phải lớn hơn giờ bắt đầu.');
      return;
    }
    if (!roomId) {
      setFormError('Vui lòng chọn phòng họp hoặc tạo phòng mới.');
      return;
    }

    const selectedRoom = rooms.find((r) => r.id === roomId);
    setFormError(null);
    setIsSubmitting(true);
    try {
      const ok = await onSave(
        {
          topic: cleanTopic,
          date,
          startTime,
          endTime,
          recurrence,
          roomId,
          roomTitle: selectedRoom?.title || editingSchedule?.roomTitle || roomId,
          description: description.trim(),
          invitedAccounts,
        },
        editingSchedule?.id
      );
      if (ok) {
        onClose();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={editingSchedule ? 'Chỉnh sửa lịch họp' : 'Book meeting'}
      icon={<CalendarPlus className="w-4 h-4 text-[#1890FF]" />}
      size="xl"
      headerExtra={
        <button
          type="button"
          onClick={resetForm}
          className="h-7 px-2 rounded-[6px] text-[11.5px] font-medium text-[#838899] hover:text-[#1890FF] hover:bg-[rgba(24,144,255,0.08)] inline-flex items-center gap-1 transition cursor-pointer"
          title="Khôi phục form về mặc định"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Đặt lại</span>
        </button>
      }
      footer={
        <button
          type="submit"
          form="saho-book-meeting-form"
          disabled={isSubmitting || !topic.trim() || !roomId}
          className="w-full h-10 rounded-[10px] bg-[#1890FF] hover:bg-[#40A9FF] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition cursor-pointer active:scale-[0.99]"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Đang lưu lịch...</span>
            </>
          ) : (
            <span>{editingSchedule ? 'Lưu thay đổi' : 'Book meeting'}</span>
          )}
        </button>
      }
    >
      <form id="saho-book-meeting-form" onSubmit={handleSubmit} className="space-y-4">
        {formError && (
          <div className="p-2.5 rounded-[8px] bg-[rgba(255,77,79,0.08)] border border-[#FF4D4F]/30 text-[12px] text-[#FF4D4F] font-medium">
            {formError}
          </div>
        )}

        {/* 1. Topic */}
        <div className="space-y-1.5">
          <label className="block text-[12px] font-semibold text-[#1D202A] dark:text-slate-200">
            Chủ đề <span className="text-[#FF4D4F]">*</span>
          </label>
          <input
            type="text"
            value={topic}
            onChange={(e) => {
              setTopic(e.target.value);
              if (formError) setFormError(null);
            }}
            placeholder="VD: Review thiết kế UI, Đồng bộ kế hoạch tuần..."
            autoFocus
            className="w-full h-10 px-3 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800/80 text-[13px] text-[#1D202A] dark:text-slate-100 placeholder:text-[#A2A6B4] focus:bg-white dark:focus:bg-slate-900 focus:border-[#1890FF] focus:ring-2 focus:ring-[#1890FF]/15 outline-none transition"
          />
        </div>

        {/* 2. Date | Start | End + Recurrence radio row */}
        <div className="space-y-3">
          <div className="grid grid-cols-12 gap-3">
            <div className="col-span-12 sm:col-span-6 space-y-1.5">
              <label className="block text-[12px] font-semibold text-[#1D202A] dark:text-slate-200">
                Ngày họp
              </label>
              <DatePicker
                value={date}
                onChange={setDate}
                clearable={false}
                placeholder="Chọn ngày..."
                size="md"
                buttonClassName="h-10 rounded-[8px] border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800/80"
              />
            </div>

            <div className="col-span-6 sm:col-span-3 space-y-1.5">
              <label className="block text-[12px] font-semibold text-[#1D202A] dark:text-slate-200">
                Bắt đầu
              </label>
              <TimePicker
                value={startTime}
                onChange={handleStartTimeChange}
                quickPresets={['09:00', '14:00', '20:00']}
              />
            </div>

            <div className="col-span-6 sm:col-span-3 space-y-1.5">
              <label className="block text-[12px] font-semibold text-[#1D202A] dark:text-slate-200">
                Kết thúc
              </label>
              <TimePicker
                value={endTime}
                onChange={setEndTime}
                referenceStartTime={startTime}
                align="right"
              />
            </div>
          </div>

          {/* Recurrence Radios (Figma SahoRadio) */}
          <div className="flex items-center flex-wrap gap-x-5 gap-y-2 pt-0.5">
            <SahoRadio
              checked={recurrence === 'one-time'}
              onChange={() => setRecurrence('one-time')}
              label="Một lần"
            />
            <SahoRadio
              checked={recurrence === 'weekly'}
              onChange={() => setRecurrence('weekly')}
              label="Hàng tuần"
            />
            <SahoRadio
              checked={recurrence === 'monthly'}
              onChange={() => setRecurrence('monthly')}
              label="Hàng tháng"
            />
          </div>
        </div>

        {/* 3. Where (Searchable Room Dropdown + Quick Create Room button) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-[12px] font-semibold text-[#1D202A] dark:text-slate-200">
              Phòng họp <span className="text-[#FF4D4F]">*</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <Dropdown
                value={roomId}
                onChange={(val) => {
                  setRoomId(val);
                  if (formError) setFormError(null);
                }}
                options={roomOptions}
                searchable
                placeholder="Tìm & chọn phòng họp có sẵn..."
                icon={<MapPin className="w-3.5 h-3.5 text-[#1890FF]" />}
                buttonClassName="h-10 rounded-[8px] border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800/80"
              />
            </div>
            <button
              type="button"
              onClick={() => setIsQuickCreateRoomOpen((prev) => !prev)}
              className={`h-10 px-3 rounded-[8px] border text-[12px] font-semibold inline-flex items-center gap-1 shrink-0 transition cursor-pointer ${
                isQuickCreateRoomOpen
                  ? 'bg-[#1890FF] border-[#1890FF] text-white'
                  : 'bg-[rgba(24,144,255,0.08)] hover:bg-[rgba(24,144,255,0.16)] border-[#1890FF]/30 text-[#1890FF]'
              }`}
              title="Tạo phòng họp mới ngay tại đây"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Tạo phòng</span>
            </button>
          </div>

          {/* Inline Quick Room Creation Card */}
          {isQuickCreateRoomOpen && (
            <div className="p-3 rounded-[10px] bg-[rgba(24,144,255,0.05)] dark:bg-sky-950/25 border border-[#1890FF]/25 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-bold text-[#1890FF]">
                  Tạo nhanh phòng họp mới
                </span>
                <button
                  type="button"
                  onClick={() => setIsQuickCreateRoomOpen(false)}
                  className="text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-12 gap-2">
                <input
                  type="text"
                  value={quickRoomTitle}
                  onChange={(e) => setQuickRoomTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleQuickCreateRoom();
                    }
                  }}
                  placeholder="Nhập tên phòng mới..."
                  className="col-span-7 h-9 px-2.5 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 text-[12.5px] text-[#1D202A] dark:text-slate-100 focus:border-[#1890FF] outline-none"
                />
                <div className="col-span-5">
                  <Dropdown
                    value={quickRoomKind}
                    onChange={(val) => setQuickRoomKind(val as MeetingRoomKind)}
                    size="sm"
                    options={[
                      { value: 'urgent', label: 'Khẩn cấp' },
                      { value: 'transfer', label: 'Transfer' },
                      { value: 'team', label: 'Theo Team' },
                    ]}
                    buttonClassName="h-9 rounded-[8px] bg-white dark:bg-slate-900"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsQuickCreateRoomOpen(false)}
                  className="h-8 px-2.5 rounded-[7px] text-[12px] font-medium text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleQuickCreateRoom}
                  disabled={!quickRoomTitle.trim() || isCreatingQuickRoom}
                  className="h-8 px-3 rounded-[7px] bg-[#1890FF] hover:bg-[#40A9FF] disabled:opacity-50 text-white text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                >
                  {isCreatingQuickRoom ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Tạo &amp; chọn phòng</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 4. Description */}
        <div className="space-y-1.5">
          <label className="block text-[12px] font-semibold text-[#1D202A] dark:text-slate-200">
            Mô tả
          </label>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Thêm nội dung trao đổi, agenda hoặc link tài liệu..."
            className="w-full px-3 py-2.5 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800/80 text-[13px] text-[#1D202A] dark:text-slate-100 placeholder:text-[#A2A6B4] focus:bg-white dark:focus:bg-slate-900 focus:border-[#1890FF] focus:ring-2 focus:ring-[#1890FF]/15 outline-none resize-none transition"
          />
        </div>

        {/* 5. Invite Members */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-[12px] font-semibold text-[#1D202A] dark:text-slate-200">
              Mời thành viên{' '}
              {invitedAccounts.length > 0 && (
                <span className="text-[#838899] font-normal">({invitedAccounts.length})</span>
              )}
            </label>
            {invitedAccounts.length > 1 && (
              <button
                type="button"
                onClick={() => setInvitedAccounts([])}
                className="text-[11px] font-medium text-[#838899] hover:text-[#FF4D4F] transition cursor-pointer"
              >
                Xóa tất cả
              </button>
            )}
          </div>

          <Dropdown
            value=""
            onChange={handleAddInviteSelection}
            options={memberInviteOptions}
            searchable
            placeholder="Tìm thành viên hoặc thêm cả team..."
            icon={<Users className="w-3.5 h-3.5 text-[#838899]" />}
            buttonClassName="h-10 rounded-[8px] border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800/80"
          />

          {invitedAccounts.length > 0 && (
            <div className="space-y-1.5 max-h-[172px] overflow-y-auto pr-0.5 pt-0.5 custom-scrollbar">
              {invitedAccounts.map((acc) => {
                const userObj = usersByAccount.get(acc.toLowerCase());
                const displayName = userObj?.name || acc;
                const roleLabel =
                  userObj?.specializations && userObj.specializations.length > 0
                    ? userObj.specializations.join(', ')
                    : userObj?.role || '';

                return (
                  <div
                    key={acc}
                    className="group flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-[10px] hover:bg-[#F8FAFB] dark:hover:bg-slate-800/70 transition"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <UserAvatar
                        user={userObj}
                        account={acc}
                        size="sm"
                        shape="circle"
                      />
                      <div className="min-w-0 leading-tight">
                        <div className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                          {displayName}
                        </div>
                        <div className="text-[11.5px] text-[#1890FF] dark:text-sky-400 truncate flex items-center gap-1.5">
                          <span className="font-mono">@{acc}</span>
                          {roleLabel && (
                            <span className="text-[#838899] font-sans">· {roleLabel}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleRemoveInvited(acc)}
                      title={`Bỏ mời ${displayName}`}
                      className="w-6 h-6 rounded-[6px] text-[#838899] hover:text-[#FF4D4F] hover:bg-[rgba(255,77,79,0.10)] flex items-center justify-center shrink-0 transition cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
};

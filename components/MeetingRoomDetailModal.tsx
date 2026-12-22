'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Video,
  FileText,
  User as UserIcon,
  Calendar,
  Clock,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Pencil,
  Trash2,
  Copy,
  Check,
  Lock,
} from 'lucide-react';
import { Modal } from './common/Modal';
import { UserAvatar } from './common/UserAvatar';
import {
  MeetingRoomRecord,
  MeetingScheduleRecord,
  doesScheduleOccurOnDate,
  canUserSeeMeetingSchedule,
} from '../types/meeting';
import { User } from '../types/task';

interface MeetingRoomDetailModalProps {
  room: MeetingRoomRecord | null;
  onClose: () => void;
  schedules: MeetingScheduleRecord[];
  users: User[];
  currentUserAccount?: string;
  initialDate?: Date;
  canEdit: boolean;
  canDelete: boolean;
  copiedRoomId: string | null;
  onEdit: (room: MeetingRoomRecord) => void;
  onDelete: (room: MeetingRoomRecord) => void;
  onCopyLink: (roomId: string) => void;
  onJoinRoom: (room: MeetingRoomRecord) => void;
  onSelectSchedule?: (schedule: MeetingScheduleRecord) => void;
}

const TIMELINE_START_HOUR = 7;
const TIMELINE_END_HOUR = 23;
const HOUR_HEIGHT_PX = 52;
const VI_SHORT_WEEKDAYS = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];

function timeToMinutes(hhmm: string): number {
  const [h, m] = (hhmm || '09:00').split(':').map(Number);
  return (Number.isNaN(h) ? 9 : h) * 60 + (Number.isNaN(m) ? 0 : m);
}

function formatDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function formatFullDateTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const MeetingRoomDetailModal: React.FC<MeetingRoomDetailModalProps> = ({
  room,
  onClose,
  schedules,
  users,
  currentUserAccount,
  initialDate,
  canEdit,
  canDelete,
  copiedRoomId,
  onEdit,
  onDelete,
  onCopyLink,
  onJoinRoom,
  onSelectSchedule,
}) => {
  const [viewDate, setViewDate] = useState<Date>(() => initialDate || new Date());
  const [showMobileTimeline, setShowMobileTimeline] = useState(false);
  const timelineScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!room) return;
    setViewDate(initialDate || new Date());
    setShowMobileTimeline(false);
  }, [room?.id, initialDate]);

  const usersByAccount = useMemo(() => {
    const map = new Map<string, User>();
    users.forEach((u) => {
      if (u?.account) map.set(u.account.toLowerCase(), u);
    });
    return map;
  }, [users]);

  const roomDaySchedules = useMemo(() => {
    if (!room) return [];
    return schedules
      .filter((sc) => sc.roomId === room.id && doesScheduleOccurOnDate(sc, viewDate))
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  }, [room, schedules, viewDate]);

  // Auto-scroll timeline to first booking on this date, or current time if today
  useEffect(() => {
    if (!room) return;
    requestAnimationFrame(() => {
      const el = timelineScrollRef.current;
      if (!el) return;
      const now = new Date();
      const targetMins =
        roomDaySchedules.length > 0
          ? timeToMinutes(roomDaySchedules[0].startTime)
          : formatDateStr(now) === formatDateStr(viewDate)
          ? now.getHours() * 60 + now.getMinutes()
          : 9 * 60;
      const offsetHours = Math.max(0, targetMins / 60 - TIMELINE_START_HOUR - 1.2);
      el.scrollTo({ top: offsetHours * HOUR_HEIGHT_PX, behavior: 'smooth' });
    });
  }, [room?.id, viewDate, roomDaySchedules]);

  if (!room) return null;

  const creatorAccount = room.createdByAccount || '';
  const creatorUser = creatorAccount ? usersByAccount.get(creatorAccount.toLowerCase()) : undefined;
  const creatorName = room.createdByName || creatorUser?.name || creatorAccount || 'Hệ thống';

  const handleShiftDate = (deltaDays: number) => {
    setViewDate(
      (prev) => new Date(prev.getFullYear(), prev.getMonth(), prev.getDate() + deltaDays)
    );
  };

  const timelineHours = Array.from(
    { length: TIMELINE_END_HOUR - TIMELINE_START_HOUR + 1 },
    (_, i) => TIMELINE_START_HOUR + i
  );
  const totalTimelineHeight = (TIMELINE_END_HOUR - TIMELINE_START_HOUR + 1) * HOUR_HEIGHT_PX;

  const getBlockTopAndHeight = (sTime: string, eTime: string) => {
    const startMin = timeToMinutes(sTime);
    const endMin = Math.max(startMin + 15, timeToMinutes(eTime));
    const minOrigin = TIMELINE_START_HOUR * 60;
    const topPx = Math.max(0, ((startMin - minOrigin) / 60) * HOUR_HEIGHT_PX);
    const heightPx = Math.max(26, ((endMin - startMin) / 60) * HOUR_HEIGHT_PX);
    return { topPx, heightPx };
  };

  const nowDate = new Date();
  const isViewingToday = formatDateStr(nowDate) === formatDateStr(viewDate);
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  const nowLineTopPx =
    nowMinutes >= TIMELINE_START_HOUR * 60 && nowMinutes <= (TIMELINE_END_HOUR + 1) * 60
      ? ((nowMinutes - TIMELINE_START_HOUR * 60) / 60) * HOUR_HEIGHT_PX
      : null;

  return (
    <Modal
      isOpen={Boolean(room)}
      onClose={onClose}
      title="Chi tiết phòng họp"
      size="4xl"
      noBodyPadding
    >
      <div className="flex flex-col lg:flex-row bg-white dark:bg-[#202124] lg:min-h-[440px]">
        {/* LEFT COLUMN: Clean 4-field Room Info (matching Chi tiết lịch họp icon-rail style) */}
        <div className="flex-1 min-w-0 p-4 sm:p-6 flex flex-col justify-between gap-5">
          <div className="space-y-3.5">
            {/* 1. Tên phòng */}
            <div className="flex items-center gap-3">
              <div
                className="w-6 flex items-center justify-center text-[#838899] shrink-0"
                title="Tên phòng họp"
              >
                <Video className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0 min-h-[40px] px-3.5 py-2 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] text-[14px] font-semibold text-[#1D202A] dark:text-slate-100 flex items-center justify-between gap-2">
                <span className="truncate">{room.title}</span>
                {room.isPrivate && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[rgba(245,158,11,0.14)] text-[#B45309] dark:text-amber-300 text-[11px] font-semibold shrink-0">
                    <Lock className="w-3 h-3" />
                    <span>Riêng tư{room.allowedAccounts?.length ? ` · ${room.allowedAccounts.length}` : ''}</span>
                  </span>
                )}
              </div>
            </div>

            {/* 2. Mô tả phòng */}
            <div className="flex items-start gap-3">
              <div
                className="w-6 h-10 flex items-center justify-center text-[#838899] shrink-0"
                title="Mô tả phòng"
              >
                <FileText className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0 min-h-[116px] max-h-[200px] overflow-y-auto px-3.5 py-2.5 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] text-[13px] text-[#1D202A] dark:text-slate-200 leading-relaxed whitespace-pre-line custom-scrollbar">
                {room.description?.trim() ? (
                  room.description
                ) : (
                  <span className="text-[#838899] italic">Chưa có mô tả phòng họp.</span>
                )}
              </div>
            </div>

            {/* 3. Người tạo */}
            <div className="flex items-center gap-3">
              <div
                className="w-6 flex items-center justify-center text-[#838899] shrink-0"
                title="Người tạo"
              >
                <UserIcon className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {creatorAccount && (
                    <UserAvatar
                      user={creatorUser}
                      account={creatorAccount}
                      size="xs"
                      shape="circle"
                    />
                  )}
                  <span className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                    {creatorName}
                  </span>
                  {creatorAccount && (
                    <span className="text-[11.5px] font-mono text-[#838899] shrink-0">
                      @{creatorAccount}
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-[#838899] shrink-0">Người tạo</span>
              </div>
            </div>

            {/* 4. Ngày tạo */}
            <div className="flex items-center gap-3">
              <div
                className="w-6 flex items-center justify-center text-[#838899] shrink-0"
                title="Ngày tạo"
              >
                <Calendar className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0 min-h-[40px] px-3.5 py-2 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-100 font-mono tabular-nums">
                  {room.createdAt ? formatFullDateTime(room.createdAt) : 'Phòng mặc định'}
                </span>
                <span className="text-[11px] text-[#838899] shrink-0">Ngày tạo</span>
              </div>
            </div>
          </div>

          {/* Bottom Action Row (crisp single-line buttons on both mobile & desktop) */}
          <div className="flex items-center justify-between gap-2 pt-3 border-t border-[#F0F1F5] dark:border-[#2e3033]">
            <div className="flex items-center gap-1.5">
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEdit(room);
                  }}
                  title="Sửa thông tin phòng"
                  className="h-9 px-2.5 sm:px-3 rounded-[8px] text-[#1890FF] hover:bg-[rgba(24,144,255,0.10)] text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" />
                  <span>Sửa</span>
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onDelete(room);
                  }}
                  title="Xóa phòng họp"
                  className="w-9 sm:w-auto sm:px-3 h-9 rounded-[8px] text-[#FF4D4F] hover:bg-[rgba(255,77,79,0.10)] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Xóa phòng</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onCopyLink(room.id)}
                className="h-9 px-3 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#292a2d] hover:border-[#1890FF] hover:text-[#1890FF] text-[#1D202A] dark:text-slate-200 text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition cursor-pointer"
              >
                {copiedRoomId === room.id ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#0AB185] shrink-0" />
                    <span className="text-[#0AB185]">Đã chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span>Copy link</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onJoinRoom(room);
                }}
                className="h-9 px-4 rounded-[8px] bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition cursor-pointer active:scale-[0.98]"
              >
                <Video className="w-3.5 h-3.5 shrink-0" />
                <span>Vào phòng</span>
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Room Booking Timeline (shows when THIS room is booked on any date) */}
        <div className="w-full lg:w-[276px] xl:w-[292px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] flex flex-col">
          {/* Mobile Collapsible Bar */}
          <button
            type="button"
            onClick={() => setShowMobileTimeline((prev) => !prev)}
            className="lg:hidden w-full px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer"
          >
            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100">
              <Clock className="w-4 h-4 text-[#1890FF]" />
              <span>
                Lịch phòng ngày {viewDate.getDate()}/{viewDate.getMonth() + 1} (
                {roomDaySchedules.length > 0
                  ? `${roomDaySchedules.length} lịch đã đặt`
                  : 'Trống cả ngày'}
                )
              </span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-[#838899] transition-transform duration-200 ${
                showMobileTimeline ? 'rotate-180 text-[#1890FF]' : ''
              }`}
            />
          </button>

          <div
            className={`${
              showMobileTimeline ? 'flex' : 'hidden'
            } lg:flex flex-col flex-1 min-h-0`}
          >
            {/* Timeline Day Header */}
            <div className="px-4 py-3 border-b border-[#E8E9EF] dark:border-[#323438] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-medium text-[#838899] leading-tight">
                    {VI_SHORT_WEEKDAYS[viewDate.getDay()]} · Tháng {viewDate.getMonth() + 1}
                  </div>
                  <div className="text-[20px] font-bold text-[#1890FF] leading-tight tabular-nums">
                    {viewDate.getDate()}
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  {!isViewingToday && (
                    <button
                      type="button"
                      onClick={() => setViewDate(new Date())}
                      className="h-7 px-2 rounded-[6px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#202124] hover:border-[#1890FF] hover:text-[#1890FF] text-[10.5px] font-semibold text-[#838899] transition cursor-pointer"
                    >
                      Hôm nay
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleShiftDate(-1)}
                    title="Ngày trước"
                    className="w-7 h-7 rounded-[6px] hover:bg-[#E8E9EF]/70 dark:hover:bg-[#323438] text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 flex items-center justify-center transition cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShiftDate(1)}
                    title="Ngày sau"
                    className="w-7 h-7 rounded-[6px] hover:bg-[#E8E9EF]/70 dark:hover:bg-[#323438] text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 flex items-center justify-center transition cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Room Availability Status Pill */}
              <div className="flex items-center gap-1.5 text-[11px]">
                {roomDaySchedules.length > 0 ? (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[rgba(24,144,255,0.12)] text-[#1890FF] font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#1890FF]" />
                    <span>Đã đặt {roomDaySchedules.length} khung giờ</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[rgba(10,177,133,0.12)] text-[#088E6A] dark:text-emerald-300 font-semibold">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185]" />
                    <span>Phòng trống cả ngày</span>
                  </span>
                )}
              </div>
            </div>

            {/* Hourly Schedule Grid */}
            <div
              ref={timelineScrollRef}
              className="flex-1 max-h-[300px] lg:max-h-[390px] overflow-y-auto px-2 py-2 custom-scrollbar"
            >
              <div className="relative flex" style={{ height: totalTimelineHeight }}>
                {/* Hour Labels Column */}
                <div className="w-10 shrink-0 relative select-none">
                  {timelineHours.map((h, idx) => (
                    <div
                      key={h}
                      style={{ top: idx * HOUR_HEIGHT_PX - 6 }}
                      className="absolute right-2 text-[10.5px] font-mono text-[#838899] tabular-nums"
                    >
                      {String(h).padStart(2, '0')}
                    </div>
                  ))}
                </div>

                {/* Slots & Room Bookings Track */}
                <div className="flex-1 relative">
                  {timelineHours.map((h, idx) => (
                    <div
                      key={h}
                      style={{ top: idx * HOUR_HEIGHT_PX, height: HOUR_HEIGHT_PX }}
                      className="absolute inset-x-0 border-t border-[#E8E9EF]/80 dark:border-[#2e3033]"
                    />
                  ))}

                  {/* Current Time Red Line */}
                  {isViewingToday && nowLineTopPx !== null && (
                    <div
                      style={{ top: nowLineTopPx }}
                      className="absolute inset-x-0 z-20 pointer-events-none flex items-center"
                    >
                      <span className="w-2 h-2 rounded-full bg-[#FF4D4F] -ml-1 shrink-0" />
                      <span className="flex-1 h-[1.5px] bg-[#FF4D4F]" />
                    </div>
                  )}

                  {/* Booked Slots in THIS Room */}
                  {roomDaySchedules.map((sc) => {
                    const { topPx, heightPx } = getBlockTopAndHeight(sc.startTime, sc.endTime);
                    const canSeeDetails = canUserSeeMeetingSchedule(sc, currentUserAccount);
                    if (!canSeeDetails) {
                      return (
                        <div
                          key={sc.id}
                          style={{ top: topPx + 1, height: Math.max(26, heightPx - 2) }}
                          title={`${sc.startTime}–${sc.endTime} · Lịch họp riêng tư`}
                          className="absolute left-1 right-1 z-10 rounded-[6px] border-l-[3px] border-[#D97706] bg-[rgba(245,158,11,0.12)] dark:bg-amber-950/45 px-2 py-1 overflow-hidden text-left"
                        >
                          <div className="flex items-center gap-1 text-[10.5px] font-bold text-[#B45309] dark:text-amber-300 leading-tight truncate">
                            <Lock className="w-2.5 h-2.5 shrink-0" />
                            <span className="font-mono shrink-0">{sc.startTime}</span>
                            <span className="truncate">Lịch họp riêng tư</span>
                          </div>
                        </div>
                      );
                    }
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => {
                          if (!onSelectSchedule) return;
                          onClose();
                          onSelectSchedule(sc);
                        }}
                        style={{ top: topPx + 1, height: Math.max(26, heightPx - 2) }}
                        title={`${sc.startTime}–${sc.endTime} · ${sc.topic} (Bấm để xem chi tiết lịch)`}
                        className="absolute left-1 right-1 z-10 rounded-[6px] border-l-[3px] border-[#0AB185] bg-[rgba(10,177,133,0.14)] dark:bg-emerald-950/55 hover:bg-[rgba(10,177,133,0.22)] px-2 py-1 overflow-hidden text-left transition cursor-pointer"
                      >
                        <div className="flex items-center gap-1 text-[10.5px] font-bold text-[#088E6A] dark:text-emerald-300 leading-tight truncate">
                          {sc.isPrivate && <Lock className="w-2.5 h-2.5 text-[#D97706] shrink-0" />}
                          <span className="font-mono shrink-0">{sc.startTime}</span>
                          <span className="truncate text-[#1D202A] dark:text-slate-100">
                            {sc.topic}
                          </span>
                        </div>
                        {heightPx >= 38 && (
                          <div className="text-[10px] text-[#838899] truncate mt-0.5">
                            {sc.startTime} – {sc.endTime}
                            {sc.invitedAccounts.length > 0
                              ? ` · ${sc.invitedAccounts.length} người`
                              : ''}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

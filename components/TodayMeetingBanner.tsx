'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Calendar, Clock, Video, X, ChevronRight } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useMeeting } from '../context/MeetingContext';
import {
  MeetingScheduleRecord,
  doesScheduleOccurOnDate,
  getMeetingDateKey,
  findMatchingSummaryForSchedule,
} from '../types/meeting';
import { BookMeetingModal } from './BookMeetingModal';

interface TodayMeetingBannerProps {
  onOpenMeetingsTab: () => void;
  onJoinRoomAndNavigate: (roomId: string) => void;
}

function parseTodayTimeMs(dateKey: string, hhmm: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  const [hh, mm] = (hhmm || '09:00').split(':').map(Number);
  return new Date(y, m - 1, d, Number.isNaN(hh) ? 9 : hh, Number.isNaN(mm) ? 0 : mm, 0, 0).getTime();
}

export const TodayMeetingBanner: React.FC<TodayMeetingBannerProps> = ({
  onOpenMeetingsTab,
  onJoinRoomAndNavigate,
}) => {
  const { currentUser, users, roles, hasPermission } = useApp();
  const {
    rooms,
    schedules,
    summaries,
    acquireSummariesSubscription,
    activeRoomId,
    isRoomMinimized,
    joinRoom,
    setIsRoomMinimized,
    createRoom,
    updateSchedule,
    createSchedule,
  } = useMeeting();

  const canUseMeetings = hasPermission('meeting_access', currentUser);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [dismissedKeys, setDismissedKeys] = useState<Record<string, boolean>>({});
  const [inspectingSchedule, setInspectingSchedule] = useState<MeetingScheduleRecord | null>(null);

  useEffect(() => {
    if (!inspectingSchedule) return;
    return acquireSummariesSubscription();
  }, [inspectingSchedule, acquireSummariesSubscription]);

  useEffect(() => {
    if (!canUseMeetings) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [canUseMeetings]);

  const todayDate = useMemo(() => new Date(nowMs), [nowMs]);
  const todayKey = useMemo(() => getMeetingDateKey(todayDate), [todayDate]);

  // All uncompleted meetings TODAY where the current user is explicitly invited
  const todayInvitedMeetings = useMemo(() => {
    if (!canUseMeetings || !currentUser?.account) return [];
    const myAccLower = currentUser.account.trim().toLowerCase();

    return schedules
      .map((sc) => {
        if (!doesScheduleOccurOnDate(sc, todayDate)) return null;
        const isInvited = (sc.invitedAccounts || []).some(
          (acc) => acc && acc.trim().toLowerCase() === myAccLower
        );
        if (!isInvited) return null;

        const occ = sc.completedOccurrences?.[todayKey];
        if (occ?.status === 'completed') return null;

        const startMs = parseTodayTimeMs(todayKey, sc.startTime);
        let endMs = parseTodayTimeMs(todayKey, sc.endTime);
        if (endMs <= startMs) endMs = startMs + 60 * 60_000;

        // Ignore meetings that ended over 4 hours ago and aren't actively running
        if (occ?.status !== 'in-progress' && nowMs > endMs + 4 * 60 * 60_000) return null;

        const targetRoom = rooms.find((r) => r.id === sc.roomId);
        const roomParticipantsCount = Object.keys(targetRoom?.participants || {}).length;
        const isKeepWaiting = Boolean(
          occ?.status === 'in-progress' && occ?.keepWaiting && roomParticipantsCount === 0
        );
        const isLive =
          occ?.status === 'in-progress' ||
          (nowMs >= startMs && nowMs <= endMs && roomParticipantsCount > 0) ||
          (nowMs >= startMs && nowMs <= endMs);
        const minsUntilStart = Math.ceil((startMs - nowMs) / 60_000);
        const isStartingSoon = !isLive && minsUntilStart > 0 && minsUntilStart <= 15;

        return {
          schedule: sc,
          startMs,
          endMs,
          isLive,
          isKeepWaiting,
          isStartingSoon,
          minsUntilStart,
          roomTitle: targetRoom?.title || sc.roomTitle || 'Phòng họp',
          targetRoom,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .sort((a, b) => {
        if (a.isLive !== b.isLive) return a.isLive ? -1 : 1;
        if (a.isStartingSoon !== b.isStartingSoon) return a.isStartingSoon ? -1 : 1;
        return a.startMs - b.startMs;
      });
  }, [canUseMeetings, currentUser?.account, schedules, rooms, todayDate, todayKey, nowMs]);

  const visibleItems = canUseMeetings
    ? todayInvitedMeetings.filter(
        (item) => !(activeRoomId === item.schedule.roomId && !isRoomMinimized)
      )
    : [];

  const primary = visibleItems[0] || null;
  const dismissKey = primary ? `${primary.schedule.id}::${todayKey}` : '';
  const shouldShowBanner = Boolean(
    primary && (!dismissedKeys[dismissKey] || primary.isStartingSoon || primary.isLive)
  );

  const extraCount = Math.max(0, visibleItems.length - 1);
  const isAlreadyInThisRoomMinimized = Boolean(
    primary && activeRoomId === primary.schedule.roomId && isRoomMinimized
  );

  const handleJoin = () => {
    if (!primary) return;
    if (primary.schedule.roomId === activeRoomId) {
      setIsRoomMinimized(false);
      onOpenMeetingsTab();
    } else {
      joinRoom(primary.schedule.roomId, primary.targetRoom);
      onJoinRoomAndNavigate(primary.schedule.roomId);
    }
  };

  return (
    <>
      <AnimatePresence initial={false}>
        {shouldShowBanner && primary && (
          <motion.div
            key={dismissKey}
            initial={{ opacity: 0, y: -8, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.99 }}
            transition={{ type: 'spring', stiffness: 380, damping: 32 }}
            className={`w-full rounded-[12px] border px-3.5 py-2 flex items-center justify-between gap-2.5 flex-wrap sm:flex-nowrap transition-colors ${
              primary.isLive
                ? 'bg-[rgba(10,177,133,0.10)] dark:bg-[#0AB185]/14 border-[#0AB185]/40'
                : primary.isStartingSoon
                  ? 'bg-[rgba(24,144,255,0.10)] dark:bg-[#1890FF]/15 border-[#1890FF]/45'
                  : 'bg-[#F0F7FF] dark:bg-[#202124] border-[#BAE0FF]/90 dark:border-[#323438]'
            }`}
          >
        {/* Left: Status dot/icon + Concise 1-line meeting summary */}
        <div
          onClick={() => setInspectingSchedule(primary.schedule)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setInspectingSchedule(primary.schedule);
            }
          }}
          title="Bấm để xem chi tiết lịch họp"
          className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer group"
        >
          <div
            className={`w-7 h-7 rounded-[8px] flex items-center justify-center shrink-0 ${
              primary.isLive
                ? 'bg-[#0AB185]/20 text-[#088E6A] dark:text-emerald-300'
                : 'bg-[#1890FF]/15 text-[#1890FF]'
            }`}
          >
            {primary.isLive ? (
              <span className="w-2.5 h-2.5 rounded-full bg-[#0AB185] animate-pulse" />
            ) : (
              <Calendar className="w-3.5 h-3.5" />
            )}
          </div>

          <div className="min-w-0 flex-1 flex items-center gap-2 flex-wrap sm:flex-nowrap text-[12.5px] leading-snug">
            {primary.isLive ? (
              <span className="px-2 py-0.5 rounded-full bg-[#0AB185] text-white text-[10.5px] font-bold shrink-0">
                {primary.isKeepWaiting ? 'Đang chờ họp' : 'Đang diễn ra'}
              </span>
            ) : primary.isStartingSoon ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#1890FF] text-white text-[10.5px] font-bold shrink-0 tabular-nums">
                <Clock className="w-3 h-3 animate-pulse" />
                <span>Còn {primary.minsUntilStart} phút</span>
              </span>
            ) : null}

            <span className="text-[#1D202A] dark:text-slate-100 truncate">
              <span className="text-[#5B6070] dark:text-[#9AA0A6]">
                {primary.isKeepWaiting
                  ? 'Cuộc họp đang chờ người tham gia '
                  : primary.isLive
                    ? 'Cuộc họp đang diễn ra '
                    : 'Bạn có cuộc họp vào lúc '}
              </span>
              <span className="font-mono font-bold text-[#1D202A] dark:text-white tabular-nums">
                {primary.schedule.startTime} – {primary.schedule.endTime}
              </span>
              <span className="text-[#5B6070] dark:text-[#9AA0A6]"> hôm nay: </span>
              <span className="font-semibold text-[#1D202A] dark:text-white group-hover:text-[#1890FF] transition">
                {primary.schedule.topic}
              </span>
              <span className="hidden xl:inline text-[#838899] dark:text-[#9AA0A6]">
                {' '}
                · {primary.roomTitle}
              </span>
            </span>
          </div>
        </div>

        {/* Right: Extra meetings count + Quick actions */}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          {extraCount > 0 && (
            <button
              type="button"
              onClick={onOpenMeetingsTab}
              title={`Xem thêm ${extraCount} lịch họp khác hôm nay`}
              className="h-7 px-2 rounded-[7px] bg-white/80 dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#3C4043] text-[11px] font-semibold text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF] hover:text-[#1890FF] inline-flex items-center gap-0.5 transition cursor-pointer whitespace-nowrap"
            >
              <span>+{extraCount} lịch khác</span>
              <ChevronRight className="w-3 h-3" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setInspectingSchedule(primary.schedule)}
            className="hidden sm:inline-flex items-center h-7 px-2.5 rounded-[7px] bg-white/85 dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#3C4043] hover:border-[#1890FF] text-[11.5px] font-medium text-[#1D202A] dark:text-slate-200 hover:text-[#1890FF] transition cursor-pointer whitespace-nowrap"
          >
            Chi tiết
          </button>

          <button
            type="button"
            onClick={handleJoin}
            className={`h-7 px-3 rounded-[7px] text-white text-[11.5px] font-semibold inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer active:scale-95 whitespace-nowrap ${
              primary.isLive
                ? 'bg-[#0AB185] hover:bg-[#099e77]'
                : 'bg-[#1890FF] hover:bg-[#40A9FF]'
            }`}
          >
            <Video className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isAlreadyInThisRoomMinimized
                ? 'Quay lại phòng'
                : primary.isLive
                  ? 'Tham gia ngay'
                  : 'Vào phòng'}
            </span>
          </button>

          {!primary.isLive && !primary.isStartingSoon && (
            <button
              type="button"
              onClick={() =>
                setDismissedKeys((prev) => ({
                  ...prev,
                  [dismissKey]: true,
                }))
              }
              title="Ẩn tạm (sẽ tự nhắc lại trước giờ họp 15 phút)"
              className="w-7 h-7 rounded-[7px] text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center transition cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* In-place Read-Only Schedule Detail Modal (lazy-mounted only when inspecting) */}
      {Boolean(inspectingSchedule) && (
        <BookMeetingModal
          isOpen={true}
          onClose={() => setInspectingSchedule(null)}
          initialDateStr={todayKey}
          editingSchedule={inspectingSchedule}
          readOnly={true}
          occurrenceState={
            inspectingSchedule ? inspectingSchedule.completedOccurrences?.[todayKey] || null : null
          }
          linkedSummary={
            inspectingSchedule
              ? findMatchingSummaryForSchedule(inspectingSchedule, todayKey, summaries)
              : null
          }
          rooms={rooms}
          schedules={schedules}
          users={users}
          roles={roles}
          currentUser={currentUser}
          onCreateRoom={createRoom}
          onSave={async (input, editingId) => {
            if (editingId) return await updateSchedule(editingId, input);
            const created = await createSchedule(input);
            return Boolean(created);
          }}
        />
      )}
    </>
  );
};

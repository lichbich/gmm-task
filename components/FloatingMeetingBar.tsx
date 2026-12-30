'use client';

import React, { useEffect, useState } from 'react';
import { useMeeting } from '../context/MeetingContext';
import { Modal } from './common/Modal';
import {
  Mic,
  MicOff,
  MonitorUp,
  MonitorOff,
  PhoneOff,
  Maximize2,
  Radio,
  Users,
  Loader2,
  Sparkles,
} from 'lucide-react';

interface FloatingMeetingBarProps {
  isOnMeetingsTab: boolean;
  onReturnToMeeting: () => void;
}

function formatElapsed(sec: number): string {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(s)}` : `${pad(mins)}:${pad(s)}`;
}

export const FloatingMeetingBar: React.FC<FloatingMeetingBarProps> = ({
  isOnMeetingsTab,
  onReturnToMeeting,
}) => {
  const {
    activeRoomId,
    activeRoom,
    isRoomMinimized,
    setIsRoomMinimized,
    connectionState,
    autoClosedNotice,
    dismissAutoClosedNotice,
    soloWaitPrompt,
    continueSoloWaiting,
    declineSoloWaiting,
    leaveScheduleConfirm,
    confirmLeaveAndEndMeeting,
    confirmLeaveAndKeepWaiting,
    cancelLeaveScheduleConfirm,
    callStartedAt,
    isMuted,
    isScreenSharing,
    isRecording,
    isGeneratingSummary,
    aiSummaryStatusText,
    toggleMute,
    toggleScreenShare,
    requestLeaveRoom,
  } = useMeeting();

  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    if (!callStartedAt) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - callStartedAt) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [callStartedAt]);

  const showBar = Boolean(activeRoomId && activeRoom && (!isOnMeetingsTab || isRoomMinimized));
  const participantCount = activeRoom ? Object.keys(activeRoom.participants || {}).length : 0;

  const handleRestoreRoom = () => {
    setIsRoomMinimized(false);
    onReturnToMeeting();
  };

  const showAutoSummaryPill = Boolean(isGeneratingSummary && !activeRoomId);

  if (
    !showBar &&
    !showAutoSummaryPill &&
    !autoClosedNotice &&
    !soloWaitPrompt &&
    !leaveScheduleConfirm
  ) {
    return null;
  }

  return (
    <>
      <Modal
        isOpen={Boolean(autoClosedNotice)}
        onClose={dismissAutoClosedNotice}
        title="Phòng họp đã đóng"
        size="sm"
        footer={
          <div className="flex justify-end w-full">
            <button
              type="button"
              onClick={dismissAutoClosedNotice}
              className="saho-modal-btn-primary"
            >
              Đã hiểu
            </button>
          </div>
        }
      >
        <p className="text-[13px] text-[#1D202A] dark:text-slate-200 leading-relaxed">
          {autoClosedNotice}
        </p>
      </Modal>

      {/* 15-minute booked meeting solo waiting prompt */}
      <Modal
        isOpen={Boolean(soloWaitPrompt)}
        onClose={continueSoloWaiting}
        title="Phòng chờ meeting vẫn trống"
        size="sm"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <button
              type="button"
              onClick={declineSoloWaiting}
              className="saho-modal-btn-secondary"
            >
              Không, rời phòng
            </button>
            <button
              type="button"
              onClick={continueSoloWaiting}
              className="saho-modal-btn-primary"
            >
              Có, ở lại chờ thêm
            </button>
          </div>
        }
      >
        {soloWaitPrompt && (
          <div className="space-y-2 text-[13px] text-[#1D202A] dark:text-slate-200 leading-relaxed">
            <p>
              Phòng chờ cuộc họp{' '}
              <span className="font-semibold text-[#1890FF]">
                &ldquo;{soloWaitPrompt.schedule.topic}&rdquo;
              </span>{' '}
              ({soloWaitPrompt.schedule.startTime} – {soloWaitPrompt.schedule.endTime}) hiện vẫn
              trống sau <span className="font-semibold">{soloWaitPrompt.waitedMinutes} phút</span>.
            </p>
            <p className="text-[#5B6070] dark:text-slate-400">
              Bạn có muốn ở lại phòng chờ thêm không?
            </p>
          </div>
        )}
      </Modal>

      {/* Ask whether to end the booked meeting or keep it green & waiting when last person leaves */}
      <Modal
        isOpen={Boolean(leaveScheduleConfirm)}
        onClose={cancelLeaveScheduleConfirm}
        title="Bạn có muốn kết thúc cuộc họp không?"
        size="md"
        footer={
          <div className="flex items-center justify-between gap-2 w-full flex-wrap">
            <button
              type="button"
              onClick={cancelLeaveScheduleConfirm}
              className="saho-modal-btn-secondary"
            >
              Ở lại phòng
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void confirmLeaveAndKeepWaiting()}
                className="h-9 px-4 rounded-[8px] bg-[#0AB185] hover:bg-[#088E6A] text-white text-[13px] font-semibold transition cursor-pointer active:scale-95"
              >
                Giữ phòng
              </button>
              <button
                type="button"
                onClick={() => void confirmLeaveAndEndMeeting()}
                className="h-9 px-4 rounded-[8px] bg-[#FF4D4F] hover:bg-[#ff7875] text-white text-[13px] font-semibold transition cursor-pointer active:scale-95"
              >
                Kết thúc
              </button>
            </div>
          </div>
        }
      >
        {leaveScheduleConfirm && (
          <div className="space-y-2 text-[13px] text-[#1D202A] dark:text-slate-200 leading-relaxed">
            <p>
              Bạn đang rời khỏi cuộc họp{' '}
              <span className="font-semibold text-[#1890FF]">
                &ldquo;{leaveScheduleConfirm.schedule.topic}&rdquo;
              </span>{' '}
              ({leaveScheduleConfirm.schedule.startTime} – {leaveScheduleConfirm.schedule.endTime})
              và hiện không còn thành viên nào khác trong phòng.
            </p>
            <p className="text-[12.5px] text-[#5B6070] dark:text-slate-400">
              • Chọn <span className="font-semibold text-[#088E6A] dark:text-emerald-300">Giữ phòng</span> nếu bạn vẫn đợi người khác vào họp sau - lịch họp vẫn được giữ và phòng ở trạng thái chờ.
              <br />
              • Chọn <span className="font-semibold text-[#CF1322] dark:text-rose-300">Kết thúc</span> để đánh dấu cuộc họp đã hoàn tất.
            </p>
          </div>
        )}
      </Modal>

      {showBar && activeRoom && (
        <div className="fixed bottom-3 sm:bottom-4 left-3 right-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-[90] sm:max-w-[calc(100vw-24px)]">
      <div className="flex items-center justify-between sm:justify-start gap-2 sm:gap-3 px-3 sm:px-3.5 py-2 rounded-[14px] bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-[#E8E9EF] dark:border-slate-700/90 shadow-[0_12px_32px_rgba(29,32,42,0.16)]">
        {/* Room Live Status */}
        <button
          type="button"
          onClick={handleRestoreRoom}
          className="flex items-center gap-2.5 min-w-0 text-left group cursor-pointer"
          title="Quay lại giao diện phòng họp"
        >
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span
              className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                isRecording ? 'bg-[#FF4D4F]' : 'bg-[#0AB185]'
              }`}
            />
            <span
              className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                isRecording ? 'bg-[#FF4D4F]' : 'bg-[#0AB185]'
              }`}
            />
          </span>

          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100 truncate max-w-[130px] sm:max-w-[220px] group-hover:text-[#1890FF] transition-colors">
              {activeRoom.title}
            </div>
            <div className="flex items-center gap-2 text-[11px] text-[#838899] dark:text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Users className="w-3 h-3" />
                {participantCount}
              </span>
              <span>•</span>
              <span className="font-mono tabular-nums">
                {connectionState === 'connecting' ? 'Đang kết nối...' : formatElapsed(elapsedSec)}
              </span>
              {isRecording && (
                <span className="inline-flex items-center gap-1 text-[#FF4D4F] font-semibold">
                  <Radio className="w-3 h-3 animate-pulse" />
                  REC
                </span>
              )}
            </div>
          </div>
        </button>

        <div className="h-6 w-px bg-[#E8E9EF] dark:bg-slate-700 shrink-0" />

        {/* Quick Call Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={toggleMute}
            title={isMuted ? 'Bật micro' : 'Tắt micro'}
            className={`w-8 h-8 rounded-full flex items-center justify-center transition cursor-pointer active:scale-95 ${
              isMuted
                ? 'bg-[rgba(255,77,79,0.14)] text-[#FF4D4F] hover:bg-[rgba(255,77,79,0.22)]'
                : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#1D202A] dark:text-slate-200 hover:bg-[#E8E9EF] dark:hover:bg-slate-700'
            }`}
          >
            {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => toggleScreenShare()}
            title={isScreenSharing ? 'Dừng chia sẻ màn hình' : 'Chia sẻ màn hình'}
            className={`hidden sm:flex w-8 h-8 rounded-full items-center justify-center transition cursor-pointer active:scale-95 ${
              isScreenSharing
                ? 'bg-[#1890FF] text-white hover:bg-[#40A9FF]'
                : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#1D202A] dark:text-slate-200 hover:bg-[#E8E9EF] dark:hover:bg-slate-700'
            }`}
          >
            {isScreenSharing ? <MonitorOff className="w-4 h-4" /> : <MonitorUp className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={handleRestoreRoom}
            title="Mở rộng về phòng họp"
            className="h-8 px-2.5 rounded-[8px] bg-[rgba(24,144,255,0.12)] hover:bg-[rgba(24,144,255,0.2)] text-[#1890FF] text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer active:scale-95"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Mở phòng</span>
          </button>

          <button
            type="button"
            onClick={requestLeaveRoom}
            title="Rời phòng họp"
            className="w-8 h-8 rounded-full bg-[#FF4D4F] hover:bg-[#ff7875] text-white flex items-center justify-center shadow-xs transition cursor-pointer active:scale-95"
          >
            <PhoneOff className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
      )}

      {showAutoSummaryPill && (
        <div className="fixed bottom-4 right-4 z-[60] max-w-[320px] rounded-[12px] border border-[#BAE0FF] dark:border-sky-800/80 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-[0_8px_24px_rgba(24,144,255,0.18)] px-3.5 py-2.5 flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-[8px] bg-[#E6F7FF] dark:bg-sky-950/60 text-[#1890FF] flex items-center justify-center shrink-0">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-[#1D202A] dark:text-slate-100 flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-[#1890FF] shrink-0" />
              <span className="truncate">Tự động tạo biên bản AI</span>
            </div>
            <p className="text-[11px] text-[#5B6070] dark:text-slate-400 truncate">
              {aiSummaryStatusText || 'Đang xử lý bản ghi cuộc họp...'}
            </p>
          </div>
        </div>
      )}
    </>
  );
};

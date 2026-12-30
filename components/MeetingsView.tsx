'use client';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { motion, AnimatePresence, LayoutGroup, MotionConfig } from 'framer-motion';
import { useApp } from '../context/AppContext';
import { useMeeting } from '../context/MeetingContext';
import {
  MeetingRoomKind,
  MeetingRoomRecord,
  MeetingParticipant,
  MeetingSummaryRecord,
  MeetingScheduleRecord,
  doesScheduleOccurOnDate,
  findMatchingSummaryForSchedule,
  getActiveScheduleForRoom,
  canUserSeeMeetingSchedule,
  canUserAccessMeetingRoom,
} from '../types/meeting';
import { BookMeetingModal } from './BookMeetingModal';
import { MeetingNoteDetailModal } from './MeetingNoteDetailModal';
import { MeetingRoomDetailModal } from './MeetingRoomDetailModal';
import { MeetingWhiteboard } from './MeetingWhiteboard';
import { useSwipeDownToClose } from '../hooks/useSwipeDownToClose';
import {
  isUserAdminOrPM,
  isUserAdminOrPO,
  isUserDisabled,
  isRoleMatched,
  getUserRoleInSpec,
  Specialization,
  User,
  getUserRoleColorClass,
} from '../types/task';
import { UserAvatar } from './common/UserAvatar';
import { MentionInput } from './common/MentionInput';
import { ChatLinkMetadataCard, extractUniqueUrls } from './common/ChatLinkMetadataCard';
import { SahoStatusTag, SahoToggle, SahoTooltip } from './common/SahoControls';
import { sahoToast } from './common/SahoToast';
import { Modal } from './common/Modal';
import { Dropdown } from './common/Dropdown';
import { ActionMenu, ActionMenuItem } from './common/ActionMenu';
import { pushPageUrl, subscribeSahoRoutePopState } from '../lib/sahoUrl';
import {
  Video,
  VideoOff,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  MonitorUp,
  MonitorOff,
  PhoneOff,
  MessageSquare,
  Users,
  FileText,
  Hand,
  CircleDot,
  Square,
  Send,
  Copy,
  Check,
  Plus,
  Maximize2,
  Minimize2,
  ArrowLeft,
  ArrowRightLeft,
  Trash2,
  Clock,
  Flag,
  CheckCircle2,
  ListTodo,
  Sparkles,
  Loader2,
  Radio,
  Search,
  Pin,
  PinOff,
  ExternalLink,
  AlertTriangle,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Calendar,
  CalendarPlus,
  MapPin,
  Info,
  Pencil,
  PenTool,
  GripVertical,
  RefreshCw,
  Upload,
  Download,
  Lock,
  UserPlus,
  X,
} from 'lucide-react';

interface MeetingsViewProps {
  isActive?: boolean;
  initialRoomId?: string | null;
  onClearInitialRoomId?: () => void;
  onNavigateToWorkSchedules?: () => void;
  onCreateTaskFromActionItem?: (title: string, role?: Specialization) => void;
}

type RoomSideTab = 'CHAT' | 'PARTICIPANTS' | 'NOTES';

function getDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

const WEEKDAY_LABELS_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

// Apple FaceTime-inspired critically-damped spring physics for smooth Bento tile morphing
const FACETIME_SPRING = {
  type: 'spring' as const,
  stiffness: 240,
  damping: 28,
  mass: 0.9,
};

const FACETIME_TILE_TRANSITION = {
  layout: FACETIME_SPRING,
  opacity: { duration: 0.16, ease: [0.22, 1, 0.36, 1] as const },
};

function formatVietnameseFullDate(d: Date): string {
  const dayNames = ['Chủ Nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dayNames[d.getDay()]}, ${dd}/${mm}/${d.getFullYear()}`;
}

function formatClock(sec: number): string {
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(s)}`;
}

function formatMessageTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function formatChatDateDivider(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - targetStart) / 86_400_000);
  if (diffDays === 0) return 'Hôm nay';
  if (diffDays === 1) return 'Hôm qua';
  const day = d.getDate();
  const month = d.getMonth() + 1;
  if (d.getFullYear() !== now.getFullYear()) {
    return `${day} Tháng ${month}, ${d.getFullYear()}`;
  }
  return `${day} Tháng ${month}`;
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

// Reusable <video> element that safely attaches MediaStream
const StreamVideo: React.FC<{
  stream: MediaStream | null;
  muted?: boolean;
  className?: string;
}> = ({ stream, muted = true, className = '' }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (stream) {
      el.srcObject = stream;
      const tryPlay = () => {
        el.play().catch(() => { });
      };
      tryPlay();
      const tracks = stream.getVideoTracks();
      tracks.forEach((t) => {
        t.addEventListener('unmute', tryPlay);
      });
      return () => {
        tracks.forEach((t) => {
          t.removeEventListener('unmute', tryPlay);
        });
      };
    } else {
      el.srcObject = null;
    }
  }, [stream]);

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted={muted}
      className={className}
    />
  );
};

// Render chat message body with @mentions and clickable links adapted to bubble contrast
function renderChatMessageContent(text: string, isSelf: boolean, users: User[]): React.ReactNode {
  if (!text) return null;
  const parts = text.split(
    /(\[[^\]]+\]\s*\(https?:\/\/[^\s\)]+\)|@[a-zA-Z0-9._-]+|https?:\/\/[^\s\)<>"]+)/gi
  );

  return parts.map((part, idx) => {
    if (!part) return null;

    const mdLinkMatch = part.match(/^\[([^\]]+)\]\s*\((https?:\/\/[^\s\)]+)\)$/i);
    if (mdLinkMatch) {
      return (
        <a
          key={`md-${idx}`}
          href={mdLinkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className={`underline underline-offset-2 font-medium break-all ${
            isSelf ? 'text-white/95 hover:text-white' : 'text-[#1890FF] hover:text-[#40A9FF]'
          }`}
          title={mdLinkMatch[2]}
        >
          {mdLinkMatch[1]}
        </a>
      );
    }

    if (part.startsWith('@') && part.length > 1) {
      const accountToken = part.slice(1);
      const matchedUser = users.find(
        (u) => u.account && u.account.toLowerCase() === accountToken.toLowerCase()
      );
      if (matchedUser) {
        return (
          <span
            key={`mention-${idx}`}
            className={
              isSelf
                ? 'font-bold bg-white/20 text-white px-1 py-0.2 rounded-[4px] inline-block'
                : `font-bold inline-block ${getUserRoleColorClass(matchedUser.role)}`
            }
            title={`${matchedUser.name} (@${matchedUser.account})`}
          >
            @{matchedUser.account}
          </span>
        );
      }
    }

    if (/^https?:\/\/[^\s\)<>"]+$/i.test(part)) {
      const match = part.match(/^(https?:\/\/[^\s\)<>"]+?)([.,;:!?]*)$/);
      const url = match ? match[1] : part;
      const trailing = match ? match[2] : '';
      return (
        <React.Fragment key={`url-${idx}`}>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className={`underline underline-offset-2 break-all ${
              isSelf ? 'text-white/95 hover:text-white' : 'text-[#1890FF] hover:text-[#40A9FF]'
            }`}
            title={url}
          >
            {url}
          </a>
          {trailing}
        </React.Fragment>
      );
    }

    return <React.Fragment key={`txt-${idx}`}>{part}</React.Fragment>;
  });
}

export const MeetingsView: React.FC<MeetingsViewProps> = ({
  isActive = true,
  initialRoomId,
  onClearInitialRoomId,
  onNavigateToWorkSchedules,
  onCreateTaskFromActionItem,
}) => {
  const { currentUser, users, roles, milestones, tasks, weeklyArchives, confirmDialog, hasPermission } = useApp();
  const canEditMeetingRooms =
    isUserAdminOrPO(currentUser) || hasPermission('meeting_edit', currentUser);
  const canDeleteMeetingRooms =
    isUserAdminOrPO(currentUser) || hasPermission('meeting_delete', currentUser);
  const {
    rooms,
    isRoomsLoaded,
    summaries,
    acquireSummariesSubscription,
    schedules,
    activeRoomId,
    activeRoom,
    isRoomMinimized,
    setIsRoomMinimized,
    myPeerId,
    connectionState,
    callStartedAt,
    isMuted,
    isSpeakerMuted,
    isScreenSharing,
    isCameraOn,
    isHandRaised,
    audioPlaybackBlocked,
    unlockAudioPlayback,
    localScreenStream,
    localCameraStream,
    remoteMediaMap,
    speakingPeerIds,
    audioDevices,
    audioOutputDevices,
    videoDevices,
    selectedAudioDeviceId,
    selectedAudioOutputDeviceId,
    selectedVideoDeviceId,
    canSelectAudioOutput,
    refreshMediaDevices,
    selectAudioDevice,
    selectAudioOutputDevice,
    selectVideoDevice,
    testSpeakerOutput,
    micVolume,
    micInputLevel,
    isAiNoiseSuppression,
    micTestState,
    micTestElapsedSec,
    setMicVolume,
    setAiNoiseSuppression,
    toggleMicTest,
    stopMicTest,
    peerVolumes,
    locallyMutedPeers,
    setPeerVolume,
    toggleLocalMutePeer,
    muteRemoteParticipant,
    moveParticipantToRoom,
    isRecording,
    recordingDurationSec,
    recordingLabel,
    isAiAudioCapturing,
    hasCapturedAiAudio,
    isGeneratingSummary,
    aiSummaryStatusText,
    aiSummaryError,
    clearAiSummaryError,
    createRoom,
    updateRoom,
    inviteUsersToRoom,
    deleteRoom,
    togglePinRoom,
    reorderRooms,
    joinRoom,
    requestLeaveRoom,
    activeBookedWaitingSchedule,
    toggleMute,
    toggleSpeakerMute,
    toggleScreenShare,
    switchScreenShare,
    toggleCamera,
    toggleHandRaise,
    sendChatMessage,
    updateSharedNotes,
    setRoomWhiteboardOpen,
    startLocalRecording,
    stopLocalRecording,
    toggleAiAudioCapture,
    downloadAiRecording,
    generateAiSummary,
    generateAiSummaryFromFile,
    updateSummary,
    addSummaryComment,
    deleteSummaryComment,
    deleteSummary,
    createSchedule,
    updateSchedule,
    deleteSchedule,
    completeSchedule,
    reopenSchedule,
  } = useMeeting();

  // Subscribe to meeting summaries ONLY while MeetingsView is mounted (saves RAM on task tabs)
  useEffect(() => acquireSummariesSubscription(), [acquireSummariesSubscription]);

  // Only the user who created the booked meeting, Admin, or Role Leader (for Sunday role weekly meeting) can manually end a scheduled meeting
  const canEndSchedule = useCallback(
    (sc: MeetingScheduleRecord | null | undefined): boolean => {
      if (!currentUser || !sc) return false;
      if (currentUser.role === 'Admin') return true;
      if (
        sc.isSystemWeeklyRoleMeeting &&
        sc.roleCode &&
        getUserRoleInSpec(currentUser, sc.roleCode) === 'Leader'
      ) {
        return true;
      }
      const myAcc = (currentUser.account || '').trim().toLowerCase();
      if (!myAcc) return false;
      return (sc.createdByAccount || '').trim().toLowerCase() === myAcc;
    },
    [currentUser]
  );

  // Lobby states
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileLobbyTab, setMobileLobbyTab] = useState<'ROOMS' | 'CALENDAR'>('ROOMS');
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isBookModalOpen, setIsBookModalOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState<MeetingScheduleRecord | null>(null);
  const [isBookModalReadOnly, setIsBookModalReadOnly] = useState(false);
  const [showAllWeeklyRoleSchedules, setShowAllWeeklyRoleSchedules] = useState(false);
  const [weeklyRoleFilter, setWeeklyRoleFilter] = useState<string>('ALL');
  const [detailRoom, setDetailRoom] = useState<MeetingRoomRecord | null>(null);
  const [viewingSummary, setViewingSummary] = useState<MeetingSummaryRecord | null>(null);
  const [editingRoom, setEditingRoom] = useState<MeetingRoomRecord | null>(null);
  const [draggingRoomId, setDraggingRoomId] = useState<string | null>(null);
  const [dragOverRoom, setDragOverRoom] = useState<{
    roomId: string;
    position: 'before' | 'after';
  } | null>(null);
  const [isDraggingMeetingFile, setIsDraggingMeetingFile] = useState(false);
  const roomMediaFileInputRef = useRef<HTMLInputElement | null>(null);
  const lobbyMediaFileInputRef = useRef<HTMLInputElement | null>(null);

  const processDroppedOrPickedMeetingFile = async (
    file: File | undefined,
    roomContext?: MeetingRoomRecord | null
  ) => {
    if (!file || isGeneratingSummary) return;
    clearAiSummaryError();
    const record = await generateAiSummaryFromFile(
      file,
      roomContext
        ? {
          roomId: roomContext.id,
          roomTitle: roomContext.title,
          roleCode: roomContext.roleCode || '',
        }
        : undefined
    );
    if (record) {
      const now = new Date(record.createdAt);
      setSelectedDate(now);
      setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1));
      if (!roomContext) {
        setViewingSummary(record);
      } else {
        const activeSched = getActiveScheduleForRoom(roomContext.id, schedules, Date.now());
        if (activeSched && canEndSchedule(activeSched.schedule)) {
          confirmDialog({
            title: 'Đã tạo biên bản họp — Kết thúc lịch họp?',
            message: `Biên bản họp AI đã được tạo cho "${activeSched.schedule.topic}". Đánh dấu cuộc họp này đã kết thúc và gắn biên bản vào lịch họp ngay bây giờ? (Thành viên muốn ở lại phòng trao đổi riêng vẫn giữ kết nối bình thường.)`,
            confirmText: 'Kết thúc & Gắn biên bản',
            cancelText: 'Vẫn đang họp',
            type: 'info',
            onConfirm: () =>
              completeSchedule(activeSched.schedule.id, activeSched.dateKey, record.id),
          });
        }
      }
    }
  };

  const handleToggleAiRecord = async () => {
    const result = await toggleAiAudioCapture();
    if (result === 'stopped-with-audio') {
      const activeSched = activeRoom
        ? getActiveScheduleForRoom(activeRoom.id, schedules, Date.now())
        : null;
      if (activeSched && canEndSchedule(activeSched.schedule)) {
        setEndScheduleSuggestion({
          schedule: activeSched.schedule,
          dateKey: activeSched.dateKey,
          reasonText: 'Đã dừng AI Record',
        });
      }
      confirmDialog({
        title: 'Tải bản ghi âm AI Record?',
        message:
          'Đã dừng AI Record. Bạn có muốn tải 1 bản ghi âm (.webm) về máy không? (Dữ liệu vẫn được giữ sẵn để bạn bấm Tạo biên bản AI ngay.)',
        confirmText: 'Tải về máy',
        cancelText: 'Không cần',
        type: 'info',
        onConfirm: () => {
          downloadAiRecording();
        },
      });
    }
  };

  const handleStopLocalRecordingWithPrompt = () => {
    stopLocalRecording();
    const activeSched = activeRoom
      ? getActiveScheduleForRoom(activeRoom.id, schedules, Date.now())
      : null;
    if (activeSched && canEndSchedule(activeSched.schedule)) {
      const matchedSum = findMatchingSummaryForSchedule(
        activeSched.schedule,
        activeSched.dateKey,
        summaries
      );
      confirmDialog({
        title: 'Đã dừng ghi hình — Kết thúc lịch họp?',
        message: matchedSum
          ? `Bạn vừa dừng ghi hình cuộc họp "${activeSched.schedule.topic}". Đánh dấu lịch họp đã kết thúc và gắn biên bản họp tương ứng ngay bây giờ? (Mọi người vẫn có thể ở lại phòng nói chuyện riêng.)`
          : `Bạn vừa dừng ghi hình cuộc họp "${activeSched.schedule.topic}". Đánh dấu lịch họp này đã kết thúc ngay bây giờ? (Mọi người vẫn có thể ở lại phòng nói chuyện riêng.)`,
        confirmText: 'Kết thúc lịch họp',
        cancelText: 'Vẫn đang họp',
        type: 'info',
        onConfirm: () =>
          completeSchedule(activeSched.schedule.id, activeSched.dateKey, matchedSum?.id),
      });
    }
  };

  const handleGenerateAiSummaryWithPrompt = async () => {
    const targetRoomId = activeRoom?.id;
    const record = await generateAiSummary();
    if (record && targetRoomId) {
      setEndScheduleSuggestion(null);
      const activeSched = getActiveScheduleForRoom(targetRoomId, schedules, Date.now());
      if (activeSched && canEndSchedule(activeSched.schedule)) {
        confirmDialog({
          title: 'Đã tạo biên bản họp — Kết thúc lịch họp?',
          message: `Biên bản họp AI đã được tạo cho "${activeSched.schedule.topic}". Đánh dấu cuộc họp này đã kết thúc và gắn biên bản vào lịch họp ngay bây giờ? (Thành viên muốn ở lại phòng trao đổi riêng vẫn giữ kết nối bình thường.)`,
          confirmText: 'Kết thúc & Gắn biên bản',
          cancelText: 'Vẫn đang họp',
          type: 'info',
          onConfirm: () =>
            completeSchedule(activeSched.schedule.id, activeSched.dateKey, record.id),
        });
      }
    }
  };

  const handleUploadMeetingFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
    roomContext?: MeetingRoomRecord | null
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    await processDroppedOrPickedMeetingFile(file, roomContext);
  };

  const handleDragOverMeetingZone = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isGeneratingSummary && !isDraggingMeetingFile) {
      setIsDraggingMeetingFile(true);
    }
  };

  const handleDragLeaveMeetingZone = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDraggingMeetingFile(false);
  };

  const handleDropMeetingFile = async (
    e: React.DragEvent,
    roomContext?: MeetingRoomRecord | null
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingMeetingFile(false);
    const file = e.dataTransfer?.files?.[0];
    await processDroppedOrPickedMeetingFile(file, roomContext);
  };
  const [editRoomTitle, setEditRoomTitle] = useState('');
  const [editRoomDesc, setEditRoomDesc] = useState('');
  const [editRoomPrivate, setEditRoomPrivate] = useState(false);
  const [editRoomAllowedAccounts, setEditRoomAllowedAccounts] = useState<string[]>([]);
  const [editRoomMemberSearch, setEditRoomMemberSearch] = useState('');
  const [isSavingEditRoom, setIsSavingEditRoom] = useState(false);
  const [newRoomTitle, setNewRoomTitle] = useState('');
  const [newRoomKind, setNewRoomKind] = useState<MeetingRoomKind>('urgent');
  const [newRoomRole, setNewRoomRole] = useState('');
  const [newRoomMilestoneId, setNewRoomMilestoneId] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');
  const [newRoomPrivate, setNewRoomPrivate] = useState(false);
  const [newRoomAllowedAccounts, setNewRoomAllowedAccounts] = useState<string[]>([]);
  const [newRoomMemberSearch, setNewRoomMemberSearch] = useState('');
  const [isCreatingRoom, setIsCreatingRoom] = useState(false);

  // In-room Invite modal state
  const [isInviteModalOpen, setIsInviteModalOpen] = useState(false);
  const [inviteSearch, setInviteSearch] = useState('');
  const [inviteSelectedAccounts, setInviteSelectedAccounts] = useState<string[]>([]);
  const [isSendingInvite, setIsSendingInvite] = useState(false);

  // Active Room UI states (side panel starts closed on mobile < 1024px so call stage is full-screen)
  const [sideTab, setSideTab] = useState<RoomSideTab>('CHAT');
  const [showSidePanel, setShowSidePanel] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [pinnedPeerId, setPinnedPeerId] = useState<string | null>(null);
  const [moveTargetPeer, setMoveTargetPeer] = useState<MeetingParticipant | null>(null);
  const [recentSpeakerOrder, setRecentSpeakerOrder] = useState<string[]>([]);
  const prevSpeakingPeerIdsRef = useRef<Set<string>>(new Set());
  const [isPersonalWhiteboardOpen, setIsPersonalWhiteboardOpen] = useState(false);
  const [isSharedWhiteboardHiddenLocally, setIsSharedWhiteboardHiddenLocally] = useState(false);
  const [preferPersonalWhileShared, setPreferPersonalWhileShared] = useState(false);
  const lastWhiteboardShareToggleAtRef = useRef<number>(0);
  const lastSeenWbOpenedAtRef = useRef<number | undefined>(undefined);
  const [isBottomStripCollapsed, setIsBottomStripCollapsed] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [localNotesDraft, setLocalNotesDraft] = useState('');
  const [callElapsedSec, setCallElapsedSec] = useState(0);
  const [copiedRoomId, setCopiedRoomId] = useState<string | null>(null);
  const [isStageFullscreen, setIsStageFullscreen] = useState(false);
  const [isCssFullscreen, setIsCssFullscreen] = useState(false);
  const [showFsControls, setShowFsControls] = useState(true);
  const [nowClockMs, setNowClockMs] = useState<number>(() => Date.now());
  const [endScheduleSuggestion, setEndScheduleSuggestion] = useState<{
    schedule: MeetingScheduleRecord;
    dateKey: string;
    summaryId?: string;
    reasonText: string;
  } | null>(null);
  const fsHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isHoveringFsDockRef = useRef<boolean>(false);
  const lastFsMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const isInFullscreen = isStageFullscreen || isCssFullscreen;

  const { sheetStyle: sidePanelSwipeStyle, swipeHandlers: sidePanelSwipeHandlers } =
    useSwipeDownToClose({
      onClose: () => setShowSidePanel(false),
      enabled: showSidePanel,
    });

  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const lastRemoteNotesRef = useRef<string>('');
  const autoJoinedInitialRef = useRef<string | null>(null);
  const isSyncingRoomFromPopRef = useRef<boolean>(false);

  const usersByAccountMap = useMemo(() => {
    const map = new Map<string, (typeof users)[number]>();
    users.forEach((u) => {
      if (u.account) map.set(u.account.toLowerCase(), u);
    });
    return map;
  }, [users]);

  const milestonesByIdMap = useMemo(() => {
    const map = new Map<string, (typeof milestones)[number]>();
    milestones.forEach((m) => map.set(m.id, m));
    return map;
  }, [milestones]);

  // Reset local whiteboard & speaker order states when switching rooms
  useEffect(() => {
    setIsPersonalWhiteboardOpen(false);
    setIsSharedWhiteboardHiddenLocally(false);
    setPreferPersonalWhileShared(false);
    lastSeenWbOpenedAtRef.current = undefined;
    setRecentSpeakerOrder([]);
    prevSpeakingPeerIdsRef.current = new Set();
    setMoveTargetPeer(null);
  }, [activeRoomId]);

  // Sticky LRU recent-speaker order: newly speaking peers move to the front and STAY there
  // after finishing speaking; they only shift back (#2, #3...) when someone else speaks.
  useEffect(() => {
    const newlySpeaking = Array.from(speakingPeerIds).filter(
      (id) => !prevSpeakingPeerIdsRef.current.has(id)
    );
    prevSpeakingPeerIdsRef.current = new Set(speakingPeerIds);
    if (newlySpeaking.length === 0) return;

    setRecentSpeakerOrder((prev) => {
      const next = [...newlySpeaking, ...prev.filter((id) => !newlySpeaking.includes(id))];
      if (next.length === prev.length && next.every((id, i) => id === prev[i])) {
        return prev;
      }
      return next;
    });
  }, [speakingPeerIds]);

  // Show shared whiteboard to everyone when a user newly clicks "Mở cho mọi người"
  useEffect(() => {
    const wbMeta = activeRoom?.whiteboardMeta;
    const openedAt = wbMeta?.openedAt;
    if (!wbMeta?.isOpen || !openedAt) return;
    if (lastSeenWbOpenedAtRef.current === openedAt) return;
    const isInitialMountForRoom = lastSeenWbOpenedAtRef.current === undefined;
    lastSeenWbOpenedAtRef.current = openedAt;
    setIsSharedWhiteboardHiddenLocally(false);
    setPreferPersonalWhileShared(false);
    if (!isInitialMountForRoom) {
      setPinnedPeerId(null);
    }
  }, [activeRoom?.whiteboardMeta?.isOpen, activeRoom?.whiteboardMeta?.openedAt]);

  // Handle deep-link `/meetings/:roomId` (and reset guard whenever initialRoomId clears)
  useEffect(() => {
    if (!initialRoomId) {
      autoJoinedInitialRef.current = null;
      return;
    }
    if (!isActive) return;
    if (!isRoomsLoaded && rooms.length === 0) return;
    if (autoJoinedInitialRef.current === initialRoomId) return;
    autoJoinedInitialRef.current = initialRoomId;
    if (activeRoomId === initialRoomId) {
      setIsRoomMinimized(false);
    } else {
      const found = rooms.find((r) => r.id === initialRoomId);
      joinRoom(initialRoomId, found);
    }
    onClearInitialRoomId?.();
  }, [
    isActive,
    initialRoomId,
    isRoomsLoaded,
    rooms,
    activeRoomId,
    setIsRoomMinimized,
    joinRoom,
    onClearInitialRoomId,
  ]);

  // Sync Browser Back / Forward (`popstate`) between `/meetings` (lobby) and `/meetings/:roomId` (in-room)
  useEffect(() => {
    return subscribeSahoRoutePopState(({ parsed }) => {
      if (parsed.modal) return;
      if (parsed.section !== 'meetings') return;
      isSyncingRoomFromPopRef.current = true;
      if (!parsed.meetingRoomId) {
        // Back from `/meetings/:roomId` -> `/meetings`: minimize active room so UI immediately shows room list!
        if (activeRoomId && !isRoomMinimized) {
          setIsRoomMinimized(true);
        }
      } else if (parsed.meetingRoomId === activeRoomId) {
        // Forward back into `/meetings/:roomId`: immediately restore the room!
        if (isRoomMinimized) {
          setIsRoomMinimized(false);
        }
      } else {
        const found = rooms.find((r) => r.id === parsed.meetingRoomId);
        joinRoom(parsed.meetingRoomId, found);
      }
      queueMicrotask(() => {
        isSyncingRoomFromPopRef.current = false;
      });
    });
  }, [activeRoomId, isRoomMinimized, setIsRoomMinimized, rooms, joinRoom]);

  // Sync URL cleanly when entering, minimizing, or exiting a room while on Meetings tab
  // (Never clobber an open modal route like `/search`, `/profile/...`, or `/task/...`)
  useEffect(() => {
    if (!isActive || isSyncingRoomFromPopRef.current) return;
    if (typeof window !== 'undefined') {
      const p = window.location.pathname.toLowerCase();
      if (!p.startsWith('/meetings') && !p.startsWith('/meeting')) {
        return;
      }
    }
    if (activeRoomId && !isRoomMinimized) {
      pushPageUrl(
        `/meetings/${encodeURIComponent(activeRoomId)}`,
        `${activeRoom?.title || 'Phòng Họp'} — Saho Task`
      );
    } else {
      pushPageUrl('/meetings', 'Phòng Họp — Saho Task');
    }
  }, [isActive, activeRoomId, isRoomMinimized, activeRoom?.title]);

  // Tick every 15s so scheduled meetings start right at configured startTime
  useEffect(() => {
    const id = setInterval(() => setNowClockMs(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  const activeRoomSchedule = useMemo(
    () => (activeRoom ? getActiveScheduleForRoom(activeRoom.id, schedules, nowClockMs) : null),
    [activeRoom, schedules, nowClockMs]
  );

  // Clear end-schedule suggestion banner if room changes or schedule becomes completed
  useEffect(() => {
    if (!endScheduleSuggestion) return;
    if (!activeRoom || activeRoom.id !== endScheduleSuggestion.schedule.roomId) {
      setEndScheduleSuggestion(null);
      return;
    }
    const latest = schedules.find((s) => s.id === endScheduleSuggestion.schedule.id);
    if (!latest || latest.completedOccurrences?.[endScheduleSuggestion.dateKey]?.status === 'completed') {
      setEndScheduleSuggestion(null);
    }
  }, [activeRoom, schedules, endScheduleSuggestion]);

  // Sync shared notes from Firebase into local textarea when updated by someone else
  useEffect(() => {
    const remoteNotes = activeRoom?.sharedNotes || '';
    if (remoteNotes !== lastRemoteNotesRef.current) {
      lastRemoteNotesRef.current = remoteNotes;
      setLocalNotesDraft(remoteNotes);
    }
  }, [activeRoom?.id, activeRoom?.sharedNotes]);

  // Elapsed call timer
  useEffect(() => {
    if (!callStartedAt) {
      setCallElapsedSec(0);
      return;
    }
    const tick = () => setCallElapsedSec(Math.max(0, Math.floor((Date.now() - callStartedAt) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [callStartedAt]);

  // Auto-scroll chat to bottom on new messages
  const chatMessages = useMemo(() => {
    if (!activeRoom?.messages) return [];
    return Object.values(activeRoom.messages).sort((a, b) => a.createdAt - b.createdAt);
  }, [activeRoom?.messages]);

  useEffect(() => {
    if (sideTab === 'CHAT') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages.length, sideTab]);

  // Prioritize room participants & recent chatters in @mention autocomplete
  const chatMentionActiveChatters = useMemo(() => {
    const ordered: string[] = [];
    const seen = new Set<string>();
    const addAcc = (acc?: string) => {
      if (!acc) return;
      const lower = acc.trim().toLowerCase();
      if (!lower || seen.has(lower)) return;
      seen.add(lower);
      ordered.push(acc.trim());
    };
    if (activeRoom?.participants) {
      Object.values(activeRoom.participants).forEach((p) => addAcc(p.account));
    }
    for (let i = chatMessages.length - 1; i >= 0; i--) {
      addAcc(chatMessages[i].senderAccount);
    }
    return ordered;
  }, [activeRoom?.participants, chatMessages]);

  // Listen to fullscreen exit via Esc (plus Escape key for CSS fullscreen fallback on iOS)
  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsStageFullscreen(active);
      if (active) setShowFsControls(true);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isCssFullscreen) {
        setIsCssFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isCssFullscreen]);

  const scheduleFsControlsHide = () => {
    if (fsHideTimerRef.current) clearTimeout(fsHideTimerRef.current);
    if (isHoveringFsDockRef.current) return;
    fsHideTimerRef.current = setTimeout(() => {
      if (!isHoveringFsDockRef.current) {
        setShowFsControls(false);
      }
    }, 3200);
  };

  useEffect(() => {
    if (!isInFullscreen) {
      if (fsHideTimerRef.current) clearTimeout(fsHideTimerRef.current);
      isHoveringFsDockRef.current = false;
      lastFsMousePosRef.current = null;
      setShowFsControls(true);
      return;
    }
    setShowFsControls(true);
    scheduleFsControlsHide();
    return () => {
      if (fsHideTimerRef.current) clearTimeout(fsHideTimerRef.current);
    };
  }, [isInFullscreen]);

  // Desktop: moving the mouse in fullscreen immediately reveals controls & resets auto-hide timer
  const handleFullscreenPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isInFullscreen) return;
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    const prev = lastFsMousePosRef.current;
    if (prev && Math.abs(prev.x - e.clientX) < 3 && Math.abs(prev.y - e.clientY) < 3) {
      return;
    }
    lastFsMousePosRef.current = { x: e.clientX, y: e.clientY };
    setShowFsControls(true);
    scheduleFsControlsHide();
  };

  // Mobile / Touch: tapping fullscreen stage toggles controls; Desktop: clicking keeps/reveals controls
  const handleFullscreenStageTap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isInFullscreen) return;
    const isFinePointer =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (isFinePointer && e.detail > 0) {
      setShowFsControls(true);
      scheduleFsControlsHide();
      return;
    }
    setShowFsControls((prev) => {
      const next = !prev;
      if (next) {
        scheduleFsControlsHide();
      } else if (fsHideTimerRef.current) {
        clearTimeout(fsHideTimerRef.current);
      }
      return next;
    });
  };

  const handleToggleFullscreen = () => {
    const el = stageContainerRef.current;
    if (!el) return;
    if (isInFullscreen) {
      setIsCssFullscreen(false);
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
      return;
    }
    if (typeof el.requestFullscreen === 'function') {
      el.requestFullscreen().catch(() => {
        setIsCssFullscreen(true);
        setShowFsControls(true);
      });
    } else {
      setIsCssFullscreen(true);
      setShowFsControls(true);
    }
  };

  const handleCopyRoomLink = (roomId: string) => {
    const url = `${window.location.origin}/meetings/${encodeURIComponent(roomId)}`;
    navigator.clipboard.writeText(url);
    setCopiedRoomId(roomId);
    setTimeout(() => setCopiedRoomId((prev) => (prev === roomId ? null : prev)), 2000);
  };

  const handleCreateRoomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoomTitle.trim() || isCreatingRoom) return;
    setIsCreatingRoom(true);
    try {
      const created = await createRoom({
        title: newRoomTitle.trim(),
        kind: 'urgent',
        description: newRoomDesc.trim() || undefined,
        isPrivate: newRoomPrivate,
        allowedAccounts: newRoomPrivate ? newRoomAllowedAccounts : undefined,
      });
      if (created) {
        setIsCreateModalOpen(false);
        setNewRoomTitle('');
        setNewRoomDesc('');
        setNewRoomPrivate(false);
        setNewRoomAllowedAccounts([]);
        setNewRoomMemberSearch('');
      }
    } finally {
      setIsCreatingRoom(false);
    }
  };

  const handleOpenEditRoom = (room: MeetingRoomRecord) => {
    setEditingRoom(room);
    setEditRoomTitle(room.title || '');
    setEditRoomDesc(room.description || '');
    setEditRoomPrivate(Boolean(room.isPrivate));
    setEditRoomAllowedAccounts(
      Array.isArray(room.allowedAccounts) ? room.allowedAccounts : []
    );
    setEditRoomMemberSearch('');
  };

  const handleEditRoomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoom || !editRoomTitle.trim() || isSavingEditRoom) return;
    setIsSavingEditRoom(true);
    try {
      const ok = await updateRoom(
        editingRoom.id,
        {
          title: editRoomTitle.trim(),
          description: editRoomDesc.trim(),
          isPrivate: editRoomPrivate,
          allowedAccounts: editRoomPrivate ? editRoomAllowedAccounts : [],
        },
        editingRoom
      );
      if (ok) {
        setEditingRoom(null);
      }
    } finally {
      setIsSavingEditRoom(false);
    }
  };

  const activeMemberUsers = useMemo(
    () => users.filter((u) => u && u.account && !isUserDisabled(u)),
    [users]
  );

  const handleOpenInviteModal = () => {
    setInviteSelectedAccounts([]);
    setInviteSearch('');
    setIsInviteModalOpen(true);
  };

  const handleSendRoomInvites = async () => {
    if (!activeRoom || inviteSelectedAccounts.length === 0 || isSendingInvite) return;
    setIsSendingInvite(true);
    try {
      const ok = await inviteUsersToRoom(activeRoom.id, inviteSelectedAccounts);
      if (ok) {
        setIsInviteModalOpen(false);
        setInviteSelectedAccounts([]);
        setInviteSearch('');
      }
    } finally {
      setIsSendingInvite(false);
    }
  };

  const renderPrivateAllowlistPicker = (opts: {
    selectedAccounts: string[];
    setSelectedAccounts: React.Dispatch<React.SetStateAction<string[]>>;
    search: string;
    setSearch: (v: string) => void;
    ownerAccount?: string;
  }) => {
    const ownerLower = (opts.ownerAccount || currentUser?.account || '').trim().toLowerCase();
    const selectedSet = new Set(opts.selectedAccounts.map((a) => a.toLowerCase()));
    if (ownerLower) selectedSet.add(ownerLower);
    const q = opts.search.trim().toLowerCase();

    const matchedUsers = activeMemberUsers.filter((u) => {
      if (!q) return true;
      return (
        (u.name || '').toLowerCase().includes(q) ||
        u.account.toLowerCase().includes(q) ||
        (u.specializations || []).some((s) => s.toLowerCase().includes(q))
      );
    });

    const toggleAcc = (account: string) => {
      const lower = account.toLowerCase();
      if (lower === ownerLower) return;
      opts.setSelectedAccounts((prev) => {
        const exists = prev.some((a) => a.toLowerCase() === lower);
        if (exists) return prev.filter((a) => a.toLowerCase() !== lower);
        return [...prev, account];
      });
    };

    const addTeam = (roleCode: string) => {
      const teamAccounts = activeMemberUsers
        .filter((u) => (u.specializations || []).some((sp) => isRoleMatched(sp, roleCode)))
        .map((u) => u.account);
      opts.setSelectedAccounts((prev) => {
        const map = new Map<string, string>();
        prev.forEach((a) => map.set(a.toLowerCase(), a));
        teamAccounts.forEach((a) => map.set(a.toLowerCase(), a));
        return Array.from(map.values());
      });
    };

    const chipAccounts = Array.from(selectedSet)
      .map((lower) => usersByAccountMap.get(lower)?.account || opts.selectedAccounts.find((a) => a.toLowerCase() === lower) || lower)
      .filter(Boolean);

    return (
      <div className="space-y-2.5 pt-2 border-t border-[#E8E9EF] dark:border-slate-700/80">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-semibold text-[#1D202A] dark:text-slate-200">
            Thành viên được phép vào ({chipAccounts.length})
          </span>
          <span className="text-[11px] text-[#838899]">
            Có thể mời thêm sau khi vào phòng
          </span>
        </div>

        {/* Selected Chips */}
        {chipAccounts.length > 0 && (
          <div className="flex items-center flex-wrap gap-1.5 max-h-[84px] overflow-y-auto custom-scrollbar">
            {chipAccounts.map((acc) => {
              const uObj = usersByAccountMap.get(acc.toLowerCase());
              const isOwnerChip = acc.toLowerCase() === ownerLower;
              return (
                <span
                  key={acc}
                  className="inline-flex items-center gap-1 pl-1 pr-2 py-0.5 rounded-full bg-white dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[11.5px] font-medium text-[#1D202A] dark:text-slate-200"
                >
                  <UserAvatar user={uObj} account={acc} size="xs" shape="circle" />
                  <span className="max-w-[120px] truncate">{uObj?.name || acc}</span>
                  {isOwnerChip ? (
                    <span className="text-[10px] text-[#838899] font-normal">(Chủ phòng)</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => toggleAcc(acc)}
                      className="text-[#838899] hover:text-[#FF4D4F] ml-0.5 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        )}

        {/* Search + Quick Team Pills */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#838899] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={opts.search}
            onChange={(e) => opts.setSearch(e.target.value)}
            placeholder="Tìm thành viên để mời..."
            className="w-full h-8 pl-8 pr-3 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 text-[12px] text-[#1D202A] dark:text-slate-100 placeholder-[#838899] focus:outline-none focus:border-[#1890FF]"
          />
        </div>

        {roles.length > 0 && !q && (
          <div className="flex items-center gap-1 flex-wrap">
            {roles.slice(0, 8).map((r) => (
              <button
                key={r.code}
                type="button"
                onClick={() => addTeam(r.code)}
                className="h-6 px-2 rounded-full bg-[#F3F4F7] dark:bg-slate-800 hover:bg-[rgba(24,144,255,0.12)] hover:text-[#1890FF] text-[10.5px] font-semibold text-[#5B6070] dark:text-slate-300 transition cursor-pointer"
              >
                + Team {r.code}
              </button>
            ))}
          </div>
        )}

        {/* Member Checklist */}
        <div className="max-h-[150px] overflow-y-auto rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-[#F3F4F7] dark:divide-slate-800 custom-scrollbar">
          {matchedUsers.length > 0 ? (
            matchedUsers.map((u) => {
              const lower = u.account.toLowerCase();
              const isSelected = selectedSet.has(lower);
              const isOwnerRow = lower === ownerLower;
              return (
                <button
                  key={u.account}
                  type="button"
                  disabled={isOwnerRow}
                  onClick={() => toggleAcc(u.account)}
                  className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left transition ${
                    isOwnerRow
                      ? 'opacity-70 cursor-default'
                      : 'hover:bg-[#F8FAFB] dark:hover:bg-slate-800 cursor-pointer'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <UserAvatar user={u} account={u.account} size="xs" shape="circle" />
                    <div className="min-w-0">
                      <div className="text-[12px] font-semibold text-[#1D202A] dark:text-slate-100 truncate leading-tight">
                        {u.name || u.account}
                      </div>
                      <div className="text-[10.5px] text-[#838899] truncate leading-tight">
                        @{u.account}
                        {u.specializations?.length ? ` · ${u.specializations.join(', ')}` : ''}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 transition ${
                      isSelected
                        ? 'bg-[#1890FF] border-[#1890FF] text-white'
                        : 'border-[#C7CBD6] dark:border-slate-600'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                  </span>
                </button>
              );
            })
          ) : (
            <div className="py-4 text-center text-[11.5px] text-[#838899]">
              Không tìm thấy thành viên phù hợp
            </div>
          )}
        </div>
      </div>
    );
  };

  const handleSendChat = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!chatInput.trim()) return;
    const text = chatInput;
    setChatInput('');
    await sendChatMessage(text);
  };

  const liveViewingSummary = viewingSummary
    ? summaries.find((s) => s.id === viewingSummary.id) || viewingSummary
    : null;

  const summaryDetailModal = (
    <MeetingNoteDetailModal
      summary={liveViewingSummary}
      onClose={() => setViewingSummary(null)}
      rooms={rooms}
      activeRoomId={activeRoomId}
      users={users}
      currentUser={currentUser}
      onJoinRoom={(rId, rMeta) => joinRoom(rId, rMeta)}
      onRestoreActiveRoom={() => setIsRoomMinimized(false)}
      onUpdateSummary={updateSummary}
      onAddComment={addSummaryComment}
      onDeleteComment={deleteSummaryComment}
      onCreateTaskFromActionItem={onCreateTaskFromActionItem}
    />
  );

  // In-room Invite Modal (replaces bare Copy Link button with interactive member picker + optional copy link)
  const inviteModal = (() => {
    if (!isInviteModalOpen || !activeRoom) return null;
    const liveAccountsSet = new Set(
      Object.values(activeRoom.participants || {})
        .map((p) => (p?.account || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const activeSchedForInvite = getActiveScheduleForRoom(activeRoom.id, schedules, nowClockMs);
    const alreadyInvitedSet = new Set<string>([
      ...(activeRoom.allowedAccounts || []).map((a) => a.trim().toLowerCase()),
      ...(activeSchedForInvite?.schedule.invitedAccounts || []).map((a) => a.trim().toLowerCase()),
    ]);
    const selectedSet = new Set(inviteSelectedAccounts.map((a) => a.toLowerCase()));
    const q = inviteSearch.trim().toLowerCase();

    const filteredInviteUsers = activeMemberUsers
      .filter((u) => {
        if (!q) return true;
        return (
          (u.name || '').toLowerCase().includes(q) ||
          u.account.toLowerCase().includes(q) ||
          (u.specializations || []).some((s) => s.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => {
        const aIn = liveAccountsSet.has(a.account.toLowerCase()) ? 1 : 0;
        const bIn = liveAccountsSet.has(b.account.toLowerCase()) ? 1 : 0;
        if (aIn !== bIn) return aIn - bIn; // Put people NOT yet in call at top
        return (a.name || a.account).localeCompare(b.name || b.account, 'vi');
      });

    const toggleInviteAcc = (account: string) => {
      const lower = account.toLowerCase();
      if (liveAccountsSet.has(lower)) return;
      setInviteSelectedAccounts((prev) =>
        prev.some((a) => a.toLowerCase() === lower)
          ? prev.filter((a) => a.toLowerCase() !== lower)
          : [...prev, account]
      );
    };

    const selectInviteTeam = (roleCode: string) => {
      const teamAccs = activeMemberUsers
        .filter(
          (u) =>
            (u.specializations || []).some((sp) => isRoleMatched(sp, roleCode)) &&
            !liveAccountsSet.has(u.account.toLowerCase())
        )
        .map((u) => u.account);
      setInviteSelectedAccounts((prev) => {
        const map = new Map<string, string>();
        prev.forEach((a) => map.set(a.toLowerCase(), a));
        teamAccs.forEach((a) => map.set(a.toLowerCase(), a));
        return Array.from(map.values());
      });
    };

    const isPrivateActiveRoom = Boolean(
      activeRoom.isPrivate || activeSchedForInvite?.schedule.isPrivate
    );

    return (
      <Modal
        isOpen={isInviteModalOpen}
        onClose={() => setIsInviteModalOpen(false)}
        title={`Mời vào "${activeRoom.title}"`}
        description={
          isPrivateActiveRoom
            ? 'Phòng riêng tư (Private) — chỉ những thành viên được mời mới có thể vào phòng'
            : 'Chọn thành viên để gửi thông báo mời tham gia phòng họp ngay'
        }
        size="sm"
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <button
              type="button"
              onClick={() => handleCopyRoomLink(activeRoom.id)}
              className="h-9 px-3 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-[#F8FAFB] dark:hover:bg-slate-700 text-[#5B6070] dark:text-slate-200 text-[12px] font-medium inline-flex items-center gap-1.5 transition cursor-pointer"
              title="Sao chép đường dẫn phòng họp"
            >
              {copiedRoomId === activeRoom.id ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#0AB185]" />
                  <span className="text-[#0AB185]">Đã chép link</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy link</span>
                </>
              )}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsInviteModalOpen(false)}
                className="saho-modal-btn-secondary"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={inviteSelectedAccounts.length === 0 || isSendingInvite}
                onClick={handleSendRoomInvites}
                className="saho-modal-btn-primary inline-flex items-center gap-1.5"
              >
                {isSendingInvite ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UserPlus className="w-3.5 h-3.5" />
                )}
                <span>
                  Gửi lời mời{inviteSelectedAccounts.length > 0 ? ` (${inviteSelectedAccounts.length})` : ''}
                </span>
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-3">
          {isPrivateActiveRoom && (
            <div className="px-3 py-2 rounded-[8px] bg-[rgba(245,158,11,0.10)] border border-[#F59E0B]/30 text-[#B45309] dark:text-amber-300 text-[11.5px] flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Thành viên được mời sẽ tự động được cấp quyền vào phòng riêng tư này.</span>
            </div>
          )}

          {/* Selected Invite Chips */}
          {inviteSelectedAccounts.length > 0 && (
            <div className="flex items-center flex-wrap gap-1.5 max-h-[80px] overflow-y-auto custom-scrollbar">
              {inviteSelectedAccounts.map((acc) => {
                const uObj = usersByAccountMap.get(acc.toLowerCase());
                return (
                  <span
                    key={acc}
                    className="inline-flex items-center gap-1 pl-1 pr-2 py-0.5 rounded-full bg-[rgba(24,144,255,0.10)] border border-[#1890FF]/30 text-[11.5px] font-semibold text-[#1890FF]"
                  >
                    <UserAvatar user={uObj} account={acc} size="xs" shape="circle" />
                    <span className="max-w-[120px] truncate">{uObj?.name || acc}</span>
                    <button
                      type="button"
                      onClick={() => toggleInviteAcc(acc)}
                      className="text-[#1890FF]/70 hover:text-[#FF4D4F] ml-0.5 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          {/* Search box */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#838899] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              autoFocus
              value={inviteSearch}
              onChange={(e) => setInviteSearch(e.target.value)}
              placeholder="Tìm tên, @account hoặc chuyên môn..."
              className="w-full h-9 pl-8.5 pr-3 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 text-[12.5px] text-[#1D202A] dark:text-slate-100 placeholder-[#838899] focus:outline-none focus:border-[#1890FF]"
            />
          </div>

          {/* Quick team select pills */}
          {roles.length > 0 && !q && (
            <div className="flex items-center gap-1 flex-wrap">
              {roles.slice(0, 8).map((r) => (
                <button
                  key={r.code}
                  type="button"
                  onClick={() => selectInviteTeam(r.code)}
                  className="h-6 px-2 rounded-full bg-[#F3F4F7] dark:bg-slate-800 hover:bg-[rgba(24,144,255,0.12)] hover:text-[#1890FF] text-[10.5px] font-semibold text-[#5B6070] dark:text-slate-300 transition cursor-pointer"
                >
                  + Team {r.code}
                </button>
              ))}
            </div>
          )}

          {/* Member list */}
          <div className="max-h-[250px] overflow-y-auto rounded-[10px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-[#F3F4F7] dark:divide-slate-800 custom-scrollbar">
            {filteredInviteUsers.length > 0 ? (
              filteredInviteUsers.map((u) => {
                const lower = u.account.toLowerCase();
                const isInRoom = liveAccountsSet.has(lower);
                const isAlreadyAllowed = alreadyInvitedSet.has(lower);
                const isChecked = selectedSet.has(lower);
                return (
                  <button
                    key={u.account}
                    type="button"
                    disabled={isInRoom}
                    onClick={() => toggleInviteAcc(u.account)}
                    className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition ${
                      isInRoom
                        ? 'opacity-55 cursor-default bg-[#FAFBFD] dark:bg-slate-800/40'
                        : isChecked
                        ? 'bg-[rgba(24,144,255,0.06)] cursor-pointer'
                        : 'hover:bg-[#F8FAFB] dark:hover:bg-slate-800 cursor-pointer'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <UserAvatar user={u} account={u.account} size="xs" shape="circle" />
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100 truncate leading-tight flex items-center gap-1.5">
                          <span className="truncate">{u.name || u.account}</span>
                          {isInRoom ? (
                            <span className="px-1.5 py-0.5 rounded-full bg-[rgba(10,177,133,0.14)] text-[#088E6A] dark:text-emerald-300 text-[9.5px] font-semibold shrink-0">
                              Đang họp
                            </span>
                          ) : isAlreadyAllowed ? (
                            <span className="px-1.5 py-0.5 rounded-full bg-[rgba(24,144,255,0.12)] text-[#1890FF] text-[9.5px] font-semibold shrink-0">
                              Đã mời
                            </span>
                          ) : null}
                        </div>
                        <div className="text-[11px] text-[#838899] truncate leading-tight">
                          @{u.account}
                          {u.specializations?.length ? ` · ${u.specializations.join(', ')}` : ''}
                        </div>
                      </div>
                    </div>

                    {!isInRoom && (
                      <span
                        className={`w-4.5 h-4.5 rounded-[5px] border flex items-center justify-center shrink-0 transition ${
                          isChecked
                            ? 'bg-[#1890FF] border-[#1890FF] text-white'
                            : 'border-[#C7CBD6] dark:border-slate-600'
                        }`}
                      >
                        {isChecked && <Check className="w-3 h-3" />}
                      </span>
                    )}
                  </button>
                );
              })
            ) : (
              <div className="py-6 text-center text-[12px] text-[#838899]">
                Không tìm thấy thành viên phù hợp
              </div>
            )}
          </div>
        </div>
      </Modal>
    );
  })();

  // =========================================================================
  // ACTIVE ROOM VIEW — Matching reference layout 100% with Saho Figma tokens
  // =========================================================================
  if (activeRoomId && activeRoom && !isRoomMinimized) {
    const participantsList: MeetingParticipant[] = Object.values(activeRoom.participants || {})
      .filter((p): p is MeetingParticipant => Boolean(p && p.peerId && p.account))
      .sort((a, b) => {
        // Screen sharer first, then self, then speaking, then joined time
        if (Boolean(a.isScreenSharing) !== Boolean(b.isScreenSharing)) {
          return a.isScreenSharing ? -1 : 1;
        }
        if (a.peerId === myPeerId) return -1;
        if (b.peerId === myPeerId) return 1;
        return (a.joinedAt || 0) - (b.joinedAt || 0);
      });

    const anyRecording =
      isRecording || participantsList.some((p) => Boolean(p.isRecording));

    const canMuteOthers = Boolean(
      isUserAdminOrPM(currentUser) ||
      currentUser?.role === 'Leader' ||
      (currentUser?.account &&
        activeRoom.createdByAccount &&
        activeRoom.createdByAccount.toLowerCase() === currentUser.account.toLowerCase())
    );

    // Resolve Main Stage target: active screen share > pinned peer > active speaker > first participant
    const getScreenStreamForPeer = (p: MeetingParticipant): MediaStream | null => {
      if (p.peerId === myPeerId) return localScreenStream;
      return remoteMediaMap[p.peerId]?.screenStream || null;
    };

    const getCameraStreamForPeer = (p: MeetingParticipant): MediaStream | null => {
      if (p.peerId === myPeerId) return localCameraStream;
      return remoteMediaMap[p.peerId]?.cameraStream || null;
    };

    const pinnedPeer = pinnedPeerId
      ? participantsList.find((p) => p.peerId === pinnedPeerId) || null
      : null;

    const mySafeAccountKey = (currentUser?.account || '')
      .trim()
      .toLowerCase()
      .replace(/[.#$/\[\]]/g, '_');

    const wbMeta = activeRoom.whiteboardMeta;
    const isRoomWhiteboardOpen = Boolean(wbMeta?.isOpen);
    const isMySharedWhiteboard =
      isRoomWhiteboardOpen &&
      Boolean(wbMeta?.openedByAccount) &&
      Boolean(currentUser?.account) &&
      wbMeta!.openedByAccount!.trim().toLowerCase() ===
        currentUser!.account.trim().toLowerCase();

    const activeWhiteboardView: 'none' | 'personal' | 'shared-by-me' | 'shared-by-other' = pinnedPeer
      ? 'none'
      : isMySharedWhiteboard
      ? 'shared-by-me'
      : isRoomWhiteboardOpen && !isSharedWhiteboardHiddenLocally && !preferPersonalWhileShared
      ? 'shared-by-other'
      : isPersonalWhiteboardOpen
      ? 'personal'
      : 'none';

    const isWhiteboardVisible = activeWhiteboardView !== 'none';
    const activeBoardOwnerKey =
      activeWhiteboardView === 'shared-by-other'
        ? wbMeta?.boardOwnerKey || undefined
        : mySafeAccountKey || undefined;

    const handleShareWhiteboardToRoom = async () => {
      const now = Date.now();
      if (now - lastWhiteboardShareToggleAtRef.current < 2500) {
        sahoToast.info('Vui lòng đợi vài giây trước khi chia sẻ lại bảng vẽ');
        return;
      }
      lastWhiteboardShareToggleAtRef.current = now;
      setPinnedPeerId(null);
      setPreferPersonalWhileShared(false);
      setIsPersonalWhiteboardOpen(true);
      await setRoomWhiteboardOpen(true, mySafeAccountKey);
      sahoToast.success('Đã mở bảng vẽ cho mọi người trong phòng cùng xem');
    };

    const handleStopSharingWhiteboard = async () => {
      if (isMySharedWhiteboard) {
        setIsPersonalWhiteboardOpen(true);
        await setRoomWhiteboardOpen(false);
        sahoToast.info('Đã dừng chia sẻ — bảng vẽ chuyển về chế độ cá nhân');
      } else {
        await setRoomWhiteboardOpen(false);
        sahoToast.info('Đã tắt chia sẻ bảng vẽ cho cả phòng');
      }
    };

    const handleCloseWhiteboard = async () => {
      if (activeWhiteboardView === 'personal') {
        setIsPersonalWhiteboardOpen(false);
      } else if (activeWhiteboardView === 'shared-by-me') {
        setIsPersonalWhiteboardOpen(false);
        await setRoomWhiteboardOpen(false);
      } else if (activeWhiteboardView === 'shared-by-other') {
        setIsSharedWhiteboardHiddenLocally(true);
      }
    };

    const handleToggleWhiteboardDock = async () => {
      if (activeWhiteboardView === 'personal') {
        setIsPersonalWhiteboardOpen(false);
      } else if (activeWhiteboardView === 'shared-by-me') {
        setIsPersonalWhiteboardOpen(false);
        await setRoomWhiteboardOpen(false);
      } else if (activeWhiteboardView === 'shared-by-other') {
        setIsSharedWhiteboardHiddenLocally(true);
        setIsPersonalWhiteboardOpen(false);
      } else {
        setPinnedPeerId(null);
        if (isRoomWhiteboardOpen && !isMySharedWhiteboard) {
          setIsSharedWhiteboardHiddenLocally(false);
          setPreferPersonalWhileShared(false);
        } else {
          setIsPersonalWhiteboardOpen(true);
        }
      }
    };

    // Active screen sharers ordered stably by join time
    const screenSharers = participantsList
      .filter((p) => Boolean(getScreenStreamForPeer(p)))
      .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));

    // Sticky LRU speaker rank (lower index = spoke more recently)
    const speakerRankMap = new Map<string, number>();
    recentSpeakerOrder.forEach((id, idx) => speakerRankMap.set(id, idx));
    const getSpeakerRank = (peerId: string): number =>
      speakerRankMap.has(peerId) ? speakerRankMap.get(peerId)! : Number.MAX_SAFE_INTEGER;

    // Completely fixed, non-jumping order for 1–4 participant layouts
    const sortFixedParticipants = (list: MeetingParticipant[]): MeetingParticipant[] =>
      [...list].sort((a, b) => {
        if (a.peerId === myPeerId && b.peerId !== myPeerId) return 1;
        if (b.peerId === myPeerId && a.peerId !== myPeerId) return -1;
        const joinDiff = (a.joinedAt || 0) - (b.joinedAt || 0);
        if (joinDiff !== 0) return joinDiff;
        return a.peerId.localeCompare(b.peerId);
      });

    const sortBottomStripPeers = (list: MeetingParticipant[]): MeetingParticipant[] =>
      [...list].sort((a, b) => {
        // 1. Raised hand ALWAYS jumps to the very front of the bottom strip
        if (Boolean(a.isHandRaised) !== Boolean(b.isHandRaised)) {
          return a.isHandRaised ? -1 : 1;
        }
        // 2. Other active screen sharers (3rd+ sharer or unpinned sharer)
        const aScreen = Boolean(getScreenStreamForPeer(a));
        const bScreen = Boolean(getScreenStreamForPeer(b));
        if (aScreen !== bScreen) return aScreen ? -1 : 1;
        // 3. Most recently spoken (sticky LRU — stays in place after finishing)
        const rankDiff = getSpeakerRank(a.peerId) - getSpeakerRank(b.peerId);
        if (rankDiff !== 0) return rankDiff;
        // 4. Camera on
        const aCam = Boolean(getCameraStreamForPeer(a));
        const bCam = Boolean(getCameraStreamForPeer(b));
        if (aCam !== bCam) return aCam ? -1 : 1;
        // 5. Others before self, then joinedAt
        if (a.peerId === myPeerId && b.peerId !== myPeerId) return 1;
        if (b.peerId === myPeerId && a.peerId !== myPeerId) return -1;
        const joinDiff = (a.joinedAt || 0) - (b.joinedAt || 0);
        if (joinDiff !== 0) return joinDiff;
        return a.peerId.localeCompare(b.peerId);
      });

    // Adaptive Bento Layout resolver:
    // - Pinned peer -> zooms full main stage; everyone else in bottom strip (Raised Hand first)
    // - 1 screen share -> auto-zooms main stage; everyone else in bottom strip (Raised Hand first)
    // - 2+ screen shares -> first 2 side-by-side 50/50 split; 3rd+ sharers & others in bottom strip
    // - 0 screen shares:
    //     * 1 person  -> 1 fixed hero card
    //     * 2 people  -> 2 fixed 50/50 side-by-side cards (no bottom strip)
    //     * 3 people  -> fixed Bento (50% left full-height + 2 stacked right 50/50)
    //     * 4 people  -> fixed 2x2 grid
    //     * 5+ people -> sticky LRU recent-speaker ordering (top 6 in Bento grid + rest in bottom strip)
    let mainStagePeers: MeetingParticipant[] = [];
    let bottomStripPeers: MeetingParticipant[] = [];
    let isSplitScreenMode = false;

    if (isWhiteboardVisible) {
      mainStagePeers = [];
      bottomStripPeers = sortBottomStripPeers(participantsList);
    } else if (pinnedPeer) {
      mainStagePeers = [pinnedPeer];
      bottomStripPeers = sortBottomStripPeers(
        participantsList.filter((p) => p.peerId !== pinnedPeer.peerId)
      );
    } else if (screenSharers.length === 1) {
      mainStagePeers = [screenSharers[0]];
      bottomStripPeers = sortBottomStripPeers(
        participantsList.filter((p) => p.peerId !== screenSharers[0].peerId)
      );
    } else if (screenSharers.length >= 2) {
      isSplitScreenMode = true;
      mainStagePeers = [screenSharers[0], screenSharers[1]];
      const mainIds = new Set(mainStagePeers.map((p) => p.peerId));
      bottomStripPeers = sortBottomStripPeers(
        participantsList.filter((p) => !mainIds.has(p.peerId))
      );
    } else if (participantsList.length <= 4) {
      mainStagePeers = sortFixedParticipants(participantsList);
      bottomStripPeers = [];
    } else {
      const bentoOrdered = [...participantsList].sort((a, b) => {
        if (Boolean(a.isHandRaised) !== Boolean(b.isHandRaised)) {
          return a.isHandRaised ? -1 : 1;
        }
        const rankDiff = getSpeakerRank(a.peerId) - getSpeakerRank(b.peerId);
        if (rankDiff !== 0) return rankDiff;
        const aCam = Boolean(getCameraStreamForPeer(a));
        const bCam = Boolean(getCameraStreamForPeer(b));
        if (aCam !== bCam) return aCam ? -1 : 1;
        if (a.peerId === myPeerId && b.peerId !== myPeerId) return 1;
        if (b.peerId === myPeerId && a.peerId !== myPeerId) return -1;
        const joinDiff = (a.joinedAt || 0) - (b.joinedAt || 0);
        if (joinDiff !== 0) return joinDiff;
        return a.peerId.localeCompare(b.peerId);
      });
      mainStagePeers = bentoOrdered.slice(0, 6);
      const mainIds = new Set(mainStagePeers.map((p) => p.peerId));
      bottomStripPeers = sortBottomStripPeers(
        participantsList.filter((p) => !mainIds.has(p.peerId))
      );
    }

    const stagePeer: MeetingParticipant | null = mainStagePeers[0] || null;
    const stageScreenStream = stagePeer ? getScreenStreamForPeer(stagePeer) : null;

    const getBentoGridClass = (count: number, splitScreens: boolean): string => {
      if (count <= 1) return 'grid-cols-1 grid-rows-1';
      if (count === 2) {
        return splitScreens
          ? 'grid-cols-1 md:grid-cols-2 grid-rows-2 md:grid-rows-1'
          : 'grid-cols-1 md:grid-cols-2 grid-rows-2 md:grid-rows-1';
      }
      if (count === 3) return 'grid-cols-1 md:grid-cols-2 md:grid-rows-2';
      if (count === 4) return 'grid-cols-2 grid-rows-2';
      if (count === 5) return 'grid-cols-2 md:grid-cols-6 md:grid-rows-2';
      return 'grid-cols-2 lg:grid-cols-3 lg:grid-rows-2';
    };

    const getBentoTileSpanClass = (count: number, idx: number): string => {
      if (count === 3 && idx === 0) return 'md:row-span-2';
      if (count === 5) return idx < 3 ? 'md:col-span-2' : 'md:col-span-3';
      return '';
    };

    const linkedMilestone = activeRoom.relatedMilestoneId
      ? milestonesByIdMap.get(activeRoom.relatedMilestoneId)
      : undefined;

    const roomSummaries = summaries.filter((s) => s.roomId === activeRoom.id);

    const speakerDeviceItems: ActionMenuItem[] = canSelectAudioOutput
      ? [
          {
            key: '__default_speaker__',
            label: 'Mặc định hệ thống',
            icon: <Volume2 className="w-3.5 h-3.5" />,
            active: !selectedAudioOutputDeviceId,
            badge: !selectedAudioOutputDeviceId ? (
              <Check className="w-3.5 h-3.5 text-[#1890FF]" />
            ) : undefined,
            onClick: () => selectAudioOutputDevice(''),
          },
          ...audioOutputDevices
            .filter((d) => Boolean(d.deviceId && d.deviceId.trim()))
            .map((d, idx) => ({
              key: d.deviceId,
              label: d.label || `Loa ${idx + 1}`,
              icon: <Volume2 className="w-3.5 h-3.5" />,
              active: selectedAudioOutputDeviceId === d.deviceId,
              badge:
                selectedAudioOutputDeviceId === d.deviceId ? (
                  <Check className="w-3.5 h-3.5 text-[#1890FF]" />
                ) : undefined,
              onClick: () => selectAudioOutputDevice(d.deviceId),
            })),
        ]
      : [
          {
            key: '__unsupported_speaker__',
            label: 'Trình duyệt dùng loa mặc định của thiết bị',
            icon: <Volume2 className="w-3.5 h-3.5" />,
            disabled: true,
            onClick: () => {},
          },
        ];

    const micDeviceItems: ActionMenuItem[] = [
      {
        key: '__default_mic__',
        label: 'Mặc định hệ thống',
        icon: <Mic className="w-3.5 h-3.5" />,
        active: !selectedAudioDeviceId,
        badge: !selectedAudioDeviceId ? <Check className="w-3.5 h-3.5 text-[#1890FF]" /> : undefined,
        onClick: () => selectAudioDevice(''),
      },
      ...audioDevices
        .filter((d) => Boolean(d.deviceId && d.deviceId.trim()))
        .map((d, idx) => ({
          key: d.deviceId,
          label: d.label || `Micro ${idx + 1}`,
          icon: <Mic className="w-3.5 h-3.5" />,
          active: selectedAudioDeviceId === d.deviceId,
          badge:
            selectedAudioDeviceId === d.deviceId ? (
              <Check className="w-3.5 h-3.5 text-[#1890FF]" />
            ) : undefined,
          onClick: () => selectAudioDevice(d.deviceId),
        })),
    ];

    const camDeviceItems: ActionMenuItem[] = [
      {
        key: '__default_cam__',
        label: 'Mặc định hệ thống',
        icon: <Video className="w-3.5 h-3.5" />,
        active: !selectedVideoDeviceId,
        badge: !selectedVideoDeviceId ? <Check className="w-3.5 h-3.5 text-[#1890FF]" /> : undefined,
        onClick: () => selectVideoDevice(''),
      },
      ...videoDevices
        .filter((d) => Boolean(d.deviceId && d.deviceId.trim()))
        .map((d, idx) => ({
          key: d.deviceId,
          label: d.label || `Camera ${idx + 1}`,
          icon: <Video className="w-3.5 h-3.5" />,
          active: selectedVideoDeviceId === d.deviceId,
          badge:
            selectedVideoDeviceId === d.deviceId ? (
              <Check className="w-3.5 h-3.5 text-[#1890FF]" />
            ) : undefined,
          onClick: () => selectVideoDevice(d.deviceId),
        })),
    ];

    const roomSwitcherItems: ActionMenuItem[] = rooms.map((r) => {
      const pCount = Object.values(r.participants || {}).filter(
        (p) => Boolean(p && p.peerId && p.account)
      ).length;
      const isCurrent = r.id === activeRoom.id;
      return {
        key: r.id,
        label: r.title,
        active: isCurrent,
        icon:
          r.kind === 'all-hands' ? (
            <Users className="w-3.5 h-3.5" />
          ) : (
            <Video className="w-3.5 h-3.5" />
          ),
        badge: isCurrent ? (
          <Check className="w-3.5 h-3.5 text-[#1890FF]" />
        ) : pCount > 0 ? (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[rgba(10,177,133,0.14)] text-[#0AB185] text-[10px] font-bold tabular-nums">
            <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185]" />
            {pCount}
          </span>
        ) : undefined,
        onClick: () => {
          if (!isCurrent) {
            joinRoom(r.id, r);
          }
        },
      };
    });

    const screenShareMenuItems: ActionMenuItem[] = isScreenSharing
      ? [
        {
          key: 'switch-screen-picker',
          label: 'Đổi sang màn hình / cửa sổ khác...',
          icon: <RefreshCw className="w-3.5 h-3.5 text-[#1890FF]" />,
          onClick: () => switchScreenShare(),
        },
        {
          key: 'switch-screen-current-tab',
          label: 'Đổi sang chính tab Saho Task này',
          icon: <Maximize2 className="w-3.5 h-3.5 text-[#0AB185]" />,
          badge: (
            <span className="px-1.5 py-0.5 rounded bg-[rgba(10,177,133,0.12)] text-[#0AB185] text-[10px] font-bold">
              Tab này
            </span>
          ),
          onClick: () => switchScreenShare({ preferCurrentTab: true }),
        },
        {
          key: 'stop-screen-share',
          label: 'Dừng chia sẻ màn hình',
          icon: <MonitorOff className="w-3.5 h-3.5" />,
          danger: true,
          dividerBefore: true,
          onClick: () => toggleScreenShare(),
        },
      ]
      : [
        {
          key: 'start-screen-picker',
          label: 'Chọn tab / cửa sổ / toàn màn hình...',
          icon: <MonitorUp className="w-3.5 h-3.5 text-[#1890FF]" />,
          onClick: () => toggleScreenShare(),
        },
        {
          key: 'start-screen-current-tab',
          label: 'Chia sẻ chính tab Saho Task này',
          icon: <Maximize2 className="w-3.5 h-3.5 text-[#0AB185]" />,
          badge: (
            <span className="px-1.5 py-0.5 rounded bg-[rgba(10,177,133,0.12)] text-[#0AB185] text-[10px] font-bold">
              Tab này
            </span>
          ),
          onClick: () => toggleScreenShare({ preferCurrentTab: true }),
        },
      ];

    const recordMenuItems: ActionMenuItem[] = [
      ...(screenSharers.length > 0
        ? screenSharers.map((sp) => {
          const isSelfShare = sp.peerId === myPeerId;
          return {
            key: `rec-screen-${sp.peerId}`,
            label: isSelfShare ? 'Chỉ màn hình bạn đang chia sẻ' : `Chỉ màn hình của ${sp.name}`,
            icon: <MonitorUp className="w-3.5 h-3.5 text-[#1890FF]" />,
            badge: (
              <span className="px-1.5 py-0.5 rounded bg-[rgba(24,144,255,0.12)] text-[#1890FF] text-[10px] font-bold">
                Trực tiếp
              </span>
            ),
            onClick: () =>
              startLocalRecording({
                mode: 'peer-screen',
                targetPeerId: sp.peerId,
                targetLabel: isSelfShare ? 'Màn hình của bạn' : `Màn hình của ${sp.name}`,
              }),
          };
        })
        : [
          {
            key: 'rec-screen-empty',
            label: 'Chưa có ai chia sẻ màn hình',
            icon: <MonitorOff className="w-3.5 h-3.5 text-[#838899]" />,
            disabled: true,
            onClick: () => { },
          },
        ]),
      {
        key: 'rec-current-tab',
        label: 'Chỉ trang phòng họp này',
        icon: <Maximize2 className="w-3.5 h-3.5 text-[#0AB185]" />,
        dividerBefore: true,
        badge: (
          <span className="px-1.5 py-0.5 rounded bg-[rgba(10,177,133,0.12)] text-[#0AB185] text-[10px] font-bold">
            Tab này
          </span>
        ),
        onClick: () =>
          startLocalRecording({
            mode: 'current-tab',
            targetLabel: 'Trang phòng họp này',
          }),
      },
      {
        key: 'rec-picker',
        label: 'Chọn cửa sổ / Toàn màn hình khác...',
        icon: <CircleDot className="w-3.5 h-3.5 text-[#838899]" />,
        onClick: () =>
          startLocalRecording({
            mode: 'picker',
            targetLabel: 'Màn hình / Cửa sổ',
          }),
      },
    ];

    const moreMenuItems: ActionMenuItem[] = [
      {
        key: 'minimize',
        label: 'Thu nhỏ về danh sách phòng họp',
        icon: <Minimize2 className="w-3.5 h-3.5" />,
        onClick: () => {
          setIsRoomMinimized(true);
        },
      },
      {
        key: 'copy-link',
        label: copiedRoomId === activeRoom.id ? 'Đã sao chép link phòng' : 'Sao chép link mời họp',
        icon: copiedRoomId === activeRoom.id ? <Check className="w-3.5 h-3.5 text-[#0AB185]" /> : <Copy className="w-3.5 h-3.5" />,
        onClick: () => handleCopyRoomLink(activeRoom.id),
      },
      {
        key: 'ai-audio',
        label: isAiAudioCapturing ? 'Dừng AI Record' : 'Bật AI Record',
        icon: <Radio className={`w-3.5 h-3.5 ${isAiAudioCapturing ? 'text-[#FF4D4F]' : ''}`} />,
        onClick: handleToggleAiRecord,
      },
      {
        key: 'fullscreen',
        label: isInFullscreen ? 'Thoát toàn màn hình' : 'Phóng to màn hình chính',
        icon: isInFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />,
        onClick: handleToggleFullscreen,
      },
    ];

    return (
      <div className="flex flex-col gap-2 sm:gap-3 h-[calc(100dvh-132px)] sm:h-[calc(100dvh-136px)] lg:h-[calc(100dvh-80px)] min-h-[420px] sm:min-h-[500px] w-full">
        {/* TOP MEETING INFO BAR (compact single-row on mobile, full metadata on desktop) */}
        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] px-2.5 sm:px-4 py-2 sm:py-2.5 flex items-center justify-between gap-2 sm:gap-3 shadow-[0_1px_2px_rgba(29,32,42,0.03)] shrink-0">
          <div className="flex items-center gap-1.5 sm:gap-2.5 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setIsRoomMinimized(true)}
              className="h-8 px-2 sm:px-2.5 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800 text-[#838899] hover:text-[#1890FF] hover:border-[#1890FF] text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
              title="Thu nhỏ về danh sách phòng họp (không ngắt cuộc gọi)"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Thu nhỏ</span>
            </button>

            <ActionMenu
              items={roomSwitcherItems}
              align="left"
              menuWidth={280}
              title="Chuyển nhanh sang phòng họp khác"
              ariaLabel="Chuyển nhanh phòng họp"
              buttonClassName="!w-auto !shrink min-w-0 max-w-full h-8 px-1.5 sm:px-2.5 rounded-[8px] text-[#1D202A] dark:text-slate-100 hover:bg-[#F3F4F7] dark:hover:bg-slate-800 border border-transparent hover:border-[#E8E9EF] dark:hover:border-slate-700"
              activeButtonClassName="!w-auto !shrink min-w-0 max-w-full h-8 px-1.5 sm:px-2.5 rounded-[8px] bg-[#F3F4F7] dark:bg-slate-800 text-[#1890FF] border border-[#1890FF]/40"
              triggerIcon={(open) => (
                <span className="inline-flex items-center gap-1 sm:gap-1.5 min-w-0 max-w-[125px] sm:max-w-[200px] md:max-w-[240px]">
                  <span className="text-[13px] sm:text-[13.5px] font-semibold truncate" title={activeRoom.title}>
                    {activeRoom.title}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[#838899] shrink-0 transition-transform duration-150 ${open ? 'rotate-180 text-[#1890FF]' : ''
                      }`}
                  />
                </span>
              )}
              header={
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#838899]">
                  <span>Danh sách phòng họp</span>
                  <span className="font-mono">{rooms.length}</span>
                </div>
              }
              footer={
                <button
                  type="button"
                  onClick={() => setIsRoomMinimized(true)}
                  className="w-full py-1 text-center text-[11.5px] font-semibold text-[#1890FF] hover:underline cursor-pointer"
                >
                  Xem danh sách phòng &amp; Lịch họp
                </button>
              }
            />

            {linkedMilestone && (
              <span className="hidden lg:inline-flex shrink-0">
                <SahoStatusTag variant="purple" shape="tag" size="sm">
                  <Flag className="w-3 h-3" />
                  <span className="max-w-[160px] truncate">{linkedMilestone.title}</span>
                </SahoStatusTag>
              </span>
            )}

            {(activeRoom.isPrivate || activeRoomSchedule?.schedule.isPrivate) && (
              <span className="shrink-0">
                <SahoTooltip
                  content="Phòng họp riêng tư — chỉ thành viên được mời mới có thể tham gia"
                  placement="bottom"
                >
                  <span className="h-7 px-2 rounded-[6px] bg-[rgba(245,158,11,0.12)] border border-[#F59E0B]/35 text-[#B45309] dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0">
                    <Lock className="w-3 h-3" />
                    <span className="hidden md:inline">Private</span>
                  </span>
                </SahoTooltip>
              </span>
            )}

            <span className="shrink-0">
              <SahoTooltip content="Mời thành viên tham gia phòng họp" placement="bottom">
                <button
                  type="button"
                  onClick={handleOpenInviteModal}
                  className="h-7 px-2 sm:px-2.5 rounded-[6px] bg-[rgba(24,144,255,0.10)] hover:bg-[rgba(24,144,255,0.18)] border border-[#1890FF]/25 text-[#1890FF] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer active:scale-95 shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Invite</span>
                </button>
              </SahoTooltip>
            </span>

            {isRoomWhiteboardOpen &&
              !isMySharedWhiteboard &&
              activeWhiteboardView !== 'shared-by-other' && (
                <span className="shrink-0">
                  <SahoTooltip
                    content={`Quay lại xem bảng vẽ của ${wbMeta?.openedByName || 'phòng'}`}
                    placement="bottom"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setPinnedPeerId(null);
                        setIsSharedWhiteboardHiddenLocally(false);
                        setPreferPersonalWhileShared(false);
                      }}
                      className="h-7 px-2.5 rounded-[6px] bg-[rgba(24,144,255,0.12)] hover:bg-[rgba(24,144,255,0.2)] border border-[#1890FF]/35 text-[#1890FF] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
                    >
                      <PenTool className="w-3 h-3 shrink-0" />
                      <span className="max-w-[120px] sm:max-w-none truncate">
                        Bảng vẽ của {wbMeta?.openedByName || 'phòng'} · Xem
                      </span>
                    </button>
                  </SahoTooltip>
                </span>
              )}

            {(activeRoomSchedule || activeBookedWaitingSchedule) && (() => {
              const displaySched = activeRoomSchedule || activeBookedWaitingSchedule!;
              const myAccLower = (currentUser?.account || '').trim().toLowerCase();
              const mySafeKey = myAccLower.replace(/[.#$/\[\]]/g, '_');
              const hasOtherPersonInRoom = participantsList.some(
                (p) =>
                  p.peerId !== myPeerId &&
                  (!myAccLower || p.account.trim().toLowerCase() !== myAccLower)
              );
              const attendedMap =
                displaySched.schedule.completedOccurrences?.[displaySched.dateKey]?.attended || {};
              const hasOtherAttended = Object.keys(attendedMap).some(
                (key) => key && key !== mySafeKey
              );
              const showWaiting15mTag =
                Boolean(activeBookedWaitingSchedule) &&
                !hasOtherPersonInRoom &&
                !hasOtherAttended;
              return (
                <div
                  className="hidden md:inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[6px] bg-[rgba(10,177,133,0.10)] border border-[#0AB185]/30 text-[#088E6A] dark:text-emerald-300 text-[11.5px] font-semibold max-w-[320px]"
                  title={`Lịch họp: ${displaySched.schedule.topic} (${displaySched.schedule.startTime} – ${displaySched.schedule.endTime})`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185] animate-pulse shrink-0" />
                  <span className="truncate">{displaySched.schedule.topic}</span>
                  <span className="font-mono text-[10.5px] opacity-80 shrink-0 tabular-nums">
                    {displaySched.schedule.startTime}–{displaySched.schedule.endTime}
                  </span>
                  {showWaiting15mTag && (
                    <span className="px-1.5 py-0.5 rounded bg-[#0AB185]/15 text-[10px] font-bold shrink-0">
                      Chờ 15p
                    </span>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Right Status: Recording indicator or Live Call Clock */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {isAiAudioCapturing && (
              <span className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1 rounded-[6px] bg-[rgba(24,144,255,0.10)] text-[#1890FF] text-[11px] font-semibold shrink-0">
                <Radio className="w-3 h-3 animate-pulse" />
                <span className="hidden sm:inline">AI Record</span>
                <span className="sm:hidden">AI</span>
              </span>
            )}

            <div className="text-right leading-tight whitespace-nowrap">
              <div className="text-[11px] text-[#838899] dark:text-slate-400 font-medium">
                {isRecording && recordingLabel
                  ? `Recording · ${recordingLabel}`
                  : anyRecording
                    ? 'Recording'
                    : connectionState === 'connecting'
                      ? 'Đang kết nối...'
                      : connectionState === 'reconnecting'
                        ? 'Đang nối lại...'
                        : 'Thời lượng'}
              </div>
              <div className="flex items-center justify-end gap-1.5 font-mono text-[13px] font-bold text-[#1D202A] dark:text-slate-100 tabular-nums">
                <span
                  className={`w-2 h-2 rounded-full ${anyRecording
                    ? 'bg-[#FF4D4F] animate-pulse'
                    : connectionState === 'connected'
                      ? 'bg-[#0AB185]'
                      : 'bg-[#FFA940] animate-pulse'
                    }`}
                />
                <span>{formatClock(isRecording ? recordingDurationSec : callElapsedSec)}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Autoplay / AudioContext recovery banner when browser blocks meeting audio (e.g. deep-link auto-join) */}
        {audioPlaybackBlocked && (
          <div className="px-3.5 py-2 rounded-[10px] bg-[#FFF7E6] dark:bg-amber-950/40 border border-[#FFD591] dark:border-amber-700/50 flex items-center justify-between gap-2.5 flex-wrap shrink-0">
            <div className="flex items-center gap-2 text-[12.5px] font-medium text-[#AD4E00] dark:text-amber-200 min-w-0">
              <Volume2 className="w-4 h-4 shrink-0 text-[#FA8C16]" />
              <span>Trình duyệt đang tạm chặn âm thanh phòng họp — bấm để kích hoạt loa &amp; micro</span>
            </div>
            <button
              type="button"
              onClick={() => void unlockAudioPlayback()}
              className="h-7 px-3 rounded-[7px] bg-[#FA8C16] hover:bg-[#FFA940] text-white text-[12px] font-semibold transition cursor-pointer shrink-0 active:scale-95"
            >
              Bật âm thanh ngay
            </button>
          </div>
        )}

        {/* Tier-2 Soft Suggestion Banner after stopping AI Record during an active scheduled meeting */}
        {endScheduleSuggestion && (
          <div className="px-3.5 py-2 rounded-[10px] bg-[#F0F7FF] dark:bg-[#1890FF]/14 border border-[#BAE0FF] dark:border-[#1890FF]/35 flex items-center justify-between gap-2.5 flex-wrap shrink-0">
            <div className="flex items-center gap-2 text-[12px] text-[#1D202A] dark:text-slate-100 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-[#1890FF] shrink-0" />
              <span className="truncate">
                <span className="font-semibold">{endScheduleSuggestion.reasonText}.</span>{' '}
                Kết thúc lịch họp{' '}
                <span className="font-semibold text-[#1890FF]">
                  &ldquo;{endScheduleSuggestion.schedule.topic}&rdquo;
                </span>
                ? (Thành viên khác vẫn có thể ở lại phòng)
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  const target = endScheduleSuggestion;
                  setEndScheduleSuggestion(null);
                  await completeSchedule(target.schedule.id, target.dateKey, target.summaryId);
                }}
                className="h-7 px-3 rounded-[7px] bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[11.5px] font-semibold inline-flex items-center gap-1 transition cursor-pointer active:scale-95"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Kết thúc lịch họp</span>
              </button>
              <button
                type="button"
                onClick={() => setEndScheduleSuggestion(null)}
                className="h-7 px-2.5 rounded-[7px] bg-white dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[#5B6070] dark:text-slate-300 text-[11.5px] font-medium hover:bg-[#F3F4F7] dark:hover:bg-slate-700 transition cursor-pointer"
              >
                Để sau
              </button>
            </div>
          </div>
        )}

        {/* MAIN WORKSPACE: Left (Adaptive Bento Stage + Bottom Participant Strip + Control Dock) | Right (Chat / Participants / Notes Panel) */}
        {/* stageContainerRef wraps BOTH stage & side panel so opening Chat/Participants/Notes stays inside Fullscreen! */}
        <div
          ref={stageContainerRef}
          className={
            isCssFullscreen
              ? 'fixed inset-0 z-[120] bg-[#F3F4F7] dark:bg-[#141414] p-2.5 flex flex-col lg:flex-row gap-3'
              : isStageFullscreen
              ? 'relative flex-1 min-h-0 flex flex-col lg:flex-row gap-3 bg-[#F3F4F7] dark:bg-[#141414] p-2.5'
              : 'flex-1 min-h-0 flex flex-col lg:flex-row gap-4'
          }
        >
          {/* LEFT COLUMN */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
            {/* ADAPTIVE BENTO STAGE + BOTTOM STRIP (Apple FaceTime Spring FLIP Layout) */}
            <MotionConfig reducedMotion="user">
              <LayoutGroup id="saho-meeting-bento">
                <div
                  onClick={handleFullscreenStageTap}
                  onPointerMove={handleFullscreenPointerMove}
                  className="relative flex-1 min-h-0 flex flex-col gap-2.5"
                >
                  {/* MAIN STAGE: Personal / Shared Whiteboard OR Adaptive Bento Grid */}
                  {activeWhiteboardView !== 'none' && currentUser && myPeerId ? (
                    <MeetingWhiteboard
                      roomId={activeRoom.id}
                      roomTitle={activeRoom.title}
                      myPeerId={myPeerId}
                      currentUserAccount={currentUser.account}
                      currentUserName={currentUser.name || currentUser.account}
                      boardOwnerKey={activeBoardOwnerKey}
                      viewMode={activeWhiteboardView}
                      openedByName={wbMeta?.openedByName}
                      canForceStopShare={currentUser.role === 'Admin'}
                      isInFullscreen={isInFullscreen}
                      onToggleFullscreen={handleToggleFullscreen}
                      onClose={handleCloseWhiteboard}
                      onShareToRoom={handleShareWhiteboardToRoom}
                      onStopSharing={handleStopSharingWhiteboard}
                      onSwitchToPersonal={() => {
                        setPreferPersonalWhileShared(true);
                        setIsPersonalWhiteboardOpen(true);
                      }}
                    />
                  ) : (
                  <motion.div
                    layout
                    transition={FACETIME_SPRING}
                    className={`flex-1 min-h-0 grid gap-2.5 ${getBentoGridClass(
                      mainStagePeers.length,
                      isSplitScreenMode
                    )}`}
                  >
                    {mainStagePeers.length > 0 ? (
                      <AnimatePresence mode="popLayout" initial={false}>
                        {mainStagePeers.map((peer, idx) => {
                          const peerScreen = getScreenStreamForPeer(peer);
                          const peerCam = getCameraStreamForPeer(peer);
                          const peerUser = peer.account
                            ? usersByAccountMap.get(peer.account.toLowerCase())
                            : undefined;
                          const isPeerSpeaking = speakingPeerIds.has(peer.peerId);
                          const isSelfTile = peer.peerId === myPeerId;
                          const isSingleHero = mainStagePeers.length === 1;
                          const isPinnedTile = pinnedPeerId === peer.peerId;
                          const showPinControl = participantsList.length > 1;

                          return (
                            <motion.div
                              key={peer.peerId}
                              layout
                              layoutId={`bento-peer-${peer.peerId}`}
                              initial={{ opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0 }}
                              transition={FACETIME_TILE_TRANSITION}
                              style={{ borderRadius: 16 }}
                              onDoubleClick={() => {
                                if (!showPinControl) return;
                                setPinnedPeerId((prev) => (prev === peer.peerId ? null : peer.peerId));
                              }}
                              className={`saho-bento-tile group relative min-w-0 min-h-0 overflow-hidden border flex items-center justify-center shadow-[0_2px_10px_rgba(29,32,42,0.04)] will-change-transform ${getBentoTileSpanClass(
                                mainStagePeers.length,
                                idx
                              )} ${peer.isHandRaised
                                ? 'border-[#FFA940]/80 bg-[#FFFBE6]/40 dark:bg-[#221d14] ring-1 ring-[#FFA940]/30'
                                : isPeerSpeaking
                                  ? 'border-[#1890FF]/70 bg-[#F8FAFB] dark:bg-[#1B1B1C] ring-1 ring-[#1890FF]/25'
                                  : 'border-[#E8E9EF] dark:border-[#323438] bg-[#F8FAFB] dark:bg-[#1B1B1C]'
                                }`}
                            >
                              {peerScreen ? (
                                <StreamVideo
                                  stream={peerScreen}
                                  muted
                                  className="w-full h-full object-contain bg-[#121212]"
                                />
                              ) : peerCam ? (
                                <StreamVideo
                                  stream={peerCam}
                                  muted
                                  className={`w-full h-full object-cover bg-[#121212] ${isSelfTile ? '-scale-x-100' : ''
                                    }`}
                                />
                              ) : (
                                /* Clean Voice-First Adaptive Bento Card (layout="position" prevents avatar/text stretching during zoom morph) */
                                <motion.div
                                  layout="position"
                                  transition={FACETIME_SPRING}
                                  className="flex flex-col items-center justify-center gap-3 p-4 text-center select-none"
                                >
                                  <div className="relative">
                                    {isPeerSpeaking && (
                                      <>
                                        <span className="absolute -inset-3.5 rounded-full bg-[rgba(24,144,255,0.16)] animate-ping" />
                                        <span className="absolute -inset-1.5 rounded-full border-2 border-[#1890FF]/60" />
                                      </>
                                    )}
                                    <div
                                      className={`relative rounded-full p-1 transition-all duration-200 ${isPeerSpeaking
                                        ? 'ring-4 ring-[#1890FF]/40 scale-[1.03]'
                                        : peer.isHandRaised
                                          ? 'ring-3 ring-[#FFA940]/60'
                                          : 'ring-2 ring-[#E8E9EF] dark:ring-slate-700'
                                        }`}
                                    >
                                      <UserAvatar
                                        user={peerUser}
                                        account={peer.account}
                                        size={isSingleHero ? 'xl' : mainStagePeers.length <= 3 ? 'lg' : 'md'}
                                        shape="circle"
                                      />
                                    </div>
                                    {peer.isHandRaised && (
                                      <span
                                        className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-[#FFA940] text-white flex items-center justify-center shadow-sm ring-2 ring-white dark:ring-[#1B1B1C]"
                                        title="Đang giơ tay phát biểu"
                                      >
                                        <Hand className="w-3.5 h-3.5" />
                                      </span>
                                    )}
                                  </div>

                                  <div className="space-y-0.5 max-w-full px-2">
                                    <div
                                      className={`${isSingleHero ? 'text-[18px]' : 'text-[14.5px]'
                                        } font-bold text-[#1D202A] dark:text-slate-100 truncate`}
                                    >
                                      {peer.name}
                                    </div>
                                    <div className="flex items-center justify-center gap-1.5 text-[11.5px] text-[#838899] dark:text-slate-400">
                                      <span className="font-mono">@{peer.account}</span>
                                      {peer.role && (
                                        <SahoStatusTag variant="info" shape="tag" size="sm">
                                          {peer.role}
                                        </SahoStatusTag>
                                      )}
                                    </div>
                                  </div>

                                  {isSingleHero && (
                                    <div className="text-[12px] text-[#838899] dark:text-slate-400 bg-white/80 dark:bg-slate-800/80 border border-[#E8E9EF] dark:border-slate-700 px-3.5 py-1.5 rounded-full inline-flex items-center gap-2">
                                      {peer.isMuted ? (
                                        <>
                                          <MicOff className="w-3.5 h-3.5 text-[#FF4D4F]" />
                                          <span>Micro đang tắt</span>
                                        </>
                                      ) : isPeerSpeaking ? (
                                        <>
                                          <span className="w-2 h-2 rounded-full bg-[#1890FF] animate-pulse" />
                                          <span className="text-[#1890FF] font-medium">Đang phát biểu...</span>
                                        </>
                                      ) : (
                                        <>
                                          <Mic className="w-3.5 h-3.5 text-[#0AB185]" />
                                          <span>Chế độ họp thoại (Bấm Share màn hình bên dưới để trình chiếu)</span>
                                        </>
                                      )}
                                    </div>
                                  )}
                                </motion.div>
                              )}

                              {/* Top-Left Name + Share/Hand Status Pill */}
                              <motion.div
                                layout="position"
                                transition={FACETIME_SPRING}
                                className="absolute top-3 left-3 flex items-center gap-1.5 flex-wrap max-w-[75%]"
                              >
                                <div className="px-2.5 py-1 rounded-[8px] bg-[#1D202A]/75 backdrop-blur-md text-white text-[12px] font-semibold flex items-center gap-1.5 shadow-xs min-w-0">
                                  <span className="truncate">{peer.name}</span>
                                  {isSelfTile && (
                                    <span className="text-[10px] text-white/70 font-normal shrink-0">(Bạn)</span>
                                  )}
                                  {peerScreen && (
                                    <span className="px-1.5 py-0.5 rounded bg-[#1890FF] text-[10px] font-bold shrink-0">
                                      Đang share
                                    </span>
                                  )}
                                </div>

                                {peer.isHandRaised && (
                                  <motion.span
                                    initial={{ opacity: 0, scale: 0.7 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={{ opacity: 0, scale: 0.7 }}
                                    transition={FACETIME_SPRING}
                                    className="h-7 px-2 rounded-[8px] bg-[#FFA940] text-white text-[11px] font-semibold inline-flex items-center gap-1 shadow-xs"
                                  >
                                    <Hand className="w-3 h-3" />
                                    <span>Giơ tay</span>
                                  </motion.span>
                                )}
                              </motion.div>

                              {/* Top-Right Controls: Pin/Unpin + Fullscreen + Mic Status */}
                              <motion.div
                                layout="position"
                                transition={FACETIME_SPRING}
                                className="absolute top-3 right-3 flex items-center gap-1.5"
                              >
                                {showPinControl && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPinnedPeerId((prev) => (prev === peer.peerId ? null : peer.peerId))
                                    }
                                    className={`h-8 px-2.5 rounded-[8px] backdrop-blur-md text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition ${isPinnedTile
                                      ? 'bg-[#1890FF] hover:bg-[#40A9FF]'
                                      : isSplitScreenMode
                                        ? 'bg-[#1D202A]/75 hover:bg-[#1890FF]'
                                        : 'bg-[#1D202A]/65 hover:bg-[#1890FF] opacity-0 group-hover:opacity-100 focus:opacity-100'
                                      }`}
                                    title={isPinnedTile ? 'Bỏ ghim' : 'Ghim phóng to khung này'}
                                  >
                                    {isPinnedTile ? (
                                      <>
                                        <PinOff className="w-3.5 h-3.5" />
                                        <span>Bỏ ghim</span>
                                      </>
                                    ) : (
                                      <>
                                        <Pin className="w-3.5 h-3.5" />
                                        <span>{isSplitScreenMode ? 'Phóng to' : 'Ghim'}</span>
                                      </>
                                    )}
                                  </button>
                                )}

                                {isSelfTile && peerScreen && (
                                  <button
                                    type="button"
                                    onClick={() => switchScreenShare()}
                                    className="h-8 px-2.5 rounded-[8px] bg-[#1D202A]/75 hover:bg-[#1890FF] backdrop-blur-md text-white text-[11px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
                                    title="Đổi sang màn hình / cửa sổ / tab khác mà không ngắt chia sẻ"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    <span>Đổi nguồn</span>
                                  </button>
                                )}

                                {peerScreen && (
                                  <button
                                    type="button"
                                    onClick={handleToggleFullscreen}
                                    className="w-8 h-8 rounded-[8px] bg-[#1D202A]/70 hover:bg-[#1D202A]/90 backdrop-blur-md text-white flex items-center justify-center transition cursor-pointer"
                                    title={isInFullscreen ? 'Thu nhỏ' : 'Phóng to toàn màn hình'}
                                  >
                                    {isInFullscreen ? (
                                      <Minimize2 className="w-3.5 h-3.5" />
                                    ) : (
                                      <Maximize2 className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                )}

                                <div
                                  className={`w-8 h-8 rounded-[8px] backdrop-blur-md flex items-center justify-center text-white ${peer.isMuted
                                    ? 'bg-[#FF4D4F]/85'
                                    : isPeerSpeaking
                                      ? 'bg-[#1890FF]/90'
                                      : 'bg-[#1D202A]/65'
                                    }`}
                                  title={peer.isMuted ? 'Đang tắt mic' : 'Mic đang bật'}
                                >
                                  {peer.isMuted ? (
                                    <MicOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Mic className="w-3.5 h-3.5" />
                                  )}
                                </div>
                              </motion.div>
                            </motion.div>
                          );
                        })}
                      </AnimatePresence>
                    ) : (
                      <div className="rounded-[16px] border border-[#E8E9EF] dark:border-[#323438] bg-[#F8FAFB] dark:bg-[#1B1B1C] flex items-center justify-center text-sm text-[#838899]">
                        Đang chuẩn bị phòng họp...
                      </div>
                    )}
                  </motion.div>
                  )}

                  {/* BOTTOM COMPACT BENTO STRIP (collapsible via sleek chevron button to maximize Whiteboard / Main Stage space!) */}
                  {bottomStripPeers.length > 0 && (
                    <div className="shrink-0 flex flex-col items-center">
                      {/* Sleek Toggle Handle Bar */}
                      <div className="flex items-center justify-center w-full -mt-1 mb-0.5">
                        <SahoTooltip
                          content={
                            isBottomStripCollapsed
                              ? `Hiện hàng thành viên (${bottomStripPeers.length})`
                              : 'Ẩn hàng thành viên để mở rộng khung chính'
                          }
                          placement="top"
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setIsBottomStripCollapsed((prev) => !prev);
                            }}
                            aria-label={
                              isBottomStripCollapsed
                                ? 'Hiện hàng thành viên'
                                : 'Ẩn hàng thành viên'
                            }
                            className={`inline-flex items-center gap-1.5 h-5 px-3 rounded-full border text-[11px] font-medium transition cursor-pointer shadow-2xs active:scale-95 ${
                              isBottomStripCollapsed
                                ? 'bg-white dark:bg-[#202124] border-[#E8E9EF] dark:border-[#3C4043] text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF] hover:text-[#1890FF]'
                                : 'bg-white/90 dark:bg-[#202124]/90 border-[#E8E9EF] dark:border-[#323438] text-[#838899] hover:border-[#1890FF] hover:text-[#1890FF]'
                            }`}
                          >
                            {isBottomStripCollapsed ? (
                              <>
                                <ChevronUp className="w-3.5 h-3.5" />
                                <span>Thành viên ({bottomStripPeers.length})</span>
                                {bottomStripPeers.some((p) => p.isHandRaised) && (
                                  <span className="w-2 h-2 rounded-full bg-[#FFA940] animate-pulse" />
                                )}
                              </>
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </SahoTooltip>
                      </div>

                      <AnimatePresence initial={false}>
                        {!isBottomStripCollapsed && (
                          <motion.div
                            key="bento-bottom-strip"
                            layout
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: 'auto' }}
                            exit={{ opacity: 0, height: 0 }}
                            transition={FACETIME_SPRING}
                            className={`w-full overflow-hidden`}
                          >
                            <div
                              className={`flex items-center gap-2 sm:gap-2.5 py-0.5 px-0.5 overflow-x-auto no-scrollbar ${
                                bottomStripPeers.length <= 4 ? 'sm:overflow-visible' : ''
                              }`}
                            >
                              <AnimatePresence mode="popLayout" initial={false}>
                                {bottomStripPeers.map((bp) => {
                            const bpScreen = getScreenStreamForPeer(bp);
                            const bpCam = getCameraStreamForPeer(bp);
                            const bpUser = bp.account
                              ? usersByAccountMap.get(bp.account.toLowerCase())
                              : undefined;
                            const isBpSelf = bp.peerId === myPeerId;
                            const isBpSpeaking = speakingPeerIds.has(bp.peerId);

                            return (
                              <motion.div
                                key={bp.peerId}
                                layout
                                layoutId={`bento-peer-${bp.peerId}`}
                                initial={{ opacity: 0 }}
                                animate={{ opacity: 1 }}
                                exit={{ opacity: 0 }}
                                whileHover={{ y: -3, scale: 1.02 }}
                                whileTap={{ scale: 0.97 }}
                                transition={FACETIME_TILE_TRANSITION}
                                style={{ borderRadius: 12 }}
                                onClick={() => setPinnedPeerId(bp.peerId)}
                                title={
                                  bpScreen
                                    ? `${bp.name} đang chia sẻ màn hình — bấm để ghim phóng to`
                                    : bp.isHandRaised
                                      ? `${bp.name} đang giơ tay phát biểu — bấm để ghim`
                                      : `${bp.name} — bấm để ghim phóng to`
                                }
                                className={`saho-bento-strip-card group relative shrink-0 w-[124px] sm:w-[164px] md:w-[184px] h-[76px] sm:h-[96px] md:h-[106px] overflow-hidden border cursor-pointer flex items-center justify-center shadow-[0_2px_8px_rgba(29,32,42,0.05)] will-change-transform ${bp.isHandRaised
                                  ? 'border-[#FFA940] bg-[#FFFBE6]/90 dark:bg-[#261e12] ring-1 ring-[#FFA940]/40'
                                  : bpScreen
                                    ? 'border-[#1890FF]/65 bg-[#121212] ring-1 ring-[#1890FF]/25'
                                    : isBpSpeaking
                                      ? 'border-[#1890FF] bg-white dark:bg-[#202124] ring-1 ring-[#1890FF]/35'
                                      : 'border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#202124] hover:border-[#1890FF]/60'
                                  }`}
                              >
                                {bpScreen ? (
                                  <StreamVideo
                                    stream={bpScreen}
                                    muted
                                    className="w-full h-full object-contain bg-[#121212]"
                                  />
                                ) : bpCam ? (
                                  <StreamVideo
                                    stream={bpCam}
                                    muted
                                    className={`w-full h-full object-cover bg-[#121212] ${isBpSelf ? '-scale-x-100' : ''
                                      }`}
                                  />
                                ) : (
                                  <motion.div
                                    layout="position"
                                    transition={FACETIME_SPRING}
                                    className="flex flex-col items-center justify-center gap-1 px-2 pb-4 select-none"
                                  >
                                    <div className="relative">
                                      {isBpSpeaking && (
                                        <span className="absolute -inset-1 rounded-full border-2 border-[#1890FF] animate-pulse" />
                                      )}
                                      <UserAvatar
                                        user={bpUser}
                                        account={bp.account}
                                        size="sm"
                                        shape="circle"
                                      />
                                    </div>
                                  </motion.div>
                                )}

                                {/* Top-Left Raised Hand or Screen Share indicator */}
                                <motion.div
                                  layout="position"
                                  transition={FACETIME_SPRING}
                                  className="absolute top-1.5 left-1.5 flex items-center gap-1"
                                >
                                  {bp.isHandRaised && (
                                    <span
                                      className="h-5 px-1.5 rounded-[5px] bg-[#FFA940] text-white text-[10px] font-bold inline-flex items-center gap-0.5 shadow-xs"
                                      title="Đang giơ tay phát biểu"
                                    >
                                      <Hand className="w-2.5 h-2.5" />
                                      <span>Giơ tay</span>
                                    </span>
                                  )}
                                  {bpScreen && (
                                    <span
                                      className="h-5 px-1.5 rounded-[5px] bg-[#1890FF] text-white text-[10px] font-bold inline-flex items-center gap-0.5 shadow-xs"
                                      title="Đang chia sẻ màn hình — bấm để xem lớn"
                                    >
                                      <MonitorUp className="w-2.5 h-2.5" />
                                      <span>Share</span>
                                    </span>
                                  )}
                                </motion.div>

                                {/* Top-Right Hover Pin hint + Mic Status */}
                                <motion.div
                                  layout="position"
                                  transition={FACETIME_SPRING}
                                  className="absolute top-1.5 right-1.5 flex items-center gap-1"
                                >
                                  <span className="w-5 h-5 rounded-[5px] bg-[#1890FF] text-white items-center justify-center hidden group-hover:inline-flex shadow-xs">
                                    <Pin className="w-2.5 h-2.5" />
                                  </span>
                                  <span
                                    className={`w-5 h-5 rounded-[5px] flex items-center justify-center text-white ${bp.isMuted
                                      ? 'bg-[#FF4D4F]/85'
                                      : isBpSpeaking
                                        ? 'bg-[#1890FF]'
                                        : 'bg-[#1D202A]/60'
                                      }`}
                                  >
                                    {bp.isMuted ? (
                                      <MicOff className="w-2.5 h-2.5" />
                                    ) : (
                                      <Mic className="w-2.5 h-2.5" />
                                    )}
                                  </span>
                                </motion.div>

                                {/* Bottom Name Pill */}
                                <motion.div
                                  layout="position"
                                  transition={FACETIME_SPRING}
                                  className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1 px-2 py-0.5 rounded-[6px] bg-[#1D202A]/70 backdrop-blur-sm text-white text-[10.5px] font-medium"
                                >
                                  <span className="truncate">
                                    {bp.name}
                                    {isBpSelf ? ' (Bạn)' : ''}
                                  </span>
                                </motion.div>
                              </motion.div>
                            );
                          })}
                              </AnimatePresence>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  )}

                  {/* FULLSCREEN FLOATING CONTROLS OVERLAY (hover/move mouse on desktop, tap on mobile; Light/Dark theme aware) */}
                  {isInFullscreen && (
                    <div
                      onMouseEnter={() => {
                        isHoveringFsDockRef.current = true;
                        if (fsHideTimerRef.current) clearTimeout(fsHideTimerRef.current);
                        setShowFsControls(true);
                      }}
                      onMouseLeave={() => {
                        isHoveringFsDockRef.current = false;
                        scheduleFsControlsHide();
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        scheduleFsControlsHide();
                      }}
                      className={`absolute bottom-3 sm:bottom-5 left-1/2 -translate-x-1/2 z-50 w-[max-content] max-w-[calc(100%-16px)] sm:max-w-[calc(100%-24px)] transition-all duration-200 ${
                        showFsControls
                          ? 'opacity-100 translate-y-0'
                          : 'opacity-0 translate-y-4 pointer-events-none'
                      }`}
                    >
                      <div className="flex flex-wrap sm:flex-nowrap items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-2 rounded-[20px] sm:rounded-full bg-white/95 dark:bg-[#202124]/95 border border-[#E8E9EF] dark:border-[#323438] backdrop-blur-md shadow-[0_12px_32px_rgba(29,32,42,0.18)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.48)]">
                        <SahoTooltip content={isSpeakerMuted ? 'Bật loa' : 'Tắt loa'} placement="top">
                          <button
                            type="button"
                            onClick={toggleSpeakerMute}
                            aria-label={isSpeakerMuted ? 'Bật loa' : 'Tắt loa'}
                            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border transition cursor-pointer active:scale-95 ${
                              isSpeakerMuted
                                ? 'bg-[rgba(255,77,79,0.12)] border-[#FF4D4F]/30 text-[#FF4D4F]'
                                : 'bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-100 hover:border-[#1890FF] hover:text-[#1890FF]'
                            }`}
                          >
                            {isSpeakerMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                          </button>
                        </SahoTooltip>

                        <SahoTooltip content={isMuted ? 'Bật micro' : 'Tắt micro'} placement="top">
                          <button
                            type="button"
                            onClick={toggleMute}
                            aria-label={isMuted ? 'Bật micro' : 'Tắt micro'}
                            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border transition cursor-pointer active:scale-95 ${
                              isMuted
                                ? 'bg-[#FF4D4F] border-[#FF4D4F] text-white shadow-xs'
                                : 'bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-100 hover:border-[#1890FF] hover:text-[#1890FF]'
                            }`}
                          >
                            {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                          </button>
                        </SahoTooltip>

                        <SahoTooltip content={isCameraOn ? 'Tắt camera' : 'Bật camera'} placement="top">
                          <button
                            type="button"
                            onClick={toggleCamera}
                            aria-label={isCameraOn ? 'Tắt camera' : 'Bật camera'}
                            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border transition cursor-pointer active:scale-95 ${
                              isCameraOn
                                ? 'bg-[#1890FF] border-[#1890FF] text-white shadow-xs'
                                : 'bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-100 hover:border-[#1890FF] hover:text-[#1890FF]'
                            }`}
                          >
                            {isCameraOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                          </button>
                        </SahoTooltip>

                        <SahoTooltip content="Rời phòng họp" placement="top">
                          <button
                            type="button"
                            onClick={() => {
                              setIsCssFullscreen(false);
                              if (document.fullscreenElement) {
                                document.exitFullscreen?.().catch(() => {});
                              }
                              requestLeaveRoom();
                            }}
                            aria-label="Rời phòng họp"
                            className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#FF4D4F] hover:bg-[#ff7875] text-white flex items-center justify-center shadow-[0_4px_12px_rgba(255,77,79,0.35)] transition cursor-pointer active:scale-95"
                          >
                            <PhoneOff className="w-4 h-4 sm:w-4.5 sm:h-4.5" />
                          </button>
                        </SahoTooltip>

                        {/* Screen Share split-pill (same as main dock: chevron = pick/switch source, button = start/stop) */}
                        <div
                          className={`inline-flex items-center h-9 sm:h-10 rounded-full border p-0.5 transition ${
                            isScreenSharing
                              ? 'bg-[rgba(24,144,255,0.12)] dark:bg-[#162C46] border-[#1890FF]/45'
                              : 'bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700'
                          }`}
                        >
                          <ActionMenu
                            items={screenShareMenuItems}
                            align="left"
                            preferredPlacement="top"
                            menuWidth={268}
                            onOpen={() => {
                              isHoveringFsDockRef.current = true;
                              if (fsHideTimerRef.current) clearTimeout(fsHideTimerRef.current);
                              setShowFsControls(true);
                            }}
                            onClose={() => {
                              isHoveringFsDockRef.current = false;
                              scheduleFsControlsHide();
                            }}
                            title="Tùy chọn chia sẻ màn hình"
                            ariaLabel="Chọn hoặc đổi nguồn chia sẻ màn hình"
                            buttonClassName={`w-6 sm:w-7 h-8 sm:h-9 !rounded-l-full !rounded-r-none ${
                              isScreenSharing
                                ? 'text-[#1890FF] hover:bg-[rgba(24,144,255,0.14)]'
                                : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/5'
                            }`}
                            activeButtonClassName={`w-6 sm:w-7 h-8 sm:h-9 !rounded-l-full !rounded-r-none ${
                              isScreenSharing
                                ? 'bg-[rgba(24,144,255,0.18)] text-[#1890FF]'
                                : 'bg-black/5 dark:bg-white/10 text-[#1890FF]'
                            }`}
                            triggerIcon={(open) => (
                              <ChevronUp
                                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                                  open ? 'rotate-180' : ''
                                }`}
                              />
                            )}
                            header={
                              <span className="text-[11px] font-bold uppercase tracking-wider text-[#838899]">
                                {isScreenSharing ? 'Đang chia sẻ màn hình' : 'Nguồn chia sẻ màn hình'}
                              </span>
                            }
                          />
                          <SahoTooltip
                            content={isScreenSharing ? 'Dừng chia sẻ màn hình' : 'Chia sẻ màn hình'}
                            placement="top"
                          >
                            <button
                              type="button"
                              onClick={() => toggleScreenShare()}
                              aria-label={isScreenSharing ? 'Dừng chia sẻ màn hình' : 'Chia sẻ màn hình'}
                              className={`w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center transition cursor-pointer active:scale-95 ${
                                isScreenSharing
                                  ? 'bg-[#1890FF] text-white shadow-[0_2px_6px_rgba(24,144,255,0.3)]'
                                  : 'bg-white dark:bg-slate-900 text-[#1D202A] dark:text-slate-100 shadow-xs hover:text-[#1890FF]'
                              }`}
                            >
                              {isScreenSharing ? (
                                <MonitorOff className="w-4 h-4" />
                              ) : (
                                <MonitorUp className="w-4 h-4" />
                              )}
                            </button>
                          </SahoTooltip>
                        </div>

                        {/* Whiteboard toggle in Fullscreen Dock */}
                        <SahoTooltip
                          content={
                            activeWhiteboardView === 'shared-by-me'
                              ? 'Dừng chia sẻ & đóng bảng vẽ'
                              : activeWhiteboardView === 'shared-by-other'
                              ? 'Ẩn bảng vẽ đang chia sẻ'
                              : activeWhiteboardView === 'personal'
                              ? 'Đóng bảng vẽ cá nhân'
                              : isRoomWhiteboardOpen && !isMySharedWhiteboard
                              ? `Xem bảng vẽ của ${wbMeta?.openedByName || 'phòng'}`
                              : 'Mở bảng vẽ cá nhân'
                          }
                          placement="top"
                        >
                          <button
                            type="button"
                            onClick={handleToggleWhiteboardDock}
                            aria-label="Bảng vẽ phác thảo"
                            className={`relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border transition cursor-pointer active:scale-95 ${
                              isWhiteboardVisible || isRoomWhiteboardOpen
                                ? 'bg-[rgba(24,144,255,0.14)] border-[#1890FF]/45 text-[#1890FF]'
                                : 'bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-100 hover:border-[#1890FF] hover:text-[#1890FF]'
                            }`}
                          >
                            <PenTool className="w-4 h-4" />
                            {isRoomWhiteboardOpen &&
                              !isMySharedWhiteboard &&
                              activeWhiteboardView !== 'shared-by-other' && (
                                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#1890FF] ring-2 ring-white dark:ring-slate-900" />
                              )}
                          </button>
                        </SahoTooltip>

                        {/* Local Record toggle / source selector menu (same as main dock) */}
                        {isRecording ? (
                          <SahoTooltip
                            content={`Đang quay (${recordingLabel || 'Màn hình'}) — bấm để dừng`}
                            placement="top"
                          >
                            <button
                              type="button"
                              onClick={handleStopLocalRecordingWithPrompt}
                              aria-label="Dừng quay màn hình"
                              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border transition cursor-pointer active:scale-95 bg-[rgba(255,77,79,0.14)] border-[#FF4D4F] text-[#FF4D4F]"
                            >
                              <Square className="w-3.5 h-3.5 fill-current" />
                            </button>
                          </SahoTooltip>
                        ) : (
                          <SahoTooltip content="Quay màn hình & âm thanh phòng họp" placement="top">
                            <ActionMenu
                              items={recordMenuItems}
                              align="left"
                              preferredPlacement="top"
                              menuWidth={298}
                              onOpen={() => {
                                isHoveringFsDockRef.current = true;
                                if (fsHideTimerRef.current) clearTimeout(fsHideTimerRef.current);
                                setShowFsControls(true);
                              }}
                              onClose={() => {
                                isHoveringFsDockRef.current = false;
                                scheduleFsControlsHide();
                              }}
                              ariaLabel="Chọn nguồn quay màn hình"
                              buttonClassName="w-9 h-9 sm:w-10 sm:h-10 !rounded-full border bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-100 hover:border-[#FF4D4F] hover:text-[#FF4D4F]"
                              activeButtonClassName="w-9 h-9 sm:w-10 sm:h-10 !rounded-full border bg-[rgba(255,77,79,0.10)] border-[#FF4D4F]/60 text-[#FF4D4F]"
                              triggerIcon={<CircleDot className="w-4 h-4" />}
                              header={
                                <span className="text-[11px] font-bold uppercase tracking-wider text-[#838899]">
                                  Chọn nguồn quay màn hình
                                </span>
                              }
                            />
                          </SahoTooltip>
                        )}

                        <SahoTooltip content={isHandRaised ? 'Hạ tay xuống' : 'Giơ tay phát biểu'} placement="top">
                          <button
                            type="button"
                            onClick={toggleHandRaise}
                            aria-label={isHandRaised ? 'Hạ tay xuống' : 'Giơ tay phát biểu'}
                            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border transition cursor-pointer active:scale-95 ${
                              isHandRaised
                                ? 'bg-[rgba(255,169,64,0.18)] border-[#FFA940] text-[#D46B08]'
                                : 'bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-100 hover:border-[#FFA940] hover:text-[#D46B08]'
                            }`}
                          >
                            <Hand className="w-4 h-4" />
                          </button>
                        </SahoTooltip>

                        <SahoTooltip
                          content={showSidePanel ? 'Ẩn Chat / Thành viên / Ghi chú' : 'Mở Chat / Thành viên / Ghi chú'}
                          placement="top"
                        >
                          <button
                            type="button"
                            onClick={() => setShowSidePanel((prev) => !prev)}
                            aria-label="Khung Chat và Thành viên"
                            className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full border flex items-center justify-center transition cursor-pointer active:scale-95 ${
                              showSidePanel
                                ? 'bg-[rgba(24,144,255,0.14)] border-[#1890FF]/45 text-[#1890FF]'
                                : 'bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-100 hover:border-[#1890FF] hover:text-[#1890FF]'
                            }`}
                          >
                            <MessageSquare className="w-4 h-4" />
                          </button>
                        </SahoTooltip>

                        <SahoTooltip content="Thu nhỏ màn hình" placement="top">
                          <button
                            type="button"
                            onClick={handleToggleFullscreen}
                            aria-label="Thu nhỏ màn hình"
                            className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#F3F4F7] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-100 hover:border-[#1890FF] hover:text-[#1890FF] flex items-center justify-center transition cursor-pointer active:scale-95"
                          >
                            <Minimize2 className="w-4 h-4" />
                          </button>
                        </SahoTooltip>
                      </div>
                    </div>
                  )}
                </div>
              </LayoutGroup>
            </MotionConfig>

            {/* BOTTOM CONTROL DOCK (hidden in fullscreen since floating fullscreen dock is shown) */}
            <div
              className={`${
                isInFullscreen ? 'hidden' : 'flex'
              } bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] px-2 sm:px-4 py-1.5 sm:py-2.5 items-center justify-center gap-1.5 sm:gap-2.5 flex-wrap shrink-0 shadow-[0_1px_2px_rgba(29,32,42,0.03)]`}
            >
              {/* 1. Speaker split-pill (Left chevron = select Speaker output + test chime, Right button = mute/unmute) */}
              <div
                className={`inline-flex items-center h-10 rounded-full border p-0.5 transition ${isSpeakerMuted
                  ? 'bg-[rgba(255,77,79,0.12)] dark:bg-[#3A1D22] border-[#FF4D4F]/35'
                  : 'bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700'
                  }`}
              >
                <ActionMenu
                  items={speakerDeviceItems}
                  align="left"
                  preferredPlacement="top"
                  menuWidth={280}
                  onOpen={() => refreshMediaDevices()}
                  title="Chọn nguồn loa phát"
                  ariaLabel="Chọn nguồn loa phát"
                  buttonClassName={`w-7 h-9 !rounded-l-full !rounded-r-none ${isSpeakerMuted
                    ? 'text-[#FF4D4F] hover:bg-[rgba(255,77,79,0.14)]'
                    : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  activeButtonClassName={`w-7 h-9 !rounded-l-full !rounded-r-none ${isSpeakerMuted
                    ? 'bg-[rgba(255,77,79,0.18)] text-[#FF4D4F]'
                    : 'bg-black/5 dark:bg-white/10 text-[#1890FF]'
                    }`}
                  triggerIcon={(open) => (
                    <ChevronUp
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''
                        }`}
                    />
                  )}
                  header={
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#838899]">
                        Nguồn Loa phát
                      </span>
                      <button
                        type="button"
                        onClick={() => refreshMediaDevices()}
                        title="Làm mới danh sách loa"
                        className="p-1 rounded hover:bg-[#F3F4F7] dark:hover:bg-slate-800 text-[#838899] hover:text-[#1890FF] transition cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>
                    </div>
                  }
                  footer={
                    <button
                      type="button"
                      onClick={() => testSpeakerOutput()}
                      className="w-full h-8 px-2.5 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800/80 hover:border-[#1890FF] hover:text-[#1890FF] text-[#1D202A] dark:text-slate-200 text-[11.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Kiểm tra loa</span>
                    </button>
                  }
                />
                <SahoTooltip content={isSpeakerMuted ? 'Bật loa' : 'Tắt loa'} placement="top">
                  <button
                    type="button"
                    onClick={toggleSpeakerMute}
                    aria-label={isSpeakerMuted ? 'Bật loa' : 'Tắt loa'}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition cursor-pointer active:scale-95 ${isSpeakerMuted
                      ? 'bg-[#FF4D4F] text-white shadow-[0_2px_6px_rgba(255,77,79,0.3)]'
                      : 'bg-white dark:bg-slate-900 text-[#1D202A] dark:text-slate-100 shadow-xs hover:text-[#1890FF]'
                      }`}
                  >
                    {isSpeakerMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                </SahoTooltip>
              </div>

              {/* 2. Mic split-pill (Left chevron = select Mic source, Right button = mute/unmute) */}
              <div
                className={`inline-flex items-center h-10 rounded-full border p-0.5 transition ${isMuted
                  ? 'bg-[rgba(255,77,79,0.12)] dark:bg-[#3A1D22] border-[#FF4D4F]/35'
                  : 'bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700'
                  }`}
              >
                <ActionMenu
                  items={micDeviceItems}
                  align="left"
                  preferredPlacement="top"
                  menuWidth={286}
                  onOpen={() => refreshMediaDevices()}
                  onClose={stopMicTest}
                  title="Cài đặt Micro"
                  ariaLabel="Chọn nguồn và chỉnh Micro"
                  buttonClassName={`w-7 h-9 !rounded-l-full !rounded-r-none ${isMuted
                    ? 'text-[#FF4D4F] hover:bg-[rgba(255,77,79,0.14)]'
                    : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  activeButtonClassName={`w-7 h-9 !rounded-l-full !rounded-r-none ${isMuted
                    ? 'bg-[rgba(255,77,79,0.18)] text-[#FF4D4F]'
                    : 'bg-black/5 dark:bg-white/10 text-[#1890FF]'
                    }`}
                  triggerIcon={(open) => (
                    <ChevronUp
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''
                        }`}
                    />
                  )}
                  header={
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#838899]">
                        Nguồn Micro
                      </span>
                      <button
                        type="button"
                        onClick={() => refreshMediaDevices()}
                        title="Làm mới danh sách Micro"
                        className="p-1 rounded hover:bg-[#F3F4F7] dark:hover:bg-slate-800 text-[#838899] hover:text-[#1890FF] transition cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>
                    </div>
                  }
                  footer={
                    <div className="space-y-3 py-0.5">
                      {/* Self Mic Volume (0% - 200%) */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-[#1D202A] dark:text-slate-200">
                            Âm lượng Micro
                          </span>
                          <button
                            type="button"
                            onClick={() => setMicVolume(1)}
                            title="Bấm để đặt lại 100%"
                            className="font-mono text-[11px] font-semibold text-[#1890FF] hover:underline tabular-nums cursor-pointer"
                          >
                            {Math.round(micVolume * 100)}%
                          </button>
                        </div>
                        <div className="flex items-center gap-2">
                          <Mic className="w-3.5 h-3.5 text-[#838899] shrink-0" />
                          <input
                            type="range"
                            min={0}
                            max={200}
                            step={5}
                            value={Math.round(micVolume * 100)}
                            onChange={(e) => setMicVolume(Number(e.target.value) / 100)}
                            aria-label="Âm lượng Micro của bạn"
                            className="flex-1 h-1.5 accent-[#1890FF] cursor-pointer"
                          />
                        </div>
                        {/* Compact live voice level meter */}
                        <div className="h-1.5 rounded-full bg-[#E8E9EF] dark:bg-[#323438] overflow-hidden">
                          <div
                            style={{ width: `${micInputLevel}%` }}
                            className="h-full rounded-full bg-[#0AB185] transition-[width] duration-75"
                          />
                        </div>
                      </div>

                      {/* RNNoise AI Voice Isolation Toggle */}
                      <div className="flex items-center justify-between gap-2.5 pt-2 border-t border-[#E8E9EF] dark:border-[#323438]">
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-semibold text-[#1D202A] dark:text-slate-200 leading-tight">
                            Lọc tiếng ồn AI
                          </div>
                          <div className="text-[10px] text-[#838899] leading-snug mt-0.5">
                            Giữ rõ giọng nói, lọc quạt & gõ phím
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={isAiNoiseSuppression}
                          onClick={() => setAiNoiseSuppression(!isAiNoiseSuppression)}
                          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${isAiNoiseSuppression
                            ? 'bg-[#0AB185]'
                            : 'bg-[#D5D8E2] dark:bg-[#3C4043]'
                            }`}
                        >
                          <span
                            className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${isAiNoiseSuppression ? 'translate-x-[18px]' : 'translate-x-[3px]'
                              }`}
                          />
                        </button>
                      </div>

                      {/* 5s Record -> Playback Mic Test (Zero AEC conflict) */}
                      <div className="space-y-1">
                        <button
                          type="button"
                          onClick={() => toggleMicTest()}
                          className={`w-full h-8 px-3 rounded-[8px] text-[11.5px] font-semibold inline-flex items-center justify-center gap-1.5 border transition cursor-pointer active:scale-95 ${micTestState === 'recording'
                            ? 'bg-[rgba(255,77,79,0.12)] border-[#FF4D4F]/50 text-[#FF4D4F] hover:bg-[rgba(255,77,79,0.2)]'
                            : micTestState === 'playing'
                              ? 'bg-[rgba(10,177,133,0.12)] border-[#0AB185]/50 text-[#0AB185] hover:bg-[rgba(10,177,133,0.2)]'
                              : 'bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-100 hover:border-[#1890FF] hover:text-[#1890FF]'
                            }`}
                        >
                          {micTestState === 'recording' ? (
                            <>
                              <span className="w-2 h-2 rounded-full bg-[#FF4D4F] animate-pulse shrink-0" />
                              <span className="tabular-nums">
                                Đang ghi ({micTestElapsedSec}/5s) · Nghe lại
                              </span>
                            </>
                          ) : micTestState === 'playing' ? (
                            <>
                              <Square className="w-3 h-3 fill-current shrink-0" />
                              <span>Đang phát lại · Dừng</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5 shrink-0" />
                              <span>Kiểm tra Mic (5s)</span>
                            </>
                          )}
                        </button>
                        {micTestState === 'recording' && (
                          <p className="text-[10px] text-center text-[#838899] leading-snug">
                            {isMuted
                              ? 'Hãy nói thử 1 câu (riêng tư, người khác không nghe thấy)'
                              : 'Hãy nói thử 1 câu để kiểm tra chất lượng mic'}
                          </p>
                        )}
                        {micTestState === 'playing' && (
                          <p className="text-[10px] text-center text-[#0AB185] font-medium leading-snug">
                            Đang phát lại đúng giọng sau khi lọc tiếng ồn
                          </p>
                        )}
                      </div>
                    </div>
                  }
                />
                <SahoTooltip content={isMuted ? 'Bật micro' : 'Tắt micro'} placement="top">
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={isMuted ? 'Bật micro' : 'Tắt micro'}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition cursor-pointer active:scale-95 ${isMuted
                      ? 'bg-[#FF4D4F] hover:bg-[#ff7875] text-white shadow-xs'
                      : 'bg-white dark:bg-slate-700/90 text-[#1D202A] dark:text-slate-100 hover:text-[#1890FF] shadow-xs'
                      }`}
                  >
                    {isMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                </SahoTooltip>
              </div>

              {/* 3. Camera split-pill (Left chevron = select Camera source, Right button = toggle camera) */}
              <div
                className={`inline-flex items-center h-10 rounded-full border p-0.5 transition ${isCameraOn
                  ? 'bg-[rgba(24,144,255,0.14)] dark:bg-sky-950/60 border-[#1890FF]/40'
                  : 'bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700'
                  }`}
              >
                <ActionMenu
                  items={camDeviceItems}
                  align="left"
                  preferredPlacement="top"
                  menuWidth={264}
                  onOpen={() => refreshMediaDevices()}
                  title="Chọn nguồn Camera"
                  ariaLabel="Chọn nguồn Camera"
                  buttonClassName={`w-7 h-9 !rounded-l-full !rounded-r-none ${isCameraOn
                    ? 'text-[#1890FF] hover:bg-[rgba(24,144,255,0.14)]'
                    : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  activeButtonClassName={`w-7 h-9 !rounded-l-full !rounded-r-none ${isCameraOn
                    ? 'bg-[rgba(24,144,255,0.2)] text-[#1890FF]'
                    : 'bg-black/5 dark:bg-white/10 text-[#1890FF]'
                    }`}
                  triggerIcon={(open) => (
                    <ChevronUp
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''
                        }`}
                    />
                  )}
                  header={
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#838899]">
                        Nguồn Camera
                      </span>
                      <button
                        type="button"
                        onClick={() => refreshMediaDevices()}
                        title="Làm mới danh sách Camera"
                        className="p-1 rounded hover:bg-[#F3F4F7] dark:hover:bg-slate-800 text-[#838899] hover:text-[#1890FF] transition cursor-pointer"
                      >
                        <RefreshCw className="w-3 h-3" />
                      </button>
                    </div>
                  }
                  footer={
                    videoDevices.length === 0 ? (
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#838899]">
                        <span>Chưa có tên Camera</span>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const tmp = await navigator.mediaDevices.getUserMedia({
                                video: true,
                                audio: false,
                              });
                              tmp.getTracks().forEach((t) => t.stop());
                              await refreshMediaDevices();
                            } catch (err) {
                              console.warn('[Meeting] Camera permission denied:', err);
                            }
                          }}
                          className="text-[#1890FF] hover:underline font-semibold shrink-0 cursor-pointer"
                        >
                          Cấp quyền
                        </button>
                      </div>
                    ) : undefined
                  }
                />
                <SahoTooltip content={isCameraOn ? 'Tắt camera' : 'Bật camera'} placement="top">
                  <button
                    type="button"
                    onClick={toggleCamera}
                    aria-label={isCameraOn ? 'Tắt camera' : 'Bật camera'}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition cursor-pointer active:scale-95 ${isCameraOn
                      ? 'bg-[#1890FF] hover:bg-[#40A9FF] text-white shadow-xs'
                      : 'bg-white dark:bg-slate-700/90 text-[#1D202A] dark:text-slate-100 hover:text-[#1890FF] shadow-xs'
                      }`}
                  >
                    {isCameraOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                  </button>
                </SahoTooltip>
              </div>

              {/* 4. BIG RED LEAVE / END CALL BUTTON (Center anchor) */}
              <SahoTooltip content="Rời phòng họp" placement="top">
                <button
                  type="button"
                  onClick={() => requestLeaveRoom()}
                  aria-label="Rời phòng họp"
                  className="w-12 h-12 mx-1 rounded-full bg-[#FF4D4F] hover:bg-[#ff7875] text-white flex items-center justify-center shadow-[0_4px_14px_rgba(255,77,79,0.35)] transition cursor-pointer active:scale-95"
                >
                  <PhoneOff className="w-5 h-5" />
                </button>
              </SahoTooltip>

              {/* 5. Share Screen split-pill (Left chevron = share this tab / switch source, Right button = start/stop share) */}
              <div
                className={`inline-flex items-center h-10 rounded-full border p-0.5 transition ${isScreenSharing
                  ? 'bg-[rgba(24,144,255,0.14)] dark:bg-sky-950/60 border-[#1890FF]/40'
                  : 'bg-[#F3F4F7] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700'
                  }`}
              >
                <ActionMenu
                  items={screenShareMenuItems}
                  align="left"
                  preferredPlacement="top"
                  menuWidth={286}
                  title={isScreenSharing ? 'Đổi nguồn chia sẻ màn hình' : 'Tùy chọn chia sẻ màn hình'}
                  ariaLabel="Tùy chọn nguồn chia sẻ màn hình"
                  buttonClassName={`w-7 h-9 !rounded-l-full !rounded-r-none ${isScreenSharing
                    ? 'text-[#1890FF] hover:bg-[rgba(24,144,255,0.14)]'
                    : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 hover:bg-black/5 dark:hover:bg-white/5'
                    }`}
                  activeButtonClassName={`w-7 h-9 !rounded-l-full !rounded-r-none ${isScreenSharing
                    ? 'bg-[rgba(24,144,255,0.2)] text-[#1890FF]'
                    : 'bg-black/5 dark:bg-white/10 text-[#1890FF]'
                    }`}
                  triggerIcon={(open) => (
                    <ChevronUp
                      className={`w-3.5 h-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''
                        }`}
                    />
                  )}
                  header={
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#838899]">
                      {isScreenSharing ? 'Đang chia sẻ màn hình' : 'Nguồn chia sẻ màn hình'}
                    </span>
                  }
                />
                <SahoTooltip
                  content={isScreenSharing ? 'Dừng chia sẻ màn hình' : 'Chia sẻ màn hình'}
                  placement="top"
                >
                  <button
                    type="button"
                    onClick={() => toggleScreenShare()}
                    aria-label={isScreenSharing ? 'Dừng chia sẻ màn hình' : 'Chia sẻ màn hình'}
                    className={`w-9 h-9 rounded-full flex items-center justify-center transition cursor-pointer active:scale-95 ${isScreenSharing
                      ? 'bg-[#1890FF] hover:bg-[#40A9FF] text-white shadow-xs'
                      : 'bg-white dark:bg-slate-700/90 text-[#1D202A] dark:text-slate-100 hover:text-[#1890FF] shadow-xs'
                      }`}
                  >
                    {isScreenSharing ? (
                      <MonitorOff className="w-4 h-4" />
                    ) : (
                      <MonitorUp className="w-4 h-4" />
                    )}
                  </button>
                </SahoTooltip>
              </div>

              {/* 5b. Personal / Shared Whiteboard toggle */}
              <SahoTooltip
                content={
                  activeWhiteboardView === 'shared-by-me'
                    ? 'Dừng chia sẻ & đóng bảng vẽ'
                    : activeWhiteboardView === 'shared-by-other'
                    ? 'Ẩn bảng vẽ đang chia sẻ'
                    : activeWhiteboardView === 'personal'
                    ? 'Đóng bảng vẽ cá nhân'
                    : isRoomWhiteboardOpen && !isMySharedWhiteboard
                    ? `Xem bảng vẽ của ${wbMeta?.openedByName || 'phòng'}`
                    : 'Mở bảng vẽ cá nhân'
                }
                placement="top"
              >
                <button
                  type="button"
                  onClick={handleToggleWhiteboardDock}
                  aria-label="Bảng vẽ phác thảo"
                  className={`relative w-10 h-10 rounded-full flex items-center justify-center border transition cursor-pointer active:scale-95 ${
                    isWhiteboardVisible || isRoomWhiteboardOpen
                      ? 'bg-[rgba(24,144,255,0.14)] border-[#1890FF]/45 text-[#1890FF]'
                      : 'bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF] hover:text-[#1890FF]'
                  }`}
                >
                  <PenTool className="w-4 h-4" />
                  {isRoomWhiteboardOpen &&
                    !isMySharedWhiteboard &&
                    activeWhiteboardView !== 'shared-by-other' && (
                      <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#1890FF] ring-2 ring-white dark:ring-slate-900" />
                    )}
                </button>
              </SahoTooltip>

              {/* 6. Local Recording toggle / source selector menu */}
              {isRecording ? (
                <SahoTooltip
                  content={`Đang quay (${recordingLabel || 'Màn hình'}) — bấm để dừng`}
                  placement="top"
                >
                  <button
                    type="button"
                    onClick={handleStopLocalRecordingWithPrompt}
                    aria-label="Dừng quay màn hình"
                    className="w-10 h-10 rounded-full flex items-center justify-center border transition cursor-pointer active:scale-95 bg-[rgba(255,77,79,0.14)] border-[#FF4D4F] text-[#FF4D4F]"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                  </button>
                </SahoTooltip>
              ) : (
                <SahoTooltip content="Quay màn hình & âm thanh phòng họp" placement="top">
                  <ActionMenu
                    items={recordMenuItems}
                    align="left"
                    preferredPlacement="top"
                    menuWidth={298}
                    ariaLabel="Chọn nguồn quay màn hình"
                    buttonClassName="w-10 h-10 !rounded-full border bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#FF4D4F] hover:text-[#FF4D4F]"
                    activeButtonClassName="w-10 h-10 !rounded-full border bg-[rgba(255,77,79,0.10)] border-[#FF4D4F]/60 text-[#FF4D4F]"
                    triggerIcon={<CircleDot className="w-4 h-4" />}
                    header={
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-[#838899]">
                          Chọn nguồn quay video
                        </span>
                        <span className="text-[10px] font-medium text-[#0AB185]">Miễn phí</span>
                      </div>
                    }
                    footer={
                      <div className="text-[10.5px] text-[#838899] leading-snug">
                        Tự động thu đủ tiếng nói cả phòng & âm thanh tab đang share, lưu file{' '}
                        <span className="font-mono">.webm</span> về máy.
                      </div>
                    }
                  />
                </SahoTooltip>
              )}

              {/* 7. Raise Hand toggle */}
              <SahoTooltip content={isHandRaised ? 'Hạ tay xuống' : 'Giơ tay phát biểu'} placement="top">
                <button
                  type="button"
                  onClick={toggleHandRaise}
                  aria-label={isHandRaised ? 'Hạ tay xuống' : 'Giơ tay phát biểu'}
                  className={`w-10 h-10 rounded-full flex items-center justify-center border transition cursor-pointer active:scale-95 ${isHandRaised
                    ? 'bg-[rgba(255,169,64,0.18)] border-[#FFA940] text-[#D46B08]'
                    : 'bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#FFA940] hover:text-[#D46B08]'
                    }`}
                >
                  <Hand className="w-4 h-4" />
                </button>
              </SahoTooltip>

              {/* 8. Toggle Right Side Panel */}
              <SahoTooltip
                content={showSidePanel ? 'Ẩn Chat / Thành viên / Ghi chú' : 'Mở Chat / Thành viên / Ghi chú'}
                placement="top"
              >
                <button
                  type="button"
                  onClick={() => setShowSidePanel((prev) => !prev)}
                  aria-label="Khung Chat và Thành viên"
                  className={`w-10 h-10 rounded-full flex items-center justify-center border transition cursor-pointer active:scale-95 ${showSidePanel
                    ? 'bg-[rgba(24,144,255,0.12)] border-[#1890FF]/40 text-[#1890FF]'
                    : 'bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF] hover:text-[#1890FF]'
                    }`}
                >
                  <MessageSquare className="w-4 h-4" />
                </button>
              </SahoTooltip>

              {/* 10. More Menu (Shared ActionMenu) */}
              <SahoTooltip content="Tùy chọn thêm" placement="top">
                <ActionMenu
                  items={moreMenuItems}
                  size="md"
                  buttonClassName="w-10 h-10 !rounded-full border border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800"
                />
              </SahoTooltip>
            </div>
          </div>

          {/* RIGHT SIDE PANEL: Swipe-down bottom sheet on mobile (< lg), docked side panel on desktop (lg:) — stays inside Fullscreen! */}
          {showSidePanel && (
            <>
              <div
                onClick={() => setShowSidePanel(false)}
                className={`${isInFullscreen ? 'absolute' : 'fixed'} inset-0 bg-black/40 z-[80] lg:hidden`}
              />
              <div
                style={sidePanelSwipeStyle}
                className={`${
                  isInFullscreen
                    ? 'absolute inset-x-0 bottom-0 top-[44px] lg:mb-0'
                    : 'fixed inset-x-0 bottom-0 top-[56px] lg:mb-[70px]'
                } z-[85] rounded-t-[18px] rounded-b-none lg:static lg:inset-auto lg:z-auto lg:w-[330px] xl:w-[356px] lg:rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 flex flex-col min-h-0 overflow-hidden shrink-0 shadow-[0_-8px_30px_rgba(0,0,0,0.16)] lg:shadow-[0_2px_10px_rgba(29,32,42,0.03)] tab-content-animate`}
              >
                {/* Mobile Swipe-Down Grabber Handle */}
                <div
                  {...sidePanelSwipeHandlers}
                  className="lg:hidden w-full pt-2.5 pb-1 flex items-center justify-center shrink-0 touch-none cursor-grab active:cursor-grabbing"
                  aria-hidden="true"
                >
                  <span className="w-10 h-1 rounded-full bg-[#D0D5DF] dark:bg-slate-600" />
                </div>

                {/* Segmented Tab Header ("Chat" | "Thành viên [N]" | "Ghi chú") */}
                <div
                  {...sidePanelSwipeHandlers}
                  className="px-3 py-2 sm:py-2.5 border-b border-[#E8E9EF] dark:border-slate-800 flex items-center gap-1 shrink-0 touch-pan-x"
                >
                <button
                  type="button"
                  onClick={() => setSideTab('CHAT')}
                  className={`flex-1 h-9 px-2 rounded-[8px] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${sideTab === 'CHAT'
                    ? 'bg-[#F3F4F7] dark:bg-slate-800 text-[#1D202A] dark:text-slate-100'
                    : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200'
                    }`}
                >
                  <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                  <span>Chat</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSideTab('PARTICIPANTS')}
                  className={`flex-1 h-9 px-2 rounded-[8px] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${sideTab === 'PARTICIPANTS'
                    ? 'bg-[#F3F4F7] dark:bg-slate-800 text-[#1D202A] dark:text-slate-100'
                    : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200'
                    }`}
                >
                  <span>Thành viên</span>
                  <span
                    className={`min-w-[20px] h-[18px] px-1.5 rounded-[5px] text-[10.5px] font-bold inline-flex items-center justify-center tabular-nums ${sideTab === 'PARTICIPANTS'
                      ? 'bg-[#1890FF] text-white'
                      : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#838899]'
                      }`}
                  >
                    {participantsList.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSideTab('NOTES')}
                  className={`h-9 px-2.5 rounded-[8px] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer shrink-0 ${sideTab === 'NOTES'
                    ? 'bg-[#F3F4F7] dark:bg-slate-800 text-[#1890FF]'
                    : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200'
                    }`}
                  title="Ghi chú chung & Biên bản AI"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Ghi chú</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowSidePanel(false)}
                  title="Đóng bảng bên"
                  className="lg:hidden w-8 h-8 rounded-[8px] text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 hover:bg-[#F3F4F7] dark:hover:bg-slate-800 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* TAB 1: CHAT (Clean bubble layout + @mention + rich link metadata previews) */}
              {sideTab === 'CHAT' && (
                <>
                  <div className="flex-1 overflow-y-auto overflow-x-hidden p-3.5 space-y-3 min-h-0 custom-scrollbar">
                    {chatMessages.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center text-[#838899] dark:text-slate-400 px-4 py-8 gap-2">
                        <MessageSquare className="w-8 h-8 text-[#C7CBD6] dark:text-slate-600" />
                        <p className="text-[12.5px] font-medium">Chưa có tin nhắn nào trong phòng</p>
                        <p className="text-[11px] text-[#A2A6B4]">
                          Gửi link Figma, tài liệu hoặc gõ @ để tag thành viên tại đây.
                        </p>
                      </div>
                    ) : (
                      chatMessages.map((msg, idx) => {
                        const isSelf = Boolean(
                          currentUser?.account &&
                            msg.senderAccount.toLowerCase() === currentUser.account.toLowerCase()
                        );
                        const senderObj = usersByAccountMap.get(msg.senderAccount.toLowerCase());
                        const curDayKey = getDateKey(new Date(msg.createdAt));
                        const prevDayKey =
                          idx > 0 ? getDateKey(new Date(chatMessages[idx - 1].createdAt)) : null;
                        const showDateDivider = idx === 0 || curDayKey !== prevDayKey;
                        const messageUrls = extractUniqueUrls(msg.text, 2);

                        return (
                          <React.Fragment key={msg.id}>
                            {showDateDivider && (
                              <div className="flex items-center justify-center py-1 select-none">
                                <span className="px-3 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-[#292A2D] border border-[#E8E9EF]/80 dark:border-[#323438] text-[11px] font-semibold text-[#838899] dark:text-[#9AA0A6]">
                                  {formatChatDateDivider(msg.createdAt)}
                                </span>
                              </div>
                            )}
                            <div
                              className={`flex items-start gap-2 ${
                                isSelf ? 'flex-row-reverse' : 'flex-row'
                              }`}
                            >
                              <div className="mt-0.5 shrink-0">
                                <UserAvatar
                                  user={senderObj}
                                  account={msg.senderAccount}
                                  size="xs"
                                  shape="circle"
                                />
                              </div>
                              <div
                                className={`max-w-[82%] rounded-[12px] px-3 py-2 text-[12.5px] leading-relaxed min-w-0 ${
                                  isSelf
                                    ? 'bg-[#1890FF] text-white rounded-tr-[4px]'
                                    : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#1D202A] dark:text-slate-100 rounded-tl-[4px]'
                                }`}
                              >
                                {!isSelf && (
                                  <div className="text-[10.5px] font-semibold text-[#838899] dark:text-slate-400 mb-0.5">
                                    {msg.senderName}
                                  </div>
                                )}
                                <div className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                                  {renderChatMessageContent(msg.text, isSelf, users)}
                                </div>
                                {messageUrls.length > 0 && (
                                  <div className="space-y-1.5">
                                    {messageUrls.map((url) => (
                                      <ChatLinkMetadataCard
                                        key={url}
                                        url={url}
                                        isSelf={isSelf}
                                        tasks={tasks}
                                        weeklyArchives={weeklyArchives}
                                        rooms={rooms}
                                      />
                                    ))}
                                  </div>
                                )}
                                <div
                                  className={`text-[10px] mt-1 text-right ${
                                    isSelf ? 'text-white/75' : 'text-[#A2A6B4]'
                                  }`}
                                >
                                  {formatMessageTime(msg.createdAt)}
                                </div>
                              </div>
                            </div>
                          </React.Fragment>
                        );
                      })
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Clean single-row Chat Composer with @mention autocomplete */}
                  <form
                    onSubmit={handleSendChat}
                    className="p-3 border-t border-[#E8E9EF] dark:border-slate-800 flex items-end gap-2 shrink-0 bg-[#F8FAFB]/60 dark:bg-slate-900"
                  >
                    <MentionInput
                      as="textarea"
                      rows={1}
                      autoGrow
                      size="md"
                      maxAutoGrowHeight={96}
                      value={chatInput}
                      onChange={setChatInput}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSendChat();
                        }
                      }}
                      users={users}
                      mentionPlacement="top"
                      dropdownClassName="left-0 right-0 w-full"
                      mentionContext={{
                        currentUser,
                        taskRole: activeRoom?.roleCode,
                        activeChatters: chatMentionActiveChatters,
                      }}
                      placeholder="Nhập tin nhắn... (@ để tag)"
                    />
                    <button
                      type="submit"
                      disabled={!chatInput.trim()}
                      className="w-9 h-9 rounded-full bg-[#1890FF] hover:bg-[#40A9FF] disabled:opacity-40 text-white flex items-center justify-center shrink-0 transition cursor-pointer active:scale-95"
                      title="Gửi tin nhắn (Enter)"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </>
              )}

              {/* TAB 2: PARTICIPANTS (clean rows with per-member ActionMenu popover) */}
              {sideTab === 'PARTICIPANTS' && (
                <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0">
                  {participantsList.map((p) => {
                    const pUser = p.account ? usersByAccountMap.get(p.account.toLowerCase()) : undefined;
                    const isSelf = p.peerId === myPeerId;
                    const isSpeaking = speakingPeerIds.has(p.peerId);
                    const isPinned = pinnedPeerId === p.peerId;
                    const peerVol = peerVolumes[p.peerId] !== undefined ? peerVolumes[p.peerId] : 1;
                    const isPeerLocallyMuted = Boolean(locallyMutedPeers[p.peerId]) || peerVol <= 0.001;

                    const memberMenuItems: ActionMenuItem[] = !isSelf
                      ? [
                        {
                          key: 'local-mute',
                          label: isPeerLocallyMuted ? 'Bật lại tiếng' : 'Tắt tiếng',
                          icon: isPeerLocallyMuted ? (
                            <Volume2 className="w-3.5 h-3.5 text-[#0AB185]" />
                          ) : (
                            <VolumeX className="w-3.5 h-3.5 text-[#FF4D4F]" />
                          ),
                          keepOpen: true,
                          onClick: () => toggleLocalMutePeer(p.peerId),
                        },
                        {
                          key: 'pin',
                          label: isPinned ? 'Bỏ ghim màn hình' : 'Ghim lên màn hình chính',
                          icon: isPinned ? (
                            <PinOff className="w-3.5 h-3.5" />
                          ) : (
                            <Pin className="w-3.5 h-3.5" />
                          ),
                          onClick: () =>
                            setPinnedPeerId((prev) => (prev === p.peerId ? null : p.peerId)),
                        },
                        ...(canMuteOthers && rooms.length > 1
                          ? [
                            {
                              key: 'move-room',
                              label: 'Chuyển sang phòng khác',
                              icon: <ArrowRightLeft className="w-3.5 h-3.5 text-[#1890FF]" />,
                              onClick: () => setMoveTargetPeer(p),
                            },
                          ]
                          : []),
                        ...(canMuteOthers && !p.isMuted
                          ? [
                            {
                              key: 'host-mute',
                              label: 'Tắt mic cho cả phòng',
                              icon: <MicOff className="w-3.5 h-3.5" />,
                              danger: true,
                              dividerBefore: true,
                              onClick: () => muteRemoteParticipant(p.peerId),
                            },
                          ]
                          : []),
                      ]
                      : [];

                    return (
                      <div
                        key={p.peerId}
                        onClick={() => setPinnedPeerId((prev) => (prev === p.peerId ? null : p.peerId))}
                        className={`p-2.5 rounded-[10px] border transition cursor-pointer flex items-center justify-between gap-2 ${isSpeaking
                          ? 'border-[#1890FF]/60 bg-[rgba(24,144,255,0.06)]'
                          : 'border-[#E8E9EF]/80 dark:border-slate-800 bg-[#F8FAFB]/60 dark:bg-slate-800/40 hover:border-[#40A9FF]'
                          }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <UserAvatar user={pUser} account={p.account} size="sm" shape="circle" />
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100 truncate flex items-center gap-1.5">
                              <span className="truncate">{p.name}</span>
                              {isSelf && (
                                <span className="text-[10px] text-[#838899] font-normal">(Bạn)</span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#838899] dark:text-slate-400 truncate">
                              @{p.account}
                              {p.specializations && p.specializations.length > 0
                                ? ` · ${p.specializations.join(', ')}`
                                : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {p.isHandRaised && (
                            <span
                              className="w-6 h-6 rounded-[6px] bg-[rgba(255,169,64,0.18)] text-[#D46B08] flex items-center justify-center"
                              title="Đang giơ tay phát biểu"
                            >
                              <Hand className="w-3.5 h-3.5" />
                            </span>
                          )}
                          {p.isScreenSharing && (
                            <span
                              className="w-6 h-6 rounded-[6px] bg-[rgba(24,144,255,0.14)] text-[#1890FF] flex items-center justify-center"
                              title="Đang chia sẻ màn hình"
                            >
                              <MonitorUp className="w-3.5 h-3.5" />
                            </span>
                          )}
                          {isPinned && (
                            <span
                              className="w-6 h-6 rounded-[6px] bg-[#F3F4F7] dark:bg-slate-700 text-[#1890FF] flex items-center justify-center"
                              title="Đang ghim lên màn hình chính"
                            >
                              <Pin className="w-3.5 h-3.5" />
                            </span>
                          )}
                          {!isSelf && isPeerLocallyMuted && (
                            <span
                              className="w-6 h-6 rounded-[6px] bg-[rgba(255,77,79,0.12)] text-[#FF4D4F] flex items-center justify-center"
                              title="Bạn đang tắt tiếng thành viên này"
                            >
                              <VolumeX className="w-3.5 h-3.5" />
                            </span>
                          )}
                          <span
                            className={`w-6 h-6 rounded-[6px] flex items-center justify-center ${p.isMuted
                              ? 'bg-[rgba(255,77,79,0.12)] text-[#FF4D4F]'
                              : isSpeaking
                                ? 'bg-[#1890FF] text-white'
                                : 'bg-[rgba(10,177,133,0.14)] text-[#0AB185]'
                              }`}
                            title={p.isMuted ? 'Micro đang tắt' : 'Micro đang bật'}
                          >
                            {p.isMuted ? (
                              <MicOff className="w-3.5 h-3.5" />
                            ) : (
                              <Mic className="w-3.5 h-3.5" />
                            )}
                          </span>

                          {!isSelf && (
                            <ActionMenu
                              items={memberMenuItems}
                              size="sm"
                              menuWidth={228}
                              align="right"
                              title={`Tùy chọn cho ${p.name}`}
                              ariaLabel={`Tùy chọn cho ${p.name}`}
                              footer={
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between text-[11px] font-medium text-[#838899]">
                                    <span>Âm lượng</span>
                                    <span className="font-mono tabular-nums text-[#1D202A] dark:text-slate-200">
                                      {isPeerLocallyMuted ? '0%' : `${Math.round(peerVol * 100)}%`}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <Volume2 className="w-3.5 h-3.5 text-[#838899] shrink-0" />
                                    <input
                                      type="range"
                                      min={0}
                                      max={100}
                                      step={5}
                                      value={isPeerLocallyMuted ? 0 : Math.round(peerVol * 100)}
                                      onChange={(e) =>
                                        setPeerVolume(p.peerId, Number(e.target.value) / 100)
                                      }
                                      aria-label={`Âm lượng của ${p.name}`}
                                      className="flex-1 h-1.5 accent-[#1890FF] cursor-pointer"
                                    />
                                  </div>
                                </div>
                              }
                            />
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* TAB 3: SHARED NOTES & AI MEETING SUMMARY */}
              {sideTab === 'NOTES' && (
                <div className="flex-1 overflow-y-auto p-3.5 space-y-3 min-h-0 flex flex-col">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11.5px] font-semibold text-[#1D202A] dark:text-slate-200">
                        Ghi chú chung trong cuộc họp
                      </label>
                      {activeRoom.sharedNotesUpdatedBy && (
                        <span className="text-[10px] text-[#838899] truncate max-w-[140px]">
                          Sửa bởi {activeRoom.sharedNotesUpdatedBy}
                        </span>
                      )}
                    </div>
                    <textarea
                      value={localNotesDraft}
                      onChange={(e) => {
                        setLocalNotesDraft(e.target.value);
                        updateSharedNotes(e.target.value);
                      }}
                      rows={6}
                      placeholder="Ghi nhanh các đầu mục thảo luận, quyết định hoặc lưu ý của team... (tự động đồng bộ cho cả phòng)"
                      className="w-full rounded-[10px] p-2.5 text-[12px] leading-relaxed bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-100 placeholder-[#838899] focus:outline-none focus:border-[#1890FF] focus:bg-white dark:focus:bg-slate-800 resize-y"
                    />
                  </div>

                  {/* AI Audio Capture + Upload .webm + Summarize Controls */}
                  <div className="p-3 rounded-[10px] bg-[#F8FAFB] dark:bg-slate-800/70 border border-[#E8E9EF] dark:border-slate-700 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-semibold text-[#1D202A] dark:text-slate-200 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-[#1890FF]" />
                        <span>Biên bản họp tự động AI</span>
                      </span>
                      {isAiAudioCapturing ? (
                        <SahoStatusTag variant="success" size="sm">
                          Đang ghi
                        </SahoStatusTag>
                      ) : hasCapturedAiAudio ? (
                        <div className="inline-flex items-center gap-1">
                          <SahoStatusTag variant="info" size="sm">
                            Đã có bản ghi
                          </SahoStatusTag>
                          <button
                            type="button"
                            onClick={downloadAiRecording}
                            title="Tải bản ghi AI Record về máy"
                            className="w-6 h-6 rounded-[6px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 text-[#838899] hover:text-[#1890FF] hover:border-[#1890FF] inline-flex items-center justify-center transition cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                          </button>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleToggleAiRecord}
                        className={`flex-1 h-8 px-2.5 rounded-[8px] text-[11.5px] font-semibold inline-flex items-center justify-center gap-1.5 border transition cursor-pointer ${isAiAudioCapturing
                          ? 'bg-[rgba(255,77,79,0.12)] border-[#FF4D4F] text-[#FF4D4F]'
                          : 'bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF]'
                          }`}
                      >
                        <Radio className={`w-3.5 h-3.5 ${isAiAudioCapturing ? 'animate-pulse' : ''}`} />
                        <span>{isAiAudioCapturing ? 'Dừng AI Record' : 'AI Record'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isGeneratingSummary}
                        onClick={handleGenerateAiSummaryWithPrompt}
                        className="flex-1 h-8 px-2.5 rounded-[8px] bg-[#1890FF] hover:bg-[#40A9FF] disabled:opacity-50 text-white text-[11.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer active:scale-95"
                      >
                        {isGeneratingSummary ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        <span>{isGeneratingSummary ? 'Đang xử lý...' : 'Tạo biên bản'}</span>
                      </button>
                    </div>

                    {/* Drag & Drop or Click: Upload thông tin họp (.webm, .mp4, .mp3, .wav, .txt...) */}
                    <input
                      ref={roomMediaFileInputRef}
                      type="file"
                      accept=".webm,.mp4,.mp3,.wav,.m4a,.ogg,.txt,.md,audio/*,video/*,text/plain"
                      onChange={(e) => handleUploadMeetingFile(e, activeRoom)}
                      className="hidden"
                    />
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        if (isGeneratingSummary) return;
                        clearAiSummaryError();
                        roomMediaFileInputRef.current?.click();
                      }}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && !isGeneratingSummary) {
                          e.preventDefault();
                          clearAiSummaryError();
                          roomMediaFileInputRef.current?.click();
                        }
                      }}
                      onDragEnter={handleDragOverMeetingZone}
                      onDragOver={handleDragOverMeetingZone}
                      onDragLeave={handleDragLeaveMeetingZone}
                      onDrop={(e) => handleDropMeetingFile(e, activeRoom)}
                      className={`w-full px-2.5 py-2.5 rounded-[8px] border border-dashed text-center transition select-none ${isGeneratingSummary
                        ? 'opacity-50 cursor-not-allowed bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-700'
                        : isDraggingMeetingFile
                          ? 'bg-[rgba(24,144,255,0.1)] border-[#1890FF] text-[#1890FF] cursor-copy'
                          : 'bg-white dark:bg-slate-900 border-[#C7CBD6] dark:border-slate-600 hover:border-[#1890FF] text-[#1D202A] dark:text-slate-200 hover:text-[#1890FF] cursor-pointer'
                        }`}
                    >
                      <div className="inline-flex items-center justify-center gap-1.5 text-[11.5px] font-semibold">
                        <Upload className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {isDraggingMeetingFile ? 'Thả file vào đây để AI phân tích' : 'Upload thông tin họp'}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#838899] mt-0.5">
                        Kéo thả hoặc chọn file (.webm, .mp4, .mp3, .wav, .txt)
                      </div>
                    </div>

                    {isGeneratingSummary && aiSummaryStatusText && (
                      <div className="flex items-center gap-1.5 text-[11px] text-[#1890FF] font-medium pt-0.5">
                        <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                        <span className="truncate">{aiSummaryStatusText}</span>
                      </div>
                    )}

                    {aiSummaryError && !isGeneratingSummary && (
                      <div className="p-2 rounded-[8px] bg-[rgba(255,77,79,0.08)] border border-[#FF4D4F]/30 text-[11px] text-[#FF4D4F] leading-snug">
                        {aiSummaryError}
                      </div>
                    )}
                  </div>

                  {/* Saved AI Summaries for this room */}
                  {roomSummaries.length > 0 && (
                    <div className="space-y-2.5 pt-1">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-[#838899]">
                        Biên bản gần đây ({roomSummaries.length})
                      </div>
                      {roomSummaries.slice(0, 3).map((sum) => (
                        <div
                          key={sum.id}
                          className="p-3 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 space-y-2 text-[11.5px]"
                        >
                          <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#838899]">
                            <span>{formatFullDateTime(sum.createdAt)}</span>
                            <button
                              type="button"
                              onClick={() => setViewingSummary(sum)}
                              className="text-[#1890FF] hover:underline font-semibold cursor-pointer"
                            >
                              Xem chi tiết
                            </button>
                          </div>
                          <p className="text-[#1D202A] dark:text-slate-200 leading-relaxed">
                            {sum.summary}
                          </p>
                          {sum.dialogueHighlights && sum.dialogueHighlights.length > 0 && (
                            <div className="space-y-1 pt-0.5">
                              <div className="font-semibold text-[#838899] text-[10.5px]">
                                Diễn biến trao đổi ({sum.dialogueHighlights.length} lượt):
                              </div>
                              <div className="space-y-1">
                                {sum.dialogueHighlights.slice(0, 3).map((turn, idx) => (
                                  <div
                                    key={idx}
                                    className="p-1.5 rounded-[6px] bg-[#F8FAFB] dark:bg-slate-800/80 text-[11px] leading-snug"
                                  >
                                    <span className="font-semibold text-[#1890FF] mr-1">
                                      {turn.speaker}
                                      {turn.timestamp ? ` (${turn.timestamp})` : ''}:
                                    </span>
                                    <span className="text-[#1D202A] dark:text-slate-300">
                                      {turn.content}
                                    </span>
                                  </div>
                                ))}
                                {sum.dialogueHighlights.length > 3 && (
                                  <button
                                    type="button"
                                    onClick={() => setViewingSummary(sum)}
                                    className="text-[10.5px] text-[#1890FF] hover:underline font-medium cursor-pointer"
                                  >
                                    + Xem thêm {sum.dialogueHighlights.length - 3} lượt trao đổi...
                                  </button>
                                )}
                              </div>
                            </div>
                          )}
                          {(sum.decisions?.length ?? 0) > 0 && (
                            <div className="space-y-1">
                              <div className="font-semibold text-[#0AB185] text-[11px]">
                                Đã chốt:
                              </div>
                              <ul className="list-disc pl-4 space-y-0.5 text-[#1D202A] dark:text-slate-300">
                                {(sum.decisions || []).map((d, i) => (
                                  <li key={i}>{d}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {(sum.actionItems?.length ?? 0) > 0 && (
                            <div className="space-y-1.5">
                              <div className="font-semibold text-[#1890FF] text-[11px]">
                                Action Items:
                              </div>
                              {(sum.actionItems || []).map((act, i) => (
                                <div
                                  key={i}
                                  className="flex items-start justify-between gap-2 p-1.5 rounded-[6px] bg-[#F8FAFB] dark:bg-slate-800"
                                >
                                  <span className="text-[#1D202A] dark:text-slate-200 flex-1">
                                    {act.title}
                                    {act.assigneeAccount ? ` (@${act.assigneeAccount})` : ''}
                                  </span>
                                  {onCreateTaskFromActionItem && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onCreateTaskFromActionItem(
                                          act.title,
                                          (act.role || activeRoom.roleCode || undefined) as
                                          | Specialization
                                          | undefined
                                        )
                                      }
                                      className="px-2 py-0.5 rounded bg-[rgba(24,144,255,0.12)] hover:bg-[rgba(24,144,255,0.22)] text-[#1890FF] font-semibold text-[10.5px] shrink-0 cursor-pointer"
                                    >
                                      Tạo Task
                                    </button>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            </>
          )}
        </div>
        {summaryDetailModal}
        {inviteModal}
      </div>
    );
  }

  // =========================================================================
  // LOBBY VIEW — Clean 2-Column Layout (Left: Equal Meeting Rows | Right: Calendar Card)
  // =========================================================================
  const cleanSearch = searchQuery.trim().toLowerCase();

  const matchingRooms = rooms.filter((r) => {
    if (!cleanSearch) return true;
    return (
      r.title.toLowerCase().includes(cleanSearch) ||
      (r.description || '').toLowerCase().includes(cleanSearch) ||
      (r.roleCode || '').toLowerCase().includes(cleanSearch)
    );
  });

  const getValidParticipants = (room: MeetingRoomRecord) =>
    Object.values(room.participants || {}).filter(
      (p): p is MeetingParticipant => Boolean(p && p.peerId && p.account)
    );

  // Equal room sections: only Đã ghim & Phòng họp (no separate Phòng theo Team!)
  const pinnedRooms = matchingRooms.filter((r) => Boolean(r.isPinned));
  const regularRooms = matchingRooms.filter((r) => !r.isPinned);

  const canDragReorderLobby = canEditMeetingRooms && !cleanSearch && rooms.length > 1;

  const handleDropRoomOnTarget = (
    sourceId: string,
    targetId: string,
    position: 'before' | 'after'
  ) => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const sourceRoom = rooms.find((r) => r.id === sourceId);
    const targetRoom = rooms.find((r) => r.id === targetId);
    if (!sourceRoom || !targetRoom) return;

    const targetPinned = Boolean(targetRoom.isPinned);
    const nextPinned = rooms
      .filter((r) => r.id !== sourceId && Boolean(r.isPinned))
      .map((r) => r.id);
    const nextRegular = rooms
      .filter((r) => r.id !== sourceId && !r.isPinned)
      .map((r) => r.id);

    const bucket = targetPinned ? nextPinned : nextRegular;
    const targetIdx = bucket.indexOf(targetId);
    if (targetIdx === -1) {
      bucket.push(sourceId);
    } else {
      bucket.splice(position === 'before' ? targetIdx : targetIdx + 1, 0, sourceId);
    }

    const combinedIds = [...nextPinned, ...nextRegular];
    const pinUpdates: Record<string, boolean> = {};
    if (Boolean(sourceRoom.isPinned) !== targetPinned) {
      pinUpdates[sourceId] = targetPinned;
    }

    void reorderRooms(combinedIds, { pinUpdates });
  };

  // Calendar grid computation (Monday-first 7-column month view)
  const todayDate = new Date();
  const summariesByDateKey = new Map<string, typeof summaries>();
  summaries.forEach((s) => {
    const key = getDateKey(new Date(s.createdAt));
    const list = summariesByDateKey.get(key) || [];
    list.push(s);
    summariesByDateKey.set(key, list);
  });

  const monthYear = calendarMonth.getFullYear();
  const monthIdx = calendarMonth.getMonth();
  const firstDayOfMonth = new Date(monthYear, monthIdx, 1);
  const daysInMonth = new Date(monthYear, monthIdx + 1, 0).getDate();
  // Convert JS Sun=0..Sat=6 -> Mon=0..Sun=6
  const startOffset = (firstDayOfMonth.getDay() + 6) % 7;
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

  const calendarCells: Array<{ date: Date; inCurrentMonth: boolean }> = [];
  for (let i = 0; i < totalCells; i++) {
    const d = new Date(monthYear, monthIdx, 1 - startOffset + i);
    calendarCells.push({
      date: d,
      inCurrentMonth: d.getMonth() === monthIdx,
    });
  }

  const selectedDateKey = getDateKey(selectedDate);
  const selectedDaySummaries = summariesByDateKey.get(selectedDateKey) || [];
  const visibleSchedules = schedules.filter((sc) =>
    canUserSeeMeetingSchedule(sc, currentUser?.account)
  );
  const selectedDaySchedules = visibleSchedules
    .filter((sc) => doesScheduleOccurOnDate(sc, selectedDate))
    .sort((a, b) => a.startTime.localeCompare(b.startTime));
  const isAdminUser = currentUser?.role === 'Admin';
  const myAccLowerForSched = (currentUser?.account || '').trim().toLowerCase();
  const regularDaySchedules = selectedDaySchedules.filter((sc) => !sc.isSystemWeeklyRoleMeeting);
  const weeklyRoleDaySchedules = selectedDaySchedules.filter((sc) => Boolean(sc.isSystemWeeklyRoleMeeting));
  const myWeeklyRoleDaySchedules = weeklyRoleDaySchedules.filter((sc) => {
    const matchesRole = Boolean(
      sc.roleCode &&
        (currentUser?.specializations || []).some((sp) => isRoleMatched(sp, sc.roleCode!, roles))
    );
    const isInvited = (sc.invitedAccounts || []).some(
      (a) => a && a.trim().toLowerCase() === myAccLowerForSched
    );
    return matchesRole || isInvited;
  });
  const otherWeeklyRoleDaySchedules = weeklyRoleDaySchedules.filter(
    (sc) => !myWeeklyRoleDaySchedules.some((m) => m.id === sc.id)
  );
  const displayedWeeklyRoleDaySchedules = isAdminUser
    ? weeklyRoleFilter === 'ALL'
      ? weeklyRoleDaySchedules
      : weeklyRoleDaySchedules.filter((sc) => sc.roleCode === weeklyRoleFilter)
    : showAllWeeklyRoleSchedules
      ? [...myWeeklyRoleDaySchedules, ...otherWeeklyRoleDaySchedules]
      : myWeeklyRoleDaySchedules;
  const todayDateKeyForSort = getDateKey(new Date(nowClockMs));
  const getScheduleSortRank = (sc: MeetingScheduleRecord): number => {
    const occ = sc.completedOccurrences?.[selectedDateKey] || null;
    const targetRoom = rooms.find((r) => r.id === sc.roomId);
    const liveCount = Object.keys(targetRoom?.participants || {}).length;
    const [eh, em] = (sc.endTime || '23:59').split(':').map(Number);
    const schedEndMs = new Date(
      selectedDate.getFullYear(),
      selectedDate.getMonth(),
      selectedDate.getDate(),
      Number.isFinite(eh) ? eh : 23,
      Number.isFinite(em) ? em : 59,
      0,
      0
    ).getTime();
    const hasAnyAttendee = Boolean(occ?.attended && Object.keys(occ.attended).length > 0);
    const isKeepWaitingExpired =
      occ?.status === 'in-progress' &&
      Boolean(occ?.keepWaiting) &&
      liveCount === 0 &&
      (selectedDateKey < todayDateKeyForSort || nowClockMs > schedEndMs + 4 * 60 * 60_000);
    const isExpiredWithoutJoin =
      occ?.status !== 'completed' &&
      occ?.status !== 'in-progress' &&
      !hasAnyAttendee &&
      nowClockMs >= schedEndMs &&
      (selectedDateKey < todayDateKeyForSort || liveCount === 0);
    const isCompleted = occ?.status === 'completed' || isExpiredWithoutJoin || isKeepWaitingExpired;
    if (isCompleted) return 2; // Đã kết thúc -> đẩy xuống dưới cùng

    const activeMatch =
      selectedDateKey === todayDateKeyForSort
        ? getActiveScheduleForRoom(sc.roomId, [sc], nowClockMs)
        : null;
    const isLiveOrWaiting =
      occ?.status === 'in-progress' || Boolean(activeMatch && liveCount > 0);
    return isLiveOrWaiting ? 0 : 1; // 0: Đang diễn ra / Đang chờ họp, 1: Chuẩn bị / Đã lên lịch
  };

  const displayedDaySchedules = [...regularDaySchedules, ...displayedWeeklyRoleDaySchedules].sort(
    (a, b) => {
      const rankA = getScheduleSortRank(a);
      const rankB = getScheduleSortRank(b);
      if (rankA !== rankB) return rankA - rankB;
      if (rankA === 2) {
        const endA = a.completedOccurrences?.[selectedDateKey]?.endedAt || 0;
        const endB = b.completedOccurrences?.[selectedDateKey]?.endedAt || 0;
        if (endA !== endB) return endB - endA;
        return b.startTime.localeCompare(a.startTime);
      }
      const byStart = a.startTime.localeCompare(b.startTime);
      if (byStart !== 0) return byStart;
      return a.topic.localeCompare(b.topic, 'vi');
    }
  );

  const renderSectionDivider = (label: string) => (
    <div className="flex items-center gap-3 pt-1">
      <div className="flex-1 h-px bg-[#E8E9EF] dark:bg-slate-800" />
      <span className="text-[11.5px] font-semibold text-[#838899] dark:text-slate-400 shrink-0">
        {label}
      </span>
      <div className="flex-1 h-px bg-[#E8E9EF] dark:bg-slate-800" />
    </div>
  );

  const isRoomCreator = (room?: Partial<MeetingRoomRecord> | null) => {
    const creatorAcc = (room?.createdByAccount || '').trim().toLowerCase();
    const myAcc = (currentUser?.account || '').trim().toLowerCase();
    return Boolean(creatorAcc && creatorAcc !== 'system' && myAcc && creatorAcc === myAcc);
  };

  const renderRoomRow = (room: MeetingRoomRecord, isPinnedStyle = false) => {
    const participants = getValidParticipants(room);
    const isLive = participants.length > 0;
    const isPinned = Boolean(room.isPinned);
    const isOwner = isRoomCreator(room);
    const roomAccess = canUserAccessMeetingRoom(room, currentUser?.account, schedules, nowClockMs);
    const isLockedByPrivateMeeting = !roomAccess.allowed && Boolean(roomAccess.lockedByPrivateSchedule);
    const todayDateKeyForRoom = getDateKey(new Date(nowClockMs));
    const isWaitingForBookedMeeting = !isLive && schedules.some((sc) => {
      if (sc.roomId !== room.id) return false;
      const occ = sc.completedOccurrences?.[todayDateKeyForRoom];
      if (occ?.status !== 'in-progress' || !occ.keepWaiting) return false;
      const [eh, em] = (sc.endTime || '23:59').split(':').map(Number);
      const nowD = new Date(nowClockMs);
      const endMs = new Date(
        nowD.getFullYear(),
        nowD.getMonth(),
        nowD.getDate(),
        Number.isFinite(eh) ? eh : 23,
        Number.isFinite(em) ? em : 59,
        0,
        0
      ).getTime();
      return nowClockMs <= endMs + 4 * 60 * 60_000;
    });
    const canPin = canEditMeetingRooms;
    const canEdit = canEditMeetingRooms || isOwner;
    const canDelete = canDeleteMeetingRooms || isOwner;
    const linkedMs = room.relatedMilestoneId ? milestonesByIdMap.get(room.relatedMilestoneId) : undefined;
    const isDraggingThis = draggingRoomId === room.id;
    const dropIndicator =
      dragOverRoom && dragOverRoom.roomId === room.id && draggingRoomId && draggingRoomId !== room.id
        ? dragOverRoom.position
        : null;

    // Unified clean room icon badge
    const iconBadge =
      room.kind === 'all-hands' ? (
        <div className="w-10 h-10 rounded-[10px] bg-[rgba(114,46,209,0.12)] dark:bg-purple-950/60 text-[#722ED1] dark:text-purple-300 flex items-center justify-center shrink-0">
          <Users className="w-4.5 h-4.5" />
        </div>
      ) : room.roleCode ? (
        <div className="w-10 h-10 rounded-[10px] bg-[rgba(24,144,255,0.10)] dark:bg-sky-950/60 text-[#1890FF] dark:text-sky-300 flex items-center justify-center shrink-0 text-[11px] font-bold tracking-tight">
          {room.roleCode.slice(0, 4)}
        </div>
      ) : (
        <div className="w-10 h-10 rounded-[10px] bg-[rgba(24,144,255,0.12)] dark:bg-sky-950/60 text-[#1890FF] dark:text-sky-300 flex items-center justify-center shrink-0">
          <Video className="w-4.5 h-4.5" />
        </div>
      );

    const roomMenuItems: ActionMenuItem[] = [
      ...(canPin
        ? [
          {
            key: 'pin',
            label: isPinned ? 'Bỏ ghim phòng' : 'Ghim phòng lên đầu',
            icon: isPinned ? (
              <PinOff className="w-3.5 h-3.5 text-[#838899]" />
            ) : (
              <Pin className="w-3.5 h-3.5 text-[#1890FF]" />
            ),
            onClick: () => togglePinRoom(room.id),
          },
        ]
        : []),
      {
        key: 'info',
        label: 'Xem thông tin phòng',
        icon: <Info className="w-3.5 h-3.5" />,
        onClick: () => setDetailRoom(room),
      },
      ...(canEdit
        ? [
          {
            key: 'edit',
            label: 'Chỉnh sửa phòng',
            icon: <Pencil className="w-3.5 h-3.5" />,
            onClick: () => handleOpenEditRoom(room),
          },
        ]
        : []),
      {
        key: 'copy',
        label: copiedRoomId === room.id ? 'Đã sao chép link' : 'Sao chép link mời họp',
        icon:
          copiedRoomId === room.id ? (
            <Check className="w-3.5 h-3.5 text-[#0AB185]" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          ),
        onClick: () => handleCopyRoomLink(room.id),
      },
      ...(canDelete
        ? [
          {
            key: 'delete',
            label: 'Xóa phòng họp',
            icon: <Trash2 className="w-3.5 h-3.5" />,
            danger: true,
            dividerBefore: true,
            onClick: () =>
              confirmDialog({
                title: 'Xóa phòng họp',
                message: `Bạn có chắc muốn xóa phòng "${room.title}" không?`,
                confirmText: 'Xóa phòng',
                type: 'danger',
                onConfirm: () => deleteRoom(room.id),
              }),
          },
        ]
        : []),
    ];

    return (
      <div
        key={room.id}
        draggable={canDragReorderLobby}
        onDragStart={(e) => {
          if (!canDragReorderLobby) return;
          setDraggingRoomId(room.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', room.id);
        }}
        onDragOver={(e) => {
          if (!draggingRoomId || draggingRoomId === room.id) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const rect = e.currentTarget.getBoundingClientRect();
          const pos: 'before' | 'after' =
            e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
          if (
            !dragOverRoom ||
            dragOverRoom.roomId !== room.id ||
            dragOverRoom.position !== pos
          ) {
            setDragOverRoom({ roomId: room.id, position: pos });
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          if (dragOverRoom?.roomId === room.id) {
            setDragOverRoom(null);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          const sourceId = draggingRoomId || e.dataTransfer.getData('text/plain');
          const pos =
            dragOverRoom && dragOverRoom.roomId === room.id ? dragOverRoom.position : 'after';
          setDraggingRoomId(null);
          setDragOverRoom(null);
          if (sourceId && sourceId !== room.id) {
            handleDropRoomOnTarget(sourceId, room.id, pos);
          }
        }}
        onDragEnd={() => {
          setDraggingRoomId(null);
          setDragOverRoom(null);
        }}
        className={`group/room relative bg-white dark:bg-slate-900 border rounded-[12px] px-3.5 sm:px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all duration-150 hover:shadow-[0_4px_14px_rgba(29,32,42,0.06)] ${
          isDraggingThis
            ? 'opacity-45 scale-[0.99] border-[#1890FF] border-dashed'
            : isLive
            ? 'border-[#0AB185]/65 ring-1 ring-[#0AB185]/15'
            : isWaitingForBookedMeeting
            ? 'border-[#0AB185]/50 ring-1 ring-[#0AB185]/10'
            : isPinnedStyle
            ? 'border-[#1890FF]/40 hover:border-[#1890FF]'
            : 'border-[#E8E9EF] dark:border-slate-800 hover:border-[#40A9FF]'
        }`}
      >
        {/* Crisp Drop Line Indicator above / below */}
        {dropIndicator === 'before' && (
          <div className="pointer-events-none absolute -top-[6px] inset-x-2 h-[3px] rounded-full bg-[#1890FF] shadow-[0_0_8px_rgba(24,144,255,0.65)] z-20" />
        )}
        {dropIndicator === 'after' && (
          <div className="pointer-events-none absolute -bottom-[6px] inset-x-2 h-[3px] rounded-full bg-[#1890FF] shadow-[0_0_8px_rgba(24,144,255,0.65)] z-20" />
        )}

        {isPinnedStyle && (
          <SahoTooltip content="Phòng được ghim" placement="top">
            <span className="absolute -top-1.5 -left-1.5 w-5 h-5 rounded-full bg-[#1890FF] text-white flex items-center justify-center shadow-xs ring-2 ring-[#F3F4F7] dark:ring-[#141414]">
              <Pin className="w-2.5 h-2.5" />
            </span>
          </SahoTooltip>
        )}

        {/* Left + Center: Drag Handle + Icon + Title + Status + Metadata strip */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          {canDragReorderLobby && (
            <SahoTooltip content="Kéo để sắp xếp thứ tự phòng" placement="top">
              <span className="hidden sm:inline-flex items-center justify-center w-4 h-8 -ml-1 text-[#C7CBD6] dark:text-slate-600 group-hover/room:text-[#838899] dark:group-hover/room:text-slate-400 cursor-grab active:cursor-grabbing shrink-0 transition-colors">
                <GripVertical className="w-4 h-4" />
              </span>
            </SahoTooltip>
          )}

          {iconBadge}

          <div className="min-w-0 flex-1 space-y-1">
            {/* Row 1: Room Name + Status Tag */}
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-[13.5px] font-bold text-[#1D202A] dark:text-slate-100 leading-snug truncate max-w-full">
                {room.title}
              </h3>

              {room.isPrivate && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[rgba(245,158,11,0.14)] text-[#B45309] dark:text-amber-300 text-[11px] font-semibold shrink-0">
                  <Lock className="w-2.5 h-2.5" />
                  <span>Private</span>
                </span>
              )}

              {isLockedByPrivateMeeting && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[rgba(255,77,79,0.12)] text-[#CF1322] dark:text-rose-300 text-[11px] font-semibold shrink-0">
                  <Lock className="w-2.5 h-2.5" />
                  <span>Đang họp riêng tư</span>
                </span>
              )}

              {isLive ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[rgba(10,177,133,0.14)] text-[#088E6A] dark:text-emerald-300 text-[11px] font-semibold shrink-0 transition-all duration-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185] animate-pulse" />
                  <span>Đang mở</span>
                </span>
              ) : isWaitingForBookedMeeting ? (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[rgba(10,177,133,0.12)] text-[#088E6A] dark:text-emerald-300 text-[11px] font-semibold shrink-0 transition-all duration-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185] animate-pulse" />
                  <span>Đang chờ họp</span>
                </span>
              ) : (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 text-[#838899] text-[11px] font-medium shrink-0 transition-all duration-200">
                  Đang đóng
                </span>
              )}
            </div>

            {/* Row 2: Inline Metadata (Category, Milestone, Description) */}
            <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-[11.5px] text-[#838899] dark:text-slate-400">
              <span className="inline-flex items-center gap-1 shrink-0">
                <Video className="w-3 h-3 text-[#A2A6B4]" />
                <span>Phòng họp</span>
              </span>

              {linkedMs && (
                <span className="inline-flex items-center gap-1 text-[#096DD9] dark:text-sky-300 font-medium min-w-0">
                  <Flag className="w-3 h-3 shrink-0" />
                  <span className="truncate max-w-[180px]">{linkedMs.title}</span>
                </span>
              )}

              {room.description && (
                <span className="truncate max-w-[360px] text-[#A2A6B4] dark:text-slate-500">
                  {room.description}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right: Live Avatar Stack (with hover popup) + Join CTA + Room ActionMenu */}
        <div className="flex items-center justify-end gap-2 shrink-0">
          {participants.length > 0 && (
            <div className="relative group/avatars flex items-center -space-x-2 pr-1 cursor-default tab-content-animate">
              {participants.slice(0, 4).map((p) => (
                <span
                  key={p.peerId}
                  className="ring-2 ring-white dark:ring-slate-900 rounded-full transition-transform duration-150 group-hover/avatars:scale-105"
                >
                  <UserAvatar
                    user={usersByAccountMap.get(p.account.toLowerCase())}
                    account={p.account}
                    size="xs"
                    shape="circle"
                  />
                </span>
              ))}
              {participants.length > 4 && (
                <span className="w-6 h-6 rounded-full bg-[#F3F4F7] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 ring-2 ring-white dark:ring-slate-900 text-[10px] font-bold text-[#1D202A] dark:text-slate-200 flex items-center justify-center">
                  +{participants.length - 4}
                </span>
              )}

              {/* Smooth Hover Popup listing all active participants */}
              <div className="absolute bottom-full right-0 mb-2 w-[236px] p-2.5 rounded-[12px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 shadow-[0_10px_28px_rgba(29,32,42,0.16)] z-40 opacity-0 translate-y-1.5 scale-95 pointer-events-none group-hover/avatars:opacity-100 group-hover/avatars:translate-y-0 group-hover/avatars:scale-100 group-hover/avatars:pointer-events-auto transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] origin-bottom-right">
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#838899] mb-2 px-1 flex items-center justify-between">
                  <span>Đang trong phòng</span>
                  <span className="text-[#0AB185] tabular-nums">{participants.length}</span>
                </div>
                <div className="space-y-1.5 max-h-[190px] overflow-y-auto pr-0.5">
                  {participants.map((p) => (
                    <div
                      key={p.peerId}
                      className="flex items-center justify-between gap-2 px-1 py-1 rounded-[7px] hover:bg-[#F8FAFB] dark:hover:bg-slate-800/70 transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <UserAvatar
                          user={usersByAccountMap.get(p.account.toLowerCase())}
                          account={p.account}
                          size="xs"
                          shape="circle"
                        />
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-semibold text-[#1D202A] dark:text-slate-100 truncate leading-tight">
                            {p.name}
                          </div>
                          <div className="text-[10px] text-[#838899] truncate leading-tight">
                            @{p.account}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-[5px] flex items-center justify-center shrink-0 ${p.isMuted
                          ? 'bg-[rgba(255,77,79,0.12)] text-[#FF4D4F]'
                          : 'bg-[rgba(10,177,133,0.14)] text-[#0AB185]'
                          }`}
                      >
                        {p.isMuted ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          <SahoTooltip
            disabled={!isLockedByPrivateMeeting}
            placement="top"
            content={
              roomAccess.reason ||
              'Phòng họp đang diễn ra cuộc họp riêng tư (Private). Chỉ thành viên được mời mới có thể tham gia.'
            }
          >
            <button
              type="button"
              disabled={isLockedByPrivateMeeting}
              onClick={() => {
                if (isLockedByPrivateMeeting) return;
                if (room.id === activeRoomId) {
                  setIsRoomMinimized(false);
                } else {
                  joinRoom(room.id, room);
                }
              }}
              className={`h-8 px-3.5 rounded-[8px] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 transition-all duration-150 ${
                isLockedByPrivateMeeting
                  ? 'bg-[#C7CBD6] dark:bg-slate-700 text-white/90 cursor-not-allowed pointer-events-none'
                  : room.id === activeRoomId
                  ? 'bg-[#1890FF] hover:bg-[#40A9FF] ring-2 ring-[#1890FF]/30 shadow-[0_2px_8px_rgba(24,144,255,0.3)] cursor-pointer active:scale-95'
                  : isLive
                  ? 'bg-[#0AB185] hover:bg-[#089a74] shadow-[0_2px_6px_rgba(10,177,133,0.26)] cursor-pointer active:scale-95'
                  : 'bg-[#1890FF] hover:bg-[#40A9FF] shadow-[0_2px_6px_rgba(24,144,255,0.24)] cursor-pointer active:scale-95'
              }`}
            >
              {isLockedByPrivateMeeting ? (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span>Riêng tư</span>
                </>
              ) : room.id === activeRoomId ? (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Quay lại phòng</span>
                </>
              ) : (
                <>
                  <Video className="w-3.5 h-3.5" />
                  <span>{isLive ? 'Tham gia' : 'Vào phòng'}</span>
                </>
              )}
            </button>
          </SahoTooltip>

          <ActionMenu
            items={roomMenuItems}
            size="md"
            menuWidth={210}
            align="right"
            buttonClassName="w-8 h-8 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800 text-[#838899] hover:text-[#1890FF] hover:border-[#1890FF]"
            title="Thao tác phòng họp"
            ariaLabel={`Thao tác phòng ${room.title}`}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col xl:flex-row gap-4 xl:gap-5 items-start pb-24 xl:pb-4">
      {/* MOBILE / TABLET SEGMENTED SWITCHER (< xl): instant switch between Rooms and Calendar + AI Notes */}
      <div className="xl:hidden w-full bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-1 flex items-center gap-1 shadow-[0_1px_3px_rgba(29,32,42,0.04)]">
        <button
          type="button"
          onClick={() => setMobileLobbyTab('ROOMS')}
          className={`flex-1 h-9 rounded-[9px] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
            mobileLobbyTab === 'ROOMS'
              ? 'bg-[#1890FF] text-white shadow-[0_2px_6px_rgba(24,144,255,0.25)]'
              : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200'
          }`}
        >
          <Video className="w-3.5 h-3.5" />
          <span>Phòng họp ({rooms.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileLobbyTab('CALENDAR')}
          className={`flex-1 h-9 rounded-[9px] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
            mobileLobbyTab === 'CALENDAR'
              ? 'bg-[#1890FF] text-white shadow-[0_2px_6px_rgba(24,144,255,0.25)]'
              : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200'
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>Lịch họp &amp; Biên bản</span>
        </button>
      </div>

      {/* LEFT COLUMN: Header + Grouped Meeting Rows (exact clean layout from reference!) */}
      <div
        className={`${
          mobileLobbyTab === 'ROOMS' ? 'block' : 'hidden'
        } xl:block flex-1 min-w-0 w-full space-y-4`}
      >
        {/* Clean Header Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-[19px] font-bold text-[#1D202A] dark:text-slate-100 leading-tight">
              Phòng Họp
            </h1>
            <p className="text-[12.5px] text-[#838899] dark:text-slate-400 mt-0.5">
              Họp tuần theo từng team &amp; trao đổi trực tiếp trên Saho Task.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="relative flex-1 sm:flex-initial sm:w-[210px]">
              <Search className="w-3.5 h-3.5 text-[#838899] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm phòng họp..."
                className="w-full h-9 pl-8.5 pr-3 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 text-[12.5px] text-[#1D202A] dark:text-slate-100 placeholder-[#838899] focus:outline-none focus:border-[#1890FF]"
              />
            </div>

            <button
              type="button"
              onClick={() => setIsCreateModalOpen(true)}
              className="h-9 px-3.5 rounded-[8px] bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition cursor-pointer active:scale-95 shrink-0"
            >
              <span>Tạo phòng họp</span>
            </button>
          </div>
        </div>

        {/* Meeting Rows List */}
        {!isRoomsLoaded && rooms.length === 0 ? (
          <div className="space-y-2.5">
            {[0, 1, 2, 3, 4].map((skeletonIdx) => (
              <div
                key={skeletonIdx}
                className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] px-4 py-3.5 flex items-center justify-between gap-3 animate-pulse"
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div className="w-10 h-10 rounded-[10px] bg-[#F3F4F7] dark:bg-slate-800 shrink-0" />
                  <div className="space-y-2 flex-1 max-w-[260px]">
                    <div className="h-3.5 rounded bg-[#E8E9EF] dark:bg-slate-800 w-3/4" />
                    <div className="h-2.5 rounded bg-[#F3F4F7] dark:bg-slate-800/80 w-1/2" />
                  </div>
                </div>
                <div className="h-8 w-24 rounded-[8px] bg-[#F3F4F7] dark:bg-slate-800 shrink-0" />
              </div>
            ))}
          </div>
        ) : matchingRooms.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-dashed border-[#D0D5DF] dark:border-slate-700 rounded-[12px] p-10 text-center space-y-2">
            <Video className="w-8 h-8 text-[#C7CBD6] mx-auto" />
            <p className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-200">
              Không tìm thấy phòng họp phù hợp
            </p>
            <p className="text-[12px] text-[#838899]">
              Thử từ khóa khác hoặc tạo mới một phòng họp.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Section 1: Pinned Rooms (any room can be pinned/unpinned & dragged to reorder!) */}
            {pinnedRooms.length > 0 && (
              <div className="space-y-2.5">
                {renderSectionDivider('Đã ghim')}
                {pinnedRooms.map((room) => renderRoomRow(room, true))}
              </div>
            )}

            {/* Section 2: All Equal Meeting Rooms (drag & drop to reorder or drag into Đã ghim) */}
            {regularRooms.length > 0 && (
              <div className="space-y-2.5">
                {pinnedRooms.length > 0 && renderSectionDivider('Phòng họp')}
                {regularRooms.map((room) => renderRoomRow(room, false))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* RIGHT COLUMN: Calendar Card (pinned cleanly below sticky Header on desktop, dedicated tab on mobile < xl) */}
      <aside
        className={`${
          mobileLobbyTab === 'CALENDAR' ? 'block' : 'hidden'
        } xl:block w-full xl:w-[348px] 2xl:w-[368px] shrink-0 xl:sticky xl:top-[80px] xl:self-start`}
      >
        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[16px] p-4 shadow-[0_2px_12px_rgba(29,32,42,0.04)] space-y-4 xl:max-h-[calc(100vh-104px)] xl:overflow-y-auto custom-scrollbar">
          {/* Calendar Header */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-[8px] bg-[rgba(24,144,255,0.10)] text-[#1890FF] flex items-center justify-center">
                <Calendar className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-[14px] font-bold text-[#1D202A] dark:text-slate-100 leading-tight">
                  Lịch họp
                </h2>
                <p className="text-[11px] text-[#838899]">
                  Tháng {monthIdx + 1}, {monthYear}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                  setSelectedDate(now);
                }}
                className="h-7 px-2 rounded-[6px] border border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800 text-[11px] font-semibold text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF] hover:text-[#1890FF] transition cursor-pointer"
              >
                Hôm nay
              </button>
              <button
                type="button"
                onClick={() => setCalendarMonth(new Date(monthYear, monthIdx - 1, 1))}
                title="Tháng trước"
                className="w-7 h-7 rounded-[6px] border border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800 text-[#838899] hover:text-[#1890FF] hover:border-[#1890FF] flex items-center justify-center transition cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setCalendarMonth(new Date(monthYear, monthIdx + 1, 1))}
                title="Tháng sau"
                className="w-7 h-7 rounded-[6px] border border-[#E8E9EF] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-800 text-[#838899] hover:text-[#1890FF] hover:border-[#1890FF] flex items-center justify-center transition cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Weekday Labels */}
          <div className="space-y-1.5">
            <div className="grid grid-cols-7 gap-1 text-center">
              {WEEKDAY_LABELS_VI.map((wd, idx) => (
                <div
                  key={wd}
                  className={`text-[11px] font-semibold py-1 ${idx === 6 ? 'text-[#1890FF]' : 'text-[#838899] dark:text-slate-400'
                    }`}
                >
                  {wd}
                </div>
              ))}
            </div>

            {/* Monthly Date Grid */}
            <div className="grid grid-cols-7 gap-1">
              {calendarCells.map((cell) => {
                const key = getDateKey(cell.date);
                const isToday = isSameCalendarDay(cell.date, todayDate);
                const isSelected = isSameCalendarDay(cell.date, selectedDate);
                const isSunday = cell.date.getDay() === 0;
                const hasSummary = (summariesByDateKey.get(key)?.length || 0) > 0;
                const hasBookedSchedule = visibleSchedules.some((sc) =>
                  doesScheduleOccurOnDate(sc, cell.date)
                );

                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setSelectedDate(cell.date);
                      if (!cell.inCurrentMonth) {
                        setCalendarMonth(
                          new Date(cell.date.getFullYear(), cell.date.getMonth(), 1)
                        );
                      }
                    }}
                    className={`relative h-9 rounded-[8px] text-[12px] font-medium flex flex-col items-center justify-center transition cursor-pointer ${isSelected
                      ? 'bg-[#1890FF] text-white font-bold shadow-[0_2px_6px_rgba(24,144,255,0.3)]'
                      : isToday
                        ? 'bg-[rgba(24,144,255,0.12)] text-[#1890FF] font-bold ring-1 ring-[#1890FF]/40'
                        : cell.inCurrentMonth
                          ? 'text-[#1D202A] dark:text-slate-200 hover:bg-[#F3F4F7] dark:hover:bg-slate-800'
                          : 'text-[#C7CBD6] dark:text-slate-600 hover:bg-[#F8FAFB] dark:hover:bg-slate-800/40'
                      }`}
                  >
                    <span className="leading-none tabular-nums">{cell.date.getDate()}</span>
                    {(hasSummary || hasBookedSchedule) && (
                      <span className="flex items-center gap-0.5 mt-1">
                        {hasBookedSchedule && (
                          <span
                            className={`w-1 h-1 rounded-full ${isSelected ? 'bg-white' : 'bg-[#0AB185]'
                              }`}
                          />
                        )}
                        {hasSummary && (
                          <span
                            className={`w-1 h-1 rounded-full ${isSelected ? 'bg-white' : 'bg-[#1890FF]'
                              }`}
                          />
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Day Schedule & Notes Preview */}
          <div
            key={selectedDateKey}
            className="pt-3 border-t border-[#E8E9EF] dark:border-slate-800 space-y-2.5 tab-content-animate"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[12.5px] font-bold text-[#1D202A] dark:text-slate-100 truncate">
                  {formatVietnameseFullDate(selectedDate)}
                </span>
                {isSameCalendarDay(selectedDate, todayDate) && (
                  <SahoStatusTag variant="info" shape="tag" size="sm">
                    Hôm nay
                  </SahoStatusTag>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setEditingSchedule(null);
                  setIsBookModalReadOnly(false);
                  setIsBookModalOpen(true);
                }}
                className="h-7 px-2.5 rounded-[7px] bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[11.5px] font-semibold inline-flex items-center gap-1 shrink-0 shadow-[0_2px_6px_rgba(24,144,255,0.25)] transition cursor-pointer active:scale-95"
                title={`Đặt lịch họp cho ${formatVietnameseFullDate(selectedDate)}`}
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                <span>Book meeting</span>
              </button>
            </div>

            {/* Compact Role filter strip for Admin when viewing Sunday weekly role meetings */}
            {isAdminUser && weeklyRoleDaySchedules.length > 1 && (
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => setWeeklyRoleFilter('ALL')}
                  className={`h-6 px-2 rounded-full text-[10.5px] font-semibold border transition cursor-pointer ${
                    weeklyRoleFilter === 'ALL'
                      ? 'bg-[#0AB185] border-[#0AB185] text-white'
                      : 'bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-700 text-[#5B6070] dark:text-slate-300 hover:border-[#0AB185]'
                  }`}
                >
                  Tất cả ({weeklyRoleDaySchedules.length})
                </button>
                {weeklyRoleDaySchedules.map((sc) => {
                  const code = sc.roleCode || sc.topic;
                  const active = weeklyRoleFilter === code;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => setWeeklyRoleFilter(active ? 'ALL' : code)}
                      className={`h-6 px-2 rounded-full text-[10.5px] font-semibold border transition cursor-pointer ${
                        active
                          ? 'bg-[#1890FF] border-[#1890FF] text-white'
                          : 'bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-700 text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF]'
                      }`}
                    >
                      {code}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Booked Meetings for Selected Date */}
            {displayedDaySchedules.length > 0 && (
              <div className="space-y-2">
                {displayedDaySchedules.map((sc) => {
                  const targetRoom = rooms.find((r) => r.id === sc.roomId);
                  // System weekly Sunday role meetings can ONLY be edited/deleted by Admin
                  const canManageSchedule = sc.isSystemWeeklyRoleMeeting
                    ? currentUser?.role === 'Admin'
                    : Boolean(
                        isUserAdminOrPM(currentUser) ||
                          currentUser?.role === 'Leader' ||
                          (currentUser?.account &&
                            sc.createdByAccount &&
                            sc.createdByAccount.toLowerCase() === currentUser.account.toLowerCase())
                      );
                  const occurrenceState = sc.completedOccurrences?.[selectedDateKey] || null;
                  const targetRoomLiveCount = Object.keys(targetRoom?.participants || {}).length;
                  const todayDateKeyNow = getDateKey(new Date(nowClockMs));
                  const [endH, endM] = (sc.endTime || '23:59').split(':').map(Number);
                  const schedEndMs = new Date(
                    selectedDate.getFullYear(),
                    selectedDate.getMonth(),
                    selectedDate.getDate(),
                    Number.isFinite(endH) ? endH : 23,
                    Number.isFinite(endM) ? endM : 59,
                    0,
                    0
                  ).getTime();
                  const hasAnyAttendee = Boolean(
                    occurrenceState?.attended && Object.keys(occurrenceState.attended).length > 0
                  );
                  const isKeepWaitingExpired =
                    occurrenceState?.status === 'in-progress' &&
                    Boolean(occurrenceState?.keepWaiting) &&
                    targetRoomLiveCount === 0 &&
                    (selectedDateKey < todayDateKeyNow || nowClockMs > schedEndMs + 4 * 60 * 60_000);
                  const isExpiredWithoutJoin =
                    occurrenceState?.status !== 'completed' &&
                    occurrenceState?.status !== 'in-progress' &&
                    !hasAnyAttendee &&
                    nowClockMs >= schedEndMs &&
                    (selectedDateKey < todayDateKeyNow || targetRoomLiveCount === 0);
                  const isCompleted =
                    occurrenceState?.status === 'completed' ||
                    isExpiredWithoutJoin ||
                    isKeepWaitingExpired;
                  const isWaitingHold =
                    !isCompleted &&
                    occurrenceState?.status === 'in-progress' &&
                    Boolean(occurrenceState?.keepWaiting) &&
                    targetRoomLiveCount === 0;
                  const canEndThisSchedule = canEndSchedule(sc);
                  const activeMatchForCard =
                    !isCompleted && selectedDateKey === todayDateKeyNow
                      ? getActiveScheduleForRoom(sc.roomId, [sc], nowClockMs)
                      : null;
                  const isLiveInProgress =
                    !isCompleted &&
                    !isWaitingHold &&
                    (occurrenceState?.status === 'in-progress' ||
                      Boolean(activeMatchForCard && targetRoomLiveCount > 0));
                  const linkedSummary = findMatchingSummaryForSchedule(
                    sc,
                    selectedDateKey,
                    summaries
                  );
                  const statusBadgeLabel = isCompleted
                    ? 'Đã kết thúc'
                    : isWaitingHold
                      ? 'Đang chờ họp'
                      : isLiveInProgress
                        ? 'Đang diễn ra'
                        : sc.recurrence === 'weekly'
                          ? 'Hàng tuần'
                          : sc.recurrence === 'monthly'
                            ? 'Hàng tháng'
                            : 'Đã lên lịch';
                  const roomDisplayTitle = targetRoom?.title || sc.roomTitle || 'Vào phòng';
                  const extraCount = sc.invitedAccounts.length - 4;

                  return (
                    <div
                      key={sc.id}
                      onClick={() => {
                        setEditingSchedule(sc);
                        setIsBookModalReadOnly(true);
                        setIsBookModalOpen(true);
                      }}
                      title="Bấm để xem chi tiết lịch họp"
                      className={`group p-3.5 rounded-[12px] border space-y-2.5 transition cursor-pointer ${
                        isCompleted
                          ? 'bg-[#F8FAFB] dark:bg-[#202124] border-[#E8E9EF] dark:border-[#323438] hover:border-[#C7CBD6] dark:hover:border-slate-600'
                          : 'bg-[rgba(10,177,133,0.06)] dark:bg-emerald-950/25 border-[#0AB185]/25 hover:border-[#0AB185]/60'
                      }`}
                    >
                      {/* Row 1: Meeting Topic + Subtle Actions */}
                      <div className="flex items-start justify-between gap-2">
                        <h4 className="text-[13.5px] font-bold text-[#1D202A] dark:text-slate-100 leading-snug line-clamp-1 flex items-center gap-1.5 min-w-0">
                          {sc.isPrivate && (
                            <Lock className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                          )}
                          {sc.isSystemWeeklyRoleMeeting && sc.roleCode && (
                            <span className="px-1.5 py-0.5 rounded bg-[rgba(24,144,255,0.12)] text-[#096DD9] dark:text-sky-300 text-[10px] font-bold shrink-0">
                              {sc.roleCode}
                            </span>
                          )}
                          <span className="truncate">{sc.topic}</span>
                        </h4>
                        {canManageSchedule && (
                          <div className="flex items-center gap-0.5 shrink-0 -mt-0.5 -mr-1">
                            {isCompleted && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  confirmDialog({
                                    title: 'Mở lại lịch họp',
                                    message: `Chuyển lịch họp "${sc.topic}" về trạng thái chưa kết thúc?`,
                                    confirmText: 'Mở lại',
                                    onConfirm: () => reopenSchedule(sc.id, selectedDateKey),
                                  });
                                }}
                                title="Mở lại lịch họp"
                                className="w-6 h-6 rounded-[6px] text-[#838899] hover:text-[#1890FF] hover:bg-white/80 dark:hover:bg-slate-800 flex items-center justify-center transition cursor-pointer"
                              >
                                <RefreshCw className="w-3 h-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingSchedule(sc);
                                setIsBookModalReadOnly(false);
                                setIsBookModalOpen(true);
                              }}
                              title="Sửa lịch họp"
                              className="w-6 h-6 rounded-[6px] text-[#838899] hover:text-[#1890FF] hover:bg-white/80 dark:hover:bg-slate-800 flex items-center justify-center transition cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                confirmDialog({
                                  title: 'Xóa lịch họp',
                                  message: `Bạn có chắc muốn xóa lịch họp "${sc.topic}" không?`,
                                  confirmText: 'Xóa lịch',
                                  type: 'danger',
                                  onConfirm: () => deleteSchedule(sc.id),
                                });
                              }}
                              title="Xóa lịch họp"
                              className="w-6 h-6 rounded-[6px] text-[#838899] hover:text-[#FF4D4F] hover:bg-white/80 dark:hover:bg-slate-800 flex items-center justify-center transition cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Row 2: Status Pill (SahoStatusTag) + Large Clear Clock & Time */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <SahoStatusTag
                          variant={isCompleted ? 'neutral' : isLiveInProgress ? 'info' : 'success'}
                          showDot
                          shape="pill"
                          size="md"
                        >
                          {statusBadgeLabel}
                        </SahoStatusTag>

                        <div className="inline-flex items-center gap-1.5 text-[#1D202A] dark:text-slate-100">
                          <Clock className="w-5 h-5 text-[#1D202A]/70 dark:text-slate-300 shrink-0" />
                          <span className="font-mono text-[17px] font-extrabold tracking-tight tabular-nums leading-none">
                            {sc.startTime}
                          </span>
                          <span className="font-mono text-[12.5px] font-semibold text-[#838899] tabular-nums leading-none">
                            – {sc.endTime}
                          </span>
                        </div>
                      </div>

                      {/* Row 3: 1-line Description right above Participants */}
                      {sc.description && (
                        <p
                          title={sc.description}
                          className="text-[11.5px] text-[#5B6070] dark:text-slate-300 truncate leading-snug"
                        >
                          {sc.description}
                        </p>
                      )}

                      {/* Row 4: Participants Label + Avatar Stack (Left) & Actions (Right) */}
                      <div className="space-y-1.5 pt-0.5">
                        <div className="text-[11px] font-medium text-[#838899]">
                          Thành viên
                        </div>
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          {sc.invitedAccounts.length > 0 ? (
                            <div className="flex items-center -space-x-2 min-w-0">
                              {sc.invitedAccounts.slice(0, 4).map((acc) => {
                                const uObj = usersByAccountMap.get(acc.toLowerCase());
                                return (
                                  <span
                                    key={acc}
                                    title={uObj?.name ? `${uObj.name} (@${acc})` : `@${acc}`}
                                    className="ring-2 ring-white dark:ring-slate-900 rounded-full shrink-0"
                                  >
                                    <UserAvatar
                                      user={uObj}
                                      account={acc}
                                      size="sm"
                                      shape="circle"
                                    />
                                  </span>
                                );
                              })}
                              {extraCount > 0 && (
                                <span className="w-7 h-7 rounded-full bg-white dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 ring-2 ring-white dark:ring-slate-900 text-[10.5px] font-bold text-[#1D202A] dark:text-slate-200 flex items-center justify-center shrink-0 tabular-nums">
                                  +{String(extraCount).padStart(2, '0')}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-[#838899] italic">Mở cho cả team</span>
                          )}

                          {!isCompleted ? (
                            <div className="flex items-center gap-1.5 shrink-0">
                              {canEndThisSchedule && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    confirmDialog({
                                      title: 'Kết thúc lịch họp',
                                      message: linkedSummary
                                        ? `Đánh dấu cuộc họp "${sc.topic}" đã kết thúc? Hệ thống sẽ tự động gắn biên bản họp AI lúc ${formatMessageTime(linkedSummary.createdAt)} vào lịch họp này.`
                                        : `Đánh dấu cuộc họp "${sc.topic}" đã kết thúc? Khi có biên bản họp AI tương ứng, hệ thống sẽ tự động liên kết vào lịch này.`,
                                      confirmText: 'Kết thúc',
                                      onConfirm: () =>
                                        completeSchedule(sc.id, selectedDateKey, linkedSummary?.id),
                                    });
                                  }}
                                  title="Đánh dấu cuộc họp này đã kết thúc"
                                  className="h-8 px-2.5 rounded-[8px] bg-white dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 hover:border-[#0AB185] hover:text-[#088E6A] dark:hover:text-emerald-300 text-[#5B6070] dark:text-slate-200 text-[11.5px] font-semibold inline-flex items-center gap-1 shrink-0 transition cursor-pointer active:scale-95"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Kết thúc</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (sc.roomId === activeRoomId) {
                                    setIsRoomMinimized(false);
                                  } else {
                                    joinRoom(sc.roomId, targetRoom);
                                  }
                                }}
                                title={`Vào phòng "${roomDisplayTitle}"`}
                                className={`h-8 px-3 rounded-[8px] text-white text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 transition-all duration-150 cursor-pointer active:scale-95 ${
                                  sc.roomId === activeRoomId
                                    ? 'bg-[#1890FF] hover:bg-[#40A9FF] ring-2 ring-[#1890FF]/30 shadow-[0_2px_8px_rgba(24,144,255,0.3)]'
                                    : 'bg-[#1890FF] hover:bg-[#40A9FF] shadow-[0_2px_6px_rgba(24,144,255,0.24)]'
                                }`}
                              >
                                {sc.roomId === activeRoomId ? (
                                  <>
                                    <Maximize2 className="w-3.5 h-3.5" />
                                    <span>Quay lại</span>
                                  </>
                                ) : (
                                  <>
                                    <Video className="w-3.5 h-3.5" />
                                    <span>Vào phòng</span>
                                  </>
                                )}
                              </button>
                            </div>
                          ) : occurrenceState?.endedAt ? (
                            <span className="text-[11px] text-[#838899] tabular-nums shrink-0">
                              Xong lúc {formatMessageTime(occurrenceState.endedAt)}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* Row 5: Auto-linked Meeting Note on Completed Schedule */}
                      {isCompleted && (
                        linkedSummary ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setViewingSummary(linkedSummary);
                            }}
                            className="w-full px-2.5 py-2 rounded-[9px] bg-white dark:bg-[#17181B] border border-[#BAE0FF] dark:border-[#1890FF]/35 hover:border-[#1890FF] hover:bg-[#F0F7FF]/60 dark:hover:bg-[#1890FF]/12 flex items-center justify-between gap-2 text-left transition cursor-pointer group/note"
                            title="Mở biên bản họp AI đã gắn với lịch họp này"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <div className="w-6 h-6 rounded-[6px] bg-[rgba(24,144,255,0.12)] text-[#1890FF] flex items-center justify-center shrink-0">
                                <FileText className="w-3.5 h-3.5" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-[11.5px] font-semibold text-[#1890FF] truncate leading-tight">
                                  Biên bản họp AI
                                </div>
                                <div className="text-[10.5px] text-[#838899] truncate tabular-nums leading-tight">
                                  {formatMessageTime(linkedSummary.createdAt)}
                                  {linkedSummary.durationSec
                                    ? ` · ${Math.max(1, Math.round(linkedSummary.durationSec / 60))} phút`
                                    : ''}
                                </div>
                              </div>
                            </div>
                            <ExternalLink className="w-3.5 h-3.5 text-[#1890FF] shrink-0 opacity-75 group-hover/note:opacity-100 transition" />
                          </button>
                        ) : (
                          <div className="px-2.5 py-1.5 rounded-[8px] bg-white/70 dark:bg-[#17181B]/60 border border-dashed border-[#D0D5DF] dark:border-[#323438] text-[11px] text-[#838899] flex items-center gap-1.5">
                            <FileText className="w-3 h-3 shrink-0 opacity-70" />
                            <span>Chưa có biên bản họp AI gắn kèm</span>
                          </div>
                        )
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Non-Admin toggle to expand/collapse other teams' public Sunday weekly meetings */}
            {!isAdminUser && otherWeeklyRoleDaySchedules.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAllWeeklyRoleSchedules((v) => !v)}
                className="w-full py-1.5 px-2.5 rounded-[8px] border border-dashed border-[#D5DBE5] dark:border-slate-700 bg-[#F8FAFB] dark:bg-slate-900/60 hover:border-[#0AB185] text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 hover:text-[#088E6A] dark:hover:text-emerald-300 transition cursor-pointer"
              >
                {showAllWeeklyRoleSchedules
                  ? 'Thu gọn lịch định kỳ các role khác'
                  : `Xem thêm lịch định kỳ các role khác (+${otherWeeklyRoleDaySchedules.length})`}
              </button>
            )}

            {/* Drag & Drop or Click: Upload thông tin họp directly from Lobby */}
            <div className="space-y-1.5">
              <input
                ref={lobbyMediaFileInputRef}
                type="file"
                accept=".webm,.mp4,.mp3,.wav,.m4a,.ogg,.txt,.md,audio/*,video/*,text/plain"
                onChange={(e) => handleUploadMeetingFile(e, null)}
                className="hidden"
              />
              <div
                role="button"
                tabIndex={0}
                onClick={() => {
                  if (isGeneratingSummary) return;
                  clearAiSummaryError();
                  lobbyMediaFileInputRef.current?.click();
                }}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !isGeneratingSummary) {
                    e.preventDefault();
                    clearAiSummaryError();
                    lobbyMediaFileInputRef.current?.click();
                  }
                }}
                onDragEnter={handleDragOverMeetingZone}
                onDragOver={handleDragOverMeetingZone}
                onDragLeave={handleDragLeaveMeetingZone}
                onDrop={(e) => handleDropMeetingFile(e, null)}
                className={`w-full px-3 py-3 rounded-[10px] border border-dashed text-center transition select-none ${isGeneratingSummary
                  ? 'opacity-70 cursor-not-allowed bg-[#F8FAFB] dark:bg-slate-800/80 border-[#1890FF]/40'
                  : isDraggingMeetingFile
                    ? 'bg-[rgba(24,144,255,0.1)] border-[#1890FF] text-[#1890FF] cursor-copy scale-[1.01]'
                    : 'bg-[#F8FAFB] dark:bg-slate-800/80 border-[#C7CBD6] dark:border-slate-600 hover:border-[#1890FF] text-[#1D202A] dark:text-slate-200 hover:text-[#1890FF] cursor-pointer'
                  }`}
              >
                {isGeneratingSummary ? (
                  <div className="inline-flex items-center justify-center gap-2 text-[12px] font-semibold text-[#1890FF]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span className="truncate">{aiSummaryStatusText || 'AI đang phân tích...'}</span>
                  </div>
                ) : (
                  <>
                    <div className="inline-flex items-center justify-center gap-1.5 text-[12px] font-semibold">
                      <Upload className="w-3.5 h-3.5 text-[#1890FF] shrink-0" />
                      <span>
                        {isDraggingMeetingFile ? 'Thả file vào đây để phân tích' : 'Upload thông tin họp'}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-[#838899] mt-0.5">
                      Kéo thả hoặc chọn file (.webm, .mp4, .mp3, .wav, .txt)
                    </div>
                  </>
                )}
              </div>
              {aiSummaryError && !isGeneratingSummary && (
                <div className="p-2 rounded-[8px] bg-[rgba(255,77,79,0.08)] border border-[#FF4D4F]/30 text-[11px] text-[#FF4D4F] leading-snug">
                  {aiSummaryError}
                </div>
              )}
            </div>

            {selectedDaySummaries.length > 0 ? (
              <div className="space-y-2 max-h-[260px] overflow-y-auto pr-0.5">
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#838899]">
                  Biên bản họp AI ({selectedDaySummaries.length})
                </div>
                {selectedDaySummaries.map((sum) => (
                  <div
                    key={sum.id}
                    onClick={() => setViewingSummary(sum)}
                    className="p-2.5 rounded-[10px] bg-[#F8FAFB] dark:bg-slate-800/60 border border-[#E8E9EF] dark:border-slate-700/80 hover:border-[#1890FF] transition cursor-pointer space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[12px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                          {sum.roomTitle}
                        </div>
                        <div className="text-[10.5px] text-[#838899] inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          <span>{formatMessageTime(sum.createdAt)}</span>
                          {sum.roleCode && <span>· {sum.roleCode}</span>}
                        </div>
                      </div>
                      {(isUserAdminOrPM(currentUser) ||
                        currentUser?.account?.toLowerCase() === sum.createdByAccount.toLowerCase()) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              confirmDialog({
                                title: 'Xóa biên bản họp',
                                message: 'Bạn có chắc chắn muốn xóa biên bản này không?',
                                confirmText: 'Xóa',
                                type: 'danger',
                                onConfirm: () => deleteSummary(sum.id),
                              });
                            }}
                            className="w-6 h-6 rounded text-[#838899] hover:text-[#FF4D4F] flex items-center justify-center shrink-0 cursor-pointer"
                            title="Xóa biên bản"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                    </div>
                    <p className="text-[11.5px] text-[#838899] dark:text-slate-300 line-clamp-3 leading-relaxed">
                      {sum.summary}
                    </p>
                  </div>
                ))}
              </div>
            ) : selectedDaySchedules.length === 0 ? (
              <div className="py-5 text-center rounded-[10px] bg-[#F8FAFB] dark:bg-slate-800/40 border border-dashed border-[#E8E9EF] dark:border-slate-700/70">
                <p className="text-[12px] text-[#838899]">
                  Chưa có lịch họp nào trong ngày này
                </p>
              </div>
            ) : null}

            {/* Legend */}
            <div className="pt-1 flex items-center flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-[#838899]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185]" />
                <span>Có lịch họp</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#1890FF]" />
                <span>Có biên bản họp</span>
              </span>
            </div>
          </div>
        </div>
      </aside>

      {/* ROOM DETAIL INFO MODAL (2-Column Layout matching Chi tiết lịch họp + Room Booking Timeline) */}
      {(() => {
        const liveDetailRoom = detailRoom
          ? rooms.find((r) => r.id === detailRoom.id) || detailRoom
          : null;
        const isDetailOwner = isRoomCreator(liveDetailRoom);
        const detailCanEdit = Boolean(liveDetailRoom && (canEditMeetingRooms || isDetailOwner));
        const detailCanDelete = Boolean(liveDetailRoom && (canDeleteMeetingRooms || isDetailOwner));

        return (
          <MeetingRoomDetailModal
            room={liveDetailRoom}
            onClose={() => setDetailRoom(null)}
            schedules={schedules}
            users={users}
            currentUserAccount={currentUser?.account}
            initialDate={selectedDate}
            canEdit={detailCanEdit}
            canDelete={detailCanDelete}
            copiedRoomId={copiedRoomId}
            onEdit={(target) => handleOpenEditRoom(target)}
            onDelete={(target) =>
              confirmDialog({
                title: 'Xóa phòng họp',
                message: `Bạn có chắc muốn xóa phòng "${target.title}" không?`,
                confirmText: 'Xóa phòng',
                type: 'danger',
                onConfirm: () => deleteRoom(target.id),
              })
            }
            onCopyLink={(roomId) => handleCopyRoomLink(roomId)}
            onJoinRoom={(target) => joinRoom(target.id, target)}
            onSelectSchedule={(sc) => {
              setEditingSchedule(sc);
              setIsBookModalReadOnly(true);
              setIsBookModalOpen(true);
            }}
          />
        );
      })()}

      {/* EDIT MEETING ROOM MODAL (Shared Saho <Modal />) */}
      <Modal
        isOpen={Boolean(editingRoom)}
        onClose={() => setEditingRoom(null)}
        title="Chỉnh sửa phòng họp"
        description="Cập nhật tên, mô tả và quyền riêng tư của phòng họp"
        size="md"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <button
              type="button"
              onClick={() => setEditingRoom(null)}
              className="saho-modal-btn-secondary"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={!editRoomTitle.trim() || isSavingEditRoom}
              onClick={handleEditRoomSubmit}
              className="saho-modal-btn-primary inline-flex items-center gap-1.5"
            >
              {isSavingEditRoom && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Lưu thay đổi</span>
            </button>
          </div>
        }
      >
        <form onSubmit={handleEditRoomSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[12px] font-semibold text-[#1D202A] dark:text-slate-200 block">
              Tên phòng họp <span className="text-[#FF4D4F]">*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              value={editRoomTitle}
              onChange={(e) => setEditRoomTitle(e.target.value)}
              placeholder="Nhập tên phòng họp..."
              className="w-full saho-modal-input"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[12px] font-semibold text-[#1D202A] dark:text-slate-200 block">
              Mô tả phòng họp
            </label>
            <textarea
              rows={3}
              value={editRoomDesc}
              onChange={(e) => setEditRoomDesc(e.target.value)}
              placeholder="Ghi ngắn gọn mục đích hoặc nội dung cuộc họp..."
              className="w-full rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-[12px] text-[#1D202A] dark:text-slate-100 placeholder-[#838899] focus:outline-none focus:border-[#1890FF]"
            />
          </div>

          <div className="p-3 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700 bg-[#FAFBFD] dark:bg-slate-800/40 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="w-4 h-4 text-[#D97706] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100 leading-tight">
                    Phòng họp riêng tư (Private)
                  </div>
                  <div className="text-[11px] text-[#838899] leading-snug mt-0.5">
                    Chỉ người tạo và thành viên được mời mới thấy và vào phòng này
                  </div>
                </div>
              </div>
              <SahoToggle
                size="sm"
                checked={editRoomPrivate}
                onChange={setEditRoomPrivate}
              />
            </div>

            {editRoomPrivate &&
              renderPrivateAllowlistPicker({
                selectedAccounts: editRoomAllowedAccounts,
                setSelectedAccounts: setEditRoomAllowedAccounts,
                search: editRoomMemberSearch,
                setSearch: setEditRoomMemberSearch,
                ownerAccount: editingRoom?.createdByAccount,
              })}
          </div>
        </form>
      </Modal>

      {/* CREATE MEETING ROOM MODAL (Shared Saho <Modal />) */}
      <Modal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        title="Tạo phòng họp mới"
        description="Khởi tạo phòng họp mới cho team"
        size="md"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <button
              type="button"
              onClick={() => setIsCreateModalOpen(false)}
              className="saho-modal-btn-secondary"
            >
              Hủy
            </button>
            <button
              type="button"
              disabled={!newRoomTitle.trim() || isCreatingRoom}
              onClick={handleCreateRoomSubmit}
              className="saho-modal-btn-primary inline-flex items-center gap-1.5"
            >
              {isCreatingRoom && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Tạo phòng</span>
            </button>
          </div>
        }
      >
        <form onSubmit={handleCreateRoomSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-[12px] font-semibold text-[#1D202A] dark:text-slate-200 block">
              Tên phòng họp <span className="text-[#FF4D4F]">*</span>
            </label>
            <input
              type="text"
              required
              autoFocus
              value={newRoomTitle}
              onChange={(e) => setNewRoomTitle(e.target.value)}
              placeholder="VD: Saho | Gmm | Training, Review thiết kế..."
              className="w-full saho-modal-input"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[12px] font-semibold text-[#1D202A] dark:text-slate-200 block">
              Nội dung / Mục tiêu cuộc họp
            </label>
            <textarea
              rows={3}
              value={newRoomDesc}
              onChange={(e) => setNewRoomDesc(e.target.value)}
              placeholder="Ghi ngắn gọn nội dung cần chốt trong buổi họp..."
              className="w-full rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-[12px] text-[#1D202A] dark:text-slate-100 placeholder-[#838899] focus:outline-none focus:border-[#1890FF]"
            />
          </div>

          <div className="p-3 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700 bg-[#FAFBFD] dark:bg-slate-800/40 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <Lock className="w-4 h-4 text-[#D97706] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100 leading-tight">
                    Phòng họp riêng tư (Private)
                  </div>
                  <div className="text-[11px] text-[#838899] leading-snug mt-0.5">
                    Chỉ người tạo và thành viên được mời mới thấy và vào phòng này
                  </div>
                </div>
              </div>
              <SahoToggle
                size="sm"
                checked={newRoomPrivate}
                onChange={setNewRoomPrivate}
              />
            </div>

            {newRoomPrivate &&
              renderPrivateAllowlistPicker({
                selectedAccounts: newRoomAllowedAccounts,
                setSelectedAccounts: setNewRoomAllowedAccounts,
                search: newRoomMemberSearch,
                setSearch: setNewRoomMemberSearch,
                ownerAccount: currentUser?.account,
              })}
          </div>
        </form>
      </Modal>

      <BookMeetingModal
        isOpen={isBookModalOpen}
        onClose={() => {
          setIsBookModalOpen(false);
          setEditingSchedule(null);
          setIsBookModalReadOnly(false);
        }}
        initialDateStr={selectedDateKey}
        editingSchedule={editingSchedule}
        readOnly={isBookModalReadOnly}
        occurrenceState={
          editingSchedule ? editingSchedule.completedOccurrences?.[selectedDateKey] || null : null
        }
        linkedSummary={
          editingSchedule
            ? findMatchingSummaryForSchedule(editingSchedule, selectedDateKey, summaries)
            : null
        }
        onOpenSummary={(sum) => {
          setIsBookModalOpen(false);
          setEditingSchedule(null);
          setIsBookModalReadOnly(false);
          setViewingSummary(sum);
        }}
        rooms={rooms}
        schedules={schedules}
        users={users}
        roles={roles}
        currentUser={currentUser}
        onCreateRoom={createRoom}
        onSave={async (input, editingId) => {
          if (editingId) {
            return await updateSchedule(editingId, input);
          }
          const created = await createSchedule(input);
          if (created && created.date && /^\d{4}-\d{2}-\d{2}$/.test(created.date)) {
            const [y, m, d] = created.date.split('-').map(Number);
            const target = new Date(y, m - 1, d);
            setSelectedDate(target);
            setCalendarMonth(new Date(y, m - 1, 1));
          }
          return Boolean(created);
        }}
      />

      {summaryDetailModal}

      {/* Move Participant to Another Room Modal */}
      <Modal
        isOpen={Boolean(moveTargetPeer && activeRoom)}
        onClose={() => setMoveTargetPeer(null)}
        size="sm"
        icon={<ArrowRightLeft className="w-4 h-4 text-[#1890FF]" />}
        title={`Chuyển ${moveTargetPeer?.name || moveTargetPeer?.account || 'thành viên'} sang phòng khác`}
        description={
          activeRoom ? `Từ phòng "${activeRoom.title}"` : undefined
        }
      >
        <div className="space-y-1.5">
          {rooms
            .filter((r) => r.id !== activeRoom?.id)
            .map((targetRoom) => {
              const count = Object.keys(targetRoom.participants || {}).length;
              return (
                <button
                  key={targetRoom.id}
                  type="button"
                  onClick={() => {
                    if (activeRoom && moveTargetPeer) {
                      void moveParticipantToRoom(
                        activeRoom.id,
                        moveTargetPeer.peerId,
                        targetRoom.id
                      );
                    }
                    setMoveTargetPeer(null);
                  }}
                  className="w-full px-3 py-2.5 rounded-[10px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-800/60 hover:border-[#1890FF] hover:bg-[#F0F7FF] dark:hover:bg-sky-950/40 flex items-center justify-between gap-2 text-left transition cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {targetRoom.isPrivate ? (
                      <Lock className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                    ) : (
                      <Video className="w-3.5 h-3.5 text-[#1890FF] shrink-0" />
                    )}
                    <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-100 truncate">
                      {targetRoom.title}
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-[#838899] dark:text-slate-400 shrink-0">
                    {count} người
                  </span>
                </button>
              );
            })}
        </div>
      </Modal>
    </div>
  );
};

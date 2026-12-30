import type { User } from './task';
import {
  checkUserSystemPermission,
  type SystemPermissionsMatrix,
} from '../lib/permissionsHelper';

export type MeetingRoomKind = 'team' | 'all-hands' | 'urgent' | 'transfer';

// Default accounts with Meeting access (configurable dynamically in Admin -> Phân quyền).
export const MEETING_BETA_ALLOWED_ACCOUNTS: readonly string[] = [
  'admin',
  'lichdt',
  'quynhnv',
  'khanhtp',
];

export function canAccessMeetings(
  user?: Partial<User> | null,
  systemPermissions?: SystemPermissionsMatrix | null
): boolean {
  if (!user?.account) return false;
  return checkUserSystemPermission(user as User, 'meeting_access', systemPermissions);
}

export interface MeetingPublishedTrack {
  trackName: string;
  kind: 'audio' | 'screen-video' | 'screen-audio' | 'camera-video';
  mid?: string;
}

export interface MeetingParticipant {
  peerId: string;
  account: string;
  name: string;
  role?: string;
  specializations?: string[];
  avatar?: string;
  sessionId?: string;
  joinedAt: number;
  lastHeartbeat?: number;
  isMuted: boolean;
  isSpeaking?: boolean;
  isHandRaised?: boolean;
  isScreenSharing?: boolean;
  isCameraOn?: boolean;
  isRecording?: boolean;
  isAiRecording?: boolean;
  muteCommandAt?: number;
  muteCommandBy?: string;
  moveCommandAt?: number;
  moveCommandBy?: string;
  moveCommandTargetRoomId?: string;
  moveCommandTargetRoomTitle?: string;
  tracks?: Record<string, MeetingPublishedTrack>;
}

export interface MeetingChatReplyTo {
  messageId: string;
  senderAccount: string;
  senderName: string;
  text: string;
}

export interface MeetingChatMessage {
  id: string;
  senderAccount: string;
  senderName: string;
  senderAvatar?: string;
  text: string;
  createdAt: number;
  editedAt?: number;
  replyTo?: MeetingChatReplyTo;
}

export interface MeetingActionItem {
  title: string;
  assigneeAccount?: string;
  role?: string;
}

export interface MeetingDialogueEntry {
  speaker: string;
  timestamp?: string;
  content: string;
}

export interface MeetingSummaryComment {
  id: string;
  authorAccount: string;
  authorName: string;
  text: string;
  createdAt: number;
}

export interface MeetingSummaryEditLog {
  id: string;
  editorAccount: string;
  editorName: string;
  editedAt: number;
  changedSections: string[];
  detail?: string;
}

export interface MeetingSummaryRecord {
  id: string;
  roomId: string;
  roomTitle: string;
  roomKind: MeetingRoomKind;
  roleCode?: string;
  scheduleId?: string;
  scheduleDate?: string; // "YYYY-MM-DD"
  scheduleTopic?: string;
  createdAt: number;
  createdByAccount: string;
  createdByName: string;
  durationSec?: number;
  participants: string[];
  summary: string;
  dialogueHighlights?: MeetingDialogueEntry[];
  decisions: string[];
  actionItems: MeetingActionItem[];
  rawNotes?: string;
  comments?: Record<string, MeetingSummaryComment>;
  editLogs?: Record<string, MeetingSummaryEditLog>;
}

export interface MeetingWhiteboardMeta {
  isOpen: boolean;
  /** Safe account key owning the board currently shared to the room (falls back to legacy shared path if omitted) */
  boardOwnerKey?: string;
  openedByAccount?: string;
  openedByName?: string;
  openedAt?: number;
  updatedAt?: number;
}

export type MeetingWhiteboardTool =
  | 'select'
  | 'pen'
  | 'highlighter'
  | 'line'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'text'
  | 'sticky'
  | 'eraser'
  | 'pan';

export interface MeetingWhiteboardPoint {
  x: number;
  y: number;
}

export interface MeetingWhiteboardItem {
  id: string;
  type:
    | 'pen'
    | 'highlighter'
    | 'eraser'
    | 'line'
    | 'arrow'
    | 'rect'
    | 'ellipse'
    | 'text'
    | 'sticky'
    | 'image';
  color: string;
  strokeWidth: number;
  points?: MeetingWhiteboardPoint[];
  x?: number;
  y?: number;
  x2?: number;
  y2?: number;
  width?: number;
  height?: number;
  text?: string;
  imageDataUrl?: string;
  authorAccount: string;
  authorName: string;
  createdAt: number;
}

export interface MeetingWhiteboardLiveCursor {
  peerId: string;
  account: string;
  name: string;
  color: string;
  x: number;
  y: number;
  updatedAt: number;
  preview?: Omit<MeetingWhiteboardItem, 'id' | 'authorAccount' | 'authorName' | 'createdAt'> | null;
}

export interface MeetingRoomRecord {
  id: string;
  title: string;
  kind: MeetingRoomKind;
  roleCode?: string;
  isPermanent?: boolean;
  isPinned?: boolean;
  isPrivate?: boolean;
  allowedAccounts?: string[];
  sortOrder?: number;
  description?: string;
  relatedMilestoneId?: string;
  relatedTaskId?: string;
  createdByAccount: string;
  createdByName: string;
  createdAt: number;
  updatedAt?: number;
  sharedNotes?: string;
  sharedNotesUpdatedBy?: string;
  sharedNotesUpdatedAt?: number;
  whiteboardMeta?: MeetingWhiteboardMeta;
  participants?: Record<string, MeetingParticipant>;
  messages?: Record<string, MeetingChatMessage>;
}

export type MeetingRecurrence = 'one-time' | 'weekly' | 'monthly';

export interface MeetingScheduleAttendee {
  account: string;
  name?: string;
  joinedAt: number;
  lastSeenAt?: number;
  leftAt?: number | null;
  activeSessionStartAt?: number | null;
  totalActiveMs?: number;
}

export interface MeetingScheduleOccurrenceState {
  status: 'in-progress' | 'completed';
  /** True khi người cuối rời phòng chọn chưa kết thúc cuộc họp — giữ lịch xanh & phòng ở trạng thái chờ, bỏ qua auto-complete 20s */
  keepWaiting?: boolean;
  startedAt?: number;
  endedAt?: number;
  endedByAccount?: string;
  endedByName?: string;
  summaryId?: string;
  tasksCreatedAt?: number;
  createdTaskCount?: number;
  attended?: Record<string, MeetingScheduleAttendee>;
}

export interface MeetingScheduleRecord {
  id: string;
  topic: string;
  date: string; // "YYYY-MM-DD" (start date / occurrence date)
  startTime: string; // "HH:mm"
  endTime: string; // "HH:mm"
  recurrence: MeetingRecurrence;
  roomId: string;
  roomTitle: string;
  description?: string;
  invitedAccounts: string[];
  isPrivate?: boolean;
  autoRecordMeetingNote?: boolean;
  autoCreateMeetingTasks?: boolean;
  /** True nếu gửi lời mời lịch chuẩn iCalendar (.ics) qua email cho thành viên được mời */
  sendCalendarInvite?: boolean;
  /** Bộ đếm RFC 5545 SEQUENCE để Google Calendar cập nhật / hủy đúng sự kiện cũ */
  calendarSequence?: number;
  /** Event ID trả về từ Google Calendar API (Cách B) để PATCH / DELETE đúng lịch */
  googleCalendarEventId?: string;
  createdByAccount: string;
  createdByName: string;
  createdAt: number;
  updatedAt?: number;
  completedOccurrences?: Record<string, MeetingScheduleOccurrenceState>;
  /** True nếu là lịch Họp định kỳ Chủ nhật hệ thống tạo theo từng Role — chỉ Admin được sửa/xóa */
  isSystemWeeklyRoleMeeting?: boolean;
  /** Mã Role/chuyên môn gắn với lịch họp định kỳ này (vd: "BA", "FE", "BE"...) */
  roleCode?: string;
  /** True sau khi Admin chỉnh sửa thủ công danh sách thành viên mời (không tự động ghi đè theo role) */
  customInvitedAccounts?: boolean;
}

/**
 * Computes an attendee's exact active duration (in ms) during a scheduled meeting,
 * strictly starting from `meetingStartMs` (scheduled start time) even if they entered early.
 */
export function computeAttendeeDurationMs(
  attendee: MeetingScheduleAttendee,
  meetingStartMs: number,
  meetingEndMs: number
): number {
  const safeEnd = Math.max(meetingStartMs, meetingEndMs);
  const priorMs = Math.max(0, attendee.totalActiveMs || 0);

  if (attendee.activeSessionStartAt) {
    const sessStart = Math.max(meetingStartMs, attendee.activeSessionStartAt);
    const rawSessEnd = attendee.leftAt || attendee.lastSeenAt || safeEnd;
    const sessEnd = Math.min(safeEnd, Math.max(sessStart, rawSessEnd));
    return priorMs + Math.max(0, sessEnd - sessStart);
  }

  if (priorMs > 0) {
    return priorMs;
  }

  const sessStart = Math.max(meetingStartMs, attendee.joinedAt || meetingStartMs);
  const rawSessEnd = attendee.leftAt || attendee.lastSeenAt || safeEnd;
  const sessEnd = Math.min(safeEnd, Math.max(sessStart, rawSessEnd));
  return Math.max(0, sessEnd - sessStart);
}

/**
 * Converts meeting duration in ms to Saho Task effort hours (rounded to 2 decimals, min 0.1h, max 24h).
 */
export function msToMeetingEffortHours(durationMs: number): number {
  const hours = durationMs / 3_600_000;
  const rounded = Math.round(hours * 100) / 100;
  return Math.max(0.1, Math.min(24, rounded));
}

export function getMeetingDateKey(dateOrMs: Date | number): string {
  const d = typeof dateOrMs === 'number' ? new Date(dateOrMs) : dateOrMs;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getScheduleWindowMs(dateKey: string, startTime: string, endTime: string): { startMs: number; endMs: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const [y, m, d] = dateKey.split('-').map(Number);
  const [sh, sm] = (startTime || '09:00').split(':').map(Number);
  const [eh, em] = (endTime || '10:00').split(':').map(Number);
  const startMs = new Date(y, m - 1, d, Number.isNaN(sh) ? 9 : sh, Number.isNaN(sm) ? 0 : sm, 0, 0).getTime();
  let endMs = new Date(y, m - 1, d, Number.isNaN(eh) ? 10 : eh, Number.isNaN(em) ? 0 : em, 0, 0).getTime();
  if (endMs <= startMs) {
    endMs = startMs + 60 * 60_000;
  }
  return { startMs, endMs };
}

/**
 * Returns true if a one-time meeting schedule has already finished (either explicitly completed
 * or past its scheduled end time and not actively running overtime).
 * Recurring schedules (weekly/monthly) always have future occurrences so they return false.
 */
export function isMeetingScheduleEnded(
  schedule: MeetingScheduleRecord | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!schedule || schedule.recurrence !== 'one-time') return false;
  const occ = schedule.completedOccurrences?.[schedule.date];
  if (occ?.status === 'completed') return true;
  if (
    Object.values(schedule.completedOccurrences || {}).some(
      (o) => o?.status === 'completed'
    )
  ) {
    return true;
  }
  const win = getScheduleWindowMs(schedule.date, schedule.startTime, schedule.endTime);
  if (!win) return false;
  const MAX_OVERTIME_MS = 4 * 60 * 60_000;
  if (nowMs > win.endMs + MAX_OVERTIME_MS) return true;
  return nowMs >= win.endMs && occ?.status !== 'in-progress';
}

function isSameRoomForSummaryAndSchedule(
  summary: Pick<MeetingSummaryRecord, 'roomId' | 'roomTitle'>,
  schedule: Pick<MeetingScheduleRecord, 'roomId' | 'roomTitle'>
): boolean {
  if (summary.roomId && schedule.roomId && summary.roomId === schedule.roomId) {
    return true;
  }
  const sTitle = (summary.roomTitle || '').trim().toLowerCase();
  const scTitle = (schedule.roomTitle || '').trim().toLowerCase();
  return Boolean(sTitle && scTitle && sTitle === scTitle);
}

/**
 * Accurately matches a Meeting Note (summary) to a specific Meeting Schedule occurrence on `dateKey` ("YYYY-MM-DD").
 * Priority:
 * 1. Explicit link (`completedOccurrences[dateKey].summaryId` or `summary.scheduleId === schedule.id && scheduleDate === dateKey`)
 * 2. Same room + same calendar day + time-window overlap ([start - 45m, end + 120m]), preferring closest midpoint.
 */
export function findMatchingSummaryForSchedule(
  schedule: MeetingScheduleRecord,
  dateKey: string,
  summaries: MeetingSummaryRecord[]
): MeetingSummaryRecord | null {
  if (!schedule || !dateKey || !summaries.length) return null;

  // 1. Explicit occurrence summaryId link
  const occSummaryId = schedule.completedOccurrences?.[dateKey]?.summaryId;
  if (occSummaryId) {
    const byId = summaries.find((s) => s.id === occSummaryId);
    if (byId) return byId;
  }

  // 2. Explicit reverse link from summary -> schedule
  const explicitlyLinked = summaries
    .filter((s) => s.scheduleId === schedule.id && (!s.scheduleDate || s.scheduleDate === dateKey))
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (explicitlyLinked.length > 0) {
    return explicitlyLinked[0];
  }

  // 3. Accurate room + date + schedule window overlap (prevents cross-linking two different meetings on the same day!)
  const win = getScheduleWindowMs(dateKey, schedule.startTime, schedule.endTime);
  if (!win) return null;
  const EARLY_GRACE_MS = 45 * 60_000;
  const OVERTIME_GRACE_MS = 120 * 60_000;
  const schedMid = (win.startMs + win.endMs) / 2;

  const candidates = summaries
    .filter((s) => {
      if (!s || !s.createdAt) return false;
      if (s.scheduleId && s.scheduleId !== schedule.id) return false;
      if (!isSameRoomForSummaryAndSchedule(s, schedule)) return false;
      if (getMeetingDateKey(s.createdAt) !== dateKey) return false;

      const sumEnd = s.createdAt;
      const sumStart = sumEnd - Math.max(0, (s.durationSec || 0) * 1000);
      return sumEnd >= win.startMs - EARLY_GRACE_MS && sumStart <= win.endMs + OVERTIME_GRACE_MS;
    })
    .sort((a, b) => {
      const aMid = a.createdAt - Math.max(0, (a.durationSec || 0) * 500);
      const bMid = b.createdAt - Math.max(0, (b.durationSec || 0) * 500);
      const diffA = Math.abs(aMid - schedMid);
      const diffB = Math.abs(bMid - schedMid);
      if (diffA !== diffB) return diffA - diffB;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

  return candidates[0] || null;
}

/**
 * Reverse lookup: given a newly generated summary, find the single best matching schedule on that day & room.
 */
export function findMatchingScheduleForSummary(
  summary: Pick<MeetingSummaryRecord, 'roomId' | 'roomTitle' | 'createdAt' | 'durationSec'>,
  schedules: MeetingScheduleRecord[]
): { schedule: MeetingScheduleRecord; dateKey: string } | null {
  if (!summary?.createdAt || !schedules.length) return null;
  const summaryDate = new Date(summary.createdAt);
  const dateKey = getMeetingDateKey(summaryDate);
  const EARLY_GRACE_MS = 45 * 60_000;
  const OVERTIME_GRACE_MS = 120 * 60_000;
  const sumEnd = summary.createdAt;
  const sumStart = sumEnd - Math.max(0, (summary.durationSec || 0) * 1000);
  const sumMid = (sumStart + sumEnd) / 2;

  const matched = schedules
    .filter((sc) => {
      if (!doesScheduleOccurOnDate(sc, summaryDate)) return false;
      if (!isSameRoomForSummaryAndSchedule(summary, sc)) return false;
      const win = getScheduleWindowMs(dateKey, sc.startTime, sc.endTime);
      if (!win) return false;
      return sumEnd >= win.startMs - EARLY_GRACE_MS && sumStart <= win.endMs + OVERTIME_GRACE_MS;
    })
    .sort((a, b) => {
      const wa = getScheduleWindowMs(dateKey, a.startTime, a.endTime)!;
      const wb = getScheduleWindowMs(dateKey, b.startTime, b.endTime)!;
      const diffA = Math.abs((wa.startMs + wa.endMs) / 2 - sumMid);
      const diffB = Math.abs((wb.startMs + wb.endMs) / 2 - sumMid);
      return diffA - diffB;
    });

  return matched[0] ? { schedule: matched[0], dateKey } : null;
}

export interface ActiveRoomScheduleMatch {
  schedule: MeetingScheduleRecord;
  dateKey: string;
  startMs: number;
  endMs: number;
}

/**
 * Returns the active (uncompleted) scheduled meeting for `roomId` at `nowMs`.
 * Strictly starts at the configured `startTime` (people joining earlier do NOT start the meeting early),
 * and stays valid up to 4 hours past `endTime` (including across midnight, e.g. 22:00-23:00 running past 00:00).
 */
export function getActiveScheduleForRoom(
  roomId: string,
  schedules: MeetingScheduleRecord[],
  nowMs: number = Date.now()
): ActiveRoomScheduleMatch | null {
  if (!roomId || !schedules.length) return null;
  const nowDate = new Date(nowMs);
  const yesterdayDate = new Date(nowMs - 24 * 60 * 60_000);
  const candidateDates = [nowDate, yesterdayDate];
  const MAX_OVERTIME_MS = 4 * 60 * 60_000;

  const matches: ActiveRoomScheduleMatch[] = [];
  for (const sc of schedules) {
    if (sc.roomId !== roomId) continue;
    for (let i = 0; i < candidateDates.length; i++) {
      const candDate = candidateDates[i];
      if (!doesScheduleOccurOnDate(sc, candDate)) continue;
      const dateKey = getMeetingDateKey(candDate);
      const occ = sc.completedOccurrences?.[dateKey];
      if (occ?.status === 'completed') continue;
      const win = getScheduleWindowMs(dateKey, sc.startTime, sc.endTime);
      if (!win) continue;
      if (nowMs < win.startMs) continue;
      if (nowMs > win.endMs + MAX_OVERTIME_MS) continue;
      // For yesterday's date (crossed midnight), only match if still within overtime window
      // (either active in-progress or endTime was late night and nowMs is shortly past endTime)
      if (i === 1 && occ?.status !== 'in-progress' && nowMs > win.endMs) continue;
      matches.push({
        schedule: sc,
        dateKey,
        startMs: win.startMs,
        endMs: win.endMs,
      });
    }
  }

  matches.sort((a, b) => {
    const aInSlot = nowMs <= a.endMs ? 1 : 0;
    const bInSlot = nowMs <= b.endMs ? 1 : 0;
    if (aInSlot !== bInSlot) return bInSlot - aInSlot;
    return b.startMs - a.startMs;
  });

  return matches[0] || null;
}

export const BOOKED_EARLY_WAIT_MINUTES = 3;

/**
 * Finds an uncompleted scheduled (booked) meeting for `roomId` where a participant entering
 * within `earlyMinutes` (default 3 min) before `startTime` or during the meeting slot (including
 * overtime across midnight for late meetings like 22:00-23:00) is eligible for the 15-minute solo waiting room.
 */
export function getBookedWaitingScheduleForRoom(
  roomId: string,
  schedules: MeetingScheduleRecord[],
  nowMs: number = Date.now(),
  earlyMinutes: number = BOOKED_EARLY_WAIT_MINUTES
): ActiveRoomScheduleMatch | null {
  if (!roomId || !schedules.length) return null;
  const nowDate = new Date(nowMs);
  const yesterdayDate = new Date(nowMs - 24 * 60 * 60_000);
  const candidateDates = [nowDate, yesterdayDate];
  const EARLY_MS = Math.max(0, earlyMinutes) * 60_000;
  const MAX_OVERTIME_MS = 4 * 60 * 60_000;

  const matches: ActiveRoomScheduleMatch[] = [];
  for (const sc of schedules) {
    if (sc.roomId !== roomId) continue;
    for (let i = 0; i < candidateDates.length; i++) {
      const candDate = candidateDates[i];
      if (!doesScheduleOccurOnDate(sc, candDate)) continue;
      const dateKey = getMeetingDateKey(candDate);
      const occ = sc.completedOccurrences?.[dateKey];
      if (occ?.status === 'completed') continue;
      const win = getScheduleWindowMs(dateKey, sc.startTime, sc.endTime);
      if (!win) continue;

      const isInPreStartOrSlot = nowMs >= win.startMs - EARLY_MS && nowMs <= win.endMs;
      const isActiveOvertime =
        occ?.status === 'in-progress' &&
        nowMs >= win.startMs - EARLY_MS &&
        nowMs <= win.endMs + MAX_OVERTIME_MS;
      if (!isInPreStartOrSlot && !isActiveOvertime) continue;
      if (i === 1 && !isActiveOvertime) continue;

      matches.push({
        schedule: sc,
        dateKey,
        startMs: win.startMs,
        endMs: win.endMs,
      });
    }
  }

  matches.sort((a, b) => {
    const aStarted = nowMs >= a.startMs && nowMs <= a.endMs ? 1 : 0;
    const bStarted = nowMs >= b.startMs && nowMs <= b.endMs ? 1 : 0;
    if (aStarted !== bStarted) return bStarted - aStarted;
    return a.startMs - b.startMs;
  });

  return matches[0] || null;
}

export function doesScheduleOccurOnDate(
  schedule: MeetingScheduleRecord,
  targetDate: Date
): boolean {
  if (!schedule?.date || !/^\d{4}-\d{2}-\d{2}$/.test(schedule.date)) return false;
  const [sy, sm, sd] = schedule.date.split('-').map(Number);
  const startDate = new Date(sy, sm - 1, sd);

  const ty = targetDate.getFullYear();
  const tm = targetDate.getMonth();
  const td = targetDate.getDate();
  const targetStart = new Date(ty, tm, td);

  if (targetStart.getTime() < startDate.getTime()) return false;

  if (schedule.recurrence === 'one-time') {
    return ty === sy && tm === sm - 1 && td === sd;
  }
  if (schedule.recurrence === 'weekly') {
    return targetStart.getDay() === startDate.getDay();
  }
  if (schedule.recurrence === 'monthly') {
    const daysInTargetMonth = new Date(ty, tm + 1, 0).getDate();
    const expectedDay = Math.min(sd, daysInTargetMonth);
    return td === expectedDay;
  }
  return false;
}

/**
 * Returns true if `userAccount` is allowed to view/join a meeting schedule.
 * Public schedules are visible to everyone; Private schedules are visible ONLY to creator + invited members.
 */
export function canUserSeeMeetingSchedule(
  schedule: MeetingScheduleRecord | null | undefined,
  userAccount?: string | null
): boolean {
  if (!schedule) return false;
  if (!schedule.isPrivate) return true;
  const acc = (userAccount || '').trim().toLowerCase();
  if (!acc) return false;
  if ((schedule.createdByAccount || '').trim().toLowerCase() === acc) return true;
  return (schedule.invitedAccounts || []).some(
    (a) => typeof a === 'string' && a.trim().toLowerCase() === acc
  );
}

/**
 * Finds an active or imminent (within 10 min pre-join window) Private scheduled meeting occupying `roomId`.
 */
export function getActivePrivateScheduleForRoom(
  roomId: string,
  schedules: MeetingScheduleRecord[],
  nowMs: number = Date.now()
): ActiveRoomScheduleMatch | null {
  if (!roomId || !schedules.length) return null;
  const nowDate = new Date(nowMs);
  const dateKey = getMeetingDateKey(nowDate);
  const PRE_JOIN_LOCK_MS = 10 * 60_000;
  const MAX_OVERTIME_MS = 4 * 60 * 60_000;

  for (const sc of schedules) {
    if (!sc.isPrivate || sc.roomId !== roomId) continue;
    if (!doesScheduleOccurOnDate(sc, nowDate)) continue;
    const occ = sc.completedOccurrences?.[dateKey];
    if (occ?.status === 'completed') continue;
    const win = getScheduleWindowMs(dateKey, sc.startTime, sc.endTime);
    if (!win) continue;

    const isInProgress = occ?.status === 'in-progress' && nowMs <= win.endMs + MAX_OVERTIME_MS;
    const isInScheduledWindow =
      nowMs >= win.startMs - PRE_JOIN_LOCK_MS && nowMs <= win.endMs;
    if (isInProgress || isInScheduledWindow) {
      return {
        schedule: sc,
        dateKey,
        startMs: win.startMs,
        endMs: win.endMs,
      };
    }
  }
  return null;
}

/**
 * Checks whether `userAccount` can see/enter a private room or a room currently hosting an active private meeting.
 */
export function canUserAccessMeetingRoom(
  room: Partial<MeetingRoomRecord> | null | undefined,
  userAccount?: string | null,
  schedules: MeetingScheduleRecord[] = [],
  nowMs: number = Date.now()
): { allowed: boolean; reason?: string; lockedByPrivateSchedule?: MeetingScheduleRecord } {
  const acc = (userAccount || '').trim().toLowerCase();
  if (!acc) {
    return {
      allowed: false,
      reason: 'Vui lòng đăng nhập để tham gia phòng họp.',
    };
  }

  if (room?.isPrivate) {
    const isCreator =
      Boolean(room.createdByAccount) &&
      (room.createdByAccount || '').trim().toLowerCase() === acc;
    const isExplicitlyAllowed = (room.allowedAccounts || []).some(
      (a) => typeof a === 'string' && a.trim().toLowerCase() === acc
    );
    const isInvitedToRoomSchedule = Boolean(
      room.id &&
        schedules.some(
          (sc) =>
            sc.roomId === room.id &&
            ((sc.createdByAccount || '').trim().toLowerCase() === acc ||
              (sc.invitedAccounts || []).some(
                (a) => typeof a === 'string' && a.trim().toLowerCase() === acc
              ))
        )
    );
    if (!isCreator && !isExplicitlyAllowed && !isInvitedToRoomSchedule) {
      return {
        allowed: false,
        reason:
          'Đây là phòng họp riêng tư (Private). Chỉ những thành viên được mời mới có thể tham gia.',
      };
    }
  }

  if (room?.id) {
    const activePriv = getActivePrivateScheduleForRoom(room.id, schedules, nowMs);
    if (activePriv && !canUserSeeMeetingSchedule(activePriv.schedule, acc)) {
      return {
        allowed: false,
        reason:
          'Phòng họp đang có cuộc họp riêng tư (Private). Chỉ thành viên được mời mới có thể tham gia.',
        lockedByPrivateSchedule: activePriv.schedule,
      };
    }
  }

  return { allowed: true };
}

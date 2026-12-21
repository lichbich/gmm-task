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
  muteCommandAt?: number;
  muteCommandBy?: string;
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
  type: 'pen' | 'highlighter' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'text' | 'sticky' | 'image';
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
}

export interface MeetingScheduleOccurrenceState {
  status: 'in-progress' | 'completed';
  startedAt?: number;
  endedAt?: number;
  endedByAccount?: string;
  endedByName?: string;
  summaryId?: string;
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
  createdByAccount: string;
  createdByName: string;
  createdAt: number;
  updatedAt?: number;
  completedOccurrences?: Record<string, MeetingScheduleOccurrenceState>;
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
 * and stays valid up to 4 hours past `endTime` so overtime meetings are tracked naturally.
 */
export function getActiveScheduleForRoom(
  roomId: string,
  schedules: MeetingScheduleRecord[],
  nowMs: number = Date.now()
): ActiveRoomScheduleMatch | null {
  if (!roomId || !schedules.length) return null;
  const nowDate = new Date(nowMs);
  const dateKey = getMeetingDateKey(nowDate);
  const MAX_OVERTIME_MS = 4 * 60 * 60_000;

  const matches = schedules
    .map((sc) => {
      if (sc.roomId !== roomId) return null;
      if (!doesScheduleOccurOnDate(sc, nowDate)) return null;
      const occ = sc.completedOccurrences?.[dateKey];
      if (occ?.status === 'completed') return null;
      const win = getScheduleWindowMs(dateKey, sc.startTime, sc.endTime);
      if (!win) return null;
      // Meeting officially starts strictly at scheduled startTime
      if (nowMs < win.startMs) return null;
      if (nowMs > win.endMs + MAX_OVERTIME_MS) return null;
      return {
        schedule: sc,
        dateKey,
        startMs: win.startMs,
        endMs: win.endMs,
      };
    })
    .filter((item): item is ActiveRoomScheduleMatch => Boolean(item))
    .sort((a, b) => {
      // Prefer schedules currently within [startMs, endMs], then most recently started
      const aInSlot = nowMs <= a.endMs ? 1 : 0;
      const bInSlot = nowMs <= b.endMs ? 1 : 0;
      if (aInSlot !== bInSlot) return bInSlot - aInSlot;
      return b.startMs - a.startMs;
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

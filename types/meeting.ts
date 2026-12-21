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

export interface MeetingChatMessage {
  id: string;
  senderAccount: string;
  senderName: string;
  senderAvatar?: string;
  text: string;
  createdAt: number;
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
  participants?: Record<string, MeetingParticipant>;
  messages?: Record<string, MeetingChatMessage>;
}

export type MeetingRecurrence = 'one-time' | 'weekly' | 'monthly';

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

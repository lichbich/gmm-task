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

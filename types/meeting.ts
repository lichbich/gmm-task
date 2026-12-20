export type MeetingRoomKind = 'team' | 'all-hands' | 'urgent' | 'transfer';

// Temporary pilot allowlist for testing Meetings before opening to all members.
// Set to `null` (or remove check) when ready to publicize to everyone.
export const MEETING_BETA_ALLOWED_ACCOUNTS: readonly string[] | null = [
  'lichdt',
  'quynhnv',
];

export function canAccessMeetings(user?: { account?: string } | null): boolean {
  if (!user?.account) return false;
  if (!MEETING_BETA_ALLOWED_ACCOUNTS) return true;
  const acc = user.account.trim().toLowerCase();
  return MEETING_BETA_ALLOWED_ACCOUNTS.includes(acc);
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

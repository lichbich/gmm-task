'use client';

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useCallback,
  useMemo,
} from 'react';
import type { RnnoiseWorkletNode } from '@sapphi-red/web-noise-suppressor';
import { onDisconnect, runTransaction } from 'firebase/database';
import {
  database,
  ref,
  onValue,
  set,
  update,
  remove,
  get,
  IS_TEST_DB,
} from '../lib/firebase';
import { useApp } from './AppContext';
import {
  type PendingAiMeetingDraft,
  savePendingMeetingDraft,
  listPendingMeetingDrafts,
  deletePendingMeetingDraft,
  pruneExpiredMeetingDrafts,
} from '../lib/meetingAudioDraftDb';
import {
  isUserAdminOrPO,
  isUserAdminOrPM,
  isUserDisabled,
  isRoleMatched,
  getUserRoleInSpec,
  type Task,
} from '../types/task';
import { sendPushNotification } from '../lib/notificationService';
import { getActiveSeasonalEvent, readSeasonalFxEnabled } from '../lib/seasonalEvents';
import { sahoToast } from '../components/common/SahoToast';
import {
  extractSpeechAudioChunksFromFile,
  checkBlobHasAudibleSpeech,
  formatMmSs,
  type ExtractedAudioChunk,
} from '../lib/meetingAudioProcessor';
import {
  MeetingRoomRecord,
  MeetingRoomKind,
  MeetingParticipant,
  MeetingChatMessage,
  MeetingChatReplyTo,
  MeetingPublishedTrack,
  MeetingSummaryRecord,
  MeetingSummaryComment,
  MeetingSummaryEditLog,
  MeetingDialogueEntry,
  MeetingScheduleRecord,
  MeetingScheduleAttendee,
  MeetingScheduleOccurrenceState,
  MeetingRecurrence,
  MeetingWhiteboardMeta,
  getMeetingDateKey,
  doesScheduleOccurOnDate,
  findMatchingSummaryForSchedule,
  findMatchingScheduleForSummary,
  getActiveScheduleForRoom,
  getBookedWaitingScheduleForRoom,
  getActivePrivateScheduleForRoom,
  isMeetingScheduleEnded,
  ActiveRoomScheduleMatch,
  BOOKED_EARLY_WAIT_MINUTES,
  canUserSeeMeetingSchedule,
  canUserAccessMeetingRoom,
  computeAttendeeDurationMs,
  msToMeetingEffortHours,
} from '../types/meeting';

// Completely isolated RTDB root node outside `/gmm-task` so meeting signaling & chat
// NEVER trigger reloads on the main task tree.
export const MEETINGS_ROOT_NODE = IS_TEST_DB ? 'saho-meetings-test' : 'saho-meetings';

const HEARTBEAT_INTERVAL_MS = 20_000;
const STALE_PARTICIPANT_MS = 90_000;
const SOLO_AUTO_CLOSE_MS = 2 * 60 * 1000; // 2 minutes alone (outside booked meeting window) -> auto-close room
const BOOKED_SOLO_WAIT_MS = 15 * 60 * 1000; // 15 minutes alone inside booked meeting window (start - 3m .. end)
const BOOKED_SOLO_PROMPT_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes AFK safeguard after wait prompt appears

export interface LeaveRoomOptions {
  /** 'auto' = default behavior; 'end' = mark booked meeting completed; 'keep-waiting' = leave room but keep booked meeting green & waiting */
  scheduleDecision?: 'auto' | 'end' | 'keep-waiting';
}

export interface SoloWaitPromptState {
  schedule: MeetingScheduleRecord;
  dateKey: string;
  waitedMinutes: number;
}

export interface LeaveScheduleConfirmState {
  schedule: MeetingScheduleRecord;
  dateKey: string;
  fromSoloTimeout?: boolean;
}

export type LocalRecordingMode = 'peer-screen' | 'current-tab' | 'picker';

export interface StartLocalRecordingOptions {
  mode?: LocalRecordingMode;
  targetPeerId?: string;
  targetLabel?: string;
}

export interface ScreenShareOptions {
  preferCurrentTab?: boolean;
}

export interface RemoteMediaBundle {
  peerId: string;
  audioStream: MediaStream | null;
  screenStream: MediaStream | null;
  cameraStream: MediaStream | null;
}

interface CreateRoomInput {
  title: string;
  kind: MeetingRoomKind;
  roleCode?: string;
  description?: string;
  relatedMilestoneId?: string;
  relatedTaskId?: string;
  isPrivate?: boolean;
  allowedAccounts?: string[];
}

export interface CreateMeetingScheduleInput {
  topic: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  recurrence: MeetingRecurrence;
  roomId: string;
  roomTitle: string;
  description?: string;
  invitedAccounts: string[];
  isPrivate?: boolean;
  autoRecordMeetingNote?: boolean;
  autoCreateMeetingTasks?: boolean;
  sendCalendarInvite?: boolean;
}

interface MeetingContextValue {
  rooms: MeetingRoomRecord[];
  isRoomsLoaded: boolean;
  summaries: MeetingSummaryRecord[];
  acquireSummariesSubscription: () => () => void;
  schedules: MeetingScheduleRecord[];
  totalActiveParticipants: number;
  activeRoomsCount: number;

  // Active call state (persists across tabs!)
  activeRoomId: string | null;
  activeRoom: MeetingRoomRecord | null;
  isRoomMinimized: boolean;
  setIsRoomMinimized: (minimized: boolean) => void;
  myPeerId: string | null;
  connectionState: 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';
  connectionError: string | null;
  autoClosedNotice: string | null;
  dismissAutoClosedNotice: () => void;
  activeBookedWaitingSchedule: ActiveRoomScheduleMatch | null;
  soloWaitPrompt: SoloWaitPromptState | null;
  continueSoloWaiting: () => void;
  declineSoloWaiting: () => void;
  leaveScheduleConfirm: LeaveScheduleConfirmState | null;
  confirmLeaveAndEndMeeting: () => Promise<void>;
  confirmLeaveAndKeepWaiting: () => Promise<void>;
  cancelLeaveScheduleConfirm: () => void;
  callStartedAt: number | null;

  // Media controls
  isMuted: boolean;
  isSpeakerMuted: boolean;
  isScreenSharing: boolean;
  isCameraOn: boolean;
  isHandRaised: boolean;
  hasMicPermission: boolean;
  audioPlaybackBlocked: boolean;
  unlockAudioPlayback: () => Promise<void>;
  localScreenStream: MediaStream | null;
  localCameraStream: MediaStream | null;
  remoteMediaMap: Record<string, RemoteMediaBundle>;
  speakingPeerIds: Set<string>;

  // Audio/Video device selection & local mic gain / noise gate
  audioDevices: MediaDeviceInfo[];
  audioOutputDevices: MediaDeviceInfo[];
  videoDevices: MediaDeviceInfo[];
  selectedAudioDeviceId: string;
  selectedAudioOutputDeviceId: string;
  selectedVideoDeviceId: string;
  canSelectAudioOutput: boolean;
  refreshMediaDevices: () => Promise<void>;
  selectAudioDevice: (deviceId: string) => Promise<void>;
  selectAudioOutputDevice: (deviceId: string) => Promise<void>;
  selectVideoDevice: (deviceId: string) => Promise<void>;
  testSpeakerOutput: () => Promise<void>;
  micVolume: number; // 0 to 2 (0% to 200%)
  micSensitivity: number; // Legacy kept for type compatibility
  micInputLevel: number; // 0 to 100 live denoised output meter
  isAiNoiseSuppression: boolean;
  isAiNoiseSuppressionReady: boolean;
  micTestState: 'idle' | 'recording' | 'playing';
  micTestElapsedSec: number;
  isTestingMic: boolean;
  setMicVolume: (vol: number) => void;
  setMicSensitivity: (threshold: number) => void;
  setAiNoiseSuppression: (enabled: boolean) => Promise<void>;
  toggleMicTest: () => Promise<void>;
  stopMicTest: () => void;

  // Per-participant volume & mute controls
  peerVolumes: Record<string, number>; // 0 to 1
  locallyMutedPeers: Record<string, boolean>;
  setPeerVolume: (peerId: string, volume: number) => void;
  toggleLocalMutePeer: (peerId: string) => void;
  muteRemoteParticipant: (targetPeerId: string) => Promise<void>;
  moveParticipantToRoom: (
    fromRoomId: string,
    targetPeerId: string,
    targetRoomId: string
  ) => Promise<boolean>;

  // Recording & AI Note audio capture
  isRecording: boolean;
  recordingDurationSec: number;
  recordingLabel: string | null;
  isAiAudioCapturing: boolean;
  hasCapturedAiAudio: boolean;
  isGeneratingSummary: boolean;
  aiSummaryStatusText: string;
  aiSummaryError: string | null;
  clearAiSummaryError: () => void;

  // Room & call actions
  createRoom: (input: CreateRoomInput) => Promise<MeetingRoomRecord | null>;
  updateRoom: (
    roomId: string,
    updates: {
      title: string;
      description: string;
      isPrivate?: boolean;
      allowedAccounts?: string[];
    },
    roomMeta?: Partial<MeetingRoomRecord>
  ) => Promise<boolean>;
  inviteUsersToRoom: (roomId: string, accounts: string[]) => Promise<boolean>;
  deleteRoom: (roomId: string) => Promise<void>;
  togglePinRoom: (roomId: string) => Promise<void>;
  reorderRooms: (
    orderedIds: string[],
    options?: { pinUpdates?: Record<string, boolean> }
  ) => Promise<void>;
  joinRoom: (roomId: string, roomMeta?: Partial<MeetingRoomRecord>) => Promise<boolean>;
  leaveRoom: (options?: LeaveRoomOptions) => Promise<void>;
  requestLeaveRoom: () => void;
  toggleMute: () => Promise<void>;
  toggleSpeakerMute: () => void;
  toggleScreenShare: (options?: ScreenShareOptions) => Promise<void>;
  switchScreenShare: (options?: ScreenShareOptions) => Promise<void>;
  toggleCamera: () => Promise<void>;
  toggleHandRaise: () => void;
  sendChatMessage: (text: string, replyTo?: MeetingChatReplyTo) => Promise<void>;
  editChatMessage: (messageId: string, newText: string) => Promise<void>;
  deleteChatMessage: (messageId: string) => Promise<void>;
  updateSharedNotes: (notes: string) => void;
  setRoomWhiteboardOpen: (open: boolean, boardOwnerKey?: string) => Promise<void>;
  startLocalRecording: (options?: StartLocalRecordingOptions) => Promise<void>;
  stopLocalRecording: () => void;
  toggleAiAudioCapture: () => Promise<'started' | 'stopped-with-audio' | 'stopped-empty'>;
  downloadAiRecording: () => void;
  generateAiSummary: () => Promise<MeetingSummaryRecord | null>;
  generateAiSummaryFromFile: (
    file: File,
    options?: { roomId?: string; roomTitle?: string; roleCode?: string }
  ) => Promise<MeetingSummaryRecord | null>;
  updateSummary: (
    summaryId: string,
    updates: {
      summary?: string;
      decisions?: string[];
      dialogueHighlights?: MeetingDialogueEntry[];
    }
  ) => Promise<boolean>;
  addSummaryComment: (summaryId: string, text: string) => Promise<boolean>;
  deleteSummaryComment: (summaryId: string, commentId: string) => Promise<void>;
  deleteSummary: (summaryId: string) => Promise<void>;
  createSchedule: (input: CreateMeetingScheduleInput) => Promise<MeetingScheduleRecord | null>;
  updateSchedule: (
    scheduleId: string,
    updates: Partial<CreateMeetingScheduleInput>
  ) => Promise<boolean>;
  deleteSchedule: (scheduleId: string) => Promise<void>;
  completeSchedule: (
    scheduleId: string,
    dateKey: string,
    summaryId?: string
  ) => Promise<boolean>;
  reopenSchedule: (scheduleId: string, dateKey: string) => Promise<boolean>;
}

const MeetingContext = createContext<MeetingContextValue | undefined>(undefined);

function slugifyRoomId(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

async function callSfuApi(payload: Record<string, any>) {
  const res = await fetch('/api/meetings/sfu', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || `SFU error HTTP ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data;
}

function isSfuSessionGoneError(err: any): boolean {
  const status = err?.status;
  const msg = String(err?.message || '').toLowerCase();
  return status === 410 || msg.includes('disconnected') || msg.includes('session not found');
}

const ICE_CACHE_KEY = 'saho_meeting_ice_cache_v1';
const ICE_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // Cloudflare TURN TTL is 24h; safely cache for 12h

async function fetchIceServers(): Promise<RTCIceServer[]> {
  if (typeof window !== 'undefined') {
    try {
      const raw = sessionStorage.getItem(ICE_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { iceServers?: RTCIceServer[]; expiresAt?: number };
        if (
          parsed?.expiresAt &&
          Date.now() < parsed.expiresAt &&
          Array.isArray(parsed.iceServers) &&
          parsed.iceServers.length > 0
        ) {
          return parsed.iceServers;
        }
      }
    } catch {}
  }

  try {
    const res = await fetch('/api/meetings/ice', { method: 'POST' });
    const data = await res.json().catch(() => null);
    if (res.ok && Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.setItem(
            ICE_CACHE_KEY,
            JSON.stringify({
              iceServers: data.iceServers,
              expiresAt: Date.now() + ICE_CACHE_TTL_MS,
            })
          );
        } catch {}
      }
      return data.iceServers;
    }
  } catch (err) {
    console.warn('[Meeting] ICE fetch fallback:', err);
  }
  return [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
}

const BINARY_UPLOAD_MAX_BYTES = 3_800_000; // <= 3.8MB binary via FormData (safely < 4.5MB Vercel limit)
const LIVE_AI_SEGMENT_MS = 19 * 60 * 1000; // 19-min rolling Opus segments (~2.85MB each at 20kbps)

function isTextMeetingFile(file: File): boolean {
  const lower = (file.name || '').toLowerCase();
  const type = (file.type || '').toLowerCase();
  return (
    type.startsWith('text/') ||
    lower.endsWith('.txt') ||
    lower.endsWith('.md') ||
    lower.endsWith('.vtt') ||
    lower.endsWith('.srt')
  );
}

function isPureSmallAudioFile(file: File): boolean {
  if (file.size > BINARY_UPLOAD_MAX_BYTES) return false;
  const type = (file.type || '').split(';')[0].trim().toLowerCase();
  const lower = (file.name || '').toLowerCase();
  return (
    type.startsWith('audio/') ||
    lower.endsWith('.mp3') ||
    lower.endsWith('.wav') ||
    lower.endsWith('.m4a') ||
    lower.endsWith('.ogg') ||
    lower.endsWith('.opus')
  );
}

async function postSummarizeRequest(
  payload: Record<string, any>,
  audioBlob?: Blob | null,
  audioMimeType?: string
): Promise<any> {
  let res: Response;
  if (audioBlob && audioBlob.size > 0) {
    const fd = new FormData();
    const cleanMime = (audioMimeType || audioBlob.type || 'audio/mpeg').split(';')[0].trim();
    const ext = cleanMime.includes('webm')
      ? 'webm'
      : cleanMime.includes('wav')
      ? 'wav'
      : cleanMime.includes('ogg')
      ? 'ogg'
      : 'mp3';
    fd.append('payload', JSON.stringify({ ...payload, audioMimeType: cleanMime }));
    fd.append('audio', audioBlob, `segment.${ext}`);
    res = await fetch('/api/meetings/summarize', {
      method: 'POST',
      body: fd,
    });
  } else {
    res = await fetch('/api/meetings/summarize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Không thể tổng hợp biên bản AI.');
  }
  return data;
}

async function transcribeAudioChunksOnServer(
  chunks: ExtractedAudioChunk[],
  participants: string[],
  knownMembers: string[],
  speakerTimeline: string[],
  onStatus?: (text: string) => void
): Promise<string[]> {
  const transcripts: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    const rangeLabel = `${formatMmSs(ch.startSec)} – ${formatMmSs(ch.endSec)}`;
    onStatus?.(`AI đang nghe đoạn ${i + 1}/${chunks.length} (${rangeLabel})...`);
    const data = await postSummarizeRequest(
      {
        mode: 'transcribe-chunk',
        chunkRangeLabel: rangeLabel,
        participants,
        knownMembers,
        speakerTimeline,
      },
      ch.blob,
      ch.mimeType || 'audio/mpeg'
    );
    const text = String(data?.transcript || '').trim();
    if (text) {
      transcripts.push(`[${rangeLabel}]\n${text}`);
    }
  }
  return transcripts;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Prevents Chromium BUNDLE error:
 * "RTP extension ID reassignment not supported (collision on active MID ...)"
 * Keeps a per-PeerConnection registry of `extmapId -> uri` and drops any
 * conflicting `a=extmap:` lines in subsequent SDPs.
 */
const LOCAL_STORAGE_AUDIO_DEVICE = 'saho_meeting_audio_device_v1';
const LOCAL_STORAGE_AUDIO_OUTPUT_DEVICE = 'saho_meeting_audio_output_device_v1';
const LOCAL_STORAGE_VIDEO_DEVICE = 'saho_meeting_video_device_v1';
const LOCAL_STORAGE_MIC_VOLUME = 'saho_meeting_mic_volume_v1';
const LOCAL_STORAGE_MIC_SENSITIVITY = 'saho_meeting_mic_sensitivity_v2';
const LOCAL_STORAGE_AI_NS = 'saho_meeting_ai_ns_v1';
const LOCAL_STORAGE_MEDIA_PREFS_PREFIX = 'saho_meeting_media_prefs_v2:';

interface SavedMediaDevicePref {
  deviceId: string;
  label: string;
}

interface MeetingMediaPrefs {
  mic?: SavedMediaDevicePref;
  speaker?: SavedMediaDevicePref;
  camera?: SavedMediaDevicePref;
  micVolume?: number;
  micSensitivity?: number;
  aiNoiseSuppression?: boolean;
}

function getMediaPrefsStorageKey(account?: string | null): string {
  const clean = (account || '').trim().toLowerCase();
  return `${LOCAL_STORAGE_MEDIA_PREFS_PREFIX}${clean || '__anon__'}`;
}

function normalizeDeviceLabel(label?: string | null): string {
  return (label || '').trim().toLowerCase();
}

function sanitizeSavedDevicePref(raw: unknown): SavedMediaDevicePref | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const deviceId = typeof obj.deviceId === 'string' ? obj.deviceId.trim() : '';
  const label = typeof obj.label === 'string' ? obj.label.trim() : '';
  return { deviceId, label };
}

function readMeetingMediaPrefs(account?: string | null): MeetingMediaPrefs {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(getMediaPrefsStorageKey(account));
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const prefs: MeetingMediaPrefs = {};
      const mic = sanitizeSavedDevicePref(parsed.mic);
      const speaker = sanitizeSavedDevicePref(parsed.speaker);
      const camera = sanitizeSavedDevicePref(parsed.camera);
      if (mic) prefs.mic = mic;
      if (speaker) prefs.speaker = speaker;
      if (camera) prefs.camera = camera;
      if (
        typeof parsed.micVolume === 'number' &&
        Number.isFinite(parsed.micVolume) &&
        parsed.micVolume > 0 &&
        parsed.micVolume <= 2
      ) {
        prefs.micVolume = parsed.micVolume;
      }
      if (
        typeof parsed.micSensitivity === 'number' &&
        Number.isFinite(parsed.micSensitivity) &&
        parsed.micSensitivity >= 0 &&
        parsed.micSensitivity <= 100
      ) {
        prefs.micSensitivity = Math.round(parsed.micSensitivity);
      }
      if (typeof parsed.aiNoiseSuppression === 'boolean') {
        prefs.aiNoiseSuppression = parsed.aiNoiseSuppression;
      }
      return prefs;
    }

    // One-time fallback to legacy global keys
    const legacy: MeetingMediaPrefs = {};
    const legacyMic = localStorage.getItem(LOCAL_STORAGE_AUDIO_DEVICE);
    if (legacyMic !== null) legacy.mic = { deviceId: legacyMic.trim(), label: '' };
    const legacySpeaker = localStorage.getItem(LOCAL_STORAGE_AUDIO_OUTPUT_DEVICE);
    if (legacySpeaker !== null) legacy.speaker = { deviceId: legacySpeaker.trim(), label: '' };
    const legacyCam = localStorage.getItem(LOCAL_STORAGE_VIDEO_DEVICE);
    if (legacyCam !== null) legacy.camera = { deviceId: legacyCam.trim(), label: '' };
    const legacyVol = localStorage.getItem(LOCAL_STORAGE_MIC_VOLUME);
    if (legacyVol !== null && legacyVol.trim() !== '') {
      const saved = Number(legacyVol);
      if (!Number.isNaN(saved) && saved > 0 && saved <= 2) legacy.micVolume = saved;
    }
    const legacySens = localStorage.getItem(LOCAL_STORAGE_MIC_SENSITIVITY);
    if (legacySens !== null) {
      const saved = Number(legacySens);
      if (!Number.isNaN(saved) && saved >= 0 && saved <= 100) legacy.micSensitivity = Math.round(saved);
    }
    const legacyAiNs = localStorage.getItem(LOCAL_STORAGE_AI_NS);
    if (legacyAiNs === 'false') legacy.aiNoiseSuppression = false;
    else if (legacyAiNs === 'true') legacy.aiNoiseSuppression = true;
    return legacy;
  } catch {
    return {};
  }
}

function writeMeetingMediaPrefs(
  account: string | null | undefined,
  patch: Partial<MeetingMediaPrefs>
): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getMediaPrefsStorageKey(account);
    const current = readMeetingMediaPrefs(account);
    const next: MeetingMediaPrefs = { ...current, ...patch };
    localStorage.setItem(key, JSON.stringify(next));

    // Mirror to legacy keys for backward compatibility
    if (patch.mic) {
      localStorage.setItem(LOCAL_STORAGE_AUDIO_DEVICE, patch.mic.deviceId || '');
    }
    if (patch.speaker) {
      localStorage.setItem(LOCAL_STORAGE_AUDIO_OUTPUT_DEVICE, patch.speaker.deviceId || '');
    }
    if (patch.camera) {
      localStorage.setItem(LOCAL_STORAGE_VIDEO_DEVICE, patch.camera.deviceId || '');
    }
    if (patch.micVolume !== undefined) {
      localStorage.setItem(LOCAL_STORAGE_MIC_VOLUME, String(patch.micVolume));
    }
    if (patch.micSensitivity !== undefined) {
      localStorage.setItem(LOCAL_STORAGE_MIC_SENSITIVITY, String(patch.micSensitivity));
    }
    if (patch.aiNoiseSuppression !== undefined) {
      localStorage.setItem(LOCAL_STORAGE_AI_NS, String(patch.aiNoiseSuppression));
    }
  } catch {}
}

function resolveSavedDeviceId(
  pref: SavedMediaDevicePref | undefined,
  devices: MediaDeviceInfo[]
): { deviceId: string; matchedByLabel: boolean; connected: boolean } {
  const savedId = (pref?.deviceId || '').trim();
  const savedLabel = normalizeDeviceLabel(pref?.label);

  if (!savedId && !savedLabel) {
    return { deviceId: '', matchedByLabel: false, connected: true };
  }
  if (devices.length === 0) {
    // Unpermitted stub enumeration — keep saved deviceId without wiping it
    return { deviceId: savedId, matchedByLabel: false, connected: false };
  }
  if (savedId) {
    const byId = devices.find((d) => d.deviceId === savedId);
    if (byId) {
      return { deviceId: byId.deviceId, matchedByLabel: false, connected: true };
    }
  }
  if (savedLabel) {
    const byLabel = devices.find((d) => normalizeDeviceLabel(d.label) === savedLabel);
    if (byLabel) {
      return { deviceId: byLabel.deviceId, matchedByLabel: true, connected: true };
    }
  }
  return { deviceId: '', matchedByLabel: false, connected: false };
}

const RNNOISE_WORKLET_URL = '/audio/rnnoise/workletProcessor.js';
const RNNOISE_WASM_URL = '/audio/rnnoise/rnnoise.wasm';
const RNNOISE_SIMD_WASM_URL = '/audio/rnnoise/rnnoise_simd.wasm';
const MIC_TEST_MAX_SEC = 5;

// Module-level WASM binary cache so rejoining rooms initializes RNNoise instantaneously
// Uses dynamic import so `@sapphi-red/web-noise-suppressor` (which extends browser-only
// `AudioWorkletNode` at module evaluation time) is NEVER loaded during Next.js SSR/prerender.
let cachedRnnoiseWasmPromise: Promise<ArrayBuffer> | null = null;
function getRnnoiseWasmBinary(): Promise<ArrayBuffer> {
  if (!cachedRnnoiseWasmPromise) {
    cachedRnnoiseWasmPromise = import('@sapphi-red/web-noise-suppressor')
      .then(({ loadRnnoise }) =>
        loadRnnoise({
          url: RNNOISE_WASM_URL,
          simdUrl: RNNOISE_SIMD_WASM_URL,
        })
      )
      .catch((err) => {
        cachedRnnoiseWasmPromise = null;
        throw err;
      });
  }
  return cachedRnnoiseWasmPromise;
}

let cachedQuackAudio: HTMLAudioElement | null = null;
let cachedQuackBuffer: AudioBuffer | null = null;
let quackBufferLoadingPromise: Promise<AudioBuffer | null> | null = null;
let cachedSleighBellsAudio: HTMLAudioElement | null = null;
let cachedSleighBellsBuffer: AudioBuffer | null = null;
let sleighBellsLoadingPromise: Promise<AudioBuffer | null> | null = null;
let lastQuackPlayedAt = 0;
let lastJoinSoundAt = 0;
let lastLeaveSoundAt = 0;
let sharedUiSoundCtx: AudioContext | null = null;
let uiSoundSinkId = '';

function applyAudioSinkIdAsync(
  el: HTMLAudioElement | null | undefined,
  sinkId: string
): Promise<void> {
  if (!el) return Promise.resolve();
  const anyEl = el as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
  if (typeof anyEl.setSinkId !== 'function') return Promise.resolve();
  return anyEl.setSinkId(sinkId || '').catch((err) => {
    console.warn('[Meeting/Audio] setSinkId failed for HTMLAudioElement:', sinkId || 'default', err);
  });
}

function getUiSoundContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!sharedUiSoundCtx || sharedUiSoundCtx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return null;
      sharedUiSoundCtx = new AudioCtx();
    }
    return sharedUiSoundCtx;
  } catch {
    return null;
  }
}

function setUiSoundSinkId(sinkId: string) {
  uiSoundSinkId = sinkId || '';
  if (sharedUiSoundCtx && sharedUiSoundCtx.state !== 'closed') {
    const anyCtx = sharedUiSoundCtx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (typeof anyCtx.setSinkId === 'function') {
      anyCtx.setSinkId(uiSoundSinkId).catch((err) => {
        console.warn('[Meeting/Audio] setSinkId failed for UI AudioContext:', uiSoundSinkId || 'default', err);
      });
    }
  }
  if (cachedQuackAudio) {
    applyAudioSinkId(cachedQuackAudio, uiSoundSinkId);
  }
  if (cachedSleighBellsAudio) {
    applyAudioSinkId(cachedSleighBellsAudio, uiSoundSinkId);
  }
}

function resetUiSoundContext() {
  if (sharedUiSoundCtx) {
    const oldCtx = sharedUiSoundCtx;
    sharedUiSoundCtx = null;
    try {
      oldCtx.close().catch(() => {});
    } catch {}
  }
  cachedQuackBuffer = null;
  quackBufferLoadingPromise = null;
  cachedSleighBellsBuffer = null;
  sleighBellsLoadingPromise = null;
}

function preloadSleighBellsBuffer(): Promise<AudioBuffer | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (cachedSleighBellsBuffer) return Promise.resolve(cachedSleighBellsBuffer);
  if (sleighBellsLoadingPromise) return sleighBellsLoadingPromise;

  sleighBellsLoadingPromise = (async () => {
    try {
      const ctx = getUiSoundContext();
      if (!ctx) return null;
      const res = await fetch('/sounds/sleigh-bells.mp3?v=2');
      if (!res.ok) return null;
      const rawBuf = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
      cachedSleighBellsBuffer = decoded;
      return decoded;
    } catch {
      sleighBellsLoadingPromise = null;
      return null;
    }
  })();

  return sleighBellsLoadingPromise;
}

async function playSleighBellsViaHtmlAudio() {
  try {
    if (!cachedSleighBellsAudio) {
      cachedSleighBellsAudio = new Audio('/sounds/sleigh-bells.mp3?v=2');
      cachedSleighBellsAudio.preload = 'auto';
    }
    cachedSleighBellsAudio.pause();
    cachedSleighBellsAudio.currentTime = 0;
    cachedSleighBellsAudio.volume = 0.62;
    await applyAudioSinkIdAsync(cachedSleighBellsAudio, uiSoundSinkId);
    await cachedSleighBellsAudio.play();
  } catch (err) {
    console.warn('[Meeting/Audio] HTMLAudio sleigh-bells playback failed:', err);
  }
}

async function ensureUiSoundContextReady(): Promise<AudioContext | null> {
  const ctx = getUiSoundContext();
  if (!ctx) return null;
  const anyCtx = ctx as AudioContext & {
    sinkId?: string | { type?: string };
    setSinkId?: (id: string) => Promise<void>;
  };
  if (typeof anyCtx.setSinkId === 'function') {
    const currentSink = typeof anyCtx.sinkId === 'string' ? anyCtx.sinkId : '';
    if (currentSink !== uiSoundSinkId) {
      try {
        await anyCtx.setSinkId(uiSoundSinkId);
      } catch (err) {
        console.warn('[Meeting/Audio] UI AudioContext setSinkId error:', uiSoundSinkId || 'default', err);
      }
    }
  }
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {}
  }
  return ctx.state === 'running' ? ctx : null;
}

/**
 * Discord-inspired warm 2-note ascending pop-chime when you or a teammate joins a meeting room.
 */
function playMeetingJoinSound() {
  if (typeof window === 'undefined') return;
  const nowMs = Date.now();
  if (nowMs - lastJoinSoundAt < 350) return;
  lastJoinSoundAt = nowMs;

  void (async () => {
    const activeEvent = getActiveSeasonalEvent();
    const useSleighBells =
      activeEvent?.effects.meetingJoinSound === 'christmas-bell' && readSeasonalFxEnabled();

    if (useSleighBells) {
      const hasCtxSetSink =
        typeof window !== 'undefined' &&
        typeof (window.AudioContext?.prototype as any)?.setSinkId === 'function';

      if (uiSoundSinkId && !hasCtxSetSink) {
        await playSleighBellsViaHtmlAudio();
        return;
      }

      const ctx = await ensureUiSoundContextReady();
      if (!ctx) {
        await playSleighBellsViaHtmlAudio();
        return;
      }

      const buf = cachedSleighBellsBuffer || (await preloadSleighBellsBuffer());
      if (buf && ctx.state === 'running') {
        try {
          const src = ctx.createBufferSource();
          const gain = ctx.createGain();
          src.buffer = buf;
          gain.gain.value = 0.62;
          src.connect(gain);
          gain.connect(ctx.destination);
          src.start(0);
          return;
        } catch (err) {
          console.warn('[Meeting/Audio] WebAudio sleigh-bells failed, falling back:', err);
        }
      }

      await playSleighBellsViaHtmlAudio();
      return;
    }

    const ctx = await ensureUiSoundContextReady();
    if (!ctx) return;

    try {
      const t0 = ctx.currentTime + 0.015;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2400, t0);
      lp.connect(ctx.destination);

      const schedulePop = (start: number, fStart: number, fEnd: number, dur: number, peak: number) => {
        const osc = ctx.createOscillator();
        const harm = ctx.createOscillator();
        const gain = ctx.createGain();
        const harmGain = ctx.createGain();

        osc.type = 'sine';
        osc.frequency.setValueAtTime(fStart, start);
        osc.frequency.exponentialRampToValueAtTime(fEnd, start + 0.048);

        harm.type = 'triangle';
        harm.frequency.setValueAtTime(fStart * 2, start);
        harm.frequency.exponentialRampToValueAtTime(fEnd * 2, start + 0.048);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(peak, start + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

        harmGain.gain.setValueAtTime(0.18, start);

        osc.connect(gain);
        harm.connect(harmGain);
        harmGain.connect(gain);
        gain.connect(lp);

        osc.start(start);
        harm.start(start);
        osc.stop(start + dur + 0.02);
        harm.stop(start + dur + 0.02);
      };

      // Crisp ascending "ba-dum!" (G4->B4 then D5->G5)
      schedulePop(t0, 392, 493.88, 0.13, 0.22);
      schedulePop(t0 + 0.082, 587.33, 783.99, 0.2, 0.25);
    } catch {}
  })();
}

/**
 * Matching subtle descending pop-chime when someone leaves the meeting room.
 */
function playMeetingLeaveSound() {
  if (typeof window === 'undefined') return;
  const nowMs = Date.now();
  if (nowMs - lastLeaveSoundAt < 350) return;
  lastLeaveSoundAt = nowMs;

  void (async () => {
    const ctx = await ensureUiSoundContextReady();
    if (!ctx) return;

    try {
      const t0 = ctx.currentTime + 0.015;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2000, t0);
      lp.connect(ctx.destination);

      const schedulePop = (start: number, fStart: number, fEnd: number, dur: number, peak: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(fStart, start);
        osc.frequency.exponentialRampToValueAtTime(fEnd, start + 0.055);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(peak, start + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

        osc.connect(gain);
        gain.connect(lp);
        osc.start(start);
        osc.stop(start + dur + 0.02);
      };

      // Soft descending "dum-ba" (E5->C5 then B4->G4)
      schedulePop(t0, 659.25, 523.25, 0.12, 0.16);
      schedulePop(t0 + 0.085, 493.88, 392, 0.18, 0.14);
    } catch {}
  })();
}

/**
 * Pre-fetches, decodes, and trims leading silence from `/sounds/quack.mp3` into RAM
 * so clicking Raise Hand triggers an INSTANT (<5ms latency) "Quạc!" with zero MP3 startup delay.
 */
function preloadQuackBuffer(): Promise<AudioBuffer | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (cachedQuackBuffer) return Promise.resolve(cachedQuackBuffer);
  if (quackBufferLoadingPromise) return quackBufferLoadingPromise;

  quackBufferLoadingPromise = (async () => {
    try {
      const ctx = getUiSoundContext();
      if (!ctx) return null;
      const res = await fetch('/sounds/quack.mp3');
      if (!res.ok) return null;
      const rawBuf = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(rawBuf.slice(0));

      // Trim leading silence from MP3 frame padding / recording lead-in so quack starts at 0ms
      const threshold = 0.015;
      let startSample = decoded.length;
      for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
        const data = decoded.getChannelData(ch);
        for (let i = 0; i < data.length; i++) {
          if (Math.abs(data[i]) >= threshold) {
            if (i < startSample) startSample = i;
            break;
          }
        }
      }

      if (startSample >= decoded.length) {
        cachedQuackBuffer = decoded;
        return decoded;
      }

      // Keep 2ms pre-roll for crisp natural transient attack
      const preRoll = Math.floor(decoded.sampleRate * 0.002);
      const trimStart = Math.max(0, startSample - preRoll);
      const trimmedLen = Math.max(1, decoded.length - trimStart);
      const trimmed = ctx.createBuffer(
        decoded.numberOfChannels,
        trimmedLen,
        decoded.sampleRate
      );
      for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
        trimmed.getChannelData(ch).set(decoded.getChannelData(ch).subarray(trimStart));
      }
      cachedQuackBuffer = trimmed;
      return trimmed;
    } catch {
      quackBufferLoadingPromise = null;
      return null;
    }
  })();

  return quackBufferLoadingPromise;
}

async function playQuackViaHtmlAudio() {
  try {
    if (!cachedQuackAudio) {
      cachedQuackAudio = new Audio('/sounds/quack.mp3');
      cachedQuackAudio.preload = 'auto';
    }
    cachedQuackAudio.pause();
    cachedQuackAudio.currentTime = 0;
    cachedQuackAudio.volume = 0.72;
    await applyAudioSinkIdAsync(cachedQuackAudio, uiSoundSinkId);
    await cachedQuackAudio.play();
  } catch (err) {
    console.warn('[Meeting/Audio] HTMLAudio quack playback failed:', err);
  }
}

/**
 * Plays a single crisp, INSTANT (<5ms) duck quack ("Quạc!") directly from the pre-trimmed Web Audio buffer,
 * or via sink-bound HTMLAudioElement when a custom speaker is chosen on browsers without AudioContext.setSinkId.
 */
function playHandRaiseChime() {
  if (typeof window === 'undefined') return;
  const nowMs = Date.now();
  if (nowMs - lastQuackPlayedAt < 300) return;
  lastQuackPlayedAt = nowMs;

  void (async () => {
    const hasCtxSetSink =
      typeof window !== 'undefined' &&
      typeof (window.AudioContext?.prototype as any)?.setSinkId === 'function';

    if (uiSoundSinkId && !hasCtxSetSink) {
      await playQuackViaHtmlAudio();
      return;
    }

    const ctx = await ensureUiSoundContextReady();
    if (!ctx) {
      await playQuackViaHtmlAudio();
      return;
    }

    const buf = cachedQuackBuffer || (await preloadQuackBuffer());
    if (buf && ctx.state === 'running') {
      try {
        const src = ctx.createBufferSource();
        const gain = ctx.createGain();
        src.buffer = buf;
        gain.gain.value = 0.78;
        src.connect(gain);
        gain.connect(ctx.destination);
        src.start(0);
        return;
      } catch (err) {
        console.warn('[Meeting/Audio] WebAudio quack playback failed, falling back:', err);
      }
    }

    await playQuackViaHtmlAudio();
  })();
}

function sanitizeSdpExtmaps(sdp: string, idToUriMap: Map<number, string>): string {
  if (!sdp) return sdp;
  const lines = sdp.split('\r\n');
  const out: string[] = [];

  for (const line of lines) {
    const match = line.match(/^a=extmap:(\d+)(?:\/\S+)?\s+(\S+)/);
    if (match) {
      const id = Number(match[1]);
      const uri = match[2];
      const existingUri = idToUriMap.get(id);
      if (existingUri && existingUri !== uri) {
        // Drop colliding optional header extension so Chromium BUNDLE never rejects it
        continue;
      }
      if (!existingUri) {
        idToUriMap.set(id, uri);
      }
    }
    out.push(line);
  }
  return out.join('\r\n');
}

const MEETING_ROOMS_CACHE_KEY = `saho_meeting_rooms_cache_v1_${MEETINGS_ROOT_NODE}`;
const MEETING_DELETED_DEFAULTS_CACHE_KEY = `saho_meeting_deleted_defaults_v1_${MEETINGS_ROOT_NODE}`;
const AUTH_SESSION_STORAGE_KEY = 'gmm_task_auth_session_v2';

function getLocalDeletedDefaultRoomsCache(): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  try {
    if (!localStorage.getItem(AUTH_SESSION_STORAGE_KEY)) return {};
    const raw = localStorage.getItem(MEETING_DELETED_DEFAULTS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function saveLocalDeletedDefaultRoomsCache(map: Record<string, boolean>) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(MEETING_DELETED_DEFAULTS_CACHE_KEY, JSON.stringify(map));
  } catch {}
}

function getLocalMeetingRoomsCache(): Record<string, MeetingRoomRecord> {
  if (typeof window === 'undefined') return {};
  try {
    // Only hydrate cached rooms when an auth session exists in this browser
    if (!localStorage.getItem(AUTH_SESSION_STORAGE_KEY)) return {};
    const raw = localStorage.getItem(MEETING_ROOMS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, MeetingRoomRecord>;
  } catch {
    return {};
  }
}

function saveLocalMeetingRoomsCache(roomsMap: Record<string, MeetingRoomRecord>) {
  if (typeof window === 'undefined') return;
  try {
    // Store only lightweight metadata (no live participants/messages) so reload is instant & fresh
    const slim: Record<string, MeetingRoomRecord> = {};
    Object.entries(roomsMap).forEach(([id, r]) => {
      if (!r || typeof r !== 'object') return;
      slim[id] = {
        id: r.id || id,
        title: r.title,
        kind: r.kind,
        roleCode: r.roleCode,
        isPermanent: r.isPermanent,
        ...(typeof r.isPinned === 'boolean' ? { isPinned: r.isPinned } : {}),
        ...(typeof r.isPrivate === 'boolean' ? { isPrivate: r.isPrivate } : {}),
        ...(Array.isArray(r.allowedAccounts) ? { allowedAccounts: r.allowedAccounts } : {}),
        ...(typeof r.sortOrder === 'number' ? { sortOrder: r.sortOrder } : {}),
        description: r.description,
        createdByAccount: r.createdByAccount,
        createdByName: r.createdByName,
        createdAt: r.createdAt,
        participants: {},
        messages: {},
      };
    });
    localStorage.setItem(MEETING_ROOMS_CACHE_KEY, JSON.stringify(slim));
  } catch {
    // Ignore storage quota errors
  }
}

function applyAudioSinkId(el: HTMLAudioElement | null | undefined, sinkId: string) {
  void applyAudioSinkIdAsync(el, sinkId);
}

// Generate a pleasant 3-note chime WAV Blob in memory (48kHz, 1.05s with a short warm-up lead-in)
// so Windows WASAPI / Spatial Sound & Bluetooth HFP devices never swallow the test chime.
function createSpeakerTestChimeUrl(): string {
  const sampleRate = 48000;
  const durationSec = 1.05;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  const notes = [
    { start: 0.12, freq: 659.25, decay: 11 }, // E5
    { start: 0.4, freq: 830.61, decay: 10 }, // G#5
    { start: 0.68, freq: 987.77, decay: 9 }, // B5
  ];

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    let sample = 0;
    if (t < 0.12) {
      // Very soft lead-in to wake up Bluetooth HFP/A2DP audio pipeline before note 1
      sample = Math.sin(2 * Math.PI * 440 * t) * 0.0005;
    } else {
      for (const n of notes) {
        if (t >= n.start) {
          const localT = t - n.start;
          const attack = Math.min(1, localT / 0.015);
          const env = attack * Math.exp(-localT * n.decay);
          sample += Math.sin(2 * Math.PI * n.freq * localT) * env * 0.34;
        }
      }
    }
    view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true);
  }

  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

export const MeetingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser, roles, users, hasPermission, addTasksBatch, selectedWeek, selectedYear } = useApp();
  const canUseMeetings = hasPermission('meeting_access', currentUser);
  const canEditMeetingRooms =
    isUserAdminOrPO(currentUser) || hasPermission('meeting_edit', currentUser);
  const canDeleteMeetingRooms =
    isUserAdminOrPO(currentUser) || hasPermission('meeting_delete', currentUser);

  const addTasksBatchRef = useRef(addTasksBatch);
  const usersRef = useRef(users);
  const rolesRef = useRef(roles);
  const selectedWeekRef = useRef(selectedWeek);
  const selectedYearRef = useRef(selectedYear);
  const autoStartedAiRecordKeyRef = useRef<string | null>(null);
  const createdMeetingTasksKeysRef = useRef<Set<string>>(new Set());
  const autoExpiredNoAttendeeKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    addTasksBatchRef.current = addTasksBatch;
    usersRef.current = users;
    rolesRef.current = roles;
    selectedWeekRef.current = selectedWeek;
    selectedYearRef.current = selectedYear;
  }, [addTasksBatch, users, roles, selectedWeek, selectedYear]);

  const [dbRoomsMap, setDbRoomsMap] = useState<Record<string, MeetingRoomRecord>>(() =>
    getLocalMeetingRoomsCache()
  );
  const [deletedDefaultRoomsMap, setDeletedDefaultRoomsMap] = useState<Record<string, boolean>>(() =>
    getLocalDeletedDefaultRoomsCache()
  );
  const [isRoomsLoaded, setIsRoomsLoaded] = useState<boolean>(false);
  const [summaries, setSummaries] = useState<MeetingSummaryRecord[]>([]);
  const [summariesSubCount, setSummariesSubCount] = useState<number>(0);
  const acquireSummariesSubscription = useCallback(() => {
    setSummariesSubCount((c) => c + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setSummariesSubCount((c) => Math.max(0, c - 1));
    };
  }, []);
  const [dbSchedulesMap, setDbSchedulesMap] = useState<
    Record<string, Partial<MeetingScheduleRecord>>
  >({});
  const [deletedSystemSchedulesMap, setDeletedSystemSchedulesMap] = useState<
    Record<string, boolean>
  >({});
  const [scheduleClockNow, setScheduleClockNow] = useState<number>(() => Date.now());
  const schedulesRef = useRef<MeetingScheduleRecord[]>([]);
  const summariesRef = useRef<MeetingSummaryRecord[]>([]);
  const emptyRoomAutoEndTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Active call state
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [isRoomMinimized, setIsRoomMinimized] = useState<boolean>(false);
  const [myPeerId, setMyPeerId] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<
    'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error'
  >('idle');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [autoClosedNotice, setAutoClosedNotice] = useState<string | null>(null);
  const [soloWaitPrompt, setSoloWaitPrompt] = useState<SoloWaitPromptState | null>(null);
  const [leaveScheduleConfirm, setLeaveScheduleConfirm] = useState<LeaveScheduleConfirmState | null>(null);
  const [soloWaitCycle, setSoloWaitCycle] = useState<number>(0);
  const [callStartedAt, setCallStartedAt] = useState<number | null>(null);
  const dismissAutoClosedNotice = useCallback(() => setAutoClosedNotice(null), []);

  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState<boolean>(false);
  const [isScreenSharing, setIsScreenSharing] = useState<boolean>(false);
  const [isCameraOn, setIsCameraOn] = useState<boolean>(false);
  const [isHandRaised, setIsHandRaised] = useState<boolean>(false);
  const [hasMicPermission, setHasMicPermission] = useState<boolean>(true);
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState<boolean>(false);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const [remoteMediaMap, setRemoteMediaMap] = useState<Record<string, RemoteMediaBundle>>({});
  const [subRetryNonce, setSubRetryNonce] = useState<number>(0);
  const [pubRetryNonce, setPubRetryNonce] = useState<number>(0);
  const [speakingPeerIds, setSpeakingPeerIds] = useState<Set<string>>(new Set());

  // Device selection states (persisted per account with { deviceId, label })
  const mediaPrefsAccount = (currentUser?.account || '').trim().toLowerCase();
  const mediaPrefsAccountRef = useRef<string>(mediaPrefsAccount);
  mediaPrefsAccountRef.current = mediaPrefsAccount;
  const initialMediaPrefsRef = useRef<MeetingMediaPrefs | null>(null);
  if (initialMediaPrefsRef.current === null) {
    initialMediaPrefsRef.current = readMeetingMediaPrefs(currentUser?.account);
  }
  const preferredDevicesRef = useRef<{
    mic: SavedMediaDevicePref;
    speaker: SavedMediaDevicePref;
    camera: SavedMediaDevicePref;
  }>({
    mic: initialMediaPrefsRef.current.mic || { deviceId: '', label: '' },
    speaker: initialMediaPrefsRef.current.speaker || { deviceId: '', label: '' },
    camera: initialMediaPrefsRef.current.camera || { deviceId: '', label: '' },
  });

  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [audioOutputDevices, setAudioOutputDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const audioDevicesRef = useRef<MediaDeviceInfo[]>([]);
  const audioOutputDevicesRef = useRef<MediaDeviceInfo[]>([]);
  const videoDevicesRef = useRef<MediaDeviceInfo[]>([]);
  audioDevicesRef.current = audioDevices;
  audioOutputDevicesRef.current = audioOutputDevices;
  videoDevicesRef.current = videoDevices;

  const [selectedAudioDeviceId, setSelectedAudioDeviceId] = useState<string>(
    () => initialMediaPrefsRef.current?.mic?.deviceId || ''
  );
  const [selectedAudioOutputDeviceId, setSelectedAudioOutputDeviceId] = useState<string>(
    () => initialMediaPrefsRef.current?.speaker?.deviceId || ''
  );
  const selectedAudioOutputDeviceIdRef = useRef<string>(selectedAudioOutputDeviceId);
  selectedAudioOutputDeviceIdRef.current = selectedAudioOutputDeviceId;
  const selectedAudioDeviceIdRef = useRef<string>(selectedAudioDeviceId);
  selectedAudioDeviceIdRef.current = selectedAudioDeviceId;
  const isSpeakerMutedRef = useRef<boolean>(isSpeakerMuted);
  isSpeakerMutedRef.current = isSpeakerMuted;
  const audioPlaybackBlockedRef = useRef<boolean>(audioPlaybackBlocked);
  audioPlaybackBlockedRef.current = audioPlaybackBlocked;
  const canSelectAudioOutput =
    typeof window !== 'undefined' &&
    typeof HTMLMediaElement !== 'undefined' &&
    typeof (HTMLMediaElement.prototype as any).setSinkId === 'function';
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState<string>(
    () => initialMediaPrefsRef.current?.camera?.deviceId || ''
  );
  const selectedVideoDeviceIdRef = useRef<string>(selectedVideoDeviceId);
  selectedVideoDeviceIdRef.current = selectedVideoDeviceId;
  const [micVolume, setMicVolumeState] = useState<number>(() => {
    const saved = initialMediaPrefsRef.current?.micVolume;
    return saved && saved > 0 && saved <= 2 ? saved : 1;
  });
  // Mic Sensitivity: 0..100 where 100 = most sensitive (no noise gate cut), 0 = strictest filter
  const [micSensitivity, setMicSensitivityState] = useState<number>(() => {
    const saved = initialMediaPrefsRef.current?.micSensitivity;
    return saved !== undefined && saved >= 0 && saved <= 100 ? saved : 100;
  });
  const [micInputLevel, setMicInputLevel] = useState<number>(0);
  const [isAiNoiseSuppression, setIsAiNoiseSuppressionState] = useState<boolean>(() => {
    const saved = initialMediaPrefsRef.current?.aiNoiseSuppression;
    return saved !== undefined ? saved : true;
  });
  const [isAiNoiseSuppressionReady, setIsAiNoiseSuppressionReady] = useState<boolean>(false);
  const [micTestState, setMicTestState] = useState<'idle' | 'recording' | 'playing'>('idle');
  const [micTestElapsedSec, setMicTestElapsedSec] = useState<number>(0);
  const isTestingMic = micTestState !== 'idle';

  // Per-peer local volume (0..1) and local mute
  const [peerVolumes, setPeerVolumes] = useState<Record<string, number>>({});
  const [locallyMutedPeers, setLocallyMutedPeers] = useState<Record<string, boolean>>({});
  const peerVolumesRef = useRef<Record<string, number>>({});
  const locallyMutedPeersRef = useRef<Record<string, boolean>>({});
  const prevHandRaisedPeersRef = useRef<Set<string>>(new Set());
  const handRaiseInitializedForRoomRef = useRef<string | null>(null);
  const prevParticipantAccountsRef = useRef<Set<string>>(new Set());
  const presenceSoundInitializedForRoomRef = useRef<string | null>(null);
  const lastHandledMuteCmdRef = useRef<number>(0);
  const lastHandledMoveCmdRef = useRef<number>(0);

  // Recording & AI Note state
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingDurationSec, setRecordingDurationSec] = useState<number>(0);
  const [recordingLabel, setRecordingLabel] = useState<string | null>(null);
  const [isAiAudioCapturing, setIsAiAudioCapturing] = useState<boolean>(false);
  const [hasCapturedAiAudio, setHasCapturedAiAudio] = useState<boolean>(false);
  const [isGeneratingSummary, setIsGeneratingSummary] = useState<boolean>(false);
  const [aiSummaryStatusText, setAiSummaryStatusText] = useState<string>('');
  const [aiSummaryError, setAiSummaryError] = useState<string | null>(null);
  const clearAiSummaryError = useCallback(() => setAiSummaryError(null), []);

  // Refs for WebRTC / Cloudflare SFU lifecycle
  // Separate Publish PC (client-offer only) & Subscribe PC (server-offer only)
  // completely prevents Chromium BUNDLE extmap ID collisions between local & remote m-lines.
  const pubPcRef = useRef<RTCPeerConnection | null>(null);
  const subPcRef = useRef<RTCPeerConnection | null>(null);
  const pubSessionIdRef = useRef<string | null>(null);
  const subSessionIdRef = useRef<string | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>([]);
  const pubExtmapRef = useRef<Map<number, string>>(new Map());
  const subExtmapRef = useRef<Map<number, string>>(new Map());
  const activeRoomIdRef = useRef<string | null>(null);
  const myPeerIdRef = useRef<string | null>(null);
  const isJoiningRef = useRef<boolean>(false);
  const hasConfirmedPresenceRef = useRef<boolean>(false);
  const hasRemotePeersRef = useRef<boolean>(false);
  const isPublishingInitialRef = useRef<boolean>(false);
  const idleSuspendTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const soloCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const soloWaitPromptTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const soloTimerModeRef = useRef<'booked' | 'normal' | null>(null);
  const soloTimerBookedKeyRef = useRef<string>('');
  const soloTimerCycleRef = useRef<number>(-1);
  const subBatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const subRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pubRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const speakerTestAudioElRef = useRef<HTMLAudioElement | null>(null);
  const speakerTestObjectUrlRef = useRef<string | null>(null);
  const refreshMediaDevicesRef = useRef<() => Promise<void>>(async () => {});
  const acquirePreferredMicStreamRef = useRef<(() => Promise<MediaStream>) | null>(null);
  const buildProcessedMicStreamRef = useRef<
    ((rawStream: MediaStream, muted: boolean) => MediaStream) | null
  >(null);
  const trackRetryCountRef = useRef<Map<string, number>>(new Map());
  const latestRemoteTracksRef = useRef<
    Array<{
      peerId: string;
      remoteSessionId: string;
      trackName: string;
      kind: MeetingPublishedTrack['kind'];
      key: string;
    }>
  >([]);
  const pendingSubItemsRef = useRef<
    Array<{
      peerId: string;
      remoteSessionId: string;
      trackName: string;
      kind: MeetingPublishedTrack['kind'];
      key: string;
    }>
  >([]);
  const leaveRoomRef = useRef<((options?: LeaveRoomOptions) => Promise<void>) | null>(null);
  const rawMicStreamRef = useRef<MediaStream | null>(null);
  const rawMicSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micHighPassRef = useRef<BiquadFilterNode | null>(null);
  const rnnoiseNodeRef = useRef<RnnoiseWorkletNode | null>(null);
  const rnnoiseWorkletLoadedCtxRef = useRef<WeakSet<AudioContext>>(new WeakSet());
  const micCompressorRef = useRef<DynamicsCompressorNode | null>(null);
  const micPreGateAnalyserRef = useRef<AnalyserNode | null>(null);
  const micGateGainRef = useRef<GainNode | null>(null);
  const micVolumeGainRef = useRef<GainNode | null>(null);
  const micTestGainRef = useRef<GainNode | null>(null);
  const micProcessedDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const micTestDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const micTestRecorderRef = useRef<MediaRecorder | null>(null);
  const micTestChunksRef = useRef<Blob[]>([]);
  const micTestTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const micTestAutoStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micTestAudioElRef = useRef<HTMLAudioElement | null>(null);
  const micTestObjectUrlRef = useRef<string | null>(null);
  const micTestStateRef = useRef<'idle' | 'recording' | 'playing'>('idle');
  const micGateIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const micGateLastOpenAtRef = useRef<number>(0);
  const micVolumeRef = useRef<number>(micVolume);
  const lastNonZeroMicVolumeRef = useRef<number>(micVolume > 0 ? micVolume : 1);
  const micSensitivityRef = useRef<number>(micSensitivity);
  const isAiNoiseSuppressionRef = useRef<boolean>(isAiNoiseSuppression);
  const isMutedRef = useRef<boolean>(isMuted);

  // Hydrate per-account media device & audio preferences whenever logged-in account changes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const prefs = readMeetingMediaPrefs(mediaPrefsAccount);
    const micPref = prefs.mic || { deviceId: '', label: '' };
    const speakerPref = prefs.speaker || { deviceId: '', label: '' };
    const cameraPref = prefs.camera || { deviceId: '', label: '' };

    preferredDevicesRef.current = {
      mic: micPref,
      speaker: speakerPref,
      camera: cameraPref,
    };

    setSelectedAudioDeviceId(micPref.deviceId);
    selectedAudioDeviceIdRef.current = micPref.deviceId;
    setSelectedAudioOutputDeviceId(speakerPref.deviceId);
    selectedAudioOutputDeviceIdRef.current = speakerPref.deviceId;
    setSelectedVideoDeviceId(cameraPref.deviceId);
    selectedVideoDeviceIdRef.current = cameraPref.deviceId;
    setUiSoundSinkId(speakerPref.deviceId);

    const nextVol =
      prefs.micVolume !== undefined && prefs.micVolume > 0 && prefs.micVolume <= 2
        ? prefs.micVolume
        : 1;
    micVolumeRef.current = nextVol;
    lastNonZeroMicVolumeRef.current = nextVol;
    setMicVolumeState(nextVol);

    const nextSens =
      prefs.micSensitivity !== undefined &&
      prefs.micSensitivity >= 0 &&
      prefs.micSensitivity <= 100
        ? prefs.micSensitivity
        : 100;
    micSensitivityRef.current = nextSens;
    setMicSensitivityState(nextSens);

    const nextAiNs =
      prefs.aiNoiseSuppression !== undefined ? prefs.aiNoiseSuppression : true;
    isAiNoiseSuppressionRef.current = nextAiNs;
    setIsAiNoiseSuppressionState(nextAiNs);

    void refreshMediaDevicesRef.current();
  }, [mediaPrefsAccount]);
  const isTestingMicRef = useRef<boolean>(false);
  const localAudioStreamRef = useRef<MediaStream | null>(null);
  const localScreenStreamRef = useRef<MediaStream | null>(null);
  const localCameraStreamRef = useRef<MediaStream | null>(null);
  const localScreenTrackNamesRef = useRef<string[]>([]);
  const localCameraTrackNameRef = useRef<string | null>(null);
  const localTracksMetaRef = useRef<Record<string, MeetingPublishedTrack>>({});
  const localTransceiversRef = useRef<Record<string, RTCRtpTransceiver>>({});
  const subscribedTrackKeysRef = useRef<Set<string>>(new Set());
  const midToRemoteMetaRef = useRef<
    Map<string, { peerId: string; trackName: string; kind: MeetingPublishedTrack['kind'] }>
  >(new Map());
  const remoteMediaRef = useRef<Record<string, RemoteMediaBundle>>({});
  const pubOpQueueRef = useRef<Promise<void>>(Promise.resolve());
  const subOpQueueRef = useRef<Promise<void>>(Promise.resolve());
  const heartbeatIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const speakingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Audio mixing & recording refs
  const audioContextRef = useRef<AudioContext | null>(null);
  const mixedAudioDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const audioSourcesMapRef = useRef<Map<string, MediaStreamAudioSourceNode>>(new Map());
  const analyserMapRef = useRef<Map<string, AnalyserNode>>(new Map());

  const screenRecorderRef = useRef<MediaRecorder | null>(null);
  const screenRecordChunksRef = useRef<Blob[]>([]);
  const screenRecordTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fallbackRecordStreamRef = useRef<MediaStream | null>(null);
  const recordingTargetRef = useRef<{
    mode: LocalRecordingMode;
    targetPeerId?: string;
    label: string;
  } | null>(null);
  const recordedVideoTrackCleanupRef = useRef<(() => void) | null>(null);

  const aiAudioRecorderRef = useRef<MediaRecorder | null>(null);
  const aiAudioChunksRef = useRef<Blob[]>([]);
  const aiAudioSegmentsRef = useRef<ExtractedAudioChunk[]>([]);
  const aiAudioRotateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aiSegmentStartSecRef = useRef<number>(0);
  const aiCaptureStartedAtRef = useRef<number>(0);
  const aiSpeakerTimelineRef = useRef<Array<{ speaker: string; startSec: number; endSec: number }>>([]);
  const activeAiDraftIdRef = useRef<string | null>(null);
  const autoSummaryInFlightKeysRef = useRef<Set<string>>(new Set());
  const hasCheckedPendingDraftsForAccountRef = useRef<string | null>(null);
  const buildCurrentAiDraftSnapshotRef = useRef<
    ((includeLiveChunks?: boolean) => PendingAiMeetingDraft | null) | null
  >(null);
  const triggerBackgroundAutoSummaryRef = useRef<
    ((
      draft: PendingAiMeetingDraft,
      reason?: 'leave' | 'schedule-end' | 'recovery'
    ) => Promise<MeetingSummaryRecord | null>) | null
  >(null);
  const activeRoomRef = useRef<MeetingRoomRecord | null>(null);
  const callStartedAtRef = useRef<number | null>(null);
  // Cumulative participants observed during the active room session (accountLower -> "Name (@Account)")
  // Ensures anyone who joined via sidebar/lobby/schedule and left before AI summary is still counted!
  const sessionParticipantsRef = useRef<Map<string, string>>(new Map());
  const activeParticipantsByPeerRef = useRef<Record<string, MeetingParticipant>>({});
  const notesDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const roomSessionSeqRef = useRef<number>(0);
  const activePeerConnectionsRef = useRef<Set<RTCPeerConnection>>(new Set());

  const disposePeerConnection = useCallback((pc: RTCPeerConnection | null | undefined) => {
    if (!pc) return;
    activePeerConnectionsRef.current.delete(pc);
    try {
      pc.ontrack = null;
      pc.oniceconnectionstatechange = null;
      pc.getReceivers?.().forEach((receiver) => {
        try {
          receiver.track?.stop();
        } catch {}
      });
      pc.close();
    } catch {}
  }, []);

  const closeAllTrackedPeerConnections = useCallback(() => {
    const toClose = new Set<RTCPeerConnection>(activePeerConnectionsRef.current);
    if (pubPcRef.current) toClose.add(pubPcRef.current);
    if (subPcRef.current) toClose.add(subPcRef.current);
    pubPcRef.current = null;
    subPcRef.current = null;
    toClose.forEach((pc) => disposePeerConnection(pc));
    activePeerConnectionsRef.current.clear();
  }, [disposePeerConnection]);

  const clearAllRemoteAudioElements = useCallback(() => {
    audioElementsRef.current.forEach((el) => {
      try {
        el.pause();
        el.muted = true;
        const stream = el.srcObject as MediaStream | null;
        stream?.getTracks?.().forEach((track) => {
          try {
            track.stop();
          } catch {}
        });
        el.srcObject = null;
      } catch {}
    });
    audioElementsRef.current.clear();
    audioSourcesMapRef.current.forEach((source) => {
      try {
        source.disconnect();
      } catch {}
    });
    audioSourcesMapRef.current.clear();
    analyserMapRef.current.clear();
  }, []);

  const enqueuePubOp = useCallback((fn: () => Promise<void>) => {
    const next = pubOpQueueRef.current
      .then(fn)
      .catch((err) => {
        console.error('[Meeting/SFU Pub Queue] Op failed:', err);
      });
    pubOpQueueRef.current = next;
    return next;
  }, []);

  const enqueueSubOp = useCallback((fn: () => Promise<void>) => {
    const next = subOpQueueRef.current
      .then(fn)
      .catch((err) => {
        console.error('[Meeting/SFU Sub Queue] Op failed:', err);
      });
    subOpQueueRef.current = next;
    return next;
  }, []);

  // Subscribe to isolated Firebase `/saho-meetings` node (rooms + summaries)
  // Only opens listener for accounts permitted to access Meetings (zero overhead for others)
  useEffect(() => {
    if (!currentUser || !canUseMeetings) {
      // If user is explicitly logged in without permission OR truly logged out (no stored session), clear state.
      // Keep local cache intact during the brief 1-frame auth hydration on page reload so room names never flash!
      const hasStoredSession =
        typeof window !== 'undefined' && Boolean(localStorage.getItem(AUTH_SESSION_STORAGE_KEY));
      if ((currentUser && !canUseMeetings) || (!currentUser && !hasStoredSession)) {
        setDbRoomsMap({});
        setDeletedDefaultRoomsMap({});
        setIsRoomsLoaded(false);
      }
      setSummaries([]);
      setDbSchedulesMap({});
      setDeletedSystemSchedulesMap({});
      return;
    }

    const roomsRef = ref(database, `${MEETINGS_ROOT_NODE}/rooms`);
    const unsubRooms = onValue(roomsRef, (snap) => {
      if (!snap.exists()) {
        setDbRoomsMap({});
        setIsRoomsLoaded(true);
        saveLocalMeetingRoomsCache({});
        return;
      }
      const raw = snap.val() as Record<string, MeetingRoomRecord>;
      const now = Date.now();
      const cleaned: Record<string, MeetingRoomRecord> = {};
      Object.entries(raw || {}).forEach(([rId, room]) => {
        if (!room || typeof room !== 'object') return;
        const rawParticipants = room.participants || {};
        // Keep only the single newest active peer per account so HMR / reload / double-tab
        // can NEVER display duplicate participants or subscribe to duplicate audio streams.
        const bestByAccount = new Map<string, MeetingParticipant>();
        Object.entries(rawParticipants).forEach(([pId, p]) => {
          // Guard against partial/corrupted Firebase stubs (e.g. a late heartbeat after remove)
          if (!p || typeof p !== 'object' || !p.account || typeof p.account !== 'string') return;
          const lastSeen = p.lastHeartbeat || p.joinedAt || 0;
          if (lastSeen && now - lastSeen >= STALE_PARTICIPANT_MS) return;

          const normalized: MeetingParticipant = {
            ...p,
            peerId: p.peerId || pId,
            name: p.name || p.account,
          };
          const accKey = normalized.account.trim().toLowerCase();
          const prev = bestByAccount.get(accKey);
          if (!prev) {
            bestByAccount.set(accKey, normalized);
          } else {
            const prevJoined = prev.joinedAt || prev.lastHeartbeat || 0;
            const curJoined = normalized.joinedAt || normalized.lastHeartbeat || 0;
            if (
              curJoined > prevJoined ||
              (curJoined === prevJoined && normalized.peerId === myPeerIdRef.current)
            ) {
              bestByAccount.set(accKey, normalized);
            }
          }
        });

        const freshParticipants: Record<string, MeetingParticipant> = {};
        bestByAccount.forEach((participant) => {
          freshParticipants[participant.peerId] = participant;
        });

        const normalizedAllowedAccounts = Array.isArray(room.allowedAccounts)
          ? room.allowedAccounts.filter((a): a is string => typeof a === 'string' && Boolean(a.trim()))
          : room.allowedAccounts && typeof room.allowedAccounts === 'object'
          ? (Object.values(room.allowedAccounts).filter(
              (a): a is string => typeof a === 'string' && Boolean(a.trim())
            ) as string[])
          : [];

        cleaned[rId] = {
          ...room,
          id: room.id || rId,
          isPrivate: Boolean(room.isPrivate),
          allowedAccounts: normalizedAllowedAccounts,
          participants: freshParticipants,
        };
      });
      setDbRoomsMap(cleaned);
      setIsRoomsLoaded(true);
      saveLocalMeetingRoomsCache(cleaned);
    });

    const schedulesRef = ref(database, `${MEETINGS_ROOT_NODE}/schedules`);
    const unsubSchedules = onValue(schedulesRef, (snap) => {
      if (!snap.exists()) {
        setDbSchedulesMap({});
        return;
      }
      const rawMap = snap.val() as Record<string, Partial<MeetingScheduleRecord>>;
      const normalizedMap: Record<string, Partial<MeetingScheduleRecord>> = {};
      Object.entries(rawMap || {}).forEach(([key, item]) => {
        if (!item || typeof item !== 'object') return;
        const hasInvitedField = item.invitedAccounts !== undefined;
        const normalizedInvited = Array.isArray(item.invitedAccounts)
          ? item.invitedAccounts.filter((a): a is string => typeof a === 'string' && Boolean(a))
          : item.invitedAccounts && typeof item.invitedAccounts === 'object'
          ? (Object.values(item.invitedAccounts).filter(
              (a): a is string => typeof a === 'string' && Boolean(a)
            ) as string[])
          : [];
        normalizedMap[key] = {
          ...item,
          id: item.id || key,
          topic: typeof item.topic === 'string' ? item.topic.trim() : undefined,
          date: typeof item.date === 'string' ? item.date : undefined,
          startTime: typeof item.startTime === 'string' ? item.startTime : undefined,
          endTime: typeof item.endTime === 'string' ? item.endTime : undefined,
          recurrence:
            item.recurrence === 'weekly' ||
            item.recurrence === 'monthly' ||
            item.recurrence === 'one-time'
              ? item.recurrence
              : undefined,
          roomId: typeof item.roomId === 'string' ? item.roomId : undefined,
          roomTitle: typeof item.roomTitle === 'string' ? item.roomTitle : undefined,
          description: typeof item.description === 'string' ? item.description : undefined,
          ...(hasInvitedField ? { invitedAccounts: normalizedInvited } : {}),
          createdByAccount:
            typeof item.createdByAccount === 'string' ? item.createdByAccount : undefined,
          createdByName: typeof item.createdByName === 'string' ? item.createdByName : undefined,
          createdAt: item.createdAt !== undefined ? Number(item.createdAt || 0) : undefined,
          updatedAt: item.updatedAt !== undefined ? Number(item.updatedAt || 0) : undefined,
          isPrivate: item.isPrivate !== undefined ? Boolean(item.isPrivate) : undefined,
          autoRecordMeetingNote:
            item.autoRecordMeetingNote !== undefined
              ? Boolean(item.autoRecordMeetingNote)
              : undefined,
          autoCreateMeetingTasks:
            item.autoCreateMeetingTasks !== undefined
              ? Boolean(item.autoCreateMeetingTasks)
              : undefined,
          sendCalendarInvite:
            item.sendCalendarInvite !== undefined
              ? Boolean(item.sendCalendarInvite)
              : undefined,
          calendarSequence:
            item.calendarSequence !== undefined
              ? Number(item.calendarSequence || 0)
              : undefined,
          googleCalendarEventId:
            typeof item.googleCalendarEventId === 'string'
              ? item.googleCalendarEventId
              : undefined,
          isSystemWeeklyRoleMeeting:
            item.isSystemWeeklyRoleMeeting !== undefined
              ? Boolean(item.isSystemWeeklyRoleMeeting)
              : undefined,
          roleCode: typeof item.roleCode === 'string' ? item.roleCode : undefined,
          customInvitedAccounts:
            item.customInvitedAccounts !== undefined
              ? Boolean(item.customInvitedAccounts)
              : undefined,
          completedOccurrences:
            item.completedOccurrences && typeof item.completedOccurrences === 'object'
              ? (item.completedOccurrences as Record<string, MeetingScheduleOccurrenceState>)
              : undefined,
        };
      });
      setDbSchedulesMap(normalizedMap);
    });

    const deletedDefaultsRef = ref(database, `${MEETINGS_ROOT_NODE}/deletedDefaultRooms`);
    const unsubDeletedDefaults = onValue(deletedDefaultsRef, (snap) => {
      const val = snap.exists() && snap.val() && typeof snap.val() === 'object'
        ? (snap.val() as Record<string, boolean>)
        : {};
      setDeletedDefaultRoomsMap(val);
      saveLocalDeletedDefaultRoomsCache(val);
    });

    const deletedSystemSchedsRef = ref(
      database,
      `${MEETINGS_ROOT_NODE}/deletedSystemSchedules`
    );
    const unsubDeletedSystemScheds = onValue(deletedSystemSchedsRef, (snap) => {
      const val =
        snap.exists() && snap.val() && typeof snap.val() === 'object'
          ? (snap.val() as Record<string, boolean>)
          : {};
      setDeletedSystemSchedulesMap(val);
    });

    return () => {
      unsubRooms();
      unsubSchedules();
      unsubDeletedDefaults();
      unsubDeletedSystemScheds();
    };
  }, [currentUser, canUseMeetings]);

  // Lazy-subscribe to `/saho-meetings/summaries` ONLY when MeetingsView is open,
  // a schedule detail modal is open, or user is in an active call (saves RAM across task tabs).
  useEffect(() => {
    if (!currentUser || !canUseMeetings || (summariesSubCount <= 0 && !activeRoomId)) {
      setSummaries([]);
      return;
    }

    const summariesRef = ref(database, `${MEETINGS_ROOT_NODE}/summaries`);
    const unsubSummaries = onValue(summariesRef, (snap) => {
      if (!snap.exists()) {
        setSummaries([]);
        return;
      }
      const rawMap = snap.val() as Record<string, Partial<MeetingSummaryRecord>>;
      const toArray = <T,>(val: unknown): T[] => {
        if (Array.isArray(val)) return val.filter(Boolean) as T[];
        if (val && typeof val === 'object') return Object.values(val).filter(Boolean) as T[];
        return [];
      };
      const list: MeetingSummaryRecord[] = Object.entries(rawMap || {})
        .filter(([, item]) => Boolean(item && typeof item === 'object'))
        .map(([key, item]) => ({
          ...(item as MeetingSummaryRecord),
          id: item.id || key,
          summary: typeof item.summary === 'string' ? item.summary : '',
          dialogueHighlights: toArray(item.dialogueHighlights),
          decisions: toArray(item.decisions),
          actionItems: toArray(item.actionItems),
          participants: toArray(item.participants),
          comments:
            item.comments && typeof item.comments === 'object'
              ? (item.comments as Record<string, MeetingSummaryComment>)
              : {},
          editLogs:
            item.editLogs && typeof item.editLogs === 'object'
              ? (item.editLogs as Record<string, MeetingSummaryEditLog>)
              : {},
        }));
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setSummaries(list);
    });

    return () => {
      unsubSummaries();
    };
  }, [currentUser, canUseMeetings, summariesSubCount, activeRoomId]);

  // Build unified, equal list of all meeting rooms (pinned first, then custom shared sortOrder for everyone)
  const rooms = useMemo<MeetingRoomRecord[]>(() => {
    // Never flash hardcoded default fallback names before Firebase (or local cache) has loaded real room titles
    if (!isRoomsLoaded && Object.keys(dbRoomsMap).length === 0) {
      return [];
    }

    const baseList: MeetingRoomRecord[] = [];
    const seenIds = new Set<string>();

    // 1. Seeded All-Hands room (deletable like any other room via deletedDefaultRoomsMap)
    const allHandsId = 'room-all-hands';
    if (!deletedDefaultRoomsMap[allHandsId]) {
      const existingAllHands = dbRoomsMap[allHandsId];
      seenIds.add(allHandsId);
      baseList.push({
        ...(existingAllHands || {}),
        id: allHandsId,
        title: existingAllHands?.title || 'Phòng Họp Chung Toàn Team',
        kind: existingAllHands?.kind || 'all-hands',
        isPermanent: existingAllHands?.isPermanent ?? true,
        isPinned:
          typeof existingAllHands?.isPinned === 'boolean' ? existingAllHands.isPinned : true,
        sortOrder: existingAllHands?.sortOrder,
        description:
          existingAllHands?.description !== undefined
            ? existingAllHands.description
            : 'Họp định kỳ toàn dự án, tổng kết tuần và đồng bộ liên team',
        createdByAccount: existingAllHands?.createdByAccount || 'system',
        createdByName: existingAllHands?.createdByName || 'Hệ thống',
        createdAt: existingAllHands?.createdAt || 0,
        participants: existingAllHands?.participants || {},
        messages: existingAllHands?.messages || {},
      });
    }

    // 2. Seeded role rooms (equal to all other rooms & fully deletable via deletedDefaultRoomsMap)
    roles.forEach((r) => {
      const code = (r.code || '').trim();
      if (!code) return;
      const roomId = `room-team-${slugifyRoomId(code)}`;
      if (deletedDefaultRoomsMap[roomId] || seenIds.has(roomId)) return;
      seenIds.add(roomId);
      const existing = dbRoomsMap[roomId];
      const displayName =
        r.name && r.name.trim().toLowerCase() !== code.toLowerCase()
          ? `Team ${code} — ${r.name}`
          : `Team ${code}`;
      baseList.push({
        ...(existing || {}),
        id: roomId,
        title: existing?.title || displayName,
        kind: existing?.kind || 'team',
        roleCode: existing?.roleCode || code,
        isPermanent: existing?.isPermanent ?? true,
        isPinned: Boolean(existing?.isPinned),
        sortOrder: existing?.sortOrder,
        description:
          existing?.description !== undefined
            ? existing.description
            : `Phòng họp Chủ Nhật & trao đổi chuyên môn của team ${code}`,
        createdByAccount: existing?.createdByAccount || 'system',
        createdByName: existing?.createdByName || 'Hệ thống',
        createdAt: existing?.createdAt || 0,
        participants: existing?.participants || {},
        messages: existing?.messages || {},
      });
    });

    // 3. All user-created rooms stored in Firebase
    const myAccLower = (currentUser?.account || '').trim().toLowerCase();
    const dbSchedulesList = Object.values(dbSchedulesMap);
    const customRooms = Object.values(dbRoomsMap)
      .filter((r) => {
        if (!r || !r.id || seenIds.has(r.id) || deletedDefaultRoomsMap[r.id]) return false;
        if (!r.isPrivate) return true;
        if (!myAccLower) return false;
        const isCreator = (r.createdByAccount || '').trim().toLowerCase() === myAccLower;
        const isAllowed = (r.allowedAccounts || []).some(
          (a) => typeof a === 'string' && a.trim().toLowerCase() === myAccLower
        );
        const isInvitedToSchedule = dbSchedulesList.some(
          (sc) =>
            sc.roomId === r.id &&
            canUserSeeMeetingSchedule(sc as MeetingScheduleRecord, myAccLower) &&
            ((sc.createdByAccount || '').trim().toLowerCase() === myAccLower ||
              (sc.invitedAccounts || []).some(
                (a) => typeof a === 'string' && a.trim().toLowerCase() === myAccLower
              ))
        );
        return isCreator || isAllowed || isInvitedToSchedule;
      })
      .map((r) => ({
        ...r,
        isPinned: Boolean(r.isPinned),
        isPrivate: Boolean(r.isPrivate),
        allowedAccounts: Array.isArray(r.allowedAccounts) ? r.allowedAccounts : [],
        participants: r.participants || {},
        messages: r.messages || {},
      }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    const combined = [...baseList, ...customRooms].filter((r) => {
      if (!r.isPrivate) return true;
      if (!myAccLower) return false;
      const isCreator = (r.createdByAccount || '').trim().toLowerCase() === myAccLower;
      const isAllowed = (r.allowedAccounts || []).some(
        (a) => typeof a === 'string' && a.trim().toLowerCase() === myAccLower
      );
      const isInvitedToSchedule = dbSchedulesList.some(
        (sc) =>
          sc.roomId === r.id &&
          ((sc.createdByAccount || '').trim().toLowerCase() === myAccLower ||
            (sc.invitedAccounts || []).some(
              (a) => typeof a === 'string' && a.trim().toLowerCase() === myAccLower
            ))
      );
      return isCreator || isAllowed || isInvitedToSchedule;
    });
    const fallbackIndexMap = new Map<string, number>();
    combined.forEach((r, idx) => fallbackIndexMap.set(r.id, idx));

    // Universal stable order shared across Lobby, Sidebar, and Quick Switcher:
    // Pinned rooms first -> custom sortOrder ascending -> stable fallback index
    return combined.sort((a, b) => {
      const aPinned = Boolean(a.isPinned);
      const bPinned = Boolean(b.isPinned);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;

      const aHasOrder = typeof a.sortOrder === 'number' && !Number.isNaN(a.sortOrder);
      const bHasOrder = typeof b.sortOrder === 'number' && !Number.isNaN(b.sortOrder);
      if (aHasOrder && bHasOrder && a.sortOrder !== b.sortOrder) {
        return a.sortOrder! - b.sortOrder!;
      }
      if (aHasOrder !== bHasOrder) {
        return aHasOrder ? -1 : 1;
      }

      return (fallbackIndexMap.get(a.id) ?? 0) - (fallbackIndexMap.get(b.id) ?? 0);
    });
  }, [dbRoomsMap, deletedDefaultRoomsMap, roles, isRoomsLoaded, currentUser?.account, dbSchedulesMap]);

  // Unified meeting schedules:
  // 1) Dynamic Sunday recurring Book Meetings per active Role room (zero hardcoded room names;
  //    room title always resolves live from `rooms` so renames propagate automatically; Admin-only edit).
  // 2) All user-booked schedules from Firebase (also resolving live room title).
  const schedules = useMemo<MeetingScheduleRecord[]>(() => {
    const roomsById = new Map<string, MeetingRoomRecord>();
    rooms.forEach((r) => roomsById.set(r.id, r));

    const activeUsers = users.filter((u) => !isUserDisabled(u) && Boolean(u.account));
    const list: MeetingScheduleRecord[] = [];
    const seenIds = new Set<string>();

    // 1. Dynamic Sunday weekly role meetings (22:00-23:00 every Sunday, public, auto meeting note)
    const seenRoleSlugs = new Set<string>();
    rooms.forEach((room) => {
      const roleCode = (room.roleCode || '').trim();
      if (!roleCode) return;
      const roleSlug = slugifyRoomId(roleCode);
      if (!roleSlug || seenRoleSlugs.has(roleSlug)) return;
      seenRoleSlugs.add(roleSlug);

      const schedId = `sched-weekly-sunday-${roleSlug}`;
      if (deletedSystemSchedulesMap[schedId]) return;
      seenIds.add(schedId);

      const existing = dbSchedulesMap[schedId];
      const resolvedRoomId =
        existing?.roomId && roomsById.has(existing.roomId) ? existing.roomId : room.id;
      const resolvedRoomObj = roomsById.get(resolvedRoomId) || room;
      const resolvedRoomTitle = resolvedRoomObj.title || existing?.roomTitle || roleCode;

      const defaultRoleAccounts = activeUsers
        .filter((u) =>
          (u.specializations || []).some((sp) => isRoleMatched(sp, roleCode, roles))
        )
        .map((u) => u.account);

      const effectiveInvitedAccounts = existing?.customInvitedAccounts
        ? existing.invitedAccounts || []
        : defaultRoleAccounts;

      list.push({
        id: schedId,
        topic: existing?.topic?.trim() || `Họp định kỳ (Chủ nhật) · ${roleCode}`,
        date: existing?.date || '2026-01-04', // Anchor Sunday -> repeats every Sunday
        startTime: existing?.startTime || '22:00',
        endTime: existing?.endTime || '23:00',
        recurrence: existing?.recurrence || 'weekly',
        roomId: resolvedRoomId,
        roomTitle: resolvedRoomTitle,
        description:
          existing?.description !== undefined
            ? existing.description
            : `Họp tuần định kỳ & đồng bộ kế hoạch team ${roleCode} (22:00 – 23:00 Chủ nhật, thời lượng linh hoạt)`,
        invitedAccounts: effectiveInvitedAccounts,
        isPrivate: existing?.isPrivate !== undefined ? Boolean(existing.isPrivate) : false,
        autoRecordMeetingNote:
          existing?.autoRecordMeetingNote !== undefined
            ? Boolean(existing.autoRecordMeetingNote)
            : true,
        autoCreateMeetingTasks:
          existing?.autoCreateMeetingTasks !== undefined
            ? Boolean(existing.autoCreateMeetingTasks)
            : false,
        sendCalendarInvite:
          existing?.sendCalendarInvite !== undefined
            ? Boolean(existing.sendCalendarInvite)
            : false,
        calendarSequence:
          existing?.calendarSequence !== undefined
            ? Number(existing.calendarSequence || 0)
            : 0,
        googleCalendarEventId: existing?.googleCalendarEventId,
        createdByAccount: existing?.createdByAccount || 'system',
        createdByName: existing?.createdByName || 'Hệ thống (Admin)',
        createdAt: existing?.createdAt || 0,
        updatedAt: existing?.updatedAt,
        completedOccurrences: existing?.completedOccurrences,
        isSystemWeeklyRoleMeeting: true,
        roleCode,
        customInvitedAccounts: Boolean(existing?.customInvitedAccounts),
      });
    });

    // 2. All user-created schedules in Firebase
    Object.entries(dbSchedulesMap).forEach(([key, item]) => {
      if (seenIds.has(key) || deletedSystemSchedulesMap[key]) return;
      if (!item || !item.topic || !item.date) return;
      const resolvedRoomId = String(item.roomId || '');
      const liveRoomTitle =
        (resolvedRoomId && roomsById.get(resolvedRoomId)?.title) ||
        String(item.roomTitle || '');
      list.push({
        id: item.id || key,
        topic: String(item.topic || '').trim(),
        date: String(item.date || ''),
        startTime: String(item.startTime || '09:00'),
        endTime: String(item.endTime || '10:00'),
        recurrence:
          item.recurrence === 'weekly' || item.recurrence === 'monthly'
            ? item.recurrence
            : 'one-time',
        roomId: resolvedRoomId,
        roomTitle: liveRoomTitle,
        description: typeof item.description === 'string' ? item.description : '',
        invitedAccounts: Array.isArray(item.invitedAccounts) ? item.invitedAccounts : [],
        createdByAccount: String(item.createdByAccount || ''),
        createdByName: String(item.createdByName || ''),
        createdAt: Number(item.createdAt || 0),
        updatedAt: item.updatedAt,
        isPrivate: Boolean(item.isPrivate),
        autoRecordMeetingNote: Boolean(item.autoRecordMeetingNote),
        autoCreateMeetingTasks: Boolean(item.autoCreateMeetingTasks),
        sendCalendarInvite: Boolean(item.sendCalendarInvite),
        calendarSequence: Number(item.calendarSequence || 0),
        googleCalendarEventId:
          typeof item.googleCalendarEventId === 'string'
            ? item.googleCalendarEventId
            : undefined,
        completedOccurrences: item.completedOccurrences,
        isSystemWeeklyRoleMeeting: Boolean(item.isSystemWeeklyRoleMeeting),
        roleCode: item.roleCode,
        customInvitedAccounts: Boolean(item.customInvitedAccounts),
      });
    });

    list.sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.startTime !== b.startTime) return a.startTime.localeCompare(b.startTime);
      return a.topic.localeCompare(b.topic, 'vi');
    });
    return list;
  }, [rooms, dbSchedulesMap, deletedSystemSchedulesMap, users, roles]);

  const activeRoom = useMemo(
    () => (activeRoomId ? rooms.find((r) => r.id === activeRoomId) || dbRoomsMap[activeRoomId] || null : null),
    [activeRoomId, rooms, dbRoomsMap]
  );

  useEffect(() => {
    activeRoomRef.current = activeRoom;
  }, [activeRoom]);

  useEffect(() => {
    callStartedAtRef.current = callStartedAt;
  }, [callStartedAt]);

  // Sync live AI Record state to Firebase participant presence so peers know if someone is still recording
  useEffect(() => {
    if (!activeRoomId || !myPeerId) return;
    update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${activeRoomId}/participants/${myPeerId}`), {
      isAiRecording: isAiAudioCapturing,
    }).catch(() => {});
  }, [isAiAudioCapturing, activeRoomId, myPeerId]);

  useEffect(() => {
    schedulesRef.current = schedules;
  }, [schedules]);

  useEffect(() => {
    summariesRef.current = summaries;
  }, [summaries]);

  // Helper: parse HH:mm on a YYYY-MM-DD dateKey into epoch ms
  const parseScheduleStartMs = useCallback((dateKey: string, startTime: string): number => {
    const [y, m, d] = dateKey.split('-').map(Number);
    const [hh, mm] = (startTime || '09:00').split(':').map(Number);
    if (!y || !m || !d) return Date.now();
    return new Date(y, m - 1, d, Number.isFinite(hh) ? hh : 9, Number.isFinite(mm) ? mm : 0, 0, 0).getTime();
  }, []);

  // Helper: finalize all open attendee presence sessions at `endedAt` and return normalized attendee map
  const buildFinalizedAttendeesUpdates = useCallback(
    (
      existingAttended: Record<string, MeetingScheduleAttendee> | undefined,
      meetingStartMs: number,
      endedAt: number
    ): {
      updates: Record<string, any>;
      finalMap: Record<string, MeetingScheduleAttendee>;
    } => {
      const updates: Record<string, any> = {};
      const finalMap: Record<string, MeetingScheduleAttendee> = {};
      const safeEnd = Math.max(meetingStartMs, endedAt);

      Object.entries(existingAttended || {}).forEach(([safeKey, att]) => {
        if (!att || !att.account) return;
        const closedDuration = computeAttendeeDurationMs(att, meetingStartMs, safeEnd);
        const normalized: MeetingScheduleAttendee = {
          ...att,
          joinedAt: Math.max(meetingStartMs, att.joinedAt || meetingStartMs),
          lastSeenAt: safeEnd,
          leftAt: att.leftAt || safeEnd,
          activeSessionStartAt: null,
          totalActiveMs: closedDuration,
        };
        finalMap[safeKey] = normalized;
        if (att.activeSessionStartAt || att.totalActiveMs !== closedDuration || !att.leftAt) {
          updates[`attended/${safeKey}/totalActiveMs`] = closedDuration;
          updates[`attended/${safeKey}/leftAt`] = normalized.leftAt;
          updates[`attended/${safeKey}/lastSeenAt`] = safeEnd;
          updates[`attended/${safeKey}/activeSessionStartAt`] = null;
        }
      });

      return { updates, finalMap };
    },
    []
  );

  // Duplicate-safe auto-creation of 1 individual 100%-Done meeting task per attendee after a meeting ends
  const createAutoMeetingTasksIfEnabled = useCallback(
    async (params: {
      schedule: MeetingScheduleRecord;
      dateKey: string;
      startedAt: number;
      endedAt: number;
      attendedMap: Record<string, MeetingScheduleAttendee>;
    }): Promise<number> => {
      const { schedule, dateKey, startedAt, endedAt, attendedMap } = params;
      if (!schedule.autoCreateMeetingTasks) return 0;

      const dedupKey = `${schedule.id}::${dateKey}`;
      if (createdMeetingTasksKeysRef.current.has(dedupKey)) return 0;

      const occRef = ref(
        database,
        `${MEETINGS_ROOT_NODE}/schedules/${schedule.id}/completedOccurrences/${dateKey}`
      );

      let mergedAttended: Record<string, MeetingScheduleAttendee> = { ...attendedMap };
      try {
        const snap = await get(occRef);
        if (snap.exists()) {
          const val = snap.val() as Partial<MeetingScheduleOccurrenceState>;
          if (val?.tasksCreatedAt) {
            createdMeetingTasksKeysRef.current.add(dedupKey);
            return 0;
          }
          if (val?.attended && typeof val.attended === 'object') {
            Object.entries(val.attended).forEach(([k, v]) => {
              if (v && v.account && !mergedAttended[k]) {
                mergedAttended[k] = v;
              }
            });
          }
        }
      } catch {
        // Proceed with local attendedMap if transient read fails
      }

      const attendeesList = Object.values(mergedAttended).filter((a) => a && a.account);
      if (attendeesList.length === 0) return 0;

      // Mark immediately before creating to eliminate concurrent multi-client duplicates
      createdMeetingTasksKeysRef.current.add(dedupKey);
      const createdAtMs = Date.now();
      try {
        await update(occRef, { tasksCreatedAt: createdAtMs });
      } catch {}

      const allUsers = usersRef.current || [];
      const allRoles = rolesRef.current || [];
      const weekNum = selectedWeekRef.current;
      const yearNum = selectedYearRef.current;

      const fmtClock = (ms: number) => {
        const d = new Date(ms);
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      };
      const displayDate = /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
        ? dateKey.split('-').reverse().join('/')
        : dateKey;

      const seenAccounts = new Set<string>();
      const payloads: Omit<Task, 'id' | 'orderInMilestone'>[] = [];

      attendeesList.forEach((att) => {
        const accLower = att.account.trim().toLowerCase();
        if (!accLower || seenAccounts.has(accLower)) return;
        seenAccounts.add(accLower);

        const matchedUser = allUsers.find(
          (u) => u.account.trim().toLowerCase() === accLower
        );
        const canonicalAccount = matchedUser?.account || att.account.trim();
        const displayName = matchedUser?.name || att.name || canonicalAccount;

        const durationMs = computeAttendeeDurationMs(att, startedAt, endedAt);
        const effortHours = msToMeetingEffortHours(durationMs);
        const durationMin = Math.max(1, Math.round(durationMs / 60_000));
        const durationLabel =
          durationMin >= 60
            ? `${Math.floor(durationMin / 60)}h${durationMin % 60 > 0 ? `${durationMin % 60}p` : ''}`
            : `${durationMin} phút`;

        const userSpecs = matchedUser?.specializations || [];
        const resolvedRole =
          allRoles.find((r) =>
            userSpecs.some((sp) => sp.trim().toLowerCase() === r.code.trim().toLowerCase())
          )?.code ||
          userSpecs[0] ||
          allRoles[0]?.code ||
          'BA';

        payloads.push({
          title: `Họp: ${schedule.topic}`,
          role: resolvedRole,
          milestoneId: '',
          assigneeAccount: canonicalAccount,
          estimatedEffort: effortHours,
          actualEffort: effortHours,
          memberEfforts: { [canonicalAccount]: effortHours },
          completionPercentage: 100,
          status: 'Done',
          priority: 'Medium',
          startDate: dateKey,
          endDate: dateKey,
          weekNumber: weekNum,
          year: yearNum,
          description: [
            `Task họp được tạo tự động sau khi kết thúc cuộc họp "${schedule.topic}".`,
            `• Phòng họp: ${schedule.roomTitle || schedule.roomId}`,
            `• Thời gian họp: ${displayDate} (${fmtClock(startedAt)} – ${fmtClock(endedAt)})`,
            `• Thời lượng tham gia (${displayName}): ${durationLabel} (${effortHours}h)`,
            schedule.description?.trim() ? `• Nội dung: ${schedule.description.trim()}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
        });
      });

      if (payloads.length === 0) return 0;

      const createdTasks = addTasksBatchRef.current(payloads);
      update(occRef, {
        tasksCreatedAt: createdAtMs,
        createdTaskCount: createdTasks.length,
      }).catch(() => {});

      sahoToast.success(
        `Đã tự động tạo ${createdTasks.length} task họp`,
        `Đã gán task hoàn thành 100% theo thời lượng tham gia của từng thành viên cho "${schedule.topic}".`
      );
      return createdTasks.length;
    },
    []
  );

  // Adaptive clock tick: 15s while inside a call, 60s (paused when tab hidden) when idle with schedules, none if no schedules
  const hasAnySchedules = schedules.length > 0;
  useEffect(() => {
    if (!canUseMeetings) return;
    if (!activeRoomId && !hasAnySchedules) return;

    const tick = () => {
      if (!activeRoomId && typeof document !== 'undefined' && document.hidden) return;
      setScheduleClockNow(Date.now());
    };
    tick();

    const intervalMs = activeRoomId ? 15_000 : 60_000;
    const id = setInterval(tick, intervalMs);
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        setScheduleClockNow(Date.now());
      }
    };
    if (!activeRoomId && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility);
    }
    return () => {
      clearInterval(id);
      if (!activeRoomId && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [canUseMeetings, activeRoomId, hasAnySchedules]);

  // Auto-start scheduled meeting strictly at its configured startTime once participants are in the room,
  // and continuously track each attendee's presence duration starting strictly from `active.startMs`
  useEffect(() => {
    if (!activeRoom || connectionState !== 'connected' || !canUseMeetings) return;
    const active = getActiveScheduleForRoom(activeRoom.id, schedules, scheduleClockNow);
    if (!active) return;
    const existingOcc = active.schedule.completedOccurrences?.[active.dateKey];
    if (existingOcc?.status === 'completed') return;

    const toSafeKey = (acc: string) => acc.trim().toLowerCase().replace(/[.#$/\[\]]/g, '_');
    const now = Date.now();
    const updates: Record<string, any> = {};

    const liveParticipantsCount = Object.keys(activeRoom.participants || {}).length;

    if (existingOcc?.status !== 'in-progress') {
      updates.status = 'in-progress';
      updates.startedAt = active.startMs;
    }
    // Once 2+ members actually meet together, clear the solo "keepWaiting" hold flag
    if (liveParticipantsCount >= 2 && existingOcc?.keepWaiting) {
      updates.keepWaiting = null;
    }

    const existingAttended = existingOcc?.attended || {};
    const liveKeys = new Set<string>();

    Object.values(activeRoom.participants || {}).forEach((p) => {
      if (!p?.account) return;
      const safeKey = toSafeKey(p.account);
      if (!safeKey) return;
      liveKeys.add(safeKey);

      const clampedJoin = Math.max(active.startMs, p.joinedAt || now);
      const prev = existingAttended[safeKey];

      if (!prev) {
        updates[`attended/${safeKey}`] = {
          account: p.account,
          name: p.name || p.account,
          joinedAt: clampedJoin,
          lastSeenAt: now,
          activeSessionStartAt: clampedJoin,
          totalActiveMs: 0,
        };
      } else if (!prev.activeSessionStartAt || prev.leftAt) {
        // Attendee re-joined the meeting after leaving earlier -> open a new active segment
        updates[`attended/${safeKey}/activeSessionStartAt`] = Math.max(active.startMs, p.joinedAt || now);
        updates[`attended/${safeKey}/lastSeenAt`] = now;
        updates[`attended/${safeKey}/leftAt`] = null;
      } else if (now - (prev.lastSeenAt || 0) >= 14_000) {
        // Periodic heartbeat so browser crash / tab close preserves accurate lastSeenAt
        updates[`attended/${safeKey}/lastSeenAt`] = now;
      }
    });

    // Close open session for any attendee who has left the room while the meeting continues
    Object.entries(existingAttended).forEach(([safeKey, prev]) => {
      if (!prev || liveKeys.has(safeKey)) return;
      if (!prev.activeSessionStartAt) return;
      const segStart = Math.max(active.startMs, prev.activeSessionStartAt);
      const segEnd = Math.max(segStart, prev.lastSeenAt || now);
      const nextTotal = (prev.totalActiveMs || 0) + Math.max(0, segEnd - segStart);
      updates[`attended/${safeKey}/totalActiveMs`] = nextTotal;
      updates[`attended/${safeKey}/leftAt`] = segEnd;
      updates[`attended/${safeKey}/lastSeenAt`] = segEnd;
      updates[`attended/${safeKey}/activeSessionStartAt`] = null;
    });

    if (Object.keys(updates).length === 0) return;

    update(
      ref(
        database,
        `${MEETINGS_ROOT_NODE}/schedules/${active.schedule.id}/completedOccurrences/${active.dateKey}`
      ),
      updates
    ).catch(() => {});
  }, [activeRoom, connectionState, schedules, scheduleClockNow, canUseMeetings]);

  // Case 2 safety net: if an "in-progress" scheduled meeting's room becomes empty (e.g. last person closed tab),
  // wait 20s grace (protects against quick F5 reload) and auto-complete it (preserving `attended` & creating meeting tasks).
  useEffect(() => {
    if (!canUseMeetings || !currentUser) return;
    const todayKey = getMeetingDateKey(Date.now());
    const activeTimerKeys = new Set<string>();

    schedules.forEach((sc) => {
      const occ = sc.completedOccurrences?.[todayKey];
      if (occ?.status !== 'in-progress') return;
      // User explicitly chose "chưa kết thúc — giữ phòng ở trạng thái chờ" -> do NOT auto-complete after 20s
      if (occ.keepWaiting) return;
      const room = rooms.find((r) => r.id === sc.roomId);
      const participantCount = Object.keys(room?.participants || {}).length;
      const timerKey = `${sc.id}::${todayKey}`;

      if (participantCount === 0) {
        activeTimerKeys.add(timerKey);
        if (!emptyRoomAutoEndTimersRef.current.has(timerKey)) {
          const timer = setTimeout(() => {
            emptyRoomAutoEndTimersRef.current.delete(timerKey);
            const latestSched = schedulesRef.current.find((s) => s.id === sc.id);
            const latestOcc = latestSched?.completedOccurrences?.[todayKey];
            if (!latestSched || latestOcc?.status !== 'in-progress' || latestOcc.keepWaiting) return;
            const matchedSum = findMatchingSummaryForSchedule(
              latestSched,
              todayKey,
              summariesRef.current
            );
            const endMs = Date.now();
            const startMs =
              latestOcc.startedAt || parseScheduleStartMs(todayKey, latestSched.startTime);
            const { updates: attUpdates, finalMap } = buildFinalizedAttendeesUpdates(
              latestOcc.attended,
              startMs,
              endMs
            );
            const completedUpdates: Record<string, any> = {
              status: 'completed',
              startedAt: startMs,
              endedAt: endMs,
              endedByAccount: currentUser.account,
              endedByName: 'Tự động (mọi người đã rời phòng)',
              ...attUpdates,
              ...(matchedSum ? { summaryId: matchedSum.id } : {}),
            };
            update(
              ref(
                database,
                `${MEETINGS_ROOT_NODE}/schedules/${latestSched.id}/completedOccurrences/${todayKey}`
              ),
              completedUpdates
            )
              .then(() =>
                createAutoMeetingTasksIfEnabled({
                  schedule: latestSched,
                  dateKey: todayKey,
                  startedAt: startMs,
                  endedAt: endMs,
                  attendedMap: finalMap,
                })
              )
              .catch(() => {});
            if (latestSched.roomId) {
              update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${latestSched.roomId}/whiteboardMeta`), {
                isOpen: false,
                updatedAt: endMs,
              }).catch(() => {});
            }
            if (matchedSum) {
              update(ref(database, `${MEETINGS_ROOT_NODE}/summaries/${matchedSum.id}`), {
                scheduleId: latestSched.id,
                scheduleDate: todayKey,
                scheduleTopic: latestSched.topic,
              }).catch(() => {});
            }
          }, 20_000);
          emptyRoomAutoEndTimersRef.current.set(timerKey, timer);
        }
      }
    });

    // Clear timers for rooms that got participants back or completed manually
    emptyRoomAutoEndTimersRef.current.forEach((timer, key) => {
      if (!activeTimerKeys.has(key)) {
        clearTimeout(timer);
        emptyRoomAutoEndTimersRef.current.delete(key);
      }
    });
  }, [
    rooms,
    schedules,
    canUseMeetings,
    currentUser,
    parseScheduleStartMs,
    buildFinalizedAttendeesUpdates,
    createAutoMeetingTasksIfEnabled,
  ]);

  // Auto-complete booked meetings where NOBODY ever joined once the configured `endTime` is reached
  useEffect(() => {
    if (!canUseMeetings || !currentUser || schedules.length === 0) return;
    const now = scheduleClockNow;
    const todayDate = new Date(now);
    const todayKey = getMeetingDateKey(now);

    schedules.forEach((sc) => {
      let targetDateKey: string | null = null;
      if (sc.recurrence === 'one-time') {
        if (sc.date && sc.date <= todayKey) {
          targetDateKey = sc.date;
        }
      } else if (doesScheduleOccurOnDate(sc, todayDate)) {
        targetDateKey = todayKey;
      }

      if (!targetDateKey || !/^\d{4}-\d{2}-\d{2}$/.test(targetDateKey)) return;

      const occ = sc.completedOccurrences?.[targetDateKey];
      // Skip if already completed, already started (in-progress), or anyone attended
      if (occ?.status === 'completed' || occ?.status === 'in-progress') return;
      if (occ?.attended && Object.keys(occ.attended).length > 0) return;

      // If checking today's occurrence and someone is currently in the room, do not auto-expire
      if (targetDateKey === todayKey) {
        const targetRoom = rooms.find((r) => r.id === sc.roomId);
        if (Object.keys(targetRoom?.participants || {}).length > 0) return;
      }

      const endMs = parseScheduleStartMs(targetDateKey, sc.endTime || '23:59');
      if (now < endMs) return;

      const expireKey = `${sc.id}::${targetDateKey}`;
      if (autoExpiredNoAttendeeKeysRef.current.has(expireKey)) return;
      autoExpiredNoAttendeeKeysRef.current.add(expireKey);

      update(
        ref(
          database,
          `${MEETINGS_ROOT_NODE}/schedules/${sc.id}/completedOccurrences/${targetDateKey}`
        ),
        {
          status: 'completed',
          endedAt: endMs,
          endedByAccount: 'system',
          endedByName: 'Tự động (hết giờ, không có người tham gia)',
        }
      ).catch(() => {
        autoExpiredNoAttendeeKeysRef.current.delete(expireKey);
      });
    });
  }, [schedules, rooms, scheduleClockNow, canUseMeetings, currentUser, parseScheduleStartMs]);

  useEffect(() => {
    const timersMap = emptyRoomAutoEndTimersRef.current;
    return () => {
      timersMap.forEach((t) => clearTimeout(t));
      timersMap.clear();
    };
  }, []);

  useEffect(() => {
    const pMap = activeRoom?.participants || {};
    activeParticipantsByPeerRef.current = pMap;
    Object.values(pMap).forEach((p) => {
      if (!p?.account) return;
      const key = p.account.trim().toLowerCase();
      if (!key) return;
      sessionParticipantsRef.current.set(key, `${p.name || p.account} (@${p.account})`);
    });
  }, [activeRoom?.participants]);

  // Helper: deduplicate & resolve all real participants (session roster + speakers + chatters + AI transcript)
  const buildAccurateParticipantsList = useCallback(
    (
      rawLabels: string[],
      dialogueTurns?: MeetingDialogueEntry[]
    ): string[] => {
      const byAccount = new Map<string, (typeof users)[number]>();
      const byName = new Map<string, (typeof users)[number]>();
      (users || []).forEach((u) => {
        if (u?.account) byAccount.set(u.account.trim().toLowerCase(), u);
        if (u?.name) byName.set(u.name.trim().toLowerCase(), u);
      });

      const merged: string[] = [];
      const seen = new Set<string>();

      const addCandidate = (raw?: string) => {
        const clean = (raw || '').trim();
        if (!clean) return;
        const accMatch = /@([A-Za-z0-9._-]+)/.exec(clean);
        let user = accMatch ? byAccount.get(accMatch[1].toLowerCase()) : undefined;
        if (!user) {
          user = byAccount.get(clean.toLowerCase()) || byName.get(clean.toLowerCase());
        }
        if (!user && clean.includes('(')) {
          user = byName.get(clean.split('(')[0].trim().toLowerCase());
        }
        const account = user?.account || accMatch?.[1];
        const displayName = user?.name || clean.replace(/\s*\(@[^)]+\)\s*$/, '').trim() || clean;
        const key = account ? `acc:${account.toLowerCase()}` : `name:${displayName.toLowerCase()}`;
        if (seen.has(key)) return;
        seen.add(key);
        merged.push(account ? `${displayName} (@${account})` : displayName);
      };

      rawLabels.forEach(addCandidate);
      (dialogueTurns || []).forEach((turn) => {
        const sp = (turn?.speaker || '').trim();
        if (!sp) return;
        if (sp.includes(',') && !sp.includes('(')) {
          sp.split(',').forEach((part) => addCandidate(part));
        } else {
          addCandidate(sp);
        }
      });

      return merged;
    },
    [users]
  );

  const knownProjectMembersList = useMemo(() => {
    return (users || [])
      .filter((u) => !u.disabled && u.status !== 'disabled' && u.account)
      .map((u) => `${u.name || u.account} (@${u.account})`);
  }, [users]);

  const totalActiveParticipants = useMemo(() => {
    return rooms.reduce((sum, r) => sum + Object.keys(r.participants || {}).length, 0);
  }, [rooms]);

  const activeRoomsCount = useMemo(() => {
    return rooms.filter((r) => Object.keys(r.participants || {}).length > 0).length;
  }, [rooms]);

  // Ensure AudioContext (48kHz for RNNoise AI) + mixed destination exist for voice processing,
  // speaking detection, and local recording
  const ensureAudioMixer = useCallback(() => {
    if (typeof window === 'undefined') return null;
    if (!audioContextRef.current) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return null;
      let ctx: AudioContext;
      try {
        ctx = new AudioCtx({ sampleRate: 48000 });
      } catch {
        ctx = new AudioCtx();
      }
      audioContextRef.current = ctx;
      mixedAudioDestRef.current = ctx.createMediaStreamDestination();
    }
    if (audioContextRef.current.state === 'suspended') {
      audioContextRef.current.resume().catch(() => {});
    }
    return {
      ctx: audioContextRef.current,
      dest: mixedAudioDestRef.current!,
    };
  }, []);

  const registerAudioStreamForMixerAndMeter = useCallback(
    (peerId: string, stream: MediaStream) => {
      const mixer = ensureAudioMixer();
      if (!mixer) return;
      try {
        const prevSource = audioSourcesMapRef.current.get(peerId);
        if (prevSource) {
          try {
            prevSource.disconnect();
          } catch {}
        }
        const source = mixer.ctx.createMediaStreamSource(stream);
        const analyser = mixer.ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        source.connect(mixer.dest);
        audioSourcesMapRef.current.set(peerId, source);
        analyserMapRef.current.set(peerId, analyser);
      } catch (err) {
        console.warn('[Meeting] Audio mixer attach failed for', peerId, err);
      }
    },
    [ensureAudioMixer]
  );

  const unregisterAudioStreamForPeer = useCallback((peerId: string) => {
    const prevSource = audioSourcesMapRef.current.get(peerId);
    if (prevSource) {
      try {
        prevSource.disconnect();
      } catch {}
      audioSourcesMapRef.current.delete(peerId);
    }
    analyserMapRef.current.delete(peerId);

    const screenMixerKey = `remote-screen-audio::${peerId}`;
    const prevScreenSource = audioSourcesMapRef.current.get(screenMixerKey);
    if (prevScreenSource) {
      try {
        prevScreenSource.disconnect();
      } catch {}
      audioSourcesMapRef.current.delete(screenMixerKey);
    }

    for (const elKey of [peerId, `${peerId}::screen-audio`]) {
      const audioEl = audioElementsRef.current.get(elKey);
      if (audioEl) {
        try {
          audioEl.pause();
          audioEl.muted = true;
          const stream = audioEl.srcObject as MediaStream | null;
          stream?.getTracks?.().forEach((track) => {
            try {
              track.stop();
            } catch {}
          });
          audioEl.srcObject = null;
        } catch {}
        audioElementsRef.current.delete(elKey);
      }
    }
  }, []);

  // Mix auxiliary audio tracks (e.g. shared browser tab / system audio) into recording destination
  // without routing to local speakers (prevents echo) or polluting speaker voice meters.
  const attachAuxiliaryAudioToMixer = useCallback(
    (key: string, audioTrack: MediaStreamTrack) => {
      const mixer = ensureAudioMixer();
      if (!mixer) return;
      try {
        const prev = audioSourcesMapRef.current.get(key);
        if (prev) {
          try {
            prev.disconnect();
          } catch {}
        }
        const source = mixer.ctx.createMediaStreamSource(new MediaStream([audioTrack]));
        source.connect(mixer.dest);
        audioSourcesMapRef.current.set(key, source);
      } catch (err) {
        console.warn('[Meeting] Aux audio attach failed for', key, err);
      }
    },
    [ensureAudioMixer]
  );

  const detachAuxiliaryAudioFromMixer = useCallback((key: string) => {
    const prev = audioSourcesMapRef.current.get(key);
    if (prev) {
      try {
        prev.disconnect();
      } catch {}
      audioSourcesMapRef.current.delete(key);
    }
  }, []);

  // Sync refs for real-time Web Audio mic gain & noise gate
  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  const setMicVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(2, Number(vol) || 0));
    if (clamped > 0) {
      lastNonZeroMicVolumeRef.current = clamped;
      writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { micVolume: clamped });
    }
    micVolumeRef.current = clamped;
    setMicVolumeState(clamped);
    if (micVolumeGainRef.current && audioContextRef.current) {
      try {
        micVolumeGainRef.current.gain.setTargetAtTime(
          clamped,
          audioContextRef.current.currentTime,
          0.02
        );
      } catch {}
    }
  }, []);

  const setMicSensitivity = useCallback((threshold: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(Number(threshold) || 0)));
    micSensitivityRef.current = clamped;
    setMicSensitivityState(clamped);
    writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { micSensitivity: clamped });
    if (clamped >= 100 && micGateGainRef.current && audioContextRef.current) {
      try {
        micGateGainRef.current.gain.setTargetAtTime(1, audioContextRef.current.currentTime, 0.01);
      } catch {}
    }
  }, []);

  // Connect highPass -> [RNNoise AI if enabled & ready] -> compressor without breaking SFU track
  const wireMicNoiseFilterGraph = useCallback((useRnnoise: boolean) => {
    const highPass = micHighPassRef.current;
    const compressor = micCompressorRef.current;
    const rnnoise = rnnoiseNodeRef.current;
    if (!highPass || !compressor) return;

    try {
      highPass.disconnect();
    } catch {}
    if (rnnoise) {
      try {
        rnnoise.disconnect();
      } catch {}
    }

    if (useRnnoise && rnnoise) {
      try {
        highPass.connect(rnnoise);
        rnnoise.connect(compressor);
        return;
      } catch (err) {
        console.warn('[Meeting/RNNoise] Connect failed, falling back to direct voice chain:', err);
      }
    }
    highPass.connect(compressor);
  }, []);

  // Lazy-load RNNoise AudioWorklet + WASM binary once per AudioContext
  const ensureRnnoiseNode = useCallback(async (): Promise<RnnoiseWorkletNode | null> => {
    const mixer = ensureAudioMixer();
    if (!mixer) return null;
    const ctx = mixer.ctx;
    if (ctx.sampleRate !== 48000) {
      console.warn(
        '[Meeting/RNNoise] AudioContext sampleRate is not 48kHz, skipping RNNoise:',
        ctx.sampleRate
      );
      rawMicStreamRef.current?.getAudioTracks().forEach((t) => {
        try {
          t.applyConstraints({
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          }).catch(() => {});
        } catch {}
      });
      setIsAiNoiseSuppressionReady(false);
      return null;
    }
    if (!ctx.audioWorklet) {
      console.warn('[Meeting/RNNoise] AudioWorklet not supported in this browser.');
      return null;
    }
    if (rnnoiseNodeRef.current) {
      return rnnoiseNodeRef.current;
    }

    try {
      const [wasmBinary, suppressorMod] = await Promise.all([
        getRnnoiseWasmBinary(),
        import('@sapphi-red/web-noise-suppressor'),
        rnnoiseWorkletLoadedCtxRef.current.has(ctx)
          ? Promise.resolve()
          : ctx.audioWorklet.addModule(RNNOISE_WORKLET_URL).then(() => {
              rnnoiseWorkletLoadedCtxRef.current.add(ctx);
            }),
      ]);

      // Context may have been closed while awaiting async WASM fetch
      if (audioContextRef.current !== ctx || ctx.state === 'closed') {
        return null;
      }
      if (rnnoiseNodeRef.current) {
        return rnnoiseNodeRef.current;
      }

      const node = new suppressorMod.RnnoiseWorkletNode(ctx, {
        maxChannels: 1,
        wasmBinary: wasmBinary.slice(0),
      });
      (node as unknown as AudioWorkletNode).onprocessorerror = (ev: Event) => {
        console.warn('[Meeting/RNNoise] AudioWorklet processor error, bypassing RNNoise:', ev);
        if (rnnoiseNodeRef.current === node) {
          rnnoiseNodeRef.current = null;
        }
        try {
          node.disconnect();
          node.destroy();
        } catch {}
        setIsAiNoiseSuppressionReady(false);
        wireMicNoiseFilterGraph(false);
      };
      rnnoiseNodeRef.current = node;
      setIsAiNoiseSuppressionReady(true);
      return node;
    } catch (err) {
      console.warn('[Meeting/RNNoise] Failed to initialize RNNoise WASM:', err);
      setIsAiNoiseSuppressionReady(false);
      return null;
    }
  }, [ensureAudioMixer, wireMicNoiseFilterGraph]);

  // Toggle RNNoise AI noise suppression live without dropping call or renegotiating WebRTC
  const setAiNoiseSuppression = useCallback(
    async (enabled: boolean) => {
      isAiNoiseSuppressionRef.current = enabled;
      setIsAiNoiseSuppressionState(enabled);
      writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { aiNoiseSuppression: enabled });

      // Sync native browser noiseSuppression inversely so two filters never fight each other
      rawMicStreamRef.current?.getAudioTracks().forEach((t) => {
        try {
          t.applyConstraints({
            echoCancellation: true,
            noiseSuppression: !enabled,
            autoGainControl: true,
          }).catch(() => {});
        } catch {}
      });

      if (enabled && !rnnoiseNodeRef.current) {
        await ensureRnnoiseNode();
      }
      wireMicNoiseFilterGraph(isAiNoiseSuppressionRef.current);
    },
    [ensureRnnoiseNode, wireMicNoiseFilterGraph]
  );

  // Stop any active Mic Test (recording OR playback) cleanly without affecting SFU broadcast
  const stopMicTest = useCallback(() => {
    if (micTestTimerRef.current) {
      clearInterval(micTestTimerRef.current);
      micTestTimerRef.current = null;
    }
    if (micTestAutoStopTimerRef.current) {
      clearTimeout(micTestAutoStopTimerRef.current);
      micTestAutoStopTimerRef.current = null;
    }
    if (micTestRecorderRef.current) {
      const rec = micTestRecorderRef.current;
      micTestRecorderRef.current = null;
      rec.ondataavailable = null;
      rec.onstop = null;
      try {
        if (rec.state !== 'inactive') rec.stop();
      } catch {}
    }
    micTestChunksRef.current = [];
    if (micTestAudioElRef.current) {
      const el = micTestAudioElRef.current;
      micTestAudioElRef.current = null;
      try {
        el.onended = null;
        el.onerror = null;
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {}
    }
    if (micTestObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(micTestObjectUrlRef.current);
      } catch {}
      micTestObjectUrlRef.current = null;
    }
    if (micTestGainRef.current) {
      try {
        micTestGainRef.current.disconnect();
      } catch {}
      micTestGainRef.current = null;
    }

    isTestingMicRef.current = false;
    micTestStateRef.current = 'idle';
    setMicTestState('idle');
    setMicTestElapsedSec(0);

    if (isMutedRef.current && rawMicStreamRef.current) {
      rawMicStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
      setMicInputLevel(0);
    }
  }, []);

  // Build real-time Web Audio Voice Studio chain:
  // rawMicStream -> highPass (80Hz) -> [RNNoise AI] -> compressor -> micVolumeGain (0..200%)
  //   -> (live meter analyser + micProcessedDest for SFU + micTestDest for 5s test recording)
  const buildProcessedMicStream = useCallback(
    (rawStream: MediaStream, muted: boolean): MediaStream => {
      rawStream.getAudioTracks().forEach((t) => {
        t.enabled = !muted || isTestingMicRef.current;
        t.onended = () => {
          if (rawMicStreamRef.current !== rawStream || !activeRoomIdRef.current) return;
          console.warn(
            '[Meeting] Active microphone track ended unexpectedly, attempting recovery...'
          );
          void (async () => {
            try {
              const recoveredRaw = acquirePreferredMicStreamRef.current
                ? await acquirePreferredMicStreamRef.current()
                : await navigator.mediaDevices.getUserMedia({
                    audio: {
                      echoCancellation: true,
                      noiseSuppression: !isAiNoiseSuppressionRef.current,
                      autoGainControl: true,
                    },
                    video: false,
                  });
              if (!activeRoomIdRef.current) {
                recoveredRaw.getTracks().forEach((rt) => rt.stop());
                return;
              }
              const rebuild = buildProcessedMicStreamRef.current;
              const processed = rebuild
                ? rebuild(recoveredRaw, isMutedRef.current)
                : recoveredRaw;
              localAudioStreamRef.current = processed;
              const newTrack = processed.getAudioTracks()[0];
              const micTx = localTransceiversRef.current['mic-audio'];
              if (newTrack && micTx?.sender) {
                await micTx.sender.replaceTrack(newTrack).catch(() => {});
              }
              const pId = myPeerIdRef.current;
              if (pId) {
                registerAudioStreamForMixerAndMeter(pId, processed);
              }
              await refreshMediaDevicesRef.current();
            } catch (recoverErr) {
              console.warn('[Meeting] Microphone auto-recovery failed:', recoverErr);
            }
          })();
        };
      });
      const prevRaw = rawMicStreamRef.current;
      rawMicStreamRef.current = rawStream;
      if (prevRaw && prevRaw !== rawStream) {
        prevRaw.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
      }

      const mixer = ensureAudioMixer();
      if (!mixer) {
        return rawStream;
      }

      try {
        stopMicTest();
        if (rawMicSourceRef.current) {
          try {
            rawMicSourceRef.current.disconnect();
          } catch {}
        }

        const ctx = mixer.ctx;
        const source = ctx.createMediaStreamSource(rawStream);
        rawMicSourceRef.current = source;

        if (!micHighPassRef.current) {
          const hp = ctx.createBiquadFilter();
          hp.type = 'highpass';
          hp.frequency.value = 80;
          hp.Q.value = 0.7;
          micHighPassRef.current = hp;
        }
        if (!micCompressorRef.current) {
          const comp = ctx.createDynamicsCompressor();
          comp.threshold.value = -20;
          comp.knee.value = 18;
          comp.ratio.value = 3;
          comp.attack.value = 0.005;
          comp.release.value = 0.15;
          micCompressorRef.current = comp;
        }
        if (!micVolumeGainRef.current) {
          const vol = ctx.createGain();
          vol.gain.value = micVolumeRef.current;
          micVolumeGainRef.current = vol;
        }
        if (!micPreGateAnalyserRef.current) {
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.55;
          micPreGateAnalyserRef.current = analyser;
        }
        if (!micProcessedDestRef.current) {
          micProcessedDestRef.current = ctx.createMediaStreamDestination();
          micTestDestRef.current = ctx.createMediaStreamDestination();
          micCompressorRef.current.connect(micVolumeGainRef.current);
          micVolumeGainRef.current.connect(micPreGateAnalyserRef.current);
          micVolumeGainRef.current.connect(micProcessedDestRef.current);
          micVolumeGainRef.current.connect(micTestDestRef.current);
        }

        source.connect(micHighPassRef.current);
        // Immediately wire direct chain so audio starts with 0 delay, then hot-plug RNNoise as soon as WASM loads
        wireMicNoiseFilterGraph(isAiNoiseSuppressionRef.current);

        if (isAiNoiseSuppressionRef.current && !rnnoiseNodeRef.current) {
          ensureRnnoiseNode().then((node) => {
            if (node && isAiNoiseSuppressionRef.current) {
              wireMicNoiseFilterGraph(true);
            }
          });
        }

        // Start lightweight 50ms post-AI voice level meter loop
        if (micGateIntervalRef.current) {
          clearInterval(micGateIntervalRef.current);
        }
        const timeBuf = new Uint8Array(micPreGateAnalyserRef.current.fftSize);
        let lastReportedLevel = -1;
        micGateIntervalRef.current = setInterval(() => {
          const analyser = micPreGateAnalyserRef.current;
          if (!analyser) return;

          if (isMutedRef.current && micTestStateRef.current !== 'recording') {
            if (lastReportedLevel !== 0) {
              lastReportedLevel = 0;
              setMicInputLevel(0);
            }
            return;
          }

          analyser.getByteTimeDomainData(timeBuf);
          let sumSq = 0;
          for (let i = 0; i < timeBuf.length; i++) {
            const norm = (timeBuf[i] - 128) / 128;
            sumSq += norm * norm;
          }
          const rms = Math.sqrt(sumSq / timeBuf.length);
          const db = rms > 0.00001 ? 20 * Math.log10(rms) : -100;
          const level = Math.max(0, Math.min(100, Math.round(((db + 60) / 54) * 100)));

          if (Math.abs(level - lastReportedLevel) >= 2 || (level === 0 && lastReportedLevel !== 0)) {
            lastReportedLevel = level;
            setMicInputLevel(level);
          }
        }, 50);

        const processedStream = micProcessedDestRef.current.stream;
        processedStream.getAudioTracks().forEach((t) => {
          t.enabled = !muted;
        });
        return processedStream;
      } catch (err) {
        console.warn('[Meeting] Mic processor fallback to raw stream:', err);
        return rawStream;
      }
    },
    [
      ensureAudioMixer,
      stopMicTest,
      wireMicNoiseFilterGraph,
      ensureRnnoiseNode,
      registerAudioStreamForMixerAndMeter,
    ]
  );
  buildProcessedMicStreamRef.current = buildProcessedMicStream;

  // Centralize speaker sink routing across UI sound, remote voices, mic test & main AudioContext
  const applySpeakerDeviceSink = useCallback((deviceId: string) => {
    setUiSoundSinkId(deviceId);
    audioElementsRef.current.forEach((audioEl) => {
      applyAudioSinkId(audioEl, deviceId);
    });
    if (micTestAudioElRef.current) {
      applyAudioSinkId(micTestAudioElRef.current, deviceId);
    }
    const anyCtx = audioContextRef.current as
      | (AudioContext & { setSinkId?: (id: string) => Promise<void> })
      | null;
    if (anyCtx && typeof anyCtx.setSinkId === 'function') {
      anyCtx.setSinkId(deviceId || '').catch((err) => {
        console.warn(
          '[Meeting/Audio] setSinkId failed for main AudioContext:',
          deviceId || 'default',
          err
        );
      });
    }
  }, []);

  // Enumerate connected microphones, speakers & cameras (deduplicated & excluding empty unpermitted stubs)
  // Resolves saved { deviceId, label } preferences ONLY when the enumerated list is non-empty,
  // so unpermitted mount calls never wipe saved selections, and disconnected devices cleanly fall back to ''.
  const refreshMediaDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const seenMicIds = new Set<string>();
      const seenSpeakerIds = new Set<string>();
      const seenCamIds = new Set<string>();
      const mics: MediaDeviceInfo[] = [];
      const speakers: MediaDeviceInfo[] = [];
      const cams: MediaDeviceInfo[] = [];

      for (const d of devices) {
        const id = (d.deviceId || '').trim();
        if (!id) continue; // Browser returns empty deviceId before permission is granted
        if (d.kind === 'audioinput' && !seenMicIds.has(id)) {
          seenMicIds.add(id);
          mics.push(d);
        } else if (
          d.kind === 'audiooutput' &&
          id !== 'default' &&
          !seenSpeakerIds.has(id)
        ) {
          seenSpeakerIds.add(id);
          speakers.push(d);
        } else if (d.kind === 'videoinput' && !seenCamIds.has(id)) {
          seenCamIds.add(id);
          cams.push(d);
        }
      }

      audioDevicesRef.current = mics;
      audioOutputDevicesRef.current = speakers;
      videoDevicesRef.current = cams;
      setAudioDevices(mics);
      setAudioOutputDevices(speakers);
      setVideoDevices(cams);

      if (mics.length > 0) {
        const res = resolveSavedDeviceId(preferredDevicesRef.current.mic, mics);
        setSelectedAudioDeviceId(res.deviceId);
        selectedAudioDeviceIdRef.current = res.deviceId;
        if (res.matchedByLabel && res.deviceId) {
          const matchedLabel =
            mics.find((m) => m.deviceId === res.deviceId)?.label?.trim() ||
            preferredDevicesRef.current.mic.label;
          const updatedPref: SavedMediaDevicePref = {
            deviceId: res.deviceId,
            label: matchedLabel,
          };
          preferredDevicesRef.current.mic = updatedPref;
          writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { mic: updatedPref });
        }
      }

      if (speakers.length > 0) {
        const res = resolveSavedDeviceId(preferredDevicesRef.current.speaker, speakers);
        setSelectedAudioOutputDeviceId(res.deviceId);
        selectedAudioOutputDeviceIdRef.current = res.deviceId;
        applySpeakerDeviceSink(res.deviceId);
        if (res.matchedByLabel && res.deviceId) {
          const matchedLabel =
            speakers.find((s) => s.deviceId === res.deviceId)?.label?.trim() ||
            preferredDevicesRef.current.speaker.label;
          const updatedPref: SavedMediaDevicePref = {
            deviceId: res.deviceId,
            label: matchedLabel,
          };
          preferredDevicesRef.current.speaker = updatedPref;
          writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { speaker: updatedPref });
        }
      }

      if (cams.length > 0) {
        const res = resolveSavedDeviceId(preferredDevicesRef.current.camera, cams);
        setSelectedVideoDeviceId(res.deviceId);
        selectedVideoDeviceIdRef.current = res.deviceId;
        if (res.matchedByLabel && res.deviceId) {
          const matchedLabel =
            cams.find((c) => c.deviceId === res.deviceId)?.label?.trim() ||
            preferredDevicesRef.current.camera.label;
          const updatedPref: SavedMediaDevicePref = {
            deviceId: res.deviceId,
            label: matchedLabel,
          };
          preferredDevicesRef.current.camera = updatedPref;
          writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { camera: updatedPref });
        }
      }
    } catch {}
  }, [applySpeakerDeviceSink]);

  refreshMediaDevicesRef.current = refreshMediaDevices;

  // Acquire microphone strictly honoring saved { deviceId, label }, falling back to system default if disconnected
  const acquirePreferredMicStream = useCallback(async (): Promise<MediaStream> => {
    const baseAudio: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: !isAiNoiseSuppressionRef.current,
      autoGainControl: true,
    };
    const pref = preferredDevicesRef.current.mic;

    let currentMics: MediaDeviceInfo[] = [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      currentMics = devices.filter(
        (d) => d.kind === 'audioinput' && Boolean((d.deviceId || '').trim())
      );
    } catch {}

    const resolved = resolveSavedDeviceId(pref, currentMics);
    const targetId = resolved.deviceId;

    if (targetId) {
      try {
        const exactStream = await navigator.mediaDevices.getUserMedia({
          audio: { ...baseAudio, deviceId: { exact: targetId } },
          video: false,
        });
        setSelectedAudioDeviceId(targetId);
        selectedAudioDeviceIdRef.current = targetId;
        if (resolved.matchedByLabel) {
          const updatedPref: SavedMediaDevicePref = {
            deviceId: targetId,
            label:
              currentMics.find((m) => m.deviceId === targetId)?.label?.trim() || pref.label,
          };
          preferredDevicesRef.current.mic = updatedPref;
          writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { mic: updatedPref });
        }
        return exactStream;
      } catch (exactErr) {
        console.warn(
          '[Meeting] Preferred microphone unavailable, falling back to system default:',
          exactErr
        );
      }
    }

    const fallbackStream = await navigator.mediaDevices.getUserMedia({
      audio: baseAudio,
      video: false,
    });

    const savedLabelNorm = normalizeDeviceLabel(pref.label);
    if (savedLabelNorm) {
      try {
        const refreshed = await navigator.mediaDevices.enumerateDevices();
        const matched = refreshed.find(
          (d) =>
            d.kind === 'audioinput' &&
            Boolean((d.deviceId || '').trim()) &&
            normalizeDeviceLabel(d.label) === savedLabelNorm
        );
        if (matched) {
          const fallbackTrackId = fallbackStream.getAudioTracks()[0]?.getSettings()?.deviceId;
          const updatedPref: SavedMediaDevicePref = {
            deviceId: matched.deviceId,
            label: matched.label?.trim() || pref.label,
          };
          if (matched.deviceId !== fallbackTrackId) {
            try {
              const labelStream = await navigator.mediaDevices.getUserMedia({
                audio: { ...baseAudio, deviceId: { exact: matched.deviceId } },
                video: false,
              });
              fallbackStream.getTracks().forEach((t) => t.stop());
              preferredDevicesRef.current.mic = updatedPref;
              writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { mic: updatedPref });
              setSelectedAudioDeviceId(matched.deviceId);
              selectedAudioDeviceIdRef.current = matched.deviceId;
              return labelStream;
            } catch {}
          } else {
            preferredDevicesRef.current.mic = updatedPref;
            writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { mic: updatedPref });
            setSelectedAudioDeviceId(matched.deviceId);
            selectedAudioDeviceIdRef.current = matched.deviceId;
            return fallbackStream;
          }
        }
      } catch {}
    }

    // Either system default is preferred OR preferred mic is genuinely disconnected.
    // Keep preferredDevicesRef.current.mic untouched in storage so replugging restores it.
    setSelectedAudioDeviceId('');
    selectedAudioDeviceIdRef.current = '';
    return fallbackStream;
  }, []);

  acquirePreferredMicStreamRef.current = acquirePreferredMicStream;

  // Acquire camera strictly honoring saved { deviceId, label }, falling back to system default if disconnected
  const acquirePreferredCameraStream = useCallback(async (): Promise<MediaStream> => {
    const baseVideo: MediaTrackConstraints = {
      width: { ideal: 640 },
      height: { ideal: 360 },
      frameRate: { ideal: 15, max: 20 },
    };
    const pref = preferredDevicesRef.current.camera;

    let currentCams: MediaDeviceInfo[] = [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      currentCams = devices.filter(
        (d) => d.kind === 'videoinput' && Boolean((d.deviceId || '').trim())
      );
    } catch {}

    const resolved = resolveSavedDeviceId(pref, currentCams);
    const targetId = resolved.deviceId;

    if (targetId) {
      try {
        const exactStream = await navigator.mediaDevices.getUserMedia({
          video: { ...baseVideo, deviceId: { exact: targetId } },
          audio: false,
        });
        setSelectedVideoDeviceId(targetId);
        selectedVideoDeviceIdRef.current = targetId;
        if (resolved.matchedByLabel) {
          const updatedPref: SavedMediaDevicePref = {
            deviceId: targetId,
            label:
              currentCams.find((c) => c.deviceId === targetId)?.label?.trim() || pref.label,
          };
          preferredDevicesRef.current.camera = updatedPref;
          writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { camera: updatedPref });
        }
        return exactStream;
      } catch (exactErr) {
        console.warn(
          '[Meeting] Preferred camera unavailable, falling back to system default:',
          exactErr
        );
      }
    }

    const fallbackStream = await navigator.mediaDevices.getUserMedia({
      video: baseVideo,
      audio: false,
    });

    const savedLabelNorm = normalizeDeviceLabel(pref.label);
    if (savedLabelNorm) {
      try {
        const refreshed = await navigator.mediaDevices.enumerateDevices();
        const matched = refreshed.find(
          (d) =>
            d.kind === 'videoinput' &&
            Boolean((d.deviceId || '').trim()) &&
            normalizeDeviceLabel(d.label) === savedLabelNorm
        );
        if (matched) {
          const fallbackTrackId = fallbackStream.getVideoTracks()[0]?.getSettings()?.deviceId;
          const updatedPref: SavedMediaDevicePref = {
            deviceId: matched.deviceId,
            label: matched.label?.trim() || pref.label,
          };
          if (matched.deviceId !== fallbackTrackId) {
            try {
              const labelStream = await navigator.mediaDevices.getUserMedia({
                video: { ...baseVideo, deviceId: { exact: matched.deviceId } },
                audio: false,
              });
              fallbackStream.getTracks().forEach((t) => t.stop());
              preferredDevicesRef.current.camera = updatedPref;
              writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { camera: updatedPref });
              setSelectedVideoDeviceId(matched.deviceId);
              selectedVideoDeviceIdRef.current = matched.deviceId;
              return labelStream;
            } catch {}
          } else {
            preferredDevicesRef.current.camera = updatedPref;
            writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { camera: updatedPref });
            setSelectedVideoDeviceId(matched.deviceId);
            selectedVideoDeviceIdRef.current = matched.deviceId;
            return fallbackStream;
          }
        }
      } catch {}
    }

    setSelectedVideoDeviceId('');
    selectedVideoDeviceIdRef.current = '';
    return fallbackStream;
  }, []);

  // 5-second Record -> Playback Mic Test (like Google Meet / Zoom / Teams):
  // Speakers stay completely silent while recording so browser AEC NEVER cancels your own voice,
  // then plays back the exact post-RNNoise + post-Volume voice that other participants hear!
  const toggleMicTest = useCallback(async () => {
    // 1. If currently playing back, stop playback
    if (micTestStateRef.current === 'playing') {
      stopMicTest();
      return;
    }

    // 2. If currently recording, stop early and immediately play back
    if (micTestStateRef.current === 'recording') {
      if (micTestAutoStopTimerRef.current) {
        clearTimeout(micTestAutoStopTimerRef.current);
        micTestAutoStopTimerRef.current = null;
      }
      if (micTestTimerRef.current) {
        clearInterval(micTestTimerRef.current);
        micTestTimerRef.current = null;
      }
      if (micTestRecorderRef.current && micTestRecorderRef.current.state !== 'inactive') {
        try {
          micTestRecorderRef.current.stop();
        } catch {
          stopMicTest();
        }
      } else {
        stopMicTest();
      }
      return;
    }

    // 3. Start a new 5-second silent recording of the processed voice chain
    const mixer = ensureAudioMixer();
    if (!mixer) return;
    if (mixer.ctx.state === 'suspended') {
      await mixer.ctx.resume().catch(() => {});
    }

    // If user joined listen-only OR hardware mic track ended, request a fresh mic stream now
    const hasLiveRawMic = Boolean(
      rawMicStreamRef.current &&
        rawMicStreamRef.current.getAudioTracks().some((t) => t.readyState === 'live')
    );
    if (!hasLiveRawMic) {
      try {
        const raw = await acquirePreferredMicStream();
        const processed = buildProcessedMicStream(raw, isMutedRef.current);
        localAudioStreamRef.current = processed;
        setHasMicPermission(true);
        const pId = myPeerIdRef.current;
        if (pId) {
          registerAudioStreamForMixerAndMeter(pId, processed);
        }
        refreshMediaDevices();
      } catch (err) {
        console.warn('[Meeting] Mic test permission denied:', err);
        sahoToast.error(
          'Không truy cập được micro',
          'Hãy kiểm tra quyền micro hoặc thiết bị đầu vào đang kết nối.'
        );
        return;
      }
    }

    // Ensure RNNoise is fully ready before starting the test recording if AI NS is enabled
    if (isAiNoiseSuppressionRef.current && !rnnoiseNodeRef.current) {
      const node = await ensureRnnoiseNode();
      if (node && isAiNoiseSuppressionRef.current) {
        wireMicNoiseFilterGraph(true);
      }
    }

    // Fall back to raw mic stream if AudioContext is still not running (prevents recording pure silence)
    const recordStream =
      mixer.ctx.state === 'running' && micTestDestRef.current
        ? micTestDestRef.current.stream
        : rawMicStreamRef.current;
    if (!recordStream) return;

    // Enable raw mic capture privately while keeping SFU broadcast strictly synced to `isMuted`
    rawMicStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = true;
    });
    localAudioStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !isMutedRef.current;
    });

    try {
      const mimeType =
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';

      const recorder = mimeType
        ? new MediaRecorder(recordStream, { mimeType, audioBitsPerSecond: 96_000 })
        : new MediaRecorder(recordStream);

      micTestChunksRef.current = [];
      micTestRecorderRef.current = recorder;
      isTestingMicRef.current = true;
      micTestStateRef.current = 'recording';
      setMicTestState('recording');
      setMicTestElapsedSec(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          micTestChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        if (micTestTimerRef.current) {
          clearInterval(micTestTimerRef.current);
          micTestTimerRef.current = null;
        }
        if (micTestAutoStopTimerRef.current) {
          clearTimeout(micTestAutoStopTimerRef.current);
          micTestAutoStopTimerRef.current = null;
        }
        micTestRecorderRef.current = null;

        // Re-mute raw hardware mic immediately before playback if user is muted in the room
        if (isMutedRef.current && rawMicStreamRef.current) {
          rawMicStreamRef.current.getAudioTracks().forEach((t) => {
            t.enabled = false;
          });
          setMicInputLevel(0);
        }

        const chunks = micTestChunksRef.current;
        micTestChunksRef.current = [];
        if (chunks.length === 0) {
          stopMicTest();
          return;
        }

        const blob = new Blob(chunks, { type: mimeType || 'audio/webm' });
        const url = URL.createObjectURL(blob);
        if (micTestObjectUrlRef.current) {
          try {
            URL.revokeObjectURL(micTestObjectUrlRef.current);
          } catch {}
        }
        micTestObjectUrlRef.current = url;

        const audioEl = new Audio(url);
        audioEl.volume = 1;
        micTestAudioElRef.current = audioEl;
        micTestStateRef.current = 'playing';
        setMicTestState('playing');

        audioEl.onended = () => {
          stopMicTest();
        };
        audioEl.onerror = () => {
          if (micTestAudioElRef.current !== audioEl) return;
          console.warn('[Meeting] Mic test audio element error');
          sahoToast.error(
            'Không phát lại được bản thu test mic',
            'Hãy kiểm tra lại thiết bị loa đang chọn hoặc cài đặt âm thanh hệ thống.'
          );
          stopMicTest();
        };
        void (async () => {
          await applyAudioSinkIdAsync(audioEl, selectedAudioOutputDeviceIdRef.current);
          if (micTestAudioElRef.current !== audioEl) return;
          try {
            await audioEl.play();
          } catch (playErr) {
            console.warn('[Meeting] Mic test playback failed:', playErr);
            sahoToast.error(
              'Không phát lại được bản thu test mic',
              'Trình duyệt hoặc thiết bị âm thanh đang chặn phát lại.'
            );
            stopMicTest();
          }
        })();
      };

      recorder.start(150);
      const startedAt = Date.now();
      micTestTimerRef.current = setInterval(() => {
        const sec = Math.min(MIC_TEST_MAX_SEC, Math.floor((Date.now() - startedAt) / 1000));
        setMicTestElapsedSec(sec);
      }, 250);

      micTestAutoStopTimerRef.current = setTimeout(() => {
        if (micTestRecorderRef.current && micTestRecorderRef.current.state !== 'inactive') {
          try {
            micTestRecorderRef.current.stop();
          } catch {
            stopMicTest();
          }
        }
      }, MIC_TEST_MAX_SEC * 1000);
    } catch (err) {
      console.warn('[Meeting] Mic test MediaRecorder failed:', err);
      stopMicTest();
    }
  }, [
    stopMicTest,
    ensureAudioMixer,
    acquirePreferredMicStream,
    buildProcessedMicStream,
    registerAudioStreamForMixerAndMeter,
    refreshMediaDevices,
    ensureRnnoiseNode,
    wireMicNoiseFilterGraph,
  ]);

  useEffect(() => {
    setUiSoundSinkId(selectedAudioOutputDeviceId);
  }, [selectedAudioOutputDeviceId]);

  useEffect(() => {
    refreshMediaDevices();
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) return;
    const onDeviceChange = () => {
      resetUiSoundContext();
      refreshMediaDevices();
    };
    navigator.mediaDevices.addEventListener('devicechange', onDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', onDeviceChange);
    };
  }, [refreshMediaDevices]);

  // Sync speaker mute, per-peer local mute, and per-peer volume across all remote <audio> elements
  // (including dedicated `${peerId}::screen-audio` elements for shared tab/app sound)
  useEffect(() => {
    peerVolumesRef.current = peerVolumes;
    locallyMutedPeersRef.current = locallyMutedPeers;
    audioElementsRef.current.forEach((el, elKey) => {
      const ownerPeerId = elKey.split('::')[0];
      const vol = peerVolumes[ownerPeerId] !== undefined ? peerVolumes[ownerPeerId] : 1;
      const peerMuted = Boolean(locallyMutedPeers[ownerPeerId]) || vol <= 0.001;
      el.muted = isSpeakerMuted || peerMuted;
      el.volume = Math.max(0, Math.min(1, vol));
    });
  }, [isSpeakerMuted, peerVolumes, locallyMutedPeers]);

  // Play chime + show polite toast whenever another participant raises hand
  useEffect(() => {
    if (!activeRoom || !myPeerId) {
      prevHandRaisedPeersRef.current = new Set();
      handRaiseInitializedForRoomRef.current = null;
      return;
    }

    const participants = Object.values(activeRoom.participants || {});
    const currentlyRaised = new Set<string>();
    participants.forEach((p) => {
      if (p?.peerId && p.isHandRaised) {
        currentlyRaised.add(p.peerId);
      }
    });

    // Skip chime on initial room snapshot so joining an active room doesn't chime for existing hands
    if (handRaiseInitializedForRoomRef.current !== activeRoom.id) {
      handRaiseInitializedForRoomRef.current = activeRoom.id;
      prevHandRaisedPeersRef.current = currentlyRaised;
      return;
    }

    let shouldPlayChime = false;
    participants.forEach((p) => {
      if (!p?.peerId || !p.isHandRaised) return;
      // Skip self here because toggleHandRaise() already plays the sound immediately on click
      if (p.peerId === myPeerId) return;
      if (!prevHandRaisedPeersRef.current.has(p.peerId)) {
        shouldPlayChime = true;
      }
    });

    if (shouldPlayChime && !isSpeakerMuted) {
      playHandRaiseChime();
    }

    prevHandRaisedPeersRef.current = currentlyRaised;
  }, [activeRoom, myPeerId, isSpeakerMuted]);

  // Play Discord-inspired join/leave sound effects when other teammates enter or leave your active room
  useEffect(() => {
    if (!activeRoom || !myPeerId) {
      prevParticipantAccountsRef.current = new Set();
      presenceSoundInitializedForRoomRef.current = null;
      return;
    }

    const myAccLower = (currentUser?.account || '').trim().toLowerCase();
    const currentAccounts = new Set<string>();
    Object.values(activeRoom.participants || {}).forEach((p) => {
      if (!p?.account) return;
      const acc = p.account.trim().toLowerCase();
      if (acc && acc !== myAccLower) {
        currentAccounts.add(acc);
      }
    });

    // Skip on initial snapshot for this room (self-join sound already plays in joinRoom)
    if (presenceSoundInitializedForRoomRef.current !== activeRoom.id) {
      presenceSoundInitializedForRoomRef.current = activeRoom.id;
      prevParticipantAccountsRef.current = currentAccounts;
      return;
    }

    let someoneJoined = false;
    let someoneLeft = false;

    currentAccounts.forEach((acc) => {
      if (!prevParticipantAccountsRef.current.has(acc)) {
        someoneJoined = true;
      }
    });
    prevParticipantAccountsRef.current.forEach((acc) => {
      if (!currentAccounts.has(acc)) {
        someoneLeft = true;
      }
    });

    if (!isSpeakerMuted) {
      if (someoneJoined) {
        playMeetingJoinSound();
      } else if (someoneLeft) {
        playMeetingLeaveSound();
      }
    }

    prevParticipantAccountsRef.current = currentAccounts;
  }, [activeRoom, myPeerId, currentUser?.account, isSpeakerMuted]);

  // Listen for remote Host Mute command directed at self
  useEffect(() => {
    if (!activeRoom || !myPeerId) return;
    const me = activeRoom.participants?.[myPeerId];
    if (!me?.muteCommandAt || me.muteCommandAt <= lastHandledMuteCmdRef.current) return;
    lastHandledMuteCmdRef.current = me.muteCommandAt;

    if (rawMicStreamRef.current) {
      rawMicStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
    }
    if (localAudioStreamRef.current) {
      localAudioStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
    }
    setIsMuted(true);
    update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${activeRoom.id}/participants/${myPeerId}`), {
      isMuted: true,
    }).catch(() => {});
  }, [activeRoom, myPeerId]);

  const setPeerVolume = useCallback((peerId: string, volume: number) => {
    const clamped = Math.max(0, Math.min(1, Number(volume) || 0));
    setPeerVolumes((prev) => ({ ...prev, [peerId]: clamped }));
    if (clamped > 0.01) {
      setLocallyMutedPeers((prev) => (prev[peerId] ? { ...prev, [peerId]: false } : prev));
    }
  }, []);

  const toggleLocalMutePeer = useCallback((peerId: string) => {
    setLocallyMutedPeers((prev) => ({ ...prev, [peerId]: !prev[peerId] }));
  }, []);

  const muteRemoteParticipant = useCallback(
    async (targetPeerId: string) => {
      const rId = activeRoomIdRef.current;
      if (!rId || !currentUser || !targetPeerId) return;
      await update(
        ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${targetPeerId}`),
        {
          muteCommandAt: Date.now(),
          muteCommandBy: currentUser.name || currentUser.account,
        }
      );
    },
    [currentUser]
  );

  const unlockAudioPlayback = useCallback(async () => {
    const sessionSeq = roomSessionSeqRef.current;
    if (!activeRoomIdRef.current) return;
    if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
      await audioContextRef.current.resume().catch(() => {});
    }
    if (sharedUiSoundCtx && sharedUiSoundCtx.state === 'suspended') {
      await sharedUiSoundCtx.resume().catch(() => {});
    }
    if (!activeRoomIdRef.current || roomSessionSeqRef.current !== sessionSeq) return;
    let stillBlocked = false;
    const entries = Array.from(audioElementsRef.current.values());
    for (const el of entries) {
      if (!activeRoomIdRef.current || roomSessionSeqRef.current !== sessionSeq) break;
      if (el.srcObject && el.paused) {
        await applyAudioSinkIdAsync(el, selectedAudioOutputDeviceIdRef.current);
        if (!activeRoomIdRef.current || roomSessionSeqRef.current !== sessionSeq || !el.srcObject) {
          break;
        }
        try {
          await el.play();
          if (!activeRoomIdRef.current || roomSessionSeqRef.current !== sessionSeq) {
            try {
              el.pause();
              el.muted = true;
              el.srcObject = null;
            } catch {}
            break;
          }
        } catch (err) {
          console.warn('[Meeting/Audio] Unlock remote audio play failed:', err);
          if (el.paused) {
            stillBlocked = true;
          }
        }
      }
    }
    if (activeRoomIdRef.current && roomSessionSeqRef.current === sessionSeq && !stillBlocked) {
      setAudioPlaybackBlocked(false);
    }
  }, []);

  // Automatically unlock autoplay-blocked remote audio & suspended AudioContext on any user gesture inside a call
  useEffect(() => {
    if (!activeRoomId || typeof window === 'undefined') return;
    const handleUserGesture = () => {
      const hasPausedRemote = Array.from(audioElementsRef.current.values()).some(
        (el) => Boolean(el.srcObject && el.paused)
      );
      const isMainCtxSuspended = audioContextRef.current?.state === 'suspended';
      const isUiCtxSuspended = sharedUiSoundCtx?.state === 'suspended';
      if (
        audioPlaybackBlockedRef.current ||
        hasPausedRemote ||
        isMainCtxSuspended ||
        isUiCtxSuspended
      ) {
        void unlockAudioPlayback();
      }
    };
    window.addEventListener('pointerdown', handleUserGesture, { capture: true, passive: true });
    window.addEventListener('keydown', handleUserGesture, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUserGesture, { capture: true });
      window.removeEventListener('keydown', handleUserGesture, { capture: true });
    };
  }, [activeRoomId, unlockAudioPlayback]);

  const attachRemoteAudioElement = useCallback(
    (elementKey: string, stream: MediaStream, expectedSessionSeq?: number) => {
      if (typeof document === 'undefined') return;
      const sessionSeq = expectedSessionSeq ?? roomSessionSeqRef.current;
      if (!activeRoomIdRef.current || roomSessionSeqRef.current !== sessionSeq) {
        stream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {}
        });
        return;
      }
      let audioEl = audioElementsRef.current.get(elementKey);
      if (!audioEl) {
        audioEl = document.createElement('audio');
        audioEl.autoplay = true;
        audioEl.setAttribute('playsinline', 'true');
        audioElementsRef.current.set(elementKey, audioEl);
      }
      const ownerPeerId = elementKey.split('::')[0];
      const vol =
        peerVolumesRef.current[ownerPeerId] !== undefined
          ? peerVolumesRef.current[ownerPeerId]
          : 1;
      const peerMuted = Boolean(locallyMutedPeersRef.current[ownerPeerId]) || vol <= 0.001;
      audioEl.muted = isSpeakerMuted || peerMuted;
      audioEl.volume = Math.max(0, Math.min(1, vol));
      audioEl.srcObject = stream;
      const currentEl = audioEl;
      const isStale = () =>
        !activeRoomIdRef.current ||
        roomSessionSeqRef.current !== sessionSeq ||
        audioElementsRef.current.get(elementKey) !== currentEl ||
        currentEl.srcObject !== stream;
      void (async () => {
        await applyAudioSinkIdAsync(currentEl, selectedAudioOutputDeviceIdRef.current);
        if (isStale()) {
          if (
            !activeRoomIdRef.current ||
            roomSessionSeqRef.current !== sessionSeq ||
            audioElementsRef.current.get(elementKey) !== currentEl
          ) {
            try {
              currentEl.pause();
              currentEl.muted = true;
              currentEl.srcObject = null;
            } catch {}
          }
          return;
        }
        try {
          await currentEl.play();
          if (isStale()) {
            if (
              !activeRoomIdRef.current ||
              roomSessionSeqRef.current !== sessionSeq ||
              audioElementsRef.current.get(elementKey) !== currentEl
            ) {
              try {
                currentEl.pause();
                currentEl.muted = true;
                currentEl.srcObject = null;
              } catch {}
            }
            return;
          }
          const anyStillPaused = Array.from(audioElementsRef.current.values()).some(
            (el) => Boolean(el.srcObject && el.paused)
          );
          if (!anyStillPaused) {
            setAudioPlaybackBlocked(false);
          }
        } catch (err) {
          console.warn('[Meeting] Remote audio play blocked/failed:', err);
          if (
            activeRoomIdRef.current &&
            roomSessionSeqRef.current === sessionSeq &&
            audioElementsRef.current.get(elementKey) === currentEl
          ) {
            setAudioPlaybackBlocked(true);
          }
        }
      })();
    },
    [isSpeakerMuted]
  );

  const syncLocalTracksToFirebase = useCallback(() => {
    const rId = activeRoomIdRef.current;
    const pId = myPeerIdRef.current;
    if (!rId || !pId) return;
    const tracksCopy = { ...localTracksMetaRef.current };
    update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
      sessionId: pubSessionIdRef.current || null,
      tracks: Object.keys(tracksCopy).length > 0 ? tracksCopy : null,
      lastHeartbeat: Date.now(),
    }).catch(() => {});
  }, []);

  const getCachedIceServers = useCallback(async (): Promise<RTCIceServer[]> => {
    if (iceServersRef.current.length > 0) return iceServersRef.current;
    const servers = await fetchIceServers();
    iceServersRef.current = servers;
    return servers;
  }, []);

  // Lazy-create or recreate the dedicated Publish PeerConnection (sessionId created atomically via init-and-add-tracks)
  const ensurePublishPc = useCallback(
    async (
      forceRecreate = false,
      expectedSessionSeq?: number
    ): Promise<{ pc: RTCPeerConnection; existingSessionId: string | null } | null> => {
      const sessionSeq = expectedSessionSeq ?? roomSessionSeqRef.current;
      if (!activeRoomIdRef.current || roomSessionSeqRef.current !== sessionSeq) {
        return null;
      }

      const existingPc = pubPcRef.current;
      const existingSessionId = pubSessionIdRef.current;
      const isHealthy =
        !forceRecreate &&
        existingPc &&
        existingPc.connectionState !== 'closed' &&
        existingPc.connectionState !== 'failed' &&
        existingPc.iceConnectionState !== 'failed';

      if (isHealthy) {
        return { pc: existingPc, existingSessionId };
      }

      if (existingPc) {
        disposePeerConnection(existingPc);
      }
      pubPcRef.current = null;
      pubSessionIdRef.current = null;
      pubExtmapRef.current.clear();
      localTransceiversRef.current = {};
      localTracksMetaRef.current = {};

      const iceServers = await getCachedIceServers();
      if (!activeRoomIdRef.current || roomSessionSeqRef.current !== sessionSeq) {
        return null;
      }

      const pc = new RTCPeerConnection({
        iceServers,
        bundlePolicy: 'max-bundle',
      });
      activePeerConnectionsRef.current.add(pc);
      pc.oniceconnectionstatechange = () => {
        if (
          !activeRoomIdRef.current ||
          roomSessionSeqRef.current !== sessionSeq ||
          pubPcRef.current !== pc
        ) {
          return;
        }
        const state = pc.iceConnectionState;
        if (state === 'connected' || state === 'completed') {
          setConnectionState('connected');
        } else if (state === 'disconnected') {
          setConnectionState('reconnecting');
        } else if (state === 'failed') {
          console.warn('[Meeting/SFU] Publish ICE failed — scheduling reconnect...');
          disposePeerConnection(pc);
          pubPcRef.current = null;
          pubSessionIdRef.current = null;
          localTracksMetaRef.current = {};
          localTransceiversRef.current = {};
          pubExtmapRef.current.clear();
          isPublishingInitialRef.current = false;
          setConnectionState('reconnecting');
          if (pubRetryTimerRef.current) clearTimeout(pubRetryTimerRef.current);
          pubRetryTimerRef.current = setTimeout(() => {
            pubRetryTimerRef.current = null;
            if (
              activeRoomIdRef.current &&
              hasRemotePeersRef.current &&
              roomSessionSeqRef.current === sessionSeq
            ) {
              setPubRetryNonce((n) => n + 1);
            }
          }, 1200);
        }
      };

      pubPcRef.current = pc;
      return { pc, existingSessionId: null };
    },
    [getCachedIceServers, disposePeerConnection]
  );

  // Create a brand-new Subscribe RTCPeerConnection bound to its own isolated midMap
  // so seamless swaps (e.g. when a peer starts Screen Share / Camera) never collide with the old PC.
  const createSubscribePcInstance = useCallback(
    async (
      midMap: Map<string, { peerId: string; trackName: string; kind: MeetingPublishedTrack['kind'] }>,
      expectedSessionSeq: number
    ): Promise<RTCPeerConnection | null> => {
      const iceServers = await getCachedIceServers();
      if (!activeRoomIdRef.current || roomSessionSeqRef.current !== expectedSessionSeq) {
        return null;
      }

      const subPc = new RTCPeerConnection({
        iceServers,
        bundlePolicy: 'max-bundle',
      });
      activePeerConnectionsRef.current.add(subPc);

      subPc.ontrack = (event) => {
        if (
          !activeRoomIdRef.current ||
          roomSessionSeqRef.current !== expectedSessionSeq ||
          subPcRef.current !== subPc
        ) {
          try {
            event.track.stop();
          } catch {}
          return;
        }
        const mid = event.transceiver?.mid ? String(event.transceiver.mid) : '';
        const meta = mid ? midMap.get(mid) : undefined;
        if (!meta) return;

        const existing = remoteMediaRef.current[meta.peerId] || {
          peerId: meta.peerId,
          audioStream: null,
          screenStream: null,
          cameraStream: null,
        };

        if (meta.kind === 'audio') {
          // Dedicated 1-track MediaStream for remote mic voice
          const audioStream = new MediaStream([event.track]);
          existing.audioStream = audioStream;
          attachRemoteAudioElement(meta.peerId, audioStream, expectedSessionSeq);
          registerAudioStreamForMixerAndMeter(meta.peerId, audioStream);
        } else if (meta.kind === 'screen-audio') {
          // Dedicated 1-track <audio> element + dedicated Web Audio mixer node so Chromium's
          // single-track-per-MediaStreamAudioSourceNode rule NEVER drops shared tab/app audio!
          const screenAudioStream = new MediaStream([event.track]);
          attachRemoteAudioElement(
            `${meta.peerId}::screen-audio`,
            screenAudioStream,
            expectedSessionSeq
          );
          attachAuxiliaryAudioToMixer(`remote-screen-audio::${meta.peerId}`, event.track);
        } else if (meta.kind === 'screen-video') {
          existing.screenStream = new MediaStream([event.track]);
        } else if (meta.kind === 'camera-video') {
          existing.cameraStream = new MediaStream([event.track]);
        }

        remoteMediaRef.current[meta.peerId] = { ...existing };
        setRemoteMediaMap({ ...remoteMediaRef.current });

        event.track.onended = () => {
          // Ignore track end events coming from a superseded / closed PeerConnection or past room session
          if (
            !activeRoomIdRef.current ||
            roomSessionSeqRef.current !== expectedSessionSeq ||
            subPcRef.current !== subPc
          ) {
            return;
          }
          const cur = remoteMediaRef.current[meta.peerId];
          if (!cur) return;
          if (meta.kind === 'screen-video') {
            const curTrackId = cur.screenStream?.getVideoTracks()[0]?.id;
            if (!curTrackId || curTrackId === event.track.id) {
              cur.screenStream = null;
            }
          }
          if (meta.kind === 'camera-video') {
            const curTrackId = cur.cameraStream?.getVideoTracks()[0]?.id;
            if (!curTrackId || curTrackId === event.track.id) {
              cur.cameraStream = null;
            }
          }
          if (meta.kind === 'screen-audio') {
            detachAuxiliaryAudioFromMixer(`remote-screen-audio::${meta.peerId}`);
            const screenEl = audioElementsRef.current.get(`${meta.peerId}::screen-audio`);
            if (screenEl) {
              try {
                screenEl.pause();
                screenEl.muted = true;
                screenEl.srcObject = null;
              } catch {}
              audioElementsRef.current.delete(`${meta.peerId}::screen-audio`);
            }
          }
          if (meta.kind === 'audio') {
            const curAudioTrackId = cur.audioStream?.getAudioTracks()[0]?.id;
            if (!curAudioTrackId || curAudioTrackId === event.track.id) {
              cur.audioStream = null;
              const prevSource = audioSourcesMapRef.current.get(meta.peerId);
              if (prevSource) {
                try {
                  prevSource.disconnect();
                } catch {}
                audioSourcesMapRef.current.delete(meta.peerId);
              }
              analyserMapRef.current.delete(meta.peerId);
              const micEl = audioElementsRef.current.get(meta.peerId);
              if (micEl) {
                try {
                  micEl.pause();
                  micEl.muted = true;
                  micEl.srcObject = null;
                } catch {}
                audioElementsRef.current.delete(meta.peerId);
              }
            }
          }
          remoteMediaRef.current[meta.peerId] = { ...cur };
          setRemoteMediaMap({ ...remoteMediaRef.current });
        };
      };

      subPc.oniceconnectionstatechange = () => {
        const state = subPc.iceConnectionState;
        if (state === 'failed') {
          if (
            activeRoomIdRef.current &&
            roomSessionSeqRef.current === expectedSessionSeq &&
            subPcRef.current === subPc
          ) {
            console.warn('[Meeting/SFU] Subscribe ICE failed — scheduling reconnect...');
            disposePeerConnection(subPc);
            subPcRef.current = null;
            subSessionIdRef.current = null;
            subscribedTrackKeysRef.current.clear();
            midToRemoteMetaRef.current.clear();
            subExtmapRef.current.clear();
            if (subRetryTimerRef.current) clearTimeout(subRetryTimerRef.current);
            subRetryTimerRef.current = setTimeout(() => {
              subRetryTimerRef.current = null;
              if (activeRoomIdRef.current && roomSessionSeqRef.current === expectedSessionSeq) {
                setSubRetryNonce((n) => n + 1);
              }
            }, 1200);
          }
        }
      };

      return subPc;
    },
    [
      getCachedIceServers,
      disposePeerConnection,
      attachRemoteAudioElement,
      registerAudioStreamForMixerAndMeter,
      attachAuxiliaryAudioToMixer,
      detachAuxiliaryAudioFromMixer,
    ]
  );

  // Publish one or more local MediaStreamTracks to Cloudflare SFU (dedicated Publish PC).
  // Uses combined `init-and-add-tracks` on first publish (1 Vercel request instead of 2)
  // and automatically skips uploading when nobody else is in the room (0 bytes/sec idle cost).
  const publishLocalTracks = useCallback(
    async (
      items: Array<{
        track: MediaStreamTrack;
        trackName: string;
        kind: MeetingPublishedTrack['kind'];
        maxBitrate?: number;
      }>
    ) => {
      const sessionSeq = roomSessionSeqRef.current;
      await enqueuePubOp(async () => {
        const isPubStale = () =>
          !activeRoomIdRef.current ||
          !myPeerIdRef.current ||
          roomSessionSeqRef.current !== sessionSeq;

        if (isPubStale() || items.length === 0) return;
        if (!hasRemotePeersRef.current) return;

        const doPublish = async (forceFresh: boolean) => {
          const ensured = await ensurePublishPc(forceFresh, sessionSeq);
          if (!ensured || isPubStale()) {
            if (ensured) {
              disposePeerConnection(ensured.pc);
              if (pubPcRef.current === ensured.pc) {
                pubPcRef.current = null;
                pubSessionIdRef.current = null;
              }
            }
            return;
          }
          const { pc, existingSessionId } = ensured;
          const isNewSession = !existingSessionId;

          const added: Array<{
            tx: RTCRtpTransceiver;
            trackName: string;
            kind: MeetingPublishedTrack['kind'];
            maxBitrate?: number;
          }> = [];

          for (const item of items) {
            const tx = pc.addTransceiver(item.track, { direction: 'sendonly' });
            added.push({
              tx,
              trackName: item.trackName,
              kind: item.kind,
              maxBitrate: item.maxBitrate,
            });
          }

          const offer = await pc.createOffer();
          if (isPubStale()) {
            disposePeerConnection(pc);
            if (pubPcRef.current === pc) {
              pubPcRef.current = null;
              pubSessionIdRef.current = null;
            }
            return;
          }
          const safeOfferSdp = sanitizeSdpExtmaps(offer.sdp || '', pubExtmapRef.current);
          await pc.setLocalDescription({ type: offer.type, sdp: safeOfferSdp });
          if (isPubStale()) {
            disposePeerConnection(pc);
            if (pubPcRef.current === pc) {
              pubPcRef.current = null;
              pubSessionIdRef.current = null;
            }
            return;
          }

          const tracksPayload = added.map((a) => ({
            location: 'local',
            mid: a.tx.mid,
            trackName: a.trackName,
          }));

          try {
            const res = await callSfuApi(
              isNewSession
                ? {
                    action: 'init-and-add-tracks',
                    sessionDescription: {
                      type: offer.type,
                      sdp: safeOfferSdp,
                    },
                    tracks: tracksPayload,
                  }
                : {
                    action: 'add-tracks',
                    sessionId: existingSessionId,
                    sessionDescription: {
                      type: offer.type,
                      sdp: safeOfferSdp,
                    },
                    tracks: tracksPayload,
                  }
            );

            if (isPubStale()) {
              if (isNewSession && res?.sessionId) {
                const staleMids = tracksPayload
                  .map((t) => t.mid)
                  .filter((m): m is string => Boolean(m))
                  .map((mid) => ({ mid }));
                if (staleMids.length > 0) {
                  callSfuApi({
                    action: 'close-tracks',
                    sessionId: String(res.sessionId),
                    tracks: staleMids,
                    force: true,
                  }).catch(() => {});
                }
              }
              disposePeerConnection(pc);
              if (pubPcRef.current === pc) {
                pubPcRef.current = null;
                pubSessionIdRef.current = null;
              }
              return;
            }

            if (isNewSession && res?.sessionId) {
              pubSessionIdRef.current = String(res.sessionId);
            }

            if (res?.sessionDescription?.sdp) {
              const safeAnswerSdp = sanitizeSdpExtmaps(
                res.sessionDescription.sdp,
                pubExtmapRef.current
              );
              await pc.setRemoteDescription(
                new RTCSessionDescription({
                  type: res.sessionDescription.type,
                  sdp: safeAnswerSdp,
                })
              );
              if (isPubStale()) {
                disposePeerConnection(pc);
                if (pubPcRef.current === pc) {
                  pubPcRef.current = null;
                  pubSessionIdRef.current = null;
                }
                return;
              }
            }

            // Apply bitrate caps for bandwidth efficiency (protecting the 1,000 GB free allowance)
            for (const a of added) {
              localTransceiversRef.current[a.trackName] = a.tx;
              localTracksMetaRef.current[a.trackName] = {
                trackName: a.trackName,
                kind: a.kind,
                mid: a.tx.mid || undefined,
              };
              if (a.maxBitrate && a.tx.sender) {
                try {
                  const params = a.tx.sender.getParameters();
                  if (!params.encodings || params.encodings.length === 0) {
                    params.encodings = [{}];
                  }
                  params.encodings[0].maxBitrate = a.maxBitrate;
                  await a.tx.sender.setParameters(params);
                } catch {}
              }
            }

            syncLocalTracksToFirebase();
          } catch (err) {
            if (isPubStale()) {
              disposePeerConnection(pc);
              if (pubPcRef.current === pc) {
                pubPcRef.current = null;
                pubSessionIdRef.current = null;
              }
              return;
            }
            // If our publish session timed out on Cloudflare (HTTP 410), recreate and retry once
            if (!isNewSession && isSfuSessionGoneError(err)) {
              await doPublish(true);
              return;
            }
            throw err;
          }
        };

        await doPublish(false);
      });
    },
    [enqueuePubOp, ensurePublishPc, disposePeerConnection, syncLocalTracksToFirebase]
  );

  // Unpublish local tracks cleanly from Cloudflare SFU (using force: true avoids extra SDP churn)
  const unpublishLocalTracks = useCallback(
    async (trackNames: string[]) => {
      await enqueuePubOp(async () => {
        const pc = pubPcRef.current;
        const sessionId = pubSessionIdRef.current;
        if (!pc || !sessionId || trackNames.length === 0) return;

        const midsToClose: Array<{ mid: string }> = [];
        for (const name of trackNames) {
          const tx = localTransceiversRef.current[name];
          if (tx) {
            if (tx.mid) midsToClose.push({ mid: tx.mid });
            try {
              tx.direction = 'inactive';
              tx.sender.track?.stop();
            } catch {}
            delete localTransceiversRef.current[name];
          }
          delete localTracksMetaRef.current[name];
        }

        if (midsToClose.length > 0) {
          try {
            await callSfuApi({
              action: 'close-tracks',
              sessionId,
              tracks: midsToClose,
              force: true,
            });
          } catch (err) {
            console.warn('[Meeting/SFU] close-tracks warning:', err);
          }
        }

        syncLocalTracksToFirebase();
      });
    },
    [enqueuePubOp, syncLocalTracksToFirebase]
  );

  // Suspend Cloudflare SFU media transmission when sitting alone in a room (0 bytes/sec wasted)
  const suspendIdleSfuTransmission = useCallback(() => {
    const pubSid = pubSessionIdRef.current;
    const midsToClose = Object.values(localTransceiversRef.current)
      .map((tx) => tx?.mid)
      .filter((m): m is string => Boolean(m))
      .map((mid) => ({ mid }));

    if (pubSid && midsToClose.length > 0) {
      callSfuApi({
        action: 'close-tracks',
        sessionId: pubSid,
        tracks: midsToClose,
        force: true,
      }).catch(() => {});
    }

    if (pubPcRef.current) {
      disposePeerConnection(pubPcRef.current);
      pubPcRef.current = null;
    }
    if (subPcRef.current) {
      disposePeerConnection(subPcRef.current);
      subPcRef.current = null;
    }

    pubSessionIdRef.current = null;
    subSessionIdRef.current = null;
    isPublishingInitialRef.current = false;
    if (subBatchTimerRef.current) {
      clearTimeout(subBatchTimerRef.current);
      subBatchTimerRef.current = null;
    }
    pendingSubItemsRef.current = [];
    pubExtmapRef.current.clear();
    subExtmapRef.current.clear();
    localTransceiversRef.current = {};
    localTracksMetaRef.current = {};
    subscribedTrackKeysRef.current.clear();
    midToRemoteMetaRef.current.clear();

    const rId = activeRoomIdRef.current;
    const pId = myPeerIdRef.current;
    if (rId && pId) {
      update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
        sessionId: '',
        tracks: null,
      }).catch(() => {});
    }
  }, [disposePeerConnection]);

  // Auto-manage SFU transmission lifecycle based on whether other participants are present:
  // - 0 other peers -> stop SFU upload/download after 3s grace (0 bandwidth consumed!)
  // - >=1 other peer -> immediately publish active local streams (mic, screen, camera) & subscribe to theirs
  useEffect(() => {
    if (
      !activeRoom ||
      !myPeerId ||
      (connectionState !== 'connected' && connectionState !== 'reconnecting')
    )
      return;

    const participants = Object.values(activeRoom.participants || {});
    const myAccountLower = (currentUser?.account || '').trim().toLowerCase();
    const otherPeers = participants.filter(
      (p) =>
        p.peerId !== myPeerId &&
        (!myAccountLower || p.account.trim().toLowerCase() !== myAccountLower)
    );

    if (otherPeers.length === 0) {
      hasRemotePeersRef.current = false;
      if ((pubPcRef.current || subPcRef.current) && !idleSuspendTimerRef.current) {
        idleSuspendTimerRef.current = setTimeout(() => {
          idleSuspendTimerRef.current = null;
          if (!hasRemotePeersRef.current) {
            suspendIdleSfuTransmission();
          }
        }, 3000);
      }
      return;
    }

    // At least 1 remote peer is in the room -> cancel idle shutdown
    if (idleSuspendTimerRef.current) {
      clearTimeout(idleSuspendTimerRef.current);
      idleSuspendTimerRef.current = null;
    }
    hasRemotePeersRef.current = true;

    const alreadyPublished = Boolean(
      pubSessionIdRef.current && Object.keys(localTracksMetaRef.current).length > 0
    );
    if (!alreadyPublished && !isPublishingInitialRef.current) {
      const batch: Array<{
        track: MediaStreamTrack;
        trackName: string;
        kind: MeetingPublishedTrack['kind'];
        maxBitrate?: number;
      }> = [];

      const micTrack = localAudioStreamRef.current?.getAudioTracks()[0];
      if (micTrack && micTrack.readyState === 'live') {
        batch.push({
          track: micTrack,
          trackName: 'mic-audio',
          kind: 'audio',
          maxBitrate: 48_000,
        });
      }

      const scrVideo = localScreenStreamRef.current?.getVideoTracks()[0];
      if (scrVideo && scrVideo.readyState === 'live') {
        const scrVideoName =
          localScreenTrackNamesRef.current.find((n) => n.startsWith('screen-video')) ||
          `screen-video-${Date.now().toString(36)}`;
        if (!localScreenTrackNamesRef.current.includes(scrVideoName)) {
          localScreenTrackNamesRef.current.push(scrVideoName);
        }
        batch.push({
          track: scrVideo,
          trackName: scrVideoName,
          kind: 'screen-video',
          maxBitrate: 2_500_000,
        });
        const scrAudio = localScreenStreamRef.current?.getAudioTracks()[0];
        if (scrAudio && scrAudio.readyState === 'live') {
          const scrAudioName =
            localScreenTrackNamesRef.current.find((n) => n.startsWith('screen-audio')) ||
            `screen-audio-${Date.now().toString(36)}`;
          if (!localScreenTrackNamesRef.current.includes(scrAudioName)) {
            localScreenTrackNamesRef.current.push(scrAudioName);
          }
          batch.push({
            track: scrAudio,
            trackName: scrAudioName,
            kind: 'screen-audio',
            maxBitrate: 128_000,
          });
        }
      }

      const camVideo = localCameraStreamRef.current?.getVideoTracks()[0];
      if (camVideo && camVideo.readyState === 'live') {
        const camName =
          localCameraTrackNameRef.current || `camera-video-${Date.now().toString(36)}`;
        localCameraTrackNameRef.current = camName;
        batch.push({
          track: camVideo,
          trackName: camName,
          kind: 'camera-video',
          maxBitrate: 450_000,
        });
      }

      if (batch.length > 0) {
        isPublishingInitialRef.current = true;
        publishLocalTracks(batch).finally(() => {
          isPublishingInitialRef.current = false;
        });
      }
    }
  }, [
    activeRoom,
    myPeerId,
    connectionState,
    pubRetryNonce,
    currentUser?.account,
    publishLocalTracks,
    suspendIdleSfuTransmission,
  ]);

  const activeBookedWaitingSchedule = useMemo(
    () =>
      activeRoom
        ? getBookedWaitingScheduleForRoom(
            activeRoom.id,
            schedules,
            scheduleClockNow,
            BOOKED_EARLY_WAIT_MINUTES
          )
        : null,
    [activeRoom, schedules, scheduleClockNow]
  );

  // Dedicated solo-waiting & auto-close timer:
  // - Inside a booked meeting window ([startTime - 3m, endTime] or active overtime): allow waiting alone 15 minutes,
  //   then prompt whether to keep waiting or leave (and whether to end the meeting or keep it green/waiting).
  // - All other cases: auto-leave after 2 minutes alone with no 2nd participant joining.
  useEffect(() => {
    const clearSoloTimers = () => {
      if (soloCloseTimerRef.current) {
        clearTimeout(soloCloseTimerRef.current);
        soloCloseTimerRef.current = null;
      }
      if (soloWaitPromptTimeoutRef.current) {
        clearTimeout(soloWaitPromptTimeoutRef.current);
        soloWaitPromptTimeoutRef.current = null;
      }
      soloTimerModeRef.current = null;
      soloTimerBookedKeyRef.current = '';
      soloTimerCycleRef.current = -1;
    };

    if (
      !activeRoom ||
      !myPeerId ||
      (connectionState !== 'connected' && connectionState !== 'reconnecting')
    ) {
      clearSoloTimers();
      return;
    }

    const participants = Object.values(activeRoom.participants || {});
    const myAccountLower = (currentUser?.account || '').trim().toLowerCase();
    const otherPeers = participants.filter(
      (p) =>
        p.peerId !== myPeerId &&
        (!myAccountLower || p.account.trim().toLowerCase() !== myAccountLower)
    );

    if (otherPeers.length > 0) {
      clearSoloTimers();
      if (soloWaitPrompt) {
        setSoloWaitPrompt(null);
      }
      if (leaveScheduleConfirm?.fromSoloTimeout) {
        setLeaveScheduleConfirm(null);
      }
      return;
    }

    // Pause starting a fresh solo timer while the user is answering the waiting / leave modal
    if (soloWaitPrompt || leaveScheduleConfirm) {
      if (soloCloseTimerRef.current) {
        clearTimeout(soloCloseTimerRef.current);
        soloCloseTimerRef.current = null;
      }
      soloTimerModeRef.current = null;
      return;
    }

    const mode: 'booked' | 'normal' = activeBookedWaitingSchedule ? 'booked' : 'normal';
    const bookedKey = activeBookedWaitingSchedule
      ? `${activeBookedWaitingSchedule.schedule.id}::${activeBookedWaitingSchedule.dateKey}`
      : '';

    if (
      soloCloseTimerRef.current &&
      soloTimerModeRef.current === mode &&
      soloTimerBookedKeyRef.current === bookedKey &&
      soloTimerCycleRef.current === soloWaitCycle
    ) {
      return;
    }

    if (soloCloseTimerRef.current) {
      clearTimeout(soloCloseTimerRef.current);
      soloCloseTimerRef.current = null;
    }
    soloTimerModeRef.current = mode;
    soloTimerBookedKeyRef.current = bookedKey;
    soloTimerCycleRef.current = soloWaitCycle;

    if (mode === 'booked') {
      soloCloseTimerRef.current = setTimeout(() => {
        soloCloseTimerRef.current = null;
        soloTimerModeRef.current = null;
        if (hasRemotePeersRef.current || !activeRoomIdRef.current) return;

        const latestBooked = getBookedWaitingScheduleForRoom(
          activeRoomIdRef.current,
          schedulesRef.current,
          Date.now(),
          BOOKED_EARLY_WAIT_MINUTES
        );
        if (latestBooked) {
          if (typeof document !== 'undefined' && document.fullscreenElement) {
            document.exitFullscreen?.().catch(() => {});
          }
          setSoloWaitPrompt({
            schedule: latestBooked.schedule,
            dateKey: latestBooked.dateKey,
            waitedMinutes: Math.round(BOOKED_SOLO_WAIT_MS / 60_000),
          });
          if (soloWaitPromptTimeoutRef.current) {
            clearTimeout(soloWaitPromptTimeoutRef.current);
          }
          soloWaitPromptTimeoutRef.current = setTimeout(() => {
            soloWaitPromptTimeoutRef.current = null;
            if (!hasRemotePeersRef.current && activeRoomIdRef.current) {
              setSoloWaitPrompt(null);
              leaveRoomRef.current?.({ scheduleDecision: 'keep-waiting' });
              setAutoClosedNotice(
                'Đã tự động rời phòng sau khi không có phản hồi. Lịch họp vẫn được giữ ở trạng thái chờ.'
              );
            }
          }, BOOKED_SOLO_PROMPT_TIMEOUT_MS);
        } else {
          leaveRoomRef.current?.({ scheduleDecision: 'auto' });
          setAutoClosedNotice('Phòng họp đã đóng do không có thêm thành viên tham gia.');
        }
      }, BOOKED_SOLO_WAIT_MS);
    } else {
      soloCloseTimerRef.current = setTimeout(() => {
        soloCloseTimerRef.current = null;
        soloTimerModeRef.current = null;
        if (hasRemotePeersRef.current || !activeRoomIdRef.current) return;

        // Re-check at exact expiry in case clock just entered the 3-minute pre-book window
        const latestBooked = getBookedWaitingScheduleForRoom(
          activeRoomIdRef.current,
          schedulesRef.current,
          Date.now(),
          BOOKED_EARLY_WAIT_MINUTES
        );
        if (latestBooked) {
          setScheduleClockNow(Date.now());
          return;
        }

        leaveRoomRef.current?.({ scheduleDecision: 'auto' });
        setAutoClosedNotice('Phòng họp đã đóng do không có thêm thành viên tham gia sau 2 phút.');
      }, SOLO_AUTO_CLOSE_MS);
    }
  }, [
    activeRoom,
    myPeerId,
    connectionState,
    currentUser?.account,
    activeBookedWaitingSchedule,
    soloWaitCycle,
    soloWaitPrompt,
    leaveScheduleConfirm,
  ]);

  // Auto-subscribe to any new remote tracks published by other participants.
  // Batches ALL remote peers into ONE `init-and-add-tracks` + ONE `renegotiate` (debounced 220ms)
  // to minimize Vercel serverless invocations even in large team meetings.
  useEffect(() => {
    if (
      !activeRoom ||
      !myPeerId ||
      (connectionState !== 'connected' && connectionState !== 'reconnecting')
    )
      return;

    const participants = Object.values(activeRoom.participants || {});
    const activePeerIds = new Set(participants.map((p) => p.peerId));

    // Prune media bundles for peers who left the room
    let removedAny = false;
    Object.keys(remoteMediaRef.current).forEach((pid) => {
      if (!activePeerIds.has(pid)) {
        unregisterAudioStreamForPeer(pid);
        delete remoteMediaRef.current[pid];
        removedAny = true;
      }
    });

    // Also prune screen/camera streams when a remote peer stops sharing
    participants.forEach((p) => {
      if (p.peerId === myPeerId) return;
      const bundle = remoteMediaRef.current[p.peerId];
      if (!bundle) return;
      const trackList = Object.values(p.tracks || {});
      const hasRemoteScreen = trackList.some((tr) => tr.kind === 'screen-video');
      const hasRemoteScreenAudio = trackList.some((tr) => tr.kind === 'screen-audio');
      const hasRemoteCam = trackList.some((tr) => tr.kind === 'camera-video');
      if (!hasRemoteScreen && bundle.screenStream) {
        bundle.screenStream = null;
        removedAny = true;
      }
      if (!hasRemoteScreenAudio) {
        detachAuxiliaryAudioFromMixer(`remote-screen-audio::${p.peerId}`);
        const screenEl = audioElementsRef.current.get(`${p.peerId}::screen-audio`);
        if (screenEl) {
          try {
            screenEl.pause();
            screenEl.srcObject = null;
          } catch {}
          audioElementsRef.current.delete(`${p.peerId}::screen-audio`);
        }
      }
      if (!hasRemoteCam && bundle.cameraStream) {
        bundle.cameraStream = null;
        removedAny = true;
      }
    });

    if (removedAny) {
      setRemoteMediaMap({ ...remoteMediaRef.current });
    }

    const myAccountLower = (currentUser?.account || '').trim().toLowerCase();
    const allCurrentRemoteTracks: Array<{
      peerId: string;
      remoteSessionId: string;
      trackName: string;
      kind: MeetingPublishedTrack['kind'];
      key: string;
    }> = [];
    let addedNewPending = false;

    participants.forEach((p) => {
      if (p.peerId === myPeerId || !p.sessionId || !p.tracks) return;
      // Never subscribe to another session of our own account (prevents instant audio feedback/echo)
      if (myAccountLower && p.account.trim().toLowerCase() === myAccountLower) return;
      Object.values(p.tracks).forEach((tr) => {
        if (!tr?.trackName) return;
        const key = `${p.sessionId}::${tr.trackName}`;
        const subItem = {
          peerId: p.peerId,
          remoteSessionId: p.sessionId!,
          trackName: tr.trackName,
          kind: tr.kind,
          key,
        };
        allCurrentRemoteTracks.push(subItem);
        if (!subscribedTrackKeysRef.current.has(key)) {
          subscribedTrackKeysRef.current.add(key);
          pendingSubItemsRef.current.push(subItem);
          addedNewPending = true;
        }
      });
    });

    latestRemoteTracksRef.current = allCurrentRemoteTracks;

    if (!addedNewPending) return;

    type SubItem = (typeof pendingSubItemsRef.current)[number];

    const subscribeBatch = async (
      batchItems: SubItem[],
      forceFreshSub: boolean,
      allowSplitFallback: boolean,
      sessionSeq: number
    ): Promise<void> => {
      const isSessionStale = () =>
        !activeRoomIdRef.current ||
        !myPeerIdRef.current ||
        roomSessionSeqRef.current !== sessionSeq;

      if (isSessionStale() || batchItems.length === 0) return;

      const existingPc = subPcRef.current;
      const existingSessionId = subSessionIdRef.current;
      const isExistingHealthy = Boolean(
        existingPc &&
          existingSessionId &&
          existingPc.connectionState !== 'closed' &&
          existingPc.connectionState !== 'failed' &&
          existingPc.iceConnectionState !== 'failed'
      );

      // Adding a new video/screen track onto an existing audio-only Chromium BUNDLE PeerConnection
      // frequently fails to demux remote video frames without a fresh SDP session.
      // Seamlessly swapping to a fresh Subscribe PC with ALL live tracks costs the exact same
      // 2 requests (`init-and-add-tracks` + `renegotiate`) and renders screen share immediately!
      const includesVideoTrack = batchItems.some(
        (it) => it.kind === 'screen-video' || it.kind === 'camera-video'
      );
      const useFreshSession = forceFreshSub || !isExistingHealthy || includesVideoTrack;

      const targetItems =
        useFreshSession && latestRemoteTracksRef.current.length > 0
          ? latestRemoteTracksRef.current
          : batchItems;

      const workingMidMap = useFreshSession
        ? new Map<string, { peerId: string; trackName: string; kind: MeetingPublishedTrack['kind'] }>()
        : midToRemoteMetaRef.current;
      const workingExtmap = useFreshSession ? new Map<number, string>() : subExtmapRef.current;

      const livePc = useFreshSession
        ? await createSubscribePcInstance(workingMidMap, sessionSeq)
        : existingPc!;

      if (!livePc || isSessionStale()) {
        if (useFreshSession && livePc) {
          disposePeerConnection(livePc);
        }
        return;
      }

      const prevPcToClose = useFreshSession ? existingPc : null;

      try {
        const res = await callSfuApi(
          useFreshSession
            ? {
                action: 'init-and-add-tracks',
                tracks: targetItems.map((item) => ({
                  location: 'remote',
                  sessionId: item.remoteSessionId,
                  trackName: item.trackName,
                })),
              }
            : {
                action: 'add-tracks',
                sessionId: existingSessionId,
                tracks: targetItems.map((item) => ({
                  location: 'remote',
                  sessionId: item.remoteSessionId,
                  trackName: item.trackName,
                })),
              }
        );

        if (isSessionStale()) {
          if (useFreshSession && livePc !== existingPc) {
            disposePeerConnection(livePc);
          }
          return;
        }

        const activeSessionId = useFreshSession
          ? String(res?.sessionId || '')
          : existingSessionId!;

        // Map returned mids BEFORE setRemoteDescription so pc.ontrack routes every track accurately.
        // Also detect per-track Cloudflare errors (e.g. `track_not_found` during publisher warmup).
        const returnedTracks = Array.isArray(res?.tracks) ? res.tracks : [];
        let needsDelayedRetry = false;
        targetItems.forEach((item, idx) => {
          const rt =
            returnedTracks.find(
              (r: any) =>
                r &&
                r.trackName === item.trackName &&
                (!r.sessionId || r.sessionId === item.remoteSessionId)
            ) || returnedTracks[idx];

          if (rt && rt.mid && !rt.errorCode) {
            trackRetryCountRef.current.delete(item.key);
            workingMidMap.set(String(rt.mid), {
              peerId: item.peerId,
              trackName: item.trackName,
              kind: item.kind,
            });
          } else {
            const tries = (trackRetryCountRef.current.get(item.key) || 0) + 1;
            if (tries <= 5) {
              trackRetryCountRef.current.set(item.key, tries);
              subscribedTrackKeysRef.current.delete(item.key);
              needsDelayedRetry = true;
            }
          }
        });

        // Promote fresh PC right before setRemoteDescription so its ontrack events are authoritative
        if (useFreshSession) {
          subPcRef.current = livePc;
          subSessionIdRef.current = activeSessionId;
          subExtmapRef.current = workingExtmap;
          midToRemoteMetaRef.current = workingMidMap;
        }

        const cleanupAfterStaleSwap = () => {
          disposePeerConnection(livePc);
          if (subPcRef.current === livePc) {
            subPcRef.current = null;
            subSessionIdRef.current = null;
          }
          if (prevPcToClose && prevPcToClose !== livePc) {
            disposePeerConnection(prevPcToClose);
          }
        };

        if (res?.requiresImmediateRenegotiation && res?.sessionDescription?.sdp && activeSessionId) {
          const safeRemoteOfferSdp = sanitizeSdpExtmaps(
            res.sessionDescription.sdp,
            workingExtmap
          );
          await livePc.setRemoteDescription(
            new RTCSessionDescription({
              type: res.sessionDescription.type,
              sdp: safeRemoteOfferSdp,
            })
          );
          if (isSessionStale()) {
            cleanupAfterStaleSwap();
            return;
          }
          const answer = await livePc.createAnswer();
          if (isSessionStale()) {
            cleanupAfterStaleSwap();
            return;
          }
          await livePc.setLocalDescription(answer);
          if (isSessionStale()) {
            cleanupAfterStaleSwap();
            return;
          }
          await callSfuApi({
            action: 'renegotiate',
            sessionId: activeSessionId,
            sessionDescription: {
              type: answer.type,
              sdp: answer.sdp,
            },
          });
          if (isSessionStale()) {
            cleanupAfterStaleSwap();
            return;
          }
        }

        // Now cleanly retire the superseded old Subscribe PC after fresh PC is live
        if (prevPcToClose && prevPcToClose !== livePc) {
          disposePeerConnection(prevPcToClose);
        }

        if (needsDelayedRetry && !isSessionStale()) {
          if (subRetryTimerRef.current) clearTimeout(subRetryTimerRef.current);
          subRetryTimerRef.current = setTimeout(() => {
            subRetryTimerRef.current = null;
            if (activeRoomIdRef.current && roomSessionSeqRef.current === sessionSeq) {
              setSubRetryNonce((n) => n + 1);
            }
          }, 1200);
        }
      } catch (err) {
        if (useFreshSession && livePc !== existingPc) {
          disposePeerConnection(livePc);
          if (subPcRef.current === livePc) {
            subPcRef.current = isSessionStale() ? null : existingPc;
            subSessionIdRef.current = isSessionStale() ? null : existingSessionId;
          }
        }

        if (isSessionStale()) {
          if (prevPcToClose && prevPcToClose !== livePc) {
            disposePeerConnection(prevPcToClose);
          }
          return;
        }

        if (!useFreshSession) {
          // Existing subPc failed (HTTP 410 or SDP/BUNDLE negotiation error): retry immediately with fresh PC
          await subscribeBatch(batchItems, true, allowSplitFallback, sessionSeq);
          return;
        }

        if (isSfuSessionGoneError(err)) {
          // Fresh subSessionId still hit 410 => at least 1 remote peer in the batch has an expired session.
          if (allowSplitFallback) {
            const byPeer = new Map<string, SubItem[]>();
            targetItems.forEach((it) => {
              const list = byPeer.get(it.peerId) || [];
              list.push(it);
              byPeer.set(it.peerId, list);
            });
            if (byPeer.size > 1) {
              for (const singlePeerItems of byPeer.values()) {
                if (isSessionStale()) return;
                await subscribeBatch(singlePeerItems, false, false, sessionSeq);
              }
              return;
            }
          }
          console.info('[Meeting/SFU] Skipped expired remote peer session:', targetItems[0]?.peerId);
          return;
        }

        // Transient failure: allow retry on next update
        batchItems.forEach((item) => subscribedTrackKeysRef.current.delete(item.key));
        if (subRetryTimerRef.current) clearTimeout(subRetryTimerRef.current);
        subRetryTimerRef.current = setTimeout(() => {
          subRetryTimerRef.current = null;
          if (activeRoomIdRef.current && roomSessionSeqRef.current === sessionSeq) {
            setSubRetryNonce((n) => n + 1);
          }
        }, 1500);
        console.warn('[Meeting/SFU] Remote subscribe failed:', err);
      }
    };

    // Coalesce rapid track announcements (220ms) into ONE single batched Vercel API call
    const scheduledSessionSeq = roomSessionSeqRef.current;
    if (subBatchTimerRef.current) {
      clearTimeout(subBatchTimerRef.current);
    }
    subBatchTimerRef.current = setTimeout(() => {
      subBatchTimerRef.current = null;
      if (
        !activeRoomIdRef.current ||
        !myPeerIdRef.current ||
        roomSessionSeqRef.current !== scheduledSessionSeq
      ) {
        pendingSubItemsRef.current = [];
        return;
      }
      const batch = pendingSubItemsRef.current.splice(0, pendingSubItemsRef.current.length);
      if (batch.length === 0) return;
      enqueueSubOp(async () => {
        await subscribeBatch(batch, false, true, scheduledSessionSeq);
      });
    }, 220);
  }, [
    activeRoom,
    myPeerId,
    connectionState,
    subRetryNonce,
    currentUser?.account,
    enqueueSubOp,
    createSubscribePcInstance,
    disposePeerConnection,
    unregisterAudioStreamForPeer,
  ]);

  // Stop local recording helper
  const stopLocalRecording = useCallback(() => {
    if (screenRecordTimerRef.current) {
      clearInterval(screenRecordTimerRef.current);
      screenRecordTimerRef.current = null;
    }
    if (recordedVideoTrackCleanupRef.current) {
      try {
        recordedVideoTrackCleanupRef.current();
      } catch {}
      recordedVideoTrackCleanupRef.current = null;
    }
    const rec = screenRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {}
    }
    screenRecorderRef.current = null;
    if (fallbackRecordStreamRef.current) {
      fallbackRecordStreamRef.current.getTracks().forEach((t) => t.stop());
      fallbackRecordStreamRef.current = null;
    }
    recordingTargetRef.current = null;
    detachAuxiliaryAudioFromMixer('fallback-record-audio');
    setIsRecording(false);
    setRecordingDurationSec(0);
    setRecordingLabel(null);
    const rId = activeRoomIdRef.current;
    const pId = myPeerIdRef.current;
    if (rId && pId) {
      update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
        isRecording: false,
      }).catch(() => {});
    }
  }, [detachAuxiliaryAudioFromMixer]);

  const stopAiAudioCapture = useCallback((): Promise<boolean> => {
    if (aiAudioRotateTimerRef.current) {
      clearTimeout(aiAudioRotateTimerRef.current);
      aiAudioRotateTimerRef.current = null;
    }
    const rec = aiAudioRecorderRef.current;
    aiAudioRecorderRef.current = null;
    setIsAiAudioCapturing(false);

    if (!rec || rec.state === 'inactive') {
      const hasAudio = aiAudioSegmentsRef.current.length > 0 || aiAudioChunksRef.current.length > 0;
      if (hasAudio) setHasCapturedAiAudio(true);
      return Promise.resolve(hasAudio);
    }

    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        const hasAudio = aiAudioSegmentsRef.current.length > 0;
        setHasCapturedAiAudio(hasAudio);
        resolve(hasAudio);
      };

      const prevOnStop = rec.onstop;
      rec.onstop = (ev) => {
        try {
          if (typeof prevOnStop === 'function') {
            prevOnStop.call(rec, ev);
          }
        } catch {}
        finish();
      };

      try {
        rec.stop();
      } catch {
        finish();
      }
      setTimeout(finish, 450);
    });
  }, []);

  // Leave current room cleanly and tear down WebRTC + timers
  const leaveRoom = useCallback(async (options?: LeaveRoomOptions) => {
    const scheduleDecision = options?.scheduleDecision ?? 'auto';
    stopLocalRecording();

    // Immediately invalidate the current room session and cut ALL WebRTC + remote audio
    // synchronously BEFORE any async await (AI recorder flush / Firebase remove) so zero ghost audio can linger.
    roomSessionSeqRef.current += 1;

    const leavingRoomId = activeRoomIdRef.current;
    const leavingPeerId = myPeerIdRef.current;
    const closingPubSid = pubSessionIdRef.current;
    const closingMids = Object.values(localTransceiversRef.current)
      .map((tx) => tx?.mid)
      .filter((m): m is string => Boolean(m))
      .map((mid) => ({ mid }));
    const remainingOtherPeersCount = Object.keys(activeParticipantsByPeerRef.current || {}).filter(
      (peerKey) => peerKey !== leavingPeerId
    ).length;
    const myPeerObj = leavingPeerId ? activeParticipantsByPeerRef.current?.[leavingPeerId] : undefined;
    const hadAiRecording = Boolean(
      aiAudioRecorderRef.current ||
        aiAudioSegmentsRef.current.length > 0 ||
        aiAudioChunksRef.current.length > 0
    );
    const otherAiRecordersCount = Object.entries(activeParticipantsByPeerRef.current || {}).filter(
      ([peerKey, peer]) => peerKey !== leavingPeerId && Boolean(peer?.isAiRecording)
    ).length;

    activeRoomIdRef.current = null;
    myPeerIdRef.current = null;
    isJoiningRef.current = false;
    hasConfirmedPresenceRef.current = false;
    hasRemotePeersRef.current = false;
    pubSessionIdRef.current = null;
    subSessionIdRef.current = null;

    if (heartbeatIntervalRef.current) {
      clearInterval(heartbeatIntervalRef.current);
      heartbeatIntervalRef.current = null;
    }
    if (speakingIntervalRef.current) {
      clearInterval(speakingIntervalRef.current);
      speakingIntervalRef.current = null;
    }
    if (micGateIntervalRef.current) {
      clearInterval(micGateIntervalRef.current);
      micGateIntervalRef.current = null;
    }
    if (idleSuspendTimerRef.current) {
      clearTimeout(idleSuspendTimerRef.current);
      idleSuspendTimerRef.current = null;
    }
    if (soloCloseTimerRef.current) {
      clearTimeout(soloCloseTimerRef.current);
      soloCloseTimerRef.current = null;
    }
    if (soloWaitPromptTimeoutRef.current) {
      clearTimeout(soloWaitPromptTimeoutRef.current);
      soloWaitPromptTimeoutRef.current = null;
    }
    soloTimerModeRef.current = null;
    soloTimerBookedKeyRef.current = '';
    soloTimerCycleRef.current = -1;
    if (subBatchTimerRef.current) {
      clearTimeout(subBatchTimerRef.current);
      subBatchTimerRef.current = null;
    }
    if (subRetryTimerRef.current) {
      clearTimeout(subRetryTimerRef.current);
      subRetryTimerRef.current = null;
    }
    pendingSubItemsRef.current = [];
    trackRetryCountRef.current.clear();
    isPublishingInitialRef.current = false;
    if (pubRetryTimerRef.current) {
      clearTimeout(pubRetryTimerRef.current);
      pubRetryTimerRef.current = null;
    }
    if (speakerTestAudioElRef.current) {
      const el = speakerTestAudioElRef.current;
      speakerTestAudioElRef.current = null;
      try {
        el.onended = null;
        el.onerror = null;
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {}
    }
    if (speakerTestObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(speakerTestObjectUrlRef.current);
      } catch {}
      speakerTestObjectUrlRef.current = null;
    }

    // Explicitly close published tracks on Cloudflare SFU immediately so zero server resources linger
    if (closingPubSid && closingMids.length > 0) {
      callSfuApi({
        action: 'close-tracks',
        sessionId: closingPubSid,
        tracks: closingMids,
        force: true,
      }).catch(() => {});
    }

    // Instant 0ms remote silence: dispose every tracked RTCPeerConnection and clear every <audio> element
    closeAllTrackedPeerConnections();
    clearAllRemoteAudioElements();
    pubExtmapRef.current.clear();
    subExtmapRef.current.clear();
    subscribedTrackKeysRef.current.clear();
    midToRemoteMetaRef.current.clear();
    remoteMediaRef.current = {};
    setRemoteMediaMap({});
    setSpeakingPeerIds(new Set());
    setAudioPlaybackBlocked(false);

    let leaveDraftSnapshot: PendingAiMeetingDraft | null = null;
    if (hadAiRecording) {
      await stopAiAudioCapture().catch(() => {});
      if (leavingRoomId) {
        leaveDraftSnapshot = buildCurrentAiDraftSnapshotRef.current?.(false) || null;
        if (leaveDraftSnapshot && leaveDraftSnapshot.segments.length > 0) {
          if (otherAiRecordersCount === 0) {
            void savePendingMeetingDraft(leaveDraftSnapshot);
          } else {
            void deletePendingMeetingDraft(leaveDraftSnapshot.id);
            leaveDraftSnapshot = null;
          }
        } else {
          leaveDraftSnapshot = null;
        }
      }
    } else {
      void stopAiAudioCapture();
    }

    setSoloWaitPrompt(null);
    setLeaveScheduleConfirm(null);
    setSoloWaitCycle(0);

    if (leavingRoomId && leavingPeerId) {
      const leaveNow = Date.now();
      const activeSched =
        getActiveScheduleForRoom(leavingRoomId, schedulesRef.current, leaveNow) ||
        (scheduleDecision !== 'auto'
          ? getBookedWaitingScheduleForRoom(
              leavingRoomId,
              schedulesRef.current,
              leaveNow,
              BOOKED_EARLY_WAIT_MINUTES
            )
          : null);
      const toSafeKey = (acc: string) => acc.trim().toLowerCase().replace(/[.#$/\[\]]/g, '_');

      try {
        await remove(
          ref(database, `${MEETINGS_ROOT_NODE}/rooms/${leavingRoomId}/participants/${leavingPeerId}`)
        );
      } catch {}

      // Auto-close the collaborative whiteboard once the last participant leaves the room
      // or when the user currently presenting/sharing the whiteboard leaves the room.
      if (remainingOtherPeersCount === 0) {
        update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${leavingRoomId}/whiteboardMeta`), {
          isOpen: false,
          updatedAt: leaveNow,
        }).catch(() => {});
      } else if (currentUser?.account) {
        const myAccLower = currentUser.account.trim().toLowerCase();
        get(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${leavingRoomId}/whiteboardMeta`))
          .then((snap) => {
            const meta = snap.val() as MeetingWhiteboardMeta | null;
            if (
              meta?.isOpen &&
              meta.openedByAccount?.trim().toLowerCase() === myAccLower
            ) {
              return update(
                ref(database, `${MEETINGS_ROOT_NODE}/rooms/${leavingRoomId}/whiteboardMeta`),
                {
                  isOpen: false,
                  updatedAt: Date.now(),
                }
              );
            }
          })
          .catch(() => {});
      }

      if (activeSched) {
        const existingOcc = activeSched.schedule.completedOccurrences?.[activeSched.dateKey];
        const existingAttended = existingOcc?.attended || {};
        const schedStartMs = existingOcc?.startedAt || activeSched.startMs;

        // Always finalize the departing user's own active presence session so individual meeting duration is exact
        if (currentUser?.account && remainingOtherPeersCount > 0) {
          const myKey = toSafeKey(currentUser.account);
          if (myKey) {
            const prevMine = existingAttended[myKey];
            const clampedJoin = Math.max(
              schedStartMs,
              prevMine?.joinedAt || myPeerObj?.joinedAt || schedStartMs
            );
            const segStart = Math.max(
              schedStartMs,
              prevMine?.activeSessionStartAt || clampedJoin
            );
            const nextTotal =
              (prevMine?.totalActiveMs || 0) + Math.max(0, leaveNow - segStart);
            update(
              ref(
                database,
                `${MEETINGS_ROOT_NODE}/schedules/${activeSched.schedule.id}/completedOccurrences/${activeSched.dateKey}`
              ),
              {
                [`attended/${myKey}`]: {
                  account: currentUser.account,
                  name: currentUser.name || currentUser.account,
                  joinedAt: clampedJoin,
                  lastSeenAt: leaveNow,
                  leftAt: leaveNow,
                  activeSessionStartAt: null,
                  totalActiveMs: nextTotal,
                },
              }
            ).catch(() => {});
          }
        }

        // Case 2: Departing user is the LAST person in the room for a booked schedule
        if (remainingOtherPeersCount === 0) {
          if (scheduleDecision === 'keep-waiting') {
            // Keep schedule green & room in waiting state — do NOT mark completed and suppress 20s auto-close
            const waitingUpdates: Record<string, any> = {
              status: 'in-progress',
              keepWaiting: true,
              startedAt: schedStartMs,
            };
            if (currentUser?.account && leaveNow >= schedStartMs) {
              const myKey = toSafeKey(currentUser.account);
              if (myKey) {
                const prevMine = existingAttended[myKey];
                const clampedJoin = Math.max(
                  schedStartMs,
                  prevMine?.joinedAt || myPeerObj?.joinedAt || schedStartMs
                );
                const segStart = Math.max(
                  schedStartMs,
                  prevMine?.activeSessionStartAt || clampedJoin
                );
                const nextTotal =
                  (prevMine?.totalActiveMs || 0) + Math.max(0, leaveNow - segStart);
                waitingUpdates[`attended/${myKey}`] = {
                  account: currentUser.account,
                  name: currentUser.name || currentUser.account,
                  joinedAt: clampedJoin,
                  lastSeenAt: leaveNow,
                  leftAt: leaveNow,
                  activeSessionStartAt: null,
                  totalActiveMs: nextTotal,
                };
              }
            }
            update(
              ref(
                database,
                `${MEETINGS_ROOT_NODE}/schedules/${activeSched.schedule.id}/completedOccurrences/${activeSched.dateKey}`
              ),
              waitingUpdates
            ).catch(() => {});
          } else if (
            scheduleDecision === 'end' ||
            (scheduleDecision === 'auto' && !existingOcc?.keepWaiting)
          ) {
            const matchedSum = findMatchingSummaryForSchedule(
              activeSched.schedule,
              activeSched.dateKey,
              summariesRef.current
            );
            const { updates: attUpdates, finalMap } = buildFinalizedAttendeesUpdates(
              existingAttended,
              schedStartMs,
              leaveNow
            );
            const completedUpdates: Record<string, any> = {
              status: 'completed',
              keepWaiting: null,
              startedAt: schedStartMs,
              endedAt: leaveNow,
              endedByAccount: currentUser?.account || 'system',
              endedByName:
                scheduleDecision === 'end'
                  ? currentUser?.name || currentUser?.account || 'Người dùng'
                  : 'Tự động (mọi người đã rời phòng)',
              ...attUpdates,
              ...(matchedSum ? { summaryId: matchedSum.id } : {}),
            };
            // Ensure every participant observed in this session is also saved into `attended`
            sessionParticipantsRef.current.forEach((formattedLabel, accLower) => {
              const safeKey = toSafeKey(accLower);
              if (!safeKey || finalMap[safeKey]) return;
              const accMatch = /@([A-Za-z0-9._-]+)/.exec(formattedLabel);
              const acc = accMatch?.[1] || accLower;
              const name = formattedLabel.replace(/\s*\(@[^)]+\)\s*$/, '').trim() || acc;
              const entry: MeetingScheduleAttendee = {
                account: acc,
                name,
                joinedAt: schedStartMs,
                lastSeenAt: leaveNow,
                leftAt: leaveNow,
                activeSessionStartAt: null,
                totalActiveMs: Math.max(0, leaveNow - schedStartMs),
              };
              finalMap[safeKey] = entry;
              completedUpdates[`attended/${safeKey}`] = entry;
            });
            if (currentUser?.account) {
              const myKey = toSafeKey(currentUser.account);
              if (myKey && !finalMap[myKey]) {
                const clampedJoin = Math.max(schedStartMs, myPeerObj?.joinedAt || schedStartMs);
                const entry: MeetingScheduleAttendee = {
                  account: currentUser.account,
                  name: currentUser.name || currentUser.account,
                  joinedAt: clampedJoin,
                  lastSeenAt: leaveNow,
                  leftAt: leaveNow,
                  activeSessionStartAt: null,
                  totalActiveMs: Math.max(0, leaveNow - clampedJoin),
                };
                finalMap[myKey] = entry;
                completedUpdates[`attended/${myKey}`] = entry;
              }
            }
            update(
              ref(
                database,
                `${MEETINGS_ROOT_NODE}/schedules/${activeSched.schedule.id}/completedOccurrences/${activeSched.dateKey}`
              ),
              completedUpdates
            )
              .then(() => {
                if (leaveNow >= schedStartMs) {
                  return createAutoMeetingTasksIfEnabled({
                    schedule: activeSched.schedule,
                    dateKey: activeSched.dateKey,
                    startedAt: schedStartMs,
                    endedAt: leaveNow,
                    attendedMap: finalMap,
                  });
                }
              })
              .catch(() => {});
            if (matchedSum) {
              update(ref(database, `${MEETINGS_ROOT_NODE}/summaries/${matchedSum.id}`), {
                scheduleId: activeSched.schedule.id,
                scheduleDate: activeSched.dateKey,
                scheduleTopic: activeSched.schedule.topic,
              }).catch(() => {});
            }
          }
        }
      }
    }

    closeAllTrackedPeerConnections();

    stopMicTest();
    if (rnnoiseNodeRef.current) {
      try {
        rnnoiseNodeRef.current.disconnect();
        rnnoiseNodeRef.current.destroy();
      } catch {}
      rnnoiseNodeRef.current = null;
    }
    setIsAiNoiseSuppressionReady(false);
    if (rawMicSourceRef.current) {
      try {
        rawMicSourceRef.current.disconnect();
      } catch {}
      rawMicSourceRef.current = null;
    }
    micHighPassRef.current = null;
    micCompressorRef.current = null;
    micPreGateAnalyserRef.current = null;
    micGateGainRef.current = null;
    micVolumeGainRef.current = null;
    micProcessedDestRef.current = null;
    micTestDestRef.current = null;
    if (rawMicStreamRef.current) {
      rawMicStreamRef.current.getTracks().forEach((t) => t.stop());
      rawMicStreamRef.current = null;
    }
    if (localAudioStreamRef.current) {
      localAudioStreamRef.current.getTracks().forEach((t) => t.stop());
      localAudioStreamRef.current = null;
    }
    setMicInputLevel(0);
    if (localScreenStreamRef.current) {
      localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current = null;
    }
    if (localCameraStreamRef.current) {
      localCameraStreamRef.current.getTracks().forEach((t) => t.stop());
      localCameraStreamRef.current = null;
    }

    clearAllRemoteAudioElements();
    if (audioContextRef.current) {
      try {
        await audioContextRef.current.close();
      } catch {}
      audioContextRef.current = null;
      mixedAudioDestRef.current = null;
    }

    pubExtmapRef.current.clear();
    subExtmapRef.current.clear();
    localScreenTrackNamesRef.current = [];
    localCameraTrackNameRef.current = null;
    localTracksMetaRef.current = {};
    localTransceiversRef.current = {};
    subscribedTrackKeysRef.current.clear();
    midToRemoteMetaRef.current.clear();
    remoteMediaRef.current = {};
    aiAudioChunksRef.current = [];
    aiAudioSegmentsRef.current = [];
    aiSpeakerTimelineRef.current = [];
    aiCaptureStartedAtRef.current = 0;
    activeAiDraftIdRef.current = null;

    setActiveRoomId(null);
    setIsRoomMinimized(false);
    setMyPeerId(null);
    setConnectionState('idle');
    setConnectionError(null);
    setCallStartedAt(null);
    setIsMuted(true);
    setAudioPlaybackBlocked(false);
    setIsScreenSharing(false);
    setIsCameraOn(false);
    setIsHandRaised(false);
    setLocalScreenStream(null);
    setLocalCameraStream(null);
    setRemoteMediaMap({});
    setSpeakingPeerIds(new Set());
    setHasCapturedAiAudio(false);
    setPeerVolumes({});
    setLocallyMutedPeers({});
    if (leavingRoomId && !isSpeakerMutedRef.current) {
      playMeetingLeaveSound();
    }
    prevHandRaisedPeersRef.current = new Set();
    handRaiseInitializedForRoomRef.current = null;
    prevParticipantAccountsRef.current = new Set();
    presenceSoundInitializedForRoomRef.current = null;
    lastHandledMuteCmdRef.current = 0;
    lastHandledMoveCmdRef.current = 0;
    sessionParticipantsRef.current.clear();

    if (leaveDraftSnapshot && otherAiRecordersCount === 0) {
      const snapToProcess = leaveDraftSnapshot;
      setTimeout(() => {
        void triggerBackgroundAutoSummaryRef.current?.(snapToProcess, 'leave');
      }, 0);
    }
  }, [
    stopLocalRecording,
    stopAiAudioCapture,
    closeAllTrackedPeerConnections,
    clearAllRemoteAudioElements,
    buildFinalizedAttendeesUpdates,
    createAutoMeetingTasksIfEnabled,
  ]);

  useEffect(() => {
    leaveRoomRef.current = leaveRoom;
  }, [leaveRoom]);

  // UI entry point when user clicks the red "Rời phòng họp" button:
  // If user is the last person in a room with an uncompleted booked meeting, ask whether to end it or keep it waiting.
  const requestLeaveRoom = useCallback(() => {
    const rId = activeRoomIdRef.current;
    const pId = myPeerIdRef.current;
    if (!rId) {
      void leaveRoom();
      return;
    }

    const myAccountLower = (currentUser?.account || '').trim().toLowerCase();
    const otherPeersCount = Object.values(activeParticipantsByPeerRef.current || {}).filter(
      (p) =>
        p &&
        p.peerId !== pId &&
        (!myAccountLower || (p.account || '').trim().toLowerCase() !== myAccountLower)
    ).length;

    const bookedSched = getBookedWaitingScheduleForRoom(
      rId,
      schedulesRef.current,
      Date.now(),
      BOOKED_EARLY_WAIT_MINUTES
    );

    if (otherPeersCount === 0 && bookedSched) {
      if (soloWaitPromptTimeoutRef.current) {
        clearTimeout(soloWaitPromptTimeoutRef.current);
        soloWaitPromptTimeoutRef.current = null;
      }
      setSoloWaitPrompt(null);
      setLeaveScheduleConfirm({
        schedule: bookedSched.schedule,
        dateKey: bookedSched.dateKey,
        fromSoloTimeout: false,
      });
      return;
    }

    void leaveRoom({ scheduleDecision: 'auto' });
  }, [currentUser?.account, leaveRoom]);

  const continueSoloWaiting = useCallback(() => {
    if (soloWaitPromptTimeoutRef.current) {
      clearTimeout(soloWaitPromptTimeoutRef.current);
      soloWaitPromptTimeoutRef.current = null;
    }
    setSoloWaitPrompt(null);
    setSoloWaitCycle((c) => c + 1);
  }, []);

  const declineSoloWaiting = useCallback(() => {
    if (soloWaitPromptTimeoutRef.current) {
      clearTimeout(soloWaitPromptTimeoutRef.current);
      soloWaitPromptTimeoutRef.current = null;
    }
    const currentPrompt = soloWaitPrompt;
    setSoloWaitPrompt(null);
    if (currentPrompt) {
      setLeaveScheduleConfirm({
        schedule: currentPrompt.schedule,
        dateKey: currentPrompt.dateKey,
        fromSoloTimeout: true,
      });
    } else {
      void leaveRoom({ scheduleDecision: 'keep-waiting' });
    }
  }, [soloWaitPrompt, leaveRoom]);

  const confirmLeaveAndEndMeeting = useCallback(async () => {
    setLeaveScheduleConfirm(null);
    await leaveRoom({ scheduleDecision: 'end' });
  }, [leaveRoom]);

  const confirmLeaveAndKeepWaiting = useCallback(async () => {
    setLeaveScheduleConfirm(null);
    await leaveRoom({ scheduleDecision: 'keep-waiting' });
  }, [leaveRoom]);

  const cancelLeaveScheduleConfirm = useCallback(() => {
    const wasFromTimeout = Boolean(leaveScheduleConfirm?.fromSoloTimeout);
    setLeaveScheduleConfirm(null);
    if (wasFromTimeout) {
      setSoloWaitCycle((c) => c + 1);
    }
  }, [leaveScheduleConfirm]);

  // Clean up on tab close AND on React unmount / Next.js Fast Refresh so old PCs & Firebase presence never leak
  useEffect(() => {
    const teardownOnExit = () => {
      roomSessionSeqRef.current += 1;
      const rId = activeRoomIdRef.current;
      const pId = myPeerIdRef.current;
      if (heartbeatIntervalRef.current) {
        clearInterval(heartbeatIntervalRef.current);
        heartbeatIntervalRef.current = null;
      }
      if (speakingIntervalRef.current) {
        clearInterval(speakingIntervalRef.current);
        speakingIntervalRef.current = null;
      }
      if (micGateIntervalRef.current) {
        clearInterval(micGateIntervalRef.current);
        micGateIntervalRef.current = null;
      }
      if (micTestTimerRef.current) {
        clearInterval(micTestTimerRef.current);
        micTestTimerRef.current = null;
      }
      if (micTestAutoStopTimerRef.current) {
        clearTimeout(micTestAutoStopTimerRef.current);
        micTestAutoStopTimerRef.current = null;
      }
      try {
        micTestRecorderRef.current?.stop();
      } catch {}
      try {
        micTestAudioElRef.current?.pause();
      } catch {}
      if (micTestObjectUrlRef.current) {
        try {
          URL.revokeObjectURL(micTestObjectUrlRef.current);
        } catch {}
        micTestObjectUrlRef.current = null;
      }
      if (rnnoiseNodeRef.current) {
        try {
          rnnoiseNodeRef.current.destroy();
        } catch {}
        rnnoiseNodeRef.current = null;
      }
      if (idleSuspendTimerRef.current) {
        clearTimeout(idleSuspendTimerRef.current);
        idleSuspendTimerRef.current = null;
      }
      if (soloCloseTimerRef.current) {
        clearTimeout(soloCloseTimerRef.current);
        soloCloseTimerRef.current = null;
      }
      if (soloWaitPromptTimeoutRef.current) {
        clearTimeout(soloWaitPromptTimeoutRef.current);
        soloWaitPromptTimeoutRef.current = null;
      }
      if (subBatchTimerRef.current) {
        clearTimeout(subBatchTimerRef.current);
        subBatchTimerRef.current = null;
      }
      if (subRetryTimerRef.current) {
        clearTimeout(subRetryTimerRef.current);
        subRetryTimerRef.current = null;
      }
      pendingSubItemsRef.current = [];
      if (pubRetryTimerRef.current) {
        clearTimeout(pubRetryTimerRef.current);
        pubRetryTimerRef.current = null;
      }
      if (speakerTestAudioElRef.current) {
        const el = speakerTestAudioElRef.current;
        speakerTestAudioElRef.current = null;
        try {
          el.onended = null;
          el.onerror = null;
          el.pause();
          el.removeAttribute('src');
          el.load();
        } catch {}
      }
      if (speakerTestObjectUrlRef.current) {
        try {
          URL.revokeObjectURL(speakerTestObjectUrlRef.current);
        } catch {}
        speakerTestObjectUrlRef.current = null;
      }
      const closingPubSid = pubSessionIdRef.current;
      const closingMids = Object.values(localTransceiversRef.current)
        .map((tx) => tx?.mid)
        .filter((m): m is string => Boolean(m))
        .map((mid) => ({ mid }));
      if (closingPubSid && closingMids.length > 0) {
        callSfuApi({
          action: 'close-tracks',
          sessionId: closingPubSid,
          tracks: closingMids,
          force: true,
        }).catch(() => {});
      }
      if (rId && pId) {
        remove(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`)).catch(() => {});
      }
      closeAllTrackedPeerConnections();
      rawMicStreamRef.current?.getTracks().forEach((t) => t.stop());
      localAudioStreamRef.current?.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
      localCameraStreamRef.current?.getTracks().forEach((t) => t.stop());
      clearAllRemoteAudioElements();
      try {
        audioContextRef.current?.close();
      } catch {}
      activeRoomIdRef.current = null;
      myPeerIdRef.current = null;
      isJoiningRef.current = false;
      hasConfirmedPresenceRef.current = false;
      hasRemotePeersRef.current = false;
    };

    const handleBeforeUnload = () => {
      const rId = activeRoomIdRef.current;
      const pId = myPeerIdRef.current;
      if (rId && pId) {
        remove(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`)).catch(() => {});
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      teardownOnExit();
    };
  }, [closeAllTrackedPeerConnections, clearAllRemoteAudioElements]);

  // Detect if our active peer was replaced by a newer tab/session of the same account and cleanly disconnect
  useEffect(() => {
    if (!activeRoom || !myPeerId || connectionState !== 'connected') return;
    const isPresent = Boolean(activeRoom.participants?.[myPeerId]);
    if (isPresent) {
      hasConfirmedPresenceRef.current = true;
      return;
    }
    if (hasConfirmedPresenceRef.current) {
      hasConfirmedPresenceRef.current = false;
      leaveRoom();
    }
  }, [activeRoom, myPeerId, connectionState, leaveRoom]);

  // Join a meeting room (auto-leaves previous room if switching)
  const joinRoom = useCallback(
    async (roomId: string, roomMeta?: Partial<MeetingRoomRecord>): Promise<boolean> => {
      if (!currentUser || !canUseMeetings) {
        return false;
      }

      if (
        activeRoomIdRef.current === roomId &&
        (connectionState === 'connected' || connectionState === 'connecting' || isJoiningRef.current)
      ) {
        setIsRoomMinimized(false);
        return true;
      }
      if (isJoiningRef.current) {
        return false;
      }

      // Enforce Private room & Private active scheduled meeting access strictly (including deep-link URLs!)
      let resolvedRoomForAuth: Partial<MeetingRoomRecord> | null =
        dbRoomsMap[roomId] || roomMeta || null;
      if (!resolvedRoomForAuth) {
        try {
          const roomSnap = await get(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${roomId}`));
          if (roomSnap.exists()) {
            const val = roomSnap.val() as Partial<MeetingRoomRecord>;
            resolvedRoomForAuth = {
              ...val,
              id: val.id || roomId,
              isPrivate: Boolean(val.isPrivate),
              allowedAccounts: Array.isArray(val.allowedAccounts)
                ? val.allowedAccounts
                : val.allowedAccounts && typeof val.allowedAccounts === 'object'
                ? (Object.values(val.allowedAccounts) as string[])
                : [],
            };
          }
        } catch {}
      }

      const accessCheck = canUserAccessMeetingRoom(
        resolvedRoomForAuth ? { ...resolvedRoomForAuth, id: roomId } : { id: roomId },
        currentUser.account,
        schedulesRef.current,
        Date.now()
      );
      if (!accessCheck.allowed) {
        sahoToast.error(
          'Phòng họp riêng tư (Private)',
          accessCheck.reason || 'Chỉ những thành viên được mời mới có thể tham gia phòng họp này.'
        );
        return false;
      }

      if (activeRoomIdRef.current) {
        await leaveRoom();
      }

      isJoiningRef.current = true;
      hasConfirmedPresenceRef.current = false;

      const peerId = `peer-${currentUser.account.toLowerCase().replace(/[^a-z0-9]/g, '')}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const sessionSeq = ++roomSessionSeqRef.current;
      activeRoomIdRef.current = roomId;
      myPeerIdRef.current = peerId;
      setActiveRoomId(roomId);
      setIsRoomMinimized(false);
      setMyPeerId(peerId);
      setConnectionState('connecting');
      setConnectionError(null);

      try {
        // Evict any previous / stale peer records for this same account (and expired ghosts) in Firebase
        let hasOtherActiveParticipants = false;
        try {
          const participantsSnap = await get(
            ref(database, `${MEETINGS_ROOT_NODE}/rooms/${roomId}/participants`)
          );
          if (participantsSnap.exists()) {
            const existingMap = participantsSnap.val() as Record<string, MeetingParticipant>;
            const myAccLower = currentUser.account.trim().toLowerCase();
            const staleDeletions: Promise<void>[] = [];
            Object.entries(existingMap || {}).forEach(([existingPeerId, p]) => {
              if (existingPeerId === peerId) return;
              const pAcc = typeof p?.account === 'string' ? p.account.trim().toLowerCase() : '';
              const lastSeen = p?.lastHeartbeat || p?.joinedAt || 0;
              const isStale = !pAcc || (lastSeen > 0 && Date.now() - lastSeen >= STALE_PARTICIPANT_MS);
              if (pAcc === myAccLower || isStale) {
                staleDeletions.push(
                  remove(
                    ref(database, `${MEETINGS_ROOT_NODE}/rooms/${roomId}/participants/${existingPeerId}`)
                  ).catch(() => {})
                );
              } else {
                hasOtherActiveParticipants = true;
              }
            });
            if (staleDeletions.length > 0) {
              await Promise.all(staleDeletions);
            }
          }
        } catch {}

        // If nobody else is currently in this room, ensure a leftover whiteboard state never auto-opens
        if (!hasOtherActiveParticipants && dbRoomsMap[roomId]?.whiteboardMeta?.isOpen) {
          const resetNow = Date.now();
          setDbRoomsMap((prev) => {
            const existing = prev[roomId];
            if (!existing?.whiteboardMeta?.isOpen) return prev;
            return {
              ...prev,
              [roomId]: {
                ...existing,
                whiteboardMeta: {
                  ...existing.whiteboardMeta,
                  isOpen: false,
                  updatedAt: resetNow,
                },
              },
            };
          });
          update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${roomId}/whiteboardMeta`), {
            isOpen: false,
            updatedAt: resetNow,
          }).catch(() => {});
        }

        // Abort safely if unmounted or left room during async setup
        if (roomSessionSeqRef.current !== sessionSeq || myPeerIdRef.current !== peerId) {
          isJoiningRef.current = false;
          return false;
        }

        // Ensure room metadata exists in Firebase if joining a permanent room for the first time
        if (!dbRoomsMap[roomId]) {
          const fallbackRoom = rooms.find((r) => r.id === roomId);
          await update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${roomId}`), {
            id: roomId,
            title: roomMeta?.title || fallbackRoom?.title || 'Phòng họp Saho Task',
            kind: roomMeta?.kind || fallbackRoom?.kind || 'team',
            roleCode: roomMeta?.roleCode || fallbackRoom?.roleCode || null,
            isPermanent: Boolean(roomMeta?.isPermanent ?? fallbackRoom?.isPermanent),
            description: roomMeta?.description || fallbackRoom?.description || '',
            createdByAccount: roomMeta?.createdByAccount || fallbackRoom?.createdByAccount || currentUser.account,
            createdByName: roomMeta?.createdByName || fallbackRoom?.createdByName || currentUser.name,
            createdAt: roomMeta?.createdAt || fallbackRoom?.createdAt || Date.now(),
            updatedAt: Date.now(),
          });
          if (roomSessionSeqRef.current !== sessionSeq || myPeerIdRef.current !== peerId) {
            isJoiningRef.current = false;
            return false;
          }
        }

        // 1. Pre-fetch & cache ICE servers (Cloudflare TURN + STUN).
        // Both Publish & Subscribe SFU sessions are created lazily right when tracks are
        // published/subscribed so Cloudflare never 410-expires idle sessions while alone in a room.
        const iceServers = await fetchIceServers();
        iceServersRef.current = iceServers;

        if (roomSessionSeqRef.current !== sessionSeq || myPeerIdRef.current !== peerId) {
          isJoiningRef.current = false;
          return false;
        }

        // 2. Request Microphone (joins MUTED by default; camera OFF by default — user unmutes when ready)
        setUiSoundSinkId(selectedAudioOutputDeviceIdRef.current);
        let micStream: MediaStream | null = null;
        try {
          const rawMicStream = await acquirePreferredMicStream();
          // Route through real-time Web Audio gain + noise gate processor (muted by default)
          micStream = buildProcessedMicStream(rawMicStream, true);
          setHasMicPermission(true);
          setIsMuted(true);
          localAudioStreamRef.current = micStream;
          registerAudioStreamForMixerAndMeter(peerId, micStream);
          void refreshMediaDevices();
        } catch (micErr) {
          console.warn('[Meeting] Mic unavailable, joining listen-only:', micErr);
          setHasMicPermission(false);
          setIsMuted(true);
        }

        // Abort safely if unmounted or left room while requesting microphone
        if (roomSessionSeqRef.current !== sessionSeq || myPeerIdRef.current !== peerId) {
          rawMicStreamRef.current?.getTracks().forEach((t) => t.stop());
          rawMicStreamRef.current = null;
          micStream?.getTracks().forEach((t) => t.stop());
          localAudioStreamRef.current = null;
          isJoiningRef.current = false;
          return false;
        }

        // 3. Register participant presence + onDisconnect auto-cleanup in Firebase
        const participantRef = ref(
          database,
          `${MEETINGS_ROOT_NODE}/rooms/${roomId}/participants/${peerId}`
        );
        try {
          await onDisconnect(participantRef).remove();
        } catch {}

        if (roomSessionSeqRef.current !== sessionSeq || myPeerIdRef.current !== peerId) {
          rawMicStreamRef.current?.getTracks().forEach((t) => t.stop());
          rawMicStreamRef.current = null;
          micStream?.getTracks().forEach((t) => t.stop());
          localAudioStreamRef.current = null;
          isJoiningRef.current = false;
          return false;
        }

        const initialParticipant: MeetingParticipant = {
          peerId,
          account: currentUser.account,
          name: currentUser.name || currentUser.account,
          role: currentUser.role,
          specializations: currentUser.specializations || [],
          avatar: currentUser.avatarUrl || '',
          sessionId: '',
          joinedAt: Date.now(),
          lastHeartbeat: Date.now(),
          isMuted: true,
          isHandRaised: false,
          isScreenSharing: false,
          isCameraOn: false,
          isRecording: false,
        };
        await set(participantRef, initialParticipant);

        if (roomSessionSeqRef.current !== sessionSeq || myPeerIdRef.current !== peerId) {
          remove(participantRef).catch(() => {});
          rawMicStreamRef.current?.getTracks().forEach((t) => t.stop());
          rawMicStreamRef.current = null;
          localAudioStreamRef.current?.getTracks().forEach((t) => t.stop());
          localAudioStreamRef.current = null;
          isJoiningRef.current = false;
          return false;
        }

        // 4. Mark connected — SFU publish/subscribe activates automatically ONLY when >= 1 other peer is present
        setCallStartedAt(Date.now());
        setConnectionState('connected');
        isJoiningRef.current = false;
        preloadQuackBuffer();
        if (!isSpeakerMutedRef.current) {
          playMeetingJoinSound();
        }

        // 6. Start heartbeat & voice-activity detection loop
        heartbeatIntervalRef.current = setInterval(() => {
          if (roomSessionSeqRef.current !== sessionSeq || !activeRoomIdRef.current) return;
          const rId = activeRoomIdRef.current;
          const pId = myPeerIdRef.current;
          if (!rId || !pId) return;
          update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
            lastHeartbeat: Date.now(),
          }).catch(() => {});
        }, HEARTBEAT_INTERVAL_MS);

        const dataBuf = new Uint8Array(128);
        speakingIntervalRef.current = setInterval(() => {
          if (roomSessionSeqRef.current !== sessionSeq || !activeRoomIdRef.current) return;
          const nextSpeaking = new Set<string>();
          analyserMapRef.current.forEach((analyser, pid) => {
            analyser.getByteFrequencyData(dataBuf);
            let sum = 0;
            for (let i = 0; i < dataBuf.length; i++) sum += dataBuf[i];
            const avg = sum / dataBuf.length;
            if (avg > 14) {
              if (pid === myPeerIdRef.current) {
                const track = localAudioStreamRef.current?.getAudioTracks()[0];
                if (track && track.enabled) nextSpeaking.add(pid);
              } else {
                nextSpeaking.add(pid);
              }
            }
          });
          setSpeakingPeerIds((prev) => {
            if (prev.size === nextSpeaking.size && Array.from(prev).every((id) => nextSpeaking.has(id))) {
              return prev;
            }
            return nextSpeaking;
          });

          // Record lightweight live speaker timeline while AI audio capture is running
          if (aiAudioRecorderRef.current && aiCaptureStartedAtRef.current > 0 && nextSpeaking.size > 0) {
            const elapsedSec = Math.max(0, Math.floor((Date.now() - aiCaptureStartedAtRef.current) / 1000));
            const pMap = activeParticipantsByPeerRef.current;
            const speakerLabels = Array.from(nextSpeaking)
              .map((pid) => {
                const p = pMap[pid];
                if (!p) return '';
                return `${p.name || p.account} (@${p.account})`;
              })
              .filter(Boolean);

            if (speakerLabels.length > 0) {
              const label = speakerLabels.join(', ');
              const timeline = aiSpeakerTimelineRef.current;
              const last = timeline[timeline.length - 1];
              if (last && last.speaker === label && elapsedSec - last.endSec <= 3) {
                last.endSec = elapsedSec;
              } else if (timeline.length < 180) {
                timeline.push({ speaker: label, startSec: elapsedSec, endSec: elapsedSec });
              }
            }
          }
        }, 260);

        return true;
      } catch (err: any) {
        isJoiningRef.current = false;
        console.error('[Meeting] Failed to join room:', err);
        if (roomSessionSeqRef.current === sessionSeq) {
          const msg = err?.message || 'Không thể kết nối phòng họp.';
          setConnectionError(msg);
          setConnectionState('error');
          await leaveRoom();
        }
        return false;
      }
    },
    [
      currentUser,
      canUseMeetings,
      connectionState,
      leaveRoom,
      dbRoomsMap,
      rooms,
      attachRemoteAudioElement,
      registerAudioStreamForMixerAndMeter,
      publishLocalTracks,
      acquirePreferredMicStream,
      refreshMediaDevices,
    ]
  );

  // Listen for remote "move me to another room" commands issued by Admin/PO/PM/Leader
  useEffect(() => {
    if (!activeRoom || !myPeerId) return;
    const me = activeRoom.participants?.[myPeerId];
    if (
      !me?.moveCommandAt ||
      !me.moveCommandTargetRoomId ||
      me.moveCommandAt <= lastHandledMoveCmdRef.current
    ) {
      return;
    }
    lastHandledMoveCmdRef.current = me.moveCommandAt;

    // Ignore stale commands older than 30s or targeting the room we're already in
    if (Date.now() - me.moveCommandAt > 30_000) return;
    const targetRoomId = me.moveCommandTargetRoomId;
    if (targetRoomId === activeRoom.id) return;

    const targetRoom = rooms.find((r) => r.id === targetRoomId);
    const targetTitle = me.moveCommandTargetRoomTitle || targetRoom?.title || 'phòng họp khác';
    sahoToast.info(
      `Đã chuyển sang ${targetTitle}`,
      `${me.moveCommandBy || 'Quản trị viên'} vừa chuyển bạn sang phòng "${targetTitle}".`
    );
    void joinRoom(targetRoomId, targetRoom);
  }, [activeRoom, myPeerId, rooms, joinRoom]);

  // Move a participant (self or another user) to a different meeting room
  const moveParticipantToRoom = useCallback(
    async (
      fromRoomId: string,
      targetPeerId: string,
      targetRoomId: string
    ): Promise<boolean> => {
      if (!currentUser || !fromRoomId || !targetPeerId || !targetRoomId) return false;
      if (fromRoomId === targetRoomId) return false;

      const sourceRoom = rooms.find((r) => r.id === fromRoomId) || dbRoomsMap[fromRoomId];
      const targetRoom = rooms.find((r) => r.id === targetRoomId) || dbRoomsMap[targetRoomId];
      const targetParticipant = sourceRoom?.participants?.[targetPeerId];
      if (!sourceRoom || !targetRoom || !targetParticipant) return false;

      const myAccLower = currentUser.account.trim().toLowerCase();
      const targetAccLower = (targetParticipant.account || '').trim().toLowerCase();
      const isMovingSelf =
        targetPeerId === myPeerIdRef.current || targetAccLower === myAccLower;

      if (!isMovingSelf) {
        const canMoveOthers =
          isUserAdminOrPO(currentUser) ||
          isUserAdminOrPM(currentUser) ||
          currentUser.role === 'Leader' ||
          hasPermission('meeting_edit', currentUser);
        if (!canMoveOthers) {
          sahoToast.error(
            'Không có quyền',
            'Chỉ Admin, PO, PM hoặc Leader mới có thể chuyển người khác sang phòng khác.'
          );
          return false;
        }
      }

      const moverAccess = canUserAccessMeetingRoom(
        targetRoom,
        currentUser.account,
        schedulesRef.current,
        Date.now()
      );
      if (!moverAccess.allowed) {
        sahoToast.error(
          'Không thể chuyển phòng',
          moverAccess.reason || 'Bạn không có quyền truy cập phòng đích.'
        );
        return false;
      }

      // If moving someone else into a Private room they aren't invited to yet, grant access automatically
      if (!isMovingSelf && targetRoom.isPrivate) {
        const targetAccess = canUserAccessMeetingRoom(
          targetRoom,
          targetParticipant.account,
          schedulesRef.current,
          Date.now()
        );
        if (!targetAccess.allowed) {
          const existingAllowed = Array.isArray(targetRoom.allowedAccounts)
            ? [...targetRoom.allowedAccounts]
            : [];
          if (!existingAllowed.some((a) => a.trim().toLowerCase() === targetAccLower)) {
            existingAllowed.push(targetParticipant.account);
            try {
              await update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${targetRoom.id}`), {
                allowedAccounts: existingAllowed,
              });
            } catch {}
          }
        }
      }

      if (isMovingSelf) {
        return await joinRoom(targetRoom.id, targetRoom);
      }

      try {
        await update(
          ref(database, `${MEETINGS_ROOT_NODE}/rooms/${fromRoomId}/participants/${targetPeerId}`),
          {
            moveCommandAt: Date.now(),
            moveCommandBy: currentUser.name || currentUser.account,
            moveCommandTargetRoomId: targetRoom.id,
            moveCommandTargetRoomTitle: targetRoom.title,
          }
        );
        sahoToast.success(
          'Đã chuyển phòng',
          `Đang chuyển ${targetParticipant.name || targetParticipant.account} sang "${targetRoom.title}".`
        );
        return true;
      } catch (err) {
        console.warn('[Meeting] Failed to move participant:', err);
        sahoToast.error('Không thể chuyển phòng', 'Vui lòng thử lại.');
        return false;
      }
    },
    [currentUser, rooms, dbRoomsMap, hasPermission, joinRoom]
  );

  // Toggle Microphone Mute
  const toggleMute = useCallback(async () => {
    const rId = activeRoomIdRef.current;
    const pId = myPeerIdRef.current;
    if (!rId || !pId) return;

    // Ensure mic volume is never stuck at 0% when user turns their mic ON
    const ensureNonZeroMicVolume = () => {
      if (micVolumeRef.current <= 0) {
        const restored =
          lastNonZeroMicVolumeRef.current > 0 ? lastNonZeroMicVolumeRef.current : 1;
        setMicVolume(restored);
      }
    };

    // If joined listen-only OR raw mic track died (e.g. headset disconnected), request a fresh mic stream now
    const hasLiveRawMic = Boolean(
      localAudioStreamRef.current &&
        rawMicStreamRef.current &&
        rawMicStreamRef.current.getAudioTracks().some((t) => t.readyState === 'live')
    );
    if (!hasLiveRawMic) {
      try {
        ensureNonZeroMicVolume();
        if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
          await audioContextRef.current.resume().catch(() => {});
        }
        const rawStream = await acquirePreferredMicStream();
        const micStream = buildProcessedMicStream(rawStream, false);
        localAudioStreamRef.current = micStream;
        setHasMicPermission(true);
        setIsMuted(false);
        registerAudioStreamForMixerAndMeter(pId, micStream);
        const track = micStream.getAudioTracks()[0];
        if (track) {
          const existingMicTx = localTransceiversRef.current['mic-audio'];
          if (existingMicTx?.sender) {
            await existingMicTx.sender.replaceTrack(track);
          } else {
            await publishLocalTracks([
              { track, trackName: 'mic-audio', kind: 'audio', maxBitrate: 48_000 },
            ]);
          }
        }
        refreshMediaDevices();
        update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
          isMuted: false,
        }).catch(() => {});
      } catch (err) {
        console.warn('[Meeting] Microphone permission denied or unavailable:', err);
        sahoToast.error(
          'Không bật được micro',
          'Hãy kiểm tra quyền micro hoặc thiết bị đầu vào đang kết nối.'
        );
      }
      return;
    }

    const nextMuted = !isMuted;
    if (!nextMuted) {
      ensureNonZeroMicVolume();
      if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
        await audioContextRef.current.resume().catch(() => {});
      }
    }
    if (rawMicStreamRef.current) {
      rawMicStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted || isTestingMicRef.current;
      });
    }
    localAudioStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    if (nextMuted && !isTestingMicRef.current) {
      setMicInputLevel(0);
    }
    setIsMuted(nextMuted);
    update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
      isMuted: nextMuted,
    }).catch(() => {});
  }, [
    isMuted,
    acquirePreferredMicStream,
    buildProcessedMicStream,
    publishLocalTracks,
    registerAudioStreamForMixerAndMeter,
    refreshMediaDevices,
    setMicVolume,
  ]);

  const toggleSpeakerMute = useCallback(() => {
    setIsSpeakerMuted((prev) => !prev);
  }, []);

  const captureScreenDisplayStream = useCallback(async (options?: ScreenShareOptions) => {
    const preferCurrentTab = Boolean(options?.preferCurrentTab);
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        frameRate: { ideal: 15, max: 20 },
        width: { ideal: 1920, max: 1920 },
        height: { ideal: 1080, max: 1080 },
      },
      // Google Meet Web echo-prevention strategy:
      // 1. Regular picker excludes THIS Saho Task tab (`selfBrowserSurface: 'exclude'`) so users
      //    never accidentally share this meeting tab with tab audio enabled.
      // 2. Dedicated "Chia sẻ chính tab Saho Task này" (`preferCurrentTab: true`) forces `audio: false`.
      // 3. For other browser tabs (YouTube, Figma, Web apps), browser isolates that tab's audio cleanly
      //    with zero remote voice echo (`suppressLocalAudioPlayback: false` keeps local sound working).
      // 4. For Entire Screen / Window captures, request `restrictOwnAudio: true` (Chrome/Edge 141+);
      //    if the browser does not confirm OS-level self-audio exclusion, strip the loopback audio track
      //    so remote participants NEVER hear their own voices echoed back.
      audio: preferCurrentTab
        ? false
        : {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: 2,
            restrictOwnAudio: true,
            suppressLocalAudioPlayback: false,
          },
      systemAudio: 'include',
      windowAudio: 'window',
      selfBrowserSurface: preferCurrentTab ? 'include' : 'exclude',
      ...(preferCurrentTab ? { preferCurrentTab: true } : {}),
    } as any);

    const videoTrack = stream.getVideoTracks()[0];
    const audioTrack = stream.getAudioTracks()[0];
    if (videoTrack && audioTrack) {
      const videoSettings = (videoTrack.getSettings?.() || {}) as Record<string, any>;
      const audioSettings = (audioTrack.getSettings?.() || {}) as Record<string, any>;
      const displaySurface = videoSettings.displaySurface as string | undefined;
      const isIsolatedBrowserTab = displaySurface === 'browser';
      const hasOwnAudioExclusion = audioSettings.restrictOwnAudio === true;

      if (!isIsolatedBrowserTab && !hasOwnAudioExclusion) {
        console.info(
          '[Meeting] Stripped system/window loopback audio (restrictOwnAudio unsupported) to prevent remote voice echo.'
        );
        stream.removeTrack(audioTrack);
        try {
          audioTrack.stop();
        } catch {}
      }
    }

    return stream;
  }, []);

  const attachScreenEndedHandler = useCallback(
    (displayStream: MediaStream, videoTrack: MediaStreamTrack) => {
      videoTrack.onended = () => {
        // Ignore ended events from an older stream after switchScreenShare swapped to a new one
        if (localScreenStreamRef.current !== displayStream) return;
        const toClose = [...localScreenTrackNamesRef.current];
        localScreenTrackNamesRef.current = [];
        detachAuxiliaryAudioFromMixer('local-screen-audio');
        unpublishLocalTracks(toClose).catch(() => {});
        displayStream.getTracks().forEach((t) => t.stop());
        localScreenStreamRef.current = null;
        setLocalScreenStream(null);
        setIsScreenSharing(false);
        if (activeRoomIdRef.current && myPeerIdRef.current) {
          update(
            ref(
              database,
              `${MEETINGS_ROOT_NODE}/rooms/${activeRoomIdRef.current}/participants/${myPeerIdRef.current}`
            ),
            { isScreenSharing: false }
          ).catch(() => {});
        }
      };
    },
    [detachAuxiliaryAudioFromMixer, unpublishLocalTracks]
  );

  // Start fresh screen share and publish to SFU
  const startNewScreenShare = useCallback(
    async (options?: ScreenShareOptions) => {
      const rId = activeRoomIdRef.current;
      const pId = myPeerIdRef.current;
      if (!rId || !pId) return;

      const displayStream = await captureScreenDisplayStream(options);
      const videoTrack = displayStream.getVideoTracks()[0];
      if (!videoTrack) return;
      try {
        (videoTrack as any).contentHint = 'detail';
      } catch {}

      localScreenStreamRef.current = displayStream;
      setLocalScreenStream(displayStream);
      setIsScreenSharing(true);

      const tag = Date.now().toString(36);
      const screenVideoName = `screen-video-${tag}`;
      const screenAudioName = `screen-audio-${tag}`;
      const createdTrackNames = [screenVideoName];

      const publishItems: Array<{
        track: MediaStreamTrack;
        trackName: string;
        kind: MeetingPublishedTrack['kind'];
        maxBitrate?: number;
      }> = [
        {
          track: videoTrack,
          trackName: screenVideoName,
          kind: 'screen-video',
          maxBitrate: 1_200_000, // 1.2 Mbps max for sharp text/Figma
        },
      ];

      const sysAudioTrack = displayStream.getAudioTracks()[0];
      if (sysAudioTrack) {
        createdTrackNames.push(screenAudioName);
        attachAuxiliaryAudioToMixer('local-screen-audio', sysAudioTrack);
        publishItems.push({
          track: sysAudioTrack,
          trackName: screenAudioName,
          kind: 'screen-audio',
          maxBitrate: 128_000,
        });
      }

      localScreenTrackNamesRef.current = createdTrackNames;
      await publishLocalTracks(publishItems);

      update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
        isScreenSharing: true,
      }).catch(() => {});

      attachScreenEndedHandler(displayStream, videoTrack);
    },
    [
      captureScreenDisplayStream,
      attachAuxiliaryAudioToMixer,
      publishLocalTracks,
      attachScreenEndedHandler,
    ]
  );

  // Toggle Screen Share (15fps, detail hint, max 1.2 Mbps for crisp code/Figma + minimal GB usage)
  const toggleScreenShare = useCallback(
    async (options?: ScreenShareOptions) => {
      const rId = activeRoomIdRef.current;
      const pId = myPeerIdRef.current;
      if (!rId || !pId) return;

      if (isScreenSharing) {
        const stream = localScreenStreamRef.current;
        const toClose = [...localScreenTrackNamesRef.current];
        localScreenTrackNamesRef.current = [];
        detachAuxiliaryAudioFromMixer('local-screen-audio');
        await unpublishLocalTracks(toClose);
        if (stream) {
          stream.getTracks().forEach((t) => {
            t.onended = null;
            t.stop();
          });
        }
        localScreenStreamRef.current = null;
        setLocalScreenStream(null);
        setIsScreenSharing(false);
        update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
          isScreenSharing: false,
        }).catch(() => {});
        return;
      }

      try {
        await startNewScreenShare(options);
      } catch (err: any) {
        if (err?.name !== 'NotAllowedError') {
          console.warn('[Meeting] Screen share failed:', err);
        }
      }
    },
    [
      isScreenSharing,
      startNewScreenShare,
      unpublishLocalTracks,
      detachAuxiliaryAudioFromMixer,
    ]
  );

  // Seamlessly switch screen share source while already sharing (uses RTCRtpSender.replaceTrack
  // with zero SFU renegotiation; if user cancels the picker, the current share continues untouched!)
  const switchScreenShare = useCallback(
    async (options?: ScreenShareOptions) => {
      const rId = activeRoomIdRef.current;
      const pId = myPeerIdRef.current;
      if (!rId || !pId) return;

      const oldStream = localScreenStreamRef.current;
      if (!oldStream) {
        try {
          await startNewScreenShare(options);
        } catch (err: any) {
          if (err?.name !== 'NotAllowedError') {
            console.warn('[Meeting] Screen share failed:', err);
          }
        }
        return;
      }

      try {
        // Prompt user FIRST before touching the existing stream so Cancel keeps current share alive!
        const newStream = await captureScreenDisplayStream(options);
        const newVideoTrack = newStream.getVideoTracks()[0];
        if (!newVideoTrack) {
          newStream.getTracks().forEach((t) => t.stop());
          return;
        }
        try {
          (newVideoTrack as any).contentHint = 'detail';
        } catch {}

        const newSysAudioTrack = newStream.getAudioTracks()[0] || null;
        const existingNames = [...localScreenTrackNamesRef.current];
        const existingVideoName = existingNames.find((n) => n.startsWith('screen-video-'));
        const existingAudioName = existingNames.find((n) => n.startsWith('screen-audio-'));
        const videoTx = existingVideoName ? localTransceiversRef.current[existingVideoName] : undefined;
        const canReplaceInPlace = Boolean(
          videoTx?.sender && pubPcRef.current && pubPcRef.current.signalingState !== 'closed'
        );

        let replacedInPlace = false;
        if (canReplaceInPlace && videoTx?.sender) {
          try {
            await videoTx.sender.replaceTrack(newVideoTrack);
            replacedInPlace = true;

            // Synchronize optional screen audio track cleanly
            const audioTx = existingAudioName
              ? localTransceiversRef.current[existingAudioName]
              : undefined;
            if (existingAudioName && audioTx?.sender && newSysAudioTrack) {
              await audioTx.sender.replaceTrack(newSysAudioTrack);
              attachAuxiliaryAudioToMixer('local-screen-audio', newSysAudioTrack);
            } else if (existingAudioName && !newSysAudioTrack) {
              detachAuxiliaryAudioFromMixer('local-screen-audio');
              await unpublishLocalTracks([existingAudioName]);
              localScreenTrackNamesRef.current = localScreenTrackNamesRef.current.filter(
                (n) => n !== existingAudioName
              );
            } else if (!existingAudioName && newSysAudioTrack) {
              const newAudioName = `screen-audio-${Date.now().toString(36)}`;
              attachAuxiliaryAudioToMixer('local-screen-audio', newSysAudioTrack);
              localScreenTrackNamesRef.current = [
                ...localScreenTrackNamesRef.current,
                newAudioName,
              ];
              await publishLocalTracks([
                {
                  track: newSysAudioTrack,
                  trackName: newAudioName,
                  kind: 'screen-audio',
                  maxBitrate: 128_000,
                },
              ]);
            }
          } catch (replaceErr) {
            console.warn('[Meeting] replaceTrack failed during screen switch, falling back:', replaceErr);
            replacedInPlace = false;
          }
        }

        // Fallback: republish fresh tracks if in-place replace wasn't possible
        if (!replacedInPlace) {
          localScreenTrackNamesRef.current = [];
          detachAuxiliaryAudioFromMixer('local-screen-audio');
          if (existingNames.length > 0) {
            await unpublishLocalTracks(existingNames);
          }

          const tag = Date.now().toString(36);
          const screenVideoName = `screen-video-${tag}`;
          const screenAudioName = `screen-audio-${tag}`;
          const createdTrackNames = [screenVideoName];
          const publishItems: Array<{
            track: MediaStreamTrack;
            trackName: string;
            kind: MeetingPublishedTrack['kind'];
            maxBitrate?: number;
          }> = [
            {
              track: newVideoTrack,
              trackName: screenVideoName,
              kind: 'screen-video',
              maxBitrate: 1_200_000,
            },
          ];
          if (newSysAudioTrack) {
            createdTrackNames.push(screenAudioName);
            attachAuxiliaryAudioToMixer('local-screen-audio', newSysAudioTrack);
            publishItems.push({
              track: newSysAudioTrack,
              trackName: screenAudioName,
              kind: 'screen-audio',
              maxBitrate: 128_000,
            });
          }
          localScreenTrackNamesRef.current = createdTrackNames;
          await publishLocalTracks(publishItems);
        }

        // Update state & stop old stream cleanly without triggering old onended handler
        localScreenStreamRef.current = newStream;
        setLocalScreenStream(newStream);
        setIsScreenSharing(true);
        attachScreenEndedHandler(newStream, newVideoTrack);

        oldStream.getTracks().forEach((t) => {
          t.onended = null;
          t.stop();
        });
      } catch (err: any) {
        if (err?.name !== 'NotAllowedError') {
          console.warn('[Meeting] Switch screen share failed:', err);
        }
      }
    },
    [
      startNewScreenShare,
      captureScreenDisplayStream,
      attachAuxiliaryAudioToMixer,
      detachAuxiliaryAudioFromMixer,
      unpublishLocalTracks,
      publishLocalTracks,
      attachScreenEndedHandler,
    ]
  );

  // Optional Camera Toggle (off by default, capped at 480p / 450kbps to protect bandwidth)
  const toggleCamera = useCallback(async () => {
    const rId = activeRoomIdRef.current;
    const pId = myPeerIdRef.current;
    if (!rId || !pId) return;

    if (isCameraOn) {
      const camTrackName = localCameraTrackNameRef.current;
      localCameraTrackNameRef.current = null;
      if (camTrackName) {
        await unpublishLocalTracks([camTrackName]);
      }
      if (localCameraStreamRef.current) {
        localCameraStreamRef.current.getTracks().forEach((t) => t.stop());
        localCameraStreamRef.current = null;
      }
      setLocalCameraStream(null);
      setIsCameraOn(false);
      update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
        isCameraOn: false,
      }).catch(() => {});
      return;
    }

    try {
      const camStream = await acquirePreferredCameraStream();
      const vTrack = camStream.getVideoTracks()[0];
      if (!vTrack) return;
      void refreshMediaDevices();

      localCameraStreamRef.current = camStream;
      setLocalCameraStream(camStream);
      setIsCameraOn(true);

      const camTrackName = `camera-video-${Date.now().toString(36)}`;
      localCameraTrackNameRef.current = camTrackName;

      await publishLocalTracks([
        {
          track: vTrack,
          trackName: camTrackName,
          kind: 'camera-video',
          maxBitrate: 450_000,
        },
      ]);

      update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
        isCameraOn: true,
      }).catch(() => {});
    } catch (err) {
      console.warn('[Meeting] Camera enable failed:', err);
    }
  }, [
    isCameraOn,
    acquirePreferredCameraStream,
    refreshMediaDevices,
    publishLocalTracks,
    unpublishLocalTracks,
  ]);

  // Hot-swap Microphone source without interrupting Cloudflare SFU call
  const selectAudioDevice = useCallback(
    async (deviceId: string) => {
      const cleanId = (deviceId || '').trim();
      const label = cleanId
        ? audioDevicesRef.current.find((d) => d.deviceId === cleanId)?.label?.trim() || ''
        : '';
      const nextPref: SavedMediaDevicePref = { deviceId: cleanId, label };
      preferredDevicesRef.current.mic = nextPref;
      setSelectedAudioDeviceId(cleanId);
      selectedAudioDeviceIdRef.current = cleanId;
      writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { mic: nextPref });

      const pId = myPeerIdRef.current;
      const rId = activeRoomIdRef.current;
      if (!pId || !rId) return;

      const baseAudio: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: !isAiNoiseSuppressionRef.current,
        autoGainControl: true,
      };

      try {
        let newRawStream: MediaStream;
        try {
          newRawStream = await navigator.mediaDevices.getUserMedia({
            audio: cleanId ? { ...baseAudio, deviceId: { exact: cleanId } } : baseAudio,
            video: false,
          });
        } catch (exactErr) {
          if (!cleanId) throw exactErr;
          console.warn('[Meeting] Selected microphone unavailable, falling back to default:', exactErr);
          newRawStream = await navigator.mediaDevices.getUserMedia({
            audio: baseAudio,
            video: false,
          });
          setSelectedAudioDeviceId('');
          selectedAudioDeviceIdRef.current = '';
          sahoToast.info(
            'Thiết bị micro không khả dụng',
            'Đã tự động chuyển về micro mặc định của hệ thống.'
          );
        }

        const processedStream = buildProcessedMicStream(newRawStream, isMuted);
        const newTrack = processedStream.getAudioTracks()[0];
        if (!newTrack) return;

        const prevProcessed = localAudioStreamRef.current;
        localAudioStreamRef.current = processedStream;
        setHasMicPermission(true);

        const micTx = localTransceiversRef.current['mic-audio'];
        if (micTx?.sender) {
          if (micTx.sender.track !== newTrack) {
            await micTx.sender.replaceTrack(newTrack);
          }
        } else {
          await publishLocalTracks([
            { track: newTrack, trackName: 'mic-audio', kind: 'audio', maxBitrate: 48_000 },
          ]);
        }

        if (prevProcessed && prevProcessed !== processedStream) {
          prevProcessed.getTracks().forEach((t) => t.stop());
        }
        await refreshMediaDevices();
        registerAudioStreamForMixerAndMeter(pId, processedStream);
      } catch (err) {
        console.warn('[Meeting] Switch microphone failed:', err);
      }
    },
    [isMuted, buildProcessedMicStream, publishLocalTracks, registerAudioStreamForMixerAndMeter, refreshMediaDevices]
  );

  // Hot-swap Camera source seamlessly
  const selectVideoDevice = useCallback(
    async (deviceId: string) => {
      const cleanId = (deviceId || '').trim();
      const label = cleanId
        ? videoDevicesRef.current.find((d) => d.deviceId === cleanId)?.label?.trim() || ''
        : '';
      const nextPref: SavedMediaDevicePref = { deviceId: cleanId, label };
      preferredDevicesRef.current.camera = nextPref;
      setSelectedVideoDeviceId(cleanId);
      selectedVideoDeviceIdRef.current = cleanId;
      writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { camera: nextPref });

      if (!isCameraOn) {
        return;
      }

      const baseVideo: MediaTrackConstraints = {
        width: { ideal: 640 },
        height: { ideal: 360 },
        frameRate: { ideal: 15, max: 20 },
      };

      try {
        let newStream: MediaStream;
        try {
          newStream = await navigator.mediaDevices.getUserMedia({
            video: cleanId ? { ...baseVideo, deviceId: { exact: cleanId } } : baseVideo,
            audio: false,
          });
        } catch (exactErr) {
          if (!cleanId) throw exactErr;
          console.warn('[Meeting] Selected camera unavailable, falling back to default:', exactErr);
          newStream = await navigator.mediaDevices.getUserMedia({
            video: baseVideo,
            audio: false,
          });
          setSelectedVideoDeviceId('');
          selectedVideoDeviceIdRef.current = '';
          sahoToast.info(
            'Camera không khả dụng',
            'Đã tự động chuyển về camera mặc định của hệ thống.'
          );
        }

        const newTrack = newStream.getVideoTracks()[0];
        if (!newTrack) return;

        const oldStream = localCameraStreamRef.current;
        localCameraStreamRef.current = newStream;
        setLocalCameraStream(newStream);

        const camName = localCameraTrackNameRef.current;
        const camTx = camName ? localTransceiversRef.current[camName] : undefined;
        if (camTx?.sender) {
          await camTx.sender.replaceTrack(newTrack);
        }

        if (oldStream) {
          oldStream.getTracks().forEach((t) => t.stop());
        }
        await refreshMediaDevices();
      } catch (err) {
        console.warn('[Meeting] Switch camera failed:', err);
      }
    },
    [isCameraOn, refreshMediaDevices]
  );

  const selectAudioOutputDevice = useCallback(
    async (deviceId: string) => {
      const cleanId = (deviceId || '').trim();
      const label = cleanId
        ? audioOutputDevicesRef.current.find((d) => d.deviceId === cleanId)?.label?.trim() || ''
        : '';
      const nextPref: SavedMediaDevicePref = { deviceId: cleanId, label };
      preferredDevicesRef.current.speaker = nextPref;
      setSelectedAudioOutputDeviceId(cleanId);
      selectedAudioOutputDeviceIdRef.current = cleanId;
      writeMeetingMediaPrefs(mediaPrefsAccountRef.current, { speaker: nextPref });

      // Route all live remote voice, remote screen-audio, mic test & UI sound contexts immediately to the chosen speaker
      applySpeakerDeviceSink(cleanId);
    },
    [applySpeakerDeviceSink]
  );

  const testSpeakerOutput = useCallback(async () => {
    if (typeof window === 'undefined') return;
    if (speakerTestAudioElRef.current) {
      const el = speakerTestAudioElRef.current;
      speakerTestAudioElRef.current = null;
      try {
        el.onended = null;
        el.onerror = null;
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {}
    }
    if (speakerTestObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(speakerTestObjectUrlRef.current);
      } catch {}
      speakerTestObjectUrlRef.current = null;
    }
    try {
      const url = createSpeakerTestChimeUrl();
      const testEl = new Audio(url);
      testEl.volume = 0.9;
      speakerTestAudioElRef.current = testEl;
      speakerTestObjectUrlRef.current = url;
      const cleanup = () => {
        if (speakerTestAudioElRef.current === testEl) {
          speakerTestAudioElRef.current = null;
        }
        if (speakerTestObjectUrlRef.current === url) {
          speakerTestObjectUrlRef.current = null;
        }
        try {
          URL.revokeObjectURL(url);
        } catch {}
      };
      testEl.onended = cleanup;
      testEl.onerror = () => {
        if (speakerTestAudioElRef.current !== testEl) return;
        console.warn('[Meeting] Speaker test audio element error');
        cleanup();
        sahoToast.error(
          'Không phát được âm thanh kiểm tra',
          'Hãy kiểm tra lại thiết bị loa đang chọn hoặc cài đặt âm thanh hệ thống.'
        );
      };
      await applyAudioSinkIdAsync(testEl, selectedAudioOutputDeviceIdRef.current);
      if (speakerTestAudioElRef.current !== testEl) {
        cleanup();
        return;
      }
      await testEl.play();
    } catch (err) {
      console.warn('[Meeting] Speaker test failed:', err);
      sahoToast.error(
        'Không phát được âm thanh kiểm tra',
        'Hãy kiểm tra lại thiết bị loa đang chọn hoặc cài đặt âm thanh hệ thống.'
      );
    }
  }, []);

  const toggleHandRaise = useCallback(() => {
    const rId = activeRoomIdRef.current;
    const pId = myPeerIdRef.current;
    if (!rId || !pId) return;
    const next = !isHandRaised;
    setIsHandRaised(next);
    if (next) {
      prevHandRaisedPeersRef.current.add(pId);
      if (!isSpeakerMuted) {
        playHandRaiseChime();
      }
    } else {
      prevHandRaisedPeersRef.current.delete(pId);
    }
    update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
      isHandRaised: next,
    }).catch(() => {});
  }, [isHandRaised, isSpeakerMuted]);

  // Create custom meeting room (supports Private rooms with explicit invited allowlist)
  const createRoom = useCallback(
    async (input: CreateRoomInput): Promise<MeetingRoomRecord | null> => {
      if (!currentUser || !canUseMeetings) return null;
      const cleanTitle = input.title.trim();
      if (!cleanTitle) return null;

      const isPrivateRoom = Boolean(input.isPrivate);
      const dedupAllowedMap = new Map<string, string>();
      if (isPrivateRoom) {
        dedupAllowedMap.set(currentUser.account.trim().toLowerCase(), currentUser.account.trim());
        (input.allowedAccounts || []).forEach((acc) => {
          const clean = (acc || '').trim();
          if (clean) dedupAllowedMap.set(clean.toLowerCase(), clean);
        });
      }
      const allowedAccounts = Array.from(dedupAllowedMap.values());

      const id = `room-${slugifyRoomId(cleanTitle) || 'meet'}-${Date.now().toString(36).slice(-4)}`;
      const room: MeetingRoomRecord = {
        id,
        title: cleanTitle,
        kind: input.kind || 'urgent',
        roleCode: input.roleCode || '',
        isPermanent: false,
        isPrivate: isPrivateRoom,
        allowedAccounts,
        description: (input.description || '').trim(),
        relatedMilestoneId: input.relatedMilestoneId || '',
        relatedTaskId: input.relatedTaskId || '',
        createdByAccount: currentUser.account,
        createdByName: currentUser.name || currentUser.account,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        sharedNotes: '',
      };
      await set(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${id}`), room);

      // Notify invited members when a new Private room is created
      if (isPrivateRoom) {
        const myLower = currentUser.account.trim().toLowerCase();
        allowedAccounts.forEach((acc) => {
          if (acc.toLowerCase() === myLower) return;
          sendPushNotification({
            targetAccount: acc,
            title: `🔒 Phòng họp riêng tư mới: ${room.title}`,
            body: `${currentUser.name || currentUser.account} đã mời bạn vào phòng họp riêng tư "${room.title}".`,
            url: `/meetings/${encodeURIComponent(id)}`,
            senderAccount: currentUser.account,
            senderName: currentUser.name || currentUser.account,
            type: 'GENERAL',
          }).catch(() => {});
        });
      }

      return room;
    },
    [currentUser, canUseMeetings]
  );

  // Update room title, description & privacy/allowlist (allowed for users with meeting_edit OR the room's own creator)
  const updateRoom = useCallback(
    async (
      roomId: string,
      updates: {
        title: string;
        description: string;
        isPrivate?: boolean;
        allowedAccounts?: string[];
      },
      roomMeta?: Partial<MeetingRoomRecord>
    ): Promise<boolean> => {
      if (!currentUser || !canUseMeetings) return false;
      const existing = dbRoomsMap[roomId];
      const creatorAcc = (existing?.createdByAccount || roomMeta?.createdByAccount || '')
        .trim()
        .toLowerCase();
      const myAcc = (currentUser.account || '').trim().toLowerCase();
      const isCreator = Boolean(creatorAcc && creatorAcc !== 'system' && myAcc && creatorAcc === myAcc);
      if (!canEditMeetingRooms && !isCreator) return false;

      const cleanTitle = updates.title.trim();
      if (!cleanTitle) return false;
      const cleanDesc = updates.description.trim();

      const payload: Record<string, any> = {
        title: cleanTitle,
        description: cleanDesc,
        updatedAt: Date.now(),
      };

      if (updates.isPrivate !== undefined) {
        payload.isPrivate = Boolean(updates.isPrivate);
      }
      if (updates.allowedAccounts !== undefined) {
        const dedup = new Map<string, string>();
        const ownerAcc = existing?.createdByAccount || roomMeta?.createdByAccount || currentUser.account;
        if (ownerAcc && ownerAcc !== 'system') {
          dedup.set(ownerAcc.trim().toLowerCase(), ownerAcc.trim());
        }
        dedup.set(currentUser.account.trim().toLowerCase(), currentUser.account.trim());
        updates.allowedAccounts.forEach((acc) => {
          const clean = (acc || '').trim();
          if (clean) dedup.set(clean.toLowerCase(), clean);
        });
        payload.allowedAccounts = Array.from(dedup.values());
      }

      // If this permanent room hasn't been persisted to Firebase yet, include base metadata
      if (!existing) {
        payload.id = roomId;
        payload.kind = roomMeta?.kind || 'team';
        payload.roleCode = roomMeta?.roleCode || null;
        payload.isPermanent = Boolean(roomMeta?.isPermanent);
        payload.createdByAccount = roomMeta?.createdByAccount || 'system';
        payload.createdByName = roomMeta?.createdByName || 'Hệ thống';
        payload.createdAt = roomMeta?.createdAt || 0;
      }

      await update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${roomId}`), payload);
      return true;
    },
    [currentUser, canUseMeetings, canEditMeetingRooms, dbRoomsMap]
  );

  // Invite members directly into a meeting room (grants access to Private rooms & active Private schedules + notifies them)
  const inviteUsersToRoom = useCallback(
    async (roomId: string, accounts: string[]): Promise<boolean> => {
      if (!currentUser || !canUseMeetings || !roomId) return false;
      const cleanTargets = Array.from(
        new Map(
          (accounts || [])
            .map((a) => (a || '').trim())
            .filter(Boolean)
            .map((a) => [a.toLowerCase(), a] as const)
        ).values()
      );
      if (cleanTargets.length === 0) return false;

      const existingRoom = dbRoomsMap[roomId] || rooms.find((r) => r.id === roomId);
      const roomTitle = existingRoom?.title || roomId;

      // 1. Merge invited accounts into the room's allowedAccounts (critical for Private rooms)
      if (existingRoom?.isPrivate) {
        const merged = new Map<string, string>();
        if (existingRoom.createdByAccount && existingRoom.createdByAccount !== 'system') {
          merged.set(existingRoom.createdByAccount.trim().toLowerCase(), existingRoom.createdByAccount.trim());
        }
        (existingRoom.allowedAccounts || []).forEach((a) => {
          const c = (a || '').trim();
          if (c) merged.set(c.toLowerCase(), c);
        });
        cleanTargets.forEach((a) => merged.set(a.toLowerCase(), a));
        await update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${roomId}`), {
          allowedAccounts: Array.from(merged.values()),
          updatedAt: Date.now(),
        });
      }

      // 2. If there is an active or upcoming private/public schedule in this room, also add them to its invitedAccounts
      const nowMs = Date.now();
      const activeSched =
        getActiveScheduleForRoom(roomId, schedulesRef.current, nowMs) ||
        getActivePrivateScheduleForRoom(roomId, schedulesRef.current, nowMs);
      if (activeSched) {
        const mergedInv = new Map<string, string>();
        (activeSched.schedule.invitedAccounts || []).forEach((a) => {
          const c = (a || '').trim();
          if (c) mergedInv.set(c.toLowerCase(), c);
        });
        cleanTargets.forEach((a) => mergedInv.set(a.toLowerCase(), a));
        await update(
          ref(database, `${MEETINGS_ROOT_NODE}/schedules/${activeSched.schedule.id}`),
          {
            invitedAccounts: Array.from(mergedInv.values()),
            updatedAt: nowMs,
          }
        ).catch(() => {});
      }

      // 3. Send instant in-app bell + web push invite notification with direct join link
      const myLower = currentUser.account.trim().toLowerCase();
      const notifiedTargets = cleanTargets.filter((acc) => acc.toLowerCase() !== myLower);
      notifiedTargets.forEach((acc) => {
        sendPushNotification({
          targetAccount: acc,
          title: `📩 Mời tham gia phòng họp: ${roomTitle}`,
          body: `${currentUser.name || currentUser.account} mời bạn vào phòng họp "${roomTitle}" ngay bây giờ.`,
          url: `/meetings/${encodeURIComponent(roomId)}`,
          senderAccount: currentUser.account,
          senderName: currentUser.name || currentUser.account,
          type: 'GENERAL',
        }).catch(() => {});
      });

      sahoToast.success(
        `Đã gửi lời mời (${cleanTargets.length} thành viên)`,
        `Đã mời tham gia phòng họp "${roomTitle}".`
      );
      return true;
    },
    [currentUser, canUseMeetings, dbRoomsMap, rooms]
  );

  const deleteRoom = useCallback(async (roomId: string) => {
    if (!currentUser || !canUseMeetings) return;
    const existing = dbRoomsMap[roomId] || rooms.find((r) => r.id === roomId);
    const creatorAcc = (existing?.createdByAccount || '').trim().toLowerCase();
    const myAcc = (currentUser.account || '').trim().toLowerCase();
    const isCreator = Boolean(creatorAcc && creatorAcc !== 'system' && myAcc && creatorAcc === myAcc);
    if (!canDeleteMeetingRooms && !isCreator) return;
    if (activeRoomIdRef.current === roomId) {
      await leaveRoom();
    }
    const isSeededDefaultRoom = roomId === 'room-all-hands' || roomId.startsWith('room-team-');

    // Optimistic local state update for instant zero-lag removal
    setDbRoomsMap((prev) => {
      if (!prev[roomId]) return prev;
      const next = { ...prev };
      delete next[roomId];
      saveLocalMeetingRoomsCache(next);
      return next;
    });
    if (isSeededDefaultRoom) {
      setDeletedDefaultRoomsMap((prev) => {
        const next = { ...prev, [roomId]: true };
        saveLocalDeletedDefaultRoomsCache(next);
        return next;
      });
    }

    const ops: Promise<unknown>[] = [
      remove(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${roomId}`)),
      remove(ref(database, `${MEETINGS_ROOT_NODE}/whiteboards/${roomId}`)).catch(() => {}),
    ];
    if (isSeededDefaultRoom) {
      ops.push(
        set(ref(database, `${MEETINGS_ROOT_NODE}/deletedDefaultRooms/${roomId}`), true).catch(
          () => {}
        )
      );
    }
    await Promise.all(ops);
  }, [currentUser, canUseMeetings, canDeleteMeetingRooms, dbRoomsMap, rooms, leaveRoom]);

  const togglePinRoom = useCallback(
    async (roomId: string) => {
      if (!currentUser || !canUseMeetings || !canEditMeetingRooms) return;
      const target = rooms.find((r) => r.id === roomId);
      if (!target) return;

      const nextPinned = !Boolean(target.isPinned);
      const sameBucket = rooms.filter(
        (r) => r.id !== roomId && Boolean(r.isPinned) === nextPinned
      );
      const nextSortOrder = nextPinned
        ? sameBucket.reduce((max, r, idx) => Math.max(max, typeof r.sortOrder === 'number' ? r.sortOrder : idx * 10), -10) + 10
        : (sameBucket.length > 0
            ? Math.min(
                ...sameBucket.map((r, idx) =>
                  typeof r.sortOrder === 'number' ? r.sortOrder : idx * 10
                )
              ) - 10
            : 0);

      const now = Date.now();
      const existing = dbRoomsMap[roomId];
      const payload: Record<string, any> = {
        isPinned: nextPinned,
        sortOrder: nextSortOrder,
        updatedAt: now,
      };
      if (!existing) {
        payload.id = target.id;
        payload.title = target.title;
        payload.kind = target.kind;
        payload.roleCode = target.roleCode || null;
        payload.isPermanent = Boolean(target.isPermanent);
        payload.description = target.description || '';
        payload.createdByAccount = target.createdByAccount || 'system';
        payload.createdByName = target.createdByName || 'Hệ thống';
        payload.createdAt = target.createdAt || 0;
      }

      // Optimistic local state update
      setDbRoomsMap((prev) => {
        const merged: MeetingRoomRecord = {
          ...(prev[roomId] || target),
          isPinned: nextPinned,
          sortOrder: nextSortOrder,
          updatedAt: now,
        };
        const next = { ...prev, [roomId]: merged };
        saveLocalMeetingRoomsCache(next);
        return next;
      });

      await update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${roomId}`), payload);
    },
    [currentUser, canUseMeetings, canEditMeetingRooms, rooms, dbRoomsMap]
  );

  const reorderRooms = useCallback(
    async (
      orderedIds: string[],
      options?: { pinUpdates?: Record<string, boolean> }
    ) => {
      if (!currentUser || !canUseMeetings || !canEditMeetingRooms || orderedIds.length === 0) return;

      const roomById = new Map<string, MeetingRoomRecord>();
      rooms.forEach((r) => roomById.set(r.id, r));

      const pinUpdates = options?.pinUpdates || {};
      const now = Date.now();
      const multiPathPatch: Record<string, any> = {};

      // Optimistic state update + build single atomic multi-path RTDB patch
      setDbRoomsMap((prev) => {
        const next = { ...prev };
        orderedIds.forEach((rId, index) => {
          const base = prev[rId] || roomById.get(rId);
          if (!base) return;
          const nextOrder = index * 10;
          const nextPinned =
            pinUpdates[rId] !== undefined ? pinUpdates[rId] : Boolean(base.isPinned);

          next[rId] = {
            ...base,
            sortOrder: nextOrder,
            isPinned: nextPinned,
            updatedAt: now,
          };

          if (!prev[rId]) {
            multiPathPatch[`${rId}/id`] = base.id;
            multiPathPatch[`${rId}/title`] = base.title;
            multiPathPatch[`${rId}/kind`] = base.kind;
            multiPathPatch[`${rId}/roleCode`] = base.roleCode || null;
            multiPathPatch[`${rId}/isPermanent`] = Boolean(base.isPermanent);
            multiPathPatch[`${rId}/description`] = base.description || '';
            multiPathPatch[`${rId}/createdByAccount`] = base.createdByAccount || 'system';
            multiPathPatch[`${rId}/createdByName`] = base.createdByName || 'Hệ thống';
            multiPathPatch[`${rId}/createdAt`] = base.createdAt || 0;
          }
          multiPathPatch[`${rId}/sortOrder`] = nextOrder;
          multiPathPatch[`${rId}/isPinned`] = nextPinned;
          multiPathPatch[`${rId}/updatedAt`] = now;
        });
        saveLocalMeetingRoomsCache(next);
        return next;
      });

      // Fallback build in case React batches the setDbRoomsMap updater asynchronously
      orderedIds.forEach((rId, index) => {
        const base = dbRoomsMap[rId] || roomById.get(rId);
        if (!base) return;
        const nextOrder = index * 10;
        const nextPinned =
          pinUpdates[rId] !== undefined ? pinUpdates[rId] : Boolean(base.isPinned);
        if (!dbRoomsMap[rId]) {
          multiPathPatch[`${rId}/id`] = base.id;
          multiPathPatch[`${rId}/title`] = base.title;
          multiPathPatch[`${rId}/kind`] = base.kind;
          multiPathPatch[`${rId}/roleCode`] = base.roleCode || null;
          multiPathPatch[`${rId}/isPermanent`] = Boolean(base.isPermanent);
          multiPathPatch[`${rId}/description`] = base.description || '';
          multiPathPatch[`${rId}/createdByAccount`] = base.createdByAccount || 'system';
          multiPathPatch[`${rId}/createdByName`] = base.createdByName || 'Hệ thống';
          multiPathPatch[`${rId}/createdAt`] = base.createdAt || 0;
        }
        multiPathPatch[`${rId}/sortOrder`] = nextOrder;
        multiPathPatch[`${rId}/isPinned`] = nextPinned;
        multiPathPatch[`${rId}/updatedAt`] = now;
      });

      if (Object.keys(multiPathPatch).length > 0) {
        await update(ref(database, `${MEETINGS_ROOT_NODE}/rooms`), multiPathPatch);
      }
    },
    [currentUser, canUseMeetings, canEditMeetingRooms, rooms, dbRoomsMap]
  );

  const sendChatMessage = useCallback(
    async (text: string, replyTo?: MeetingChatReplyTo) => {
      const rId = activeRoomIdRef.current;
      if (!rId || !currentUser || !text.trim()) return;
      const msgId = `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const msg: MeetingChatMessage = {
        id: msgId,
        senderAccount: currentUser.account,
        senderName: currentUser.name || currentUser.account,
        senderAvatar: currentUser.avatarUrl || '',
        text: text.trim(),
        createdAt: Date.now(),
      };
      if (replyTo) {
        msg.replyTo = {
          messageId: replyTo.messageId,
          senderAccount: replyTo.senderAccount,
          senderName: replyTo.senderName,
          text: replyTo.text.slice(0, 160),
        };
      }
      await set(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/messages/${msgId}`), msg);
    },
    [currentUser]
  );

  const editChatMessage = useCallback(
    async (messageId: string, newText: string) => {
      const rId = activeRoomIdRef.current;
      if (!rId || !currentUser || !messageId || !newText.trim()) return;
      await update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/messages/${messageId}`), {
        text: newText.trim(),
        editedAt: Date.now(),
      });
    },
    [currentUser]
  );

  const deleteChatMessage = useCallback(
    async (messageId: string) => {
      const rId = activeRoomIdRef.current;
      if (!rId || !currentUser || !messageId) return;
      await remove(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/messages/${messageId}`));
    },
    [currentUser]
  );

  const updateSharedNotes = useCallback(
    (notes: string) => {
      const rId = activeRoomIdRef.current;
      if (!rId || !currentUser) return;
      if (notesDebounceRef.current) clearTimeout(notesDebounceRef.current);
      notesDebounceRef.current = setTimeout(() => {
        update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}`), {
          sharedNotes: notes,
          sharedNotesUpdatedBy: currentUser.name || currentUser.account,
          sharedNotesUpdatedAt: Date.now(),
        }).catch(() => {});
      }, 350);
    },
    [currentUser]
  );

  const setRoomWhiteboardOpen = useCallback(
    async (open: boolean, boardOwnerKey?: string) => {
      const rId = activeRoomIdRef.current;
      if (!rId || !currentUser) return;
      const now = Date.now();
      const safeOwnerKey =
        boardOwnerKey ||
        currentUser.account.trim().toLowerCase().replace(/[.#$/\[\]]/g, '_');
      await update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/whiteboardMeta`), {
        isOpen: open,
        ...(open
          ? {
              boardOwnerKey: safeOwnerKey,
              openedByAccount: currentUser.account,
              openedByName: currentUser.name || currentUser.account,
              openedAt: now,
            }
          : {}),
        updatedAt: now,
      });
    },
    [currentUser]
  );

  // Local Recording ($0): supports 3 clean modes:
  // 1. 'peer-screen': direct WebRTC screen stream (local or remote peer) + mixed room/tab audio (zero UI chrome, no picker!)
  // 2. 'current-tab': preferCurrentTab + selfBrowserSurface:'include' for 1-click recording of this Saho Task meeting tab (zero audio echo!)
  // 3. 'picker': full browser display picker with selfBrowserSurface:'include' + systemAudio:'include'
  const startLocalRecording = useCallback(
    async (options?: StartLocalRecordingOptions) => {
      if (isRecording) return;
      const rId = activeRoomIdRef.current;
      const pId = myPeerIdRef.current;
      if (!rId || !pId) return;

      try {
        const mixer = ensureAudioMixer();
        let videoTrack: MediaStreamTrack | null = null;
        let resolvedMode: LocalRecordingMode = options?.mode || 'picker';
        let resolvedTargetPeerId: string | undefined = options?.targetPeerId;
        let resolvedLabel = options?.targetLabel || 'Màn hình / Cửa sổ';

        const findLiveScreenTrackForPeer = (
          peerIdToFind?: string
        ): { track: MediaStreamTrack; peerId: string; isLocal: boolean } | null => {
          if (peerIdToFind === pId) {
            const localTrack = localScreenStreamRef.current
              ?.getVideoTracks()
              .find((t) => t.readyState === 'live');
            if (localTrack) return { track: localTrack, peerId: pId, isLocal: true };
            return null;
          }
          if (peerIdToFind) {
            const remoteTrack = remoteMediaRef.current[peerIdToFind]?.screenStream
              ?.getVideoTracks()
              .find((t) => t.readyState === 'live');
            if (remoteTrack) return { track: remoteTrack, peerId: peerIdToFind, isLocal: false };
            return null;
          }
          // Auto-discover any live screen track (local first, then remote)
          const localTrack = localScreenStreamRef.current
            ?.getVideoTracks()
            .find((t) => t.readyState === 'live');
          if (localTrack) return { track: localTrack, peerId: pId, isLocal: true };

          for (const [remotePid, bundle] of Object.entries(remoteMediaRef.current)) {
            const remoteTrack = bundle.screenStream
              ?.getVideoTracks()
              .find((t) => t.readyState === 'live');
            if (remoteTrack) return { track: remoteTrack, peerId: remotePid, isLocal: false };
          }
          return null;
        };

        if (!options?.mode || options.mode === 'peer-screen') {
          const found = findLiveScreenTrackForPeer(options?.targetPeerId);
          if (found) {
            videoTrack = found.track;
            resolvedMode = 'peer-screen';
            resolvedTargetPeerId = found.peerId;
            if (!options?.targetLabel) {
              const peerName = activeParticipantsByPeerRef.current[found.peerId]?.name;
              resolvedLabel = found.isLocal
                ? 'Màn hình của bạn'
                : peerName
                ? `Màn hình của ${peerName}`
                : 'Màn hình đang chia sẻ';
            }
            if (found.isLocal) {
              const localScreenAudio = localScreenStreamRef.current
                ?.getAudioTracks()
                .find((t) => t.readyState === 'live');
              if (localScreenAudio) {
                attachAuxiliaryAudioToMixer('local-screen-audio', localScreenAudio);
              }
            }
            // Use addEventListener (never overwrite videoTrack.onended which handles Stop Share!)
            const onSharedTrackEnded = () => stopLocalRecording();
            videoTrack.addEventListener('ended', onSharedTrackEnded, { once: true });
            recordedVideoTrackCleanupRef.current = () => {
              videoTrack?.removeEventListener('ended', onSharedTrackEnded);
            };
          } else if (options?.mode === 'peer-screen') {
            console.warn('[Meeting] Requested shared screen is no longer active.');
            return;
          }
        }

        if (!videoTrack && options?.mode === 'current-tab') {
          resolvedMode = 'current-tab';
          resolvedLabel = options?.targetLabel || 'Trang phòng họp này';
          // Prefer current tab + include current tab in Chrome/Edge picker;
          // audio: false avoids doubling remote voices since mixer.dest already captures full room audio!
          const capStream = await navigator.mediaDevices.getDisplayMedia({
            video: { frameRate: { ideal: 24, max: 30 } },
            audio: false,
            preferCurrentTab: true,
            selfBrowserSurface: 'include',
          } as any);
          fallbackRecordStreamRef.current = capStream;
          videoTrack = capStream.getVideoTracks()[0] || null;
          if (videoTrack) {
            const onCapEnded = () => stopLocalRecording();
            videoTrack.addEventListener('ended', onCapEnded, { once: true });
            recordedVideoTrackCleanupRef.current = () => {
              videoTrack?.removeEventListener('ended', onCapEnded);
            };
          }
        }

        if (!videoTrack) {
          resolvedMode = 'picker';
          resolvedLabel = options?.targetLabel || 'Màn hình / Cửa sổ';
          const capStream = await navigator.mediaDevices.getDisplayMedia({
            video: { frameRate: { ideal: 24, max: 30 } },
            audio: true,
            selfBrowserSurface: 'include',
            systemAudio: 'include',
          } as any);
          fallbackRecordStreamRef.current = capStream;
          videoTrack = capStream.getVideoTracks()[0] || null;
          const capAudio = capStream.getAudioTracks()[0];
          if (capAudio) {
            attachAuxiliaryAudioToMixer('fallback-record-audio', capAudio);
          }
          if (videoTrack) {
            const onCapEnded = () => stopLocalRecording();
            videoTrack.addEventListener('ended', onCapEnded, { once: true });
            recordedVideoTrackCleanupRef.current = () => {
              videoTrack?.removeEventListener('ended', onCapEnded);
            };
          }
        }

        const tracks: MediaStreamTrack[] = [];
        if (videoTrack) tracks.push(videoTrack);
        if (mixer?.dest?.stream) {
          mixer.dest.stream.getAudioTracks().forEach((at) => tracks.push(at));
        }

        if (tracks.length === 0) {
          console.warn('[Meeting] No screen or audio track available for recording.');
          return;
        }

        const combined = new MediaStream(tracks);
        const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
          ? 'video/webm;codecs=vp9,opus'
          : MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
          ? 'video/webm;codecs=vp8,opus'
          : 'video/webm';

        screenRecordChunksRef.current = [];
        const recorder = new MediaRecorder(combined, {
          mimeType,
          videoBitsPerSecond: 2_000_000,
          audioBitsPerSecond: 128_000,
        });

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            screenRecordChunksRef.current.push(e.data);
          }
        };

        recorder.onstop = () => {
          const chunks = screenRecordChunksRef.current;
          if (chunks.length > 0) {
            const blob = new Blob(chunks, { type: mimeType });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const safeTitle = slugifyRoomId(activeRoom?.title || rId) || 'meeting';
            const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
            a.href = url;
            a.download = `saho-${safeTitle}-${stamp}.webm`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
          }
          screenRecordChunksRef.current = [];
        };

        recorder.start(1000);
        screenRecorderRef.current = recorder;
        recordingTargetRef.current = {
          mode: resolvedMode,
          targetPeerId: resolvedTargetPeerId,
          label: resolvedLabel,
        };
        setIsRecording(true);
        setRecordingDurationSec(0);
        setRecordingLabel(resolvedLabel);
        screenRecordTimerRef.current = setInterval(() => {
          setRecordingDurationSec((sec) => sec + 1);
        }, 1000);

        update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
          isRecording: true,
        }).catch(() => {});
      } catch (err: any) {
        if (err?.name !== 'NotAllowedError') {
          console.warn('[Meeting] Failed to start recording:', err);
        }
      }
    },
    [isRecording, ensureAudioMixer, stopLocalRecording, activeRoom?.title, attachAuxiliaryAudioToMixer]
  );

  // Auto-stop direct shared-screen recording cleanly if the target peer stops sharing their screen
  useEffect(() => {
    if (!isRecording) return;
    const target = recordingTargetRef.current;
    if (!target || target.mode !== 'peer-screen' || !target.targetPeerId) return;

    const isSelfTarget = target.targetPeerId === myPeerId;
    const stillHasLiveScreen = isSelfTarget
      ? Boolean(localScreenStream?.getVideoTracks().some((t) => t.readyState === 'live'))
      : Boolean(
          remoteMediaMap[target.targetPeerId]?.screenStream
            ?.getVideoTracks()
            .some((t) => t.readyState === 'live')
        );

    if (!stillHasLiveScreen) {
      stopLocalRecording();
    }
  }, [isRecording, myPeerId, localScreenStream, remoteMediaMap, stopLocalRecording]);

  // Start one clean standalone Opus segment (auto-rotates every 19 min so every segment is <= 3MB!)
  const startAiRecordSegment = useCallback(
    (stream: MediaStream, segmentStartSec: number) => {
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';

      aiAudioChunksRef.current = [];
      aiSegmentStartSecRef.current = segmentStartSec;

      const rec = new MediaRecorder(stream, {
        mimeType,
        audioBitsPerSecond: 20_000, // 0.15 MB/min -> 19 min = ~2.85 MB intact Opus .webm!
      });

      const localChunks: Blob[] = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          localChunks.push(e.data);
          aiAudioChunksRef.current.push(e.data);
        }
      };

      rec.onstop = () => {
        if (localChunks.length > 0) {
          const blob = new Blob(localChunks, { type: 'audio/webm' });
          const endSec =
            aiCaptureStartedAtRef.current > 0
              ? Math.max(
                  segmentStartSec + 1,
                  Math.round((Date.now() - aiCaptureStartedAtRef.current) / 1000)
                )
              : segmentStartSec + 1;
          aiAudioSegmentsRef.current.push({
            blob,
            mimeType: 'audio/webm',
            startSec: segmentStartSec,
            endSec,
          });
          setHasCapturedAiAudio(true);
          const draftSnap = buildCurrentAiDraftSnapshotRef.current?.(false);
          if (draftSnap && draftSnap.segments.length > 0) {
            void savePendingMeetingDraft(draftSnap);
          }
        }
        aiAudioChunksRef.current = [];
      };

      rec.start(1500);
      aiAudioRecorderRef.current = rec;

      // Auto-rotate cleanly every 19 minutes so long 1–2 hour meetings stay under Vercel's 4.5MB cap
      if (aiAudioRotateTimerRef.current) {
        clearTimeout(aiAudioRotateTimerRef.current);
      }
      aiAudioRotateTimerRef.current = setTimeout(() => {
        if (aiAudioRecorderRef.current !== rec) return;
        const nextStartSec =
          aiCaptureStartedAtRef.current > 0
            ? Math.round((Date.now() - aiCaptureStartedAtRef.current) / 1000)
            : segmentStartSec + Math.round(LIVE_AI_SEGMENT_MS / 1000);
        try {
          if (rec.state !== 'inactive') rec.stop();
        } catch {}
        startAiRecordSegment(stream, nextStartSec);
      }, LIVE_AI_SEGMENT_MS);
    },
    []
  );

  // Manual toggle for AI Record (returns state so UI can prompt user to download a copy when stopping)
  const toggleAiAudioCapture = useCallback(async (): Promise<
    'started' | 'stopped-with-audio' | 'stopped-empty'
  > => {
    if (isAiAudioCapturing) {
      const hasAudio = await stopAiAudioCapture();
      return hasAudio ? 'stopped-with-audio' : 'stopped-empty';
    }

    const mixer = ensureAudioMixer();
    if (!mixer?.dest?.stream || mixer.dest.stream.getAudioTracks().length === 0) {
      console.warn('[Meeting] No audio track available for AI Record.');
      return 'stopped-empty';
    }

    try {
      aiAudioChunksRef.current = [];
      aiAudioSegmentsRef.current = [];
      aiCaptureStartedAtRef.current = Date.now();
      aiSpeakerTimelineRef.current = [];
      activeAiDraftIdRef.current = null;
      setHasCapturedAiAudio(false);
      startAiRecordSegment(mixer.dest.stream, 0);
      setIsAiAudioCapturing(true);
      return 'started';
    } catch (err) {
      console.warn('[Meeting] AI Record unsupported:', err);
      return 'stopped-empty';
    }
  }, [isAiAudioCapturing, ensureAudioMixer, stopAiAudioCapture, startAiRecordSegment]);

  // Auto-start AI Record right when a scheduled meeting with `autoRecordMeetingNote` begins
  // (runs once per occurrence so manually turning it off is respected; auto-stops & summarizes if the schedule completes)
  useEffect(() => {
    if (!activeRoom || connectionState !== 'connected' || !canUseMeetings) return;

    const todayKey = getMeetingDateKey(scheduleClockNow);
    // If an auto-started schedule was marked completed (by self or another member), auto-stop AI Record & auto-summarize
    if (isAiAudioCapturing && autoStartedAiRecordKeyRef.current) {
      const [startedSchedId, startedDateKey] = autoStartedAiRecordKeyRef.current.split('::');
      const matchedStarted = schedules.find((s) => s.id === startedSchedId);
      if (
        matchedStarted &&
        matchedStarted.roomId === activeRoom.id &&
        matchedStarted.completedOccurrences?.[startedDateKey]?.status === 'completed'
      ) {
        void (async () => {
          await stopAiAudioCapture().catch(() => {});
          const snap = buildCurrentAiDraftSnapshotRef.current?.(false);
          aiAudioChunksRef.current = [];
          aiAudioSegmentsRef.current = [];
          aiSpeakerTimelineRef.current = [];
          aiCaptureStartedAtRef.current = 0;
          activeAiDraftIdRef.current = null;
          setHasCapturedAiAudio(false);
          if (snap && snap.segments.length > 0) {
            await savePendingMeetingDraft(snap);
            void triggerBackgroundAutoSummaryRef.current?.(snap, 'schedule-end');
          } else {
            sahoToast.info(
              'Đã tự động dừng AI Record',
              `Cuộc họp "${matchedStarted.topic}" đã kết thúc.`
            );
          }
        })();
        return;
      }
    }

    const active = getActiveScheduleForRoom(activeRoom.id, schedules, scheduleClockNow);
    if (!active) return;
    if (!active.schedule.autoRecordMeetingNote) return;
    if (active.schedule.completedOccurrences?.[active.dateKey]?.status === 'completed') return;

    const occKey = `${active.schedule.id}::${active.dateKey || todayKey}`;
    if (autoStartedAiRecordKeyRef.current === occKey) return;

    autoStartedAiRecordKeyRef.current = occKey;
    if (!isAiAudioCapturing) {
      toggleAiAudioCapture()
        .then((res) => {
          if (res === 'started') {
            sahoToast.info(
              'Đã tự động bật AI Record',
              `Đang ghi âm tự động cho cuộc họp "${active.schedule.topic}". Bạn có thể tắt bất cứ lúc nào.`
            );
          }
        })
        .catch(() => {});
    }
  }, [
    activeRoom,
    connectionState,
    canUseMeetings,
    schedules,
    scheduleClockNow,
    isAiAudioCapturing,
    toggleAiAudioCapture,
    stopAiAudioCapture,
  ]);

  // Download captured AI Record audio (.webm) cleanly to the user's computer
  const downloadAiRecording = useCallback(() => {
    const segments = aiAudioSegmentsRef.current;
    if (segments.length === 0) return;

    const safeTitle =
      slugifyRoomId(activeRoom?.title || activeRoomIdRef.current || 'meeting') || 'meeting';
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

    segments.forEach((seg, idx) => {
      const url = URL.createObjectURL(seg.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        segments.length === 1
          ? `saho-ai-record-${safeTitle}-${stamp}.webm`
          : `saho-ai-record-${safeTitle}-${stamp}-part${idx + 1}.webm`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    });
  }, [activeRoom?.title]);

  // Build a deterministic cross-peer lock key for deduplicating automatic AI summaries
  const computeSessionLockKey = useCallback(
    (params: { roomId: string; captureStartedAt: number; callStartedAt: number }): string => {
      const safeKey = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
      const activeMatch = getActiveScheduleForRoom(
        params.roomId,
        schedulesRef.current,
        params.captureStartedAt || Date.now()
      );
      if (activeMatch) {
        return `sched_${safeKey(activeMatch.schedule.id)}_${safeKey(activeMatch.dateKey)}`;
      }
      const peerJoinTimes = Object.values(activeParticipantsByPeerRef.current || {})
        .map((p) => p?.joinedAt || 0)
        .filter((t) => t > 0);
      const anchorMs =
        peerJoinTimes.length > 0
          ? Math.min(...peerJoinTimes)
          : params.captureStartedAt || params.callStartedAt || Date.now();
      const bucket = Math.floor(anchorMs / (15 * 60 * 1000));
      return `room_${safeKey(params.roomId)}_${bucket}`;
    },
    []
  );

  // Snapshot the active room's AI Record audio + metadata for IndexedDB checkpointing or background summary
  const buildCurrentAiDraftSnapshot = useCallback(
    (includeLiveChunks = false): PendingAiMeetingDraft | null => {
      const room = activeRoomRef.current;
      const account = currentUser?.account;
      if (!room || !account) return null;

      const segments: PendingAiMeetingDraft['segments'] = aiAudioSegmentsRef.current.map((s) => ({
        blob: s.blob,
        mimeType: s.mimeType || 'audio/webm',
        startSec: s.startSec,
        endSec: s.endSec,
      }));

      if (includeLiveChunks && aiAudioChunksRef.current.length > 0) {
        const liveBlob = new Blob(aiAudioChunksRef.current, { type: 'audio/webm' });
        if (liveBlob.size > 0) {
          const endSec =
            aiCaptureStartedAtRef.current > 0
              ? Math.max(
                  aiSegmentStartSecRef.current + 1,
                  Math.round((Date.now() - aiCaptureStartedAtRef.current) / 1000)
                )
              : aiSegmentStartSecRef.current + 1;
          segments.push({
            blob: liveBlob,
            mimeType: 'audio/webm',
            startSec: aiSegmentStartSecRef.current,
            endSec,
          });
        }
      }

      const captureStartedAt = aiCaptureStartedAtRef.current || Date.now();
      const resolvedCallStart = callStartedAtRef.current || captureStartedAt;
      const sessionLockKey = computeSessionLockKey({
        roomId: room.id,
        captureStartedAt,
        callStartedAt: resolvedCallStart,
      });
      const draftId =
        activeAiDraftIdRef.current || `${sessionLockKey}::${account.trim().toLowerCase()}`;
      activeAiDraftIdRef.current = draftId;

      const baseParticipantLabels = [
        ...Array.from(sessionParticipantsRef.current.values()),
        ...Object.values(room.participants || {}).map((p) => `${p.name || p.account} (@${p.account})`),
        ...aiSpeakerTimelineRef.current.flatMap((item) =>
          item.speaker.split(',').map((s) => s.trim())
        ),
      ];
      const participantNames = buildAccurateParticipantsList(baseParticipantLabels);

      const speakerTimeline = aiSpeakerTimelineRef.current
        .filter((item) => item.endSec - item.startSec >= 1 || aiSpeakerTimelineRef.current.length <= 20)
        .slice(0, 120);

      const nowDate = new Date();
      const todayStartMs = new Date(
        nowDate.getFullYear(),
        nowDate.getMonth(),
        nowDate.getDate()
      ).getTime();
      const sessionCutoffMs =
        aiCaptureStartedAtRef.current > 0
          ? aiCaptureStartedAtRef.current
          : resolvedCallStart || todayStartMs;

      const chatMessages = Object.values(room.messages || {})
        .filter((m) => (m.createdAt || 0) >= sessionCutoffMs)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((m) => ({
          senderName: m.senderName,
          senderAccount: m.senderAccount,
          text: m.text,
        }));

      const hasAiAudio = segments.length > 0;
      const notesFreshForSession =
        Boolean(room.sharedNotes?.trim()) &&
        ((room.sharedNotesUpdatedAt || 0) >= todayStartMs ||
          (!hasAiAudio && chatMessages.length === 0));
      const effectiveNotes = notesFreshForSession ? room.sharedNotes || '' : '';

      const durationSecVal = Math.max(1, Math.round((Date.now() - resolvedCallStart) / 1000));
      const matchedScheduleInfo = findMatchingScheduleForSummary(
        {
          roomId: room.id,
          roomTitle: room.title,
          createdAt: Date.now(),
          durationSec: durationSecVal,
        },
        schedulesRef.current
      );

      return {
        id: draftId,
        sessionLockKey,
        account: account.trim().toLowerCase(),
        roomId: room.id,
        roomTitle: room.title,
        roomKind: room.kind,
        roleCode: room.roleCode || '',
        ...(matchedScheduleInfo
          ? {
              scheduleId: matchedScheduleInfo.schedule.id,
              scheduleDate: matchedScheduleInfo.dateKey,
              scheduleTopic: matchedScheduleInfo.schedule.topic,
            }
          : {}),
        captureStartedAt,
        callStartedAt: resolvedCallStart,
        updatedAt: Date.now(),
        participants: participantNames,
        speakerTimeline,
        chatMessages,
        notes: effectiveNotes,
        segments,
      };
    },
    [currentUser?.account, computeSessionLockKey, buildAccurateParticipantsList]
  );

  buildCurrentAiDraftSnapshotRef.current = buildCurrentAiDraftSnapshot;

  // Periodic IndexedDB checkpoint (every 45s) + flush on tab hide/close while AI Record is active
  useEffect(() => {
    if (!isAiAudioCapturing) return;

    const flushCheckpoint = () => {
      const snap = buildCurrentAiDraftSnapshotRef.current?.(true);
      if (snap && snap.segments.length > 0) {
        void savePendingMeetingDraft(snap);
      }
    };

    const interval = setInterval(flushCheckpoint, 45_000);
    const onVisibility = () => {
      if (document.hidden) flushCheckpoint();
    };
    window.addEventListener('pagehide', flushCheckpoint);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      clearInterval(interval);
      window.removeEventListener('pagehide', flushCheckpoint);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isAiAudioCapturing]);

  // Check if a summary already exists on Firebase for this draft/session
  const hasExistingSummaryForDraft = useCallback(
    (draft: PendingAiMeetingDraft, existingSummaries: MeetingSummaryRecord[]): boolean => {
      return existingSummaries.some((s) => {
        if (
          draft.scheduleId &&
          draft.scheduleDate &&
          s.scheduleId === draft.scheduleId &&
          s.scheduleDate === draft.scheduleDate
        ) {
          return true;
        }
        return (
          s.roomId === draft.roomId &&
          s.createdAt >= draft.captureStartedAt - 60_000 &&
          s.createdAt <= Math.max(draft.updatedAt, Date.now()) + 15 * 60_000
        );
      });
    },
    []
  );

  const tryAcquireAutoSummaryLock = useCallback(
    async (sessionLockKey: string, ownerAccount: string): Promise<boolean> => {
      try {
        const lockRef = ref(database, `${MEETINGS_ROOT_NODE}/autoSummaryLocks/${sessionLockKey}`);
        const now = Date.now();
        const res = await runTransaction(lockRef, (current: any) => {
          if (current?.status === 'done') return;
          if (current?.status === 'processing' && now - Number(current.startedAt || 0) < 180_000) {
            return;
          }
          return {
            status: 'processing',
            ownerAccount,
            startedAt: now,
          };
        });
        return Boolean(res.committed);
      } catch (err) {
        console.warn('[Meeting/AutoSummary] Lock transaction failed:', err);
        return false;
      }
    },
    []
  );

  const markAutoSummaryLockDone = useCallback(
    async (sessionLockKey: string, ownerAccount: string, summaryId: string): Promise<void> => {
      try {
        await set(ref(database, `${MEETINGS_ROOT_NODE}/autoSummaryLocks/${sessionLockKey}`), {
          status: 'done',
          ownerAccount,
          summaryId,
          finishedAt: Date.now(),
        });
      } catch {}
    },
    []
  );

  const releaseAutoSummaryLock = useCallback(async (sessionLockKey: string): Promise<void> => {
    try {
      await remove(ref(database, `${MEETINGS_ROOT_NODE}/autoSummaryLocks/${sessionLockKey}`));
    } catch {}
  }, []);

  // Unified AI Summary generator used by both manual button click and automatic background / recovery jobs
  const runAiSummaryFromSnapshot = useCallback(
    async (
      draft: PendingAiMeetingDraft,
      options: { isAuto: boolean; reason?: 'leave' | 'schedule-end' | 'recovery' }
    ): Promise<MeetingSummaryRecord | null> => {
      if (!currentUser) return null;

      if (options.isAuto && autoSummaryInFlightKeysRef.current.has(draft.sessionLockKey)) {
        return null;
      }
      if (options.isAuto && hasExistingSummaryForDraft(draft, summariesRef.current)) {
        await deletePendingMeetingDraft(draft.id);
        return null;
      }

      if (options.isAuto) {
        autoSummaryInFlightKeysRef.current.add(draft.sessionLockKey);
      } else {
        setAiSummaryError(null);
      }

      let lockAcquired = false;
      setIsGeneratingSummary(true);
      setAiSummaryStatusText(
        options.isAuto
          ? options.reason === 'recovery'
            ? `Đang khôi phục biên bản "${draft.roomTitle}"...`
            : `Đang tự động tạo biên bản "${draft.roomTitle}"...`
          : 'Đang chuẩn bị dữ liệu cuộc họp...'
      );

      try {
        const formattedSpeakerTimeline = draft.speakerTimeline.map(
          (item) => `[${formatMmSs(item.startSec)} – ${formatMmSs(item.endSec)}] ${item.speaker}`
        );

        let directAudioBlob: Blob | null = null;
        let directAudioMime = 'audio/webm';
        let transcriptSegments: string[] = [];

        // Collect intact standalone Opus segments AND verify they actually contain audible speech
        const readySegments: ExtractedAudioChunk[] = [];
        let skippedSilentSegments = 0;
        let totalReadyDurationSec = 0;

        for (const seg of draft.segments) {
          if (seg.blob.size <= BINARY_UPLOAD_MAX_BYTES) {
            const hasSpeech = await checkBlobHasAudibleSpeech(seg.blob);
            if (!hasSpeech) {
              skippedSilentSegments += 1;
              continue;
            }
            readySegments.push({
              blob: seg.blob,
              mimeType: seg.mimeType || 'audio/webm',
              startSec: seg.startSec,
              endSec: seg.endSec,
            });
            totalReadyDurationSec += Math.max(0, seg.endSec - seg.startSec);
          } else {
            const f = new File([seg.blob], 'ai-record.webm', {
              type: seg.mimeType || 'audio/webm',
            });
            const extracted = await extractSpeechAudioChunksFromFile(f, setAiSummaryStatusText);
            readySegments.push(...extracted.chunks);
            extracted.chunks.forEach((c) => {
              totalReadyDurationSec += Math.max(0, c.endSec - c.startSec);
            });
          }
        }

        const hasMeaningfulContent =
          (readySegments.length > 0 && (!options.isAuto || totalReadyDurationSec >= 8)) ||
          draft.chatMessages.length > 0 ||
          Boolean(draft.notes.trim());

        if (!hasMeaningfulContent) {
          if (options.isAuto) {
            await deletePendingMeetingDraft(draft.id);
          } else {
            setAiSummaryError(
              skippedSilentSegments > 0
                ? 'Bản AI Record không có giọng nói (Micro đang tắt hoặc chỉ có im lặng) và chưa có ghi chú/chat trong phiên họp này.'
                : 'Chưa có dữ liệu cuộc họp (chưa bật AI Record có tiếng nói, chưa có ghi chú hoặc tin nhắn mới trong phiên này).'
            );
          }
          return null;
        }

        // Cross-peer atomic lock so only ONE participant creates a summary per meeting session
        if (options.isAuto) {
          lockAcquired = await tryAcquireAutoSummaryLock(
            draft.sessionLockKey,
            currentUser.account
          );
          if (!lockAcquired) {
            await deletePendingMeetingDraft(draft.id);
            return null;
          }
          if (options.reason === 'recovery') {
            sahoToast.info(
              'Đang khôi phục biên bản họp',
              `Phát hiện bản ghi AI Record chưa xử lý của "${draft.roomTitle}". Đang tự động tạo biên bản...`,
              5000
            );
          } else {
            sahoToast.info(
              'Đang tự động tạo biên bản AI',
              `Cuộc họp "${draft.roomTitle}" đã dừng AI Record và đang tổng hợp biên bản ngầm...`,
              5000
            );
          }
        }

        if (readySegments.length === 1) {
          directAudioBlob = readySegments[0].blob;
          directAudioMime = readySegments[0].mimeType || 'audio/webm';
        } else if (readySegments.length > 1) {
          transcriptSegments = await transcribeAudioChunksOnServer(
            readySegments,
            draft.participants,
            knownProjectMembersList,
            formattedSpeakerTimeline,
            setAiSummaryStatusText
          );
        }

        setAiSummaryStatusText(
          options.isAuto
            ? `AI đang tổng hợp biên bản "${draft.roomTitle}"...`
            : 'AI đang tổng hợp biên bản chi tiết...'
        );
        const data = await postSummarizeRequest(
          {
            mode: 'full',
            roomTitle: draft.roomTitle,
            roleCode: draft.roleCode || '',
            notes: draft.notes,
            chatMessages: draft.chatMessages,
            participants: draft.participants,
            knownMembers: knownProjectMembersList,
            speakerTimeline: formattedSpeakerTimeline.length > 0 ? formattedSpeakerTimeline : undefined,
            transcriptSegments: transcriptSegments.length > 0 ? transcriptSegments : undefined,
          },
          directAudioBlob,
          directAudioMime
        );

        if (data?.noContent) {
          if (lockAcquired) await releaseAutoSummaryLock(draft.sessionLockKey);
          await deletePendingMeetingDraft(draft.id);
          if (!options.isAuto) {
            setAiSummaryError(
              data.message ||
                'Không phát hiện nội dung trao đổi rõ ràng trong bản ghi, nên AI không tạo biên bản.'
            );
          }
          return null;
        }

        const summaryId = `sum-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const dialogueList: MeetingDialogueEntry[] = Array.isArray(data.dialogueHighlights)
          ? data.dialogueHighlights
          : [];
        const finalParticipants = buildAccurateParticipantsList(
          [
            ...draft.participants,
            ...draft.chatMessages.map((m) => `${m.senderName} (@${m.senderAccount})`),
          ],
          dialogueList
        );
        const createdAtMs = Date.now();
        const durationSecVal = draft.callStartedAt
          ? Math.max(1, Math.round((draft.updatedAt - draft.callStartedAt) / 1000))
          : undefined;

        const matchedScheduleInfo =
          draft.scheduleId && draft.scheduleDate
            ? {
                schedule: schedulesRef.current.find((s) => s.id === draft.scheduleId),
                dateKey: draft.scheduleDate,
                topic: draft.scheduleTopic,
              }
            : null;
        const fallbackScheduleInfo = !matchedScheduleInfo
          ? findMatchingScheduleForSummary(
              {
                roomId: draft.roomId,
                roomTitle: draft.roomTitle,
                createdAt: draft.updatedAt || createdAtMs,
                durationSec: durationSecVal,
              },
              schedulesRef.current
            )
          : null;
        const resolvedScheduleId = draft.scheduleId || fallbackScheduleInfo?.schedule.id;
        const resolvedScheduleDate = draft.scheduleDate || fallbackScheduleInfo?.dateKey;
        const resolvedScheduleTopic = draft.scheduleTopic || fallbackScheduleInfo?.schedule.topic;

        const record: MeetingSummaryRecord = {
          id: summaryId,
          roomId: draft.roomId,
          roomTitle: draft.roomTitle,
          roomKind: (draft.roomKind as MeetingRoomKind) || 'team',
          roleCode: draft.roleCode || '',
          ...(resolvedScheduleId && resolvedScheduleDate
            ? {
                scheduleId: resolvedScheduleId,
                scheduleDate: resolvedScheduleDate,
                scheduleTopic: resolvedScheduleTopic || '',
              }
            : {}),
          createdAt: createdAtMs,
          createdByAccount: currentUser.account,
          createdByName: currentUser.name || currentUser.account,
          durationSec: durationSecVal,
          participants: finalParticipants,
          summary: data.summary || '',
          dialogueHighlights: dialogueList,
          decisions: Array.isArray(data.decisions) ? data.decisions : [],
          actionItems: Array.isArray(data.actionItems) ? data.actionItems : [],
          rawNotes: draft.notes || '',
        };

        await set(ref(database, `${MEETINGS_ROOT_NODE}/summaries/${summaryId}`), record);

        const matchedScheduleObj =
          matchedScheduleInfo?.schedule || fallbackScheduleInfo?.schedule;
        if (
          matchedScheduleObj &&
          resolvedScheduleDate &&
          matchedScheduleObj.completedOccurrences?.[resolvedScheduleDate]?.status === 'completed'
        ) {
          update(
            ref(
              database,
              `${MEETINGS_ROOT_NODE}/schedules/${matchedScheduleObj.id}/completedOccurrences/${resolvedScheduleDate}`
            ),
            { summaryId }
          ).catch(() => {});
        }

        if (lockAcquired || options.isAuto) {
          await markAutoSummaryLockDone(draft.sessionLockKey, currentUser.account, summaryId);
        } else {
          // Also mark lock done on manual summary so auto-leave won't create a duplicate
          await markAutoSummaryLockDone(draft.sessionLockKey, currentUser.account, summaryId);
        }
        await deletePendingMeetingDraft(draft.id);

        if (options.isAuto) {
          sahoToast.success(
            'Đã tạo xong biên bản họp',
            `Biên bản cuộc họp "${draft.roomTitle}" đã được lưu tự động.`,
            5500
          );
        }
        return record;
      } catch (err: any) {
        console.warn('[Meeting] AI summary failed:', err);
        if (lockAcquired) {
          await releaseAutoSummaryLock(draft.sessionLockKey);
        }
        if (options.isAuto) {
          sahoToast.warning(
            'Tạm lưu bản ghi AI Record',
            'Không thể kết nối AI ngay lúc này. Bản ghi đã được lưu tạm và sẽ tự thử lại khi bạn mở lại Saho Task.',
            6000
          );
        } else {
          setAiSummaryError(err?.message || 'Không thể tạo biên bản AI.');
        }
        return null;
      } finally {
        if (options.isAuto) {
          autoSummaryInFlightKeysRef.current.delete(draft.sessionLockKey);
        }
        setIsGeneratingSummary(false);
        setAiSummaryStatusText('');
      }
    },
    [
      currentUser,
      hasExistingSummaryForDraft,
      tryAcquireAutoSummaryLock,
      markAutoSummaryLockDone,
      releaseAutoSummaryLock,
      knownProjectMembersList,
      buildAccurateParticipantsList,
    ]
  );

  triggerBackgroundAutoSummaryRef.current = (draft, reason = 'leave') =>
    runAiSummaryFromSnapshot(draft, { isAuto: true, reason });

  // Recover any orphaned AI Record drafts from IndexedDB when user re-opens Saho Task after an accidental tab close
  useEffect(() => {
    if (!currentUser?.account || !canUseMeetings || !isRoomsLoaded) return;
    const accLower = currentUser.account.trim().toLowerCase();
    if (hasCheckedPendingDraftsForAccountRef.current === accLower) return;
    hasCheckedPendingDraftsForAccountRef.current = accLower;

    const timer = setTimeout(() => {
      void (async () => {
        await pruneExpiredMeetingDrafts();
        const drafts = await listPendingMeetingDrafts(accLower);
        for (const draft of drafts) {
          if (draft.roomId === activeRoomIdRef.current) continue;
          if (!draft.segments || draft.segments.length === 0) {
            await deletePendingMeetingDraft(draft.id);
            continue;
          }
          if (hasExistingSummaryForDraft(draft, summariesRef.current)) {
            await deletePendingMeetingDraft(draft.id);
            continue;
          }
          try {
            const lockSnap = await get(
              ref(database, `${MEETINGS_ROOT_NODE}/autoSummaryLocks/${draft.sessionLockKey}`)
            );
            const lockVal = lockSnap.val() as { status?: string; startedAt?: number } | null;
            if (lockVal?.status === 'done') {
              await deletePendingMeetingDraft(draft.id);
              continue;
            }
            if (
              lockVal?.status === 'processing' &&
              Date.now() - Number(lockVal.startedAt || 0) < 180_000
            ) {
              continue;
            }
          } catch {}
          await triggerBackgroundAutoSummaryRef.current?.(draft, 'recovery');
        }
      })();
    }, 3000);

    return () => clearTimeout(timer);
  }, [currentUser?.account, canUseMeetings, isRoomsLoaded, hasExistingSummaryForDraft]);

  // Manual Generate AI Meeting Note via Gemini
  const generateAiSummary = useCallback(async (): Promise<MeetingSummaryRecord | null> => {
    if (!activeRoom || !currentUser || isGeneratingSummary) return null;

    setAiSummaryError(null);
    if (isAiAudioCapturing) {
      await stopAiAudioCapture();
    }

    const snapshot = buildCurrentAiDraftSnapshot(false);
    if (!snapshot) return null;

    const record = await runAiSummaryFromSnapshot(snapshot, { isAuto: false });
    if (record) {
      aiAudioChunksRef.current = [];
      aiAudioSegmentsRef.current = [];
      aiSpeakerTimelineRef.current = [];
      aiCaptureStartedAtRef.current = 0;
      activeAiDraftIdRef.current = null;
      setHasCapturedAiAudio(false);
    }
    return record;
  }, [
    activeRoom,
    currentUser,
    isGeneratingSummary,
    isAiAudioCapturing,
    stopAiAudioCapture,
    buildCurrentAiDraftSnapshot,
    runAiSummaryFromSnapshot,
  ]);

  // Process any `.webm` / `.mp4` / `.mp3` / `.wav` / `.m4a` / `.ogg` / `.txt` meeting file locally on
  // the client (stripping 100% of video frames & compressing to 24kbps MP3 ~3.4MB/19min),
  // sending via binary FormData (1 single request for <= 19 min!), then saving directly to Firebase!
  const generateAiSummaryFromFile = useCallback(
    async (
      file: File,
      options?: { roomId?: string; roomTitle?: string; roleCode?: string }
    ): Promise<MeetingSummaryRecord | null> => {
      if (!currentUser || isGeneratingSummary || !file) return null;

      setAiSummaryError(null);
      setIsGeneratingSummary(true);
      setAiSummaryStatusText('Đang đọc file trên máy bạn...');

      try {
        const targetRoomId = options?.roomId || activeRoom?.id || 'uploaded-recording';
        const cleanFileTitle = file.name
          .replace(/\.[^.]+$/, '')
          .replace(/^saho[-_]/i, '')
          .replace(/[-_]+/g, ' ')
          .trim();
        const targetRoomTitle =
          options?.roomTitle || activeRoom?.title || cleanFileTitle || 'Cuộc họp từ thông tin tải lên';
        const targetRoleCode = options?.roleCode || activeRoom?.roleCode || '';

        const participantNames = buildAccurateParticipantsList(
          activeRoom
            ? [
                ...Array.from(sessionParticipantsRef.current.values()),
                ...Object.values(activeRoom.participants || {}).map(
                  (p) => `${p.name || p.account} (@${p.account})`
                ),
              ]
            : [`${currentUser.name || currentUser.account} (@${currentUser.account})`]
        );

        let directAudioBlob: Blob | null = null;
        let directAudioMime = 'audio/mpeg';
        let transcriptSegments: string[] = [];
        let durationSec: number | undefined = undefined;

        if (isTextMeetingFile(file)) {
          const textContent = (await file.text()).trim();
          if (!textContent) {
            setAiSummaryError('File văn bản rỗng, không có nội dung để phân tích.');
            return null;
          }
          transcriptSegments = [textContent.slice(0, 60_000)];
        } else if (isPureSmallAudioFile(file)) {
          const hasSpeech = await checkBlobHasAudibleSpeech(file);
          if (!hasSpeech) {
            setAiSummaryError('File ghi âm không có giọng nói (chỉ có im lặng), không thể tạo biên bản.');
            return null;
          }
          directAudioBlob = file;
          directAudioMime = (file.type || 'audio/mpeg').split(';')[0].trim() || 'audio/mpeg';
        } else {
          // Extract pure speech audio locally & compress to 24kbps MP3 (~19 min per ~3.4MB chunk!)
          const extracted = await extractSpeechAudioChunksFromFile(file, setAiSummaryStatusText);
          durationSec = Math.round(extracted.durationSec);
          if (extracted.chunks.length === 0) {
            setAiSummaryError(
              'Không phát hiện giọng nói trong file này (toàn bộ là im lặng hoặc micro đã tắt khi ghi).'
            );
            return null;
          }
          if (extracted.chunks.length === 1) {
            directAudioBlob = extracted.chunks[0].blob;
            directAudioMime = extracted.chunks[0].mimeType;
          } else {
            transcriptSegments = await transcribeAudioChunksOnServer(
              extracted.chunks,
              participantNames,
              knownProjectMembersList,
              [],
              setAiSummaryStatusText
            );
            if (transcriptSegments.length === 0) {
              setAiSummaryError('Không nghe thấy nội dung lời nói đáng kể trong file này.');
              return null;
            }
          }
        }

        setAiSummaryStatusText('AI đang nghe & tổng hợp biên bản họp...');
        const data = await postSummarizeRequest(
          {
            mode: 'full',
            roomTitle: targetRoomTitle,
            roleCode: targetRoleCode,
            notes: '',
            participants: participantNames,
            knownMembers: knownProjectMembersList,
            transcriptSegments: transcriptSegments.length > 0 ? transcriptSegments : undefined,
            sourceFileName: file.name,
          },
          directAudioBlob,
          directAudioMime
        );

        if (data?.noContent) {
          setAiSummaryError(
            data.message || 'Không phát hiện nội dung trao đổi rõ ràng trong file này, nên AI không tạo biên bản.'
          );
          return null;
        }

        const summaryId = `sum-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const dialogueList: MeetingDialogueEntry[] = Array.isArray(data.dialogueHighlights)
          ? data.dialogueHighlights
          : [];
        const finalParticipants = buildAccurateParticipantsList(participantNames, dialogueList);
        const createdAtMs = Date.now();
        const matchedScheduleInfo = findMatchingScheduleForSummary(
          {
            roomId: targetRoomId,
            roomTitle: targetRoomTitle,
            createdAt: createdAtMs,
            durationSec,
          },
          schedules
        );

        const record: MeetingSummaryRecord = {
          id: summaryId,
          roomId: targetRoomId,
          roomTitle: targetRoomTitle,
          roomKind: activeRoom?.kind || 'team',
          roleCode: targetRoleCode,
          ...(matchedScheduleInfo
            ? {
                scheduleId: matchedScheduleInfo.schedule.id,
                scheduleDate: matchedScheduleInfo.dateKey,
                scheduleTopic: matchedScheduleInfo.schedule.topic,
              }
            : {}),
          createdAt: createdAtMs,
          createdByAccount: currentUser.account,
          createdByName: currentUser.name || currentUser.account,
          durationSec,
          participants: finalParticipants,
          summary: data.summary || '',
          dialogueHighlights: dialogueList,
          decisions: Array.isArray(data.decisions) ? data.decisions : [],
          actionItems: Array.isArray(data.actionItems) ? data.actionItems : [],
          rawNotes: `Phân tích từ file: ${file.name}`,
        };

        await set(ref(database, `${MEETINGS_ROOT_NODE}/summaries/${summaryId}`), record);
        if (
          matchedScheduleInfo &&
          matchedScheduleInfo.schedule.completedOccurrences?.[matchedScheduleInfo.dateKey]?.status ===
            'completed'
        ) {
          update(
            ref(
              database,
              `${MEETINGS_ROOT_NODE}/schedules/${matchedScheduleInfo.schedule.id}/completedOccurrences/${matchedScheduleInfo.dateKey}`
            ),
            { summaryId }
          ).catch(() => {});
        }
        return record;
      } catch (err: any) {
        console.warn('[Meeting] File AI summary failed:', err);
        setAiSummaryError(err?.message || 'Không thể phân tích file cuộc họp.');
        return null;
      } finally {
        setIsGeneratingSummary(false);
        setAiSummaryStatusText('');
      }
    },
    [
      currentUser,
      isGeneratingSummary,
      activeRoom,
      knownProjectMembersList,
      buildAccurateParticipantsList,
      schedules,
    ]
  );

  const updateSummary = useCallback(
    async (
      summaryId: string,
      updates: {
        summary?: string;
        decisions?: string[];
        dialogueHighlights?: MeetingDialogueEntry[];
      }
    ): Promise<boolean> => {
      if (!currentUser || !canUseMeetings || !summaryId) return false;

      const prev = summaries.find((s) => s.id === summaryId);
      const changedSections: string[] = [];
      const detailParts: string[] = [];
      const payload: Record<string, any> = {};

      if (updates.summary !== undefined) {
        const nextSummary = updates.summary.trim();
        const prevSummary = (prev?.summary || '').trim();
        if (!prev || nextSummary !== prevSummary) {
          payload.summary = nextSummary;
          changedSections.push('Tóm tắt');
          if (prevSummary && prevSummary !== nextSummary) {
            const oldPreview =
              prevSummary.length > 80 ? `${prevSummary.slice(0, 80)}…` : prevSummary;
            detailParts.push(`Trước đó: "${oldPreview}"`);
          }
        }
      }

      if (updates.decisions !== undefined) {
        const nextDecisions = updates.decisions.map((d) => d.trim()).filter(Boolean);
        const prevDecisions = (prev?.decisions || []).map((d) => d.trim()).filter(Boolean);
        if (!prev || JSON.stringify(nextDecisions) !== JSON.stringify(prevDecisions)) {
          payload.decisions = nextDecisions;
          changedSections.push('Quyết định đã chốt');
          if (prev) {
            detailParts.push(
              `Quyết định: ${prevDecisions.length} → ${nextDecisions.length} mục`
            );
          }
        }
      }

      if (updates.dialogueHighlights !== undefined) {
        const nextDialogue = updates.dialogueHighlights;
        const prevDialogue = prev?.dialogueHighlights || [];
        if (!prev || JSON.stringify(nextDialogue) !== JSON.stringify(prevDialogue)) {
          payload.dialogueHighlights = nextDialogue;
          changedSections.push('Nội dung trao đổi');
          if (prev) {
            const editedTurnCount = nextDialogue.reduce((acc, item, i) => {
              const oldItem = prevDialogue[i];
              return acc + (!oldItem || oldItem.content !== item.content ? 1 : 0);
            }, 0);
            if (editedTurnCount > 0) {
              detailParts.push(`Sửa ${editedTurnCount} lượt trao đổi`);
            }
          }
        }
      }

      if (changedSections.length === 0) {
        return true;
      }

      const logId = `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const logEntry: MeetingSummaryEditLog = {
        id: logId,
        editorAccount: currentUser.account,
        editorName: currentUser.name || currentUser.account,
        editedAt: Date.now(),
        changedSections,
        ...(detailParts.length > 0 ? { detail: detailParts.join(' · ') } : {}),
      };
      payload[`editLogs/${logId}`] = logEntry;

      await update(ref(database, `${MEETINGS_ROOT_NODE}/summaries/${summaryId}`), payload);
      return true;
    },
    [currentUser, canUseMeetings, summaries]
  );

  const addSummaryComment = useCallback(
    async (summaryId: string, text: string): Promise<boolean> => {
      if (!currentUser || !canUseMeetings || !summaryId) return false;
      const clean = text.trim();
      if (!clean) return false;
      const commentId = `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const comment: MeetingSummaryComment = {
        id: commentId,
        authorAccount: currentUser.account,
        authorName: currentUser.name || currentUser.account,
        text: clean,
        createdAt: Date.now(),
      };
      await set(
        ref(database, `${MEETINGS_ROOT_NODE}/summaries/${summaryId}/comments/${commentId}`),
        comment
      );
      return true;
    },
    [currentUser, canUseMeetings]
  );

  const deleteSummaryComment = useCallback(async (summaryId: string, commentId: string) => {
    if (!summaryId || !commentId) return;
    await remove(
      ref(database, `${MEETINGS_ROOT_NODE}/summaries/${summaryId}/comments/${commentId}`)
    );
  }, []);

  const deleteSummary = useCallback(async (summaryId: string) => {
    await remove(ref(database, `${MEETINGS_ROOT_NODE}/summaries/${summaryId}`));
  }, []);

  const dispatchCalendarInviteEmail = useCallback(
    async (params: {
      action: 'request' | 'cancel';
      isUpdate?: boolean;
      record: MeetingScheduleRecord;
      overrideAccounts?: string[];
      sequence: number;
    }) => {
      const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      const targetAccounts = params.overrideAccounts ?? params.record.invitedAccounts ?? [];
      if (targetAccounts.length === 0) return;

      const userByLower = new Map<string, { email?: string; name?: string }>();
      (usersRef.current || []).forEach((u) => {
        if (u?.account) {
          userByLower.set(u.account.trim().toLowerCase(), u);
        }
      });

      const attendees: Array<{ email: string; name: string }> = [];
      const seenEmails = new Set<string>();
      targetAccounts.forEach((acc) => {
        const cleanAcc = String(acc || '').trim().toLowerCase();
        if (!cleanAcc) return;
        const matched = userByLower.get(cleanAcc);
        const email = String(matched?.email || '').trim().toLowerCase();
        if (!email || !EMAIL_RE.test(email) || seenEmails.has(email)) return;
        seenEmails.add(email);
        attendees.push({
          email,
          name: matched?.name || acc,
        });
      });

      if (attendees.length === 0) {
        if (params.action === 'request') {
          sahoToast.warning(
            'Chưa gửi được lời mời Google Calendar',
            'Các thành viên được mời chưa có địa chỉ email hợp lệ trong hồ sơ.'
          );
        }
        return;
      }

      const siteUrl =
        typeof window !== 'undefined' &&
        window.location.hostname !== 'localhost' &&
        window.location.hostname !== '127.0.0.1'
          ? window.location.origin
          : 'https://www.sahotask.site';

      try {
        const res = await fetch('/api/meetings/calendar-invite', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: params.action,
            isUpdate: Boolean(params.isUpdate),
            scheduleId: params.record.id,
            googleCalendarEventId: params.record.googleCalendarEventId,
            sequence: params.sequence,
            topic: params.record.topic,
            date: params.record.date,
            startTime: params.record.startTime,
            endTime: params.record.endTime,
            recurrence: params.record.recurrence,
            roomId: params.record.roomId,
            roomTitle: params.record.roomTitle,
            description: params.record.description || '',
            organizerName:
              params.record.createdByName || currentUser?.name || currentUser?.account || 'Saho Task',
            organizerAccount: params.record.createdByAccount || currentUser?.account || '',
            attendees,
            siteUrl,
          }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.success) {
          // Persist Google Calendar Event ID so future updates / deletes PATCH / DELETE the exact event
          if (
            data.googleCalendarEventId &&
            typeof data.googleCalendarEventId === 'string' &&
            data.googleCalendarEventId !== params.record.googleCalendarEventId
          ) {
            update(
              ref(database, `${MEETINGS_ROOT_NODE}/schedules/${params.record.id}`),
              { googleCalendarEventId: data.googleCalendarEventId }
            ).catch(() => {});
          }

          const count = Number(data.sentCount || attendees.length);
          const viaGcal = data.provider === 'google-calendar';
          if (params.action === 'cancel') {
            sahoToast.success(
              'Đã hủy lịch họp trên Google Calendar',
              `Đã thông báo hủy lịch tới ${count} thành viên.`
            );
          } else if (params.isUpdate) {
            sahoToast.success(
              'Đã cập nhật lời mời Google Calendar',
              `Đã gửi bản cập nhật lịch họp tới ${count} thành viên.`
            );
          } else {
            sahoToast.success(
              'Đã gửi lời mời Google Calendar',
              viaGcal
                ? `Đã tạo sự kiện trên Google Calendar và mời ${count} thành viên.`
                : `Đã gửi lịch họp tới ${count} thành viên qua email.`
            );
          }
        } else if (data?.code === 'NO_VALID_EMAILS') {
          if (params.action === 'request') {
            sahoToast.warning('Chưa gửi được lời mời lịch', data.error || 'Thiếu email hợp lệ.');
          }
        } else {
          sahoToast.warning(
            'Chưa gửi được lời mời Google Calendar',
            data?.error || 'Không thể gửi email lời mời lịch lúc này.'
          );
        }
      } catch {
        sahoToast.warning(
          'Chưa gửi được lời mời Google Calendar',
          'Lỗi kết nối khi gửi email lời mời lịch.'
        );
      }
    },
    [currentUser?.name, currentUser?.account]
  );

  const createSchedule = useCallback(
    async (input: CreateMeetingScheduleInput): Promise<MeetingScheduleRecord | null> => {
      if (!currentUser || !canUseMeetings) return null;
      const cleanTopic = input.topic.trim();
      if (!cleanTopic || !input.date || !input.roomId) return null;

      const scheduleId = `sched-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const record: MeetingScheduleRecord = {
        id: scheduleId,
        topic: cleanTopic,
        date: input.date,
        startTime: input.startTime || '09:00',
        endTime: input.endTime || '10:00',
        recurrence: input.recurrence || 'one-time',
        roomId: input.roomId,
        roomTitle: input.roomTitle || input.roomId,
        description: (input.description || '').trim(),
        invitedAccounts: Array.from(new Set((input.invitedAccounts || []).filter(Boolean))),
        isPrivate: Boolean(input.isPrivate),
        autoRecordMeetingNote: Boolean(input.autoRecordMeetingNote),
        autoCreateMeetingTasks: Boolean(input.autoCreateMeetingTasks),
        sendCalendarInvite: Boolean(input.sendCalendarInvite),
        calendarSequence: 0,
        createdByAccount: currentUser.account,
        createdByName: currentUser.name || currentUser.account,
        createdAt: Date.now(),
      };
      await set(ref(database, `${MEETINGS_ROOT_NODE}/schedules/${scheduleId}`), record);

      // If booked into a Private room, ensure all invited schedule members are also allowed in that room
      const targetRoomObj = dbRoomsMap[record.roomId];
      if (targetRoomObj?.isPrivate && record.invitedAccounts.length > 0) {
        const merged = new Map<string, string>();
        (targetRoomObj.allowedAccounts || []).forEach((a) => {
          const c = (a || '').trim();
          if (c) merged.set(c.toLowerCase(), c);
        });
        record.invitedAccounts.forEach((a) => {
          const c = (a || '').trim();
          if (c) merged.set(c.toLowerCase(), c);
        });
        update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${record.roomId}`), {
          allowedAccounts: Array.from(merged.values()),
          updatedAt: Date.now(),
        }).catch(() => {});
      }

      // Notify every invited member (excluding creator) via in-app bell + web push
      const displayDate = /^\d{4}-\d{2}-\d{2}$/.test(record.date)
        ? record.date.split('-').reverse().join('/')
        : record.date;
      record.invitedAccounts.forEach((acc) => {
        if (!acc || acc.toLowerCase() === currentUser.account.toLowerCase()) return;
        sendPushNotification({
          targetAccount: acc,
          title: `📅 Lịch họp mới: ${record.topic}`,
          body: `${currentUser.name || currentUser.account} đã mời bạn họp lúc ${record.startTime}–${record.endTime} ngày ${displayDate} tại ${record.roomTitle}.`,
          url: `/meetings/${encodeURIComponent(record.roomId)}`,
          senderAccount: currentUser.account,
          senderName: currentUser.name || currentUser.account,
          type: 'GENERAL',
        }).catch(() => {});
      });

      // Fire-and-forget RFC 5545 .ics calendar invite via SMTP (never blocks schedule save)
      if (record.sendCalendarInvite && record.invitedAccounts.length > 0) {
        void dispatchCalendarInviteEmail({
          action: 'request',
          record,
          sequence: 0,
        });
      }

      return record;
    },
    [currentUser, canUseMeetings, dbRoomsMap, dispatchCalendarInviteEmail]
  );

  const updateSchedule = useCallback(
    async (
      scheduleId: string,
      updates: Partial<CreateMeetingScheduleInput>
    ): Promise<boolean> => {
      if (!currentUser || !canUseMeetings || !scheduleId) return false;
      const existingTarget = schedulesRef.current.find((s) => s.id === scheduleId);
      const isSystemWeekly = Boolean(
        existingTarget?.isSystemWeeklyRoleMeeting ||
          scheduleId.startsWith('sched-weekly-sunday-')
      );
      // System weekly Sunday role meetings can ONLY be modified by Admin
      if (isSystemWeekly && currentUser.role !== 'Admin') {
        sahoToast.error('Chỉ Admin mới có quyền chỉnh sửa lịch họp định kỳ Chủ nhật.');
        return false;
      }

      const prevSendInvite = Boolean(existingTarget?.sendCalendarInvite);
      const nextSendInvite =
        updates.sendCalendarInvite !== undefined
          ? Boolean(updates.sendCalendarInvite)
          : prevSendInvite;

      const prevInvitedNormalized = (existingTarget?.invitedAccounts || []).map((a) =>
        a.trim().toLowerCase()
      );
      const nextInvitedList =
        updates.invitedAccounts !== undefined
          ? Array.from(new Set(updates.invitedAccounts.filter(Boolean)))
          : existingTarget?.invitedAccounts || [];
      const nextInvitedNormalized = nextInvitedList.map((a) => a.trim().toLowerCase());
      const removedAccounts = (existingTarget?.invitedAccounts || []).filter(
        (a) => !nextInvitedNormalized.includes(a.trim().toLowerCase())
      );

      const coreFieldsChanged = Boolean(
        existingTarget &&
          ((updates.topic !== undefined && updates.topic.trim() !== existingTarget.topic) ||
            (updates.date !== undefined && updates.date !== existingTarget.date) ||
            (updates.startTime !== undefined && updates.startTime !== existingTarget.startTime) ||
            (updates.endTime !== undefined && updates.endTime !== existingTarget.endTime) ||
            (updates.recurrence !== undefined && updates.recurrence !== existingTarget.recurrence) ||
            (updates.roomId !== undefined && updates.roomId !== existingTarget.roomId) ||
            (updates.description !== undefined &&
              updates.description.trim() !== (existingTarget.description || '').trim()) ||
            (updates.invitedAccounts !== undefined &&
              JSON.stringify([...prevInvitedNormalized].sort()) !==
                JSON.stringify([...nextInvitedNormalized].sort())))
      );

      const shouldSendRequest =
        nextSendInvite && existingTarget && (coreFieldsChanged || !prevSendInvite);
      // When backed by Google Calendar API (googleCalendarEventId exists), PATCH with the new attendees
      // list already notifies removed attendees automatically — only send a manual cancel on legacy SMTP .ics.
      const shouldSendCancelToRemoved =
        prevSendInvite &&
        removedAccounts.length > 0 &&
        !existingTarget?.googleCalendarEventId;
      const nextSequence =
        shouldSendRequest || shouldSendCancelToRemoved
          ? (existingTarget?.calendarSequence ?? 0) + 1
          : existingTarget?.calendarSequence ?? 0;

      const payload: Record<string, any> = {
        updatedAt: Date.now(),
      };
      if (isSystemWeekly && existingTarget) {
        // Persist complete base record so overrides stay intact in Firebase
        payload.id = scheduleId;
        payload.isSystemWeeklyRoleMeeting = true;
        payload.roleCode = existingTarget.roleCode || '';
        payload.topic = (updates.topic ?? existingTarget.topic).trim();
        payload.date = updates.date ?? existingTarget.date;
        payload.startTime = updates.startTime ?? existingTarget.startTime;
        payload.endTime = updates.endTime ?? existingTarget.endTime;
        payload.recurrence = updates.recurrence ?? existingTarget.recurrence;
        payload.roomId = updates.roomId ?? existingTarget.roomId;
        payload.roomTitle = updates.roomTitle ?? existingTarget.roomTitle;
        payload.description = (updates.description ?? existingTarget.description ?? '').trim();
        payload.isPrivate =
          updates.isPrivate !== undefined
            ? Boolean(updates.isPrivate)
            : Boolean(existingTarget.isPrivate);
        payload.autoRecordMeetingNote =
          updates.autoRecordMeetingNote !== undefined
            ? Boolean(updates.autoRecordMeetingNote)
            : Boolean(existingTarget.autoRecordMeetingNote);
        payload.autoCreateMeetingTasks =
          updates.autoCreateMeetingTasks !== undefined
            ? Boolean(updates.autoCreateMeetingTasks)
            : Boolean(existingTarget.autoCreateMeetingTasks);
        payload.sendCalendarInvite = nextSendInvite;
        payload.calendarSequence = nextSequence;
        payload.createdByAccount = existingTarget.createdByAccount || 'system';
        payload.createdByName = existingTarget.createdByName || 'Hệ thống (Admin)';
        payload.createdAt = existingTarget.createdAt || Date.now();
        if (updates.invitedAccounts !== undefined) {
          payload.invitedAccounts = nextInvitedList;
          payload.customInvitedAccounts = true;
        }
      } else {
        if (updates.topic !== undefined) payload.topic = updates.topic.trim();
        if (updates.date !== undefined) payload.date = updates.date;
        if (updates.startTime !== undefined) payload.startTime = updates.startTime;
        if (updates.endTime !== undefined) payload.endTime = updates.endTime;
        if (updates.recurrence !== undefined) payload.recurrence = updates.recurrence;
        if (updates.roomId !== undefined) payload.roomId = updates.roomId;
        if (updates.roomTitle !== undefined) payload.roomTitle = updates.roomTitle;
        if (updates.description !== undefined) payload.description = updates.description.trim();
        if (updates.invitedAccounts !== undefined) {
          payload.invitedAccounts = nextInvitedList;
        }
        if (updates.isPrivate !== undefined) {
          payload.isPrivate = Boolean(updates.isPrivate);
        }
        if (updates.autoRecordMeetingNote !== undefined) {
          payload.autoRecordMeetingNote = Boolean(updates.autoRecordMeetingNote);
        }
        if (updates.autoCreateMeetingTasks !== undefined) {
          payload.autoCreateMeetingTasks = Boolean(updates.autoCreateMeetingTasks);
        }
        if (updates.sendCalendarInvite !== undefined) {
          payload.sendCalendarInvite = nextSendInvite;
        }
        if (shouldSendRequest || shouldSendCancelToRemoved) {
          payload.calendarSequence = nextSequence;
        }
      }
      await update(ref(database, `${MEETINGS_ROOT_NODE}/schedules/${scheduleId}`), payload);

      if (existingTarget && (shouldSendRequest || shouldSendCancelToRemoved)) {
        const mergedRecord: MeetingScheduleRecord = {
          ...existingTarget,
          topic: (updates.topic ?? existingTarget.topic).trim(),
          date: updates.date ?? existingTarget.date,
          startTime: updates.startTime ?? existingTarget.startTime,
          endTime: updates.endTime ?? existingTarget.endTime,
          recurrence: updates.recurrence ?? existingTarget.recurrence,
          roomId: updates.roomId ?? existingTarget.roomId,
          roomTitle: updates.roomTitle ?? existingTarget.roomTitle,
          description: (updates.description ?? existingTarget.description ?? '').trim(),
          invitedAccounts: nextInvitedList,
          sendCalendarInvite: nextSendInvite,
          calendarSequence: nextSequence,
        };
        if (shouldSendRequest && mergedRecord.invitedAccounts.length > 0) {
          void dispatchCalendarInviteEmail({
            action: 'request',
            isUpdate: prevSendInvite,
            record: mergedRecord,
            sequence: nextSequence,
          });
        }
        if (shouldSendCancelToRemoved) {
          void dispatchCalendarInviteEmail({
            action: 'cancel',
            record: mergedRecord,
            overrideAccounts: removedAccounts,
            sequence: nextSequence,
          });
        }
      }

      return true;
    },
    [currentUser, canUseMeetings, dispatchCalendarInviteEmail]
  );

  const deleteSchedule = useCallback(
    async (scheduleId: string) => {
      if (!scheduleId || !currentUser) return;
      const existingTarget = schedulesRef.current.find((s) => s.id === scheduleId);
      const isSystemWeekly = Boolean(
        existingTarget?.isSystemWeeklyRoleMeeting ||
          scheduleId.startsWith('sched-weekly-sunday-')
      );
      if (isSystemWeekly) {
        if (currentUser.role !== 'Admin') {
          sahoToast.error('Chỉ Admin mới có quyền xóa lịch họp định kỳ Chủ nhật.');
          return;
        }
        await set(
          ref(database, `${MEETINGS_ROOT_NODE}/deletedSystemSchedules/${scheduleId}`),
          true
        );
      }
      const shouldSendCancelInvite =
        Boolean(existingTarget?.sendCalendarInvite) &&
        (existingTarget?.invitedAccounts?.length ?? 0) > 0 &&
        !isMeetingScheduleEnded(existingTarget);
      if (shouldSendCancelInvite && existingTarget) {
        void dispatchCalendarInviteEmail({
          action: 'cancel',
          record: existingTarget,
          sequence: (existingTarget.calendarSequence ?? 0) + 1,
        });
      }
      await remove(ref(database, `${MEETINGS_ROOT_NODE}/schedules/${scheduleId}`));
    },
    [currentUser, dispatchCalendarInviteEmail]
  );

  const completeSchedule = useCallback(
    async (scheduleId: string, dateKey: string, summaryId?: string): Promise<boolean> => {
      if (!currentUser || !canUseMeetings || !scheduleId || !dateKey) return false;
      const targetSchedule = schedules.find((s) => s.id === scheduleId);
      const isCreator = Boolean(
        targetSchedule?.createdByAccount &&
          currentUser.account &&
          targetSchedule.createdByAccount.trim().toLowerCase() ===
            currentUser.account.trim().toLowerCase()
      );
      const isRoleLeaderForWeekly = Boolean(
        targetSchedule?.isSystemWeeklyRoleMeeting &&
          targetSchedule.roleCode &&
          getUserRoleInSpec(currentUser, targetSchedule.roleCode) === 'Leader'
      );
      if (currentUser.role !== 'Admin' && !isCreator && !isRoleLeaderForWeekly) {
        return false;
      }
      const matchedSummary = summaryId
        ? summaries.find((s) => s.id === summaryId) || null
        : targetSchedule
          ? findMatchingSummaryForSchedule(targetSchedule, dateKey, summaries)
          : null;

      // If AI Record is currently running in this meeting's room, stop it cleanly & auto-summarize in background
      if (
        targetSchedule &&
        activeRoomIdRef.current === targetSchedule.roomId &&
        (aiAudioRecorderRef.current || aiAudioSegmentsRef.current.length > 0)
      ) {
        await stopAiAudioCapture().catch(() => {});
        const endSnap = buildCurrentAiDraftSnapshotRef.current?.(false);
        aiAudioChunksRef.current = [];
        aiAudioSegmentsRef.current = [];
        aiSpeakerTimelineRef.current = [];
        aiCaptureStartedAtRef.current = 0;
        activeAiDraftIdRef.current = null;
        setHasCapturedAiAudio(false);
        if (endSnap && endSnap.segments.length > 0) {
          void savePendingMeetingDraft(endSnap);
          setTimeout(() => {
            void triggerBackgroundAutoSummaryRef.current?.(endSnap, 'schedule-end');
          }, 0);
        }
      }

      const endMs = Date.now();
      const existingOcc = targetSchedule?.completedOccurrences?.[dateKey];
      const existingAttended = existingOcc?.attended || {};
      const startMs =
        existingOcc?.startedAt ||
        (targetSchedule ? parseScheduleStartMs(dateKey, targetSchedule.startTime) : endMs);
      const toSafeKey = (acc: string) => acc.trim().toLowerCase().replace(/[.#$/\[\]]/g, '_');

      const { updates: attUpdates, finalMap } = buildFinalizedAttendeesUpdates(
        existingAttended,
        startMs,
        endMs
      );

      const occUpdates: Record<string, any> = {
        status: 'completed',
        keepWaiting: null,
        startedAt: startMs,
        endedAt: endMs,
        endedByAccount: currentUser.account,
        endedByName: currentUser.name || currentUser.account,
        ...attUpdates,
        ...(matchedSummary ? { summaryId: matchedSummary.id } : {}),
      };

      // If ending a schedule for the room currently joined (or with live participants), capture all attendees
      const targetRoomObj = targetSchedule
        ? rooms.find((r) => r.id === targetSchedule.roomId)
        : undefined;
      Object.values(targetRoomObj?.participants || {}).forEach((p) => {
        if (!p?.account) return;
        const safeKey = toSafeKey(p.account);
        if (!safeKey || finalMap[safeKey]) return;
        const clampedJoin = Math.max(startMs, p.joinedAt || startMs);
        const entry: MeetingScheduleAttendee = {
          account: p.account,
          name: p.name || p.account,
          joinedAt: clampedJoin,
          lastSeenAt: endMs,
          leftAt: endMs,
          activeSessionStartAt: null,
          totalActiveMs: Math.max(0, endMs - clampedJoin),
        };
        finalMap[safeKey] = entry;
        occUpdates[`attended/${safeKey}`] = entry;
      });
      if (targetSchedule && activeRoomIdRef.current === targetSchedule.roomId) {
        sessionParticipantsRef.current.forEach((formattedLabel, accLower) => {
          const safeKey = toSafeKey(accLower);
          if (!safeKey || finalMap[safeKey]) return;
          const accMatch = /@([A-Za-z0-9._-]+)/.exec(formattedLabel);
          const acc = accMatch?.[1] || accLower;
          const name = formattedLabel.replace(/\s*\(@[^)]+\)\s*$/, '').trim() || acc;
          const entry: MeetingScheduleAttendee = {
            account: acc,
            name,
            joinedAt: startMs,
            lastSeenAt: endMs,
            leftAt: endMs,
            activeSessionStartAt: null,
            totalActiveMs: Math.max(0, endMs - startMs),
          };
          finalMap[safeKey] = entry;
          occUpdates[`attended/${safeKey}`] = entry;
        });
      }

      await update(
        ref(database, `${MEETINGS_ROOT_NODE}/schedules/${scheduleId}/completedOccurrences/${dateKey}`),
        occUpdates
      );

      // Stamp reverse link on the matched Meeting Note so both directions stay linked
      if (matchedSummary && targetSchedule) {
        await update(ref(database, `${MEETINGS_ROOT_NODE}/summaries/${matchedSummary.id}`), {
          scheduleId: targetSchedule.id,
          scheduleDate: dateKey,
          scheduleTopic: targetSchedule.topic,
        }).catch(() => {});
      }

      // Auto-create individual 100%-Done meeting tasks per attendee if option is enabled
      if (targetSchedule) {
        await createAutoMeetingTasksIfEnabled({
          schedule: targetSchedule,
          dateKey,
          startedAt: startMs,
          endedAt: endMs,
          attendedMap: finalMap,
        });
      }
      return true;
    },
    [
      currentUser,
      canUseMeetings,
      schedules,
      summaries,
      acquireSummariesSubscription,
      rooms,
      stopAiAudioCapture,
      parseScheduleStartMs,
      buildFinalizedAttendeesUpdates,
      createAutoMeetingTasksIfEnabled,
    ]
  );

  const reopenSchedule = useCallback(
    async (scheduleId: string, dateKey: string): Promise<boolean> => {
      if (!currentUser || !canUseMeetings || !scheduleId || !dateKey) return false;
      const key = `${scheduleId}::${dateKey}`;
      createdMeetingTasksKeysRef.current.delete(key);
      if (autoStartedAiRecordKeyRef.current === key) {
        autoStartedAiRecordKeyRef.current = null;
      }
      await remove(
        ref(database, `${MEETINGS_ROOT_NODE}/schedules/${scheduleId}/completedOccurrences/${dateKey}`)
      );
      return true;
    },
    [currentUser, canUseMeetings]
  );

  return (
    <MeetingContext.Provider
      value={{
        rooms,
        isRoomsLoaded,
        summaries,
        acquireSummariesSubscription,
        schedules,
        totalActiveParticipants,
        activeRoomsCount,
        activeRoomId,
        activeRoom,
        isRoomMinimized,
        setIsRoomMinimized,
        myPeerId,
        connectionState,
        connectionError,
        autoClosedNotice,
        dismissAutoClosedNotice,
        activeBookedWaitingSchedule,
        soloWaitPrompt,
        continueSoloWaiting,
        declineSoloWaiting,
        leaveScheduleConfirm,
        confirmLeaveAndEndMeeting,
        confirmLeaveAndKeepWaiting,
        cancelLeaveScheduleConfirm,
        callStartedAt,
        isMuted,
        isSpeakerMuted,
        isScreenSharing,
        isCameraOn,
        isHandRaised,
        hasMicPermission,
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
        micSensitivity,
        micInputLevel,
        isAiNoiseSuppression,
        isAiNoiseSuppressionReady,
        micTestState,
        micTestElapsedSec,
        isTestingMic,
        setMicVolume,
        setMicSensitivity,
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
        leaveRoom,
        requestLeaveRoom,
        toggleMute,
        toggleSpeakerMute,
        toggleScreenShare,
        switchScreenShare,
        toggleCamera,
        toggleHandRaise,
        sendChatMessage,
        editChatMessage,
        deleteChatMessage,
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
      }}
    >
      {children}
    </MeetingContext.Provider>
  );
};

export function useMeeting() {
  const ctx = useContext(MeetingContext);
  if (!ctx) {
    throw new Error('useMeeting must be used within MeetingProvider');
  }
  return ctx;
}

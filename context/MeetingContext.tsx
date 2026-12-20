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
import { onDisconnect } from 'firebase/database';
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
  MeetingRoomRecord,
  MeetingRoomKind,
  MeetingParticipant,
  MeetingChatMessage,
  MeetingPublishedTrack,
  MeetingSummaryRecord,
  canAccessMeetings,
} from '../types/meeting';

// Completely isolated RTDB root node outside `/gmm-task` so meeting signaling & chat
// NEVER trigger reloads on the main task tree.
const MEETINGS_ROOT_NODE = IS_TEST_DB ? 'saho-meetings-test' : 'saho-meetings';

const HEARTBEAT_INTERVAL_MS = 20_000;
const STALE_PARTICIPANT_MS = 90_000;
const SOLO_AUTO_CLOSE_MS = 2 * 60 * 1000; // 2 minutes alone -> auto-close room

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
}

interface MeetingContextValue {
  rooms: MeetingRoomRecord[];
  summaries: MeetingSummaryRecord[];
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
  callStartedAt: number | null;

  // Media controls
  isMuted: boolean;
  isSpeakerMuted: boolean;
  isScreenSharing: boolean;
  isCameraOn: boolean;
  isHandRaised: boolean;
  hasMicPermission: boolean;
  localScreenStream: MediaStream | null;
  localCameraStream: MediaStream | null;
  remoteMediaMap: Record<string, RemoteMediaBundle>;
  speakingPeerIds: Set<string>;

  // Audio/Video device selection
  audioDevices: MediaDeviceInfo[];
  videoDevices: MediaDeviceInfo[];
  selectedAudioDeviceId: string;
  selectedVideoDeviceId: string;
  refreshMediaDevices: () => Promise<void>;
  selectAudioDevice: (deviceId: string) => Promise<void>;
  selectVideoDevice: (deviceId: string) => Promise<void>;

  // Per-participant volume & mute controls
  peerVolumes: Record<string, number>; // 0 to 1
  locallyMutedPeers: Record<string, boolean>;
  setPeerVolume: (peerId: string, volume: number) => void;
  toggleLocalMutePeer: (peerId: string) => void;
  muteRemoteParticipant: (targetPeerId: string) => Promise<void>;

  // Recording & AI Note audio capture
  isRecording: boolean;
  recordingDurationSec: number;
  isAiAudioCapturing: boolean;
  hasCapturedAiAudio: boolean;
  isGeneratingSummary: boolean;

  // Room & call actions
  createRoom: (input: CreateRoomInput) => Promise<MeetingRoomRecord | null>;
  deleteRoom: (roomId: string) => Promise<void>;
  joinRoom: (roomId: string, roomMeta?: Partial<MeetingRoomRecord>) => Promise<boolean>;
  leaveRoom: () => Promise<void>;
  toggleMute: () => Promise<void>;
  toggleSpeakerMute: () => void;
  toggleScreenShare: () => Promise<void>;
  toggleCamera: () => Promise<void>;
  toggleHandRaise: () => void;
  sendChatMessage: (text: string) => Promise<void>;
  updateSharedNotes: (notes: string) => void;
  startLocalRecording: () => Promise<void>;
  stopLocalRecording: () => void;
  toggleAiAudioCapture: () => void;
  generateAiSummary: () => Promise<MeetingSummaryRecord | null>;
  deleteSummary: (summaryId: string) => Promise<void>;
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
const LOCAL_STORAGE_VIDEO_DEVICE = 'saho_meeting_video_device_v1';

let cachedQuackAudio: HTMLAudioElement | null = null;
let lastQuackPlayedAt = 0;

/**
 * Plays a single crisp, real duck quack ("Quạc!") from `/sounds/quack.mp3`
 * with a short cooldown so overlapping/duplicate quacks never happen.
 */
function playHandRaiseChime() {
  if (typeof window === 'undefined') return;
  const nowMs = Date.now();
  if (nowMs - lastQuackPlayedAt < 350) return;
  lastQuackPlayedAt = nowMs;

  try {
    if (!cachedQuackAudio) {
      cachedQuackAudio = new Audio('/sounds/quack.mp3');
      cachedQuackAudio.preload = 'auto';
    }
    cachedQuackAudio.pause();
    cachedQuackAudio.currentTime = 0;
    cachedQuackAudio.volume = 0.72;
    cachedQuackAudio.play().catch(() => {});
  } catch {}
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

export const MeetingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser, roles } = useApp();

  const [dbRoomsMap, setDbRoomsMap] = useState<Record<string, MeetingRoomRecord>>({});
  const [summaries, setSummaries] = useState<MeetingSummaryRecord[]>([]);

  // Active call state
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);
  const [isRoomMinimized, setIsRoomMinimized] = useState<boolean>(false);
  const [myPeerId, setMyPeerId] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<
    'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error'
  >('idle');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [autoClosedNotice, setAutoClosedNotice] = useState<string | null>(null);
  const [callStartedAt, setCallStartedAt] = useState<number | null>(null);
  const dismissAutoClosedNotice = useCallback(() => setAutoClosedNotice(null), []);

  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState<boolean>(false);
  const [isScreenSharing, setIsScreenSharing] = useState<boolean>(false);
  const [isCameraOn, setIsCameraOn] = useState<boolean>(false);
  const [isHandRaised, setIsHandRaised] = useState<boolean>(false);
  const [hasMicPermission, setHasMicPermission] = useState<boolean>(true);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [localCameraStream, setLocalCameraStream] = useState<MediaStream | null>(null);
  const [remoteMediaMap, setRemoteMediaMap] = useState<Record<string, RemoteMediaBundle>>({});
  const [subRetryNonce, setSubRetryNonce] = useState<number>(0);
  const [speakingPeerIds, setSpeakingPeerIds] = useState<Set<string>>(new Set());

  // Device selection states
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioDeviceId, setSelectedAudioDeviceId] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      return localStorage.getItem(LOCAL_STORAGE_AUDIO_DEVICE) || '';
    } catch {
      return '';
    }
  });
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      return localStorage.getItem(LOCAL_STORAGE_VIDEO_DEVICE) || '';
    } catch {
      return '';
    }
  });

  // Per-peer local volume (0..1) and local mute
  const [peerVolumes, setPeerVolumes] = useState<Record<string, number>>({});
  const [locallyMutedPeers, setLocallyMutedPeers] = useState<Record<string, boolean>>({});
  const peerVolumesRef = useRef<Record<string, number>>({});
  const locallyMutedPeersRef = useRef<Record<string, boolean>>({});
  const prevHandRaisedPeersRef = useRef<Set<string>>(new Set());
  const handRaiseInitializedForRoomRef = useRef<string | null>(null);
  const lastHandledMuteCmdRef = useRef<number>(0);

  // Recording & AI Note state
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingDurationSec, setRecordingDurationSec] = useState<number>(0);
  const [isAiAudioCapturing, setIsAiAudioCapturing] = useState<boolean>(false);
  const [hasCapturedAiAudio, setHasCapturedAiAudio] = useState<boolean>(false);
  const [isGeneratingSummary, setIsGeneratingSummary] = useState<boolean>(false);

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
  const subBatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const subRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
  const leaveRoomRef = useRef<(() => Promise<void>) | null>(null);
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

  const aiAudioRecorderRef = useRef<MediaRecorder | null>(null);
  const aiAudioChunksRef = useRef<Blob[]>([]);
  const notesDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());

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
    if (!currentUser || !canAccessMeetings(currentUser)) {
      setDbRoomsMap({});
      setSummaries([]);
      return;
    }

    const roomsRef = ref(database, `${MEETINGS_ROOT_NODE}/rooms`);
    const unsubRooms = onValue(roomsRef, (snap) => {
      if (!snap.exists()) {
        setDbRoomsMap({});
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

        cleaned[rId] = {
          ...room,
          id: room.id || rId,
          participants: freshParticipants,
        };
      });
      setDbRoomsMap(cleaned);
    });

    const summariesRef = ref(database, `${MEETINGS_ROOT_NODE}/summaries`);
    const unsubSummaries = onValue(summariesRef, (snap) => {
      if (!snap.exists()) {
        setSummaries([]);
        return;
      }
      const list = Object.values(snap.val() || {}) as MeetingSummaryRecord[];
      list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      setSummaries(list);
    });

    return () => {
      unsubRooms();
      unsubSummaries();
    };
  }, [currentUser]);

  // Build combined list of permanent dynamic rooms (All-Hands + every Admin-configured role) + custom rooms
  const rooms = useMemo<MeetingRoomRecord[]>(() => {
    const permanentList: MeetingRoomRecord[] = [];

    // 1. All-Hands room
    const allHandsId = 'room-all-hands';
    const existingAllHands = dbRoomsMap[allHandsId];
    permanentList.push({
      ...(existingAllHands || {}),
      id: allHandsId,
      title: existingAllHands?.title || 'Phòng Họp Chung Toàn Team',
      kind: 'all-hands',
      isPermanent: true,
      description:
        existingAllHands?.description ||
        'Họp định kỳ toàn dự án, tổng kết tuần và đồng bộ liên team',
      createdByAccount: existingAllHands?.createdByAccount || 'system',
      createdByName: existingAllHands?.createdByName || 'Hệ thống',
      createdAt: existingAllHands?.createdAt || 0,
      participants: existingAllHands?.participants || {},
      messages: existingAllHands?.messages || {},
    });

    // 2. Dynamic team rooms driven 100% by Admin-configured `roles`
    roles.forEach((r) => {
      const code = (r.code || '').trim();
      if (!code) return;
      const roomId = `room-team-${slugifyRoomId(code)}`;
      const existing = dbRoomsMap[roomId];
      const displayName =
        r.name && r.name.trim().toLowerCase() !== code.toLowerCase()
          ? `Team ${code} — ${r.name}`
          : `Team ${code}`;
      permanentList.push({
        ...(existing || {}),
        id: roomId,
        title: displayName,
        kind: 'team',
        roleCode: code,
        isPermanent: true,
        description:
          existing?.description ||
          `Phòng họp Chủ Nhật & trao đổi chuyên môn của team ${code}`,
        createdByAccount: existing?.createdByAccount || 'system',
        createdByName: existing?.createdByName || 'Hệ thống',
        createdAt: existing?.createdAt || 0,
        participants: existing?.participants || {},
        messages: existing?.messages || {},
      });
    });

    const permanentIds = new Set(permanentList.map((r) => r.id));

    // 3. Ad-hoc / urgent / transfer rooms stored in Firebase
    const customRooms = Object.values(dbRoomsMap)
      .filter((r) => !permanentIds.has(r.id) && !r.isPermanent)
      .sort((a, b) => {
        const aCount = Object.keys(a.participants || {}).length;
        const bCount = Object.keys(b.participants || {}).length;
        if (aCount !== bCount) return bCount - aCount;
        return (b.createdAt || 0) - (a.createdAt || 0);
      });

    return [...permanentList, ...customRooms];
  }, [dbRoomsMap, roles]);

  const activeRoom = useMemo(
    () => (activeRoomId ? rooms.find((r) => r.id === activeRoomId) || dbRoomsMap[activeRoomId] || null : null),
    [activeRoomId, rooms, dbRoomsMap]
  );

  const totalActiveParticipants = useMemo(() => {
    return rooms.reduce((sum, r) => sum + Object.keys(r.participants || {}).length, 0);
  }, [rooms]);

  const activeRoomsCount = useMemo(() => {
    return rooms.filter((r) => Object.keys(r.participants || {}).length > 0).length;
  }, [rooms]);

  // Ensure AudioContext + mixed destination exist for both speaking detection and local recording
  const ensureAudioMixer = useCallback(() => {
    if (typeof window === 'undefined') return null;
    if (!audioContextRef.current) {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return null;
      const ctx = new AudioCtx();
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

  // Enumerate connected microphones & cameras (deduplicated & excluding empty unpermitted stubs)
  const refreshMediaDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const seenMicIds = new Set<string>();
      const seenCamIds = new Set<string>();
      const mics: MediaDeviceInfo[] = [];
      const cams: MediaDeviceInfo[] = [];

      for (const d of devices) {
        const id = (d.deviceId || '').trim();
        if (!id) continue; // Browser returns empty deviceId before permission is granted
        if (d.kind === 'audioinput' && !seenMicIds.has(id)) {
          seenMicIds.add(id);
          mics.push(d);
        } else if (d.kind === 'videoinput' && !seenCamIds.has(id)) {
          seenCamIds.add(id);
          cams.push(d);
        }
      }

      setAudioDevices(mics);
      setVideoDevices(cams);

      setSelectedAudioDeviceId((prev) => {
        if (prev && mics.some((m) => m.deviceId === prev)) return prev;
        return mics[0]?.deviceId || '';
      });
      setSelectedVideoDeviceId((prev) => {
        if (prev && cams.some((c) => c.deviceId === prev)) return prev;
        return cams[0]?.deviceId || '';
      });
    } catch {}
  }, []);

  useEffect(() => {
    refreshMediaDevices();
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) return;
    const onDeviceChange = () => {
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

  // Listen for remote Host Mute command directed at self
  useEffect(() => {
    if (!activeRoom || !myPeerId) return;
    const me = activeRoom.participants?.[myPeerId];
    if (!me?.muteCommandAt || me.muteCommandAt <= lastHandledMuteCmdRef.current) return;
    lastHandledMuteCmdRef.current = me.muteCommandAt;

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

  const attachRemoteAudioElement = useCallback(
    (elementKey: string, stream: MediaStream) => {
      if (typeof document === 'undefined') return;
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
      audioEl.play().catch(() => {
        // Autoplay policy will resume on next interaction
      });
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
    async (forceRecreate = false): Promise<{ pc: RTCPeerConnection; existingSessionId: string | null }> => {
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
        try {
          existingPc.oniceconnectionstatechange = null;
          existingPc.close();
        } catch {}
      }
      pubPcRef.current = null;
      pubSessionIdRef.current = null;
      pubExtmapRef.current.clear();
      localTransceiversRef.current = {};
      localTracksMetaRef.current = {};

      const iceServers = await getCachedIceServers();
      const pc = new RTCPeerConnection({
        iceServers,
        bundlePolicy: 'max-bundle',
      });
      pc.oniceconnectionstatechange = () => {
        const state = pc.iceConnectionState;
        if (state === 'connected' || state === 'completed') {
          setConnectionState('connected');
        } else if (state === 'disconnected') {
          setConnectionState('reconnecting');
        } else if (state === 'failed') {
          if (pubPcRef.current === pc) {
            pubPcRef.current = null;
            pubSessionIdRef.current = null;
          }
        }
      };

      pubPcRef.current = pc;
      return { pc, existingSessionId: null };
    },
    [getCachedIceServers]
  );

  // Create a brand-new Subscribe RTCPeerConnection bound to its own isolated midMap
  // so seamless swaps (e.g. when a peer starts Screen Share / Camera) never collide with the old PC.
  const createSubscribePcInstance = useCallback(
    async (
      midMap: Map<string, { peerId: string; trackName: string; kind: MeetingPublishedTrack['kind'] }>
    ): Promise<RTCPeerConnection> => {
      const iceServers = await getCachedIceServers();
      const subPc = new RTCPeerConnection({
        iceServers,
        bundlePolicy: 'max-bundle',
      });

      subPc.ontrack = (event) => {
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
          attachRemoteAudioElement(meta.peerId, audioStream);
          registerAudioStreamForMixerAndMeter(meta.peerId, audioStream);
        } else if (meta.kind === 'screen-audio') {
          // Dedicated 1-track <audio> element + dedicated Web Audio mixer node so Chromium's
          // single-track-per-MediaStreamAudioSourceNode rule NEVER drops shared tab/app audio!
          const screenAudioStream = new MediaStream([event.track]);
          attachRemoteAudioElement(`${meta.peerId}::screen-audio`, screenAudioStream);
          attachAuxiliaryAudioToMixer(`remote-screen-audio::${meta.peerId}`, event.track);
        } else if (meta.kind === 'screen-video') {
          existing.screenStream = new MediaStream([event.track]);
        } else if (meta.kind === 'camera-video') {
          existing.cameraStream = new MediaStream([event.track]);
        }

        remoteMediaRef.current[meta.peerId] = { ...existing };
        setRemoteMediaMap({ ...remoteMediaRef.current });

        event.track.onended = () => {
          // Ignore track end events coming from a superseded / closed PeerConnection
          if (subPcRef.current !== subPc) return;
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
          if (subPcRef.current === subPc) {
            subPcRef.current = null;
            subSessionIdRef.current = null;
          }
        }
      };

      return subPc;
    },
    [
      getCachedIceServers,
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
      await enqueuePubOp(async () => {
        if (!activeRoomIdRef.current || !myPeerIdRef.current || items.length === 0) return;
        if (!hasRemotePeersRef.current) return;

        const doPublish = async (forceFresh: boolean) => {
          const { pc, existingSessionId } = await ensurePublishPc(forceFresh);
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
          const safeOfferSdp = sanitizeSdpExtmaps(offer.sdp || '', pubExtmapRef.current);
          await pc.setLocalDescription({ type: offer.type, sdp: safeOfferSdp });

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
    [enqueuePubOp, ensurePublishPc, syncLocalTracksToFirebase]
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
      try {
        pubPcRef.current.oniceconnectionstatechange = null;
        pubPcRef.current.close();
      } catch {}
      pubPcRef.current = null;
    }
    if (subPcRef.current) {
      try {
        subPcRef.current.ontrack = null;
        subPcRef.current.oniceconnectionstatechange = null;
        subPcRef.current.close();
      } catch {}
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
  }, []);

  // Auto-manage SFU transmission lifecycle based on whether other participants are present:
  // - 0 other peers -> stop SFU upload/download after 3s grace (0 bandwidth consumed!)
  // - >=1 other peer -> immediately publish active local streams (mic, screen, camera) & subscribe to theirs
  useEffect(() => {
    if (!activeRoom || !myPeerId || connectionState !== 'connected') return;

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
      // If alone in the room for 2 minutes with no 2nd member joining, auto-close room & notify user
      if (!soloCloseTimerRef.current) {
        soloCloseTimerRef.current = setTimeout(() => {
          soloCloseTimerRef.current = null;
          if (!hasRemotePeersRef.current && activeRoomIdRef.current) {
            leaveRoomRef.current?.();
            setAutoClosedNotice('Phòng họp đã đóng do không có thêm thành viên tham gia.');
          }
        }, SOLO_AUTO_CLOSE_MS);
      }
      return;
    }

    // At least 1 remote peer is in the room -> cancel idle shutdown & solo auto-close timer
    if (idleSuspendTimerRef.current) {
      clearTimeout(idleSuspendTimerRef.current);
      idleSuspendTimerRef.current = null;
    }
    if (soloCloseTimerRef.current) {
      clearTimeout(soloCloseTimerRef.current);
      soloCloseTimerRef.current = null;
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
    currentUser?.account,
    publishLocalTracks,
    suspendIdleSfuTransmission,
  ]);

  // Auto-subscribe to any new remote tracks published by other participants.
  // Batches ALL remote peers into ONE `init-and-add-tracks` + ONE `renegotiate` (debounced 220ms)
  // to minimize Vercel serverless invocations even in large team meetings.
  useEffect(() => {
    if (!activeRoom || !myPeerId || connectionState !== 'connected') return;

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
      allowSplitFallback: boolean
    ): Promise<void> => {
      if (!activeRoomIdRef.current || !myPeerIdRef.current || batchItems.length === 0) return;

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
        ? await createSubscribePcInstance(workingMidMap)
        : existingPc!;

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
        const prevPcToClose = useFreshSession ? existingPc : null;
        if (useFreshSession) {
          subPcRef.current = livePc;
          subSessionIdRef.current = activeSessionId;
          subExtmapRef.current = workingExtmap;
          midToRemoteMetaRef.current = workingMidMap;
        }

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
          const answer = await livePc.createAnswer();
          await livePc.setLocalDescription(answer);
          await callSfuApi({
            action: 'renegotiate',
            sessionId: activeSessionId,
            sessionDescription: {
              type: answer.type,
              sdp: answer.sdp,
            },
          });
        }

        // Now cleanly retire the superseded old Subscribe PC after fresh PC is live
        if (prevPcToClose && prevPcToClose !== livePc) {
          try {
            prevPcToClose.ontrack = null;
            prevPcToClose.oniceconnectionstatechange = null;
            prevPcToClose.close();
          } catch {}
        }

        if (needsDelayedRetry) {
          if (subRetryTimerRef.current) clearTimeout(subRetryTimerRef.current);
          subRetryTimerRef.current = setTimeout(() => {
            subRetryTimerRef.current = null;
            setSubRetryNonce((n) => n + 1);
          }, 1200);
        }
      } catch (err) {
        if (useFreshSession && livePc !== existingPc) {
          try {
            livePc.ontrack = null;
            livePc.close();
          } catch {}
          if (subPcRef.current === livePc) {
            subPcRef.current = existingPc;
            subSessionIdRef.current = existingSessionId;
          }
        }

        if (!useFreshSession) {
          // Existing subPc failed (HTTP 410 or SDP/BUNDLE negotiation error): retry immediately with fresh PC
          await subscribeBatch(batchItems, true, allowSplitFallback);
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
                await subscribeBatch(singlePeerItems, false, false);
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
          setSubRetryNonce((n) => n + 1);
        }, 1500);
        console.warn('[Meeting/SFU] Remote subscribe failed:', err);
      }
    };

    // Coalesce rapid track announcements (220ms) into ONE single batched Vercel API call
    if (subBatchTimerRef.current) {
      clearTimeout(subBatchTimerRef.current);
    }
    subBatchTimerRef.current = setTimeout(() => {
      subBatchTimerRef.current = null;
      const batch = pendingSubItemsRef.current.splice(0, pendingSubItemsRef.current.length);
      if (batch.length === 0) return;
      enqueueSubOp(async () => {
        await subscribeBatch(batch, false, true);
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
    unregisterAudioStreamForPeer,
  ]);

  // Stop local recording helper
  const stopLocalRecording = useCallback(() => {
    if (screenRecordTimerRef.current) {
      clearInterval(screenRecordTimerRef.current);
      screenRecordTimerRef.current = null;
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
    detachAuxiliaryAudioFromMixer('fallback-record-audio');
    setIsRecording(false);
    setRecordingDurationSec(0);
    const rId = activeRoomIdRef.current;
    const pId = myPeerIdRef.current;
    if (rId && pId) {
      update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
        isRecording: false,
      }).catch(() => {});
    }
  }, []);

  const stopAiAudioCapture = useCallback(() => {
    const rec = aiAudioRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {}
    }
    aiAudioRecorderRef.current = null;
    setIsAiAudioCapturing(false);
  }, []);

  // Leave current room cleanly and tear down WebRTC + timers
  const leaveRoom = useCallback(async () => {
    stopLocalRecording();
    stopAiAudioCapture();

    if (heartbeatIntervalRef.current) {
      clearInterval(heartbeatIntervalRef.current);
      heartbeatIntervalRef.current = null;
    }
    if (speakingIntervalRef.current) {
      clearInterval(speakingIntervalRef.current);
      speakingIntervalRef.current = null;
    }
    if (idleSuspendTimerRef.current) {
      clearTimeout(idleSuspendTimerRef.current);
      idleSuspendTimerRef.current = null;
    }
    if (soloCloseTimerRef.current) {
      clearTimeout(soloCloseTimerRef.current);
      soloCloseTimerRef.current = null;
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
    trackRetryCountRef.current.clear();
    isPublishingInitialRef.current = false;

    // Explicitly close published tracks on Cloudflare SFU immediately so zero server resources linger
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

    const rId = activeRoomIdRef.current;
    const pId = myPeerIdRef.current;
    activeRoomIdRef.current = null;
    myPeerIdRef.current = null;
    isJoiningRef.current = false;
    hasConfirmedPresenceRef.current = false;
    hasRemotePeersRef.current = false;
    pubSessionIdRef.current = null;
    subSessionIdRef.current = null;

    if (rId && pId) {
      try {
        await remove(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`));
      } catch {}
    }

    if (pubPcRef.current) {
      try {
        pubPcRef.current.oniceconnectionstatechange = null;
        pubPcRef.current.close();
      } catch {}
      pubPcRef.current = null;
    }

    if (subPcRef.current) {
      try {
        subPcRef.current.ontrack = null;
        subPcRef.current.oniceconnectionstatechange = null;
        subPcRef.current.close();
      } catch {}
      subPcRef.current = null;
    }

    if (localAudioStreamRef.current) {
      localAudioStreamRef.current.getTracks().forEach((t) => t.stop());
      localAudioStreamRef.current = null;
    }
    if (localScreenStreamRef.current) {
      localScreenStreamRef.current.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current = null;
    }
    if (localCameraStreamRef.current) {
      localCameraStreamRef.current.getTracks().forEach((t) => t.stop());
      localCameraStreamRef.current = null;
    }

    Array.from(audioElementsRef.current.keys()).forEach((pid) => {
      unregisterAudioStreamForPeer(pid);
    });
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

    setActiveRoomId(null);
    setIsRoomMinimized(false);
    setMyPeerId(null);
    setConnectionState('idle');
    setConnectionError(null);
    setCallStartedAt(null);
    setIsMuted(true);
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
    prevHandRaisedPeersRef.current = new Set();
    handRaiseInitializedForRoomRef.current = null;
    lastHandledMuteCmdRef.current = 0;
  }, [stopLocalRecording, stopAiAudioCapture, unregisterAudioStreamForPeer]);

  useEffect(() => {
    leaveRoomRef.current = leaveRoom;
  }, [leaveRoom]);

  // Clean up on tab close AND on React unmount / Next.js Fast Refresh so old PCs & Firebase presence never leak
  useEffect(() => {
    const teardownOnExit = () => {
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
      if (idleSuspendTimerRef.current) {
        clearTimeout(idleSuspendTimerRef.current);
        idleSuspendTimerRef.current = null;
      }
      if (soloCloseTimerRef.current) {
        clearTimeout(soloCloseTimerRef.current);
        soloCloseTimerRef.current = null;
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
      try {
        pubPcRef.current?.close();
      } catch {}
      try {
        subPcRef.current?.close();
      } catch {}
      localAudioStreamRef.current?.getTracks().forEach((t) => t.stop());
      localScreenStreamRef.current?.getTracks().forEach((t) => t.stop());
      localCameraStreamRef.current?.getTracks().forEach((t) => t.stop());
      audioElementsRef.current.forEach((el) => {
        try {
          el.pause();
          el.srcObject = null;
        } catch {}
      });
      audioElementsRef.current.clear();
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
  }, []);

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
      if (!currentUser || !canAccessMeetings(currentUser)) {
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

      if (activeRoomIdRef.current) {
        await leaveRoom();
      }

      isJoiningRef.current = true;
      hasConfirmedPresenceRef.current = false;

      const peerId = `peer-${currentUser.account.toLowerCase().replace(/[^a-z0-9]/g, '')}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      activeRoomIdRef.current = roomId;
      myPeerIdRef.current = peerId;
      setActiveRoomId(roomId);
      setIsRoomMinimized(false);
      setMyPeerId(peerId);
      setConnectionState('connecting');
      setConnectionError(null);

      try {
        // Evict any previous / stale peer records for this same account (and expired ghosts) in Firebase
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
              }
            });
            if (staleDeletions.length > 0) {
              await Promise.all(staleDeletions);
            }
          }
        } catch {}

        // Abort safely if unmounted or left room during async setup
        if (myPeerIdRef.current !== peerId) {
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
        }

        // 1. Pre-fetch & cache ICE servers (Cloudflare TURN + STUN).
        // Both Publish & Subscribe SFU sessions are created lazily right when tracks are
        // published/subscribed so Cloudflare never 410-expires idle sessions while alone in a room.
        const iceServers = await fetchIceServers();
        iceServersRef.current = iceServers;

        if (myPeerIdRef.current !== peerId) {
          isJoiningRef.current = false;
          return false;
        }

        // 2. Request Microphone (joins MUTED by default; camera OFF by default — user unmutes when ready)
        let micStream: MediaStream | null = null;
        try {
          const audioConstraints: MediaTrackConstraints = {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            ...(selectedAudioDeviceId ? { deviceId: { ideal: selectedAudioDeviceId } } : {}),
          };
          micStream = await navigator.mediaDevices.getUserMedia({
            audio: audioConstraints,
            video: false,
          });
          // Mute microphone tracks by default upon joining
          micStream.getAudioTracks().forEach((t) => {
            t.enabled = false;
          });
          setHasMicPermission(true);
          setIsMuted(true);
          localAudioStreamRef.current = micStream;
          const activeMicId = micStream.getAudioTracks()[0]?.getSettings()?.deviceId;
          if (activeMicId) {
            setSelectedAudioDeviceId(activeMicId);
          }
          registerAudioStreamForMixerAndMeter(peerId, micStream);
          refreshMediaDevices();
        } catch (micErr) {
          console.warn('[Meeting] Mic unavailable, joining listen-only:', micErr);
          setHasMicPermission(false);
          setIsMuted(true);
        }

        // Abort safely if unmounted or left room while requesting microphone
        if (myPeerIdRef.current !== peerId) {
          micStream?.getTracks().forEach((t) => t.stop());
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

        // 4. Mark connected — SFU publish/subscribe activates automatically ONLY when >= 1 other peer is present
        setCallStartedAt(Date.now());
        setConnectionState('connected');
        isJoiningRef.current = false;

        // 6. Start heartbeat & voice-activity detection loop
        heartbeatIntervalRef.current = setInterval(() => {
          const rId = activeRoomIdRef.current;
          const pId = myPeerIdRef.current;
          if (!rId || !pId) return;
          update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
            lastHeartbeat: Date.now(),
          }).catch(() => {});
        }, HEARTBEAT_INTERVAL_MS);

        const dataBuf = new Uint8Array(128);
        speakingIntervalRef.current = setInterval(() => {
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
        }, 260);

        return true;
      } catch (err: any) {
        isJoiningRef.current = false;
        console.error('[Meeting] Failed to join room:', err);
        const msg = err?.message || 'Không thể kết nối phòng họp.';
        setConnectionError(msg);
        setConnectionState('error');
        await leaveRoom();
        return false;
      }
    },
    [
      currentUser,
      connectionState,
      leaveRoom,
      dbRoomsMap,
      rooms,
      attachRemoteAudioElement,
      registerAudioStreamForMixerAndMeter,
      publishLocalTracks,
    ]
  );

  // Toggle Microphone Mute
  const toggleMute = useCallback(async () => {
    const rId = activeRoomIdRef.current;
    const pId = myPeerIdRef.current;
    if (!rId || !pId) return;

    // If joined listen-only, try requesting mic now
    if (!localAudioStreamRef.current) {
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        localAudioStreamRef.current = micStream;
        setHasMicPermission(true);
        setIsMuted(false);
        registerAudioStreamForMixerAndMeter(pId, micStream);
        const track = micStream.getAudioTracks()[0];
        if (track) {
          await publishLocalTracks([
            { track, trackName: 'mic-audio', kind: 'audio', maxBitrate: 48_000 },
          ]);
        }
        update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
          isMuted: false,
        }).catch(() => {});
      } catch (err) {
        console.warn('[Meeting] Microphone permission denied or unavailable:', err);
      }
      return;
    }

    const nextMuted = !isMuted;
    localAudioStreamRef.current.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setIsMuted(nextMuted);
    update(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/participants/${pId}`), {
      isMuted: nextMuted,
    }).catch(() => {});
  }, [isMuted, publishLocalTracks, registerAudioStreamForMixerAndMeter]);

  const toggleSpeakerMute = useCallback(() => {
    setIsSpeakerMuted((prev) => !prev);
  }, []);

  // Toggle Screen Share (15fps, detail hint, max 1.2 Mbps for crisp code/Figma + minimal GB usage)
  const toggleScreenShare = useCallback(async () => {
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
        stream.getTracks().forEach((t) => t.stop());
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
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 15, max: 20 },
          width: { ideal: 1920, max: 1920 },
          height: { ideal: 1080, max: 1080 },
        },
        // Disable voice-only DSP (echoCancellation/noiseSuppression/autoGainControl) on shared
        // tab/app audio so music, videos & UI sounds stay stereo and crystal-clear instead of
        // sounding muffled — while `restrictOwnAudio: true` excludes Saho Task voices at OS level.
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 2,
          restrictOwnAudio: true,
        },
        systemAudio: 'include',
        windowAudio: 'window',
        selfBrowserSurface: 'exclude',
      } as any);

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

      videoTrack.onended = () => {
        // User clicked Chrome's native "Stop sharing" button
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
    } catch (err: any) {
      if (err?.name !== 'NotAllowedError') {
        console.warn('[Meeting] Screen share failed:', err);
      }
    }
  }, [
    isScreenSharing,
    publishLocalTracks,
    unpublishLocalTracks,
    attachAuxiliaryAudioToMixer,
    detachAuxiliaryAudioFromMixer,
  ]);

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
      const camStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 15, max: 20 },
          ...(selectedVideoDeviceId ? { deviceId: { ideal: selectedVideoDeviceId } } : {}),
        },
        audio: false,
      });
      const vTrack = camStream.getVideoTracks()[0];
      if (!vTrack) return;
      const activeCamId = vTrack.getSettings()?.deviceId;
      if (activeCamId) {
        setSelectedVideoDeviceId(activeCamId);
      }
      refreshMediaDevices();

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
  }, [isCameraOn, publishLocalTracks, unpublishLocalTracks]);

  // Hot-swap Microphone source without interrupting Cloudflare SFU call
  const selectAudioDevice = useCallback(
    async (deviceId: string) => {
      setSelectedAudioDeviceId(deviceId);
      try {
        localStorage.setItem(LOCAL_STORAGE_AUDIO_DEVICE, deviceId);
      } catch {}

      const pId = myPeerIdRef.current;
      const rId = activeRoomIdRef.current;
      if (!pId || !rId) return;

      try {
        const newStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: deviceId ? { exact: deviceId } : undefined,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
        const newTrack = newStream.getAudioTracks()[0];
        if (!newTrack) return;
        newTrack.enabled = !isMuted;

        const oldStream = localAudioStreamRef.current;
        localAudioStreamRef.current = newStream;
        setHasMicPermission(true);

        const micTx = localTransceiversRef.current['mic-audio'];
        if (micTx?.sender) {
          await micTx.sender.replaceTrack(newTrack);
        } else {
          await publishLocalTracks([
            { track: newTrack, trackName: 'mic-audio', kind: 'audio', maxBitrate: 48_000 },
          ]);
        }

        if (oldStream) {
          oldStream.getTracks().forEach((t) => t.stop());
        }
        registerAudioStreamForMixerAndMeter(pId, newStream);
        await refreshMediaDevices();
      } catch (err) {
        console.warn('[Meeting] Switch microphone failed:', err);
      }
    },
    [isMuted, publishLocalTracks, registerAudioStreamForMixerAndMeter, refreshMediaDevices]
  );

  // Hot-swap Camera source seamlessly
  const selectVideoDevice = useCallback(
    async (deviceId: string) => {
      setSelectedVideoDeviceId(deviceId);
      try {
        localStorage.setItem(LOCAL_STORAGE_VIDEO_DEVICE, deviceId);
      } catch {}

      if (!isCameraOn) {
        return;
      }

      try {
        const newStream = await navigator.mediaDevices.getUserMedia({
          video: {
            deviceId: deviceId ? { exact: deviceId } : undefined,
            width: { ideal: 640 },
            height: { ideal: 360 },
            frameRate: { ideal: 15, max: 20 },
          },
          audio: false,
        });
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

  // Create custom meeting room (urgent / transfer)
  const createRoom = useCallback(
    async (input: CreateRoomInput): Promise<MeetingRoomRecord | null> => {
      if (!currentUser || !canAccessMeetings(currentUser)) return null;
      const cleanTitle = input.title.trim();
      if (!cleanTitle) return null;

      const id = `room-${slugifyRoomId(cleanTitle) || 'meet'}-${Date.now().toString(36).slice(-4)}`;
      const room: MeetingRoomRecord = {
        id,
        title: cleanTitle,
        kind: input.kind || 'urgent',
        roleCode: input.roleCode || '',
        isPermanent: false,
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
      return room;
    },
    [currentUser]
  );

  const deleteRoom = useCallback(async (roomId: string) => {
    if (activeRoomIdRef.current === roomId) {
      await leaveRoom();
    }
    await remove(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${roomId}`));
  }, [leaveRoom]);

  const sendChatMessage = useCallback(
    async (text: string) => {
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
      await set(ref(database, `${MEETINGS_ROOT_NODE}/rooms/${rId}/messages/${msgId}`), msg);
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

  // Local Recording ($0): combines active screen video (or captures current tab) + mixed full-room audio
  const startLocalRecording = useCallback(async () => {
    if (isRecording) return;
    const rId = activeRoomIdRef.current;
    const pId = myPeerIdRef.current;
    if (!rId || !pId) return;

    try {
      const mixer = ensureAudioMixer();
      let videoTrack: MediaStreamTrack | null = null;

      // Prefer active screen share stream (local or remote) so user doesn't even get a second picker
      if (localScreenStreamRef.current?.getVideoTracks()[0]) {
        videoTrack = localScreenStreamRef.current.getVideoTracks()[0];
        const localScreenAudio = localScreenStreamRef.current.getAudioTracks()[0];
        if (localScreenAudio) {
          attachAuxiliaryAudioToMixer('local-screen-audio', localScreenAudio);
        }
      } else {
        const remoteWithScreen = Object.values(remoteMediaRef.current).find(
          (b) => b.screenStream && b.screenStream.getVideoTracks()[0]
        );
        if (remoteWithScreen?.screenStream) {
          videoTrack = remoteWithScreen.screenStream.getVideoTracks()[0];
        }
      }

      if (!videoTrack) {
        const capStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 15, max: 24 } },
          audio: true,
          systemAudio: 'include',
        } as any);
        fallbackRecordStreamRef.current = capStream;
        videoTrack = capStream.getVideoTracks()[0] || null;
        const capAudio = capStream.getAudioTracks()[0];
        if (capAudio) {
          attachAuxiliaryAudioToMixer('fallback-record-audio', capAudio);
        }
        if (videoTrack) {
          videoTrack.onended = () => stopLocalRecording();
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
        videoBitsPerSecond: 1_500_000,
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
      setIsRecording(true);
      setRecordingDurationSec(0);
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
  }, [isRecording, ensureAudioMixer, stopLocalRecording, activeRoom?.title, attachAuxiliaryAudioToMixer]);

  // Toggle lightweight Opus audio capture specifically for Gemini AI Vietnamese Meeting Notes ($0)
  const toggleAiAudioCapture = useCallback(() => {
    if (isAiAudioCapturing) {
      stopAiAudioCapture();
      if (aiAudioChunksRef.current.length > 0) {
        setHasCapturedAiAudio(true);
      }
      return;
    }

    const mixer = ensureAudioMixer();
    if (!mixer?.dest?.stream || mixer.dest.stream.getAudioTracks().length === 0) {
      console.warn('[Meeting] No audio track available for AI capture.');
      return;
    }

    try {
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      aiAudioChunksRef.current = [];
      const rec = new MediaRecorder(mixer.dest.stream, {
        mimeType,
        audioBitsPerSecond: 24_000, // ~10.8 MB/hour ultra-light Opus speech
      });
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          aiAudioChunksRef.current.push(e.data);
        }
      };
      rec.onstop = () => {
        if (aiAudioChunksRef.current.length > 0) {
          setHasCapturedAiAudio(true);
        }
      };
      rec.start(1500);
      aiAudioRecorderRef.current = rec;
      setIsAiAudioCapturing(true);
      setHasCapturedAiAudio(false);
    } catch (err) {
      console.warn('[Meeting] Opus audio capture unsupported:', err);
    }
  }, [isAiAudioCapturing, ensureAudioMixer, stopAiAudioCapture]);

  // Generate AI Meeting Note via Gemini and persist to `/saho-meetings/summaries`
  const generateAiSummary = useCallback(async (): Promise<MeetingSummaryRecord | null> => {
    if (!activeRoom || !currentUser || isGeneratingSummary) return null;

    if (isAiAudioCapturing) {
      stopAiAudioCapture();
      // Give MediaRecorder 150ms to flush final chunk
      await new Promise((r) => setTimeout(r, 180));
    }

    setIsGeneratingSummary(true);
    try {
      let audioBase64 = '';
      let audioMimeType = 'audio/webm';
      if (aiAudioChunksRef.current.length > 0) {
        const audioBlob = new Blob(aiAudioChunksRef.current, { type: 'audio/webm' });
        // Vercel serverless request body limit safety (~3.5MB raw -> ~4.5MB base64)
        if (audioBlob.size > 0 && audioBlob.size <= 3_300_000) {
          audioBase64 = await blobToBase64(audioBlob);
        } else if (audioBlob.size > 3_300_000) {
          // Send the most recent ~3.2MB slice so request stays within Vercel body cap
          const sliced = audioBlob.slice(audioBlob.size - 3_200_000, audioBlob.size, 'audio/webm');
          audioBase64 = await blobToBase64(sliced);
        }
      }

      const chatList = Object.values(activeRoom.messages || {})
        .sort((a, b) => a.createdAt - b.createdAt)
        .map((m) => ({
          senderName: m.senderName,
          senderAccount: m.senderAccount,
          text: m.text,
        }));

      const participantNames = Array.from(
        new Set(
          Object.values(activeRoom.participants || {}).map(
            (p) => `${p.name} (@${p.account})`
          )
        )
      );

      const res = await fetch('/api/meetings/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomTitle: activeRoom.title,
          roleCode: activeRoom.roleCode || '',
          notes: activeRoom.sharedNotes || '',
          chatMessages: chatList,
          participants: participantNames,
          audioBase64: audioBase64 || undefined,
          audioMimeType,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Không thể tổng hợp biên bản AI.');
      }

      const summaryId = `sum-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const record: MeetingSummaryRecord = {
        id: summaryId,
        roomId: activeRoom.id,
        roomTitle: activeRoom.title,
        roomKind: activeRoom.kind,
        roleCode: activeRoom.roleCode || '',
        createdAt: Date.now(),
        createdByAccount: currentUser.account,
        createdByName: currentUser.name || currentUser.account,
        durationSec: callStartedAt ? Math.max(1, Math.round((Date.now() - callStartedAt) / 1000)) : undefined,
        participants: participantNames,
        summary: data.summary || '',
        decisions: Array.isArray(data.decisions) ? data.decisions : [],
        actionItems: Array.isArray(data.actionItems) ? data.actionItems : [],
        rawNotes: activeRoom.sharedNotes || '',
      };

      await set(ref(database, `${MEETINGS_ROOT_NODE}/summaries/${summaryId}`), record);
      aiAudioChunksRef.current = [];
      setHasCapturedAiAudio(false);
      return record;
    } catch (err: any) {
      console.warn('[Meeting] AI summary failed:', err);
      return null;
    } finally {
      setIsGeneratingSummary(false);
    }
  }, [activeRoom, currentUser, isGeneratingSummary, isAiAudioCapturing, stopAiAudioCapture, callStartedAt]);

  const deleteSummary = useCallback(async (summaryId: string) => {
    await remove(ref(database, `${MEETINGS_ROOT_NODE}/summaries/${summaryId}`));
  }, []);

  return (
    <MeetingContext.Provider
      value={{
        rooms,
        summaries,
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
        callStartedAt,
        isMuted,
        isSpeakerMuted,
        isScreenSharing,
        isCameraOn,
        isHandRaised,
        hasMicPermission,
        localScreenStream,
        localCameraStream,
        remoteMediaMap,
        speakingPeerIds,
        audioDevices,
        videoDevices,
        selectedAudioDeviceId,
        selectedVideoDeviceId,
        refreshMediaDevices,
        selectAudioDevice,
        selectVideoDevice,
        peerVolumes,
        locallyMutedPeers,
        setPeerVolume,
        toggleLocalMutePeer,
        muteRemoteParticipant,
        isRecording,
        recordingDurationSec,
        isAiAudioCapturing,
        hasCapturedAiAudio,
        isGeneratingSummary,
        createRoom,
        deleteRoom,
        joinRoom,
        leaveRoom,
        toggleMute,
        toggleSpeakerMute,
        toggleScreenShare,
        toggleCamera,
        toggleHandRaise,
        sendChatMessage,
        updateSharedNotes,
        startLocalRecording,
        stopLocalRecording,
        toggleAiAudioCapture,
        generateAiSummary,
        deleteSummary,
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

'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  MessageSquare,
  Users,
  Clock,
  Video,
  FileText,
  Plus,
  X,
  RotateCcw,
  Loader2,
  Check,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Repeat,
  Search,
  CheckCircle2,
  ExternalLink,
  UserCheck,
  HelpCircle,
  FilePenLine,
  Lock,
  Mail,
  Calendar,
} from 'lucide-react';
import { buildGoogleCalendarTemplateUrl } from '../lib/meetingCalendarHelper';
import { Modal } from './common/Modal';
import { DatePicker } from './common/DatePicker';
import { TimePicker } from './common/TimePicker';
import { Dropdown, DropdownOption } from './common/Dropdown';
import { UserAvatar } from './common/UserAvatar';
import { SahoToggle, SahoTooltip } from './common/SahoControls';
import {
  MeetingRecurrence,
  MeetingRoomKind,
  MeetingRoomRecord,
  MeetingScheduleRecord,
  MeetingScheduleOccurrenceState,
  MeetingSummaryRecord,
  doesScheduleOccurOnDate,
  canUserSeeMeetingSchedule,
  computeAttendeeDurationMs,
} from '../types/meeting';
import { User, RoleItem, isUserDisabled, isRoleMatched } from '../types/task';
import type { CreateMeetingScheduleInput } from '../context/MeetingContext';

interface BookMeetingModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialDateStr: string; // YYYY-MM-DD
  editingSchedule?: MeetingScheduleRecord | null;
  readOnly?: boolean;
  occurrenceState?: MeetingScheduleOccurrenceState | null;
  linkedSummary?: MeetingSummaryRecord | null;
  onOpenSummary?: (summary: MeetingSummaryRecord) => void;
  rooms: MeetingRoomRecord[];
  schedules: MeetingScheduleRecord[];
  users: User[];
  roles: RoleItem[];
  currentUser: User | null;
  onCreateRoom: (input: {
    title: string;
    kind: MeetingRoomKind;
    roleCode?: string;
    description?: string;
    isPrivate?: boolean;
    allowedAccounts?: string[];
  }) => Promise<MeetingRoomRecord | null>;
  onSave: (
    input: CreateMeetingScheduleInput,
    editingId?: string
  ) => Promise<boolean>;
}

const MAX_DESC_LEN = 1000;
const TIMELINE_START_HOUR = 7; // 07:00
const TIMELINE_END_HOUR = 23; // 23:00
const HOUR_HEIGHT_PX = 52;

const VI_SHORT_WEEKDAYS = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];

function timeToMinutes(hhmm: string): number {
  const [h, m] = (hhmm || '09:00').split(':').map(Number);
  return (Number.isNaN(h) ? 9 : h) * 60 + (Number.isNaN(m) ? 0 : m);
}

function minutesToHHMM(total: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 55, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function addOneHour(hhmm: string): string {
  return minutesToHHMM(timeToMinutes(hhmm) + 60);
}

function parseDateStr(dateStr: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  return new Date();
}

function formatDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function getDefaultStartEndTimes(): { start: string; end: string } {
  const now = new Date();
  let h = now.getHours();
  let m = Math.ceil((now.getMinutes() + 1) / 15) * 15;
  if (m >= 60) {
    m = 0;
    h = (h + 1) % 24;
  }
  if (h < 8 || h >= 22) {
    return { start: '09:00', end: '10:00' };
  }
  const start = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return { start, end: addOneHour(start) };
}

export const BookMeetingModal: React.FC<BookMeetingModalProps> = ({
  isOpen,
  onClose,
  initialDateStr,
  editingSchedule,
  readOnly: readOnlyProp = false,
  occurrenceState = null,
  linkedSummary = null,
  onOpenSummary,
  rooms,
  schedules,
  users,
  roles,
  currentUser,
  onCreateRoom,
  onSave,
}) => {
  // System weekly Sunday role meetings are strictly read-only for non-Admin users
  const readOnly =
    readOnlyProp ||
    Boolean(editingSchedule?.isSystemWeeklyRoleMeeting && currentUser?.role !== 'Admin');
  const [topic, setTopic] = useState('');
  const [date, setDate] = useState(initialDateStr);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [recurrence, setRecurrence] = useState<MeetingRecurrence>('one-time');
  const [roomId, setRoomId] = useState('');
  const [description, setDescription] = useState('');
  const [invitedAccounts, setInvitedAccounts] = useState<string[]>([]);
  const [isPrivate, setIsPrivate] = useState(false);
  const [autoRecordMeetingNote, setAutoRecordMeetingNote] = useState(false);
  const [autoCreateMeetingTasks, setAutoCreateMeetingTasks] = useState(false);
  const [sendCalendarInvite, setSendCalendarInvite] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Inline member search popover inside the chip field
  const [isMemberPickerOpen, setIsMemberPickerOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const memberBoxRef = useRef<HTMLDivElement>(null);
  const memberInputRef = useRef<HTMLInputElement>(null);

  // Inline quick room creation
  const [isQuickCreateRoomOpen, setIsQuickCreateRoomOpen] = useState(false);
  const [quickRoomTitle, setQuickRoomTitle] = useState('');
  const [quickRoomDesc, setQuickRoomDesc] = useState('');
  const [quickRoomPrivate, setQuickRoomPrivate] = useState(false);
  const [isCreatingQuickRoom, setIsCreatingQuickRoom] = useState(false);

  // Mobile collapsible toggle for Day Timeline (always visible on desktop `lg:`)
  const [showMobileTimeline, setShowMobileTimeline] = useState(false);

  const timelineScrollRef = useRef<HTMLDivElement>(null);

  const resetForm = () => {
    setFormError(null);
    setIsQuickCreateRoomOpen(false);
    setQuickRoomTitle('');
    setQuickRoomDesc('');
    setQuickRoomPrivate(false);
    setIsMemberPickerOpen(false);
    setMemberSearch('');
    setShowMobileTimeline(false);

    if (editingSchedule) {
      setTopic(editingSchedule.topic || '');
      setDate(editingSchedule.date || initialDateStr);
      setStartTime(editingSchedule.startTime || '09:00');
      setEndTime(editingSchedule.endTime || '10:00');
      setRecurrence(editingSchedule.recurrence || 'one-time');
      setRoomId(editingSchedule.roomId || rooms[0]?.id || '');
      setDescription(editingSchedule.description || '');
      setInvitedAccounts(editingSchedule.invitedAccounts || []);
      setIsPrivate(Boolean(editingSchedule.isPrivate));
      setAutoRecordMeetingNote(Boolean(editingSchedule.autoRecordMeetingNote));
      setAutoCreateMeetingTasks(Boolean(editingSchedule.autoCreateMeetingTasks));
      setSendCalendarInvite(Boolean(editingSchedule.sendCalendarInvite));
    } else {
      const defaults = getDefaultStartEndTimes();
      setTopic('');
      setDate(initialDateStr);
      setStartTime(defaults.start);
      setEndTime(defaults.end);
      setRecurrence('one-time');
      setRoomId(rooms[0]?.id || '');
      setDescription('');
      setInvitedAccounts(currentUser?.account ? [currentUser.account] : []);
      setIsPrivate(false);
      setAutoRecordMeetingNote(false);
      setAutoCreateMeetingTasks(false);
      setSendCalendarInvite(true);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    resetForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editingSchedule?.id, initialDateStr]);

  // Close member picker when clicking outside
  useEffect(() => {
    if (!isMemberPickerOpen) return;
    const onDown = (e: MouseEvent) => {
      if (memberBoxRef.current && !memberBoxRef.current.contains(e.target as Node)) {
        setIsMemberPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [isMemberPickerOpen]);

  // Auto-scroll right-hand day timeline to selected startTime on open or date/time jump
  useEffect(() => {
    if (!isOpen) return;
    requestAnimationFrame(() => {
      const el = timelineScrollRef.current;
      if (!el) return;
      const startMins = timeToMinutes(startTime);
      const offsetHours = Math.max(0, startMins / 60 - TIMELINE_START_HOUR - 1.2);
      el.scrollTo({ top: offsetHours * HOUR_HEIGHT_PX, behavior: 'smooth' });
    });
  }, [isOpen, date]);

  const usersByAccount = useMemo(() => {
    const map = new Map<string, User>();
    users.forEach((u) => {
      if (u?.account) map.set(u.account.toLowerCase(), u);
    });
    return map;
  }, [users]);

  const usersByName = useMemo(() => {
    const map = new Map<string, User>();
    users.forEach((u) => {
      if (u?.name) map.set(u.name.trim().toLowerCase(), u);
    });
    return map;
  }, [users]);

  const invitedEmailStats = useMemo(() => {
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const validEmails: string[] = [];
    const seen = new Set<string>();
    invitedAccounts.forEach((acc) => {
      const u = usersByAccount.get((acc || '').trim().toLowerCase());
      const email = String(u?.email || '').trim().toLowerCase();
      if (email && EMAIL_RE.test(email) && !seen.has(email)) {
        seen.add(email);
        validEmails.push(email);
      }
    });
    return {
      validEmails,
      totalCount: invitedAccounts.length,
    };
  }, [invitedAccounts, usersByAccount]);

  // Compute actual attendees for completed meeting detail (merging recorded room attendance + linked AI Meeting Note)
  const actualAttendeesList = useMemo(() => {
    if (!readOnly || occurrenceState?.status !== 'completed') return [];
    const results: Array<{
      account?: string;
      name: string;
      user?: User;
      joinedAt?: number;
      durationMin?: number;
      isInvited: boolean;
    }> = [];
    const seen = new Set<string>();
    const invitedSet = new Set(invitedAccounts.map((a) => a.trim().toLowerCase()));
    const meetStartMs = occurrenceState.startedAt || 0;
    const meetEndMs = occurrenceState.endedAt || Date.now();

    const addAttendee = (
      rawAcc?: string,
      rawName?: string,
      joinedAt?: number,
      durationMin?: number
    ) => {
      let acc = (rawAcc || '').trim();
      let name = (rawName || '').trim();
      let user = acc ? usersByAccount.get(acc.toLowerCase()) : undefined;
      if (!user && name) {
        const accMatch = /@([A-Za-z0-9._-]+)/.exec(name);
        if (accMatch) {
          acc = acc || accMatch[1];
          user = usersByAccount.get(accMatch[1].toLowerCase());
        }
        const cleanName = name.replace(/\s*\(@[^)]+\)\s*$/, '').trim();
        if (!user) {
          user = usersByAccount.get(cleanName.toLowerCase()) || usersByName.get(cleanName.toLowerCase());
        }
        name = cleanName;
      }
      const resolvedAcc = user?.account || acc || undefined;
      const resolvedName = user?.name || name || resolvedAcc || '';
      if (!resolvedName) return;
      const dedupeKey = resolvedAcc
        ? `acc:${resolvedAcc.toLowerCase()}`
        : `name:${resolvedName.toLowerCase()}`;
      if (seen.has(dedupeKey)) return;
      seen.add(dedupeKey);
      results.push({
        account: resolvedAcc,
        name: resolvedName,
        user,
        joinedAt,
        durationMin,
        isInvited: Boolean(resolvedAcc && invitedSet.has(resolvedAcc.toLowerCase())),
      });
    };

    // 1. Recorded real-time room attendance
    if (occurrenceState?.attended && typeof occurrenceState.attended === 'object') {
      Object.values(occurrenceState.attended)
        .sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0))
        .forEach((att) => {
          const durMs =
            meetStartMs > 0 ? computeAttendeeDurationMs(att, meetStartMs, meetEndMs) : 0;
          const durMin = durMs > 0 ? Math.max(1, Math.round(durMs / 60_000)) : undefined;
          addAttendee(att.account, att.name, att.joinedAt, durMin);
        });
    }

    // 2. Supplement from linked AI Meeting Note participants & transcript speakers
    if (linkedSummary) {
      (linkedSummary.participants || []).forEach((label) => addAttendee(undefined, label));
      (linkedSummary.dialogueHighlights || []).forEach((turn) => {
        const sp = (turn?.speaker || '').trim();
        if (!sp) return;
        if (sp.includes(',') && !sp.includes('(')) {
          sp.split(',').forEach((part) => addAttendee(undefined, part));
        } else {
          addAttendee(undefined, sp);
        }
      });
    }

    return results;
  }, [readOnly, occurrenceState, linkedSummary, invitedAccounts, usersByAccount, usersByName]);

  const selectedDateObj = useMemo(() => parseDateStr(date), [date]);

  // Existing schedules occurring on selected date (excluding the one currently being edited)
  const dayExistingSchedules = useMemo(() => {
    return schedules
      .filter((sc) => {
        if (editingSchedule && sc.id === editingSchedule.id) return false;
        return doesScheduleOccurOnDate(sc, selectedDateObj);
      })
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  }, [schedules, selectedDateObj, editingSchedule]);

  // For the narrow Day Timeline & slot suggestions, avoid stacking 10+ Sunday role meetings
  // from OTHER rooms on top of each other at 22:00-23:00 (still show this room's weekly meeting)
  const timelineDisplaySchedules = useMemo(() => {
    return dayExistingSchedules.filter(
      (sc) => !sc.isSystemWeeklyRoleMeeting || sc.roomId === roomId
    );
  }, [dayExistingSchedules, roomId]);

  // Helper: returns true if a schedule occurrence on `date` has already ended (completed or expired without join)
  // so it NO LONGER blocks booking a new meeting in the same room.
  // Schedules that are still scheduled, in-progress, or in waiting hold (`keepWaiting: true`) STILL block overlaps.
  const isScheduleEndedOnSelectedDate = useMemo(() => {
    const nowMs = Date.now();
    const todayStr = formatDateStr(new Date(nowMs));
    return (sc: MeetingScheduleRecord): boolean => {
      const occ = sc.completedOccurrences?.[date];
      if (occ?.status === 'completed') return true;

      const [eh, em] = (sc.endTime || '23:59').split(':').map(Number);
      const schedEndMs = new Date(
        selectedDateObj.getFullYear(),
        selectedDateObj.getMonth(),
        selectedDateObj.getDate(),
        Number.isFinite(eh) ? eh : 23,
        Number.isFinite(em) ? em : 59,
        0,
        0
      ).getTime();

      const targetRoom = rooms.find((r) => r.id === sc.roomId);
      const liveCount = Object.values(targetRoom?.participants || {}).filter(
        (p) => Boolean(p && p.peerId && p.account)
      ).length;

      if (occ?.status === 'in-progress') {
        // Still active or explicitly in waiting state -> block unless past 4h overtime with empty room
        if (occ.keepWaiting && liveCount === 0) {
          return date < todayStr || nowMs > schedEndMs + 4 * 60 * 60_000;
        }
        return false;
      }

      const hasAnyAttendee = Boolean(occ?.attended && Object.keys(occ.attended).length > 0);
      if (!hasAnyAttendee && nowMs >= schedEndMs && (date < todayStr || liveCount === 0)) {
        return true;
      }
      return false;
    };
  }, [date, selectedDateObj, rooms]);

  // Smart Suggested Free Time Slots (30m & 60m slots that don't overlap uncompleted meetings)
  const suggestedSlots = useMemo(() => {
    const busy = timelineDisplaySchedules
      .filter((sc) => !isScheduleEndedOnSelectedDate(sc))
      .map((sc) => ({
        s: timeToMinutes(sc.startTime),
        e: timeToMinutes(sc.endTime),
      }));
    const isFree = (s: number, e: number) =>
      !busy.some((b) => Math.max(b.s, s) < Math.min(b.e, e));

    const now = new Date();
    const isToday = formatDateStr(now) === date;
    const baseMin = isToday
      ? Math.max(
          9 * 60,
          Math.ceil((now.getHours() * 60 + now.getMinutes() + 5) / 15) * 15
        )
      : 9 * 60;

    const candidates: Array<{ start: string; end: string }> = [];
    const probeStarts = [
      baseMin,
      baseMin + 30,
      baseMin + 60,
      10 * 60,
      14 * 60,
      15 * 60,
      20 * 60,
      20 * 60 + 30,
    ];
    for (const ps of probeStarts) {
      if (ps >= 22 * 60 + 30) continue;
      const pe = ps + 60;
      if (pe > 23 * 60 + 45) continue;
      const key = `${minutesToHHMM(ps)}-${minutesToHHMM(pe)}`;
      if (candidates.some((c) => `${c.start}-${c.end}` === key)) continue;
      if (isFree(ps, pe)) {
        candidates.push({ start: minutesToHHMM(ps), end: minutesToHHMM(pe) });
      }
      if (candidates.length >= 2) break;
    }
    if (candidates.length === 0) {
      candidates.push({ start: '09:00', end: '10:00' }, { start: '14:00', end: '15:00' });
    }
    return candidates;
  }, [timelineDisplaySchedules, date, isScheduleEndedOnSelectedDate]);

  // Check overlap conflict in the same room (ONLY against uncompleted / active / waiting meetings)
  const hasRoomConflict = useMemo(() => {
    const s = timeToMinutes(startTime);
    const e = timeToMinutes(endTime);
    return dayExistingSchedules.some(
      (sc) =>
        sc.roomId === roomId &&
        !isScheduleEndedOnSelectedDate(sc) &&
        Math.max(timeToMinutes(sc.startTime), s) < Math.min(timeToMinutes(sc.endTime), e)
    );
  }, [dayExistingSchedules, roomId, startTime, endTime, isScheduleEndedOnSelectedDate]);

  const roomOptions: DropdownOption<string>[] = useMemo(() => {
    return rooms.map((r) => {
      const pCount = Object.values(r.participants || {}).filter(
        (p) => Boolean(p && p.peerId && p.account)
      ).length;
      const subLabel =
        r.kind === 'all-hands'
          ? 'Toàn team'
          : !r.isPermanent || r.kind === 'urgent' || r.kind === 'transfer'
          ? 'Phòng họp'
          : r.roleCode
          ? `Team ${r.roleCode}`
          : 'Phòng họp';
      const icon =
        r.kind === 'all-hands' ? (
          <Users className="w-3.5 h-3.5 text-[#1890FF]" />
        ) : (
          <Video className="w-3.5 h-3.5 text-[#1890FF]" />
        );
      return {
        value: r.id,
        label: r.title,
        subLabel,
        icon,
        badge:
          pCount > 0 ? (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[rgba(10,177,133,0.14)] text-[#0AB185] text-[10px] font-bold">
              <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185]" />
              {pCount}
            </span>
          ) : undefined,
      };
    });
  }, [rooms]);

  const invitedLowerSet = useMemo(
    () => new Set(invitedAccounts.map((a) => a.toLowerCase())),
    [invitedAccounts]
  );

  const filteredMemberSuggestions = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    const activeUsers = users.filter((u) => u && u.account && !isUserDisabled(u));

    const teams: Array<{ code: string; label: string; count: number; accounts: string[] }> = [];
    const allUninvited = activeUsers.filter((u) => !invitedLowerSet.has(u.account.toLowerCase()));
    if (
      allUninvited.length > 1 &&
      (!q || 'tất cả toàn bộ team'.includes(q))
    ) {
      teams.push({
        code: 'ALL',
        label: 'Mời toàn bộ thành viên',
        count: allUninvited.length,
        accounts: allUninvited.map((u) => u.account),
      });
    }

    roles.forEach((role) => {
      const code = role.code;
      const roleUninvited = activeUsers.filter((u) => {
        if (invitedLowerSet.has(u.account.toLowerCase())) return false;
        return (u.specializations || []).some((s) => isRoleMatched(s, code, roles));
      });
      if (
        roleUninvited.length > 0 &&
        (!q ||
          code.toLowerCase().includes(q) ||
          role.name.toLowerCase().includes(q) ||
          `team ${code.toLowerCase()}`.includes(q))
      ) {
        teams.push({
          code,
          label: `Cả team ${code}`,
          count: roleUninvited.length,
          accounts: roleUninvited.map((u) => u.account),
        });
      }
    });

    const individuals = activeUsers
      .filter((u) => {
        if (invitedLowerSet.has(u.account.toLowerCase())) return false;
        if (!q) return true;
        return (
          (u.name || '').toLowerCase().includes(q) ||
          u.account.toLowerCase().includes(q) ||
          (u.specializations || []).some((s) => s.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => (a.name || a.account).localeCompare(b.name || b.account, 'vi'));

    return { teams, individuals };
  }, [users, roles, invitedLowerSet, memberSearch]);

  const handleAddAccounts = (accountsToAdd: string[]) => {
    setInvitedAccounts((prev) => Array.from(new Set([...prev, ...accountsToAdd])));
    setMemberSearch('');
  };

  const handleRemoveInvited = (account: string) => {
    setInvitedAccounts((prev) => prev.filter((a) => a.toLowerCase() !== account.toLowerCase()));
  };

  const handleStartTimeChange = (nextStart: string) => {
    setStartTime(nextStart);
    if (endTime <= nextStart) {
      setEndTime(addOneHour(nextStart));
    }
  };

  const handleShiftDate = (deltaDays: number) => {
    const next = new Date(
      selectedDateObj.getFullYear(),
      selectedDateObj.getMonth(),
      selectedDateObj.getDate() + deltaDays
    );
    setDate(formatDateStr(next));
  };

  const cycleRecurrence = () => {
    setRecurrence((prev) =>
      prev === 'one-time' ? 'weekly' : prev === 'weekly' ? 'monthly' : 'one-time'
    );
  };

  const recurrenceText =
    recurrence === 'weekly'
      ? 'Hàng tuần'
      : recurrence === 'monthly'
      ? 'Hàng tháng'
      : 'Một lần';

  const handleQuickCreateRoom = async () => {
    const clean = quickRoomTitle.trim();
    if (!clean || isCreatingQuickRoom) return;
    setIsCreatingQuickRoom(true);
    try {
      const created = await onCreateRoom({
        title: clean,
        kind: 'urgent',
        description: quickRoomDesc.trim() || undefined,
        isPrivate: quickRoomPrivate,
        allowedAccounts: quickRoomPrivate ? invitedAccounts : undefined,
      });
      if (created) {
        setRoomId(created.id);
        setQuickRoomTitle('');
        setQuickRoomDesc('');
        setQuickRoomPrivate(false);
        setIsQuickCreateRoomOpen(false);
      }
    } finally {
      setIsCreatingQuickRoom(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const cleanTopic = topic.trim();
    if (!cleanTopic) {
      setFormError('Vui lòng nhập chủ đề cuộc họp.');
      return;
    }
    if (!date) {
      setFormError('Vui lòng chọn ngày họp.');
      return;
    }
    if (endTime <= startTime) {
      setFormError('Giờ kết thúc phải lớn hơn giờ bắt đầu.');
      return;
    }
    if (!roomId) {
      setFormError('Vui lòng chọn phòng họp hoặc tạo phòng mới.');
      return;
    }
    if (hasRoomConflict) {
      setFormError(
        'Phòng họp này đã có lịch họp trùng, vui lòng chọn phòng họp khác hoặc tạo phòng mới.'
      );
      return;
    }

    const selectedRoom = rooms.find((r) => r.id === roomId);
    setFormError(null);
    setIsSubmitting(true);
    try {
      const ok = await onSave(
        {
          topic: cleanTopic,
          date,
          startTime,
          endTime,
          recurrence,
          roomId,
          roomTitle: selectedRoom?.title || editingSchedule?.roomTitle || roomId,
          description: description.trim(),
          invitedAccounts,
          isPrivate,
          autoRecordMeetingNote,
          autoCreateMeetingTasks,
          sendCalendarInvite,
        },
        editingSchedule?.id
      );
      if (ok) {
        onClose();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  // Timeline geometry helpers
  const timelineHours = Array.from(
    { length: TIMELINE_END_HOUR - TIMELINE_START_HOUR + 1 },
    (_, i) => TIMELINE_START_HOUR + i
  );
  const totalTimelineHeight = (TIMELINE_END_HOUR - TIMELINE_START_HOUR + 1) * HOUR_HEIGHT_PX;

  const getBlockTopAndHeight = (sTime: string, eTime: string) => {
    const startMin = timeToMinutes(sTime);
    const endMin = Math.max(startMin + 15, timeToMinutes(eTime));
    const minOrigin = TIMELINE_START_HOUR * 60;
    const topPx = Math.max(0, ((startMin - minOrigin) / 60) * HOUR_HEIGHT_PX);
    const heightPx = Math.max(24, ((endMin - startMin) / 60) * HOUR_HEIGHT_PX);
    return { topPx, heightPx };
  };

  const nowDate = new Date();
  const isViewingToday = formatDateStr(nowDate) === date;
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  const nowLineTopPx =
    nowMinutes >= TIMELINE_START_HOUR * 60 && nowMinutes <= (TIMELINE_END_HOUR + 1) * 60
      ? ((nowMinutes - TIMELINE_START_HOUR * 60) / 60) * HOUR_HEIGHT_PX
      : null;

  const newSlotRect = getBlockTopAndHeight(startTime, endTime);
  const selectedRoomObj = rooms.find((r) => r.id === roomId);
  const formattedDisplayDate = `${String(selectedDateObj.getDate()).padStart(2, '0')}/${String(
    selectedDateObj.getMonth() + 1
  ).padStart(2, '0')}/${selectedDateObj.getFullYear()}`;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        readOnly
          ? 'Chi tiết lịch họp'
          : editingSchedule
          ? 'Chỉnh sửa lịch họp'
          : 'Book meeting'
      }
      size="4xl"
      noBodyPadding
      headerExtra={
        !readOnly ? (
          <button
            type="button"
            onClick={resetForm}
            className="h-7 px-2 rounded-[6px] text-[11.5px] font-medium text-[#838899] hover:text-[#1890FF] hover:bg-[rgba(24,144,255,0.08)] inline-flex items-center gap-1 transition cursor-pointer"
            title="Đặt lại form"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Đặt lại</span>
          </button>
        ) : undefined
      }
    >
      <div className="flex flex-col lg:flex-row bg-white dark:bg-[#202124] lg:min-h-[460px]">
        {/* LEFT COLUMN: Compact Icon-Rail Form (or clean Read-Only Detail View) */}
        <form
          id="saho-book-meeting-form"
          onSubmit={readOnly ? (e) => e.preventDefault() : handleSubmit}
          className="flex-1 min-w-0 p-4 sm:p-6 flex flex-col justify-between gap-4"
        >
          <div className="space-y-3.5">
            {!readOnly && formError && (
              <div className="p-2.5 rounded-[8px] bg-[rgba(255,77,79,0.08)] border border-[#FF4D4F]/30 text-[12px] text-[#FF4D4F] font-medium">
                {formError}
              </div>
            )}

            {/* Row 1: Topic */}
            <div className="flex items-center gap-3">
              <div className="w-6 flex items-center justify-center text-[#838899] shrink-0">
                <MessageSquare className="w-4 h-4" />
              </div>
              {readOnly ? (
                <div className="flex-1 min-h-[40px] px-3.5 py-2 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] text-[14px] font-semibold text-[#1D202A] dark:text-slate-100 flex items-center">
                  {topic}
                </div>
              ) : (
                <input
                  type="text"
                  value={topic}
                  onChange={(e) => {
                    setTopic(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="Nhập chủ đề cuộc họp... *"
                  autoFocus
                  className="flex-1 h-10 px-3.5 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#1B1B1C] text-[13.5px] font-medium text-[#1D202A] dark:text-slate-100 placeholder:text-[#A2A6B4] focus:border-[#1890FF] focus:ring-2 focus:ring-[#1890FF]/15 outline-none transition"
                />
              )}
            </div>

            {/* Row 2: Invite Members */}
            <div className="flex items-start gap-3">
              <div className="w-6 h-10 flex items-center justify-center text-[#838899] shrink-0">
                <Users className="w-4 h-4" />
              </div>
              {readOnly ? (
                <div className="flex-1 min-w-0 space-y-1">
                  {occurrenceState?.status === 'completed' && (
                    <div className="text-[11px] font-semibold text-[#838899]">
                      Người được mời ({invitedAccounts.length})
                    </div>
                  )}
                  <div className="min-h-[40px] px-2.5 py-1.5 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] flex items-center flex-wrap gap-1.5">
                    {invitedAccounts.length > 0 ? (
                      invitedAccounts.map((acc) => {
                        const uObj = usersByAccount.get(acc.toLowerCase());
                        const label = uObj?.name || acc;
                        return (
                          <span
                            key={acc}
                            title={`@${acc}`}
                            className="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-0.5 rounded-full bg-[rgba(10,177,133,0.08)] dark:bg-emerald-950/40 border border-[#0AB185]/45 text-[12px] font-medium text-[#1D202A] dark:text-slate-100 max-w-[220px]"
                          >
                            <UserAvatar user={uObj} account={acc} size="xs" shape="circle" />
                            <span className="truncate">{label}</span>
                          </span>
                        );
                      })
                    ) : (
                      <span className="text-[12.5px] text-[#838899] italic px-1">
                        Mở cho cả team
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div ref={memberBoxRef} className="relative flex-1 min-w-0">
                  <div
                    onClick={() => {
                      setIsMemberPickerOpen(true);
                      requestAnimationFrame(() => memberInputRef.current?.focus());
                    }}
                    className={`min-h-[40px] px-2.5 py-1.5 rounded-[8px] border bg-white dark:bg-[#1B1B1C] flex items-center flex-wrap gap-1.5 cursor-text transition ${
                      isMemberPickerOpen
                        ? 'border-[#1890FF] ring-2 ring-[#1890FF]/15'
                        : 'border-[#E8E9EF] dark:border-[#323438] hover:border-[#40A9FF]'
                    }`}
                  >
                    {invitedAccounts.map((acc) => {
                      const uObj = usersByAccount.get(acc.toLowerCase());
                      const label = uObj?.name || acc;
                      return (
                        <span
                          key={acc}
                          className="inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-full bg-[rgba(10,177,133,0.08)] dark:bg-emerald-950/40 border border-[#0AB185]/45 text-[12px] font-medium text-[#1D202A] dark:text-slate-100 max-w-[200px]"
                        >
                          <UserAvatar user={uObj} account={acc} size="xs" shape="circle" />
                          <span className="truncate">{label}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveInvited(acc);
                            }}
                            className="text-[#838899] hover:text-[#FF4D4F] transition cursor-pointer shrink-0"
                            title={`Bỏ mời ${label}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      );
                    })}

                    <input
                      ref={memberInputRef}
                      type="text"
                      value={memberSearch}
                      onFocus={() => setIsMemberPickerOpen(true)}
                      onChange={(e) => {
                        setMemberSearch(e.target.value);
                        if (!isMemberPickerOpen) setIsMemberPickerOpen(true);
                      }}
                      placeholder={
                        invitedAccounts.length === 0
                          ? 'Mời thành viên hoặc tìm tên team...'
                          : 'Thêm người...'
                      }
                      className="flex-1 min-w-[110px] h-6 bg-transparent text-[12.5px] text-[#1D202A] dark:text-slate-100 placeholder:text-[#A2A6B4] outline-none"
                    />
                  </div>

                  {/* Member / Team Suggestion Popover */}
                  {isMemberPickerOpen && (
                    <div className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] rounded-[10px] shadow-[0_12px_28px_rgba(29,32,42,0.14)] overflow-hidden">
                      <div className="max-h-[220px] overflow-y-auto p-1.5 space-y-0.5 custom-scrollbar">
                        {filteredMemberSuggestions.teams.length > 0 && (
                          <div className="pb-1 mb-1 border-b border-[#F3F4F7] dark:border-[#2e3033]">
                            {filteredMemberSuggestions.teams.map((tm) => (
                              <button
                                key={tm.code}
                                type="button"
                                onClick={() => handleAddAccounts(tm.accounts)}
                                className="w-full px-2.5 py-1.5 rounded-[7px] hover:bg-[rgba(24,144,255,0.08)] flex items-center justify-between gap-2 text-left transition cursor-pointer"
                              >
                                <span className="inline-flex items-center gap-2 text-[12px] font-semibold text-[#1890FF]">
                                  <Users className="w-3.5 h-3.5 shrink-0" />
                                  <span>{tm.label}</span>
                                </span>
                                <span className="text-[10.5px] font-semibold text-[#0AB185] bg-[rgba(10,177,133,0.12)] px-1.5 py-0.5 rounded">
                                  +{tm.count}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}

                        {filteredMemberSuggestions.individuals.length > 0 ? (
                          filteredMemberSuggestions.individuals.slice(0, 18).map((u) => {
                            const roleLabel =
                              u.specializations && u.specializations.length > 0
                                ? u.specializations.join(', ')
                                : u.role || '';
                            return (
                              <button
                                key={u.account}
                                type="button"
                                onClick={() => handleAddAccounts([u.account])}
                                className="w-full px-2.5 py-1.5 rounded-[7px] hover:bg-[#F8FAFB] dark:hover:bg-[#292a2d] flex items-center justify-between gap-2 text-left transition cursor-pointer"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  <UserAvatar user={u} account={u.account} size="xs" shape="circle" />
                                  <div className="min-w-0">
                                    <div className="text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100 truncate leading-tight">
                                      {u.name || u.account}
                                    </div>
                                    <div className="text-[11px] text-[#838899] truncate leading-tight">
                                      @{u.account}
                                      {roleLabel ? ` · ${roleLabel}` : ''}
                                    </div>
                                  </div>
                                </div>
                                <Plus className="w-3.5 h-3.5 text-[#838899] shrink-0" />
                              </button>
                            );
                          })
                        ) : filteredMemberSuggestions.teams.length === 0 ? (
                          <div className="py-4 text-center text-[12px] text-[#838899] flex flex-col items-center gap-1">
                            <Search className="w-4 h-4 opacity-50" />
                            <span>Không tìm thấy thành viên phù hợp</span>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Row 2B: Actual Attendees (shown in Read-Only detail after the meeting has completed) */}
            {readOnly && occurrenceState?.status === 'completed' && (
              <div className="flex items-start gap-3">
                <div className="w-6 h-10 flex items-center justify-center text-[#1890FF] shrink-0">
                  <UserCheck className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="text-[11px] font-semibold text-[#1890FF]">
                    Người đã tham gia họp ({actualAttendeesList.length})
                  </div>
                  <div className="min-h-[40px] px-2.5 py-1.5 rounded-[8px] border border-[#BAE0FF] dark:border-[#1890FF]/35 bg-[#F0F7FF]/55 dark:bg-[#1890FF]/10 flex items-center flex-wrap gap-1.5">
                    {actualAttendeesList.length > 0 ? (
                      actualAttendeesList.map((att) => (
                        <span
                          key={att.account || att.name}
                          title={[
                            att.account ? `@${att.account}` : att.name,
                            att.joinedAt
                              ? `Vào lúc ${new Date(att.joinedAt).toLocaleTimeString('vi-VN', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}`
                              : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                          className="inline-flex items-center gap-1.5 pl-1 pr-2.5 py-0.5 rounded-full bg-white dark:bg-[#202124] border border-[#1890FF]/35 text-[12px] font-medium text-[#1D202A] dark:text-slate-100 max-w-[230px]"
                        >
                          <UserAvatar
                            user={att.user}
                            account={att.account || att.name}
                            size="xs"
                            shape="circle"
                          />
                          <span className="truncate">{att.name}</span>
                          {att.durationMin ? (
                            <span className="text-[10px] font-mono font-semibold text-[#1890FF] tabular-nums shrink-0">
                              {att.durationMin >= 60
                                ? `${Math.floor(att.durationMin / 60)}h${
                                    att.durationMin % 60 > 0 ? `${att.durationMin % 60}p` : ''
                                  }`
                                : `${att.durationMin}p`}
                            </span>
                          ) : null}
                          {invitedAccounts.length > 0 && !att.isInvited && (
                            <span className="text-[9.5px] font-semibold px-1.5 py-0.2 rounded-full bg-[rgba(24,144,255,0.12)] text-[#1890FF] shrink-0">
                              Tham gia thêm
                            </span>
                          )}
                        </span>
                      ))
                    ) : (
                      <span className="text-[12px] text-[#838899] italic px-1">
                        Chưa ghi nhận thành viên tham gia.
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Row 3: Date | Start | End (+ Suggested Times & Recurrence in edit/create mode) */}
            <div className="flex items-start gap-3">
              <div className="w-6 h-10 flex items-center justify-center text-[#838899] shrink-0">
                <Clock className="w-4 h-4" />
              </div>
              {readOnly ? (
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="grid grid-cols-12 gap-2">
                    <div className="col-span-12 sm:col-span-6 h-10 px-3 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] flex items-center text-[13px] font-medium text-[#1D202A] dark:text-slate-100 tabular-nums">
                      {VI_SHORT_WEEKDAYS[selectedDateObj.getDay()]}, {formattedDisplayDate}
                    </div>
                    <div className="col-span-6 sm:col-span-3 h-10 px-3 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] flex items-center justify-center font-mono text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 tabular-nums">
                      {startTime}
                    </div>
                    <div className="col-span-6 sm:col-span-3 h-10 px-3 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] flex items-center justify-center font-mono text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 tabular-nums">
                      {endTime}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="h-6 px-2.5 rounded-full bg-[rgba(10,177,133,0.12)] border border-[#0AB185]/40 text-[#088E6A] dark:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1">
                      <Repeat className="w-3 h-3" />
                      <span>{recurrenceText}</span>
                    </span>
                    {occurrenceState?.status === 'completed' ? (
                      <span className="h-6 px-2.5 rounded-full bg-[#F3F4F7] dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#3C4043] text-[#5C6070] dark:text-[#BDC1C6] text-[11px] font-semibold inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-[#1890FF]" />
                        <span>
                          Đã kết thúc
                          {occurrenceState.endedAt
                            ? ` lúc ${new Date(occurrenceState.endedAt).toLocaleTimeString('vi-VN', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}`
                            : ''}
                        </span>
                      </span>
                    ) : occurrenceState?.status === 'in-progress' ? (
                      <span className="h-6 px-2.5 rounded-full bg-[rgba(24,144,255,0.12)] border border-[#1890FF]/40 text-[#1890FF] text-[11px] font-semibold inline-flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#1890FF] animate-pulse" />
                        <span>Đang diễn ra</span>
                      </span>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="grid grid-cols-12 gap-2">
                    <div className="col-span-12 sm:col-span-6">
                      <DatePicker
                        value={date}
                        onChange={setDate}
                        clearable={false}
                        placeholder="Chọn ngày..."
                        size="md"
                        buttonClassName="h-10 rounded-[8px] border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#1B1B1C]"
                      />
                    </div>
                    <div className="col-span-6 sm:col-span-3">
                      <TimePicker
                        value={startTime}
                        onChange={handleStartTimeChange}
                        quickPresets={['09:00', '14:00', '20:00']}
                        buttonClassName="bg-white dark:bg-[#1B1B1C] border-[#E8E9EF] dark:border-[#323438]"
                      />
                    </div>
                    <div className="col-span-6 sm:col-span-3">
                      <TimePicker
                        value={endTime}
                        onChange={setEndTime}
                        referenceStartTime={startTime}
                        align="right"
                        buttonClassName="bg-white dark:bg-[#1B1B1C] border-[#E8E9EF] dark:border-[#323438]"
                      />
                    </div>
                  </div>

                  {/* Suggested Times + Recurrence pill */}
                  <div className="flex items-center flex-wrap gap-1.5 pt-0.5">
                    <span className="text-[11.5px] font-medium text-[#838899] mr-1">
                      Giờ gợi ý
                    </span>
                    {suggestedSlots.map((slot) => {
                      const isSelectedSlot = startTime === slot.start && endTime === slot.end;
                      return (
                        <button
                          key={`${slot.start}-${slot.end}`}
                          type="button"
                          onClick={() => {
                            setStartTime(slot.start);
                            setEndTime(slot.end);
                          }}
                          className={`h-7 px-2.5 rounded-full font-mono text-[11.5px] font-semibold border transition cursor-pointer ${
                            isSelectedSlot
                              ? 'bg-[rgba(24,144,255,0.12)] border-[#1890FF] text-[#1890FF]'
                              : 'bg-white dark:bg-[#1B1B1C] border-[#E8E9EF] dark:border-[#323438] text-[#1D202A] dark:text-slate-200 hover:border-[#40A9FF] hover:text-[#1890FF]'
                          }`}
                        >
                          {slot.start} – {slot.end}
                        </button>
                      );
                    })}

                    <button
                      type="button"
                      onClick={cycleRecurrence}
                      title="Bấm để đổi chu kỳ lặp: Một lần / Hàng tuần / Hàng tháng"
                      className={`h-7 px-2.5 rounded-full text-[11.5px] font-semibold border inline-flex items-center gap-1 transition cursor-pointer ${
                        recurrence !== 'one-time'
                          ? 'bg-[rgba(10,177,133,0.12)] border-[#0AB185]/60 text-[#088E6A] dark:text-emerald-300'
                          : 'bg-white dark:bg-[#1B1B1C] border-[#E8E9EF] dark:border-[#323438] text-[#838899] hover:border-[#1890FF] hover:text-[#1890FF]'
                      }`}
                    >
                      <Repeat className="w-3 h-3" />
                      <span>{recurrenceText}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Row 4: Meeting Room */}
            <div className="flex items-start gap-3">
              <div className="w-6 h-10 flex items-center justify-center text-[#838899] shrink-0">
                <Video className="w-4 h-4" />
              </div>
              {readOnly ? (
                <div className="flex-1 min-w-0 min-h-[40px] px-3.5 py-2 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[#1890FF] truncate">
                    {selectedRoomObj?.title || editingSchedule?.roomTitle || roomId}
                  </span>
                  {selectedRoomObj?.description && (
                    <span className="text-[11px] text-[#838899] truncate max-w-[180px] hidden sm:inline">
                      {selectedRoomObj.description}
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="flex-1 min-w-0">
                      <SahoTooltip
                        disabled={!hasRoomConflict}
                        placement="top"
                        wrapperClassName="w-full"
                        content={
                          <span className="block max-w-[280px] whitespace-normal leading-relaxed">
                            Phòng họp này đã có lịch họp trùng, vui lòng chọn phòng họp khác hoặc tạo phòng mới.
                          </span>
                        }
                      >
                        <Dropdown
                          value={roomId}
                          onChange={(val) => {
                            setRoomId(val);
                            if (formError) setFormError(null);
                          }}
                          options={roomOptions}
                          searchable
                          placeholder="Tìm & chọn phòng họp có sẵn..."
                          buttonClassName={`h-10 rounded-[8px] bg-white dark:bg-[#1B1B1C] ${
                            hasRoomConflict
                              ? 'border-[#FF4D4F] ring-2 ring-[#FF4D4F]/15'
                              : 'border-[#E8E9EF] dark:border-[#323438]'
                          }`}
                        />
                      </SahoTooltip>
                    </div>
                    <button
                      type="button"
                      onClick={() => setIsQuickCreateRoomOpen((prev) => !prev)}
                      className={`h-10 px-3 rounded-[8px] border text-[12px] font-semibold inline-flex items-center gap-1 shrink-0 transition cursor-pointer ${
                        isQuickCreateRoomOpen
                          ? 'bg-[#1890FF] border-[#1890FF] text-white'
                          : 'bg-[rgba(24,144,255,0.08)] hover:bg-[rgba(24,144,255,0.16)] border-[#1890FF]/30 text-[#1890FF]'
                      }`}
                      title="Tạo phòng họp mới ngay tại đây"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tạo phòng</span>
                    </button>
                  </div>

                  {isQuickCreateRoomOpen && (
                    <div className="p-3 rounded-[10px] bg-[rgba(24,144,255,0.05)] dark:bg-sky-950/25 border border-[#1890FF]/25 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11.5px] font-bold text-[#1890FF]">
                          Tạo nhanh phòng họp mới
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsQuickCreateRoomOpen(false)}
                          className="text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={quickRoomTitle}
                        onChange={(e) => setQuickRoomTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleQuickCreateRoom();
                          }
                        }}
                        placeholder="Tên phòng họp *"
                        className="w-full h-9 px-2.5 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#1B1B1C] text-[12.5px] text-[#1D202A] dark:text-slate-100 focus:border-[#1890FF] outline-none"
                      />
                      <textarea
                        rows={2}
                        value={quickRoomDesc}
                        onChange={(e) => setQuickRoomDesc(e.target.value)}
                        placeholder="Nội dung / Mục tiêu cuộc họp (tùy chọn)..."
                        className="w-full px-2.5 py-1.5 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#1B1B1C] text-[12px] text-[#1D202A] dark:text-slate-100 focus:border-[#1890FF] outline-none resize-none"
                      />
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Lock className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                          <span className="text-[11.5px] font-medium text-[#1D202A] dark:text-slate-200 truncate">
                            Phòng riêng tư (Private)
                          </span>
                          <SahoToggle
                            size="sm"
                            checked={quickRoomPrivate}
                            onChange={setQuickRoomPrivate}
                          />
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setIsQuickCreateRoomOpen(false)}
                            className="h-8 px-2.5 rounded-[7px] text-[12px] font-medium text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200 cursor-pointer"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            onClick={handleQuickCreateRoom}
                            disabled={!quickRoomTitle.trim() || isCreatingQuickRoom}
                            className="h-8 px-3 rounded-[7px] bg-[#1890FF] hover:bg-[#40A9FF] disabled:opacity-50 text-white text-[12px] font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                          >
                            {isCreatingQuickRoom ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>Tạo &amp; chọn phòng</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Row 5: Meeting Details */}
            <div className="flex items-start gap-3">
              <div className="w-6 h-10 flex items-center justify-center text-[#838899] shrink-0">
                <FileText className="w-4 h-4" />
              </div>
              {readOnly ? (
                <div className="flex-1 min-w-0 min-h-[112px] max-h-[200px] overflow-y-auto px-3.5 py-2.5 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] text-[13px] text-[#1D202A] dark:text-slate-200 leading-relaxed whitespace-pre-line custom-scrollbar">
                  {description.trim() ? (
                    description
                  ) : (
                    <span className="text-[#838899] italic">Không có mô tả chi tiết.</span>
                  )}
                </div>
              ) : (
                <div className="flex-1 min-w-0 space-y-1">
                  <textarea
                    rows={4}
                    maxLength={MAX_DESC_LEN}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Chi tiết cuộc họp, nội dung trao đổi (tùy chọn)..."
                    className="w-full px-3.5 py-2.5 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#1B1B1C] text-[13px] text-[#1D202A] dark:text-slate-100 placeholder:text-[#A2A6B4] focus:border-[#1890FF] focus:ring-2 focus:ring-[#1890FF]/15 outline-none resize-none transition"
                  />
                  <div className="text-[11px] text-[#838899] tabular-nums">
                    Còn {MAX_DESC_LEN - description.length} ký tự
                  </div>
                </div>
              )}
            </div>
            {/* Row 6: Automation Options (Ghi meeting note & Tạo task họp cho thành viên sau meeting) */}
            <div className="flex items-start gap-3">
              <div className="w-6 h-8 flex items-center justify-center text-[#838899] shrink-0">
                <FilePenLine className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0 rounded-[10px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] divide-y divide-[#E8E9EF] dark:divide-[#323438]">
                {/* Option 0: Private Meeting */}
                <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Lock className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                    <span className="text-[12.5px] font-medium text-[#1D202A] dark:text-slate-100 truncate">
                      Cuộc họp riêng tư (Private)
                    </span>
                    <SahoTooltip
                      content={
                        <span className="block max-w-[280px] whitespace-normal leading-relaxed">
                          Chỉ người tạo và những thành viên được mời trong danh sách mới có thể nhìn thấy lịch họp này và vào phòng trong khung giờ họp.
                        </span>
                      }
                      placement="top"
                    >
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label="Giải thích tính năng Cuộc họp riêng tư"
                        className="w-4 h-4 rounded-full text-[#A2A6B4] hover:text-[#1890FF] flex items-center justify-center transition cursor-help shrink-0"
                      >
                        <HelpCircle className="w-3.5 h-3.5" />
                      </button>
                    </SahoTooltip>
                  </div>
                  {readOnly ? (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 ${
                        isPrivate
                          ? 'bg-[rgba(245,158,11,0.14)] text-[#B45309] dark:text-amber-300'
                          : 'bg-[#F3F4F7] dark:bg-[#292A2D] text-[#838899]'
                      }`}
                    >
                      {isPrivate ? 'Riêng tư' : 'Công khai'}
                    </span>
                  ) : (
                    <SahoToggle
                      size="sm"
                      checked={isPrivate}
                      onChange={setIsPrivate}
                    />
                  )}
                </div>

                {/* Option 1: Auto AI Record Meeting Note */}
                <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[12.5px] font-medium text-[#1D202A] dark:text-slate-100 truncate">
                      Ghi meeting note
                    </span>
                    <SahoTooltip
                      content={
                        <span className="block max-w-[270px] whitespace-normal leading-relaxed">
                          Khi đến giờ bắt đầu cuộc họp, hệ thống tự động bật <strong>AI Record</strong> để ghi âm và tổng hợp biên bản họp cho đến khi cuộc họp kết thúc hoặc bạn chủ động tắt.
                        </span>
                      }
                      placement="top"
                    >
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label="Giải thích tính năng Ghi meeting note"
                        className="w-4 h-4 rounded-full text-[#A2A6B4] hover:text-[#1890FF] flex items-center justify-center transition cursor-help shrink-0"
                      >
                        <HelpCircle className="w-3.5 h-3.5" />
                      </button>
                    </SahoTooltip>
                  </div>
                  {readOnly ? (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                        autoRecordMeetingNote
                          ? 'bg-[rgba(10,177,133,0.14)] text-[#088E6A] dark:text-emerald-300'
                          : 'bg-[#F3F4F7] dark:bg-[#292A2D] text-[#838899]'
                      }`}
                    >
                      {autoRecordMeetingNote ? 'Đang bật' : 'Tắt'}
                    </span>
                  ) : (
                    <SahoToggle
                      size="sm"
                      checked={autoRecordMeetingNote}
                      onChange={setAutoRecordMeetingNote}
                    />
                  )}
                </div>

                {/* Option 2: Auto Create Meeting Tasks for Attendees */}
                <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[12.5px] font-medium text-[#1D202A] dark:text-slate-100 truncate">
                      Tạo task họp cho thành viên sau meeting
                    </span>
                    <SahoTooltip
                      content={
                        <span className="block max-w-[290px] whitespace-normal leading-relaxed">
                          Khi cuộc họp kết thúc, tự động tạo 1 task riêng cho từng thành viên đã tham gia với đúng effort theo thời gian họp thực tế của từng người (tính từ giờ bắt đầu cuộc họp) và tự kéo tiến độ lên <strong>100% Done</strong>.
                        </span>
                      }
                      placement="top"
                    >
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label="Giải thích tính năng Tạo task họp cho thành viên sau meeting"
                        className="w-4 h-4 rounded-full text-[#A2A6B4] hover:text-[#1890FF] flex items-center justify-center transition cursor-help shrink-0"
                      >
                        <HelpCircle className="w-3.5 h-3.5" />
                      </button>
                    </SahoTooltip>
                  </div>
                  {readOnly ? (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                        autoCreateMeetingTasks
                          ? 'bg-[rgba(24,144,255,0.14)] text-[#1890FF] dark:text-sky-300'
                          : 'bg-[#F3F4F7] dark:bg-[#292A2D] text-[#838899]'
                      }`}
                    >
                      {autoCreateMeetingTasks
                        ? occurrenceState?.tasksCreatedAt && occurrenceState?.createdTaskCount
                          ? `Đã tạo ${occurrenceState.createdTaskCount} task`
                          : 'Đang bật'
                        : 'Tắt'}
                    </span>
                  ) : (
                    <SahoToggle
                      size="sm"
                      checked={autoCreateMeetingTasks}
                      onChange={setAutoCreateMeetingTasks}
                    />
                  )}
                </div>

                {/* Option 3: Send Google Calendar / .ics invite via Email */}
                <div className="px-3 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Mail className="w-3.5 h-3.5 text-[#1890FF] shrink-0" />
                    <span className="text-[12.5px] font-medium text-[#1D202A] dark:text-slate-100 truncate">
                      Gửi lời mời Google Calendar (Email)
                    </span>
                    <SahoTooltip
                      content={
                        <span className="block max-w-[290px] whitespace-normal leading-relaxed">
                          Tự động gửi email kèm tệp lịch chuẩn <strong>.ics</strong> tới các thành viên có email trong hồ sơ để hiện trực tiếp lên Google Calendar (tự gửi cập nhật khi sửa giờ/phòng và hủy khi xóa lịch).
                        </span>
                      }
                      placement="top"
                    >
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label="Giải thích tính năng Gửi lời mời Google Calendar"
                        className="w-4 h-4 rounded-full text-[#A2A6B4] hover:text-[#1890FF] flex items-center justify-center transition cursor-help shrink-0"
                      >
                        <HelpCircle className="w-3.5 h-3.5" />
                      </button>
                    </SahoTooltip>
                    {!readOnly && invitedEmailStats.totalCount > 0 && (
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold tabular-nums shrink-0 ${
                          invitedEmailStats.validEmails.length > 0
                            ? 'bg-[rgba(10,177,133,0.12)] text-[#088E6A] dark:text-emerald-300'
                            : 'bg-[rgba(245,158,11,0.14)] text-[#B45309] dark:text-amber-300'
                        }`}
                      >
                        {invitedEmailStats.validEmails.length}/{invitedEmailStats.totalCount} email
                      </span>
                    )}
                  </div>
                  {readOnly ? (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
                        sendCalendarInvite
                          ? 'bg-[rgba(24,144,255,0.14)] text-[#1890FF] dark:text-sky-300'
                          : 'bg-[#F3F4F7] dark:bg-[#292A2D] text-[#838899]'
                      }`}
                    >
                      {sendCalendarInvite ? 'Đang bật' : 'Tắt'}
                    </span>
                  ) : (
                    <SahoToggle
                      size="sm"
                      checked={sendCalendarInvite}
                      onChange={setSendCalendarInvite}
                    />
                  )}
                </div>
              </div>
            </div>

            {/* Linked Meeting Note Card (when meeting is completed and has an attached AI Meeting Note) */}
            {readOnly && occurrenceState?.status === 'completed' && linkedSummary && (
              <div className="flex items-start gap-3">
                <div className="w-6 h-10 flex items-center justify-center text-[#1890FF] shrink-0">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
                <button
                  type="button"
                  onClick={() => onOpenSummary?.(linkedSummary)}
                  className="flex-1 min-w-0 p-3 rounded-[10px] border border-[#BAE0FF] dark:border-[#1890FF]/35 bg-[#F0F7FF]/70 dark:bg-[#1890FF]/12 hover:bg-[#E6F4FF]/80 dark:hover:bg-[#1890FF]/20 text-left space-y-1 transition cursor-pointer group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-bold text-[#1890FF] inline-flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 shrink-0" />
                      <span>Biên bản cuộc họp AI đã gắn</span>
                    </span>
                    <span className="text-[11px] font-semibold text-[#1890FF] inline-flex items-center gap-1 shrink-0 group-hover:underline">
                      <span>Xem biên bản</span>
                      <ExternalLink className="w-3 h-3" />
                    </span>
                  </div>
                  <div className="text-[11px] text-[#5B6070] dark:text-slate-300 flex items-center gap-2 tabular-nums">
                    <span>
                      {new Date(linkedSummary.createdAt).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {linkedSummary.durationSec ? (
                      <span>· {Math.max(1, Math.round(linkedSummary.durationSec / 60))} phút</span>
                    ) : null}
                    <span>· {linkedSummary.roomTitle}</span>
                  </div>
                  {linkedSummary.summary && (
                    <p className="text-[11.5px] text-[#5B6070] dark:text-slate-300 line-clamp-2 leading-relaxed">
                      {linkedSummary.summary}
                    </p>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Bottom Row: Subtle Creator info + Google Calendar quick-add in Read-Only mode, OR Cancel / Submit in Edit/Create mode */}
          {readOnly ? (
            <div className="pl-9 pt-1 flex items-center justify-between gap-2.5 flex-wrap">
              <div className="text-[11.5px] text-[#838899] min-w-0">
                {editingSchedule?.isSystemWeeklyRoleMeeting ? (
                  <>
                    Lịch họp định kỳ theo Role{' '}
                    {editingSchedule.roleCode && (
                      <span className="font-semibold text-[#1890FF]">
                        {editingSchedule.roleCode}
                      </span>
                    )}{' '}
                    · <span className="font-medium">Chỉ Admin có quyền chỉnh sửa</span>
                  </>
                ) : editingSchedule?.createdByName ? (
                  <>
                    Người đặt lịch:{' '}
                    <span className="font-semibold text-[#1D202A] dark:text-slate-200">
                      {editingSchedule.createdByName}
                    </span>
                    {editingSchedule.createdByAccount && (
                      <span className="font-mono ml-1">(@{editingSchedule.createdByAccount})</span>
                    )}
                  </>
                ) : null}
              </div>

              {roomId && date && (() => {
                const siteUrl =
                  typeof window !== 'undefined' &&
                  window.location.hostname !== 'localhost' &&
                  window.location.hostname !== '127.0.0.1'
                    ? window.location.origin
                    : 'https://www.sahotask.site';
                const gcalUrl = buildGoogleCalendarTemplateUrl({
                  topic: topic.trim() || editingSchedule?.topic || 'Cuộc họp Saho Task',
                  date,
                  startTime,
                  endTime,
                  recurrence,
                  roomId,
                  roomTitle: selectedRoomObj?.title || editingSchedule?.roomTitle || roomId,
                  description,
                  attendeeEmails: invitedEmailStats.validEmails,
                  siteUrl,
                });
                return (
                  <a
                    href={gcalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-8 px-3 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#292a2d] hover:border-[#1890FF] hover:text-[#1890FF] text-[#1D202A] dark:text-slate-200 text-[12px] font-semibold inline-flex items-center gap-1.5 transition shrink-0"
                  >
                    <Calendar className="w-3.5 h-3.5 text-[#1890FF]" />
                    <span>Thêm vào Google Calendar</span>
                    <ExternalLink className="w-3 h-3 opacity-70" />
                  </a>
                );
              })()}
            </div>
          ) : (
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 sm:flex-initial h-10 sm:h-9 px-4 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#292a2d] hover:bg-[#F8FAFB] dark:hover:bg-[#323438] text-[#1D202A] dark:text-slate-200 text-[13px] font-semibold transition cursor-pointer"
              >
                Hủy
              </button>
              <SahoTooltip
                disabled={!hasRoomConflict}
                placement="top"
                wrapperClassName={`flex-1 sm:flex-initial ${
                  hasRoomConflict ? 'cursor-not-allowed' : ''
                }`}
                content={
                  <span className="block max-w-[280px] whitespace-normal leading-relaxed">
                    Phòng họp này đã có lịch họp trùng, vui lòng chọn phòng họp khác hoặc tạo phòng mới.
                  </span>
                }
              >
                <button
                  type="submit"
                  disabled={isSubmitting || !topic.trim() || !roomId || hasRoomConflict}
                  className="w-full h-10 sm:h-9 px-5 rounded-[8px] bg-[#1890FF] hover:bg-[#40A9FF] disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none text-white text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition cursor-pointer active:scale-[0.98]"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Đang lưu...</span>
                    </>
                  ) : (
                    <span>{editingSchedule ? 'Lưu thay đổi' : 'Đặt lịch'}</span>
                  )}
                </button>
              </SahoTooltip>
            </div>
          )}
        </form>

        {/* RIGHT COLUMN: Live Day Timeline (collapsible on mobile < lg, always visible on desktop lg:) */}
        <div className="w-full lg:w-[276px] xl:w-[292px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] flex flex-col">
          {/* Mobile Collapsible Bar */}
          <button
            type="button"
            onClick={() => setShowMobileTimeline((prev) => !prev)}
            className="lg:hidden w-full px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer"
          >
            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100">
              <Clock className="w-4 h-4 text-[#1890FF]" />
              <span>
                Lịch ngày {selectedDateObj.getDate()}/{selectedDateObj.getMonth() + 1} (
                {dayExistingSchedules.length} cuộc họp)
              </span>
            </div>
            <ChevronDown
              className={`w-4 h-4 text-[#838899] transition-transform duration-200 ${
                showMobileTimeline ? 'rotate-180 text-[#1890FF]' : ''
              }`}
            />
          </button>

          <div className={`${showMobileTimeline ? 'flex' : 'hidden'} lg:flex flex-col flex-1 min-h-0`}>
          {/* Timeline Day Header */}
          <div className="px-4 py-3 border-b border-[#E8E9EF] dark:border-[#323438] flex items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-medium text-[#838899] leading-tight">
                {VI_SHORT_WEEKDAYS[selectedDateObj.getDay()]} · Tháng{' '}
                {selectedDateObj.getMonth() + 1}
              </div>
              <div className="text-[20px] font-bold text-[#1890FF] leading-tight tabular-nums">
                {selectedDateObj.getDate()}
              </div>
            </div>

            {!readOnly && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleShiftDate(-1)}
                  title="Ngày trước"
                  className="w-7 h-7 rounded-[6px] hover:bg-[#E8E9EF]/70 dark:hover:bg-[#323438] text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 flex items-center justify-center transition cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleShiftDate(1)}
                  title="Ngày sau"
                  className="w-7 h-7 rounded-[6px] hover:bg-[#E8E9EF]/70 dark:hover:bg-[#323438] text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 flex items-center justify-center transition cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* Hourly Schedule Grid */}
          <div
            ref={timelineScrollRef}
            className="flex-1 max-h-[300px] lg:max-h-[420px] overflow-y-auto px-2 py-2 custom-scrollbar"
          >
            <div className="relative flex" style={{ height: totalTimelineHeight }}>
              {/* Hour Labels Column */}
              <div className="w-10 shrink-0 relative select-none">
                {timelineHours.map((h, idx) => (
                  <div
                    key={h}
                    style={{ top: idx * HOUR_HEIGHT_PX - 6 }}
                    className="absolute right-2 text-[10.5px] font-mono text-[#838899] tabular-nums"
                  >
                    {String(h).padStart(2, '0')}
                  </div>
                ))}
              </div>

              {/* Interactive Slots & Events Track */}
              <div className="flex-1 relative">
                {/* Hour Grid Rows */}
                {timelineHours.map((h, idx) =>
                  readOnly ? (
                    <div
                      key={h}
                      style={{ top: idx * HOUR_HEIGHT_PX, height: HOUR_HEIGHT_PX }}
                      className="absolute inset-x-0 border-t border-[#E8E9EF]/80 dark:border-[#2e3033]"
                    />
                  ) : (
                    <button
                      key={h}
                      type="button"
                      onClick={() => {
                        const clickedStart = `${String(h).padStart(2, '0')}:00`;
                        setStartTime(clickedStart);
                        setEndTime(addOneHour(clickedStart));
                      }}
                      title={`Bấm để đặt lịch lúc ${String(h).padStart(2, '0')}:00`}
                      style={{ top: idx * HOUR_HEIGHT_PX, height: HOUR_HEIGHT_PX }}
                      className="absolute inset-x-0 border-t border-[#E8E9EF]/80 dark:border-[#2e3033] hover:bg-[rgba(24,144,255,0.04)] transition cursor-pointer"
                    />
                  )
                )}

                {/* Current Time Red Line */}
                {isViewingToday && nowLineTopPx !== null && (
                  <div
                    style={{ top: nowLineTopPx }}
                    className="absolute inset-x-0 z-20 pointer-events-none flex items-center"
                  >
                    <span className="w-2 h-2 rounded-full bg-[#FF4D4F] -ml-1 shrink-0" />
                    <span className="flex-1 h-[1.5px] bg-[#FF4D4F]" />
                  </div>
                )}

                {/* Other Booked Meetings on This Date */}
                {timelineDisplaySchedules.map((sc) => {
                  const { topPx, heightPx } = getBlockTopAndHeight(sc.startTime, sc.endTime);
                  const canSeeDetails = canUserSeeMeetingSchedule(sc, currentUser?.account);
                  const isEnded = isScheduleEndedOnSelectedDate(sc);
                  const displayTitle = canSeeDetails ? sc.topic : 'Lịch họp riêng tư';
                  const displayRoom = canSeeDetails ? sc.roomTitle : sc.roomTitle;
                  return (
                    <div
                      key={sc.id}
                      style={{ top: topPx + 1, height: Math.max(22, heightPx - 2) }}
                      title={`${sc.startTime}–${sc.endTime} · ${displayTitle} (${displayRoom})${isEnded ? ' · Đã kết thúc' : ''}`}
                      className={`absolute left-1 right-1 z-10 rounded-[6px] border-l-[3px] px-2 py-1 overflow-hidden pointer-events-none ${
                        isEnded
                          ? 'border-[#CBD5E1] dark:border-slate-600 bg-slate-100/75 dark:bg-slate-800/45 opacity-60'
                          : !canSeeDetails
                            ? 'border-[#D97706] bg-[rgba(245,158,11,0.12)] dark:bg-amber-950/45'
                            : 'border-[#1890FF] bg-[rgba(24,144,255,0.12)] dark:bg-sky-950/55'
                      }`}
                    >
                      <div
                        className={`flex items-center gap-1 text-[10.5px] font-bold leading-tight truncate ${
                          isEnded
                            ? 'text-[#838899] dark:text-slate-400 line-through'
                            : 'text-[#1D202A] dark:text-slate-100'
                        }`}
                      >
                        {sc.isPrivate && (
                          <Lock className="w-2.5 h-2.5 text-[#D97706] shrink-0" />
                        )}
                        <span
                          className={`font-mono shrink-0 ${
                            isEnded ? 'text-[#838899]' : 'text-[#1890FF]'
                          }`}
                        >
                          {sc.startTime}
                        </span>
                        <span className="truncate">{displayTitle}</span>
                      </div>
                      {heightPx >= 38 && (
                        <div className="text-[10px] text-[#838899] truncate mt-0.5">
                          {displayRoom}
                          {isEnded ? ' · Đã kết thúc' : ''}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Highlight Block for Current Meeting */}
                <div
                  style={{
                    top: newSlotRect.topPx + 1,
                    height: Math.max(26, newSlotRect.heightPx - 2),
                  }}
                  className={`absolute left-1 right-1 z-30 rounded-[6px] border px-2 py-1 overflow-hidden pointer-events-none transition-all duration-150 ${
                    !readOnly && hasRoomConflict
                      ? 'bg-[rgba(255,77,79,0.14)] border-[#FF4D4F]/70 text-[#CF1322] dark:text-rose-300'
                      : 'bg-[rgba(10,177,133,0.14)] border-[#0AB185]/70 text-[#088E6A] dark:text-emerald-300'
                  }`}
                >
                  <div className="text-[11px] font-bold leading-tight truncate">
                    {topic.trim() || 'Cuộc họp mới'}
                  </div>
                  {newSlotRect.heightPx >= 36 && (
                    <div className="text-[10px] opacity-85 truncate mt-0.5">
                      {!readOnly && hasRoomConflict
                        ? 'Trùng giờ trong phòng này'
                        : `${startTime}–${endTime}${
                            selectedRoomObj ? ` · ${selectedRoomObj.title}` : ''
                          }`}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

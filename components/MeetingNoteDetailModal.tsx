'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Search,
  Pencil,
  Copy,
  Check,
  Share2,
  Video,
  Clock,
  Calendar,
  ListTodo,
  CheckCircle2,
  AtSign,
  ArrowUp,
  Trash2,
  MessageSquare,
  FolderOpen,
  Plus,
  Loader2,
  History,
  ChevronDown,
} from 'lucide-react';
import { Modal } from './common/Modal';
import { UserAvatar } from './common/UserAvatar';
import { SahoStatusTag } from './common/SahoControls';
import { MentionInput, MentionInputHandle } from './common/MentionInput';
import {
  MeetingDialogueEntry,
  MeetingRoomRecord,
  MeetingSummaryComment,
  MeetingSummaryEditLog,
  MeetingSummaryRecord,
} from '../types/meeting';
import { User, Specialization, isUserAdminOrPM } from '../types/task';

interface MeetingNoteDetailModalProps {
  summary: MeetingSummaryRecord | null;
  onClose: () => void;
  rooms: MeetingRoomRecord[];
  activeRoomId: string | null;
  users: User[];
  currentUser: User | null;
  onJoinRoom: (roomId: string, roomMeta?: MeetingRoomRecord) => void;
  onRestoreActiveRoom: () => void;
  onUpdateSummary: (
    summaryId: string,
    updates: {
      summary?: string;
      decisions?: string[];
      dialogueHighlights?: MeetingDialogueEntry[];
    }
  ) => Promise<boolean>;
  onAddComment: (summaryId: string, text: string) => Promise<boolean>;
  onDeleteComment: (summaryId: string, commentId: string) => Promise<void>;
  onCreateTaskFromActionItem?: (title: string, role?: Specialization) => void;
}

type NoteTab = 'summary' | 'transcript';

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

function formatVietnameseDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getDate()} Tháng ${d.getMonth() + 1}, ${d.getFullYear()}`;
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Vừa xong';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} phút trước`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} giờ trước`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} ngày trước`;
  const months = Math.floor(days / 30);
  return `${months} tháng trước`;
}

function formatDurationHuman(sec?: number): string {
  if (!sec || sec <= 0) return '—';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (hrs > 0) return `${hrs}h ${mins}p`;
  if (mins > 0) return `${mins} phút`;
  return `${s} giây`;
}

function renderCommentWithMentions(text: string) {
  const parts = text.split(/(@[A-Za-z0-9._-]+)/g);
  return parts.map((part, idx) => {
    if (/^@[A-Za-z0-9._-]+$/.test(part)) {
      return (
        <span key={idx} className="font-semibold text-[#1890FF]">
          {part}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const MeetingNoteDetailModal: React.FC<MeetingNoteDetailModalProps> = ({
  summary,
  onClose,
  rooms,
  activeRoomId,
  users,
  currentUser,
  onJoinRoom,
  onRestoreActiveRoom,
  onUpdateSummary,
  onAddComment,
  onDeleteComment,
  onCreateTaskFromActionItem,
}) => {
  const [activeTab, setActiveTab] = useState<NoteTab>('summary');
  const [mobilePane, setMobilePane] = useState<'doc' | 'info'>('doc');
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  // Edit drafts
  const [draftSummary, setDraftSummary] = useState('');
  const [draftDecisions, setDraftDecisions] = useState<string[]>([]);
  const [draftDialogue, setDraftDialogue] = useState<MeetingDialogueEntry[]>([]);

  // Copy states
  const [copiedTurnIdx, setCopiedTurnIdx] = useState<number | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);

  // Comment composer
  const [commentText, setCommentText] = useState('');
  const [isPostingComment, setIsPostingComment] = useState(false);
  const [showAllEditLogs, setShowAllEditLogs] = useState(false);
  const mentionInputRef = useRef<MentionInputHandle | null>(null);

  useEffect(() => {
    if (!summary) return;
    setIsEditing(false);
    setMobilePane('doc');
    setIsSearchOpen(false);
    setSearchQuery('');
    setShowAllEditLogs(false);
    setDraftSummary(summary.summary || '');
    setDraftDecisions(summary.decisions || []);
    setDraftDialogue(summary.dialogueHighlights || []);
    setActiveTab(
      (summary.dialogueHighlights?.length || 0) > 0 && !summary.summary ? 'transcript' : 'summary'
    );
  }, [summary?.id]);

  // Keep edit drafts synced when not actively editing
  useEffect(() => {
    if (!summary || isEditing) return;
    setDraftSummary(summary.summary || '');
    setDraftDecisions(summary.decisions || []);
    setDraftDialogue(summary.dialogueHighlights || []);
  }, [summary, isEditing]);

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

  const resolveUserFromLabel = (raw: string): { user?: User; displayName: string; roleText: string; account?: string } => {
    const clean = (raw || '').trim();
    const accMatch = /@([A-Za-z0-9._-]+)/.exec(clean);
    let user: User | undefined;
    if (accMatch) {
      user = usersByAccount.get(accMatch[1].toLowerCase());
    }
    if (!user) {
      user = usersByAccount.get(clean.toLowerCase()) || usersByName.get(clean.toLowerCase());
    }
    if (!user && clean.includes('(')) {
      const namePart = clean.split('(')[0].trim().toLowerCase();
      user = usersByName.get(namePart);
    }
    const displayName = user?.name || clean.replace(/\s*\(@[^)]+\)\s*$/, '').trim() || clean;
    const roleText = user
      ? user.specializations && user.specializations.length > 0
        ? `${user.specializations.join(', ')}${user.role && user.role !== 'Member' ? ` · ${user.role}` : ''}`
        : user.role || ''
      : '';
    return { user, displayName, roleText, account: user?.account || accMatch?.[1] };
  };

  const commentsList = useMemo<MeetingSummaryComment[]>(() => {
    if (!summary?.comments) return [];
    return Object.values(summary.comments)
      .filter((c): c is MeetingSummaryComment => Boolean(c && c.id && c.text))
      .sort((a, b) => a.createdAt - b.createdAt);
  }, [summary?.comments]);

  const editLogsList = useMemo<MeetingSummaryEditLog[]>(() => {
    if (!summary?.editLogs) return [];
    return Object.values(summary.editLogs)
      .filter((l): l is MeetingSummaryEditLog => Boolean(l && l.id && l.editedAt))
      .sort((a, b) => b.editedAt - a.editedAt);
  }, [summary?.editLogs]);

  const linkedRoom = useMemo(() => {
    if (!summary) return undefined;
    return rooms.find((r) => r.id === summary.roomId);
  }, [rooms, summary]);

  const liveRoomParticipantsCount = useMemo(() => {
    if (!linkedRoom?.participants) return 0;
    return Object.values(linkedRoom.participants).filter((p) => Boolean(p && p.peerId && p.account))
      .length;
  }, [linkedRoom]);

  const canEditNote = Boolean(
    summary &&
      (isUserAdminOrPM(currentUser) ||
        currentUser?.role === 'Leader' ||
        (currentUser?.account &&
          summary.createdByAccount &&
          summary.createdByAccount.toLowerCase() === currentUser.account.toLowerCase()))
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredDialogue = useMemo(() => {
    const list = isEditing ? draftDialogue : summary?.dialogueHighlights || [];
    if (!normalizedQuery) return list;
    return list.filter(
      (t) =>
        (t.speaker || '').toLowerCase().includes(normalizedQuery) ||
        (t.content || '').toLowerCase().includes(normalizedQuery)
    );
  }, [isEditing, draftDialogue, summary?.dialogueHighlights, normalizedQuery]);

  const handleSaveEdits = async () => {
    if (!summary || isSaving) return;
    setIsSaving(true);
    try {
      const ok = await onUpdateSummary(summary.id, {
        summary: draftSummary,
        decisions: draftDecisions,
        dialogueHighlights: draftDialogue,
      });
      if (ok) setIsEditing(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyFullNote = () => {
    if (!summary) return;
    const lines: string[] = [
      `# ${summary.roomTitle}`,
      `Ngày họp: ${formatFullDateTime(summary.createdAt)}`,
      '',
      '## Tóm tắt',
      summary.summary || '',
    ];
    if ((summary.decisions?.length || 0) > 0) {
      lines.push('', '## Quyết định đã chốt');
      summary.decisions.forEach((d) => lines.push(`- ${d}`));
    }
    if ((summary.actionItems?.length || 0) > 0) {
      lines.push('', '## Đầu việc cần làm');
      summary.actionItems.forEach((a) =>
        lines.push(`- ${a.title}${a.assigneeAccount ? ` (@${a.assigneeAccount})` : ''}`)
      );
    }
    if ((summary.dialogueHighlights?.length || 0) > 0) {
      lines.push('', '## Nội dung trao đổi');
      summary.dialogueHighlights!.forEach((t) =>
        lines.push(`- ${t.speaker}${t.timestamp ? ` (${t.timestamp})` : ''}: ${t.content}`)
      );
    }
    navigator.clipboard?.writeText(lines.join('\n')).catch(() => {});
    setCopiedShare(true);
    setTimeout(() => setCopiedShare(false), 1800);
  };

  const handlePostComment = async () => {
    if (!summary || !commentText.trim() || isPostingComment) return;
    const text = commentText.trim();
    setIsPostingComment(true);
    try {
      const ok = await onAddComment(summary.id, text);
      if (ok) setCommentText('');
    } finally {
      setIsPostingComment(false);
    }
  };

  // Merge saved participants + any distinct speakers present in the AI dialogue transcript
  // (deduplicated by resolved account or normalized name so past & current notes reflect true headcount)
  const participantList = useMemo(() => {
    if (!summary) return [];
    const merged: string[] = [];
    const seenKeys = new Set<string>();

    const addLabel = (raw?: string) => {
      const clean = (raw || '').trim();
      if (!clean) return;
      const resolved = resolveUserFromLabel(clean);
      const dedupeKey = resolved.account
        ? `acc:${resolved.account.toLowerCase()}`
        : `name:${resolved.displayName.toLowerCase()}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      merged.push(
        resolved.account ? `${resolved.displayName} (@${resolved.account})` : resolved.displayName
      );
    };

    (summary.participants || []).forEach(addLabel);
    (summary.dialogueHighlights || []).forEach((turn) => {
      const sp = (turn?.speaker || '').trim();
      if (!sp) return;
      if (sp.includes(',') && !sp.includes('(')) {
        sp.split(',').forEach((part) => addLabel(part));
      } else {
        addLabel(sp);
      }
    });

    if (merged.length === 0) {
      addLabel(
        summary.createdByAccount
          ? `${summary.createdByName} (@${summary.createdByAccount})`
          : summary.createdByName
      );
    }
    return merged;
  }, [summary, usersByAccount, usersByName]);

  if (!summary) return null;

  const creatorResolved = resolveUserFromLabel(
    summary.createdByAccount ? `@${summary.createdByAccount}` : summary.createdByName
  );

  const activeChatters = Array.from(
    new Set(commentsList.slice().reverse().map((c) => c.authorAccount))
  );

  const roomKindLabel =
    summary.roomKind === 'all-hands'
      ? 'Họp toàn team'
      : summary.roomKind === 'urgent' || summary.roomKind === 'transfer'
      ? 'Phòng họp'
      : summary.roleCode
      ? `Team ${summary.roleCode}`
      : 'Phòng họp';

  return (
    <Modal
      isOpen={Boolean(summary)}
      onClose={onClose}
      hideHeader
      noBodyPadding
      noBodyScroll
      size="6xl"
    >
      <div className="flex flex-col h-[90dvh] sm:h-[86vh] max-h-[820px] bg-white dark:bg-[#202124] overflow-hidden">
        {/* TOP BREADCRUMB HEADER BAR (matching reference Image 1) */}
        <div className="h-12 sm:h-14 px-3.5 sm:px-5 border-b border-[#E8E9EF] dark:border-[#323438] flex items-center justify-between gap-2.5 sm:gap-3 shrink-0 bg-white dark:bg-[#202124]">
          <div className="flex items-center gap-2 min-w-0 text-[13px]">
            <span className="inline-flex items-center gap-1.5 text-[#838899] shrink-0">
              <FolderOpen className="w-4 h-4" />
              <span className="hidden sm:inline">Biên bản họp</span>
            </span>
            <span className="text-[#C7CBD6] dark:text-slate-600 shrink-0">/</span>
            <span className="w-5 h-5 rounded-[5px] bg-[#1890FF] text-white flex items-center justify-center shrink-0">
              <Video className="w-3 h-3" />
            </span>
            <span className="font-bold text-[#1D202A] dark:text-slate-100 truncate">
              {summary.roomTitle}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isEditing && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setIsEditing(false);
                    setDraftSummary(summary.summary || '');
                    setDraftDecisions(summary.decisions || []);
                    setDraftDialogue(summary.dialogueHighlights || []);
                  }}
                  className="h-8 px-3 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] text-[12.5px] font-medium text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 transition cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdits}
                  disabled={isSaving}
                  className="h-8 px-3.5 rounded-[8px] bg-[#1890FF] hover:bg-[#40A9FF] disabled:opacity-50 text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition cursor-pointer"
                >
                  {isSaving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Lưu thay đổi</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              title="Đóng"
              className="w-8 h-8 rounded-[8px] text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 hover:bg-[#F3F4F7] dark:hover:bg-[#323438] flex items-center justify-center transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* MOBILE-ONLY 3-TAB BAR (prevents vertical pane squishing on phones < lg) */}
        <div className="lg:hidden px-3 border-b border-[#E8E9EF] dark:border-[#323438] flex items-center justify-between gap-1 shrink-0 bg-white dark:bg-[#202124]">
          <div className="flex items-center gap-3 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => {
                setActiveTab('summary');
                setMobilePane('doc');
              }}
              className={`relative py-2.5 text-[12.5px] font-semibold whitespace-nowrap transition cursor-pointer ${
                mobilePane === 'doc' && activeTab === 'summary'
                  ? 'text-[#1890FF]'
                  : 'text-[#838899]'
              }`}
            >
              <span>Tóm tắt</span>
              {mobilePane === 'doc' && activeTab === 'summary' && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#1890FF]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('transcript');
                setMobilePane('doc');
              }}
              className={`relative py-2.5 text-[12.5px] font-semibold whitespace-nowrap inline-flex items-center gap-1 transition cursor-pointer ${
                mobilePane === 'doc' && activeTab === 'transcript'
                  ? 'text-[#1890FF]'
                  : 'text-[#838899]'
              }`}
            >
              <span>Trao đổi</span>
              {(summary.dialogueHighlights?.length || 0) > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-[#323438] text-[10px] font-bold text-[#838899] tabular-nums">
                  {summary.dialogueHighlights!.length}
                </span>
              )}
              {mobilePane === 'doc' && activeTab === 'transcript' && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#1890FF]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setMobilePane('info')}
              className={`relative py-2.5 text-[12.5px] font-semibold whitespace-nowrap inline-flex items-center gap-1 transition cursor-pointer ${
                mobilePane === 'info' ? 'text-[#1890FF]' : 'text-[#838899]'
              }`}
            >
              <span>Thông tin &amp; Bình luận</span>
              {commentsList.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[rgba(24,144,255,0.12)] text-[10px] font-bold text-[#1890FF] tabular-nums">
                  {commentsList.length}
                </span>
              )}
              {mobilePane === 'info' && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#1890FF]" />
              )}
            </button>
          </div>
          {canEditNote && !isEditing && mobilePane === 'doc' && (
            <button
              type="button"
              onClick={() => setIsEditing(true)}
              title="Chỉnh sửa biên bản"
              className="w-7 h-7 rounded-[6px] text-[#838899] hover:text-[#1890FF] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* 2-COLUMN BODY: Left (Summary / Transcript Document) | Right (Room Info + Comments) */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row lg:divide-x divide-[#E8E9EF] dark:divide-[#323438] overflow-hidden">
          {/* LEFT PANE: Tabs + Metadata + Summary/Transcript Document */}
          <div
            className={`${
              mobilePane === 'doc' ? 'flex' : 'hidden'
            } lg:flex flex-1 min-w-0 min-h-0 flex-col bg-white dark:bg-[#202124]`}
          >
            {/* Desktop Sub-header Tab Bar (Summary | Transcript + Search & Edit icons) */}
            <div className="hidden lg:flex px-6 border-b border-[#E8E9EF] dark:border-[#323438] items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-5">
                <button
                  type="button"
                  onClick={() => setActiveTab('summary')}
                  className={`relative py-3 text-[13px] font-semibold transition cursor-pointer ${
                    activeTab === 'summary'
                      ? 'text-[#1D202A] dark:text-slate-100'
                      : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200'
                  }`}
                >
                  <span>Tóm tắt</span>
                  {activeTab === 'summary' && (
                    <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#1890FF]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('transcript')}
                  className={`relative py-3 text-[13px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                    activeTab === 'transcript'
                      ? 'text-[#1D202A] dark:text-slate-100'
                      : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200'
                  }`}
                >
                  <span>Nội dung trao đổi</span>
                  {(summary.dialogueHighlights?.length || 0) > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-[#323438] text-[10.5px] font-bold text-[#838899] tabular-nums">
                      {summary.dialogueHighlights!.length}
                    </span>
                  )}
                  {activeTab === 'transcript' && (
                    <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[#1890FF]" />
                  )}
                </button>
              </div>

              <div className="flex items-center gap-1">
                {isSearchOpen && (
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Tìm trong biên bản..."
                      autoFocus
                      className="w-40 sm:w-52 h-7 pl-2.5 pr-6 rounded-[6px] border border-[#E8E9EF] dark:border-[#323438] bg-[#F8FAFB] dark:bg-[#1B1B1C] text-[12px] text-[#1D202A] dark:text-slate-100 outline-none focus:border-[#1890FF]"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-1.5 text-[#838899] hover:text-[#1D202A] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsSearchOpen((prev) => !prev);
                    if (isSearchOpen) setSearchQuery('');
                  }}
                  title="Tìm kiếm trong nội dung"
                  className={`w-7 h-7 rounded-[6px] flex items-center justify-center transition cursor-pointer ${
                    isSearchOpen
                      ? 'bg-[rgba(24,144,255,0.12)] text-[#1890FF]'
                      : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-100 hover:bg-[#F3F4F7] dark:hover:bg-[#323438]'
                  }`}
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
                {canEditNote && !isEditing && (
                  <button
                    type="button"
                    onClick={() => setIsEditing(true)}
                    title="Chỉnh sửa biên bản"
                    className="w-7 h-7 rounded-[6px] text-[#838899] hover:text-[#1890FF] hover:bg-[#F3F4F7] dark:hover:bg-[#323438] flex items-center justify-center transition cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Scrollable Document Area */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5 custom-scrollbar">
              {/* Document Metadata Block (exact clean style from Image 1 & 2) */}
              <div className="space-y-2 pb-5 border-b border-[#F0F1F5] dark:border-[#2e3033] text-[13px]">
                <div className="text-[#1D202A] dark:text-slate-100">
                  <span className="font-bold">Cuộc họp:</span>{' '}
                  <span>{summary.roomTitle}</span>
                </div>
                <div className="text-[#1D202A] dark:text-slate-200">
                  <span className="font-bold">Ngày họp:</span>{' '}
                  <span>{formatVietnameseDate(summary.createdAt)}</span>
                  <span className="text-[#838899] ml-1.5 text-[12px]">
                    ({new Date(summary.createdAt).toLocaleTimeString('vi-VN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                    {summary.durationSec ? ` · ${formatDurationHuman(summary.durationSec)}` : ''})
                  </span>
                </div>

                <div className="pt-1 space-y-1.5">
                  <div className="font-bold text-[#1D202A] dark:text-slate-100">
                    Thành viên tham gia:
                  </div>
                  <div className="space-y-1.5">
                    {participantList.map((rawP, idx) => {
                      const info = resolveUserFromLabel(rawP);
                      return (
                        <div key={`${rawP}-${idx}`} className="flex items-center gap-2 text-[12.5px]">
                          <UserAvatar
                            user={info.user}
                            account={info.account || info.displayName}
                            size="xs"
                            shape="circle"
                          />
                          <span className="font-semibold text-[#1D202A] dark:text-slate-100">
                            {info.displayName}
                            {info.roleText ? ':' : ''}
                          </span>
                          {info.roleText && (
                            <span className="text-[#838899] dark:text-slate-400">
                              {info.roleText}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* TAB 1: SUMMARY */}
              {activeTab === 'summary' && (
                <div className="space-y-5">
                  {/* Overall Summary */}
                  <div className="space-y-2">
                    <div className="text-[11.5px] font-bold uppercase tracking-wider text-[#838899]">
                      Tóm tắt cuộc họp
                    </div>
                    {isEditing ? (
                      <textarea
                        rows={5}
                        value={draftSummary}
                        onChange={(e) => setDraftSummary(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-[10px] border border-[#1890FF]/60 bg-white dark:bg-[#1B1B1C] text-[13px] text-[#1D202A] dark:text-slate-100 leading-relaxed focus:ring-2 focus:ring-[#1890FF]/15 outline-none resize-y"
                      />
                    ) : (
                      <div className="p-3.5 rounded-[10px] bg-[#FAFBFD] dark:bg-[#1B1B1C] border border-[#F0F1F5] dark:border-[#2e3033] text-[13px] text-[#1D202A] dark:text-slate-200 leading-relaxed whitespace-pre-line">
                        {summary.summary || 'Chưa có tóm tắt.'}
                      </div>
                    )}
                  </div>

                  {/* Decisions */}
                  {(isEditing || (summary.decisions?.length ?? 0) > 0) && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[11.5px] font-bold uppercase tracking-wider text-[#0AB185] inline-flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            Quyết định đã chốt ({(isEditing ? draftDecisions : summary.decisions || []).length})
                          </span>
                        </div>
                        {isEditing && (
                          <button
                            type="button"
                            onClick={() => setDraftDecisions((prev) => [...prev, ''])}
                            className="text-[11.5px] font-semibold text-[#1890FF] hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Thêm mục</span>
                          </button>
                        )}
                      </div>

                      {isEditing ? (
                        <div className="space-y-2">
                          {draftDecisions.map((d, idx) => (
                            <div key={idx} className="flex items-center gap-2">
                              <input
                                type="text"
                                value={d}
                                onChange={(e) =>
                                  setDraftDecisions((prev) =>
                                    prev.map((item, i) => (i === idx ? e.target.value : item))
                                  )
                                }
                                placeholder="Nhập quyết định..."
                                className="flex-1 h-9 px-3 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#1B1B1C] text-[12.5px] text-[#1D202A] dark:text-slate-100 focus:border-[#1890FF] outline-none"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setDraftDecisions((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="w-8 h-8 rounded-[7px] text-[#838899] hover:text-[#FF4D4F] flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <ul className="space-y-1.5">
                          {(summary.decisions || []).map((d, idx) => (
                            <li
                              key={idx}
                              className="flex items-start gap-2.5 px-3 py-2 rounded-[8px] bg-[rgba(10,177,133,0.06)] dark:bg-emerald-950/25 border border-[#0AB185]/20 text-[13px] text-[#1D202A] dark:text-slate-200 leading-relaxed"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185] mt-2 shrink-0" />
                              <span>{d}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {/* Action Items */}
                  {(summary.actionItems?.length ?? 0) > 0 && (
                    <div className="space-y-2">
                      <div className="text-[11.5px] font-bold uppercase tracking-wider text-[#1890FF] inline-flex items-center gap-1.5">
                        <ListTodo className="w-3.5 h-3.5" />
                        <span>Đầu việc cần làm ({summary.actionItems.length})</span>
                      </div>
                      <div className="space-y-2">
                        {(summary.actionItems || []).map((act, idx) => (
                          <div
                            key={idx}
                            className="flex items-start justify-between gap-3 p-3 rounded-[10px] bg-[#FAFBFD] dark:bg-[#1B1B1C] border border-[#E8E9EF] dark:border-[#323438] hover:border-[#1890FF]/45 transition"
                          >
                            <div className="min-w-0 flex-1 text-[13px] text-[#1D202A] dark:text-slate-200 leading-snug">
                              <span>{act.title}</span>
                              {act.assigneeAccount && (
                                <span className="ml-1.5 text-[11.5px] font-mono font-semibold text-[#1890FF]">
                                  @{act.assigneeAccount}
                                </span>
                              )}
                            </div>
                            {onCreateTaskFromActionItem && (
                              <button
                                type="button"
                                onClick={() => {
                                  const roleArg = (act.role || summary.roleCode || undefined) as
                                    | Specialization
                                    | undefined;
                                  onClose();
                                  onCreateTaskFromActionItem(act.title, roleArg);
                                }}
                                className="h-7 px-2.5 rounded-[7px] bg-[rgba(24,144,255,0.12)] hover:bg-[rgba(24,144,255,0.22)] text-[#1890FF] font-semibold text-[11.5px] shrink-0 cursor-pointer transition"
                              >
                                + Tạo Task
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: TRANSCRIPT (Exact clean speaker timeline from Image 1 & 2) */}
              {activeTab === 'transcript' && (
                <div className="space-y-2">
                  {filteredDialogue.length > 0 ? (
                    filteredDialogue.map((turn, idx) => {
                      const speakerInfo = resolveUserFromLabel(turn.speaker);
                      return (
                        <div
                          key={idx}
                          className={`group p-3 rounded-[10px] transition ${
                            isEditing
                              ? 'border border-dashed border-[#1890FF]/50 bg-[rgba(24,144,255,0.03)]'
                              : 'hover:bg-[#F8FAFB] dark:hover:bg-[#26272a]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <UserAvatar
                                user={speakerInfo.user}
                                account={speakerInfo.account || speakerInfo.displayName}
                                size="xs"
                                shape="circle"
                              />
                              <span className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                                {speakerInfo.displayName}
                              </span>
                              {turn.timestamp && (
                                <>
                                  <span className="text-[#C7CBD6] dark:text-slate-600">·</span>
                                  <span className="font-mono text-[11.5px] font-medium text-[#1890FF] tabular-nums">
                                    {turn.timestamp}
                                  </span>
                                </>
                              )}
                            </div>

                            {!isEditing && (
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard
                                    ?.writeText(`${speakerInfo.displayName}: ${turn.content}`)
                                    .catch(() => {});
                                  setCopiedTurnIdx(idx);
                                  setTimeout(() => setCopiedTurnIdx(null), 1500);
                                }}
                                title="Sao chép đoạn này"
                                className="w-7 h-7 rounded-[6px] text-[#838899] hover:text-[#1890FF] hover:bg-white dark:hover:bg-[#323438] opacity-0 group-hover:opacity-100 flex items-center justify-center transition cursor-pointer"
                              >
                                {copiedTurnIdx === idx ? (
                                  <Check className="w-3.5 h-3.5 text-[#0AB185]" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                          </div>

                          {isEditing ? (
                            <textarea
                              rows={3}
                              value={turn.content}
                              onChange={(e) =>
                                setDraftDialogue((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, content: e.target.value } : item
                                  )
                                )
                              }
                              className="w-full px-3 py-2 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#1B1B1C] text-[13px] text-[#1D202A] dark:text-slate-100 leading-relaxed focus:border-[#1890FF] outline-none resize-y"
                            />
                          ) : (
                            <p className="text-[13px] text-[#3B3F4C] dark:text-slate-300 leading-relaxed pl-7 whitespace-pre-line">
                              {turn.content}
                            </p>
                          )}
                        </div>
                      );
                    })
                  ) : (
                    <div className="py-12 text-center text-[13px] text-[#838899]">
                      {normalizedQuery
                        ? 'Không tìm thấy nội dung phù hợp.'
                        : 'Biên bản này chưa có chi tiết từng lượt trao đổi.'}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT PANE: Room Information (replaces Video!) + Comments Section */}
          <div
            className={`${
              mobilePane === 'info' ? 'flex' : 'hidden'
            } lg:flex w-full lg:w-[390px] xl:w-[420px] shrink-0 flex-1 lg:flex-initial min-h-0 flex-col bg-[#FAFBFD] dark:bg-[#1B1B1C] overflow-y-auto lg:overflow-hidden`}
          >
            {/* Top Section: Room Info Card (replaces video block per user request) */}
            <div className="p-4 sm:p-5 border-b border-[#E8E9EF] dark:border-[#323438] space-y-3.5 bg-white dark:bg-[#202124] shrink-0">
              {/* Room Header + Share/Copy Button (exact Image 1 top-right alignment) */}
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 space-y-1">
                  <h3 className="text-[14.5px] font-bold text-[#1D202A] dark:text-slate-100 leading-snug truncate">
                    {summary.roomTitle}
                  </h3>
                  <div className="flex items-center gap-1.5 text-[12px] text-[#838899]">
                    <UserAvatar
                      user={creatorResolved.user}
                      account={summary.createdByAccount}
                      size="xs"
                      shape="circle"
                    />
                    <span className="font-medium text-[#1D202A] dark:text-slate-200 truncate">
                      {summary.createdByName}
                    </span>
                    <span>·</span>
                    <span className="shrink-0">{formatRelativeTime(summary.createdAt)}</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleCopyFullNote}
                  className="h-8 px-3 rounded-[8px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#292a2d] hover:border-[#1890FF] hover:text-[#1890FF] text-[12px] font-semibold text-[#1D202A] dark:text-slate-200 inline-flex items-center gap-1.5 shrink-0 transition cursor-pointer"
                  title="Sao chép toàn bộ biên bản họp"
                >
                  {copiedShare ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#0AB185]" />
                      <span className="text-[#0AB185]">Đã chép</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Sao chép</span>
                    </>
                  )}
                </button>
              </div>

              {/* Structured Room Details Card */}
              <div className="p-3.5 rounded-[12px] bg-[#FAFBFD] dark:bg-[#1B1B1C] border border-[#E8E9EF] dark:border-[#323438] space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <SahoStatusTag variant="info" shape="tag" size="sm">
                      {roomKindLabel}
                    </SahoStatusTag>
                    {summary.scheduleTopic && (
                      <SahoStatusTag variant="success" shape="pill" size="sm">
                        Lịch: {summary.scheduleTopic}
                      </SahoStatusTag>
                    )}
                  </div>
                  {linkedRoom ? (
                    liveRoomParticipantsCount > 0 ? (
                      <SahoStatusTag variant="success" showDot shape="pill" size="sm">
                        Đang mở ({liveRoomParticipantsCount})
                      </SahoStatusTag>
                    ) : (
                      <SahoStatusTag variant="neutral" shape="pill" size="sm">
                        Đang đóng
                      </SahoStatusTag>
                    )
                  ) : (
                    <SahoStatusTag variant="neutral" shape="pill" size="sm">
                      Từ file tải lên
                    </SahoStatusTag>
                  )}
                </div>

                {(linkedRoom?.description || summary.rawNotes) && (
                  <p className="text-[12px] text-[#5B6070] dark:text-slate-300 leading-relaxed line-clamp-2">
                    {linkedRoom?.description || summary.rawNotes}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-2 pt-0.5 text-[11.5px]">
                  <div className="p-2 rounded-[8px] bg-white dark:bg-[#202124] border border-[#F0F1F5] dark:border-[#2e3033]">
                    <div className="text-[10.5px] text-[#838899] inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      <span>Thời gian</span>
                    </div>
                    <div className="font-semibold text-[#1D202A] dark:text-slate-100 mt-0.5 tabular-nums">
                      {formatFullDateTime(summary.createdAt)}
                    </div>
                  </div>
                  <div className="p-2 rounded-[8px] bg-white dark:bg-[#202124] border border-[#F0F1F5] dark:border-[#2e3033]">
                    <div className="text-[10.5px] text-[#838899] inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>Thời lượng / Quy mô</span>
                    </div>
                    <div className="font-semibold text-[#1D202A] dark:text-slate-100 mt-0.5">
                      {summary.durationSec ? `${formatDurationHuman(summary.durationSec)} · ` : ''}
                      {participantList.length} người
                    </div>
                  </div>
                </div>

                {/* Edit Audit Log (replaces Join Room button for full accountability) */}
                <div className="pt-2 border-t border-[#E8E9EF] dark:border-[#323438] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#838899]">
                      <History className="w-3.5 h-3.5 text-[#1890FF]" />
                      <span>Nhật ký cập nhật</span>
                    </span>
                    {editLogsList.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[rgba(250,140,22,0.14)] text-[#D46B08] dark:text-[#FFA940] text-[10px] font-bold tabular-nums">
                        {editLogsList.length} lần sửa
                      </span>
                    )}
                  </div>

                  {editLogsList.length > 0 ? (
                    <div className="space-y-1.5 max-h-[124px] overflow-y-auto pr-0.5 custom-scrollbar">
                      {(showAllEditLogs ? editLogsList : editLogsList.slice(0, 2)).map((log) => {
                        const editorUser = usersByAccount.get(log.editorAccount.toLowerCase());
                        return (
                          <div
                            key={log.id}
                            className="p-2 rounded-[8px] bg-white dark:bg-[#202124] border border-[#F0F1F5] dark:border-[#2e3033] space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <UserAvatar
                                  user={editorUser}
                                  account={log.editorAccount}
                                  size="xs"
                                  shape="circle"
                                />
                                <span className="font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                                  {log.editorName}
                                </span>
                              </div>
                              <span className="font-mono text-[10px] text-[#838899] shrink-0 tabular-nums">
                                {formatFullDateTime(log.editedAt)}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#5B6070] dark:text-slate-300 leading-snug pl-6">
                              <span>Đã sửa: </span>
                              <span className="font-semibold text-[#1890FF]">
                                {(log.changedSections || []).join(', ')}
                              </span>
                              {log.detail && (
                                <div className="text-[10.5px] text-[#838899] mt-0.5 line-clamp-2">
                                  {log.detail}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {editLogsList.length > 2 && (
                        <button
                          type="button"
                          onClick={() => setShowAllEditLogs((prev) => !prev)}
                          className="w-full py-1 text-[11px] font-semibold text-[#1890FF] hover:underline inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <span>
                            {showAllEditLogs
                              ? 'Thu gọn lịch sử'
                              : `Xem thêm ${editLogsList.length - 2} lần chỉnh sửa`}
                          </span>
                          <ChevronDown
                            className={`w-3 h-3 transition-transform ${
                              showAllEditLogs ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="text-[11.5px] text-[#838899]">
                      Chưa có ai chỉnh sửa biên bản này.
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Bottom Section: Comments Composer + Comment Feed (matching Image 1 & 2!) */}
            <div className="flex-1 min-h-0 flex flex-col p-5 gap-4 overflow-hidden">
              {/* Rounded Comment Composer Card */}
              <div className="rounded-[12px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#202124] focus-within:border-[#1890FF] focus-within:ring-2 focus-within:ring-[#1890FF]/12 p-3 space-y-2.5 transition shrink-0">
                <div className="flex items-start gap-2.5">
                  <UserAvatar
                    user={currentUser || undefined}
                    account={currentUser?.account || ''}
                    size="xs"
                    shape="circle"
                    className="mt-0.5 shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <MentionInput
                      ref={mentionInputRef}
                      as="textarea"
                      rows={2}
                      autoGrow
                      maxAutoGrowHeight={110}
                      value={commentText}
                      onChange={setCommentText}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handlePostComment();
                        }
                      }}
                      placeholder="Phản hồi hoặc @mention ai đó..."
                      users={users}
                      mentionPlacement="bottom"
                      mentionContext={{
                        currentUser,
                        taskRole: summary.roleCode,
                        createdBy: summary.createdByAccount,
                        activeChatters,
                      }}
                      variant="unstyled"
                      className="saho-input-inner w-full bg-transparent text-[12.5px] text-[#1D202A] dark:text-slate-100 placeholder:text-[#A2A6B4] outline-none resize-none leading-relaxed"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setCommentText((prev) =>
                        prev && !prev.endsWith(' ') ? `${prev} @` : `${prev}@`
                      );
                      requestAnimationFrame(() => mentionInputRef.current?.focus());
                    }}
                    title="Gắn thẻ thành viên (@mention)"
                    className="w-7 h-7 rounded-[6px] text-[#838899] hover:text-[#1890FF] hover:bg-[rgba(24,144,255,0.08)] flex items-center justify-center transition cursor-pointer"
                  >
                    <AtSign className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={handlePostComment}
                    disabled={!commentText.trim() || isPostingComment}
                    title="Gửi bình luận (Enter)"
                    className="w-7 h-7 rounded-full bg-[#1890FF] hover:bg-[#40A9FF] disabled:bg-[#E8E9EF] dark:disabled:bg-[#323438] disabled:text-[#A2A6B4] text-white flex items-center justify-center transition cursor-pointer active:scale-95"
                  >
                    {isPostingComment ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ArrowUp className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>

              {/* Comment Count */}
              <div className="text-[12.5px] font-bold text-[#1D202A] dark:text-slate-100 shrink-0">
                {commentsList.length} Bình luận
              </div>

              {/* Comments Feed or Empty State */}
              <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-0.5 custom-scrollbar">
                {commentsList.length > 0 ? (
                  commentsList.map((cmt) => {
                    const authorUser = usersByAccount.get(cmt.authorAccount.toLowerCase());
                    const canDeleteCmt = Boolean(
                      isUserAdminOrPM(currentUser) ||
                        (currentUser?.account &&
                          cmt.authorAccount.toLowerCase() === currentUser.account.toLowerCase())
                    );
                    return (
                      <div
                        key={cmt.id}
                        className="group p-3 rounded-[10px] bg-white dark:bg-[#202124] border border-[#F0F1F5] dark:border-[#2e3033] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <UserAvatar
                              user={authorUser}
                              account={cmt.authorAccount}
                              size="xs"
                              shape="circle"
                            />
                            <span className="text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                              {cmt.authorName}
                            </span>
                            <span className="text-[11px] text-[#838899] shrink-0">
                              {formatRelativeTime(cmt.createdAt)}
                            </span>
                          </div>
                          {canDeleteCmt && (
                            <button
                              type="button"
                              onClick={() => onDeleteComment(summary.id, cmt.id)}
                              title="Xóa bình luận"
                              className="w-6 h-6 rounded text-[#838899] hover:text-[#FF4D4F] opacity-0 group-hover:opacity-100 flex items-center justify-center transition cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                        <p className="text-[12.5px] text-[#3B3F4C] dark:text-slate-300 leading-relaxed pl-7 whitespace-pre-line break-words">
                          {renderCommentWithMentions(cmt.text)}
                        </p>
                      </div>
                    );
                  })
                ) : (
                  <div className="h-full min-h-[140px] flex flex-col items-center justify-center text-center px-4 py-6">
                    <div className="w-12 h-12 rounded-[14px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] shadow-xs flex items-center justify-center text-[#1890FF]/70 mb-3">
                      <MessageSquare className="w-5 h-5" />
                    </div>
                    <div className="text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
                      Chưa có bình luận nào
                    </div>
                    <div className="text-[11.5px] text-[#838899] mt-1 max-w-[230px] leading-relaxed">
                      Để lại trao đổi hoặc dùng <span className="font-mono text-[#1890FF]">@</span> để nhắc đồng đội về biên bản này.
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

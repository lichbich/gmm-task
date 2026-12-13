'use client';

import React, { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import { useApp } from '../context/AppContext';
import { Modal } from './common/Modal';
import { useSyncModalUrl } from '../lib/sahoUrl';
import {
  Ticket,
  TicketStatus,
  TicketPriority,
  TicketActivityLog,
  getUserRoleColorClass,
  getUserRoleInSpec,
  formatDateOnlyDisplay,
  isUserAdminOrPM,
  getMemberTaskEffort,
  isRoleMatched,
} from '../types/task';
import { Dropdown, DropdownOption } from './common/Dropdown';
import {
  X,
  Send,
  Link as LinkIcon,
  Link2,
  CheckCircle2,
  CheckCircle,
  Clock,
  Flame,
  UserCheck,
  MessageSquare,
  Trash2,
  Lock,
  RotateCcw,
  ExternalLink,
  Calendar,
  Plus,
  Image as ImageIcon,
  Loader2,
  Copy,
  Check,
  History,
  ChevronUp,
  ChevronDown,
  Activity,
  FileText,
  Edit3,
  Save,
  User,
  Users,
  Flag,
  FolderOpen,
  Share2,
  ArrowRight,
} from 'lucide-react';
import {
  parseDescription,
  removeImageFromDescription,
  toggleDescriptionCheckbox,
} from '../lib/descriptionHelper';
import {
  uploadAndInsertImage,
  getImageFilesFromClipboard,
} from '../lib/imageUploadHelper';
import { calculateTaskAccumulatedEffort } from '../lib/taskEffortHelper';
import { getEffectiveTaskCode } from '../lib/taskCodeHelper';
import { copyTextToClipboard } from '../lib/taskLinkHelper';
import { ImageLightbox } from './common/ImageLightbox';
import { DecryptedImage } from './common/DecryptedImage';
import { DescriptionEditor } from './common/DescriptionEditor';
import { FormattedTaskTitle } from './common/FormattedTaskTitle';
import { TaskTitleInput } from './common/TaskTitleInput';
import { RichDescriptionViewer } from './common/RichDescriptionViewer';
import { UserAvatar } from './common/UserAvatar';
import { MentionInput } from './common/MentionInput';
import { renderFormattedMessage } from '../lib/notesHelper';
import { sahoToast } from './common/SahoToast';

interface TicketDetailModalProps {
  ticket: Ticket | null;
  isOpen: boolean;
  onClose: () => void;
  onOpenTaskModal?: (taskId: string) => void;
}

export const TicketDetailModal: React.FC<TicketDetailModalProps> = ({
  ticket,
  isOpen,
  onClose,
  onOpenTaskModal,
}) => {
  const {
    currentUser,
    users,
    tickets,
    tasks,
    milestones,
    roles,
    updateTicket,
    deleteTicket,
    assignTicket,
    resolveTicket,
    closeTicket,
    reopenTicket,
    addTicketComment,
    confirmDialog,
    selectedWeek,
    selectedYear,
  } = useApp();

  // Always resolve the freshest ticket object from live context state
  const liveTicket = useMemo(
    () => (ticket ? tickets.find((t) => t.id === ticket.id) || ticket : null),
    [tickets, ticket]
  );

  // Synced Task (automatically created when ticket is assigned)
  const linkedTask = useMemo(() => {
    if (!liveTicket) return null;
    return (
      (liveTicket.createdTaskId ? tasks.find((t) => t.id === liveTicket.createdTaskId) : undefined) ||
      tasks.find((t) => t.ticketId === liveTicket.id) ||
      null
    );
  }, [liveTicket, tasks]);

  const linkedTaskCode = useMemo(
    () => (linkedTask ? getEffectiveTaskCode(linkedTask, tasks, milestones, roles) : null),
    [linkedTask, tasks, milestones, roles]
  );

  const accumulatedEffort = useMemo(
    () => (linkedTask ? calculateTaskAccumulatedEffort(linkedTask, tasks) : null),
    [linkedTask, tasks]
  );

  const linkedMilestone = useMemo(() => {
    const mId = linkedTask?.milestoneId || liveTicket?.relatedMilestoneId;
    return mId ? milestones.find((m) => m.id === mId) || null : null;
  }, [linkedTask, liveTicket, milestones]);

  // Discussion & Notes states
  const [commentContent, setCommentContent] = useState('');
  const [commentAttachment, setCommentAttachment] = useState('');
  const [showCommentLinkInput, setShowCommentLinkInput] = useState(false);
  const [isSendingComment, setIsSendingComment] = useState(false);
  const [isCommentSaved, setIsCommentSaved] = useState(false);
  const [isUploadingCommentImage, setIsUploadingCommentImage] = useState(false);
  const commentFileInputRef = useRef<HTMLInputElement>(null);

  // Resolution state
  const [isResolving, setIsResolving] = useState(false);
  const [resolutionNoteInput, setResolutionNoteInput] = useState('');
  const resolveSectionRef = useRef<HTMLDivElement>(null);

  // Ticket Edit Mode States
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(liveTicket?.title || '');
  const [editDescription, setEditDescription] = useState(liveTicket?.description || '');
  const [editPriority, setEditPriority] = useState<TicketPriority>(liveTicket?.priority || 'Medium');
  const [editAttachments, setEditAttachments] = useState<string[]>(
    liveTicket?.attachments && liveTicket.attachments.length > 0 ? liveTicket.attachments : ['']
  );
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [isEditSavedNotice, setIsEditSavedNotice] = useState(false);
  const editSectionRef = useRef<HTMLDivElement>(null);

  // Header copy states
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedShareLink, setCopiedShareLink] = useState(false);

  // Lightbox & History states
  const [lightboxImage, setLightboxImage] = useState<{ url: string; alt?: string } | null>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  // Sync edit form fields when ticket changes
  useEffect(() => {
    if (liveTicket) {
      setEditTitle(liveTicket.title || '');
      setEditDescription(liveTicket.description || '');
      setEditPriority(liveTicket.priority || 'Medium');
      setEditAttachments(
        liveTicket.attachments && liveTicket.attachments.length > 0 ? liveTicket.attachments : ['']
      );
      setIsEditing(false);
      setIsResolving(false);
      setResolutionNoteInput('');
      setIsHistoryOpen(false);
      setShowCommentLinkInput(false);
      setCommentAttachment('');
      setCommentContent('');
    }
  }, [liveTicket?.id]);

  // Build activity logs with fallback for legacy/existing tickets
  const activityLogsList: TicketActivityLog[] = useMemo(() => {
    if (!liveTicket) return [];
    if (liveTicket.activityLogs && Array.isArray(liveTicket.activityLogs) && liveTicket.activityLogs.length > 0) {
      return [...liveTicket.activityLogs].sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );
    }
    const logs: TicketActivityLog[] = [];
    if (liveTicket.closedAt) {
      logs.push({
        id: `legacy-close-${liveTicket.id}`,
        timestamp: liveTicket.closedAt,
        authorName: liveTicket.fromName || 'Người dùng',
        authorAccount: liveTicket.fromAccount || 'user',
        authorRole: liveTicket.fromUserRole || 'Member',
        actionType: 'CLOSE',
        summary: 'Xác nhận hoàn thành & đóng yêu cầu hỗ trợ',
      });
    }
    if (liveTicket.resolvedAt) {
      logs.push({
        id: `legacy-resolve-${liveTicket.id}`,
        timestamp: liveTicket.resolvedAt,
        authorName: liveTicket.resolvedByName || liveTicket.resolvedBy || 'Người giải quyết',
        authorAccount: liveTicket.resolvedBy || 'user',
        authorRole: 'Leader',
        actionType: 'RESOLVE',
        summary: `Đánh dấu đã giải quyết yêu cầu. ${liveTicket.resolutionNote ? `Giải pháp: "${liveTicket.resolutionNote}"` : ''}`,
      });
    }
    if (liveTicket.assignedTo) {
      logs.push({
        id: `legacy-assign-${liveTicket.id}`,
        timestamp: liveTicket.updatedAt || liveTicket.createdAt,
        authorName: 'Leader',
        authorAccount: 'leader',
        authorRole: 'Leader',
        actionType: 'ASSIGNEE_CHANGE',
        summary: `Phân công xử lý cho @${liveTicket.assignedTo} (${liveTicket.assignedToName || ''})`,
      });
    }
    if (liveTicket.updatedAt && liveTicket.updatedAt !== liveTicket.createdAt && !liveTicket.resolvedAt && !liveTicket.closedAt) {
      logs.push({
        id: `legacy-update-${liveTicket.id}`,
        timestamp: liveTicket.updatedAt,
        authorName: liveTicket.fromName || 'Người dùng',
        authorAccount: liveTicket.fromAccount || 'user',
        authorRole: liveTicket.fromUserRole || 'Member',
        actionType: 'STATUS_CHANGE',
        summary: `Cập nhật trạng thái: "${liveTicket.status}"`,
      });
    }
    if (liveTicket.createdAt) {
      logs.push({
        id: `legacy-create-${liveTicket.id}`,
        timestamp: liveTicket.createdAt,
        authorName: liveTicket.fromName || 'Người tạo',
        authorAccount: liveTicket.fromAccount || 'creator',
        authorRole: liveTicket.fromUserRole || 'Member',
        actionType: 'CREATE',
        summary: `Khởi tạo yêu cầu hỗ trợ liên team (Team ${liveTicket.fromRole} ➔ Team ${liveTicket.toRole})`,
      });
    }
    return logs;
  }, [liveTicket]);

  const isEditDirty =
    isEditing &&
    (editTitle.trim() !== (liveTicket?.title || '').trim() ||
      editDescription.trim() !== (liveTicket?.description || '').trim() ||
      editPriority !== (liveTicket?.priority || 'Medium') ||
      JSON.stringify(editAttachments.map((u) => u.trim()).filter(Boolean)) !==
        JSON.stringify((liveTicket?.attachments || []).map((u) => u.trim()).filter(Boolean)));
  const isCommentDirty = commentContent.trim() !== '' || commentAttachment.trim() !== '';
  const isResolveDirty =
    isResolving &&
    resolutionNoteInput.trim() !== (liveTicket?.resolutionNote || '').trim();

  const checkDirtyAndConfirmClose = useCallback((): boolean => {
    const isDirty = isEditDirty || isCommentDirty || isResolveDirty;
    if (isDirty) {
      confirmDialog({
        title: 'Nội dung chưa được lưu',
        message:
          'Bạn đang nhập dở thông tin chưa lưu (chỉnh sửa request / trao đổi / giải pháp). Bạn có chắc chắn muốn hủy và đóng không?',
        confirmText: 'Rời khỏi & Hủy',
        cancelText: 'Tiếp tục điền',
        type: 'warning',
        onConfirm: () => {
          setIsEditing(false);
          setIsResolving(false);
          setCommentContent('');
          setCommentAttachment('');
          setShowCommentLinkInput(false);
          onClose();
        },
      });
      return false;
    }
    return true;
  }, [isEditDirty, isCommentDirty, isResolveDirty, confirmDialog, onClose]);

  const handleRequestClose = useCallback(() => {
    if (checkDirtyAndConfirmClose()) {
      onClose();
    }
  }, [checkDirtyAndConfirmClose, onClose]);

  useSyncModalUrl(
    isOpen && Boolean(liveTicket),
    liveTicket ? `/requests/${encodeURIComponent(liveTicket.code || liveTicket.id)}` : null,
    onClose,
    liveTicket ? `Request ${liveTicket.code || liveTicket.title}` : undefined
  );

  if (!liveTicket || !currentUser) return null;

  const isMatchSpec = (specA?: string, specB?: string) =>
    isRoleMatched(specA, specB, roles);

  // Determine permissions
  const isCreator = liveTicket.fromAccount.toLowerCase() === currentUser.account.toLowerCase();
  const isSendingTeam = currentUser.specializations?.some((s) => isMatchSpec(s, liveTicket.fromRole));
  const isTargetTeam =
    currentUser.specializations?.some((s) => isMatchSpec(s, liveTicket.toRole)) ||
    isMatchSpec(currentUser.role, liveTicket.toRole);
  const isAssignee = Boolean(
    liveTicket.assignedTo && liveTicket.assignedTo.toLowerCase() === currentUser.account.toLowerCase()
  );

  // Can edit content (Title, Description, Priority, Attachments): Creator, Admin, or PM
  const canEdit = isCreator || isUserAdminOrPM(currentUser);

  const userRoleInTarget = getUserRoleInSpec(currentUser, liveTicket.toRole);
  const isLeaderOrAdvisorInTarget = userRoleInTarget === 'Leader' || userRoleInTarget === 'Advisor';

  // Can assign: Destination team leaders/advisors, assignee, or uninvolved Admin/PM
  const canAssign =
    isLeaderOrAdvisorInTarget ||
    isAssignee ||
    (isUserAdminOrPM(currentUser) && !isCreator && !isSendingTeam);

  // Can manage processing status (In Progress, Resolved, Rejected):
  // Destination team, assignee, or uninvolved Admin/PM. Requester/Sending Team CANNOT update destination team's status.
  const canManageStatus =
    isTargetTeam ||
    isAssignee ||
    (isUserAdminOrPM(currentUser) && !isCreator && !isSendingTeam);

  const canDelete = isCreator || isUserAdminOrPM(currentUser);

  // Candidate users for assignment in toRole
  const candidateAssignees = users.filter((u) => {
    if (u.disabled || u.status === 'disabled') return false;
    return (
      u.specializations?.some((s) => isMatchSpec(s, liveTicket.toRole)) ||
      u.role === 'Admin'
    );
  });

  const assigneeOptions: DropdownOption[] = [
    {
      value: '',
      label: '-- Chưa phân công --',
    },
    ...candidateAssignees.map((u) => {
      const uRoleInTarget = getUserRoleInSpec(u, liveTicket.toRole);
      const isL = uRoleInTarget === 'Leader';
      const isA = uRoleInTarget === 'Advisor';
      const isAdm = uRoleInTarget === 'Admin';
      const badgeClass = isL
        ? 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
        : isA
        ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
        : isAdm
        ? 'bg-purple-100 dark:bg-purple-950 text-purple-800 dark:text-purple-300 border-purple-300 dark:border-purple-700'
        : 'bg-blue-100 dark:bg-blue-950 text-blue-800 dark:text-blue-300 border-blue-300 dark:border-blue-700';

      return {
        value: u.account,
        label: `${u.name} (@${u.account})`,
        subLabel: `${uRoleInTarget} • ${liveTicket.toRole}`,
        badge: (
          <span className={`text-[10px] font-bold px-1.5 py-0.2 rounded border ${badgeClass}`}>
            {isL ? '👑 Leader' : isA ? '🎖️ Advisor' : isAdm ? '🛡️ Admin' : 'Member'}
          </span>
        ),
      };
    }),
  ];

  const statusOptions: DropdownOption<TicketStatus>[] = [
    {
      value: 'Open',
      label: 'Mới tạo (Open)',
      icon: <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />,
    },
    {
      value: 'In Progress',
      label: 'Đang xử lý (In Progress)',
      icon: <span className="w-2 h-2 rounded-full bg-indigo-500" />,
    },
    {
      value: 'Resolved',
      label: 'Đã giải quyết (Resolved)',
      icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />,
    },
    {
      value: 'Closed',
      label: 'Đã đóng (Closed)',
      icon: <Lock className="w-3.5 h-3.5 text-slate-500" />,
    },
    {
      value: 'Rejected',
      label: 'Từ chối (Rejected)',
      icon: <X className="w-3.5 h-3.5 text-rose-500" />,
    },
  ];

  const priorityOptions: DropdownOption<TicketPriority>[] = [
    {
      value: 'Urgent',
      label: 'Khẩn cấp (Urgent)',
      icon: <Flame className="w-3.5 h-3.5 text-rose-500 fill-rose-500" />,
    },
    {
      value: 'High',
      label: 'Cao (High)',
      icon: <Flame className="w-3.5 h-3.5 text-amber-500" />,
    },
    {
      value: 'Medium',
      label: 'Trung bình',
    },
    {
      value: 'Low',
      label: 'Thấp',
    },
  ];

  const getPriorityBadge = (p: TicketPriority) => {
    switch (p) {
      case 'Urgent':
        return (
          <span className="px-2.5 py-0.5 rounded-lg bg-rose-50 dark:bg-rose-950/80 text-rose-600 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/80 text-xs font-semibold flex items-center gap-1">
            <Flame className="w-3 h-3 text-rose-500 animate-pulse" />
            Khẩn cấp
          </span>
        );
      case 'High':
        return (
          <span className="px-2.5 py-0.5 rounded-lg bg-rose-50 dark:bg-rose-950/80 text-rose-600 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/80 text-xs font-semibold flex items-center gap-1">
            <Flame className="w-3 h-3 text-rose-500" />
            Ưu tiên Cao
          </span>
        );
      case 'Low':
        return (
          <span className="px-2.5 py-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 text-xs font-semibold">
            Ưu tiên Thấp
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-0.5 rounded-lg bg-amber-50 dark:bg-amber-950/80 text-amber-600 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/80 text-xs font-semibold">
            Ưu tiên Trung bình
          </span>
        );
    }
  };

  const getStatusBadge = (s: TicketStatus) => {
    switch (s) {
      case 'Open':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-blue-50 dark:bg-blue-950/80 text-blue-600 dark:text-blue-300 border border-blue-200/80 dark:border-blue-800/80">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-pulse" />
            Mới tạo (Open)
          </span>
        );
      case 'In Progress':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/80">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-500" />
            Đang xử lý
          </span>
        );
      case 'Resolved':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/80 text-emerald-600 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/80">
            <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
            Đã giải quyết
          </span>
        );
      case 'Closed':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
            <Lock className="w-3 h-3" />
            Đã đóng
          </span>
        );
      case 'Rejected':
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-rose-50 dark:bg-rose-950/80 text-rose-600 dark:text-rose-300 border border-rose-200/80 dark:border-rose-800/80">
            <X className="w-3 h-3" />
            Từ chối
          </span>
        );
    }
  };

  const getActionBadge = (actionType: string) => {
    switch (actionType) {
      case 'CREATE':
        return {
          icon: <FileText className="w-3.5 h-3.5 text-indigo-500" />,
          label: 'Khởi tạo',
          badgeClass:
            'bg-indigo-50 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 border-indigo-200/80 dark:border-indigo-800/80',
        };
      case 'RESOLVE':
        return {
          icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />,
          label: 'Giải quyết',
          badgeClass:
            'bg-emerald-50 dark:bg-emerald-950/80 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/80',
        };
      case 'CLOSE':
        return {
          icon: <Lock className="w-3.5 h-3.5 text-slate-500" />,
          label: 'Đóng',
          badgeClass:
            'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
        };
      case 'REOPEN':
        return {
          icon: <RotateCcw className="w-3.5 h-3.5 text-amber-500" />,
          label: 'Mở lại',
          badgeClass:
            'bg-amber-50 dark:bg-amber-950/80 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/80',
        };
      case 'ASSIGNEE_CHANGE':
        return {
          icon: <UserCheck className="w-3.5 h-3.5 text-blue-500" />,
          label: 'Phân công',
          badgeClass:
            'bg-blue-50 dark:bg-blue-950/80 text-blue-700 dark:text-blue-300 border-blue-200/80 dark:border-blue-800/80',
        };
      case 'STATUS_CHANGE':
        return {
          icon: <Activity className="w-3.5 h-3.5 text-amber-500" />,
          label: 'Trạng thái',
          badgeClass:
            'bg-amber-50 dark:bg-amber-950/80 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/80',
        };
      case 'PRIORITY_CHANGE':
        return {
          icon: <Flame className="w-3.5 h-3.5 text-rose-500" />,
          label: 'Độ ưu tiên',
          badgeClass:
            'bg-rose-50 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 border-rose-200/80 dark:border-rose-800/80',
        };
      case 'COMMENT_ADD':
        return {
          icon: <MessageSquare className="w-3.5 h-3.5 text-purple-500" />,
          label: 'Trao đổi',
          badgeClass:
            'bg-purple-50 dark:bg-purple-950/80 text-purple-700 dark:text-purple-300 border-purple-200/80 dark:border-purple-800/80',
        };
      default:
        return {
          icon: <Activity className="w-3.5 h-3.5 text-slate-500" />,
          label: 'Cập nhật',
          badgeClass:
            'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200/80 dark:border-slate-800/80',
        };
    }
  };

  const formatDate = (isoString?: string) => {
    if (!isoString) return '';
    try {
      const d = new Date(isoString);
      return `${d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} • ${d.toLocaleDateString('vi-VN')}`;
    } catch {
      return '';
    }
  };

  const handleCopyShareLink = async () => {
    if (typeof window === 'undefined') return;
    const shareUrl = `${window.location.origin}/requests/${encodeURIComponent(liveTicket.code || liveTicket.id)}`;
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopiedShareLink(true);
      sahoToast.success(
        'Đã sao chép link request',
        'Sẵn sàng dán vào Telegram, Zalo hoặc tài liệu để chia sẻ với team.'
      );
      setTimeout(() => setCopiedShareLink(false), 2000);
    }
  };

  const handleCommentImageFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    for (let i = 0; i < files.length; i++) {
      try {
        await uploadAndInsertImage(files[i], setCommentContent, setIsUploadingCommentImage);
      } catch (err: any) {
        alert(err.message || 'Lỗi xử lý tải ảnh');
      }
    }
    if (commentFileInputRef.current) commentFileInputRef.current.value = '';
  };

  const handlePasteComment = async (e: React.ClipboardEvent<any>) => {
    const imageFiles = getImageFilesFromClipboard(e);
    if (imageFiles.length > 0) {
      e.preventDefault();
      for (const file of imageFiles) {
        try {
          await uploadAndInsertImage(file, setCommentContent, setIsUploadingCommentImage);
        } catch (err: any) {
          alert(err.message || 'Lỗi xử lý tải ảnh');
        }
      }
    }
  };

  const handleRemoveImageFromTicket = (imageUrl: string) => {
    confirmDialog({
      title: 'Xác nhận xóa ảnh đính kèm',
      message: 'Bạn có chắc chắn muốn xóa ảnh này khỏi mô tả request? Thao tác này sẽ lưu ngay lập tức.',
      confirmText: 'Xác nhận xóa',
      type: 'danger',
      onConfirm: () => {
        const newDesc = removeImageFromDescription(liveTicket.description, imageUrl);
        updateTicket(liveTicket.id, { description: newDesc });
        setEditDescription(newDesc);
        if (lightboxImage?.url === imageUrl) {
          setLightboxImage(null);
        }
      },
    });
  };

  const handleToggleCheckbox = (lineIndex: number) => {
    if (!canEdit) return;
    const updatedDesc = toggleDescriptionCheckbox(liveTicket.description || '', lineIndex);
    updateTicket(liveTicket.id, { description: updatedDesc });
    setEditDescription(updatedDesc);
  };

  const handleSendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentContent.trim() || isSendingComment || isUploadingCommentImage) return;

    setIsSendingComment(true);
    try {
      const attachments = commentAttachment.trim() ? [commentAttachment.trim()] : undefined;
      await addTicketComment(liveTicket.id, commentContent.trim(), attachments);
      setCommentContent('');
      setCommentAttachment('');
      setShowCommentLinkInput(false);
      setIsCommentSaved(true);
      setTimeout(() => setIsCommentSaved(false), 2500);
    } catch (err) {
      console.error('Failed to post comment:', err);
    } finally {
      setIsSendingComment(false);
    }
  };

  const handleQuickAssignSelf = () => {
    assignTicket(liveTicket.id, currentUser.account);
  };

  const openResolveEditor = () => {
    setResolutionNoteInput(liveTicket.resolutionNote || '');
    setIsResolving(true);
    setTimeout(() => {
      resolveSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 60);
  };

  const openEditMode = () => {
    setEditTitle(liveTicket.title || '');
    setEditDescription(liveTicket.description || '');
    setEditPriority(liveTicket.priority || 'Medium');
    setEditAttachments(
      liveTicket.attachments && liveTicket.attachments.length > 0 ? liveTicket.attachments : ['']
    );
    setIsEditing(true);
    setTimeout(() => {
      editSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const handleConfirmResolve = async () => {
    if (!resolutionNoteInput.trim()) return;
    await resolveTicket(liveTicket.id, resolutionNoteInput.trim());
    setIsResolving(false);
    setResolutionNoteInput('');
  };

  const handleCancelResolve = () => {
    const prevSaved = (liveTicket?.resolutionNote || '').trim();
    if (resolutionNoteInput.trim() !== prevSaved) {
      confirmDialog({
        title: 'Hủy thay đổi ghi chú giải quyết',
        message: 'Bạn đang chỉnh sửa ghi chú/link bàn giao chưa lưu. Bạn có chắc chắn muốn hủy không?',
        confirmText: 'Xác nhận hủy',
        cancelText: 'Tiếp tục sửa',
        type: 'warning',
        onConfirm: () => {
          setIsResolving(false);
          setResolutionNoteInput('');
        },
      });
    } else {
      setIsResolving(false);
      setResolutionNoteInput('');
    }
  };

  const handleCancelEdit = () => {
    if (isEditDirty) {
      confirmDialog({
        title: 'Hủy chỉnh sửa Request',
        message: 'Nội dung request đã thay đổi nhưng chưa lưu. Bạn có chắc chắn muốn hủy bỏ các thay đổi này không?',
        confirmText: 'Xác nhận hủy',
        cancelText: 'Tiếp tục sửa',
        type: 'warning',
        onConfirm: () => {
          setEditTitle(liveTicket.title || '');
          setEditDescription(liveTicket.description || '');
          setEditPriority(liveTicket.priority || 'Medium');
          setEditAttachments(
            liveTicket.attachments && liveTicket.attachments.length > 0 ? liveTicket.attachments : ['']
          );
          setIsEditing(false);
        },
      });
    } else {
      setEditTitle(liveTicket.title || '');
      setEditDescription(liveTicket.description || '');
      setEditPriority(liveTicket.priority || 'Medium');
      setEditAttachments(
        liveTicket.attachments && liveTicket.attachments.length > 0 ? liveTicket.attachments : ['']
      );
      setIsEditing(false);
    }
  };

  const handleSaveEdit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!editTitle.trim() || !editDescription.trim() || isSavingEdit) return;
    setIsSavingEdit(true);
    try {
      const validAttachments = editAttachments.map((u) => u.trim()).filter((u) => u.length > 0);
      await updateTicket(liveTicket.id, {
        title: editTitle.trim(),
        description: editDescription.trim(),
        priority: editPriority,
        attachments: validAttachments,
      });
      setIsEditing(false);
      setIsEditSavedNotice(true);
      setTimeout(() => setIsEditSavedNotice(false), 2500);
    } catch (err) {
      console.error('Failed to update ticket content:', err);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDeleteTicket = () => {
    confirmDialog({
      title: `Xóa Request ${liveTicket.code}?`,
      message: `Bạn có chắc chắn muốn xóa request "${liveTicket.title}" này không? Mọi lịch sử trao đổi sẽ bị xóa hoàn toàn.`,
      confirmText: 'Xác nhận xóa',
      type: 'danger',
      onConfirm: async () => {
        await deleteTicket(liveTicket.id);
        onClose();
      },
    });
  };

  // Derived display values matching TaskDetailModal
  const assigneeUser = liveTicket.assignedTo
    ? users.find((u) => u.account.toLowerCase() === liveTicket.assignedTo!.toLowerCase())
    : undefined;
  const assigneeRoleInTarget = assigneeUser ? getUserRoleInSpec(assigneeUser, liveTicket.toRole) : 'Member';

  const displayActualEffort = linkedTask?.actualEffort || 0;
  const displayEstimatedEffort = linkedTask?.estimatedEffort || 0;
  const displayCompletionPct = linkedTask
    ? linkedTask.completionPercentage || 0
    : liveTicket.status === 'Resolved' || liveTicket.status === 'Closed'
    ? 100
    : liveTicket.status === 'In Progress'
    ? 50
    : 0;
  const displayTaskStatus: 'Done' | 'In Progress' | 'To do' = linkedTask
    ? linkedTask.status === 'Done' || displayCompletionPct >= 100
      ? 'Done'
      : linkedTask.status === 'In Progress' || displayCompletionPct > 0
      ? 'In Progress'
      : 'To do'
    : liveTicket.status === 'Resolved' || liveTicket.status === 'Closed'
    ? 'Done'
    : liveTicket.status === 'In Progress'
    ? 'In Progress'
    : 'To do';

  const isFullyDone =
    displayTaskStatus === 'Done' ||
    liveTicket.status === 'Resolved' ||
    liveTicket.status === 'Closed';

  const commentsList = liveTicket.comments || [];

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      onRequestClose={checkDirtyAndConfirmClose}
      size="6xl"
      bodyClassName="space-y-5"
      eyebrow={
        <div className="flex items-center gap-2 flex-wrap">
          {/* Request Team Flow Badge (mirrors Role pill in TaskDetailModal) */}
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/80 text-xs font-semibold">
            <span className="text-[#FF7A45] dark:text-amber-400">Team {liveTicket.fromRole}</span>
            <ArrowRight className="w-3 h-3 text-slate-400" />
            <span className="text-[#1890FF] dark:text-sky-400 font-bold">Team {liveTicket.toRole}</span>
          </span>

          {/* Priority Badge */}
          {getPriorityBadge(liveTicket.priority)}

          {/* Status Badge */}
          {getStatusBadge(liveTicket.status)}

          {/* Copyable Request Code Chip (identical to TaskDetailModal code chip) */}
          <button
            type="button"
            onClick={() => {
              copyTextToClipboard(liveTicket.code);
              setCopiedCode(true);
              setTimeout(() => setCopiedCode(false), 2000);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-[rgba(24,144,255,0.12)] dark:bg-sky-950/80 hover:bg-[rgba(24,144,255,0.20)] text-[#1890FF] dark:text-sky-300 text-xs font-mono font-bold rounded-[6px] transition cursor-pointer active:scale-95 shrink-0"
            title="Bấm để sao chép mã request"
          >
            <span>{liveTicket.code}</span>
            {copiedCode ? (
              <Check className="w-3 h-3 text-emerald-500" />
            ) : (
              <Copy className="w-3 h-3 opacity-60" />
            )}
          </button>
        </div>
      }
      title={
        <div className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight leading-snug break-words pt-1">
          <FormattedTaskTitle title={liveTicket.title} />
        </div>
      }
      headerExtra={
        <button
          type="button"
          onClick={handleCopyShareLink}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-xs active:scale-95 cursor-pointer ${
            copiedShareLink
              ? 'bg-indigo-600 text-white shadow-indigo-600/20'
              : 'bg-white dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-slate-700/80 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:border-indigo-300'
          }`}
          title="Sao chép đường dẫn trực tiếp tới Request này"
        >
          {copiedShareLink ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-300" />
              <span>Đã sao chép</span>
            </>
          ) : (
            <>
              <Share2 className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400" />
              <span>Chia sẻ Link Request</span>
            </>
          )}
        </button>
      }
      footer={
        <div className="flex items-center justify-between gap-3 flex-wrap">
          {canDelete ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDeleteTicket}
                className="px-3.5 min-h-[36px] py-1.5 text-[#FF4D4F] dark:text-rose-400 bg-[rgba(255,77,79,0.08)] hover:bg-[rgba(255,77,79,0.16)] border border-[rgba(255,77,79,0.28)] dark:border-rose-800/80 rounded-[8px] text-xs font-semibold transition flex items-center gap-1.5 active:scale-95 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Xóa Request
              </button>
            </div>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2 flex-wrap justify-end">
            <button
              type="button"
              onClick={handleRequestClose}
              className="saho-modal-btn-secondary"
            >
              Đóng
            </button>

            {canEdit && !isEditing && (
              <button
                type="button"
                onClick={openEditMode}
                className="saho-modal-btn-primary px-4 font-semibold flex items-center gap-1.5"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Chỉnh Sửa Request</span>
              </button>
            )}

            {/* Target team primary workflow action: Mark Resolved */}
            {canManageStatus &&
              liveTicket.status !== 'Resolved' &&
              liveTicket.status !== 'Closed' &&
              !isResolving && (
                <button
                  type="button"
                  onClick={openResolveEditor}
                  className="min-h-[36px] py-1.5 px-4 bg-[#0AB185] hover:bg-[#088E6A] text-white text-xs font-semibold rounded-[8px] shadow-sm shadow-[#0AB185]/20 transition flex items-center gap-1.5 active:scale-95 cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Đánh dấu Đã Giải Quyết</span>
                </button>
              )}

            {/* Requester workflow actions when Resolved */}
            {!canManageStatus && liveTicket.status === 'Resolved' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    confirmDialog({
                      title: 'Yêu cầu chỉnh sửa thêm',
                      message: `Mở lại request ${liveTicket.code} để Team ${liveTicket.toRole} kiểm tra và cập nhật bổ sung?`,
                      confirmText: 'Mở lại Request',
                      type: 'warning',
                      onConfirm: () => reopenTicket(liveTicket.id),
                    });
                  }}
                  className="min-h-[36px] py-1.5 px-3.5 bg-amber-50 dark:bg-amber-950/60 hover:bg-amber-100 dark:hover:bg-amber-900/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-[8px] text-xs font-semibold transition flex items-center gap-1.5 active:scale-95 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Yêu cầu sửa thêm</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    confirmDialog({
                      title: 'Xác nhận hoàn thành & Đóng Request',
                      message: `Bạn xác nhận kết quả xử lý của Team ${liveTicket.toRole} đã đạt yêu cầu và muốn đóng request ${liveTicket.code}?`,
                      confirmText: 'Xác nhận & Đóng',
                      type: 'info',
                      onConfirm: () => closeTicket(liveTicket.id),
                    });
                  }}
                  className="min-h-[36px] py-1.5 px-4 bg-[#0AB185] hover:bg-[#088E6A] text-white text-xs font-semibold rounded-[8px] shadow-sm shadow-[#0AB185]/20 transition flex items-center gap-1.5 active:scale-95 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Xác nhận & Đóng</span>
                </button>
              </>
            )}

            {/* Requester reopen when Closed or Rejected */}
            {!canManageStatus &&
              (liveTicket.status === 'Closed' || liveTicket.status === 'Rejected') && (
                <button
                  type="button"
                  onClick={() => {
                    confirmDialog({
                      title: 'Mở lại Request',
                      message: `Bạn có muốn mở lại request ${liveTicket.code} để tiếp tục xử lý không?`,
                      confirmText: 'Mở lại Request',
                      type: 'info',
                      onConfirm: () => reopenTicket(liveTicket.id),
                    });
                  }}
                  className="saho-modal-btn-primary px-4 font-semibold flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Mở lại Request</span>
                </button>
              )}
          </div>
        </div>
      }
      afterModal={
        <ImageLightbox
          isOpen={!!lightboxImage}
          imageUrl={lightboxImage?.url || null}
          altText={lightboxImage?.alt}
          onClose={() => setLightboxImage(null)}
          onDelete={
            canEdit && lightboxImage?.url
              ? () => handleRemoveImageFromTicket(lightboxImage.url)
              : undefined
          }
        />
      }
    >
      {/* Jira-style 2-Column Responsive Layout (Identical to TaskDetailModal) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        {/* LEFT COLUMN: Description, Attachments, Resolution, Unified Discussion & Notes, Activity Log */}
        <div className="lg:col-span-7 xl:col-span-7 space-y-4 min-w-0 order-2 lg:order-1">
          {/* 1. Request Description & Edit Form Card */}
          <div
            ref={editSectionRef}
            className="saho-modal-card border rounded-[12px] p-4 space-y-2.5 relative min-w-0 overflow-hidden"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-xs text-slate-800 dark:text-slate-200">
                <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>Mô Tả Chi Tiết & Nội Dung Yêu Cầu:</span>
              </div>

              {!isEditing && canEdit && (
                <button
                  type="button"
                  onClick={openEditMode}
                  className="text-[11px] font-semibold text-[#1890FF] dark:text-[#40A9FF] hover:text-[#096DD9] flex items-center gap-1 hover:underline transition cursor-pointer shrink-0"
                >
                  <Edit3 className="w-3 h-3" />
                  {liveTicket.description ? 'Chỉnh sửa nội dung' : 'Thêm mô tả'}
                </button>
              )}
            </div>

            {isEditing ? (
              <form onSubmit={handleSaveEdit} className="space-y-3 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Tiêu đề Request *
                  </label>
                  <TaskTitleInput
                    value={editTitle}
                    onChange={setEditTitle}
                    placeholder="Nhập tiêu đề request..."
                    className="w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Mức độ ưu tiên
                  </label>
                  <Dropdown
                    options={priorityOptions}
                    value={editPriority}
                    onChange={(val) => setEditPriority(val as TicketPriority)}
                    size="sm"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Nội dung yêu cầu chi tiết *
                  </label>
                  <DescriptionEditor
                    value={editDescription}
                    onChange={setEditDescription}
                    placeholder="Mô tả chi tiết yêu cầu hỗ trợ, tiêu chí nghiệm thu hoặc checklist... Hỗ trợ Paste (Ctrl+V) hoặc kéo thả ảnh trực tiếp!"
                    minRows={5}
                    autoFocus={true}
                    onPreviewImage={(url) => setLightboxImage({ url, alt: 'Ảnh đính kèm' })}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Link tài liệu / thiết kế đính kèm (Figma, Docs, API...)
                    </label>
                    <button
                      type="button"
                      onClick={() => setEditAttachments((prev) => [...prev, ''])}
                      className="text-[11px] font-semibold text-[#1890FF] dark:text-[#40A9FF] hover:underline flex items-center gap-0.5 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Thêm link
                    </button>
                  </div>
                  {editAttachments.map((url, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        type="url"
                        value={url}
                        onChange={(e) => {
                          const next = [...editAttachments];
                          next[idx] = e.target.value;
                          setEditAttachments(next);
                        }}
                        placeholder="https://figma.com/... hoặc https://docs.google.com/..."
                        className="flex-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                      />
                      {editAttachments.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditAttachments((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1.5 text-slate-400 hover:text-rose-500 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/50 transition cursor-pointer"
                          title="Xóa link này"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="px-3 py-1.5 bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 hover:bg-[#F3F4F7] dark:hover:bg-slate-700 hover:border-[#A2A6B4] text-[#1D202A] dark:text-slate-200 text-xs rounded-[8px] font-medium transition cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={!editTitle.trim() || !editDescription.trim() || isSavingEdit}
                    className="px-4 py-1.5 bg-[#1890FF] hover:bg-[#40A9FF] active:bg-[#096DD9] disabled:opacity-50 text-white text-xs font-semibold rounded-[8px] shadow-sm shadow-[#1890FF]/20 transition flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {isSavingEdit ? 'Đang lưu...' : 'Lưu Thay Đổi'}
                  </button>
                </div>
              </form>
            ) : (
              <div>
                {liveTicket.description ? (
                  <div className="bg-white dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 rounded-xl p-3.5 min-w-0 overflow-hidden">
                    <RichDescriptionViewer
                      content={liveTicket.description}
                      onPreviewImage={(url) => setLightboxImage({ url, alt: 'Ảnh đính kèm' })}
                      allowToggleCheckboxes={canEdit}
                      onToggleCheckbox={handleToggleCheckbox}
                      collapsible={true}
                      maxCollapsedHeight={280}
                      resetKey={liveTicket.id}
                    />
                  </div>
                ) : (
                  <div
                    onClick={() => canEdit && openEditMode()}
                    className={`border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-3.5 text-center text-xs transition space-y-1 ${
                      canEdit
                        ? 'cursor-pointer hover:bg-indigo-50/50 dark:hover:bg-indigo-950/40 hover:border-indigo-300 dark:hover:border-indigo-700'
                        : ''
                    }`}
                  >
                    <div className="font-medium text-slate-600 dark:text-slate-300">
                      Chưa có mô tả chi tiết cho request này
                    </div>
                    {canEdit && (
                      <div className="text-[11px] text-slate-400">
                        Bấm vào đây để thêm mô tả yêu cầu hoặc checklist chi tiết.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {isEditSavedNotice && (
              <div className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1 pt-1">
                <CheckCircle className="w-3.5 h-3.5" /> Đã cập nhật thông tin request thành công!
              </div>
            )}
          </div>

          {/* 2. Request-Specific: Attached Documents & Design Links */}
          {!isEditing && liveTicket.attachments && liveTicket.attachments.length > 0 && (
            <div className="saho-modal-card border rounded-[12px] p-3.5 space-y-2 min-w-0">
              <div className="flex items-center gap-1.5 font-bold text-xs text-slate-800 dark:text-slate-200">
                <LinkIcon className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>Tài Liệu & Thiết Kế Đính Kèm ({liveTicket.attachments.length}):</span>
              </div>
              <div className="space-y-1.5">
                {liveTicket.attachments.map((url, idx) => (
                  <a
                    key={idx}
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-2 px-3 py-2 bg-white dark:bg-slate-800/80 hover:bg-indigo-50/70 dark:hover:bg-indigo-950/40 border border-slate-200/80 dark:border-slate-700/80 hover:border-indigo-300 dark:hover:border-indigo-700 rounded-xl text-xs text-[#1890FF] dark:text-sky-400 transition group"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Link2 className="w-3.5 h-3.5 shrink-0 text-indigo-500" />
                      <span className="truncate font-medium group-hover:underline">{url}</span>
                    </div>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0 opacity-60 group-hover:opacity-100" />
                  </a>
                ))}
              </div>
            </div>
          )}

          {/* 3. Request-Specific: Inline Resolution Input Card (when Target team marks Resolved) */}
          {isResolving && (() => {
            const hasPreviousNote = Boolean(liveTicket.resolutionNote && liveTicket.resolutionNote.trim());
            const isModified =
              hasPreviousNote &&
              resolutionNoteInput.trim() !== (liveTicket.resolutionNote || '').trim();
            return (
              <div
                ref={resolveSectionRef}
                className="bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-[12px] p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    {hasPreviousNote
                      ? 'Xác nhận Kết quả / Link Bàn Giao'
                      : 'Ghi chú Giải pháp / Kết quả Xử lý (Bắt buộc)'}
                  </span>
                  <button
                    type="button"
                    onClick={handleCancelResolve}
                    className="p-1 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 rounded-lg cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {hasPreviousNote && (
                  <p className="text-[11.5px] text-emerald-800/90 dark:text-emerald-200/90 leading-relaxed">
                    Request này đã có link/kết quả bàn giao trước đó. Bạn có muốn cập nhật lại link tài liệu không, hay giữ nguyên kết quả cũ để xác nhận đã giải quyết?
                  </p>
                )}

                <textarea
                  rows={3}
                  value={resolutionNoteInput}
                  onChange={(e) => setResolutionNoteInput(e.target.value)}
                  placeholder="Nhập tóm tắt giải pháp, link Figma/API/Docs kết quả hoặc ghi chú bàn giao cho team yêu cầu..."
                  className="w-full bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 rounded-xl p-2.5 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 resize-none"
                  autoFocus
                />

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleCancelResolve}
                    className="px-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium rounded-[8px] hover:bg-slate-50 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    disabled={!resolutionNoteInput.trim()}
                    onClick={handleConfirmResolve}
                    className="px-4 py-1.5 bg-[#0AB185] hover:bg-[#088E6A] disabled:opacity-50 text-white text-xs font-semibold rounded-[8px] shadow-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {isModified
                        ? 'Cập nhật & Xác nhận Đã Giải Quyết'
                        : hasPreviousNote
                        ? 'Giữ link cũ & Xác nhận Đã Giải Quyết'
                        : 'Xác nhận Đã Giải Quyết'}
                    </span>
                  </button>
                </div>
              </div>
            );
          })()}

          {/* 4. Request-Specific: Saved Resolution Result Card */}
          {liveTicket.resolutionNote && !isResolving && (
            <div className="bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-200/90 dark:border-emerald-800/80 rounded-[12px] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  Kết Quả Xử Lý / Bàn Giao:
                </span>
                <div className="flex items-center gap-2">
                  {liveTicket.resolvedAt && (
                    <span className="text-[11px] font-mono text-emerald-700/80 dark:text-emerald-400/80">
                      {liveTicket.resolvedByName || liveTicket.resolvedBy} • {formatDate(liveTicket.resolvedAt)}
                    </span>
                  )}
                  {canManageStatus && liveTicket.status === 'Resolved' && (
                    <button
                      type="button"
                      onClick={openResolveEditor}
                      className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
                    >
                      Cập nhật link
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs text-emerald-950 dark:text-emerald-100 leading-relaxed whitespace-pre-wrap bg-white/80 dark:bg-slate-900/60 border border-emerald-200/70 dark:border-emerald-800/60 rounded-xl p-3">
                {renderFormattedMessage(liveTicket.resolutionNote, users)}
              </p>
              {!canManageStatus && liveTicket.status === 'Resolved' && (
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                  Team {liveTicket.toRole} đã bàn giao kết quả. Hãy kiểm tra và bấm{' '}
                  <strong>Xác nhận & Đóng</strong> hoặc <strong>Yêu cầu sửa thêm</strong> ở thanh bên dưới.
                </div>
              )}
            </div>
          )}

          {/* 5. UNIFIED SECTION: Notes & Cross-Team Discussion Feed (Identical style to TaskDetailModal!) */}
          <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                Luồng Trao Đổi & Ghi Chú Request ({commentsList.length}):
              </label>
              <span className="text-[10.5px] font-medium text-slate-400 dark:text-slate-500">
                Đồng bộ liên team ({liveTicket.fromRole} ↔ {liveTicket.toRole})
              </span>
            </div>

            <div className="space-y-2.5">
              {/* Discussion History Container (identical classes to TaskDetailModal) */}
              <div className="saho-modal-card border rounded-[12px] p-3.5 max-h-72 sm:max-h-80 overflow-y-auto overflow-x-hidden custom-scrollbar space-y-2 min-w-0">
                {commentsList.length === 0 ? (
                  <div className="text-center py-5 text-slate-400 dark:text-slate-400 text-xs flex flex-col items-center gap-1.5">
                    <MessageSquare className="w-5 h-5 text-slate-300 dark:text-slate-600" />
                    <span>Chưa có ghi chú hoặc trao đổi nào cho request này.</span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-400">
                      Hãy nhập phản hồi bên dưới để bắt đầu trao đổi giữa 2 team!
                    </span>
                  </div>
                ) : (
                  commentsList.map((comment) => {
                    const isMe =
                      comment.authorAccount.toLowerCase() === currentUser.account.toLowerCase();
                    const parsedComment = parseDescription(comment.content);
                    const authorUser = users.find(
                      (u) => u.account.toLowerCase() === (comment.authorAccount || '').toLowerCase()
                    );

                    return (
                      <div
                        key={comment.id}
                        className={`rounded-xl p-2.5 shadow-2xs text-xs space-y-1.5 transition-all duration-200 min-w-0 break-words [overflow-wrap:anywhere] ${
                          isMe
                            ? 'bg-indigo-50/80 dark:bg-indigo-950/60 border border-indigo-200/90 dark:border-indigo-800/80 ml-2'
                            : 'bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 mr-2'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                            <UserAvatar
                              user={authorUser}
                              account={comment.authorAccount}
                              name={comment.authorName}
                              size="xs"
                              shape="circle"
                            />
                            <span
                              className={`font-semibold text-[11px] px-2 py-0.5 rounded-md ${
                                isMe
                                  ? 'bg-indigo-100 dark:bg-indigo-900 text-indigo-800 dark:text-indigo-200 font-bold'
                                  : 'bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300'
                              }`}
                            >
                              {comment.authorName}
                            </span>
                            {comment.authorSpecialization && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-700/80 text-slate-500 dark:text-slate-400 font-semibold">
                                {comment.authorSpecialization}
                              </span>
                            )}
                            {comment.authorRole && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-700/80 text-slate-500 dark:text-slate-400 font-medium">
                                {comment.authorRole}
                              </span>
                            )}
                          </div>

                          <span className="text-[10.5px] font-mono text-slate-400 shrink-0">
                            {formatDate(comment.createdAt)}
                          </span>
                        </div>

                        <div className="space-y-1.5 pl-1">
                          {parsedComment.items.map((cItem) => {
                            if (cItem.isImage && cItem.imageUrl) {
                              return (
                                <div key={cItem.id} className="my-1.5 inline-block max-w-full">
                                  <div
                                    onClick={() =>
                                      setLightboxImage({ url: cItem.imageUrl!, alt: cItem.imageAlt })
                                    }
                                    className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 cursor-pointer shadow-2xs hover:shadow-md transition"
                                  >
                                    <DecryptedImage
                                      src={cItem.imageUrl}
                                      alt={cItem.imageAlt || 'Ảnh'}
                                      className="max-h-48 w-auto max-w-full object-contain rounded-xl"
                                      loading="lazy"
                                    />
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <p
                                key={cItem.id}
                                className="text-slate-700 dark:text-slate-200 text-xs leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] min-w-0"
                              >
                                {renderFormattedMessage(cItem.text, users)}
                              </p>
                            );
                          })}
                        </div>

                        {comment.attachments && comment.attachments.length > 0 && (
                          <div className="pt-1.5 border-t border-slate-200/70 dark:border-slate-700/70 pl-1 space-y-1">
                            {comment.attachments.map((att, attIdx) => (
                              <a
                                key={attIdx}
                                href={att}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-1.5 text-[11px] text-[#1890FF] dark:text-sky-400 hover:underline truncate"
                              >
                                <ExternalLink className="w-3 h-3 shrink-0" />
                                <span className="truncate">{att}</span>
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Unified Input Field matching TaskDetailModal + Image/Link helpers */}
              <form onSubmit={handleSendComment} className="space-y-2 min-w-0">
                <div className="flex flex-col sm:flex-row gap-2 min-w-0 items-stretch sm:items-center">
                  <div className="flex-1 min-w-0 relative">
                    <MentionInput
                      as="input"
                      value={commentContent}
                      onChange={setCommentContent}
                      onPaste={handlePasteComment}
                      users={users}
                      mentionPlacement="top"
                      mentionContext={{
                        currentUser,
                        taskRole: liveTicket.toRole,
                        createdBy: liveTicket.fromAccount,
                        assigneeAccount: liveTicket.assignedTo || linkedTask?.assigneeAccount,
                        supporterAccounts: linkedTask?.supporterAccounts,
                        activeChatters: [...(liveTicket.comments || [])]
                          .reverse()
                          .map((c) => c.authorAccount)
                          .filter(Boolean),
                      }}
                      placeholder={`Gửi ghi chú/trao đổi luồng (${currentUser?.name || 'thành viên'} - Gõ @ để tag, Paste ảnh)...`}
                      className="w-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl px-3.5 py-2 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-indigo-500 dark:focus:border-indigo-400 focus:ring-2 focus:ring-indigo-500/20"
                    />
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <input
                      type="file"
                      ref={commentFileInputRef}
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={handleCommentImageFileSelect}
                    />
                    <button
                      type="button"
                      disabled={isUploadingCommentImage}
                      onClick={() => commentFileInputRef.current?.click()}
                      className="h-[34px] w-[34px] rounded-[8px] border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-500 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 flex items-center justify-center transition cursor-pointer shrink-0 disabled:opacity-50"
                      title="Tải ảnh đính kèm từ máy (hoặc Paste Ctrl+V)"
                    >
                      {isUploadingCommentImage ? (
                        <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                      ) : (
                        <ImageIcon className="w-4 h-4" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowCommentLinkInput((v) => !v)}
                      className={`h-[34px] w-[34px] rounded-[8px] border flex items-center justify-center transition cursor-pointer shrink-0 ${
                        showCommentLinkInput || commentAttachment.trim()
                          ? 'bg-indigo-50 dark:bg-indigo-950/70 border-indigo-300 dark:border-indigo-700 text-indigo-600 dark:text-indigo-400'
                          : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:text-indigo-600'
                      }`}
                      title="Đính kèm link Figma / Doc / API vào phản hồi"
                    >
                      <LinkIcon className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="submit"
                      disabled={!commentContent.trim() || isSendingComment || isUploadingCommentImage}
                      className="flex-1 sm:flex-initial px-4 py-2 bg-[#1890FF] hover:bg-[#40A9FF] active:bg-[#096DD9] disabled:opacity-50 text-white text-xs font-semibold rounded-[8px] shadow-sm shadow-[#1890FF]/20 transition flex items-center justify-center gap-1.5 shrink-0 active:scale-95 cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Gửi Phản Hồi</span>
                    </button>
                  </div>
                </div>

                {(showCommentLinkInput || commentAttachment.trim()) && (
                  <div className="flex items-center gap-1.5">
                    <div className="flex-1 relative">
                      <LinkIcon className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                      <input
                        type="url"
                        value={commentAttachment}
                        onChange={(e) => setCommentAttachment(e.target.value)}
                        placeholder="Link đính kèm (Figma / Doc / API)..."
                        className="w-full bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCommentAttachment('');
                        setShowCommentLinkInput(false);
                      }}
                      className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg cursor-pointer"
                      title="Ẩn ô nhập link"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </form>

              {isCommentSaved && (
                <div className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1.5">
                  <CheckCircle className="w-3.5 h-3.5" /> Đã gửi và đồng bộ phản hồi thành công!
                </div>
              )}
            </div>
          </div>

          {/* 6. Collapsible Activity Log (Identical to TaskDetailModal!) */}
          <div className="space-y-3 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-slate-200">
                <History className="w-4 h-4 text-[#1890FF] dark:text-[#40A9FF] shrink-0" />
                <span>Nhật Ký Cập Nhật:</span>
                <span className="text-[10px] font-semibold bg-indigo-50 dark:bg-indigo-950/80 text-indigo-600 dark:text-indigo-400 px-2 py-0.5 rounded-full border border-indigo-100 dark:border-indigo-800/80">
                  {activityLogsList.length} logs
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsHistoryOpen(!isHistoryOpen)}
                className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 font-medium flex items-center gap-1 transition cursor-pointer"
              >
                <span>{isHistoryOpen ? 'Thu gọn' : 'Xem lịch sử'}</span>
                {isHistoryOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {isHistoryOpen && (
              <div className="saho-modal-card border rounded-[12px] p-3.5 max-h-72 sm:max-h-80 overflow-y-auto custom-scrollbar space-y-2.5">
                {activityLogsList.length === 0 ? (
                  <div className="text-center py-4 text-slate-400 text-xs flex flex-col items-center gap-1">
                    <Activity className="w-5 h-5 text-slate-300 dark:text-slate-600" />
                    <span>Chưa có nhật ký hoạt động chi tiết nào.</span>
                  </div>
                ) : (
                  activityLogsList.map((log) => {
                    const badge = getActionBadge(log.actionType);
                    return (
                      <div
                        key={log.id}
                        className="bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 hover:border-indigo-200 dark:hover:border-indigo-800/80 rounded-xl p-2.5 text-xs space-y-1.5 shadow-2xs transition"
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold border ${badge.badgeClass}`}
                            >
                              {badge.icon}
                              {badge.label}
                            </span>
                            <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {log.authorName}
                            </span>
                            {log.authorAccount && (
                              <span className="text-[11px] text-slate-400 font-mono">
                                (@{log.authorAccount})
                              </span>
                            )}
                            {log.authorRole && (
                              <span className="text-[10px] px-1.5 py-0.2 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded font-medium">
                                {log.authorRole}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1 text-[11px] text-slate-400 font-mono shrink-0">
                            <Clock className="w-3 h-3 text-slate-400" />
                            <span>{formatDate(log.timestamp)}</span>
                          </div>
                        </div>

                        <p className="text-slate-600 dark:text-slate-300 text-xs leading-relaxed pl-1 border-l-2 border-slate-200 dark:border-slate-700">
                          {log.summary}
                        </p>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN: Sidebar (Creator, Request Status, Milestone, Assignee, Synced Task Effort/Progress/Dates) */}
        <div className="lg:col-span-5 xl:col-span-5 space-y-3 min-w-0 order-1 lg:order-2">
          {/* 1. Creator & Creation Date Info Banner (Identical to TaskDetailModal) */}
          <div className="bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-3 sm:p-3.5 text-xs text-slate-600 dark:text-slate-300">
            <div className="flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 flex items-center justify-center font-bold shrink-0">
                  <User className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-slate-400 dark:text-slate-400">Người tạo:</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {liveTicket.fromName} (@{liveTicket.fromAccount})
                    </span>
                  </div>
                  <div className="text-slate-500 dark:text-slate-400 font-mono text-[11px] flex items-center gap-1">
                    <Calendar className="w-3 h-3" />
                    {formatDate(liveTicket.createdAt)}
                  </div>
                </div>
              </div>

              <div className="shrink-0 flex items-center gap-2">
                {linkedTask?.weekNumber ? (
                  <span className="font-bold bg-indigo-50 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 px-2.5 py-1 rounded-xl border border-indigo-200/80 dark:border-indigo-800/80 text-xs">
                    Tuần {linkedTask.weekNumber} / {linkedTask.year || 2026}
                  </span>
                ) : (
                  <span className="font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
                    {liveTicket.fromRole} ➔ {liveTicket.toRole}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 2. Comprehensive Metadata Card (Identical container to TaskDetailModal) */}
          <div className="space-y-2.5 saho-modal-card p-3.5 sm:p-4 rounded-[12px] border text-xs">
            {/* Request-Specific: Status Control Card */}
            <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-slate-400 dark:text-slate-400 text-[11px] font-medium">
                  Trạng thái xử lý Request:
                </span>
                <span className="text-[10.5px] font-semibold text-slate-500 dark:text-slate-400">
                  Team {liveTicket.fromRole} ➔ Team {liveTicket.toRole}
                </span>
              </div>

              {canManageStatus ? (
                <Dropdown
                  options={statusOptions}
                  value={liveTicket.status}
                  onChange={(newStatus) => {
                    if (newStatus === liveTicket.status) return;
                    if (newStatus === 'Resolved') {
                      openResolveEditor();
                    } else {
                      updateTicket(liveTicket.id, { status: newStatus });
                    }
                  }}
                  size="sm"
                />
              ) : (
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  {getStatusBadge(liveTicket.status)}
                  <span className="text-[10.5px] text-slate-400">
                    Team {liveTicket.toRole} phụ trách cập nhật
                  </span>
                </div>
              )}
            </div>

            {/* Milestone Card (Identical to TaskDetailModal) */}
            <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0 space-y-1.5">
              <span className="text-slate-400 dark:text-slate-400 block text-[11px] font-medium">
                Cột mốc Milestone:
              </span>
              {linkedMilestone || liveTicket.relatedMilestoneTitle ? (
                <div className="flex items-start gap-1.5 text-indigo-700 dark:text-indigo-300 bg-indigo-50/80 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-800/60 px-2.5 py-1.5 rounded-lg">
                  <Flag className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 shrink-0 mt-0.5" />
                  <span className="font-semibold text-xs leading-snug break-words flex-1">
                    {linkedMilestone?.title || liveTicket.relatedMilestoneTitle}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 rounded-lg">
                  <FolderOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="font-medium text-xs">Ngoài Milestone</span>
                </div>
              )}

              {liveTicket.relatedTaskTitle && (
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 pt-0.5">
                  <Link2 className="w-3 h-3 text-indigo-500 shrink-0" />
                  <span className="truncate">Task liên quan: {liveTicket.relatedTaskTitle}</span>
                </div>
              )}
            </div>

            {/* Assignee Card (TaskDetailModal style + Request Team Assignment controls) */}
            <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400 dark:text-slate-400 text-[11px] font-medium">
                  Người tiếp nhận xử lý (Team {liveTicket.toRole}):
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                    liveTicket.assignedTo
                      ? 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                      : 'bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                  }`}
                >
                  {liveTicket.assignedTo ? 'Đã phân công' : 'Chờ tiếp nhận'}
                </span>
              </div>

              <div className="flex items-center gap-2.5">
                <UserAvatar
                  user={assigneeUser}
                  account={liveTicket.assignedTo}
                  name={assigneeUser?.name || liveTicket.assignedToName}
                  size="sm"
                  shape="circle"
                />
                <div className="min-w-0 flex-1">
                  <div
                    className={`font-bold text-xs leading-snug break-words ${
                      liveTicket.assignedTo
                        ? getUserRoleColorClass(assigneeRoleInTarget)
                        : 'text-slate-400 italic font-medium'
                    }`}
                  >
                    {assigneeUser?.name || liveTicket.assignedToName || liveTicket.assignedTo || 'Chưa phân công'}
                  </div>
                  {liveTicket.assignedTo && (
                    <div
                      className={`text-[11px] font-medium font-mono ${getUserRoleColorClass(
                        assigneeRoleInTarget
                      )}`}
                    >
                      @{liveTicket.assignedTo} • {assigneeRoleInTarget}
                    </div>
                  )}
                </div>
              </div>

              {/* Assignment Controls for Target Team */}
              {canAssign && (
                <div className="flex items-center gap-2 pt-1">
                  {!liveTicket.assignedTo && isTargetTeam && (
                    <button
                      type="button"
                      onClick={handleQuickAssignSelf}
                      className="px-2.5 py-1.5 bg-[#1890FF] hover:bg-[#40A9FF] text-white rounded-[8px] text-[11px] font-semibold shadow-2xs transition flex items-center gap-1 shrink-0 cursor-pointer active:scale-95"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Tôi nhận xử lý</span>
                    </button>
                  )}
                  <div className="flex-1 min-w-0">
                    <Dropdown
                      options={assigneeOptions}
                      value={liveTicket.assignedTo || ''}
                      onChange={(val) => assignTicket(liveTicket.id, val)}
                      placeholder="Chọn người phụ trách..."
                      searchable
                      size="sm"
                    />
                  </div>
                </div>
              )}

              {/* Synced Task Indicator Banner */}
              {(liveTicket.assignedTo || linkedTask) && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900/60 text-[11px] text-indigo-700 dark:text-indigo-300">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-indigo-500" />
                      <span className="truncate">
                        Đã đồng bộ Task{' '}
                        {linkedTaskCode && (
                          <strong className="font-mono">{linkedTaskCode}</strong>
                        )}{' '}
                        cho <strong>@{liveTicket.assignedTo || linkedTask?.assigneeAccount}</strong>
                      </span>
                    </div>
                    {linkedTask && onOpenTaskModal && (
                      <button
                        type="button"
                        onClick={() => onOpenTaskModal(linkedTask.id)}
                        className="text-[11px] font-bold text-[#1890FF] dark:text-sky-400 hover:underline shrink-0 cursor-pointer"
                      >
                        Mở Task
                      </button>
                    )}
                  </div>

                  {/* Notice + 1-click Move to Current Week if linked task is still stuck in a past week */}
                  {linkedTask &&
                    (liveTicket.status === 'Open' || liveTicket.status === 'In Progress') &&
                    ((linkedTask.year || selectedYear) < selectedYear ||
                      ((linkedTask.year || selectedYear) === selectedYear &&
                        (linkedTask.weekNumber || selectedWeek) < selectedWeek)) && (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-[11px] text-amber-800 dark:text-amber-300">
                        <span className="leading-snug">
                          Task đang ở <strong>Tuần {linkedTask.weekNumber}</strong> (chưa hiện ở Tuần {selectedWeek}).
                        </span>
                        {canAssign && (liveTicket.assignedTo || linkedTask.assigneeAccount) && (
                          <button
                            type="button"
                            onClick={() =>
                              assignTicket(
                                liveTicket.id,
                                liveTicket.assignedTo || linkedTask.assigneeAccount || ''
                              )
                            }
                            className="px-2 py-0.5 rounded bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[10.5px] font-semibold shrink-0 transition active:scale-95 cursor-pointer whitespace-nowrap"
                          >
                            Đưa sang Tuần {selectedWeek}
                          </button>
                        )}
                      </div>
                    )}
                </div>
              )}
            </div>

            {/* Collab Card (if synced task has collaborators — identical to TaskDetailModal) */}
            {linkedTask?.supporterAccounts && linkedTask.supporterAccounts.length > 0 && (
              <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-w-0">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-slate-400 dark:text-slate-400 text-[11px] font-medium flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-indigo-500" />
                    <span>Thành viên Collab ({linkedTask.supporterAccounts.length}):</span>
                  </span>
                  <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 font-mono">
                    Tổng task: {linkedTask.actualEffort || 0}h
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {linkedTask.supporterAccounts.map((supAcc) => {
                    const supUser = users.find(
                      (u) => u.account.toLowerCase() === supAcc.toLowerCase()
                    );
                    const supRoleInTask = supUser
                      ? getUserRoleInSpec(supUser, linkedTask.role)
                      : 'Member';
                    const supEffort = getMemberTaskEffort(linkedTask, supAcc);
                    return (
                      <div
                        key={supAcc}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-50 dark:bg-slate-800/80 border border-indigo-200/80 dark:border-indigo-800/80 rounded-xl"
                      >
                        <UserAvatar
                          user={supUser}
                          account={supAcc}
                          name={supUser?.name}
                          size="xs"
                          shape="circle"
                        />
                        <div className="min-w-0">
                          <span className={`font-bold text-xs ${getUserRoleColorClass(supRoleInTask)}`}>
                            {supUser?.name || supAcc}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 ml-1">
                            @{supAcc}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 px-1.5 py-0.2 rounded border border-indigo-200 dark:border-indigo-800">
                          {supEffort}h
                        </span>
                        <span className="px-1.5 py-0.2 rounded text-[9.5px] font-black bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                          Collab
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Effort & Completion Progress Row (Identical to TaskDetailModal!) */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80">
                <div className="flex items-center justify-between mb-1 gap-1">
                  <span className="text-slate-400 dark:text-slate-400 text-[11px] font-medium truncate">
                    {linkedTask?.weekNumber
                      ? `Effort Tuần ${linkedTask.weekNumber}:`
                      : 'Effort (Est):'}
                  </span>
                  {accumulatedEffort?.hasMultiWeekHistory && (
                    <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950 px-1.5 py-0.2 rounded border border-indigo-200 dark:border-indigo-800 shrink-0">
                      Tổng: {accumulatedEffort.totalEffort}h
                    </span>
                  )}
                </div>
                {linkedTask ? (
                  <div className="font-mono font-bold text-sm text-emerald-600 dark:text-emerald-400 flex items-baseline gap-1">
                    <span>{displayActualEffort}h</span>
                    <span className="text-slate-300 dark:text-slate-600 font-normal">/</span>
                    <span className="text-slate-500 dark:text-slate-400 text-xs font-semibold">
                      {displayEstimatedEffort}h (Est)
                    </span>
                  </div>
                ) : (
                  <div className="text-xs text-slate-400 italic font-medium pt-0.5">
                    Chờ phân công
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80">
                <span className="text-slate-400 dark:text-slate-400 block mb-1 text-[11px] font-medium">
                  Tiến độ hoàn thành:
                </span>
                <div className="flex items-center justify-between gap-1">
                  <span className="font-bold text-sm text-indigo-600 dark:text-indigo-400 font-mono">
                    {displayCompletionPct}%
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      displayTaskStatus === 'Done'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800'
                        : displayTaskStatus === 'In Progress'
                        ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950 dark:text-blue-300 dark:border-blue-800'
                        : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {displayTaskStatus}
                  </span>
                </div>
              </div>
            </div>

            {/* Completion Progress Bar (Identical to TaskDetailModal!) */}
            <div className="space-y-1.5 pt-0.5">
              <div className="w-full bg-slate-100 dark:bg-slate-800 h-2 rounded-full overflow-hidden border border-slate-200/80 dark:border-slate-700">
                <div
                  className={`h-full transition-all duration-300 ${
                    displayCompletionPct === 100
                      ? 'bg-emerald-500'
                      : displayCompletionPct > 0
                      ? 'bg-indigo-600 dark:bg-indigo-500'
                      : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                  style={{ width: `${displayCompletionPct}%` }}
                />
              </div>
            </div>

            {/* Start Date & End Date Row (Identical to TaskDetailModal!) */}
            <div className="grid grid-cols-2 gap-2.5 pt-0.5">
              <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80">
                <span className="text-slate-400 dark:text-slate-400 mb-1 text-[11px] font-medium flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-indigo-500" />
                  {linkedTask?.startDate ? 'Ngày bắt đầu:' : 'Ngày gửi Request:'}
                </span>
                <div className="font-mono font-bold text-xs text-indigo-700 dark:text-indigo-300">
                  {formatDateOnlyDisplay(linkedTask?.startDate || liveTicket.createdAt) || 'Chưa cập nhật'}
                </div>
              </div>

              <div className="bg-white dark:bg-slate-850 p-2.5 sm:p-3 rounded-xl border border-slate-200/80 dark:border-slate-700/80">
                <span className="text-slate-400 dark:text-slate-400 mb-1 text-[11px] font-medium flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-emerald-500" />
                  {isFullyDone ? 'Ngày hoàn thành:' : 'Hạn hoàn thành:'}
                </span>
                <div className="font-mono font-bold text-xs text-emerald-700 dark:text-emerald-300">
                  {formatDateOnlyDisplay(
                    linkedTask?.endDate || liveTicket.resolvedAt || liveTicket.closedAt
                  ) || (isFullyDone ? 'Hoàn thành' : 'Chưa đặt')}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

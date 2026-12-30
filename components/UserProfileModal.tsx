'use client';

import React, { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { useSyncModalUrl } from '../lib/sahoUrl';
import { calculateUserCumulativeEffortStats } from '../lib/taskEffortHelper';
import {
  User as UserIcon,
  Key,
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertCircle,
  Award,
  AlertTriangle,
  LogOut,
  Briefcase,
  Layers,
  Tag,
  ShieldCheck,
  Edit2,
  Save,
  Camera,
  Loader2,
  Trash2,
  MoreHorizontal,
  Mail,
  Phone,
  Send,
  Calendar,
  TrendingUp,
  Trophy,
  Clock,
  CreditCard,
  IdCard,
  Sparkles,
  Check,
  ArrowRight,
} from 'lucide-react';
import { Modal } from './common/Modal';
import { DatePicker } from './common/DatePicker';
import { UserAvatar } from './common/UserAvatar';
import { ActionMenu, type ActionMenuItem } from './common/ActionMenu';
import { SahoTooltip } from './common/SahoTooltip';
import { uploadImageToCatbox } from '../lib/imageUploadHelper';
import {
  buildNormalizedSpecRoles,
  getUserRoleInSpec,
  isUserDisabled,
  formatDateOnlyDisplay,
  normalizeOnboardDate,
  type Task,
  type WeeklyAwardSummary,
} from '../types/task';

interface UserProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetAccount?: string | null;
  onSwitchAccount?: (account: string | null) => void;
}

type ProfileTab = 'OVERVIEW' | 'PERSONAL' | 'JOB' | 'SECURITY';

interface TrendPoint {
  label: string;
  fullLabel: string;
  effort: number;
  isCurrent?: boolean;
  isTopEffort?: boolean;
  isLate?: boolean;
}

interface ArchivedWeekItem {
  weekNumber: number;
  year: number;
  archivedAt: string;
  award: WeeklyAwardSummary;
}

function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function parseSkillTokens(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(/[,;/|\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Figma-styled circular progress gauge for Overview -> Performance & Effort card.
 */
const EffortArcGauge: React.FC<{
  percent: number;
  primaryValue: string;
  subLabel: string;
}> = ({ percent, primaryValue, subLabel }) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const size = 112;
  const strokeWidth = 11;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="-rotate-90"
        aria-hidden="true"
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          className="stroke-[#EBF1F8] dark:stroke-slate-700/80"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="url(#sahoProfileGaugeGrad)"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          className="transition-all duration-500 ease-out"
        />
        <defs>
          <linearGradient id="sahoProfileGaugeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#1890FF" />
            <stop offset="100%" stopColor="#40A9FF" />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-tight">
        <span className="text-[20px] font-bold text-[#1890FF] tabular-nums tracking-tight">
          {primaryValue}
        </span>
        <span className="text-[10.5px] font-medium text-[#838899] dark:text-slate-400">
          {subLabel}
        </span>
      </div>
    </div>
  );
};

/**
 * Figma-styled smooth blue area line chart for real Weekly Effort trend.
 */
const WeeklyEffortTrendChart: React.FC<{ points: TrendPoint[] }> = ({ points }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="h-[150px] flex items-center justify-center text-[12px] text-[#838899] dark:text-slate-400">
        Chưa có dữ liệu Effort theo tuần.
      </div>
    );
  }

  const width = 520;
  const height = 160;
  const padLeft = 36;
  const padRight = 18;
  const padTop = 26;
  const padBottom = 26;
  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const maxRaw = Math.max(...points.map((p) => p.effort), 10);
  const yMax = Math.ceil(maxRaw / 5) * 5;
  const yTicks = [0, Math.round(yMax / 2), yMax];

  const coords = points.map((p, i) => {
    const x =
      points.length === 1
        ? padLeft + innerW / 2
        : padLeft + (i / (points.length - 1)) * innerW;
    const y = padTop + innerH - (p.effort / yMax) * innerH;
    return { x, y, point: p };
  });

  // Build smooth cubic Bezier path
  let linePath = `M ${coords[0].x} ${coords[0].y}`;
  for (let i = 1; i < coords.length; i++) {
    const prev = coords[i - 1];
    const curr = coords[i];
    const cpX = (prev.x + curr.x) / 2;
    linePath += ` C ${cpX} ${prev.y}, ${cpX} ${curr.y}, ${curr.x} ${curr.y}`;
  }

  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x} ${padTop + innerH} L ${coords[0].x} ${padTop + innerH} Z`
      : '';

  const activeIdx =
    hoveredIdx !== null ? hoveredIdx : coords.length > 1 ? Math.floor(coords.length - 1) : 0;
  const activeCoord = coords[activeIdx];

  return (
    <div className="relative w-full h-[160px] select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-full overflow-visible"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id="sahoTrendAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1890FF" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#1890FF" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Horizontal dashed grid lines */}
        {yTicks.map((tick) => {
          const y = padTop + innerH - (tick / yMax) * innerH;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                strokeDasharray="3 4"
                className="stroke-[#E8EDF4] dark:stroke-slate-700/80"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={y + 3.5}
                textAnchor="end"
                className="fill-[#9AA0AE] dark:fill-slate-400 text-[10px] font-medium"
              >
                {tick}h
              </text>
            </g>
          );
        })}

        {/* Area fill */}
        {areaPath && <path d={areaPath} fill="url(#sahoTrendAreaGrad)" />}

        {/* Smooth trend line */}
        {coords.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke="#1890FF"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Vertical guide for active point */}
        {activeCoord && (
          <line
            x1={activeCoord.x}
            y1={activeCoord.y}
            x2={activeCoord.x}
            y2={padTop + innerH}
            stroke="#1890FF"
            strokeOpacity="0.28"
            strokeDasharray="2 3"
            strokeWidth="1"
          />
        )}

        {/* Interactive dots & x labels */}
        {coords.map((c, idx) => {
          const isActive = idx === activeIdx;
          return (
            <g
              key={`${c.point.label}-${idx}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="cursor-pointer"
            >
              <rect
                x={c.x - 18}
                y={padTop}
                width={36}
                height={innerH + padBottom}
                fill="transparent"
              />
              <circle
                cx={c.x}
                cy={c.y}
                r={isActive ? 5 : 3.2}
                className={
                  c.point.isLate
                    ? 'fill-[#FF4D4F] stroke-white dark:stroke-slate-900'
                    : c.point.isTopEffort
                    ? 'fill-[#0AB185] stroke-white dark:stroke-slate-900'
                    : 'fill-[#1890FF] stroke-white dark:stroke-slate-900'
                }
                strokeWidth="2"
              />
              <text
                x={c.x}
                y={height - 6}
                textAnchor="middle"
                className={`text-[10px] ${
                  isActive
                    ? 'fill-[#1D202A] dark:fill-slate-100 font-semibold'
                    : 'fill-[#9AA0AE] dark:fill-slate-400 font-medium'
                }`}
              >
                {c.point.label}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Floating pill tooltip matching Figma dark pill */}
      {activeCoord && (
        <div
          className="pointer-events-none absolute px-2 py-0.5 rounded-[6px] bg-[#2C3545] dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-semibold shadow-sm whitespace-nowrap transition-all duration-150 -translate-x-1/2 -translate-y-full"
          style={{
            left: `${(activeCoord.x / width) * 100}%`,
            top: `${Math.max(10, ((activeCoord.y - 10) / height) * 100)}%`,
          }}
        >
          {activeCoord.point.fullLabel}: {activeCoord.point.effort}h
        </div>
      )}
    </div>
  );
};

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  isOpen,
  onClose,
  targetAccount,
  onSwitchAccount,
}) => {
  const {
    currentUser,
    users,
    tasks,
    roles,
    selectedWeek,
    selectedYear,
    weeklyAwards,
    weeklyArchives,
    getWeeklyAwardsForWeek,
    updateUser,
    changePassword,
    logout,
    confirmDialog,
    appVersion,
  } = useApp();

  const [activeTab, setActiveTab] = useState<ProfileTab>('OVERVIEW');

  // Keep expensive calculations paused when closed while staying active during the 220ms close animation
  const [isModalMountedOrClosing, setIsModalMountedOrClosing] = useState(isOpen);
  useEffect(() => {
    if (isOpen) {
      setIsModalMountedOrClosing(true);
      return;
    }
    const timer = setTimeout(() => setIsModalMountedOrClosing(false), 250);
    return () => clearTimeout(timer);
  }, [isOpen]);
  const isModalActive = isOpen || isModalMountedOrClosing;

  // Info editing states
  const [isEditingInfo, setIsEditingInfo] = useState(false);
  const [editName, setEditName] = useState('');
  const [editCccd, setEditCccd] = useState('');
  const [editBankAccount, setEditBankAccount] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editTelegramAccount, setEditTelegramAccount] = useState('');
  const [editTechnologies, setEditTechnologies] = useState('');
  const [editBirthDate, setEditBirthDate] = useState('');
  const [editOnboardDate, setEditOnboardDate] = useState('');
  const [editSpecializations, setEditSpecializations] = useState<string[]>(['BA']);

  // Change password states
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSavingInfo, setIsSavingInfo] = useState(false);
  const [isSavedPassword, setIsSavedPassword] = useState(false);

  // Avatar upload
  const avatarFileInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);

  // Determine whether viewing own profile or another team member's profile (`/profile/:account`)
  const isSelf =
    !targetAccount ||
    Boolean(
      currentUser?.account &&
        targetAccount.trim().toLowerCase() === currentUser.account.trim().toLowerCase()
    );
  const canViewPrivateInfo = isSelf || currentUser?.role === 'Admin';

  // Retrieve full user record from state/database
  const userRecord = useMemo(() => {
    if (isSelf) {
      return (
        users.find((u) => u.account.toLowerCase() === currentUser?.account?.toLowerCase()) ||
        currentUser
      );
    }
    const cleanTarget = (targetAccount || '').trim().toLowerCase();
    return users.find((u) => u.account.toLowerCase() === cleanTarget) || null;
  }, [isSelf, targetAccount, users, currentUser]);

  // Reset tabs/states whenever switching viewed profile
  useEffect(() => {
    setActiveTab('OVERVIEW');
    setIsEditingInfo(false);
    setErrorMsg('');
    setSuccessMsg('');
  }, [userRecord?.account, isOpen]);

  const checkDirtyAndConfirmClose = useCallback((): boolean => {
    let isDirty = false;
    if (isEditingInfo) {
      isDirty =
        editName.trim() !== (userRecord?.name || '') ||
        editCccd.trim() !== (userRecord?.cccd || '') ||
        editBankAccount.trim() !== (userRecord?.bankAccount || '') ||
        editEmail.trim() !== (userRecord?.email || '') ||
        editPhone.trim() !== (userRecord?.phone || '') ||
        editTelegramAccount.trim().replace(/^@+/, '') !== (userRecord?.telegramAccount || '') ||
        editTechnologies.trim() !== (userRecord?.technologies || '') ||
        editBirthDate.trim() !== (userRecord?.birthDate ? String(userRecord.birthDate) : '') ||
        (currentUser?.role === 'Admin' &&
          normalizeOnboardDate(editOnboardDate) !== normalizeOnboardDate(userRecord?.onboardDate));
    } else if (activeTab === 'SECURITY') {
      isDirty =
        currentPassword.trim() !== '' ||
        newPassword.trim() !== '' ||
        confirmPassword.trim() !== '';
    }

    if (isDirty) {
      confirmDialog({
        title: 'Thông tin chưa được lưu',
        message:
          'Bạn đang nhập dở thông tin cá nhân / mật khẩu. Bạn có chắc chắn muốn hủy và đóng không?',
        confirmText: 'Rời khỏi',
        cancelText: 'Tiếp tục sửa',
        type: 'warning',
        onConfirm: () => onClose(),
      });
      return false;
    }
    return true;
  }, [
    isEditingInfo,
    activeTab,
    editName,
    editCccd,
    editBankAccount,
    editEmail,
    editPhone,
    editTelegramAccount,
    editTechnologies,
    editBirthDate,
    editOnboardDate,
    currentUser?.role,
    userRecord,
    currentPassword,
    newPassword,
    confirmPassword,
    confirmDialog,
    onClose,
  ]);

  const handleRequestClose = useCallback(() => {
    if (checkDirtyAndConfirmClose()) {
      onClose();
    }
  }, [checkDirtyAndConfirmClose, onClose]);

  const profileModalUrl =
    isOpen && userRecord?.account
      ? `/profile/${encodeURIComponent(userRecord.account)}`
      : null;

  useSyncModalUrl(
    isOpen && Boolean(userRecord),
    profileModalUrl,
    onClose,
    userRecord ? `Hồ Sơ: ${userRecord.name || userRecord.account}` : 'Hồ Sơ Cá Nhân',
    (_fullUrl, parsed) => {
      if (parsed.modal?.kind === 'profile') {
        onSwitchAccount?.(parsed.modal.id || null);
        return true;
      }
      return false;
    }
  );

  const userEffortStats = useMemo(
    () =>
      isModalActive
        ? calculateUserCumulativeEffortStats({
            account: userRecord?.account,
            tasks,
            weeklyArchives,
            selectedWeek,
            selectedYear,
            getWeeklyAwardsForWeek,
          })
        : {
            totalEffortCumulative: 0,
            currentWeekEffort: 0,
            archivedWeeksEffort: 0,
            activeTasksCount: 0,
            completedTasksCount: 0,
            archivedWeeksCount: 0,
          },
    [
      isModalActive,
      userRecord?.account,
      tasks,
      weeklyArchives,
      selectedWeek,
      selectedYear,
      getWeeklyAwardsForWeek,
    ]
  );

  // Real weekly archive history for this user (sorted newest -> oldest)
  const userArchivedHistory = useMemo<ArchivedWeekItem[]>(() => {
    if (!isModalActive) return [];
    const accLower = (userRecord?.account || '').trim().toLowerCase();
    if (!accLower) return [];
    const list: ArchivedWeekItem[] = [];
    weeklyArchives.forEach((arch) => {
      const award = (arch.awards || []).find(
        (a) => a.account?.trim().toLowerCase() === accLower
      );
      if (award) {
        list.push({
          weekNumber: arch.weekNumber,
          year: arch.year,
          archivedAt: arch.archivedAt,
          award,
        });
      }
    });
    return list.sort((a, b) => {
      if (a.year !== b.year) return b.year - a.year;
      return b.weekNumber - a.weekNumber;
    });
  }, [isModalActive, weeklyArchives, userRecord?.account]);

  // Real weekly effort trend points (up to 7 latest archived weeks + current week)
  const trendPoints = useMemo<TrendPoint[]>(() => {
    if (!isModalActive) return [];
    const latestArchived = [...userArchivedHistory].slice(0, 7).reverse();
    const pts: TrendPoint[] = latestArchived.map((item) => ({
      label: `T${item.weekNumber}`,
      fullLabel: `Tuần ${item.weekNumber}/${item.year}`,
      effort: Math.round((Number(item.award.totalEffort) || 0) * 10) / 10,
      isTopEffort: Boolean(item.award.isTopEffort),
      isLate: Boolean(item.award.isLate),
    }));

    const hasCurrentArchived = latestArchived.some(
      (i) => i.weekNumber === selectedWeek && i.year === selectedYear
    );
    if (!hasCurrentArchived) {
      pts.push({
        label: `T${selectedWeek}`,
        fullLabel: `Tuần ${selectedWeek} (hiện tại)`,
        effort: Math.round((Number(userEffortStats.currentWeekEffort) || 0) * 10) / 10,
        isCurrent: true,
      });
    }
    return pts;
  }, [isModalActive, userArchivedHistory, selectedWeek, selectedYear, userEffortStats.currentWeekEffort]);

  // Real tasks belonging to this user (assignee or supporter)
  const userRelatedTasks = useMemo<Task[]>(() => {
    if (!isModalActive) return [];
    const accLower = (userRecord?.account || '').trim().toLowerCase();
    if (!accLower) return [];
    return tasks.filter((t) => {
      if (t.isParentTask) return false;
      const isPrimary = (t.assigneeAccount || '').trim().toLowerCase() === accLower;
      const isSupporter = (t.supporterAccounts || []).some(
        (s) => s.trim().toLowerCase() === accLower
      );
      return isPrimary || isSupporter;
    });
  }, [isModalActive, tasks, userRecord?.account]);

  // Real "Needs attention" items
  const attentionItems = useMemo(() => {
    if (!isModalActive) return [];
    const items: { id: string; text: string; tone: 'warning' | 'danger' | 'info' }[] = [];
    const todayStr = new Date().toISOString().slice(0, 10);

    const isWeekFinalized = weeklyArchives.some(
      (a) => a.weekNumber === selectedWeek && a.year === selectedYear
    );
    const currentAward = weeklyAwards.find(
      (w) => w.account?.toLowerCase() === userRecord?.account?.toLowerCase()
    );
    if (isWeekFinalized && currentAward?.isLate) {
      items.push({
        id: 'late-report',
        text: currentAward.penaltyReason || `Có báo cáo nộp sau 22:00 Chủ Nhật (Tuần ${selectedWeek}).`,
        tone: 'danger',
      });
    }

    const overdueTasks = userRelatedTasks.filter(
      (t) =>
        t.status !== 'Done' &&
        (t.completionPercentage || 0) < 100 &&
        Boolean(t.endDate) &&
        String(t.endDate).slice(0, 10) < todayStr
    );
    if (overdueTasks.length > 0) {
      items.push({
        id: 'overdue-tasks',
        text: `${overdueTasks.length} task đã quá hạn deadline (${overdueTasks[0].code || overdueTasks[0].title}).`,
        tone: 'warning',
      });
    }

    const pendingClaims = userRelatedTasks.filter(
      (t) =>
        t.assignmentRequestStatus === 'PENDING' &&
        (t.assignmentRequestedBy || '').trim().toLowerCase() ===
          (userRecord?.account || '').trim().toLowerCase()
    );
    if (pendingClaims.length > 0) {
      items.push({
        id: 'pending-claims',
        text: `${pendingClaims.length} yêu cầu nhận task đang chờ Leader duyệt.`,
        tone: 'info',
      });
    }

    return items;
  }, [isModalActive, weeklyArchives, selectedWeek, selectedYear, weeklyAwards, userRecord?.account, userRelatedTasks]);

  // Real recent activity list
  const recentActivityTasks = useMemo(() => {
    return [...userRelatedTasks]
      .sort((a, b) => {
        const ta = new Date(a.updatedAt || a.lastSubmittedAt || a.createdAt || 0).getTime();
        const tb = new Date(b.updatedAt || b.lastSubmittedAt || b.createdAt || 0).getTime();
        return tb - ta;
      })
      .slice(0, 4);
  }, [userRelatedTasks]);

  // Real achievement / weekly report summary
  const jobSummaryStats = useMemo(() => {
    const totalWeeks = userArchivedHistory.length;
    const lateWeeks = userArchivedHistory.filter((i) => i.award.isLate).length;
    const onTimeWeeks = Math.max(0, totalWeeks - lateWeeks);
    const topWeeks = userArchivedHistory.filter((i) => i.award.isTopEffort).length;
    return { totalWeeks, onTimeWeeks, topWeeks, lateWeeks };
  }, [userArchivedHistory]);

  if (!currentUser || !userRecord) return null;

  const {
    activeTasksCount,
    completedTasksCount,
    currentWeekEffort,
    totalEffortCumulative,
    archivedWeeksCount,
  } = userEffortStats;

  const totalTasksCount = activeTasksCount + completedTasksCount;
  const completionRate =
    totalTasksCount > 0 ? Math.round((completedTasksCount / totalTasksCount) * 100) : 0;

  const isWeekFinalized = weeklyArchives.some(
    (a) => a.weekNumber === selectedWeek && a.year === selectedYear
  );
  const userAward = weeklyAwards.find(
    (w) => w.account?.toLowerCase() === userRecord.account?.toLowerCase()
  );
  const isTopEffort = isWeekFinalized && (userAward?.isTopEffort || false);
  const isLate = isWeekFinalized && (userAward?.isLate || false);
  const disabledAccount = isUserDisabled(userRecord);

  const skillTokens = parseSkillTokens(userRecord.technologies);
  const userSpecs =
    userRecord.specializations && userRecord.specializations.length > 0
      ? userRecord.specializations
      : ['BA'];

  const subtitleText = userSpecs
    .map((spec) => {
      const matched = roles.find((r) => r.code === spec);
      return matched?.name && matched.name.trim().toLowerCase() !== spec.trim().toLowerCase()
        ? matched.name
        : spec;
    })
    .join(' · ');

  const startEditInfo = () => {
    setEditName(userRecord.name || '');
    setEditCccd(userRecord.cccd || '');
    setEditBankAccount(userRecord.bankAccount || '');
    setEditEmail(userRecord.email || '');
    setEditPhone(userRecord.phone || '');
    setEditTelegramAccount(userRecord.telegramAccount || '');
    setEditTechnologies(userRecord.technologies || '');
    setEditBirthDate(userRecord.birthDate ? String(userRecord.birthDate) : '');
    setEditOnboardDate(normalizeOnboardDate(userRecord.onboardDate));
    setEditSpecializations(userSpecs);
    setActiveTab('PERSONAL');
    setIsEditingInfo(true);
    setErrorMsg('');
    setSuccessMsg('');
  };

  const handleSaveProfileInfo = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editName.trim()) {
      setErrorMsg('Vui lòng nhập Họ & Tên.');
      return;
    }

    setErrorMsg('');
    setSuccessMsg('');
    setIsSavingInfo(true);

    setTimeout(() => {
      const cleanTelegramAcc = editTelegramAccount
        .trim()
        .replace(/^https?:\/\/(t\.me|telegram\.me)\//i, '')
        .replace(/^@+/, '')
        .replace(/\s+/g, '');

      const { specializationRoles: nextSpecRoles, role: nextRole } = buildNormalizedSpecRoles(
        userRecord,
        editSpecializations
      );

      updateUser(userRecord.id, {
        name: editName.trim(),
        cccd: editCccd.trim(),
        bankAccount: editBankAccount.trim(),
        email: editEmail.trim(),
        phone: editPhone.trim(),
        telegramAccount: cleanTelegramAcc,
        technologies: editTechnologies.trim(),
        birthDate: editBirthDate.trim(),
        ...(currentUser?.role === 'Admin'
          ? { onboardDate: normalizeOnboardDate(editOnboardDate) }
          : {}),
        specializations: editSpecializations,
        specializationRoles: nextSpecRoles,
        role: nextRole,
      });

      setIsSavingInfo(false);
      setIsEditingInfo(false);
      setSuccessMsg('Cập nhật thông tin cá nhân thành công!');
      setTimeout(() => setSuccessMsg(''), 4000);
    }, 300);
  };

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setErrorMsg('Vui lòng chọn file hình ảnh hợp lệ (PNG, JPG, WebP, GIF).');
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setErrorMsg('Dung lượng ảnh đại diện tối đa là 10MB.');
      return;
    }

    setIsUploadingAvatar(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      const result = await uploadImageToCatbox(file);
      updateUser(userRecord.id, { avatarUrl: result.url });
      setSuccessMsg('Cập nhật ảnh đại diện thành công!');
      setTimeout(() => setSuccessMsg(''), 4000);
    } catch (err: any) {
      console.error('Failed to upload avatar:', err);
      setErrorMsg(err?.message || 'Không thể tải ảnh đại diện lên. Vui lòng thử lại!');
    } finally {
      setIsUploadingAvatar(false);
      if (avatarFileInputRef.current) {
        avatarFileInputRef.current.value = '';
      }
    }
  };

  const handleRemoveAvatar = () => {
    updateUser(userRecord.id, { avatarUrl: '' });
    setSuccessMsg('Đã gỡ ảnh đại diện.');
    setTimeout(() => setSuccessMsg(''), 3000);
  };

  const handleChangePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSuccessMsg('');

    if (currentUser.password && !currentPassword.trim()) {
      setErrorMsg('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }

    if (!newPassword || newPassword.length < 4) {
      setErrorMsg('Mật khẩu mới phải có tối thiểu 4 ký tự.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMsg('Xác nhận mật khẩu mới không trùng khớp.');
      return;
    }

    if (currentUser.password && currentPassword === newPassword) {
      setErrorMsg('Mật khẩu mới không được trùng với mật khẩu hiện tại.');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await changePassword(currentUser.id, currentPassword, newPassword);
      if (res.success) {
        setIsSavedPassword(true);
        setSuccessMsg('Đổi mật khẩu thành công! Mật khẩu mới đã được mã hoá an toàn.');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setTimeout(() => {
          setIsSavedPassword(false);
          setSuccessMsg('');
        }, 4000);
      } else {
        setErrorMsg(res.error || 'Đổi mật khẩu không thành công.');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Có lỗi xảy ra khi cập nhật mật khẩu.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const getRoleBadgeClasses = (role: string) => {
    switch (role) {
      case 'Admin':
        return 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800';
      case 'Leader':
        return 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800';
      case 'Advisor':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800';
      default:
        return 'bg-[#E6F7FF] text-[#1890FF] border-[#BAE0FF] dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800';
    }
  };

  const heroMenuItems: ActionMenuItem[] = isSelf
    ? [
        {
          key: 'edit-profile',
          label: 'Chỉnh sửa hồ sơ',
          icon: <Edit2 className="w-3.5 h-3.5" />,
          onClick: startEditInfo,
        },
        {
          key: 'change-password',
          label: 'Đổi mật khẩu',
          icon: <Key className="w-3.5 h-3.5" />,
          onClick: () => {
            setIsEditingInfo(false);
            setActiveTab('SECURITY');
          },
        },
        {
          key: 'logout',
          label: 'Đăng xuất',
          icon: <LogOut className="w-3.5 h-3.5" />,
          danger: true,
          dividerBefore: true,
          onClick: () => {
            if (checkDirtyAndConfirmClose()) {
              onClose();
              setTimeout(() => logout(), 200);
            }
          },
        },
      ]
    : [];

  const tabItems: { id: ProfileTab; label: string }[] = [
    { id: 'OVERVIEW', label: 'Tổng quan' },
    { id: 'PERSONAL', label: 'Cá nhân' },
    { id: 'JOB', label: 'Công việc & Thành tích' },
    ...(isSelf ? [{ id: 'SECURITY' as ProfileTab, label: 'Bảo mật' }] : []),
  ];

  const inputBaseClass =
    'w-full h-[38px] bg-[#F8FAFC] dark:bg-slate-800/80 border border-[#E2E8F0] dark:border-slate-700 rounded-[10px] px-3 text-[13px] text-[#1D202A] dark:text-slate-100 focus:outline-none focus:border-[#1890FF] focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-[#1890FF]/15 transition';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      onRequestClose={checkDirtyAndConfirmClose}
      size="5xl"
      icon={<UserIcon className="w-4 h-4 text-[#1890FF]" />}
      title={
        <div className="flex items-center gap-1.5 text-[13.5px] min-w-0">
          <span className="text-[#838899] dark:text-slate-400 font-medium hidden sm:inline">
            Hồ sơ nhân viên
          </span>
          <span className="text-[#CBD5E1] dark:text-slate-600 hidden sm:inline">/</span>
          <span className="text-[#1D202A] dark:text-slate-100 font-semibold truncate">
            {userRecord.name}
          </span>
        </div>
      }
      bodyClassName="bg-[#F6F8FB] dark:bg-[#141414] space-y-4 p-4 sm:p-5"
      footer={
        <div className="flex items-center justify-between gap-2">
          <div>
            {isSelf && (
              <button
                type="button"
                onClick={() => {
                  if (checkDirtyAndConfirmClose()) {
                    onClose();
                    setTimeout(() => logout(), 200);
                  }
                }}
                className="px-3.5 h-[36px] text-[#FF4D4F] hover:bg-red-50 dark:hover:bg-red-950/40 border border-red-200/80 dark:border-red-900/60 rounded-[8px] text-xs font-semibold transition flex items-center gap-1.5 active:scale-95 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Đăng xuất
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono">
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-200/60 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-sans font-medium text-[10.5px]">
              <Tag className="w-3 h-3 text-[#1890FF]" />
              v{appVersion || '3.0.4'}
            </span>
            <button
              type="button"
              onClick={handleRequestClose}
              className="saho-modal-btn-secondary"
            >
              Đóng
            </button>
          </div>
        </div>
      }
    >
      {/* FIGMA HERO BANNER CARD */}
      <div className="rounded-[16px] border border-[#E1ECF7] dark:border-slate-700/80 bg-gradient-to-r from-[#EBF5FF] via-[#F7FBFF] to-[#F3FAFF] dark:from-[#1B2638] dark:via-[#1E2430] dark:to-[#18222F] p-4 sm:p-5 shadow-[0_1px_4px_rgba(24,144,255,0.06)]">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5">
          {/* Portrait Avatar */}
          <div className="relative shrink-0 self-start group/avatar">
            <input
              type="file"
              ref={avatarFileInputRef}
              accept="image/*"
              className="hidden"
              onChange={handleAvatarFileChange}
            />
            <div
              className={`relative w-[84px] h-[84px] sm:w-[96px] sm:h-[96px] rounded-[16px] overflow-hidden ring-2 ring-white dark:ring-slate-700 shadow-sm bg-white dark:bg-slate-800 flex items-center justify-center ${
                isSelf ? 'cursor-pointer' : ''
              }`}
              onClick={isSelf ? () => avatarFileInputRef.current?.click() : undefined}
              title={isSelf ? 'Bấm để thay đổi ảnh đại diện' : userRecord.name}
            >
              <UserAvatar
                user={userRecord}
                size="xl"
                className="!w-full !h-full !rounded-[16px]"
                isOnline={!disabledAccount && Boolean(userRecord.password && userRecord.password.trim() !== '')}
              />
              {isSelf && (
                <div className="absolute inset-0 bg-slate-950/60 opacity-0 group-hover/avatar:opacity-100 transition-opacity flex flex-col items-center justify-center text-white z-10">
                  <Camera className="w-5 h-5 mb-0.5 text-sky-300" />
                  <span className="text-[10px] font-semibold">Đổi ảnh</span>
                </div>
              )}
              {isSelf && isUploadingAvatar && (
                <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center text-white z-20">
                  <Loader2 className="w-5 h-5 animate-spin text-sky-400 mb-0.5" />
                  <span className="text-[9px] font-semibold">Đang tải...</span>
                </div>
              )}
            </div>
            {isSelf && userRecord.avatarUrl && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRemoveAvatar();
                }}
                className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center opacity-0 group-hover/avatar:opacity-100 transition shadow-md cursor-pointer active:scale-90 z-30"
                title="Gỡ ảnh đại diện"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Right side: Name + Actions + Metadata Row */}
          <div className="flex-1 min-w-0 flex flex-col gap-3.5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="text-[20px] sm:text-[22px] font-bold text-[#1D202A] dark:text-white leading-tight truncate">
                    {userRecord.name}
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                      disabledAccount
                        ? 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                        : 'bg-[#E6FCF5] text-[#088E6A] border-[#96F2D7] dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        disabledAccount ? 'bg-slate-400' : 'bg-[#0AB185]'
                      }`}
                    />
                    {disabledAccount ? 'Đã khóa' : 'Đang hoạt động'}
                  </span>
                </div>
                <p className="text-[13px] text-[#5B6070] dark:text-slate-300 mt-0.5 truncate">
                  {subtitleText}
                </p>
              </div>

              {isSelf && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={startEditInfo}
                    className="h-[34px] px-3.5 rounded-[9px] bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition cursor-pointer active:scale-95"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>Chỉnh sửa hồ sơ</span>
                  </button>
                  <ActionMenu
                    items={heroMenuItems}
                    ariaLabel="Thao tác khác"
                    triggerIcon={<MoreHorizontal className="w-4 h-4" />}
                    buttonClassName="w-[34px] h-[34px] rounded-[9px] bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF] hover:text-[#1890FF] flex items-center justify-center transition cursor-pointer"
                  />
                </div>
              )}
            </div>

            {/* Metadata Row (only real Saho Task fields!) */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-2 border-t border-[#DCE8F5]/80 dark:border-slate-700/70">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#838899] dark:text-slate-400">
                  Mã nhân viên
                </div>
                <div className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono truncate">
                  @{userRecord.account}
                </div>
              </div>

              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#838899] dark:text-slate-400">
                  Vai trò
                </div>
                <div className="mt-0.5">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${getRoleBadgeClasses(
                      userRecord.role
                    )}`}
                  >
                    {userRecord.role === 'Admin' ? (
                      <ShieldCheck className="w-3 h-3" />
                    ) : userRecord.role === 'Leader' || userRecord.role === 'Advisor' ? (
                      <Award className="w-3 h-3" />
                    ) : (
                      <Briefcase className="w-3 h-3" />
                    )}
                    {userRecord.role}
                  </span>
                </div>
              </div>

              {userRecord.email && (
                <div className="min-w-0 col-span-2 sm:col-span-1">
                  <div className="text-[11px] font-medium text-[#838899] dark:text-slate-400">
                    Email
                  </div>
                  <a
                    href={`mailto:${userRecord.email}`}
                    className="text-[13px] font-medium text-[#1890FF] hover:underline truncate block"
                    title={userRecord.email}
                  >
                    {userRecord.email}
                  </a>
                </div>
              )}

              {canViewPrivateInfo && userRecord.phone && (
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[#838899] dark:text-slate-400">
                    Số điện thoại
                  </div>
                  <div className="text-[13px] font-semibold text-[#1890FF] font-mono truncate">
                    {userRecord.phone}
                  </div>
                </div>
              )}

              {(() => {
                const effOnboard = normalizeOnboardDate(userRecord.onboardDate);
                if (!effOnboard) return null;
                return (
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-[#838899] dark:text-slate-400">
                      Ngày onboard
                    </div>
                    <div className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono tabular-nums">
                      {formatDateOnlyDisplay(effOnboard)}
                    </div>
                  </div>
                );
              })()}

              {userRecord.telegramAccount && (
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[#838899] dark:text-slate-400">
                    Telegram
                  </div>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[13px] font-semibold text-[#1890FF] font-mono truncate">
                      @{userRecord.telegramAccount.replace(/^@+/, '')}
                    </span>
                    {userRecord.telegramUserId && (
                      <SahoTooltip content="Đã liên kết nhận thông báo Telegram" placement="top">
                        <span className="w-4 h-4 rounded-full bg-[#E6FCF5] text-[#0AB185] flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5" strokeWidth={3} />
                        </span>
                      </SahoTooltip>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Feedback banners */}
      {errorMsg && (
        <div className="px-3.5 py-2.5 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-[12px] text-[12.5px] text-red-600 dark:text-red-300 font-medium flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {successMsg && (
        <div className="px-3.5 py-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 rounded-[12px] text-[12.5px] text-emerald-700 dark:text-emerald-300 font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* FIGMA UNDERLINE TAB BAR */}
      <div className="flex items-center gap-6 border-b border-[#E8E9EF] dark:border-slate-800 px-1 overflow-x-auto no-scrollbar">
        {tabItems.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveTab(tab.id);
                if (tab.id !== 'PERSONAL') setIsEditingInfo(false);
                setErrorMsg('');
                setSuccessMsg('');
              }}
              className={`relative pb-2.5 text-[13.5px] whitespace-nowrap transition cursor-pointer ${
                active
                  ? 'text-[#1890FF] font-semibold'
                  : 'text-[#5B6070] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200 font-medium'
              }`}
            >
              {tab.label}
              {active && (
                <span className="absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full bg-[#1890FF]" />
              )}
            </button>
          );
        })}
      </div>

      {/* TAB 1: OVERVIEW (Figma Layout adapted to REAL Saho Task data) */}
      {activeTab === 'OVERVIEW' && (
        <div className="space-y-4">
          {/* Row 1: Performance & Effort Gauge (4 cols) + Weekly Effort Trend Chart (8 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                  Hiệu suất &amp; Effort
                </h3>
                <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#1890FF] bg-[#E6F7FF] dark:bg-sky-950/50 px-2.5 py-0.5 rounded-full">
                  Tuần {selectedWeek}
                </span>
              </div>

              <div className="flex items-center gap-5">
                <EffortArcGauge
                  percent={totalTasksCount > 0 ? completionRate : Math.min(100, currentWeekEffort * 5)}
                  primaryValue={`${completionRate}%`}
                  subLabel="hoàn thành"
                />

                <div className="flex-1 min-w-0 space-y-2.5 text-[12.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[#5B6070] dark:text-slate-300">
                      <span className="w-2 h-2 rounded-full bg-[#1890FF] shrink-0" />
                      Effort lũy kế
                    </span>
                    <span className="font-bold text-[#1D202A] dark:text-slate-100 font-mono tabular-nums">
                      {totalEffortCumulative}h
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[#5B6070] dark:text-slate-300">
                      <span className="w-2 h-2 rounded-full bg-[#FAAD14] shrink-0" />
                      Effort tuần {selectedWeek}
                    </span>
                    <span className="font-bold text-[#1D202A] dark:text-slate-100 font-mono tabular-nums">
                      {currentWeekEffort}h
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-[#5B6070] dark:text-slate-300">
                      <span className="w-2 h-2 rounded-full bg-[#0AB185] shrink-0" />
                      Đã xong / Đang làm
                    </span>
                    <span className="font-bold text-[#1D202A] dark:text-slate-100 font-mono tabular-nums">
                      {completedTasksCount} / {activeTasksCount}
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-[#F1F5F9] dark:border-slate-800 flex items-center justify-between text-[12px]">
                {isTopEffort ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#0AB185]">
                    <Trophy className="w-3.5 h-3.5" />
                    Top Effort tuần {selectedWeek}
                  </span>
                ) : isLate ? (
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#FF4D4F]">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Có báo cáo nộp muộn tuần {selectedWeek}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#5B6070] dark:text-slate-400">
                    <Sparkles className="w-3.5 h-3.5 text-[#1890FF]" />
                    Tổng hợp từ {archivedWeeksCount} tuần đã chốt
                  </span>
                )}
              </div>
            </div>

            <div className="lg:col-span-7 rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                    Xu hướng Effort theo tuần
                  </h3>
                  <TrendingUp className="w-4 h-4 text-[#1890FF]" />
                </div>
                <span className="text-[11.5px] font-medium text-[#1890FF]">
                  {trendPoints.length > 0
                    ? `${trendPoints[0].label} – ${trendPoints[trendPoints.length - 1].label} · ${selectedYear}`
                    : `${selectedYear}`}
                </span>
              </div>
              <WeeklyEffortTrendChart points={trendPoints} />
            </div>
          </div>

          {/* Row 2: Needs attention + Recent activity */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-5 rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                  Cần chú ý
                </h3>
                <span className="text-[11px] font-semibold text-[#838899] dark:text-slate-400">
                  {attentionItems.length} mục
                </span>
              </div>

              {attentionItems.length === 0 ? (
                <div className="flex items-center gap-2 text-[12.5px] text-[#088E6A] dark:text-emerald-300 bg-[#E6FCF5] dark:bg-emerald-950/40 border border-[#96F2D7] dark:border-emerald-800 rounded-[10px] px-3 py-2.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Không có mục nào cần chú ý lúc này.</span>
                </div>
              ) : (
                <div className="space-y-2">
                  {attentionItems.map((item) => (
                    <div
                      key={item.id}
                      className={`text-[12.5px] font-medium px-3 py-2 rounded-[10px] border flex items-start gap-2 ${
                        item.tone === 'danger'
                          ? 'text-[#CF1322] dark:text-red-300 bg-[#FFF1F0] dark:bg-red-950/40 border-[#FFA39E] dark:border-red-900/60'
                          : item.tone === 'warning'
                          ? 'text-[#D46B08] dark:text-amber-300 bg-[#FFF7E6] dark:bg-amber-950/40 border-[#FFD591] dark:border-amber-900/60'
                          : 'text-[#096DD9] dark:text-sky-300 bg-[#E6F7FF] dark:bg-sky-950/40 border-[#91CAFF] dark:border-sky-900/60'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>{item.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-7 rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                  Hoạt động gần đây
                </h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('JOB')}
                  className="text-[12px] font-medium text-[#1890FF] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  Xem lịch sử
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>

              {recentActivityTasks.length === 0 ? (
                <div className="text-[12.5px] text-[#838899] dark:text-slate-400 py-3">
                  Chưa có hoạt động task nào được ghi nhận.
                </div>
              ) : (
                <div className="divide-y divide-[#F1F5F9] dark:divide-slate-800">
                  {recentActivityTasks.map((t) => (
                    <div
                      key={t.id}
                      className="py-2 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-[12.5px]"
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            t.status === 'Done' || (t.completionPercentage || 0) >= 100
                              ? 'bg-[#0AB185]'
                              : 'bg-[#1890FF]'
                          }`}
                        />
                        <span className="text-[#1D202A] dark:text-slate-200 font-medium truncate">
                          {t.code ? `${t.code} · ` : ''}
                          {t.title}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-[11px] font-semibold text-[#5B6070] dark:text-slate-400 tabular-nums">
                          {t.completionPercentage || 0}%
                        </span>
                        <span className="text-[11.5px] text-[#838899] dark:text-slate-400 font-mono tabular-nums">
                          {formatShortDate(t.updatedAt || t.lastSubmittedAt || t.createdAt)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: PERSONAL (Figma 2-column Personal Info + Edit Form) */}
      {activeTab === 'PERSONAL' && !isEditingInfo && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Personal Information Card */}
            <div className="rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                  Thông tin cá nhân
                </h3>
                {isSelf && (
                  <button
                    type="button"
                    onClick={startEditInfo}
                    className="text-[12px] font-medium text-[#1890FF] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Edit2 className="w-3 h-3" />
                    Chỉnh sửa
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5">
                    Họ và tên
                  </div>
                  <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                    {userRecord.name}
                  </div>
                </div>

                <div>
                  <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5">
                    Mã nhân viên
                  </div>
                  <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono">
                    @{userRecord.account}
                  </div>
                </div>

                {userRecord.birthDate && (
                  <div>
                    <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3" /> Năm sinh
                    </div>
                    <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                      {userRecord.birthDate}
                    </div>
                  </div>
                )}

                {(() => {
                  const effOnboard = normalizeOnboardDate(userRecord.onboardDate);
                  if (!effOnboard) return null;
                  return (
                    <div>
                      <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3" /> Ngày onboard
                      </div>
                      <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono tabular-nums">
                        {formatDateOnlyDisplay(effOnboard)}
                      </div>
                    </div>
                  );
                })()}

                {userRecord.email && (
                  <div className="min-w-0">
                    <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                      <Mail className="w-3 h-3" /> Email
                    </div>
                    <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                      {userRecord.email}
                    </div>
                  </div>
                )}

                {canViewPrivateInfo && userRecord.phone && (
                  <div>
                    <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                      <Phone className="w-3 h-3" /> Số điện thoại
                    </div>
                    <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono">
                      {userRecord.phone}
                    </div>
                  </div>
                )}

                {userRecord.telegramAccount && (
                  <div>
                    <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                      <Send className="w-3 h-3 text-[#1890FF]" /> Telegram
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13.5px] font-semibold text-[#1890FF] font-mono">
                        @{userRecord.telegramAccount.replace(/^@+/, '')}
                      </span>
                      {userRecord.telegramUserId && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#E6FCF5] text-[#088E6A] font-semibold border border-[#96F2D7]">
                          Đã gắn ID
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Specializations & Skills Card */}
            <div className="rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-4">
              <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                Vị trí chuyên môn &amp; Kỹ năng
              </h3>

              <div className="space-y-1.5">
                <div className="text-[11.5px] text-[#838899] dark:text-slate-400">
                  Team / Chuyên môn
                </div>
                <div className="flex flex-wrap gap-2">
                  {userSpecs.map((spec) => {
                    const matched = roles.find((r) => r.code === spec);
                    const specRole = getUserRoleInSpec(userRecord, spec);
                    return (
                      <span
                        key={spec}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[9px] bg-[#F0F7FF] dark:bg-sky-950/40 border border-[#BAE0FF] dark:border-sky-800/70 text-[12px] font-semibold text-[#096DD9] dark:text-sky-300"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        <span>
                          {spec}
                          {matched?.name && matched.name.trim().toLowerCase() !== spec.trim().toLowerCase()
                            ? ` (${matched.name})`
                            : ''}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 font-medium">
                          {specRole}
                        </span>
                      </span>
                    );
                  })}
                </div>
              </div>

              {skillTokens.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-[#F1F5F9] dark:border-slate-800">
                  <div className="text-[11.5px] text-[#838899] dark:text-slate-400">
                    Công nghệ &amp; Kỹ năng thế mạnh
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {skillTokens.map((sk) => (
                      <span
                        key={sk}
                        className="px-2.5 py-1 rounded-full bg-[#F8FAFC] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-[12px] font-medium text-[#1D202A] dark:text-slate-200"
                      >
                        {sk}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Private ID & Bank Card (only when canViewPrivateInfo and at least one field exists) */}
          {canViewPrivateInfo && (userRecord.cccd || userRecord.bankAccount) && (
            <div className="rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-3">
              <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                Định danh &amp; Thanh toán
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {userRecord.cccd && (
                  <div>
                    <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                      <IdCard className="w-3.5 h-3.5" /> Số căn cước (CCCD)
                    </div>
                    <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono">
                      {userRecord.cccd}
                    </div>
                  </div>
                )}
                {userRecord.bankAccount && (
                  <div>
                    <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                      <CreditCard className="w-3.5 h-3.5" /> Tài khoản ngân hàng thụ hưởng
                    </div>
                    <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono">
                      {userRecord.bankAccount}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* EDIT PROFILE FORM (inside Personal tab) */}
      {activeTab === 'PERSONAL' && isEditingInfo && (
        <form
          onSubmit={handleSaveProfileInfo}
          className="rounded-[16px] bg-white dark:bg-slate-900 border border-[#BAE0FF] dark:border-sky-800/70 p-4 sm:p-5 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between pb-3 border-b border-[#F1F5F9] dark:border-slate-800">
            <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100 flex items-center gap-2">
              <Edit2 className="w-4 h-4 text-[#1890FF]" />
              Chỉnh sửa thông tin cá nhân
            </h3>
            <span className="text-[11.5px] text-[#838899] font-mono">@{userRecord.account}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                Họ &amp; Tên nhân viên <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className={inputBaseClass}
                required
              />
            </div>

            <div>
              <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                Số căn cước (CCCD)
              </label>
              <input
                type="text"
                value={editCccd}
                onChange={(e) => setEditCccd(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>

            <div>
              <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                Năm sinh
              </label>
              <input
                type="text"
                value={editBirthDate}
                onChange={(e) => setEditBirthDate(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>

            {currentUser?.role === 'Admin' && (
              <div>
                <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                  Ngày onboard
                </label>
                <DatePicker
                  value={editOnboardDate}
                  onChange={setEditOnboardDate}
                  placeholder="Chọn ngày onboard..."
                  size="lg"
                  buttonClassName="h-[38px] text-[13px]"
                />
              </div>
            )}

            <div>
              <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                Số điện thoại
              </label>
              <input
                type="text"
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>

            <div>
              <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                Gmail / Email
              </label>
              <input
                type="email"
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                className={inputBaseClass}
              />
            </div>

            <div>
              <label className="text-[11.5px] font-semibold text-[#1890FF] block mb-1">
                Account Telegram
              </label>
              <input
                type="text"
                value={editTelegramAccount}
                onChange={(e) => setEditTelegramAccount(e.target.value)}
                placeholder="VD: @lichbich"
                className={`${inputBaseClass} font-mono`}
              />
            </div>

            <div className="sm:col-span-2 space-y-1.5 pt-2 border-t border-[#F1F5F9] dark:border-slate-800">
              <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block">
                Vị trí chuyên môn kiêm nhiệm
              </label>
              {(() => {
                const previewRoles = buildNormalizedSpecRoles(
                  userRecord,
                  editSpecializations
                ).specializationRoles;
                return (
                  <>
                    <div className="flex flex-wrap gap-2">
                      {roles.map((r) => {
                        const isChecked = editSpecializations.includes(r.code);
                        const effectiveTeamRole = isChecked
                          ? previewRoles[r.code] || 'Member'
                          : null;
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => {
                              if (isChecked) {
                                if (editSpecializations.length === 1) return;
                                setEditSpecializations(
                                  editSpecializations.filter((s) => s !== r.code)
                                );
                              } else {
                                setEditSpecializations([...editSpecializations, r.code]);
                              }
                            }}
                            className={`px-3 py-1.5 rounded-[10px] border text-[12px] font-semibold transition flex items-center gap-1.5 cursor-pointer ${
                              isChecked
                                ? 'bg-[#E6F7FF] text-[#096DD9] border-[#91CAFF] dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-700'
                                : 'bg-[#F8FAFC] text-[#5B6070] border-[#E2E8F0] hover:bg-slate-100 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700'
                            }`}
                          >
                            {isChecked ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#1890FF]" />
                            ) : (
                              <span className="w-3.5 h-3.5 rounded border border-slate-300 bg-white dark:bg-slate-900 dark:border-slate-600" />
                            )}
                            <span>{r.code}</span>
                            {effectiveTeamRole && userRecord.role !== 'Admin' && (
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold ${
                                  effectiveTeamRole === 'Leader'
                                    ? 'bg-amber-100 text-amber-800'
                                    : effectiveTeamRole === 'Advisor'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-slate-200/80 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {effectiveTeamRole}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                    {userRecord.role !== 'Admin' && (
                      <p className="text-[11px] text-[#838899] pt-0.5">
                        Team mới chọn sẽ mặc định là{' '}
                        <span className="font-semibold text-[#5B6070] dark:text-slate-300">
                          Member
                        </span>
                        . Chỉ Admin mới có quyền cấp vai trò Leader/Advisor cho từng team.
                      </p>
                    )}
                  </>
                );
              })()}
            </div>

            <div className="sm:col-span-2">
              <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                Tài khoản ngân hàng thụ hưởng
              </label>
              <input
                type="text"
                value={editBankAccount}
                onChange={(e) => setEditBankAccount(e.target.value)}
                className={`${inputBaseClass} font-mono`}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                Công nghệ / Kỹ năng thế mạnh (cách nhau bằng dấu phẩy)
              </label>
              <input
                type="text"
                value={editTechnologies}
                onChange={(e) => setEditTechnologies(e.target.value)}
                placeholder="VD: React, Next.js, Figma, BA"
                className={inputBaseClass}
              />
            </div>
          </div>

          <div className="flex justify-end items-center gap-2 pt-3 border-t border-[#F1F5F9] dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                const isInfoDirty =
                  editName.trim() !== (userRecord?.name || '') ||
                  editCccd.trim() !== (userRecord?.cccd || '') ||
                  editBankAccount.trim() !== (userRecord?.bankAccount || '') ||
                  editEmail.trim() !== (userRecord?.email || '') ||
                  editPhone.trim() !== (userRecord?.phone || '') ||
                  editTechnologies.trim() !== (userRecord?.technologies || '') ||
                  editBirthDate.trim() !==
                    (userRecord?.birthDate ? String(userRecord.birthDate) : '') ||
                  (currentUser?.role === 'Admin' &&
                    normalizeOnboardDate(editOnboardDate) !==
                      normalizeOnboardDate(userRecord?.onboardDate));

                if (isInfoDirty) {
                  confirmDialog({
                    title: 'Hủy chỉnh sửa thông tin',
                    message:
                      'Các thông tin bạn vừa nhập sẽ không được lưu. Bạn có chắc chắn muốn hủy không?',
                    confirmText: 'Hủy thay đổi',
                    cancelText: 'Tiếp tục sửa',
                    type: 'warning',
                    onConfirm: () => setIsEditingInfo(false),
                  });
                } else {
                  setIsEditingInfo(false);
                }
              }}
              className="h-[36px] px-4 rounded-[9px] bg-[#F1F5F9] hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-[#5B6070] dark:text-slate-300 text-[12.5px] font-semibold transition cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSavingInfo}
              className="h-[36px] px-4 rounded-[9px] bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[12.5px] font-semibold shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition flex items-center gap-1.5 cursor-pointer disabled:opacity-70"
            >
              {isSavingInfo ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Đang lưu...</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Lưu thay đổi</span>
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {/* TAB 3: JOB & ACHIEVEMENTS (Figma Check-in history + Skills + Achievements adapted to real Weekly Archives) */}
      {activeTab === 'JOB' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Weekly Report History Card (matches Figma Check-in history) */}
            <div className="lg:col-span-7 rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                  Lịch sử chốt tuần
                </h3>
                <span className="text-[11.5px] font-medium text-[#838899] dark:text-slate-400">
                  {jobSummaryStats.totalWeeks} tuần
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-[12px] bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#EEF2F6] dark:border-slate-700/70 p-3">
                  <div className="text-[18px] font-bold text-[#1D202A] dark:text-slate-100 tabular-nums">
                    {jobSummaryStats.totalWeeks}
                  </div>
                  <div className="text-[11px] text-[#838899] dark:text-slate-400 font-medium">
                    Tuần đã chốt
                  </div>
                </div>
                <div className="rounded-[12px] bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#EEF2F6] dark:border-slate-700/70 p-3">
                  <div className="text-[18px] font-bold text-[#0AB185] tabular-nums">
                    {jobSummaryStats.onTimeWeeks}
                  </div>
                  <div className="text-[11px] text-[#838899] dark:text-slate-400 font-medium">
                    Đúng hạn
                  </div>
                </div>
                <div className="rounded-[12px] bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#EEF2F6] dark:border-slate-700/70 p-3">
                  <div className="text-[18px] font-bold text-[#1890FF] tabular-nums">
                    {jobSummaryStats.topWeeks}
                  </div>
                  <div className="text-[11px] text-[#838899] dark:text-slate-400 font-medium">
                    Top Effort
                  </div>
                </div>
                <div className="rounded-[12px] bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#EEF2F6] dark:border-slate-700/70 p-3">
                  <div className="text-[18px] font-bold text-[#FF4D4F] tabular-nums">
                    {jobSummaryStats.lateWeeks}
                  </div>
                  <div className="text-[11px] text-[#838899] dark:text-slate-400 font-medium">
                    Báo cáo trễ
                  </div>
                </div>
              </div>

              {userArchivedHistory.length === 0 ? (
                <div className="text-[12.5px] text-[#838899] dark:text-slate-400 py-2">
                  Chưa có dữ liệu chốt tuần cho thành viên này.
                </div>
              ) : (
                <div className="divide-y divide-[#F1F5F9] dark:divide-slate-800 max-h-[240px] overflow-y-auto pr-1">
                  {userArchivedHistory.slice(0, 8).map((item) => (
                    <div
                      key={`${item.year}-${item.weekNumber}`}
                      className="py-2.5 flex items-center justify-between gap-3 text-[12.5px]"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-[#1D202A] dark:text-slate-100">
                          Tuần {item.weekNumber} / {item.year}
                        </div>
                        <div className="text-[11px] text-[#838899] dark:text-slate-400 flex items-center gap-1.5">
                          <Clock className="w-3 h-3" />
                          Chốt ngày {formatShortDate(item.archivedAt)}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono font-bold text-[#1D202A] dark:text-slate-100 tabular-nums">
                          {Math.round((Number(item.award.totalEffort) || 0) * 10) / 10}h
                        </span>
                        {item.award.isLate ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FF4D4F] bg-[#FFF1F0] dark:bg-red-950/40 px-2 py-0.5 rounded-full">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#FF4D4F]" />
                            Trễ hạn
                          </span>
                        ) : item.award.isTopEffort ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1890FF] bg-[#E6F7FF] dark:bg-sky-950/40 px-2 py-0.5 rounded-full">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#1890FF]" />
                            Top {item.award.topEffortRank || 1}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0AB185] bg-[#E6FCF5] dark:bg-emerald-950/40 px-2 py-0.5 rounded-full">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185]" />
                            Đúng hạn
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Skills & Roles Card (matches Figma Skills card) */}
            <div className="lg:col-span-5 rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                  Chuyên môn &amp; Kỹ năng
                </h3>
                {isSelf && (
                  <button
                    type="button"
                    onClick={startEditInfo}
                    className="text-[12px] font-medium text-[#1890FF] hover:underline cursor-pointer"
                  >
                    Sửa
                  </button>
                )}
              </div>

              <div className="space-y-2.5">
                {userSpecs.map((spec) => {
                  const matched = roles.find((r) => r.code === spec);
                  const specRole = getUserRoleInSpec(userRecord, spec);
                  const levelPct =
                    specRole === 'Admin' || specRole === 'Leader'
                      ? 100
                      : specRole === 'Advisor'
                      ? 85
                      : 65;
                  return (
                    <div key={spec} className="space-y-1">
                      <div className="flex items-center justify-between text-[12.5px]">
                        <span className="font-semibold text-[#1D202A] dark:text-slate-100">
                          {spec}
                          {matched?.name && matched.name.trim().toLowerCase() !== spec.trim().toLowerCase()
                            ? ` · ${matched.name}`
                            : ''}
                        </span>
                        <span className="text-[11px] font-semibold text-[#1890FF]">
                          {specRole}
                        </span>
                      </div>
                      <div className="h-[6px] rounded-full bg-[#EEF2F6] dark:bg-slate-800 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#1890FF] transition-all duration-300"
                          style={{ width: `${levelPct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {skillTokens.length > 0 && (
                <div className="pt-3 border-t border-[#F1F5F9] dark:border-slate-800 space-y-2">
                  <div className="text-[11.5px] font-medium text-[#838899] dark:text-slate-400">
                    Công nghệ
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {skillTokens.map((sk) => (
                      <span
                        key={sk}
                        className="px-2.5 py-1 rounded-full bg-[#F8FAFC] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-[12px] font-medium text-[#1D202A] dark:text-slate-200"
                      >
                        {sk}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Achievements Card (only rendered when there are real Top Effort awards!) */}
          {userArchivedHistory.some((i) => i.award.isTopEffort) && (
            <div className="rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-3">
              <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                Thành tích &amp; Ghi nhận
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {userArchivedHistory
                  .filter((i) => i.award.isTopEffort)
                  .slice(0, 6)
                  .map((item) => (
                    <div
                      key={`award-${item.year}-${item.weekNumber}`}
                      className="flex items-center gap-3 p-3 rounded-[12px] bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#EEF2F6] dark:border-slate-700/70"
                    >
                      <div className="w-9 h-9 rounded-[10px] bg-[#FFF7E6] dark:bg-amber-950/50 text-[#FA8C16] flex items-center justify-center shrink-0">
                        <Trophy className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                          Top {item.award.topEffortRank || 1} Effort · Tuần {item.weekNumber}
                        </div>
                        <div className="text-[11px] text-[#838899] dark:text-slate-400">
                          {Math.round((Number(item.award.totalEffort) || 0) * 10) / 10}h ·{' '}
                          {item.year}
                          {item.award.bonusAmount
                            ? ` · +${item.award.bonusAmount.toLocaleString('vi-VN')}đ`
                            : ''}
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: SECURITY (Change Password — self only) */}
      {activeTab === 'SECURITY' && isSelf && (
        <form
          onSubmit={handleChangePasswordSubmit}
          className="max-w-xl rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-4"
        >
          <div className="pb-2 border-b border-[#F1F5F9] dark:border-slate-800">
            <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100 flex items-center gap-2">
              <Key className="w-4 h-4 text-[#1890FF]" />
              Đổi mật khẩu tài khoản
            </h3>
            <p className="text-[12px] text-[#838899] dark:text-slate-400 mt-0.5">
              Mật khẩu mới được mã hóa an toàn khi lưu trên hệ thống.
            </p>
          </div>

          {currentUser.password && (
            <div>
              <label className="text-[12px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                Mật khẩu hiện tại <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-[#9AA0AE] absolute left-3 top-2.5" />
                <input
                  type={showCurrentPassword ? 'text' : 'password'}
                  placeholder="Nhập mật khẩu bạn đang sử dụng..."
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className={`${inputBaseClass} pl-9 pr-10`}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                  className="absolute right-2.5 top-2 text-[#9AA0AE] hover:text-[#1D202A] dark:hover:text-slate-200 p-1 cursor-pointer"
                >
                  {showCurrentPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          )}

          <div>
            <label className="text-[12px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
              Mật khẩu mới <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <Key className="w-4 h-4 text-[#9AA0AE] absolute left-3 top-2.5" />
              <input
                type={showNewPassword ? 'text' : 'password'}
                placeholder="Nhập mật khẩu mới (tối thiểu 4 ký tự)..."
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className={`${inputBaseClass} pl-9 pr-10`}
                required
              />
              <button
                type="button"
                onClick={() => setShowNewPassword(!showNewPassword)}
                className="absolute right-2.5 top-2 text-[#9AA0AE] hover:text-[#1D202A] dark:hover:text-slate-200 p-1 cursor-pointer"
              >
                {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="text-[12px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
              Xác nhận mật khẩu mới <span className="text-red-500">*</span>
            </label>
            <div className="relative">
              <CheckCircle2 className="w-4 h-4 text-[#9AA0AE] absolute left-3 top-2.5" />
              <input
                type={showConfirmPassword ? 'text' : 'password'}
                placeholder="Nhập lại mật khẩu mới..."
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={`${inputBaseClass} pl-9 pr-10`}
                required
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                className="absolute right-2.5 top-2 text-[#9AA0AE] hover:text-[#1D202A] dark:hover:text-slate-200 p-1 cursor-pointer"
              >
                {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className={`w-full h-[38px] font-semibold text-[13px] rounded-[10px] shadow-sm transition-all flex items-center justify-center gap-2 disabled:opacity-60 active:scale-[0.99] cursor-pointer ${
              isSavedPassword
                ? 'bg-[#0AB185] hover:bg-[#099c75] text-white'
                : 'bg-[#1890FF] hover:bg-[#40A9FF] text-white shadow-[0_2px_8px_rgba(24,144,255,0.28)]'
            }`}
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Đang mã hóa &amp; cập nhật...</span>
              </>
            ) : isSavedPassword ? (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>Đã cập nhật mật khẩu thành công!</span>
              </>
            ) : (
              <>
                <Key className="w-4 h-4" />
                <span>Cập nhật mật khẩu mới</span>
              </>
            )}
          </button>
        </form>
      )}
    </Modal>
  );
};

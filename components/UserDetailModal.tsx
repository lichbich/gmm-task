'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { useSyncModalUrl } from '../lib/sahoUrl';
import { calculateUserCumulativeEffortStats } from '../lib/taskEffortHelper';
import {
  User,
  UserRole,
  Specialization,
  validateRoleQuota,
  calculateHighestRole,
  getUserRoleInSpec,
  isUserAdminOrPO,
  isUserDisabled,
  formatDateOnlyDisplay,
  normalizeOnboardDate,
  type Task,
} from '../types/task';
import {
  X,
  User as UserIcon,
  Shield,
  KeyRound,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Briefcase,
  Layers,
  Save,
  Trash2,
  CheckSquare,
  Square,
  ShieldCheck,
  Award,
  CreditCard,
  Phone,
  Mail,
  Calendar,
  IdCard,
  Copy,
  Check,
  Edit2,
  FileSpreadsheet,
  Send,
  TrendingUp,
  Trophy,
  Clock,
  Sparkles,
  ArrowRight,
  Loader2,
} from 'lucide-react';
import { UserAvatar } from './common/UserAvatar';
import { Dropdown } from './common/Dropdown';
import { DatePicker } from './common/DatePicker';
import { Modal } from './common/Modal';
import { SahoTooltip } from './common/SahoTooltip';
import {
  EffortArcGauge,
  WeeklyEffortTrendChart,
  formatProfileShortDate,
  parseProfileSkillTokens,
  type ProfileArchivedWeekItem,
  type ProfileTrendPoint,
} from './common/ProfileCharts';
import { parseSheetRow } from './UserManagementView';

interface UserDetailModalProps {
  user: User | null;
  isOpen: boolean;
  onClose: () => void;
  initialEditMode?: boolean;
}

type DetailTab = 'OVERVIEW' | 'PERSONAL' | 'JOB' | 'PERMISSIONS';

interface SavedSnapshot {
  role: UserRole;
  specs: Specialization[];
  specRoles: Record<Specialization, UserRole>;
  name: string;
  phone: string;
  email: string;
  telegramAccount: string;
  cccd: string;
  birthDate: string;
  onboardDate: string;
  bankAccount: string;
  technologies: string;
}

export const UserDetailModal: React.FC<UserDetailModalProps> = ({
  user,
  isOpen,
  onClose,
  initialEditMode = false,
}) => {
  const {
    currentUser,
    users,
    roles,
    tasks,
    selectedWeek,
    selectedYear,
    weeklyAwards,
    weeklyArchives,
    getWeeklyAwardsForWeek,
    updateUser,
    deleteUser,
    resetUserPassword,
    confirmDialog,
  } = useApp();

  const liveUser = (user ? users.find((u) => u.id === user.id) : null) || user;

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

  const [activeTab, setActiveTab] = useState<DetailTab>(
    initialEditMode ? 'PERSONAL' : 'OVERVIEW'
  );

  // Form Fields (Admin updates role, specializations, and personal info)
  const [userRole, setUserRole] = useState<UserRole>('Member');
  const [selectedSpecs, setSelectedSpecs] = useState<Specialization[]>(['BA']);
  const [specRoles, setSpecRoles] = useState<Record<Specialization, UserRole>>({});
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [userName, setUserName] = useState('');
  const [userPhone, setUserPhone] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [userTelegramAccount, setUserTelegramAccount] = useState('');
  const [userCccd, setUserCccd] = useState('');
  const [userBirthDate, setUserBirthDate] = useState('');
  const [userOnboardDate, setUserOnboardDate] = useState('');
  const [userBankAccount, setUserBankAccount] = useState('');
  const [userTechnologies, setUserTechnologies] = useState('');

  const lastSavedSnapshotRef = useRef<SavedSnapshot | null>(null);

  const checkDirtyAndConfirmClose = useCallback((): boolean => {
    if (!liveUser) return true;
    const snapshot = lastSavedSnapshotRef.current || {
      role: liveUser.role || 'Member',
      specs:
        liveUser.specializations && liveUser.specializations.length > 0
          ? liveUser.specializations
          : ['BA'],
      specRoles: liveUser.specializationRoles || {},
      name: liveUser.name || '',
      phone: liveUser.phone || '',
      email: liveUser.email || '',
      telegramAccount: liveUser.telegramAccount || '',
      cccd: liveUser.cccd || '',
      birthDate: liveUser.birthDate ? String(liveUser.birthDate) : '',
      onboardDate: normalizeOnboardDate(liveUser.onboardDate),
      bankAccount: liveUser.bankAccount || '',
      technologies: liveUser.technologies || '',
    };

    let isDirty = false;
    if (isEditingProfile) {
      isDirty =
        userName.trim() !== snapshot.name ||
        userPhone.trim() !== snapshot.phone ||
        userEmail.trim() !== snapshot.email ||
        userTelegramAccount.trim().replace(/^@+/, '') !== snapshot.telegramAccount ||
        userCccd.trim() !== snapshot.cccd ||
        userBirthDate.trim() !== snapshot.birthDate ||
        normalizeOnboardDate(userOnboardDate) !== snapshot.onboardDate ||
        userBankAccount.trim() !== snapshot.bankAccount ||
        userTechnologies.trim() !== snapshot.technologies;
    }

    const currentSpecsSorted = [...selectedSpecs].sort().join(',');
    const snapshotSpecsSorted = [...snapshot.specs].sort().join(',');

    let specRolesChanged = false;
    for (const spec of selectedSpecs) {
      if ((specRoles[spec] || 'Member') !== (snapshot.specRoles[spec] || 'Member')) {
        specRolesChanged = true;
        break;
      }
    }

    if (
      userRole !== snapshot.role ||
      currentSpecsSorted !== snapshotSpecsSorted ||
      specRolesChanged
    ) {
      isDirty = true;
    }

    if (isDirty) {
      confirmDialog({
        title: 'Thay đổi chưa được lưu',
        message:
          'Bạn đang chỉnh sửa thông tin thành viên chưa lưu. Bạn có chắc chắn muốn hủy và đóng không?',
        confirmText: 'Rời khỏi',
        cancelText: 'Tiếp tục sửa',
        type: 'warning',
        onConfirm: () => onClose(),
      });
      return false;
    }
    return true;
  }, [
    liveUser,
    isEditingProfile,
    userName,
    userPhone,
    userEmail,
    userTelegramAccount,
    userCccd,
    userBirthDate,
    userOnboardDate,
    userBankAccount,
    userTechnologies,
    userRole,
    selectedSpecs,
    specRoles,
    confirmDialog,
    onClose,
  ]);

  const handleRequestClose = useCallback(() => {
    if (checkDirtyAndConfirmClose()) {
      onClose();
    }
  }, [checkDirtyAndConfirmClose, onClose]);

  useSyncModalUrl(
    isOpen && Boolean(liveUser),
    liveUser
      ? `/users/${encodeURIComponent(liveUser.account)}${isEditingProfile ? '/edit' : ''}`
      : null,
    onClose,
    liveUser
      ? `${isEditingProfile ? 'Sửa ' : ''}${liveUser.name} (@${liveUser.account})`
      : undefined,
    (_fullUrl, parsed) => {
      if (!liveUser) return false;
      if (
        (parsed.modal?.kind === 'user-detail' || parsed.modal?.kind === 'user-edit') &&
        parsed.modal.id
      ) {
        const targetId = decodeURIComponent(parsed.modal.id).trim().toLowerCase();
        if (
          targetId === liveUser.account.toLowerCase() ||
          targetId === liveUser.id.toLowerCase()
        ) {
          const wantEdit = parsed.modal.kind === 'user-edit' && currentUser?.role === 'Admin';
          setIsEditingProfile(wantEdit);
          if (wantEdit) setActiveTab('PERSONAL');
          return true;
        }
      }
      return false;
    }
  );

  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isSaved, setIsSaved] = useState(false);

  // Temporary password popup state
  const [tempCredModal, setTempCredModal] = useState<{
    name: string;
    account: string;
    tempPassword: string;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<'all' | 'password' | null>(null);

  const handleCopyAllInfo = (account: string, name: string, tempPassword: string) => {
    const text = `THÔNG TIN TÀI KHOẢN SAHO TASK\n• Họ và tên: ${name}\n• Staff Code (Tài khoản): ${account}\n• Mật khẩu tạm thời: ${tempPassword}\n\n👉 Vui lòng đăng nhập hệ thống bằng Staff Code và Mật khẩu tạm thời trên để đổi mật khẩu chính thức lần đầu.`;
    navigator.clipboard.writeText(text);
    setCopiedField('all');
    setTimeout(() => setCopiedField(null), 2500);
  };

  const handleCopyPasswordOnly = (tempPassword: string) => {
    navigator.clipboard.writeText(tempPassword);
    setCopiedField('password');
    setTimeout(() => setCopiedField(null), 2500);
  };

  // Sync state when user prop changes or modal opens
  useEffect(() => {
    if (!isOpen || !liveUser) return;
    const initialRole = liveUser.role || 'Member';
    setUserRole(initialRole);
    const initialSpecs =
      liveUser.specializations && liveUser.specializations.length > 0
        ? liveUser.specializations
        : ['BA'];
    setSelectedSpecs(initialSpecs);

    const initialSpecRoles: Record<Specialization, UserRole> = liveUser.specializationRoles
      ? { ...liveUser.specializationRoles }
      : {};
    const hasExplicitInitialMap = Object.keys(initialSpecRoles).length > 0;
    initialSpecs.forEach((s) => {
      if (!initialSpecRoles[s]) {
        initialSpecRoles[s] = hasExplicitInitialMap
          ? 'Member'
          : initialRole === 'Admin'
          ? 'Member'
          : initialRole;
      }
    });
    setSpecRoles(initialSpecRoles);

    const initialName = liveUser.name || '';
    const initialPhone = liveUser.phone || '';
    const initialEmail = liveUser.email || '';
    const initialTelegramAccount = liveUser.telegramAccount || '';
    const initialCccd = liveUser.cccd || '';
    const initialBirthDate = liveUser.birthDate ? String(liveUser.birthDate) : '';
    const initialOnboardDate = normalizeOnboardDate(liveUser.onboardDate);
    const initialBankAccount = liveUser.bankAccount || '';
    const initialTechnologies = liveUser.technologies || '';

    setUserName(initialName);
    setUserPhone(initialPhone);
    setUserEmail(initialEmail);
    setUserTelegramAccount(initialTelegramAccount);
    setUserCccd(initialCccd);
    setUserBirthDate(initialBirthDate);
    setUserOnboardDate(initialOnboardDate);
    setUserBankAccount(initialBankAccount);
    setUserTechnologies(initialTechnologies);
    setIsEditingProfile(Boolean(initialEditMode));
    setActiveTab(initialEditMode ? 'PERSONAL' : 'OVERVIEW');
    setErrorMsg('');
    setSuccessMsg('');

    lastSavedSnapshotRef.current = {
      role: initialRole,
      specs: [...initialSpecs],
      specRoles: { ...initialSpecRoles },
      name: initialName,
      phone: initialPhone,
      email: initialEmail,
      telegramAccount: initialTelegramAccount,
      cccd: initialCccd,
      birthDate: initialBirthDate,
      onboardDate: initialOnboardDate,
      bankAccount: initialBankAccount,
      technologies: initialTechnologies,
    };
  }, [isOpen, liveUser?.id, initialEditMode]);

  const userEffortStats = useMemo(
    () =>
      isModalActive
        ? calculateUserCumulativeEffortStats({
            account: liveUser?.account,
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
    [isModalActive, liveUser?.account, tasks, weeklyArchives, selectedWeek, selectedYear, getWeeklyAwardsForWeek]
  );

  // Real weekly archive history for this user (sorted newest -> oldest)
  const userArchivedHistory = useMemo<ProfileArchivedWeekItem[]>(() => {
    if (!isModalActive) return [];
    const accLower = (liveUser?.account || '').trim().toLowerCase();
    if (!accLower) return [];
    const list: ProfileArchivedWeekItem[] = [];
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
  }, [isModalActive, weeklyArchives, liveUser?.account]);

  const trendPoints = useMemo<ProfileTrendPoint[]>(() => {
    if (!isModalActive) return [];
    const latestArchived = [...userArchivedHistory].slice(0, 7).reverse();
    const pts: ProfileTrendPoint[] = latestArchived.map((item) => ({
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

  const userRelatedTasks = useMemo<Task[]>(() => {
    if (!isModalActive) return [];
    const accLower = (liveUser?.account || '').trim().toLowerCase();
    if (!accLower) return [];
    return tasks.filter((t) => {
      if (t.isParentTask) return false;
      const isPrimary = (t.assigneeAccount || '').trim().toLowerCase() === accLower;
      const isSupporter = (t.supporterAccounts || []).some(
        (s) => s.trim().toLowerCase() === accLower
      );
      return isPrimary || isSupporter;
    });
  }, [isModalActive, tasks, liveUser?.account]);

  const attentionItems = useMemo(() => {
    if (!isModalActive) return [];
    const items: { id: string; text: string; tone: 'warning' | 'danger' | 'info' }[] = [];
    const todayStr = new Date().toISOString().slice(0, 10);

    const isWeekFinalized = weeklyArchives.some(
      (a) => a.weekNumber === selectedWeek && a.year === selectedYear
    );
    const currentAward = weeklyAwards.find(
      (w) => w.account?.toLowerCase() === liveUser?.account?.toLowerCase()
    );
    if (isWeekFinalized && currentAward?.isLate) {
      items.push({
        id: 'late-report',
        text:
          currentAward.penaltyReason ||
          `Có báo cáo nộp sau 22:00 Chủ Nhật (Tuần ${selectedWeek}).`,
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
        text: `${overdueTasks.length} task đã quá hạn deadline (${
          overdueTasks[0].code || overdueTasks[0].title
        }).`,
        tone: 'warning',
      });
    }

    const pendingClaims = userRelatedTasks.filter(
      (t) =>
        t.assignmentRequestStatus === 'PENDING' &&
        (t.assignmentRequestedBy || '').trim().toLowerCase() ===
          (liveUser?.account || '').trim().toLowerCase()
    );
    if (pendingClaims.length > 0) {
      items.push({
        id: 'pending-claims',
        text: `${pendingClaims.length} yêu cầu nhận task đang chờ Leader duyệt.`,
        tone: 'info',
      });
    }

    return items;
  }, [isModalActive, weeklyArchives, selectedWeek, selectedYear, weeklyAwards, liveUser?.account, userRelatedTasks]);

  const recentActivityTasks = useMemo(() => {
    return [...userRelatedTasks]
      .sort((a, b) => {
        const ta = new Date(a.updatedAt || a.lastSubmittedAt || a.createdAt || 0).getTime();
        const tb = new Date(b.updatedAt || b.lastSubmittedAt || b.createdAt || 0).getTime();
        return tb - ta;
      })
      .slice(0, 4);
  }, [userRelatedTasks]);

  const jobSummaryStats = useMemo(() => {
    const totalWeeks = userArchivedHistory.length;
    const lateWeeks = userArchivedHistory.filter((i) => i.award.isLate).length;
    const onTimeWeeks = Math.max(0, totalWeeks - lateWeeks);
    const topWeeks = userArchivedHistory.filter((i) => i.award.isTopEffort).length;
    return { totalWeeks, onTimeWeeks, topWeeks, lateWeeks };
  }, [userArchivedHistory]);

  if (!liveUser) return null;

  const isAdmin = currentUser?.role === 'Admin';
  const isSelf = Boolean(
    currentUser?.account &&
      liveUser.account &&
      currentUser.account.trim().toLowerCase() === liveUser.account.trim().toLowerCase()
  );
  const canViewPrivateInfo = isAdmin || isSelf;
  const canViewTempPassword = isUserAdminOrPO(currentUser);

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
  const currentUserAward = weeklyAwards.find(
    (w) => w.account?.toLowerCase() === liveUser.account?.toLowerCase()
  );
  const isTopEffort = isWeekFinalized && (currentUserAward?.isTopEffort || false);
  const isLate = isWeekFinalized && (currentUserAward?.isLate || false);
  const disabledAccount = isUserDisabled(liveUser);

  const skillTokens = parseProfileSkillTokens(userTechnologies || liveUser.technologies);
  const subtitleText = selectedSpecs
    .map((spec) => {
      const matched = roles.find((r) => r.code === spec);
      return matched?.name && matched.name.trim().toLowerCase() !== spec.trim().toLowerCase()
        ? matched.name
        : spec;
    })
    .join(' · ');

  const handleUserRoleChange = (newRole: UserRole) => {
    setUserRole(newRole);
    if (newRole !== 'Admin') {
      const updated: Record<Specialization, UserRole> = { ...specRoles };
      selectedSpecs.forEach((s) => {
        updated[s] = newRole;
      });
      setSpecRoles(updated);
    }
  };

  const handleSpecRoleChange = (specCode: Specialization, newRole: UserRole) => {
    const updated: Record<Specialization, UserRole> = { ...specRoles, [specCode]: newRole };
    setSpecRoles(updated);
    if (userRole !== 'Admin') {
      const highest = calculateHighestRole(updated, newRole);
      setUserRole(highest);
    }
  };

  const toggleSpec = (specCode: Specialization) => {
    if (!isAdmin) return;
    if (selectedSpecs.includes(specCode)) {
      if (selectedSpecs.length === 1) return;
      const nextSpecs = selectedSpecs.filter((s) => s !== specCode);
      setSelectedSpecs(nextSpecs);
      const nextSpecRoles = { ...specRoles };
      delete nextSpecRoles[specCode];
      setSpecRoles(nextSpecRoles);
      if (userRole !== 'Admin') {
        setUserRole(calculateHighestRole(nextSpecRoles, 'Member'));
      }
    } else {
      const nextSpecs = [...selectedSpecs, specCode];
      setSelectedSpecs(nextSpecs);
      // Newly added team ALWAYS defaults to Member (Admin can explicitly change it afterwards)
      const nextSpecRoles: Record<Specialization, UserRole> = {
        ...specRoles,
        [specCode]: 'Member',
      };
      setSpecRoles(nextSpecRoles);
      if (userRole !== 'Admin') {
        setUserRole(calculateHighestRole(nextSpecRoles, 'Member'));
      }
    }
  };

  const handleResetPassword = () => {
    if (!isAdmin) return;
    confirmDialog({
      title: 'Xác nhận đặt lại mật khẩu',
      message: `Bạn có chắc chắn muốn đặt lại mật khẩu cho tài khoản ${liveUser.name} (${liveUser.account})? Hệ thống sẽ ngay lập tức đăng xuất tài khoản này khỏi tất cả các thiết bị đã đăng nhập và tạo mật khẩu tạm thời mới để bạn gửi cho nhân viên.`,
      confirmText: 'Đặt lại',
      type: 'warning',
      onConfirm: async () => {
        const res = await resetUserPassword(liveUser.id);
        if (res.success && res.tempPassword) {
          setTempCredModal({
            name: liveUser.name,
            account: liveUser.account,
            tempPassword: res.tempPassword,
          });
          setSuccessMsg(
            `Đã thu hồi phiên đăng nhập & tạo mật khẩu tạm thời mới cho ${liveUser.account}!`
          );
        } else {
          setErrorMsg(res.error || 'Có lỗi xảy ra khi đặt lại mật khẩu.');
        }
      },
    });
  };

  const handleDeleteUser = () => {
    confirmDialog({
      title: 'Xác nhận vô hiệu hóa tài khoản',
      message: `Bạn có chắc chắn muốn vô hiệu hóa tài khoản ${liveUser.name} (${liveUser.account})? Tài khoản sẽ bị ẩn khỏi giao diện nhưng dữ liệu vẫn được bảo lưu an toàn trong Database. Tất cả task của người này sẽ chuyển thành Task Trống.`,
      confirmText: 'Vô hiệu hóa',
      type: 'danger',
      onConfirm: () => {
        deleteUser(liveUser.id);
        onClose();
      },
    });
  };

  const handleSaveUser = (e: React.FormEvent) => {
    e.preventDefault();
    if (!userName.trim()) {
      setErrorMsg('Vui lòng nhập Họ & Tên nhân viên.');
      return;
    }

    const quotaCheck = validateRoleQuota(userRole, selectedSpecs, users, liveUser.id, specRoles);
    if (!quotaCheck.valid && quotaCheck.error) {
      setErrorMsg(quotaCheck.error);
      return;
    }

    const effectiveRole =
      userRole === 'Admin' ? 'Admin' : calculateHighestRole(specRoles, userRole);

    setErrorMsg('');
    setSuccessMsg('');
    setIsSaving(true);

    setTimeout(() => {
      const cleanTelegramAcc = userTelegramAccount
        .trim()
        .replace(/^https?:\/\/(t\.me|telegram\.me)\//i, '')
        .replace(/^@+/, '')
        .replace(/\s+/g, '');

      updateUser(liveUser.id, {
        name: userName.trim(),
        role: effectiveRole,
        specializations: selectedSpecs,
        specializationRoles: specRoles,
        phone: userPhone.trim(),
        email: userEmail.trim(),
        telegramAccount: cleanTelegramAcc,
        cccd: userCccd.trim(),
        birthDate: userBirthDate.trim(),
        onboardDate: normalizeOnboardDate(userOnboardDate),
        bankAccount: userBankAccount.trim(),
        technologies: userTechnologies.trim(),
      });

      lastSavedSnapshotRef.current = {
        role: effectiveRole,
        specs: [...selectedSpecs],
        specRoles: { ...specRoles },
        name: userName.trim(),
        phone: userPhone.trim(),
        email: userEmail.trim(),
        telegramAccount: cleanTelegramAcc,
        cccd: userCccd.trim(),
        birthDate: userBirthDate.trim(),
        onboardDate: normalizeOnboardDate(userOnboardDate),
        bankAccount: userBankAccount.trim(),
        technologies: userTechnologies.trim(),
      };

      setIsSaving(false);
      setIsSaved(true);
      setIsEditingProfile(false);
      setSuccessMsg('Cập nhật thông tin & phân quyền nhân viên thành công!');
      setTimeout(() => {
        setIsSaved(false);
        setSuccessMsg('');
      }, 3500);
    }, 300);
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

  const tabItems: { id: DetailTab; label: string }[] = [
    { id: 'OVERVIEW', label: 'Tổng quan' },
    { id: 'PERSONAL', label: 'Cá nhân' },
    { id: 'JOB', label: 'Công việc & Thành tích' },
    { id: 'PERMISSIONS', label: isAdmin ? 'Phân quyền' : 'Vai trò & Team' },
  ];

  const inputBaseClass =
    'w-full h-[38px] bg-[#F8FAFC] dark:bg-slate-800/80 border border-[#E2E8F0] dark:border-slate-700 rounded-[10px] px-3 text-[13px] text-[#1D202A] dark:text-slate-100 focus:outline-none focus:border-[#1890FF] focus:bg-white dark:focus:bg-slate-900 focus:ring-2 focus:ring-[#1890FF]/15 transition';

  const hasUnsavedPermissionChanges = (() => {
    const snapshot = lastSavedSnapshotRef.current;
    if (!snapshot) return false;
    if (userRole !== snapshot.role) return true;
    if ([...selectedSpecs].sort().join(',') !== [...snapshot.specs].sort().join(',')) return true;
    return selectedSpecs.some(
      (s) => (specRoles[s] || 'Member') !== (snapshot.specRoles[s] || 'Member')
    );
  })();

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
            {isAdmin ? 'Quản lý thành viên' : 'Hồ sơ thành viên'}
          </span>
          <span className="text-[#CBD5E1] dark:text-slate-600 hidden sm:inline">/</span>
          <span className="text-[#1D202A] dark:text-slate-100 font-semibold truncate">
            {userName || liveUser.name}
          </span>
        </div>
      }
      bodyClassName="bg-[#F6F8FB] dark:bg-[#141414] space-y-4 p-4 sm:p-5"
      footer={
        <div className="flex items-center justify-between gap-3">
          {isAdmin ? (
            <button
              type="button"
              onClick={handleDeleteUser}
              className="h-[36px] px-3.5 bg-red-50 hover:bg-red-100 dark:bg-red-950/30 dark:hover:bg-red-950/50 text-[#FF4D4F] border border-red-200 dark:border-red-900/60 rounded-[8px] text-xs font-semibold transition flex items-center gap-1.5 active:scale-95 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span className="hidden sm:inline">Xóa thành viên</span>
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            {isSaved && (
              <span className="flex items-center gap-1.5 text-xs text-emerald-700 font-bold bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-[8px]">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                Đã lưu!
              </span>
            )}
            <button
              type="button"
              onClick={handleRequestClose}
              className="saho-modal-btn-secondary"
            >
              Đóng
            </button>
            {isAdmin && (
              <button
                type="submit"
                form="user-detail-modal-form"
                disabled={isSaving}
                className={`h-[36px] px-5 text-white text-xs font-semibold rounded-[8px] shadow-sm transition-all flex items-center gap-1.5 active:scale-95 cursor-pointer ${
                  isSaved
                    ? 'bg-[#0AB185] hover:bg-[#099c75]'
                    : 'bg-[#1890FF] hover:bg-[#40A9FF] shadow-[0_2px_8px_rgba(24,144,255,0.28)]'
                } ${isSaving ? 'opacity-80 cursor-wait' : ''}`}
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Đang lưu...</span>
                  </>
                ) : isSaved ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Đã lưu</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>Lưu thay đổi</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      }
      afterModal={
        <Modal
          isOpen={canViewTempPassword && !!tempCredModal}
          onClose={() => setTempCredModal(null)}
          size="md"
          zIndex="z-[150]"
          icon={
            <div className="w-9 h-9 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <KeyRound className="w-5 h-5" />
            </div>
          }
          title="Đặt Lại Mật Khẩu Thành Công"
          description={
            <span className="text-[10px] text-amber-600 font-bold uppercase tracking-wider">
              Mật Khẩu Tạm Thời Mới
            </span>
          }
          footer={
            tempCredModal ? (
              <div className="flex items-center gap-2 w-full">
                <button
                  type="button"
                  onClick={() =>
                    handleCopyAllInfo(
                      tempCredModal.account,
                      tempCredModal.name,
                      tempCredModal.tempPassword
                    )
                  }
                  className="flex-1 min-h-[36px] py-2 px-3.5 bg-[#1890FF] hover:bg-[#40A9FF] text-white font-semibold text-xs rounded-[8px] transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  {copiedField === 'all' ? (
                    <Check className="w-4 h-4 shrink-0" />
                  ) : (
                    <Copy className="w-4 h-4 shrink-0" />
                  )}
                  <span>{copiedField === 'all' ? 'Đã sao chép!' : 'Sao chép thông tin'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTempCredModal(null)}
                  className="saho-modal-btn-secondary"
                >
                  Đóng
                </button>
              </div>
            ) : null
          }
        >
          {tempCredModal && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Mật khẩu cũ đã bị hủy. Hãy gửi thông tin đăng nhập và mật khẩu tạm thời mới này
                cho nhân viên.
              </p>

              <div className="bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-3">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-500 font-medium">Họ &amp; Tên:</span>
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    {tempCredModal.name}
                  </span>
                </div>
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-500 font-medium">Staff Code:</span>
                  <span className="font-mono font-bold text-[#1890FF] bg-[#E6F7FF] dark:bg-sky-950/50 px-2.5 py-1 rounded-lg border border-[#BAE0FF] dark:border-sky-800">
                    {tempCredModal.account}
                  </span>
                </div>
                <div className="pt-2.5 border-t border-slate-200 dark:border-slate-700 flex justify-between items-center">
                  <div>
                    <span className="text-[10px] text-amber-700 uppercase font-bold tracking-wider block">
                      Mật Khẩu Tạm Thời Mới
                    </span>
                    <span className="font-mono font-black text-amber-800 dark:text-amber-300 text-base tracking-wider">
                      {tempCredModal.tempPassword}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyPasswordOnly(tempCredModal.tempPassword)}
                    className="px-2.5 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded-xl text-xs font-bold border border-amber-300 flex items-center gap-1.5 transition cursor-pointer"
                  >
                    {copiedField === 'password' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedField === 'password' ? 'Đã chép!' : 'Chép MK'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </Modal>
      }
    >
      {/* FIGMA HERO BANNER CARD */}
      <div className="rounded-[16px] border border-[#E1ECF7] dark:border-slate-700/80 bg-gradient-to-r from-[#EBF5FF] via-[#F7FBFF] to-[#F3FAFF] dark:from-[#1B2638] dark:via-[#1E2430] dark:to-[#18222F] p-4 sm:p-5 shadow-[0_1px_4px_rgba(24,144,255,0.06)]">
        <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5">
          {/* Portrait Avatar */}
          <div className="relative w-[84px] h-[84px] sm:w-[96px] sm:h-[96px] rounded-[16px] overflow-hidden ring-2 ring-white dark:ring-slate-700 shadow-sm bg-white dark:bg-slate-800 flex items-center justify-center shrink-0">
            <UserAvatar
              user={liveUser}
              size="xl"
              className="!w-full !h-full !rounded-[16px]"
              isOnline={
                !disabledAccount &&
                Boolean(
                  liveUser.password &&
                    liveUser.password.trim() !== '' &&
                    liveUser.firstLoginCompleted === true
                )
              }
            />
          </div>

          <div className="flex-1 min-w-0 flex flex-col gap-3.5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className="text-[20px] sm:text-[22px] font-bold text-[#1D202A] dark:text-white leading-tight truncate">
                    {userName || liveUser.name}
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

              {isAdmin && (
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={handleResetPassword}
                    className="h-[34px] px-3 rounded-[9px] bg-white dark:bg-slate-800 border border-[#FFD591] dark:border-amber-700/70 text-[#D46B08] dark:text-amber-300 hover:bg-[#FFF7E6] dark:hover:bg-amber-950/40 text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer active:scale-95"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Đặt lại mật khẩu</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('PERSONAL');
                      setIsEditingProfile(true);
                    }}
                    className="h-[34px] px-3.5 rounded-[9px] bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition cursor-pointer active:scale-95"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                    <span>Chỉnh sửa hồ sơ</span>
                  </button>
                </div>
              )}
            </div>

            {/* Metadata Row */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-2 border-t border-[#DCE8F5]/80 dark:border-slate-700/70">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#838899] dark:text-slate-400">
                  Mã nhân viên
                </div>
                <div className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono truncate">
                  @{liveUser.account}
                </div>
              </div>

              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#838899] dark:text-slate-400">
                  Vai trò
                </div>
                <div className="mt-0.5">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${getRoleBadgeClasses(
                      userRole
                    )}`}
                  >
                    {userRole === 'Admin' ? (
                      <ShieldCheck className="w-3 h-3" />
                    ) : userRole === 'Leader' || userRole === 'Advisor' ? (
                      <Award className="w-3 h-3" />
                    ) : (
                      <Briefcase className="w-3 h-3" />
                    )}
                    {userRole}
                  </span>
                </div>
              </div>

              {(userEmail || liveUser.email) && (
                <div className="min-w-0 col-span-2 sm:col-span-1">
                  <div className="text-[11px] font-medium text-[#838899] dark:text-slate-400">
                    Email
                  </div>
                  <a
                    href={`mailto:${userEmail || liveUser.email}`}
                    className="text-[13px] font-medium text-[#1890FF] hover:underline truncate block"
                    title={userEmail || liveUser.email}
                  >
                    {userEmail || liveUser.email}
                  </a>
                </div>
              )}

              {canViewPrivateInfo && (userPhone || liveUser.phone) && (
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[#838899] dark:text-slate-400">
                    Số điện thoại
                  </div>
                  <div className="text-[13px] font-semibold text-[#1890FF] font-mono truncate">
                    {userPhone || liveUser.phone}
                  </div>
                </div>
              )}

              {(() => {
                const effOnboard = normalizeOnboardDate(userOnboardDate || liveUser.onboardDate);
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

              {(userTelegramAccount || liveUser.telegramAccount) && (
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[#838899] dark:text-slate-400">
                    Telegram
                  </div>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-[13px] font-semibold text-[#1890FF] font-mono truncate">
                      @{(userTelegramAccount || liveUser.telegramAccount || '').replace(/^@+/, '')}
                    </span>
                    {liveUser.telegramUserId && (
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

      {/* Temp Password Banner (Admin / PO only) */}
      {canViewTempPassword && liveUser.firstLoginCompleted === false && liveUser.tempPassword && (
        <div className="bg-[#FFF7E6] dark:bg-amber-950/35 border border-[#FFD591] dark:border-amber-800/60 rounded-[14px] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[12.5px]">
          <div className="flex items-center gap-2.5 min-w-0">
            <KeyRound className="w-4 h-4 text-[#FA8C16] shrink-0" />
            <div className="min-w-0">
              <span className="font-semibold text-[#AD4E00] dark:text-amber-200">
                Chưa đổi mật khẩu lần đầu · MK tạm:{' '}
              </span>
              <span className="font-mono font-bold text-[#AD4E00] dark:text-amber-300 bg-white/80 dark:bg-slate-900 px-2 py-0.5 rounded border border-[#FFD591] dark:border-amber-700">
                {liveUser.tempPassword}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              handleCopyAllInfo(liveUser.account, userName || liveUser.name, liveUser.tempPassword!)
            }
            className="h-[32px] px-3 bg-[#FA8C16] hover:bg-[#FFA940] text-white rounded-[8px] font-semibold text-[12px] inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            {copiedField === 'all' ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedField === 'all' ? 'Đã chép' : 'Sao chép thông tin'}</span>
          </button>
        </div>
      )}

      {/* Feedback Banners */}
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
                setErrorMsg('');
                setSuccessMsg('');
              }}
              className={`relative pb-2.5 text-[13.5px] whitespace-nowrap transition cursor-pointer inline-flex items-center gap-1.5 ${
                active
                  ? 'text-[#1890FF] font-semibold'
                  : 'text-[#5B6070] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200 font-medium'
              }`}
            >
              <span>{tab.label}</span>
              {tab.id === 'PERMISSIONS' && hasUnsavedPermissionChanges && (
                <span className="w-1.5 h-1.5 rounded-full bg-[#FA8C16]" />
              )}
              {active && (
                <span className="absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full bg-[#1890FF]" />
              )}
            </button>
          );
        })}
      </div>

      {/* Main form wraps all tabs so Admin "Lưu thay đổi" in footer always submits cleanly */}
      <form id="user-detail-modal-form" onSubmit={handleSaveUser} className="space-y-4">
        {/* TAB 1: OVERVIEW */}
        {activeTab === 'OVERVIEW' && (
          <div className="space-y-4">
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
                    percent={
                      totalTasksCount > 0 ? completionRate : Math.min(100, currentWeekEffort * 5)
                    }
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
                            {formatProfileShortDate(t.updatedAt || t.lastSubmittedAt || t.createdAt)}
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

        {/* TAB 2: PERSONAL */}
        {activeTab === 'PERSONAL' && !isEditingProfile && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                    Thông tin cá nhân
                  </h3>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setIsEditingProfile(true)}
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
                      {userName || liveUser.name}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5">
                      Mã nhân viên
                    </div>
                    <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono">
                      @{liveUser.account}
                    </div>
                  </div>
                  {(userBirthDate || liveUser.birthDate) && (
                    <div>
                      <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3" /> Năm sinh
                      </div>
                      <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                        {userBirthDate || liveUser.birthDate}
                      </div>
                    </div>
                  )}
                  {(() => {
                    const effOnboard = normalizeOnboardDate(userOnboardDate || liveUser.onboardDate);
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
                  {(userEmail || liveUser.email) && (
                    <div className="min-w-0">
                      <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                        <Mail className="w-3 h-3" /> Email
                      </div>
                      <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                        {userEmail || liveUser.email}
                      </div>
                    </div>
                  )}
                  {canViewPrivateInfo && (userPhone || liveUser.phone) && (
                    <div>
                      <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                        <Phone className="w-3 h-3" /> Số điện thoại
                      </div>
                      <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono">
                        {userPhone || liveUser.phone}
                      </div>
                    </div>
                  )}
                  {(userTelegramAccount || liveUser.telegramAccount) && (
                    <div>
                      <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                        <Send className="w-3 h-3 text-[#1890FF]" /> Telegram
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13.5px] font-semibold text-[#1890FF] font-mono">
                          @{(userTelegramAccount || liveUser.telegramAccount || '').replace(/^@+/, '')}
                        </span>
                        {liveUser.telegramUserId && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#E6FCF5] text-[#088E6A] font-semibold border border-[#96F2D7]">
                            Đã gắn ID
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                    Vị trí chuyên môn &amp; Kỹ năng
                  </h3>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('PERMISSIONS')}
                      className="text-[12px] font-medium text-[#1890FF] hover:underline cursor-pointer"
                    >
                      Phân quyền
                    </button>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="text-[11.5px] text-[#838899] dark:text-slate-400">
                    Team / Chuyên môn
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {selectedSpecs.map((spec) => {
                      const matched = roles.find((r) => r.code === spec);
                      const specRole = specRoles[spec] || getUserRoleInSpec(liveUser, spec);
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

            {canViewPrivateInfo &&
              (userCccd || liveUser.cccd || userBankAccount || liveUser.bankAccount) && (
                <div className="rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-3">
                  <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                    Định danh &amp; Thanh toán
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {(userCccd || liveUser.cccd) && (
                      <div>
                        <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                          <IdCard className="w-3.5 h-3.5" /> Số căn cước (CCCD)
                        </div>
                        <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono">
                          {userCccd || liveUser.cccd}
                        </div>
                      </div>
                    )}
                    {(userBankAccount || liveUser.bankAccount) && (
                      <div>
                        <div className="text-[11.5px] text-[#838899] dark:text-slate-400 mb-0.5 inline-flex items-center gap-1">
                          <CreditCard className="w-3.5 h-3.5" /> Tài khoản ngân hàng thụ hưởng
                        </div>
                        <div className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 font-mono">
                          {userBankAccount || liveUser.bankAccount}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
          </div>
        )}

        {/* TAB 2 EDIT MODE (Admin Only) */}
        {activeTab === 'PERSONAL' && isEditingProfile && isAdmin && (
          <div className="rounded-[16px] bg-white dark:bg-slate-900 border border-[#BAE0FF] dark:border-sky-800/70 p-4 sm:p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#F1F5F9] dark:border-slate-800">
              <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100 flex items-center gap-2">
                <Edit2 className="w-4 h-4 text-[#1890FF]" />
                Chỉnh sửa hồ sơ nhân sự
              </h3>
              <button
                type="button"
                onClick={() => {
                  const snapshot = lastSavedSnapshotRef.current;
                  const baseUser = snapshot || liveUser;
                  const isProfileDirty =
                    userName.trim() !== (baseUser.name || '') ||
                    userPhone.trim() !== (baseUser.phone || '') ||
                    userEmail.trim() !== (baseUser.email || '') ||
                    userCccd.trim() !== (baseUser.cccd || '') ||
                    userBirthDate.trim() !==
                      (baseUser.birthDate ? String(baseUser.birthDate) : '') ||
                    normalizeOnboardDate(userOnboardDate) !==
                      normalizeOnboardDate(baseUser.onboardDate) ||
                    userBankAccount.trim() !== (baseUser.bankAccount || '') ||
                    userTechnologies.trim() !== (baseUser.technologies || '');

                  const resetFields = () => {
                    setUserName(baseUser.name || '');
                    setUserPhone(baseUser.phone || '');
                    setUserEmail(baseUser.email || '');
                    setUserCccd(baseUser.cccd || '');
                    setUserBirthDate(baseUser.birthDate ? String(baseUser.birthDate) : '');
                    setUserOnboardDate(normalizeOnboardDate(baseUser.onboardDate));
                    setUserBankAccount(baseUser.bankAccount || '');
                    setUserTechnologies(baseUser.technologies || '');
                    setIsEditingProfile(false);
                    setErrorMsg('');
                  };

                  if (isProfileDirty) {
                    confirmDialog({
                      title: 'Hủy chỉnh sửa hồ sơ',
                      message:
                        'Các thông tin bạn vừa nhập sẽ không được lưu. Bạn có chắc chắn muốn hủy chỉnh sửa không?',
                      confirmText: 'Hủy thay đổi',
                      cancelText: 'Tiếp tục sửa',
                      type: 'warning',
                      onConfirm: resetFields,
                    });
                  } else {
                    resetFields();
                  }
                }}
                className="flex items-center gap-1 px-2.5 py-1 text-[#5B6070] hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold rounded-lg border border-[#E2E8F0] dark:border-slate-700 transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Hủy</span>
              </button>
            </div>

            {/* Quick Sheet Paste Bar */}
            <div className="bg-[#F0F7FF] dark:bg-sky-950/30 border border-[#BAE0FF] dark:border-sky-800/60 rounded-[12px] p-2.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 text-xs">
              <div className="flex items-center gap-1.5 text-[#096DD9] dark:text-sky-300 font-semibold shrink-0">
                <FileSpreadsheet className="w-4 h-4" />
                <span>Dán từ Sheet:</span>
              </div>
              <input
                type="text"
                placeholder="Dán (Ctrl + V) dòng thông tin copy từ Google Sheet để tự động điền..."
                onPaste={(e) => {
                  const text = e.clipboardData.getData('text');
                  if (text) {
                    e.preventDefault();
                    const parsed = parseSheetRow(text, roles);
                    if (parsed) {
                      if (parsed.name) setUserName(parsed.name);
                      if (parsed.phone) setUserPhone(parsed.phone);
                      if (parsed.email) setUserEmail(parsed.email);
                      if (parsed.cccd) setUserCccd(parsed.cccd);
                      if (parsed.birthDate) setUserBirthDate(parsed.birthDate);
                      if (parsed.onboardDate) setUserOnboardDate(parsed.onboardDate);
                      if (parsed.bankAccount) setUserBankAccount(parsed.bankAccount);
                      if (parsed.technologies) setUserTechnologies(parsed.technologies);
                      if (parsed.specializations.length > 0)
                        setSelectedSpecs(parsed.specializations);
                      if (parsed.role) setUserRole(parsed.role);
                      setSuccessMsg(
                        `Đã trích xuất thông tin từ Sheet cho ${parsed.name || liveUser.name}!`
                      );
                      setTimeout(() => setSuccessMsg(''), 3000);
                    } else {
                      setErrorMsg('Không thể nhận diện định dạng dòng từ Sheet.');
                      setTimeout(() => setErrorMsg(''), 3000);
                    }
                  }
                }}
                className="flex-1 bg-white dark:bg-slate-900 border border-[#BAE0FF] dark:border-sky-800 rounded-[8px] px-2.5 py-1.5 text-xs focus:outline-none focus:border-[#1890FF]"
              />
              <button
                type="button"
                onClick={async () => {
                  try {
                    const text = await navigator.clipboard.readText();
                    if (text) {
                      const parsed = parseSheetRow(text, roles);
                      if (parsed) {
                        if (parsed.name) setUserName(parsed.name);
                        if (parsed.phone) setUserPhone(parsed.phone);
                        if (parsed.email) setUserEmail(parsed.email);
                        if (parsed.cccd) setUserCccd(parsed.cccd);
                        if (parsed.birthDate) setUserBirthDate(parsed.birthDate);
                        if (parsed.onboardDate) setUserOnboardDate(parsed.onboardDate);
                        if (parsed.bankAccount) setUserBankAccount(parsed.bankAccount);
                        if (parsed.technologies) setUserTechnologies(parsed.technologies);
                        if (parsed.specializations.length > 0)
                          setSelectedSpecs(parsed.specializations);
                        if (parsed.role) setUserRole(parsed.role);
                        setSuccessMsg(
                          `Đã trích xuất thông tin từ Sheet cho ${parsed.name || liveUser.name}!`
                        );
                        setTimeout(() => setSuccessMsg(''), 3000);
                      }
                    }
                  } catch {}
                }}
                className="px-3 py-1.5 bg-[#1890FF] hover:bg-[#40A9FF] text-white rounded-[8px] text-xs font-semibold shrink-0 flex items-center justify-center gap-1 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Dán Clipboard</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                  Họ &amp; Tên <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  required
                  className={inputBaseClass}
                />
              </div>
              <div>
                <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                  Số điện thoại
                </label>
                <input
                  type="text"
                  value={userPhone}
                  onChange={(e) => setUserPhone(e.target.value)}
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
              <div>
                <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                  Gmail / Email
                </label>
                <input
                  type="email"
                  value={userEmail}
                  onChange={(e) => setUserEmail(e.target.value)}
                  className={inputBaseClass}
                />
              </div>
              <div>
                <label className="text-[11.5px] font-semibold text-[#1890FF] block mb-1">
                  Account Telegram
                </label>
                <input
                  type="text"
                  value={userTelegramAccount}
                  onChange={(e) => setUserTelegramAccount(e.target.value)}
                  placeholder="VD: @lichbich"
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
              <div>
                <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                  Số căn cước (CCCD)
                </label>
                <input
                  type="text"
                  value={userCccd}
                  onChange={(e) => setUserCccd(e.target.value)}
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
              <div>
                <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                  Năm sinh
                </label>
                <input
                  type="text"
                  value={userBirthDate}
                  onChange={(e) => setUserBirthDate(e.target.value)}
                  placeholder="YYYY"
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
              <div>
                <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                  Ngày onboard
                </label>
                <DatePicker
                  value={userOnboardDate}
                  onChange={setUserOnboardDate}
                  placeholder="Chọn ngày onboard..."
                  size="lg"
                  buttonClassName="h-[38px] text-[13px]"
                />
              </div>
              <div>
                <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                  Tài khoản ngân hàng thụ hưởng
                </label>
                <input
                  type="text"
                  value={userBankAccount}
                  onChange={(e) => setUserBankAccount(e.target.value)}
                  className={`${inputBaseClass} font-mono`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1">
                  Kỹ năng / Công nghệ (cách nhau bằng dấu phẩy)
                </label>
                <input
                  type="text"
                  value={userTechnologies}
                  onChange={(e) => setUserTechnologies(e.target.value)}
                  placeholder="ReactJS, Next.js, Figma, BA..."
                  className={inputBaseClass}
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: JOB & ACHIEVEMENTS */}
        {activeTab === 'JOB' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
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
                            Chốt ngày {formatProfileShortDate(item.archivedAt)}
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

              <div className="lg:col-span-5 rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                    Chuyên môn &amp; Kỹ năng
                  </h3>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('PERMISSIONS')}
                      className="text-[12px] font-medium text-[#1890FF] hover:underline cursor-pointer"
                    >
                      Sửa
                    </button>
                  )}
                </div>

                <div className="space-y-2.5">
                  {selectedSpecs.map((spec) => {
                    const matched = roles.find((r) => r.code === spec);
                    const specRole = specRoles[spec] || getUserRoleInSpec(liveUser, spec);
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

        {/* TAB 4: PERMISSIONS & ROLE MATRIX */}
        {activeTab === 'PERMISSIONS' && (
          <div className="rounded-[16px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 shadow-[0_1px_3px_rgba(29,32,42,0.03)] space-y-4">
            <div className="flex items-center justify-between border-b border-[#F1F5F9] dark:border-slate-800 pb-3">
              <h3 className="text-[14.5px] font-semibold text-[#1D202A] dark:text-slate-100 flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#1890FF]" />
                {isAdmin
                  ? 'Quản lý phân quyền & vai trò chuyên môn'
                  : 'Phân quyền & vị trí chuyên môn'}
              </h3>
              {isAdmin && (
                <span className="text-[11px] font-semibold text-[#1890FF] bg-[#E6F7FF] dark:bg-sky-950/50 px-2.5 py-0.5 rounded-full">
                  Admin Only
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-[12px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1.5">
                  Cấp phân quyền tổng thể (System Level)
                </label>
                {isAdmin ? (
                  <Dropdown
                    value={userRole}
                    onChange={(newRole) => handleUserRoleChange(newRole as UserRole)}
                    options={[
                      { value: 'Leader', label: 'Leader (Trưởng nhóm)' },
                      { value: 'Advisor', label: 'Advisor (Cố vấn)' },
                      { value: 'Member', label: 'Member (Thành viên)' },
                      { value: 'Admin', label: 'Admin (Quản trị)' },
                    ]}
                    className="w-full"
                    buttonClassName="h-[38px] px-3 text-[13px] bg-[#F8FAFC] dark:bg-slate-800 border-[#E2E8F0] dark:border-slate-700 font-semibold text-[#1D202A] dark:text-slate-100 rounded-[10px]"
                  />
                ) : (
                  <div className="h-[38px] px-3 bg-[#F8FAFC] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 rounded-[10px] text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 flex items-center">
                    {userRole}
                  </div>
                )}
              </div>

              <div>
                <label className="text-[12px] font-semibold text-[#5B6070] dark:text-slate-300 block mb-1.5">
                  Staff Code (Username)
                </label>
                <div className="h-[38px] px-3 bg-[#F8FAFC] dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 rounded-[10px] text-[13px] font-mono font-semibold text-[#1890FF] flex items-center">
                  @{liveUser.account}
                </div>
              </div>

              <div className="sm:col-span-2 space-y-2 pt-1">
                <label className="text-[12px] font-semibold text-[#5B6070] dark:text-slate-300 block">
                  Vị trí chuyên môn kiêm nhiệm
                </label>
                <div className="flex flex-wrap gap-2">
                  {roles.map((r) => {
                    const isChecked = selectedSpecs.includes(r.code);
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => toggleSpec(r.code)}
                        disabled={!isAdmin}
                        className={`px-3 py-1.5 rounded-[10px] border text-[12px] font-semibold transition flex items-center gap-1.5 ${
                          isChecked
                            ? 'bg-[#1890FF] text-white border-[#1890FF] shadow-xs'
                            : 'bg-[#F8FAFC] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 border-[#E2E8F0] dark:border-slate-700 hover:border-[#1890FF]'
                        } ${!isAdmin ? 'cursor-default opacity-85' : 'cursor-pointer active:scale-95'}`}
                      >
                        {isChecked ? (
                          <CheckSquare className="w-3.5 h-3.5" />
                        ) : (
                          <Square className="w-3.5 h-3.5 opacity-60" />
                        )}
                        <span>
                          {r.name && r.name.trim().toLowerCase() !== r.code.trim().toLowerCase()
                            ? `${r.code} (${r.name})`
                            : r.code}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedSpecs.length > 0 && userRole !== 'Admin' && (
                <div className="sm:col-span-2 pt-3 space-y-2.5 border-t border-[#F1F5F9] dark:border-slate-800">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                    <label className="text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                      Vai trò riêng cho từng nghiệp vụ chuyên môn
                    </label>
                    <span className="text-[11px] text-[#838899] dark:text-slate-400">
                      Team mới thêm mặc định là Member
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {selectedSpecs.map((spec) => {
                      const currentSpecRole = specRoles[spec] || userRole || 'Member';
                      const rObj = roles.find((r) => r.code === spec);
                      return (
                        <div
                          key={spec}
                          className="bg-[#F8FAFC] dark:bg-slate-800/70 border border-[#E2E8F0] dark:border-slate-700 rounded-[12px] p-3 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[12.5px] text-[#1D202A] dark:text-slate-100 flex items-center gap-1.5 min-w-0">
                              <span className="font-mono text-[#096DD9] dark:text-sky-300 bg-[#E6F7FF] dark:bg-sky-950/60 px-2 py-0.5 rounded text-[11.5px] font-bold shrink-0">
                                {spec}
                              </span>
                              {rObj?.name && rObj.name !== spec && (
                                <span className="text-[11px] text-[#838899] truncate">
                                  ({rObj.name})
                                </span>
                              )}
                            </span>
                            <span
                              className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full border shrink-0 ${getRoleBadgeClasses(
                                currentSpecRole
                              )}`}
                            >
                              {currentSpecRole}
                            </span>
                          </div>

                          {isAdmin && (
                            <div className="grid grid-cols-3 gap-1.5">
                              {(['Leader', 'Advisor', 'Member'] as UserRole[]).map((rOption) => {
                                const isSelected = currentSpecRole === rOption;
                                return (
                                  <button
                                    key={rOption}
                                    type="button"
                                    onClick={() => handleSpecRoleChange(spec, rOption)}
                                    className={`py-1.5 px-2 rounded-[8px] text-[11.5px] border font-semibold transition cursor-pointer ${
                                      isSelected
                                        ? rOption === 'Leader'
                                          ? 'bg-[#FA8C16] text-white border-[#FA8C16]'
                                          : rOption === 'Advisor'
                                          ? 'bg-[#0AB185] text-white border-[#0AB185]'
                                          : 'bg-[#1890FF] text-white border-[#1890FF]'
                                        : 'bg-white dark:bg-slate-900 text-[#5B6070] dark:text-slate-300 border-[#E2E8F0] dark:border-slate-700 hover:border-[#1890FF]'
                                    }`}
                                  >
                                    {rOption}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </form>
    </Modal>
  );
};

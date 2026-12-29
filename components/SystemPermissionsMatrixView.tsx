'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useApp } from '../context/AppContext';
import {
  UserRole,
  User,
  RoleItem,
  isUserAdminOrPO,
  isUserDisabled,
  getUserRoleInSpec,
} from '../types/task';
import {
  SYSTEM_FEATURE_CATEGORIES,
  SystemFeatureDefinition,
  SystemPermissionsMatrix,
  PermissionAuditLogEntry,
  getDefaultPermissionsMatrix,
  getEffectiveRolePermission,
  getEffectiveTeamPermission,
  getEffectiveTeamRolePermission,
  resolveUserFeaturePermission,
  checkUserSystemPermission,
  isAdminOnlyGovernanceFeature,
  isRootAdminAccount,
  isRootAdminOnlyFeature,
  getVisibleSystemFeatures,
  preserveRootAdminOnlyPermissions,
  computePermissionsDiffLogs,
} from '../lib/permissionsHelper';
import {
  ShieldCheck,
  Search,
  Bot,
  Video,
  CheckSquare,
  Ticket,
  Settings,
  Users,
  Lock,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Save,
  History,
  ArrowLeft,
  Crown,
  Award,
  Info,
  SlidersHorizontal,
  Shield,
  ArrowRight,
  CheckCircle2,
  UserCog,
  Check,
  Minus,
  Table2,
} from 'lucide-react';
import { UserAvatar } from './common/UserAvatar';
import { SahoCheckbox } from './common/SahoControls';
import { SahoTooltip } from './common/SahoTooltip';
import { Dropdown } from './common/Dropdown';
import { Modal } from './common/Modal';
import { sahoToast } from './common/SahoToast';

type TopTab = 'MATRIX' | 'MEMBERS' | 'AUDIT';
type CategoryFilter = 'ALL' | 'ai' | 'meetings' | 'tasks' | 'tickets' | 'admin';
type MemberFilter = 'ALL' | 'OVERRIDDEN' | 'AI_ALLOWED' | 'MEETING_ALLOWED';
type AuditTypeFilter = 'ALL' | 'role' | 'team' | 'team-role' | 'member' | 'reset';

type SelectedTarget =
  | { kind: 'role'; role: UserRole }
  | { kind: 'team'; specCode: string }
  | { kind: 'team-role'; specCode: string; roleLevel: UserRole };

const NON_ADMIN_LEVELS: UserRole[] = ['Leader', 'Advisor', 'Member'];

function getRoleAccentHex(color?: string): string {
  switch ((color || '').toLowerCase()) {
    case 'purple':
      return '#722ED1';
    case 'amber':
    case 'orange':
      return '#FA8C16';
    case 'emerald':
    case 'green':
      return '#0AB185';
    case 'rose':
    case 'red':
      return '#FF4D4F';
    case 'indigo':
      return '#2F54EB';
    case 'cyan':
      return '#13C2C2';
    case 'slate':
      return '#64748B';
    default:
      return '#1890FF';
  }
}

function getLevelColorHex(role: UserRole): string {
  if (role === 'Admin') return '#FF4D4F';
  if (role === 'Leader') return '#FA8C16';
  if (role === 'Advisor') return '#0AB185';
  return '#1890FF';
}

function getLevelLabelVi(role: UserRole): string {
  if (role === 'Admin') return 'Admin (Owner)';
  if (role === 'Leader') return 'Leader';
  if (role === 'Advisor') return 'Advisor';
  return 'Member';
}

function getCategoryIcon(catKey: string) {
  switch (catKey) {
    case 'ai':
      return <Bot className="w-4 h-4 text-[#722ED1]" />;
    case 'meetings':
      return <Video className="w-4 h-4 text-[#0AB185]" />;
    case 'tasks':
      return <CheckSquare className="w-4 h-4 text-[#1890FF]" />;
    case 'tickets':
      return <Ticket className="w-4 h-4 text-[#FA8C16]" />;
    default:
      return <Settings className="w-4 h-4 text-[#FF4D4F]" />;
  }
}

function getCategoryShortLabel(catKey: string): string {
  switch (catKey) {
    case 'ai':
      return 'AI';
    case 'meetings':
      return 'Phòng họp';
    case 'tasks':
      return 'Task';
    case 'tickets':
      return 'Ticket';
    default:
      return 'Hệ thống';
  }
}

function formatDateTimeVi(ts?: number): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function countNonEmptyOverrides(
  map?: Record<string, boolean>,
  allowedFeatureKeys?: Set<string>
): number {
  if (!map) return 0;
  return Object.entries(map).filter(
    ([k, v]) => v !== undefined && (!allowedFeatureKeys || allowedFeatureKeys.has(k))
  ).length;
}

function countTeamTotalOverrides(
  specCode: string,
  matrix: SystemPermissionsMatrix,
  allowedFeatureKeys?: Set<string>
): { teamCount: number; levelCount: number; total: number } {
  const teamEntry = Object.entries(matrix.teamOverrides || {}).find(
    ([k]) => k.trim().toLowerCase() === specCode.trim().toLowerCase()
  )?.[1];
  const teamCount = countNonEmptyOverrides(teamEntry, allowedFeatureKeys);

  const teamRoleEntry = Object.entries(matrix.teamRoleOverrides || {}).find(
    ([k]) => k.trim().toLowerCase() === specCode.trim().toLowerCase()
  )?.[1];
  let levelCount = 0;
  if (teamRoleEntry) {
    NON_ADMIN_LEVELS.forEach((lvl) => {
      levelCount += countNonEmptyOverrides(teamRoleEntry[lvl], allowedFeatureKeys);
    });
  }
  return { teamCount, levelCount, total: teamCount + levelCount };
}

function getUserOverrideStats(
  account: string,
  matrix: SystemPermissionsMatrix,
  allowedFeatureKeys?: Set<string>
): { granted: number; revoked: number; total: number } {
  const entry = Object.entries(matrix.userOverrides || {}).find(
    ([k]) => k.trim().toLowerCase() === account.trim().toLowerCase()
  )?.[1];
  if (!entry) return { granted: 0, revoked: 0, total: 0 };
  let granted = 0;
  let revoked = 0;
  Object.entries(entry).forEach(([k, v]) => {
    if (allowedFeatureKeys && !allowedFeatureKeys.has(k)) return;
    if (v === true) granted++;
    else if (v === false) revoked++;
  });
  return { granted, revoked, total: granted + revoked };
}

function cloneMatrix(m: SystemPermissionsMatrix): SystemPermissionsMatrix {
  return {
    rolePermissions: JSON.parse(JSON.stringify(m.rolePermissions || {})),
    teamOverrides: JSON.parse(JSON.stringify(m.teamOverrides || {})),
    teamRoleOverrides: JSON.parse(JSON.stringify(m.teamRoleOverrides || {})),
    userOverrides: JSON.parse(JSON.stringify(m.userOverrides || {})),
    auditLogs: Array.isArray(m.auditLogs) ? [...m.auditLogs] : [],
    updatedAt: m.updatedAt,
    updatedBy: m.updatedBy,
  };
}

interface SystemPermissionsMatrixViewProps {
  actionsRef?: React.MutableRefObject<{ resetToDefaults: () => void; save: () => void } | null>;
  onStateChange?: (state: { isDirty: boolean; isSaving: boolean }) => void;
}

export const SystemPermissionsMatrixView: React.FC<SystemPermissionsMatrixViewProps> = ({
  actionsRef,
  onStateChange,
}) => {
  const {
    users,
    roles,
    currentUser,
    systemPermissions,
    updateSystemPermissions,
    confirmDialog,
  } = useApp();

  const isRootAdmin = isRootAdminAccount(currentUser);
  const isStrictAdmin =
    currentUser?.role === 'Admin' || isRootAdmin;
  const visibleFeatures = useMemo(
    () => getVisibleSystemFeatures(currentUser),
    [currentUser]
  );
  const visibleFeatureKeys = useMemo(
    () => new Set(visibleFeatures.map((f) => f.key)),
    [visibleFeatures]
  );
  const canEditPermissions =
    isStrictAdmin ||
    isUserAdminOrPO(currentUser) ||
    checkUserSystemPermission(currentUser, 'permissions_manage', systemPermissions);

  const [topTab, setTopTab] = useState<TopTab>('MATRIX');
  const [matrixState, setMatrixState] = useState<SystemPermissionsMatrix>(() =>
    cloneMatrix(systemPermissions || getDefaultPermissionsMatrix())
  );
  const [baseSavedMatrix, setBaseSavedMatrix] = useState<SystemPermissionsMatrix>(() =>
    cloneMatrix(systemPermissions || getDefaultPermissionsMatrix())
  );
  const [isSaving, setIsSaving] = useState(false);
  const [showDefaultsModal, setShowDefaultsModal] = useState(false);

  // Left sidebar & target selection (Tab 1)
  const [roleSearch, setRoleSearch] = useState('');
  const [selectedTarget, setSelectedTarget] = useState<SelectedTarget>({
    kind: 'role',
    role: 'Leader',
  });
  const [expandedTeams, setExpandedTeams] = useState<Set<string>>(() => new Set());
  const [detailMode, setDetailMode] = useState<'PERMISSIONS' | 'MEMBERS'>('PERMISSIONS');

  // Module tree state (reused for matrix & member override editor)
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(
    () => new Set(SYSTEM_FEATURE_CATEGORIES.map((c) => c.key))
  );

  // Member directory & inline override editor
  const [memberSearch, setMemberSearch] = useState('');
  const [memberFilter, setMemberFilter] = useState<MemberFilter>('ALL');
  const [memberTeamFilter, setMemberTeamFilter] = useState<string>('ALL');
  const [editingMemberAccount, setEditingMemberAccount] = useState<string | null>(null);

  // Audit log filters
  const [auditSearch, setAuditSearch] = useState('');
  const [auditTypeFilter, setAuditTypeFilter] = useState<AuditTypeFilter>('ALL');

  // Sync from context when remote snapshot updates
  useEffect(() => {
    const next = cloneMatrix(systemPermissions || getDefaultPermissionsMatrix());
    setMatrixState(next);
    setBaseSavedMatrix(next);
  }, [systemPermissions]);

  const activeUsers = useMemo(
    () =>
      users
        .filter((u) => !isUserDisabled(u))
        .sort((a, b) => {
          const rank = (r?: string) =>
            r === 'Admin' ? 1 : r === 'Leader' ? 2 : r === 'Advisor' ? 3 : 4;
          const diff = rank(a.role) - rank(b.role);
          if (diff !== 0) return diff;
          return (a.name || a.account).localeCompare(b.name || b.account, 'vi');
        }),
    [users]
  );

  const sortedRoles = useMemo<RoleItem[]>(
    () => [...roles].sort((a, b) => (a.order || 0) - (b.order || 0)),
    [roles]
  );

  // Derive dirty state directly from actual diff so reverting any checkbox clears `isDirty` immediately
  const pendingDiffLogs = useMemo(
    () =>
      computePermissionsDiffLogs(
        baseSavedMatrix,
        matrixState,
        currentUser,
        sortedRoles,
        users,
        visibleFeatures
      ),
    [baseSavedMatrix, matrixState, currentUser, sortedRoles, users, visibleFeatures]
  );
  const isDirty = pendingDiffLogs.length > 0;

  useEffect(() => {
    onStateChange?.({ isDirty, isSaving });
  }, [isDirty, isSaving, onStateChange]);

  const canModifyFeature = useCallback(
    (featureKey: string): boolean => {
      if (!canEditPermissions) return false;
      if (isRootAdminOnlyFeature(featureKey)) return isRootAdmin;
      if (isStrictAdmin) return true;
      return !isAdminOnlyGovernanceFeature(featureKey);
    },
    [canEditPermissions, isRootAdmin, isStrictAdmin]
  );

  const getUsersForRole = useCallback(
    (role: UserRole) => activeUsers.filter((u) => (u.role || 'Member') === role),
    [activeUsers]
  );

  const getUsersForTeam = useCallback(
    (specCode: string) => {
      const lower = specCode.trim().toLowerCase();
      return activeUsers.filter(
        (u) =>
          u.role !== 'Admin' &&
          (u.specializations || []).some((s) => s.trim().toLowerCase() === lower)
      );
    },
    [activeUsers]
  );

  const getUsersForTeamRole = useCallback(
    (specCode: string, roleLevel: UserRole) => {
      const lower = specCode.trim().toLowerCase();
      return activeUsers.filter(
        (u) =>
          u.role !== 'Admin' &&
          (u.specializations || []).some((s) => s.trim().toLowerCase() === lower) &&
          getUserRoleInSpec(u, specCode) === roleLevel
      );
    },
    [activeUsers]
  );

  // Members matching currently selected target in left sidebar
  const selectedTargetMembers = useMemo(() => {
    if (selectedTarget.kind === 'role') return getUsersForRole(selectedTarget.role);
    if (selectedTarget.kind === 'team') return getUsersForTeam(selectedTarget.specCode);
    return getUsersForTeamRole(selectedTarget.specCode, selectedTarget.roleLevel);
  }, [selectedTarget, getUsersForRole, getUsersForTeam, getUsersForTeamRole]);

  const editingMemberUser = useMemo(() => {
    if (!editingMemberAccount) return null;
    const lower = editingMemberAccount.trim().toLowerCase();
    return activeUsers.find((u) => u.account.trim().toLowerCase() === lower) || null;
  }, [editingMemberAccount, activeUsers]);

  // -------------------------------------------------------------------------
  // Save & Reset handlers (wired to both header buttons & actionsRef)
  // -------------------------------------------------------------------------
  const handleSave = useCallback(async () => {
    if (!canEditPermissions || isSaving || !isDirty) return;
    setIsSaving(true);
    try {
      const nextLogs = [...pendingDiffLogs, ...(matrixState.auditLogs || [])].slice(0, 100);
      const payload: SystemPermissionsMatrix = {
        ...matrixState,
        auditLogs: nextLogs,
      };
      await updateSystemPermissions(payload);
      setBaseSavedMatrix(cloneMatrix(payload));
      setMatrixState(cloneMatrix(payload));
      sahoToast.success(
        pendingDiffLogs.length > 0
          ? `Đã lưu phân quyền & ghi nhận ${pendingDiffLogs.length} thay đổi vào nhật ký.`
          : 'Đã lưu cấu hình phân quyền.'
      );
    } catch (err) {
      console.error('Save permissions failed:', err);
      sahoToast.error('Không thể lưu cấu hình phân quyền. Vui lòng thử lại.');
    } finally {
      setIsSaving(false);
    }
  }, [
    canEditPermissions,
    isSaving,
    isDirty,
    pendingDiffLogs,
    matrixState,
    updateSystemPermissions,
  ]);

  const handleResetToDefaults = useCallback(() => {
    if (!isStrictAdmin) {
      sahoToast.info('Chỉ Admin mới có quyền khôi phục toàn bộ ma trận về mặc định chuẩn.');
      return;
    }
    confirmDialog({
      title: 'Khôi phục phân quyền mặc định?',
      message:
        'Toàn bộ tùy chỉnh vai trò, team và ghi đè thành viên sẽ quay về cấu hình mặc định ban đầu. Lịch sử Audit Log vẫn được giữ lại.',
      confirmText: 'Khôi phục',
      cancelText: 'Hủy',
      type: 'warning',
      onConfirm: async () => {
        setIsSaving(true);
        try {
          const fresh = getDefaultPermissionsMatrix();
          const nextFresh = isRootAdmin
            ? fresh
            : preserveRootAdminOnlyPermissions(baseSavedMatrix, fresh);
          const resetLog: PermissionAuditLogEntry = {
            id: `perm-reset-${Date.now()}`,
            timestamp: Date.now(),
            actorAccount: currentUser?.account || 'admin',
            actorName: currentUser?.name || currentUser?.account || 'Admin',
            actorRole: currentUser?.role || 'Admin',
            targetType: 'reset',
            targetId: 'default',
            targetLabel: 'Toàn hệ thống (Khôi phục mặc định)',
            changes: [
              {
                featureKey: 'all',
                featureName: 'Toàn bộ ma trận phân quyền',
                from: 'inherit',
                to: true,
              },
            ],
          };
          const payload: SystemPermissionsMatrix = {
            ...nextFresh,
            auditLogs: [resetLog, ...(matrixState.auditLogs || [])].slice(0, 100),
          };
          await updateSystemPermissions(payload);
          setBaseSavedMatrix(cloneMatrix(payload));
          setMatrixState(cloneMatrix(payload));
          setShowDefaultsModal(false);
          sahoToast.success('Đã khôi phục ma trận phân quyền về mặc định chuẩn.');
        } catch {
          sahoToast.error('Không thể khôi phục mặc định lúc này.');
        } finally {
          setIsSaving(false);
        }
      },
    });
  }, [isStrictAdmin, confirmDialog, currentUser, matrixState.auditLogs, updateSystemPermissions]);

  useEffect(() => {
    if (actionsRef) {
      actionsRef.current = {
        resetToDefaults: handleResetToDefaults,
        save: handleSave,
      };
    }
  }, [actionsRef, handleResetToDefaults, handleSave]);

  // -------------------------------------------------------------------------
  // Permission toggle helpers for Tier 1 (Role), Tier 2a (Team), Tier 2b (Team-Role), Tier 3 (Member)
  // -------------------------------------------------------------------------
  const resolveTargetFeatureState = useCallback(
    (
      target: SelectedTarget,
      featureKey: string,
      matrix: SystemPermissionsMatrix
    ): {
      allowed: boolean;
      isOverridden: boolean;
      sourceLabel: string;
      locked: boolean;
    } => {
      const govLocked = !isStrictAdmin && isAdminOnlyGovernanceFeature(featureKey);

      if (target.kind === 'role') {
        if (target.role === 'Admin') {
          if (isRootAdminOnlyFeature(featureKey)) {
            return {
              allowed: true,
              isOverridden: false,
              sourceLabel: 'Chỉ @admin (Owner gốc)',
              locked: true,
            };
          }
          return {
            allowed: true,
            isOverridden: false,
            sourceLabel: 'Toàn quyền hệ thống',
            locked: true,
          };
        }
        const allowed = getEffectiveRolePermission(target.role, featureKey, matrix);
        const feat = visibleFeatures.find((f) => f.key === featureKey);
        const isDefault = feat ? feat.defaultRoles.includes(target.role) : false;
        return {
          allowed,
          isOverridden: allowed !== isDefault,
          sourceLabel: allowed === isDefault ? 'Mặc định vai trò' : 'Đã tùy chỉnh',
          locked: !canEditPermissions || govLocked,
        };
      }

      if (target.kind === 'team') {
        const res = getEffectiveTeamPermission(target.specCode, featureKey, 'Member', matrix);
        return {
          allowed: res.allowed,
          isOverridden: res.source === 'team',
          sourceLabel:
            res.source === 'team'
              ? res.allowed
                ? 'Ghi đè team: Bật'
                : 'Ghi đè team: Tắt'
              : 'Kế thừa theo vai trò',
          locked: !canEditPermissions || govLocked,
        };
      }

      const res = getEffectiveTeamRolePermission(
        target.specCode,
        target.roleLevel,
        featureKey,
        matrix
      );
      return {
        allowed: res.allowed,
        isOverridden: res.source === 'team-role',
        sourceLabel:
          res.source === 'team-role'
            ? res.allowed
              ? 'Ghi đè cấp team: Bật'
              : 'Ghi đè cấp team: Tắt'
            : res.source === 'team'
            ? `Kế thừa từ team ${target.specCode}`
            : `Kế thừa từ ${target.roleLevel}`,
        locked: !canEditPermissions || govLocked,
      };
    },
    [isStrictAdmin, canEditPermissions, visibleFeatures]
  );

  const setTargetFeatureValue = (
    target: SelectedTarget,
    featureKey: string,
    nextVal: boolean | 'inherit'
  ) => {
    if (!canModifyFeature(featureKey)) return;
    if (target.kind === 'role' && target.role === 'Admin') return;

    setMatrixState((prev) => {
      const next = cloneMatrix(prev);
      if (target.kind === 'role') {
        if (!next.rolePermissions[target.role]) next.rolePermissions[target.role] = {};
        if (nextVal === 'inherit') {
          const feat = visibleFeatures.find((f) => f.key === featureKey);
          next.rolePermissions[target.role][featureKey] = feat
            ? feat.defaultRoles.includes(target.role)
            : false;
        } else {
          next.rolePermissions[target.role][featureKey] = nextVal;
        }
      } else if (target.kind === 'team') {
        if (!next.teamOverrides) next.teamOverrides = {};
        if (!next.teamOverrides[target.specCode]) next.teamOverrides[target.specCode] = {};
        if (nextVal === 'inherit') {
          delete next.teamOverrides[target.specCode][featureKey];
          if (Object.keys(next.teamOverrides[target.specCode]).length === 0) {
            delete next.teamOverrides[target.specCode];
          }
        } else {
          next.teamOverrides[target.specCode][featureKey] = nextVal;
        }
      } else {
        if (!next.teamRoleOverrides) next.teamRoleOverrides = {};
        if (!next.teamRoleOverrides[target.specCode]) {
          next.teamRoleOverrides[target.specCode] = {};
        }
        if (!next.teamRoleOverrides[target.specCode][target.roleLevel]) {
          next.teamRoleOverrides[target.specCode][target.roleLevel] = {};
        }
        if (nextVal === 'inherit') {
          delete next.teamRoleOverrides[target.specCode][target.roleLevel][featureKey];
          if (
            Object.keys(next.teamRoleOverrides[target.specCode][target.roleLevel]).length === 0
          ) {
            delete next.teamRoleOverrides[target.specCode][target.roleLevel];
          }
          if (Object.keys(next.teamRoleOverrides[target.specCode]).length === 0) {
            delete next.teamRoleOverrides[target.specCode];
          }
        } else {
          next.teamRoleOverrides[target.specCode][target.roleLevel][featureKey] = nextVal;
        }
      }
      return next;
    });
  };

  const clearAllOverridesForSelectedTarget = () => {
    if (!canEditPermissions) return;
    setMatrixState((prev) => {
      const next = cloneMatrix(prev);
      if (selectedTarget.kind === 'team' && next.teamOverrides) {
        const entry = next.teamOverrides[selectedTarget.specCode];
        if (entry) {
          Object.keys(entry).forEach((fk) => {
            if (canModifyFeature(fk)) delete entry[fk];
          });
          if (Object.keys(entry).length === 0) delete next.teamOverrides[selectedTarget.specCode];
        }
      } else if (selectedTarget.kind === 'team-role' && next.teamRoleOverrides) {
        const entry = next.teamRoleOverrides[selectedTarget.specCode]?.[selectedTarget.roleLevel];
        if (entry) {
          Object.keys(entry).forEach((fk) => {
            if (canModifyFeature(fk)) delete entry[fk];
          });
          if (Object.keys(entry).length === 0) {
            delete next.teamRoleOverrides[selectedTarget.specCode][selectedTarget.roleLevel];
          }
          if (Object.keys(next.teamRoleOverrides[selectedTarget.specCode]).length === 0) {
            delete next.teamRoleOverrides[selectedTarget.specCode];
          }
        }
      }
      return next;
    });
    sahoToast.info('Đã đưa nhóm này về trạng thái kế thừa (bấm Lưu thay đổi để áp dụng).');
  };

  const setMemberFeatureOverride = (
    user: User,
    featureKey: string,
    nextVal: boolean | 'inherit'
  ) => {
    if (!canModifyFeature(featureKey)) return;
    const isTargetRootAdmin = isRootAdminAccount(user);
    const isTargetAdmin = user.role === 'Admin' || isTargetRootAdmin;
    if (isTargetRootAdmin) return;
    if (isTargetAdmin && !isRootAdminOnlyFeature(featureKey)) return;

    setMatrixState((prev) => {
      const next = cloneMatrix(prev);
      if (!next.userOverrides) next.userOverrides = {};

      // Preserve existing casing if already in map
      const existingKey = Object.keys(next.userOverrides).find(
        (k) => k.trim().toLowerCase() === user.account.trim().toLowerCase()
      );
      const mapKey = existingKey || user.account;

      if (nextVal === 'inherit') {
        if (next.userOverrides[mapKey]) {
          delete next.userOverrides[mapKey][featureKey];
          if (Object.keys(next.userOverrides[mapKey]).length === 0) {
            delete next.userOverrides[mapKey];
          }
        }
        return next;
      }

      // Compute inherited value without Tier 3 override
      const resolved = resolveUserFeaturePermission(user, featureKey, prev);
      if (nextVal === resolved.inheritedAllowed) {
        // Matches inherited state -> keep matrix clean by removing explicit override
        if (next.userOverrides[mapKey]) {
          delete next.userOverrides[mapKey][featureKey];
          if (Object.keys(next.userOverrides[mapKey]).length === 0) {
            delete next.userOverrides[mapKey];
          }
        }
      } else {
        if (!next.userOverrides[mapKey]) next.userOverrides[mapKey] = {};
        next.userOverrides[mapKey][featureKey] = nextVal;
      }

      return next;
    });
  };

  const clearAllMemberOverrides = (user: User) => {
    if (!canEditPermissions) return;
    if (isRootAdminAccount(user)) return;
    setMatrixState((prev) => {
      const next = cloneMatrix(prev);
      const existingKey = Object.keys(next.userOverrides || {}).find(
        (k) => k.trim().toLowerCase() === user.account.trim().toLowerCase()
      );
      if (existingKey && next.userOverrides[existingKey]) {
        Object.keys(next.userOverrides[existingKey]).forEach((fk) => {
          if (canModifyFeature(fk)) delete next.userOverrides[existingKey][fk];
        });
        if (Object.keys(next.userOverrides[existingKey]).length === 0) {
          delete next.userOverrides[existingKey];
        }
      }
      return next;
    });
    sahoToast.info(`Đã đặt lại quyền riêng của @${user.account} về kế thừa (bấm Lưu để áp dụng).`);
  };

  // Filtered categories & search
  const visibleCategories = useMemo(() => {
    return SYSTEM_FEATURE_CATEGORIES.filter(
      (cat) => categoryFilter === 'ALL' || cat.key === categoryFilter
    ).map((cat) => ({
      ...cat,
      features: visibleFeatures.filter((f) => f.category === cat.key),
    }));
  }, [categoryFilter, visibleFeatures]);

  const toggleCategoryExpand = (catKey: string) => {
    setExpandedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(catKey)) next.delete(catKey);
      else next.add(catKey);
      return next;
    });
  };

  const allExpanded = visibleCategories.every((c) => expandedCategories.has(c.key));
  const handleToggleExpandAll = () => {
    if (allExpanded) {
      setExpandedCategories(new Set());
    } else {
      setExpandedCategories(new Set(SYSTEM_FEATURE_CATEGORIES.map((c) => c.key)));
    }
  };

  // Filtered left sidebar items
  const filteredRolesForSidebar = useMemo(() => {
    const q = roleSearch.trim().toLowerCase();
    return sortedRoles.filter((r) => {
      if (!q) return true;
      return (
        r.code.toLowerCase().includes(q) ||
        (r.name || '').toLowerCase().includes(q) ||
        'leader advisor member'.includes(q)
      );
    });
  }, [sortedRoles, roleSearch]);

  const filteredDefaultLevels = useMemo(() => {
    const q = roleSearch.trim().toLowerCase();
    if (!q) return NON_ADMIN_LEVELS;
    return NON_ADMIN_LEVELS.filter((l) => l.toLowerCase().includes(q));
  }, [roleSearch]);

  const showOwnerInSidebar = useMemo(() => {
    const q = roleSearch.trim().toLowerCase();
    return !q || 'admin owner chủ sở hữu'.includes(q);
  }, [roleSearch]);

  // Target header metadata
  const targetMeta = useMemo(() => {
    if (selectedTarget.kind === 'role') {
      const r = selectedTarget.role;
      const grantedCount = visibleFeatures.filter((f) =>
        r === 'Admin' ? true : getEffectiveRolePermission(r, f.key, matrixState)
      ).length;
      return {
        badgeText: r === 'Admin' ? 'OW' : r.slice(0, 2).toUpperCase(),
        accent: getLevelColorHex(r),
        title: getLevelLabelVi(r),
        tagText: r === 'Admin' ? 'Owner · Khóa cứng' : 'Hệ thống',
        tagClass:
          r === 'Admin'
            ? 'bg-[#FFF1F0] text-[#CF1322] border-[#FFA39E] dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/60'
            : 'bg-[#F3F4F7] text-[#5B6070] border-[#E2E8F0] dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
        description:
          r === 'Admin'
            ? 'Tài khoản chủ sở hữu hệ thống — luôn được bảo vệ với 100% quyền hạn cao nhất.'
            : `Bộ quyền mặc định cho toàn bộ thành viên cấp ${r} (các team/cá nhân chưa ghi đè sẽ kế thừa).`,
        grantedCount,
        overrideCount: 0,
      };
    }

    if (selectedTarget.kind === 'team') {
      const rObj = sortedRoles.find((r) => r.code === selectedTarget.specCode);
      const { teamCount, levelCount } = countTeamTotalOverrides(
        selectedTarget.specCode,
        matrixState,
        visibleFeatureKeys
      );
      return {
        badgeText: selectedTarget.specCode.slice(0, 3).toUpperCase(),
        accent: getRoleAccentHex(rObj?.color),
        title:
          rObj?.name && rObj.name.toLowerCase() !== selectedTarget.specCode.toLowerCase()
            ? `${selectedTarget.specCode} · ${rObj.name}`
            : `Team ${selectedTarget.specCode}`,
        tagText: teamCount > 0 ? `Tùy chỉnh (${teamCount})` : 'Đang kế thừa',
        tagClass:
          teamCount > 0
            ? 'bg-[#E6F7FF] text-[#096DD9] border-[#91CAFF] dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800'
            : 'bg-[#F3F4F7] text-[#5B6070] border-[#E2E8F0] dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
        description: `Ghi đè quyền chung cho cả team ${selectedTarget.specCode}. Những quyền không chỉnh sẽ kế thừa từ vai trò chuẩn.${
          levelCount > 0 ? ` (Có thêm ${levelCount} ghi đè theo cấp bên trong)` : ''
        }`,
        grantedCount: 0,
        overrideCount: teamCount,
      };
    }

    const rObj = sortedRoles.find((r) => r.code === selectedTarget.specCode);
    const entry = Object.entries(matrixState.teamRoleOverrides || {}).find(
      ([k]) => k.trim().toLowerCase() === selectedTarget.specCode.trim().toLowerCase()
    )?.[1]?.[selectedTarget.roleLevel];
    const overrideCount = countNonEmptyOverrides(entry, visibleFeatureKeys);
    return {
      badgeText: selectedTarget.specCode.slice(0, 2).toUpperCase(),
      accent: getLevelColorHex(selectedTarget.roleLevel),
      title: `${selectedTarget.specCode} · ${selectedTarget.roleLevel}`,
      tagText: overrideCount > 0 ? `Tùy chỉnh (${overrideCount})` : 'Đang kế thừa',
      tagClass:
        overrideCount > 0
          ? 'bg-[#E6F7FF] text-[#096DD9] border-[#91CAFF] dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800'
          : 'bg-[#F3F4F7] text-[#5B6070] border-[#E2E8F0] dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
      description: `Áp dụng riêng cho thành viên có vai trò ${selectedTarget.roleLevel} trong team ${
        rObj?.name && rObj.name !== selectedTarget.specCode
          ? `${selectedTarget.specCode} (${rObj.name})`
          : selectedTarget.specCode
      }.`,
      grantedCount: 0,
      overrideCount,
    };
  }, [selectedTarget, matrixState, sortedRoles]);

  // Filtered member directory list (Tab 2)
  const filteredDirectoryUsers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return activeUsers.filter((u) => {
      if (memberTeamFilter !== 'ALL') {
        const hasTeam = (u.specializations || []).some(
          (s) => s.trim().toLowerCase() === memberTeamFilter.toLowerCase()
        );
        if (!hasTeam) return false;
      }
      if (memberFilter === 'OVERRIDDEN') {
        if (getUserOverrideStats(u.account, matrixState, visibleFeatureKeys).total === 0) return false;
      } else if (memberFilter === 'AI_ALLOWED') {
        if (!resolveUserFeaturePermission(u, 'ai_assistant', matrixState).allowed) return false;
      } else if (memberFilter === 'MEETING_ALLOWED') {
        if (!resolveUserFeaturePermission(u, 'meeting_access', matrixState).allowed) return false;
      }
      if (!q) return true;
      return (
        (u.name || '').toLowerCase().includes(q) ||
        u.account.toLowerCase().includes(q) ||
        (u.specializations || []).some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [activeUsers, memberSearch, memberTeamFilter, memberFilter, matrixState]);

  // Filtered audit logs (Tab 3)
  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return (matrixState.auditLogs || [])
      .map((log) => {
        if (isRootAdmin) return log;
        const filteredChanges = log.changes.filter(
          (c) => !isRootAdminOnlyFeature(c.featureKey)
        );
        return { ...log, changes: filteredChanges };
      })
      .filter((log) => {
        if (log.changes.length === 0) return false;
        if (auditTypeFilter !== 'ALL' && log.targetType !== auditTypeFilter) return false;
        if (!q) return true;
        return (
          log.actorName.toLowerCase().includes(q) ||
          log.actorAccount.toLowerCase().includes(q) ||
          log.targetLabel.toLowerCase().includes(q) ||
          log.changes.some((c) => c.featureName.toLowerCase().includes(q))
        );
      });
  }, [matrixState.auditLogs, auditTypeFilter, auditSearch, isRootAdmin]);

  // -------------------------------------------------------------------------
  // Shared Reusable Sub-View: Individual Member Permission Override Editor
  // -------------------------------------------------------------------------
  const renderMemberOverrideEditor = (member: User, onBack: () => void) => {
    const isTargetRootAdmin = isRootAdminAccount(member);
    const isTargetAdmin = member.role === 'Admin' || isTargetRootAdmin;
    const overrideStats = getUserOverrideStats(member.account, matrixState, visibleFeatureKeys);

    return (
      <div className="space-y-4">
        {/* Breadcrumb back */}
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#1890FF] hover:underline cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Quay lại danh sách thành viên</span>
        </button>

        {/* Member Header Card (Figma 09 style) */}
        <div className="rounded-[12px] border border-[#E1ECF7] dark:border-slate-700/80 bg-gradient-to-r from-[#F0F7FF] via-[#F8FBFF] to-white dark:from-[#1B2638] dark:to-slate-900 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <UserAvatar user={member} size="lg" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-[16px] font-bold text-[#1D202A] dark:text-white truncate">
                  {member.name}
                </h3>
                <span className="text-[11px] font-mono text-[#5B6070] dark:text-slate-300 bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 px-2 py-0.5 rounded-md">
                  @{member.account}
                </span>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#E6F7FF] text-[#096DD9] dark:bg-sky-950/50 dark:text-sky-300">
                  {member.role}
                </span>
                {overrideStats.total > 0 && (
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-[#FFF7E6] text-[#D46B08] border border-[#FFD591] dark:bg-amber-950/40 dark:text-amber-300">
                    {overrideStats.total} quyền cấp riêng
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 flex-wrap mt-1 text-[11.5px] text-[#5B6070] dark:text-slate-400">
                <span>Team:</span>
                {(member.specializations || []).length > 0 ? (
                  (member.specializations || []).map((spec) => (
                    <span
                      key={spec}
                      className="px-1.5 py-0.5 rounded bg-white/90 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 font-medium text-[#1D202A] dark:text-slate-200 text-[11px]"
                    >
                      {spec} · {getUserRoleInSpec(member, spec)}
                    </span>
                  ))
                ) : (
                  <span>Chưa gán</span>
                )}
              </div>
            </div>
          </div>

          {!isTargetRootAdmin && overrideStats.total > 0 && canEditPermissions && (
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => clearAllMemberOverrides(member)}
                className="h-[32px] px-3 rounded-[8px] border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-[#F8FAFB] text-[12px] font-medium text-[#5B6070] dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Khôi phục kế thừa</span>
              </button>
            </div>
          )}
        </div>

        {/* Module filter chips */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setCategoryFilter('ALL')}
              className={`h-[28px] px-3 rounded-full text-[12px] font-medium transition cursor-pointer ${
                categoryFilter === 'ALL'
                  ? 'bg-[#1890FF] text-white'
                  : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 hover:bg-[#E6F7FF] hover:text-[#1890FF]'
              }`}
            >
              Tất cả ({visibleFeatures.length})
            </button>
            {SYSTEM_FEATURE_CATEGORIES.map((cat) => {
              const cnt = visibleFeatures.filter((f) => f.category === cat.key).length;
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setCategoryFilter(cat.key)}
                  className={`h-[28px] px-3 rounded-full text-[12px] font-medium transition cursor-pointer ${
                    categoryFilter === cat.key
                      ? 'bg-[#1890FF] text-white'
                      : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 hover:bg-[#E6F7FF] hover:text-[#1890FF]'
                  }`}
                >
                  {getCategoryShortLabel(cat.key)} ({cnt})
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={handleToggleExpandAll}
            className="text-[12px] font-medium text-[#1890FF] hover:underline cursor-pointer"
          >
            {allExpanded ? 'Thu gọn tất cả' : 'Mở rộng tất cả'}
          </button>
        </div>

        {/* Collapsible Member Permissions Tree */}
        <div className="rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-2.5 bg-[#F8FAFB] dark:bg-slate-800/70 border-b border-[#E8E9EF] dark:border-slate-800 text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300">
            <span>Module / Chức năng</span>
            <span className="hidden sm:block text-right pr-2">Nguồn quyền</span>
            <span className="w-[72px] text-center">Cho phép</span>
          </div>

          {visibleCategories.map((cat) => {
            const expanded = expandedCategories.has(cat.key);
            const grantedCount = cat.features.filter(
              (f) => resolveUserFeaturePermission(member, f.key, matrixState).allowed
            ).length;

            return (
              <div
                key={cat.key}
                className="border-b last:border-b-0 border-[#F1F5F9] dark:border-slate-800"
              >
                <button
                  type="button"
                  onClick={() => toggleCategoryExpand(cat.key)}
                  className="w-full px-4 py-2.5 bg-[#FAFBFD] dark:bg-slate-800/40 hover:bg-[#F3F6FA] dark:hover:bg-slate-800/70 flex items-center justify-between gap-3 cursor-pointer transition"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {expanded ? (
                      <ChevronDown className="w-4 h-4 text-[#838899] shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-[#838899] shrink-0" />
                    )}
                    {getCategoryIcon(cat.key)}
                    <span className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                      {cat.name.replace(/^[^\s]+\s/, '')}
                    </span>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#E6F7FF] text-[#1890FF] dark:bg-sky-950/50">
                      {grantedCount}/{cat.features.length}
                    </span>
                  </div>
                </button>

                {expanded && (
                  <div className="divide-y divide-[#F3F4F7] dark:divide-slate-800/80">
                    {cat.features.map((feat) => {
                      const res = resolveUserFeaturePermission(member, feat.key, matrixState);
                      const govLocked =
                        !isStrictAdmin && isAdminOnlyGovernanceFeature(feat.key);
                      const isRootOnlyFeat = isRootAdminOnlyFeature(feat.key);
                      const canRootAdminOverrideAdminTarget =
                        isTargetAdmin && !isTargetRootAdmin && isRootAdmin && isRootOnlyFeat;
                      const isLocked =
                        isTargetRootAdmin ||
                        (isTargetAdmin && !canRootAdminOverrideAdminTarget) ||
                        !canEditPermissions ||
                        govLocked ||
                        (isRootOnlyFeat && !isRootAdmin);
                      const isOverridden = res.source === 'member-override';

                      return (
                        <div
                          key={feat.key}
                          className={`grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-3 transition ${
                            isOverridden
                              ? 'bg-[#FFFDF5] dark:bg-amber-950/15'
                              : 'hover:bg-[#FAFBFD] dark:hover:bg-slate-800/30'
                          }`}
                        >
                          <div className="min-w-0 pl-6">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-100">
                                {feat.name}
                              </span>
                              {govLocked && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FFF1F0] text-[#CF1322] border border-[#FFA39E]/60">
                                  <Lock className="w-2.5 h-2.5" />
                                  Chỉ Admin
                                </span>
                              )}
                              {isRootOnlyFeat && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FFF7E6] text-[#D46B08] border border-[#FFD591] dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">
                                  <Lock className="w-2.5 h-2.5" />
                                  Chỉ @admin thấy &amp; cấp
                                </span>
                              )}
                            </div>
                            <p className="text-[11.5px] text-[#838899] dark:text-slate-400 mt-0.5 line-clamp-1">
                              {feat.description}
                            </p>
                          </div>

                          <div className="hidden sm:flex items-center gap-1.5 justify-end">
                            {isTargetAdmin && !canRootAdminOverrideAdminTarget ? (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#FFF1F0] text-[#CF1322]">
                                Owner · Toàn quyền
                              </span>
                            ) : isOverridden ? (
                              <>
                                <span
                                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                                    res.allowed
                                      ? 'bg-[#E6FCF5] text-[#088E6A] border-[#96F2D7] dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                                      : 'bg-[#FFF1F0] text-[#CF1322] border-[#FFA39E] dark:bg-red-950/40 dark:text-red-300 dark:border-red-900'
                                  }`}
                                >
                                  {res.allowed ? '+ Cấp riêng' : '- Thu hồi riêng'}
                                </span>
                                {!isLocked && (
                                  <SahoTooltip content="Khôi phục về kế thừa" placement="top">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setMemberFeatureOverride(member, feat.key, 'inherit')
                                      }
                                      className="w-6 h-6 rounded-md border border-[#E2E8F0] dark:border-slate-700 hover:border-[#1890FF] text-[#838899] hover:text-[#1890FF] flex items-center justify-center cursor-pointer"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                    </button>
                                  </SahoTooltip>
                                )}
                              </>
                            ) : canRootAdminOverrideAdminTarget ? (
                              <span className="text-[11px] text-[#838899] dark:text-slate-400 bg-[#F3F4F7] dark:bg-slate-800 px-2 py-0.5 rounded-full">
                                Mặc định: Tắt (Chỉ @admin)
                              </span>
                            ) : (
                              <span className="text-[11px] text-[#838899] dark:text-slate-400 bg-[#F3F4F7] dark:bg-slate-800 px-2 py-0.5 rounded-full">
                                Kế thừa · {res.sourceDetail || member.role}
                              </span>
                            )}
                          </div>

                          <div className="w-[72px] flex items-center justify-center">
                            {isLocked ? (
                              <SahoTooltip
                                content={
                                  isTargetRootAdmin || (isTargetAdmin && !isRootOnlyFeat)
                                    ? 'Admin luôn có toàn quyền'
                                    : govLocked
                                    ? 'Quyền quản trị cốt lõi chỉ Admin được cấp'
                                    : isRootOnlyFeat
                                    ? 'Chỉ @admin được quyền cấp'
                                    : 'Chỉ xem'
                                }
                                placement="left"
                              >
                                <span className="w-5 h-5 rounded-[4px] bg-[#E6F7FF] dark:bg-sky-950/50 text-[#1890FF] flex items-center justify-center">
                                  <Lock className="w-3 h-3" />
                                </span>
                              </SahoTooltip>
                            ) : (
                              <SahoCheckbox
                                checked={res.allowed}
                                onChange={(checked) =>
                                  setMemberFeatureOverride(member, feat.key, checked)
                                }
                                size="lg"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // -------------------------------------------------------------------------
  // Render Category Toggle Helper (for Role / Team / Team-Role Matrix)
  // -------------------------------------------------------------------------
  const handleToggleCategoryAll = (features: SystemFeatureDefinition[]) => {
    if (selectedTarget.kind === 'role' && selectedTarget.role === 'Admin') return;
    const editable = features.filter((f) => canModifyFeature(f.key));
    if (editable.length === 0) return;
    const allChecked = editable.every(
      (f) => resolveTargetFeatureState(selectedTarget, f.key, matrixState).allowed
    );
    const nextVal = !allChecked;
    editable.forEach((f) => setTargetFeatureValue(selectedTarget, f.key, nextVal));
  };

  return (
    <div className="space-y-4">
      {/* Top Figma Underline Tabs (Sticky below Header for quick tab switching & saving) */}
      <div className="sticky top-[57px] z-[15] -mx-3 sm:-mx-5 lg:-mx-6 px-3 sm:px-5 lg:px-6 pt-2 bg-[#F3F4F7]/95 dark:bg-[#141414]/95 backdrop-blur-md flex items-center justify-between gap-3 border-b border-[#E8E9EF] dark:border-slate-800">
        <div className="flex items-center gap-5 sm:gap-6 min-w-0 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => {
              setTopTab('MATRIX');
              setEditingMemberAccount(null);
            }}
            className={`relative pb-2.5 text-[13.5px] whitespace-nowrap transition cursor-pointer inline-flex items-center gap-1.5 ${
              topTab === 'MATRIX'
                ? 'text-[#1890FF] font-semibold'
                : 'text-[#5B6070] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200 font-medium'
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>Vai trò &amp; Quyền hạn</span>
            {topTab === 'MATRIX' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full bg-[#1890FF]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setTopTab('MEMBERS');
              setEditingMemberAccount(null);
            }}
            className={`relative pb-2.5 text-[13.5px] whitespace-nowrap transition cursor-pointer inline-flex items-center gap-1.5 ${
              topTab === 'MEMBERS'
                ? 'text-[#1890FF] font-semibold'
                : 'text-[#5B6070] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200 font-medium'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Thành viên ({activeUsers.length})</span>
            {topTab === 'MEMBERS' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full bg-[#1890FF]" />
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setTopTab('AUDIT');
              setEditingMemberAccount(null);
            }}
            className={`relative pb-2.5 text-[13.5px] whitespace-nowrap transition cursor-pointer inline-flex items-center gap-1.5 ${
              topTab === 'AUDIT'
                ? 'text-[#1890FF] font-semibold'
                : 'text-[#5B6070] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200 font-medium'
            }`}
          >
            <History className="w-4 h-4" />
            <span>Nhật ký thay đổi ({(matrixState.auditLogs || []).length})</span>
            {topTab === 'AUDIT' && (
              <span className="absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full bg-[#1890FF]" />
            )}
          </button>
        </div>

        <div className="flex items-center gap-2 pb-1.5 shrink-0">
          {isDirty && (
            <span className="hidden sm:inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[rgba(255,77,79,0.14)] text-[#FF4D4F] animate-pulse whitespace-nowrap">
              Chưa lưu
            </span>
          )}
          {matrixState.updatedAt && (
            <span className="hidden xl:inline text-[11.5px] text-[#838899] dark:text-slate-400 whitespace-nowrap mr-1">
              Cập nhật: {formatDateTimeVi(matrixState.updatedAt)}
              {matrixState.updatedBy ? ` · @${matrixState.updatedBy}` : ''}
            </span>
          )}
          <button
            type="button"
            disabled={isSaving}
            onClick={() => setShowDefaultsModal(true)}
            title="Xem bảng phân quyền mặc định chuẩn của hệ thống"
            className="h-[30px] px-2.5 rounded-[7px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-[#F8FAFB] dark:hover:bg-slate-700 text-[11.5px] font-medium text-[#5B6070] dark:text-slate-300 inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <Table2 className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Mặc định chuẩn</span>
          </button>
          <button
            type="button"
            disabled={!isDirty || isSaving || !canEditPermissions}
            onClick={handleSave}
            className={`h-[30px] px-3 rounded-[7px] text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap ${
              isDirty && !isSaving && canEditPermissions
                ? 'bg-[#1890FF] hover:bg-[#40A9FF] text-white cursor-pointer shadow-[0_2px_6px_rgba(24,144,255,0.28)]'
                : 'bg-[#E8E9EF] dark:bg-slate-800 text-[#A2A6B4] cursor-not-allowed'
            }`}
          >
            <Save className="w-3.5 h-3.5" />
            <span>{isSaving ? 'Đang lưu...' : 'Lưu thay đổi'}</span>
          </button>
        </div>
      </div>

      {/* PO Authority Notice */}
      {!isStrictAdmin && (
        <div className="px-3.5 py-2.5 rounded-[10px] bg-[#F0F7FF] dark:bg-sky-950/30 border border-[#BAE0FF] dark:border-sky-800/60 flex items-start gap-2.5 text-[12.5px] text-[#096DD9] dark:text-sky-300">
          <Info className="w-4 h-4 mt-0.5 shrink-0" />
          <span>
            Bạn đang thao tác với quyền <strong>PO</strong>: có thể cấu hình quyền nghiệp vụ (AI, Phòng họp, Task, Ticket, Tài nguyên) cho các vai trò, team và thành viên. Các quyền quản trị cốt lõi (Quản lý tài khoản, Danh mục Role, Ma trận phân quyền) chỉ do <strong>Admin</strong> cấp.
          </span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: FIGMA 2-COLUMN MASTER-DETAIL MATRIX                            */}
      {/* ===================================================================== */}
      {topTab === 'MATRIX' && (
        <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-4 items-start">
          {/* LEFT SIDEBAR: HIERARCHY TREE */}
          <div className="rounded-[12px] bg-[#F8FAFB] dark:bg-slate-900/70 border border-[#E8E9EF] dark:border-slate-800 p-3.5 space-y-3 lg:sticky lg:top-[116px] max-h-[calc(100vh-132px)] overflow-y-auto">
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                Cấp bậc &amp; Team · {1 + NON_ADMIN_LEVELS.length + sortedRoles.length}
              </span>
            </div>

            {/* Search */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#9AA0AE] absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={roleSearch}
                onChange={(e) => setRoleSearch(e.target.value)}
                placeholder="Tìm vai trò, team..."
                className="w-full h-[34px] pl-8 pr-3 rounded-[8px] bg-white dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[12.5px] text-[#1D202A] dark:text-slate-100 focus:outline-none focus:border-[#1890FF] transition"
              />
            </div>

            {/* Group 1: OWNER (Admin only) */}
            {showOwnerInSidebar && (
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#838899] dark:text-slate-400 px-1 pt-1">
                  Owner (Chủ sở hữu)
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTarget({ kind: 'role', role: 'Admin' });
                    setDetailMode('PERMISSIONS');
                    setEditingMemberAccount(null);
                  }}
                  className={`w-full text-left flex items-center gap-3 p-2.5 rounded-[10px] border transition cursor-pointer ${
                    selectedTarget.kind === 'role' && selectedTarget.role === 'Admin'
                      ? 'bg-[rgba(64,169,255,0.08)] border-[#1890FF]'
                      : 'bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-800 hover:border-[#91CAFF]'
                  }`}
                >
                  <span className="w-[5px] h-[36px] rounded-[3px] bg-[#FF4D4F] shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 inline-flex items-center gap-1">
                        <Crown className="w-3.5 h-3.5 text-[#FF4D4F]" />
                        Admin
                      </span>
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300">
                        Owner
                      </span>
                    </div>
                    <div className="text-[11px] text-[#838899] dark:text-slate-400 mt-0.5">
                      {getUsersForRole('Admin').length} thành viên · Toàn quyền
                    </div>
                  </div>
                </button>
              </div>
            )}

            {/* Group 2: Global Default Roles */}
            {filteredDefaultLevels.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#838899] dark:text-slate-400 px-1 pt-2">
                  Vai trò chuẩn (Mặc định)
                </div>
                {filteredDefaultLevels.map((lvl) => {
                  const selected =
                    selectedTarget.kind === 'role' && selectedTarget.role === lvl;
                  const grantedCount = visibleFeatures.filter((f) =>
                    getEffectiveRolePermission(lvl, f.key, matrixState)
                  ).length;
                  const memberCnt = getUsersForRole(lvl).length;

                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => {
                        setSelectedTarget({ kind: 'role', role: lvl });
                        setDetailMode('PERMISSIONS');
                        setEditingMemberAccount(null);
                      }}
                      className={`w-full text-left flex items-center gap-3 p-2.5 rounded-[10px] border transition cursor-pointer ${
                        selected
                          ? 'bg-[rgba(64,169,255,0.08)] border-[#1890FF]'
                          : 'bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-800 hover:border-[#91CAFF]'
                      }`}
                    >
                      <span
                        className="w-[5px] h-[36px] rounded-[3px] shrink-0"
                        style={{ backgroundColor: getLevelColorHex(lvl) }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100">
                            {lvl}
                          </span>
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300">
                            Hệ thống
                          </span>
                        </div>
                        <div className="text-[11px] text-[#838899] dark:text-slate-400 mt-0.5">
                          {memberCnt} thành viên · {grantedCount}/{visibleFeatures.length} quyền
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Group 3: Teams / Specializations with expandable Leader / Advisor / Member */}
            <div className="space-y-1.5">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#838899] dark:text-slate-400 px-1 pt-2">
                Theo Team / Chuyên môn
              </div>
              {filteredRolesForSidebar.map((r) => {
                const isTeamSelected =
                  selectedTarget.kind === 'team' && selectedTarget.specCode === r.code;
                const isExpanded = expandedTeams.has(r.code);
                const teamMembersCount = getUsersForTeam(r.code).length;
                const ov = countTeamTotalOverrides(r.code, matrixState, visibleFeatureKeys);

                return (
                  <div key={r.id} className="space-y-1">
                    <div
                      className={`flex items-center gap-2 p-2.5 rounded-[10px] border transition ${
                        isTeamSelected
                          ? 'bg-[rgba(64,169,255,0.08)] border-[#1890FF]'
                          : 'bg-white dark:bg-slate-900 border-[#E8E9EF] dark:border-slate-800 hover:border-[#91CAFF]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTarget({ kind: 'team', specCode: r.code });
                          setDetailMode('PERMISSIONS');
                          setEditingMemberAccount(null);
                        }}
                        className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer"
                      >
                        <span
                          className="w-[5px] h-[36px] rounded-[3px] shrink-0"
                          style={{ backgroundColor: getRoleAccentHex(r.color) }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                              {r.code}
                              {r.name && r.name.toLowerCase() !== r.code.toLowerCase()
                                ? ` · ${r.name}`
                                : ''}
                            </span>
                            <span
                              className={`text-[10px] font-medium px-1.5 py-0.5 rounded shrink-0 ${
                                ov.total > 0
                                  ? 'bg-[#E6F7FF] text-[#096DD9] dark:bg-sky-950/50 dark:text-sky-300'
                                  : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#838899]'
                              }`}
                            >
                              {ov.total > 0 ? `Tùy chỉnh (${ov.total})` : 'Kế thừa'}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#838899] dark:text-slate-400 mt-0.5">
                            {teamMembersCount} thành viên
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setExpandedTeams((prev) => {
                            const next = new Set(prev);
                            if (next.has(r.code)) next.delete(r.code);
                            else next.add(r.code);
                            return next;
                          });
                        }}
                        aria-label={`Mở rộng cấp bậc team ${r.code}`}
                        className="w-6 h-6 rounded-md hover:bg-[#E6F7FF] dark:hover:bg-slate-800 text-[#838899] hover:text-[#1890FF] flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="pl-5 space-y-1">
                        {NON_ADMIN_LEVELS.map((lvl) => {
                          const isSubSelected =
                            selectedTarget.kind === 'team-role' &&
                            selectedTarget.specCode === r.code &&
                            selectedTarget.roleLevel === lvl;
                          const subMembersCount = getUsersForTeamRole(r.code, lvl).length;
                          const subEntry = Object.entries(
                            matrixState.teamRoleOverrides || {}
                          ).find(
                            ([k]) => k.trim().toLowerCase() === r.code.trim().toLowerCase()
                          )?.[1]?.[lvl];
                          const subOvCount = countNonEmptyOverrides(subEntry, visibleFeatureKeys);

                          return (
                            <button
                              key={`${r.code}-${lvl}`}
                              type="button"
                              onClick={() => {
                                setSelectedTarget({
                                  kind: 'team-role',
                                  specCode: r.code,
                                  roleLevel: lvl,
                                });
                                setDetailMode('PERMISSIONS');
                                setEditingMemberAccount(null);
                              }}
                              className={`w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-[8px] border text-[12px] transition cursor-pointer ${
                                isSubSelected
                                  ? 'bg-[rgba(64,169,255,0.10)] border-[#1890FF] text-[#096DD9] dark:text-sky-300 font-semibold'
                                  : 'bg-white/80 dark:bg-slate-900/60 border-[#E8E9EF] dark:border-slate-800 text-[#5B6070] dark:text-slate-300 hover:border-[#91CAFF]'
                              }`}
                            >
                              <span className="inline-flex items-center gap-2 min-w-0">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: getLevelColorHex(lvl) }}
                                />
                                <span className="truncate">{lvl}</span>
                              </span>
                              <span className="text-[10.5px] text-[#838899] shrink-0">
                                {subMembersCount} TV
                                {subOvCount > 0 ? ` · ${subOvCount} riêng` : ''}
                              </span>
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

          {/* RIGHT PANEL: ROLE/TEAM DETAIL OR MEMBER OVERRIDE EDITOR */}
          <div className="rounded-[12px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 space-y-4 min-w-0">
            {editingMemberUser ? (
              renderMemberOverrideEditor(editingMemberUser, () =>
                setEditingMemberAccount(null)
              )
            ) : (
              <>
                {/* Figma Role Detail Header */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#F1F5F9] dark:border-slate-800">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className="w-12 h-12 rounded-[10px] flex items-center justify-center text-white font-bold text-[14px] shrink-0 shadow-xs"
                      style={{ backgroundColor: targetMeta.accent }}
                    >
                      {targetMeta.badgeText}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-[18px] font-bold text-[#1D202A] dark:text-white leading-tight truncate">
                          {targetMeta.title}
                        </h3>
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${targetMeta.tagClass}`}
                        >
                          {targetMeta.tagText}
                        </span>
                      </div>
                      <p className="text-[12.5px] text-[#838899] dark:text-slate-400 mt-1">
                        {targetMeta.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {selectedTarget.kind !== 'role' &&
                      targetMeta.overrideCount > 0 &&
                      canEditPermissions && (
                        <button
                          type="button"
                          onClick={clearAllOverridesForSelectedTarget}
                          className="h-[34px] px-3 rounded-[8px] border border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-[#F8FAFB] text-[12px] font-medium text-[#5B6070] dark:text-slate-300 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Khôi phục kế thừa</span>
                        </button>
                      )}

                    <button
                      type="button"
                      onClick={() =>
                        setDetailMode((m) => (m === 'MEMBERS' ? 'PERMISSIONS' : 'MEMBERS'))
                      }
                      className={`h-[34px] px-3 rounded-[8px] border text-[12px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                        detailMode === 'MEMBERS'
                          ? 'bg-[#E6F7FF] border-[#1890FF] text-[#096DD9] dark:bg-sky-950/50 dark:text-sky-300'
                          : 'bg-white dark:bg-slate-800 border-[#E2E8F0] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF]'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>Thành viên ({selectedTargetMembers.length})</span>
                    </button>
                  </div>
                </div>

                {/* Sub-view A: Permissions Tree Table */}
                {detailMode === 'PERMISSIONS' ? (
                  <div className="space-y-3">
                    {/* Toolbar Chips + Expand All */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setCategoryFilter('ALL')}
                          className={`h-[28px] px-3 rounded-full text-[12px] font-medium transition cursor-pointer ${
                            categoryFilter === 'ALL'
                              ? 'bg-[#1890FF] text-white'
                              : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 hover:bg-[#E6F7FF] hover:text-[#1890FF]'
                          }`}
                        >
                          Tất cả ({visibleFeatures.length})
                        </button>
                        {SYSTEM_FEATURE_CATEGORIES.map((cat) => {
                          const cnt = visibleFeatures.filter(
                            (f) => f.category === cat.key
                          ).length;
                          return (
                            <button
                              key={cat.key}
                              type="button"
                              onClick={() => setCategoryFilter(cat.key)}
                              className={`h-[28px] px-3 rounded-full text-[12px] font-medium transition cursor-pointer ${
                                categoryFilter === cat.key
                                  ? 'bg-[#1890FF] text-white'
                                  : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 hover:bg-[#E6F7FF] hover:text-[#1890FF]'
                              }`}
                            >
                              {getCategoryShortLabel(cat.key)} ({cnt})
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={handleToggleExpandAll}
                        className="text-[12px] font-medium text-[#1890FF] hover:underline cursor-pointer"
                      >
                        {allExpanded ? 'Thu gọn tất cả' : 'Mở rộng tất cả'}
                      </button>
                    </div>

                    {/* Tree Table */}
                    <div className="rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 overflow-hidden">
                      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-2.5 bg-[#F8FAFB] dark:bg-slate-800/70 border-b border-[#E8E9EF] dark:border-slate-800 text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300">
                        <span>Module / Chức năng</span>
                        <span className="hidden sm:block text-right pr-2">Nguồn quyền</span>
                        <span className="w-[72px] text-center">Cho phép</span>
                      </div>

                      {visibleCategories.map((cat) => {
                        const expanded = expandedCategories.has(cat.key);
                        const states = cat.features.map((f) =>
                          resolveTargetFeatureState(selectedTarget, f.key, matrixState)
                        );
                        const grantedCount = states.filter((s) => s.allowed).length;
                        const editableFeatures = cat.features.filter(
                          (f) => !resolveTargetFeatureState(selectedTarget, f.key, matrixState).locked
                        );
                        const allEditableChecked =
                          editableFeatures.length > 0 &&
                          editableFeatures.every(
                            (f) =>
                              resolveTargetFeatureState(selectedTarget, f.key, matrixState)
                                .allowed
                          );
                        const someEditableChecked = editableFeatures.some(
                          (f) =>
                            resolveTargetFeatureState(selectedTarget, f.key, matrixState)
                              .allowed
                        );

                        return (
                          <div
                            key={cat.key}
                            className="border-b last:border-b-0 border-[#F1F5F9] dark:border-slate-800"
                          >
                            {/* Module Header Row */}
                            <div className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-2.5 bg-[#FAFBFD] dark:bg-slate-800/40 hover:bg-[#F3F6FA] dark:hover:bg-slate-800/70 transition">
                              <button
                                type="button"
                                onClick={() => toggleCategoryExpand(cat.key)}
                                className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
                              >
                                {expanded ? (
                                  <ChevronDown className="w-4 h-4 text-[#838899] shrink-0" />
                                ) : (
                                  <ChevronRight className="w-4 h-4 text-[#838899] shrink-0" />
                                )}
                                {getCategoryIcon(cat.key)}
                                <span className="text-[13px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                                  {cat.name.replace(/^[^\s]+\s/, '')}
                                </span>
                                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#E6F7FF] text-[#1890FF] dark:bg-sky-950/50">
                                  {grantedCount}/{cat.features.length}
                                </span>
                              </button>

                              <span className="hidden sm:block" />

                              <div className="w-[72px] flex items-center justify-center">
                                {editableFeatures.length === 0 ? (
                                  <span className="w-5 h-5 rounded-[4px] bg-[#E6F7FF] dark:bg-sky-950/50 text-[#1890FF] flex items-center justify-center">
                                    <Lock className="w-3 h-3" />
                                  </span>
                                ) : (
                                  <SahoCheckbox
                                    checked={allEditableChecked}
                                    indeterminate={!allEditableChecked && someEditableChecked}
                                    onChange={() => handleToggleCategoryAll(cat.features)}
                                    size="lg"
                                    title="Bật / tắt nhanh toàn bộ quyền trong nhóm này"
                                  />
                                )}
                              </div>
                            </div>

                            {/* Feature Rows */}
                            {expanded && (
                              <div className="divide-y divide-[#F3F4F7] dark:divide-slate-800/80">
                                {cat.features.map((feat) => {
                                  const st = resolveTargetFeatureState(
                                    selectedTarget,
                                    feat.key,
                                    matrixState
                                  );
                                  const govLocked =
                                    !isStrictAdmin &&
                                    isAdminOnlyGovernanceFeature(feat.key);
                                  const isRootOnlyFeat = isRootAdminOnlyFeature(feat.key);

                                  return (
                                    <div
                                      key={feat.key}
                                      className={`grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-4 py-3 transition ${
                                        selectedTarget.kind !== 'role' && st.isOverridden
                                          ? 'bg-[#F0F9FF]/70 dark:bg-sky-950/15'
                                          : 'hover:bg-[#FAFBFD] dark:hover:bg-slate-800/30'
                                      }`}
                                    >
                                      <div className="min-w-0 pl-6">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-100">
                                            {feat.name}
                                          </span>
                                          {govLocked && (
                                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FFF1F0] text-[#CF1322] border border-[#FFA39E]/60">
                                              <Lock className="w-2.5 h-2.5" />
                                              Chỉ Admin
                                            </span>
                                          )}
                                          {isRootOnlyFeat && (
                                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FFF7E6] text-[#D46B08] border border-[#FFD591] dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">
                                              <Lock className="w-2.5 h-2.5" />
                                              Chỉ @admin thấy &amp; cấp
                                            </span>
                                          )}
                                        </div>
                                        <p className="text-[11.5px] text-[#838899] dark:text-slate-400 mt-0.5 line-clamp-1">
                                          {feat.description}
                                        </p>
                                      </div>

                                      <div className="hidden sm:flex items-center gap-1.5 justify-end">
                                        {selectedTarget.kind !== 'role' && st.isOverridden ? (
                                          <>
                                            <span
                                              className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                                                st.allowed
                                                  ? 'bg-[#E6FCF5] text-[#088E6A] border-[#96F2D7] dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                                                  : 'bg-[#FFF1F0] text-[#CF1322] border-[#FFA39E] dark:bg-red-950/40 dark:text-red-300 dark:border-red-900'
                                              }`}
                                            >
                                              {st.sourceLabel}
                                            </span>
                                            {!st.locked && (
                                              <SahoTooltip
                                                content="Bỏ ghi đè — quay lại kế thừa"
                                                placement="top"
                                              >
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setTargetFeatureValue(
                                                      selectedTarget,
                                                      feat.key,
                                                      'inherit'
                                                    )
                                                  }
                                                  className="w-6 h-6 rounded-md border border-[#E2E8F0] dark:border-slate-700 hover:border-[#1890FF] text-[#838899] hover:text-[#1890FF] flex items-center justify-center cursor-pointer"
                                                >
                                                  <RotateCcw className="w-3 h-3" />
                                                </button>
                                              </SahoTooltip>
                                            )}
                                          </>
                                        ) : (
                                          <span
                                            className={`text-[11px] px-2 py-0.5 rounded-full ${
                                              st.isOverridden
                                                ? 'bg-[#E6F7FF] text-[#096DD9] font-semibold'
                                                : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#838899] dark:text-slate-400'
                                            }`}
                                          >
                                            {st.sourceLabel}
                                          </span>
                                        )}
                                      </div>

                                      <div className="w-[72px] flex items-center justify-center">
                                        {st.locked ? (
                                          <SahoTooltip
                                            content={
                                              selectedTarget.kind === 'role' &&
                                              selectedTarget.role === 'Admin'
                                                ? 'Admin luôn có 100% quyền'
                                                : govLocked
                                                ? 'Quyền quản trị cốt lõi chỉ Admin được cấp'
                                                : 'Chỉ xem'
                                            }
                                            placement="left"
                                          >
                                            <span className="w-5 h-5 rounded-[4px] bg-[#E6F7FF] dark:bg-sky-950/50 text-[#1890FF] flex items-center justify-center">
                                              <Lock className="w-3 h-3" />
                                            </span>
                                          </SahoTooltip>
                                        ) : (
                                          <SahoCheckbox
                                            checked={st.allowed}
                                            onChange={(checked) =>
                                              setTargetFeatureValue(
                                                selectedTarget,
                                                feat.key,
                                                checked
                                              )
                                            }
                                            size="lg"
                                          />
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Figma Legend Footer */}
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11.5px] text-[#838899] dark:text-slate-400 pt-1">
                      <span>
                        <strong>Kế thừa</strong> = tự động nhận quyền từ cấp trên nếu không ghi đè
                      </span>
                      <span>
                        <strong>Ghi đè team/cấp</strong> = ưu tiên hơn vai trò chuẩn mặc định
                      </span>
                      <span>
                        <strong>Cấp riêng từng người</strong> = ưu tiên cao nhất (bấm nút Thành viên)
                      </span>
                    </div>
                  </div>
                ) : (
                  /* Sub-view B: Members inside Selected Group */
                  <div className="space-y-3">
                    {selectedTargetMembers.length === 0 ? (
                      <div className="py-10 text-center text-[13px] text-[#838899] dark:text-slate-400">
                        Chưa có thành viên nào trong nhóm này.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#F1F5F9] dark:divide-slate-800 rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 overflow-hidden">
                        {selectedTargetMembers.map((member) => {
                          const ov = getUserOverrideStats(member.account, matrixState, visibleFeatureKeys);
                          const isTargetRootAdmin = isRootAdminAccount(member);
                          const isTargetAdmin = member.role === 'Admin' || isTargetRootAdmin;
                          const canCustomizeThisMember =
                            !isTargetRootAdmin && (!isTargetAdmin || isRootAdmin);

                          return (
                            <div
                              key={member.id}
                              className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[#FAFBFD] dark:hover:bg-slate-800/40 transition"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <UserAvatar user={member} size="md" />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                                      {member.name}
                                    </span>
                                    <span className="text-[11px] font-mono text-[#838899]">
                                      @{member.account}
                                    </span>
                                    {canCustomizeThisMember && ov.granted > 0 && (
                                      <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-[#E6FCF5] text-[#088E6A]">
                                        +{ov.granted} cấp riêng
                                      </span>
                                    )}
                                    {canCustomizeThisMember && ov.revoked > 0 && (
                                      <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-[#FFF1F0] text-[#CF1322]">
                                        -{ov.revoked} thu hồi
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 flex-wrap mt-0.5 text-[11px] text-[#838899]">
                                    <span>{member.role}</span>
                                    {(member.specializations || []).length > 0 && (
                                      <span>· {(member.specializations || []).join(', ')}</span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <button
                                type="button"
                                onClick={() => setEditingMemberAccount(member.account)}
                                className="h-[32px] px-3 rounded-[8px] border border-[#BAE0FF] dark:border-sky-800 bg-[#F0F7FF] dark:bg-sky-950/40 hover:bg-[#E6F7FF] text-[#096DD9] dark:text-sky-300 text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                              >
                                <UserCog className="w-3.5 h-3.5" />
                                <span>{canCustomizeThisMember ? 'Cấp quyền riêng' : 'Xem quyền'}</span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: ALL MEMBERS DIRECTORY (PER-USER OVERRIDES)                     */}
      {/* ===================================================================== */}
      {topTab === 'MEMBERS' && (
        <div className="rounded-[12px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 space-y-4">
          {editingMemberUser ? (
            renderMemberOverrideEditor(editingMemberUser, () =>
              setEditingMemberAccount(null)
            )
          ) : (
            <>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-[#9AA0AE] absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Tìm tên, @account, team..."
                    className="w-full h-[36px] pl-9 pr-3 rounded-[8px] bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[13px] focus:outline-none focus:border-[#1890FF] focus:bg-white dark:focus:bg-slate-900"
                  />
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <Dropdown
                    value={memberTeamFilter}
                    onChange={(val) => setMemberTeamFilter(val)}
                    options={[
                      { value: 'ALL', label: 'Tất cả team' },
                      ...sortedRoles.map((r) => ({
                        value: r.code,
                        label:
                          r.name && r.name.toLowerCase() !== r.code.toLowerCase()
                            ? `${r.code} · ${r.name}`
                            : r.code,
                      })),
                    ]}
                    className="w-[160px]"
                    buttonClassName="h-[34px] px-3 text-[12px] bg-[#F8FAFB] dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 font-medium text-[#1D202A] dark:text-slate-200 rounded-[8px]"
                  />

                  {(
                    [
                      ['ALL', 'Tất cả'],
                      ['OVERRIDDEN', 'Có cấp riêng'],
                      ['AI_ALLOWED', 'Có quyền AI'],
                      ['MEETING_ALLOWED', 'Phòng họp'],
                    ] as Array<[MemberFilter, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setMemberFilter(val)}
                      className={`h-[32px] px-3 rounded-full text-[12px] font-medium transition cursor-pointer ${
                        memberFilter === val
                          ? 'bg-[#1890FF] text-white'
                          : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 hover:bg-[#E6F7FF] hover:text-[#1890FF]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-[#F1F5F9] dark:divide-slate-800 rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 overflow-hidden">
                {filteredDirectoryUsers.length === 0 ? (
                  <div className="py-10 text-center text-[13px] text-[#838899]">
                    Không tìm thấy thành viên phù hợp.
                  </div>
                ) : (
                  filteredDirectoryUsers.map((member) => {
                    const ov = getUserOverrideStats(member.account, matrixState, visibleFeatureKeys);
                    const totalAllowed = visibleFeatures.filter(
                      (f) => resolveUserFeaturePermission(member, f.key, matrixState).allowed
                    ).length;
                    const isTargetRootAdmin = isRootAdminAccount(member);
                    const isTargetAdmin = member.role === 'Admin' || isTargetRootAdmin;
                    const canCustomizeThisMember =
                      !isTargetRootAdmin && (!isTargetAdmin || isRootAdmin);

                    return (
                      <div
                        key={member.id}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#FAFBFD] dark:hover:bg-slate-800/40 transition"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <UserAvatar user={member} size="md" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[13.5px] font-semibold text-[#1D202A] dark:text-slate-100 truncate">
                                {member.name}
                              </span>
                              <span className="text-[11px] font-mono text-[#838899]">
                                @{member.account}
                              </span>
                              <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300">
                                {member.role}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap mt-1">
                              {(member.specializations || []).map((spec) => (
                                <span
                                  key={spec}
                                  className="text-[10.5px] font-medium px-1.5 py-0.5 rounded bg-[#F0F7FF] dark:bg-sky-950/40 text-[#096DD9] dark:text-sky-300"
                                >
                                  {spec} · {getUserRoleInSpec(member, spec)}
                                </span>
                              ))}
                              {canCustomizeThisMember && ov.granted > 0 && (
                                <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-[#E6FCF5] text-[#088E6A]">
                                  +{ov.granted} cấp riêng
                                </span>
                              )}
                              {canCustomizeThisMember && ov.revoked > 0 && (
                                <span className="text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-[#FFF1F0] text-[#CF1322]">
                                  -{ov.revoked} thu hồi
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
                          <span className="text-[12px] font-mono font-semibold text-[#5B6070] dark:text-slate-400">
                            {totalAllowed}/{visibleFeatures.length} quyền
                          </span>
                          <button
                            type="button"
                            onClick={() => setEditingMemberAccount(member.account)}
                            className="h-[32px] px-3 rounded-[8px] border border-[#BAE0FF] dark:border-sky-800 bg-[#F0F7FF] dark:bg-sky-950/40 hover:bg-[#E6F7FF] text-[#096DD9] dark:text-sky-300 text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            <span>{canCustomizeThisMember ? 'Tùy chỉnh quyền' : 'Xem quyền'}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: AUDIT LOG                                                      */}
      {/* ===================================================================== */}
      {topTab === 'AUDIT' && (
        <div className="rounded-[12px] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-[#9AA0AE] absolute left-3 top-2.5" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Tìm người sửa, đối tượng, tên quyền..."
                className="w-full h-[36px] pl-9 pr-3 rounded-[8px] bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[13px] focus:outline-none focus:border-[#1890FF]"
              />
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {(
                [
                  ['ALL', 'Tất cả'],
                  ['role', 'Vai trò'],
                  ['team', 'Team'],
                  ['team-role', 'Cấp trong team'],
                  ['member', 'Thành viên'],
                  ['reset', 'Khôi phục'],
                ] as Array<[AuditTypeFilter, string]>
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setAuditTypeFilter(val)}
                  className={`h-[30px] px-3 rounded-full text-[12px] font-medium transition cursor-pointer ${
                    auditTypeFilter === val
                      ? 'bg-[#1890FF] text-white'
                      : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 hover:bg-[#E6F7FF] hover:text-[#1890FF]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredAuditLogs.length === 0 ? (
            <div className="py-12 text-center space-y-2 text-[#838899] dark:text-slate-400">
              <History className="w-8 h-8 mx-auto opacity-40" />
              <p className="text-[13px]">
                Chưa có lịch sử thay đổi phân quyền nào được ghi nhận.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[#F1F5F9] dark:divide-slate-800 rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 overflow-hidden">
              {filteredAuditLogs.map((log) => (
                <div key={log.id} className="p-4 space-y-2 hover:bg-[#FAFBFD] dark:hover:bg-slate-800/30 transition">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap text-[12.5px]">
                      <span className="font-semibold text-[#1D202A] dark:text-slate-100">
                        {log.actorName}
                      </span>
                      <span className="font-mono text-[11px] text-[#838899]">
                        @{log.actorAccount}
                      </span>
                      <span className="text-[#838899]">đã cập nhật</span>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                          log.targetType === 'reset'
                            ? 'bg-[#FFF7E6] text-[#D46B08] border-[#FFD591]'
                            : log.targetType === 'member'
                            ? 'bg-[#F0F7FF] text-[#096DD9] border-[#BAE0FF]'
                            : log.targetType === 'team' || log.targetType === 'team-role'
                            ? 'bg-[#F9F0FF] text-[#722ED1] border-[#D3ADF7]'
                            : 'bg-[#F3F4F7] text-[#5B6070] border-[#E2E8F0]'
                        }`}
                      >
                        {log.targetLabel}
                      </span>
                    </div>
                    <span className="text-[11.5px] font-mono text-[#838899] shrink-0">
                      {formatDateTimeVi(log.timestamp)}
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {log.changes.map((ch, idx) => {
                      const fmt = (v: boolean | 'inherit') =>
                        v === 'inherit' ? 'Kế thừa' : v ? 'Bật' : 'Tắt';
                      const isGrant = ch.to === true;
                      const isRevoke = ch.to === false;
                      return (
                        <span
                          key={`${log.id}-${ch.featureKey}-${idx}`}
                          className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                            isGrant
                              ? 'bg-[#E6FCF5] text-[#088E6A] border-[#96F2D7] dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                              : isRevoke
                              ? 'bg-[#FFF1F0] text-[#CF1322] border-[#FFA39E] dark:bg-red-950/40 dark:text-red-300 dark:border-red-900'
                              : 'bg-[#F3F4F7] text-[#5B6070] border-[#E2E8F0] dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                          }`}
                        >
                          <span className="font-semibold">{ch.featureName}:</span>
                          <span>{fmt(ch.from)}</span>
                          <ArrowRight className="w-2.5 h-2.5" />
                          <span className="font-semibold">{fmt(ch.to)}</span>
                        </span>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Bảng Phân Quyền Mặc Định Chuẩn Modal */}
      <Modal
        isOpen={showDefaultsModal}
        onClose={() => setShowDefaultsModal(false)}
        size="4xl"
        icon={<Table2 className="w-4 h-4 text-[#1890FF]" />}
        title="Bảng Phân Quyền Mặc Định Chuẩn"
        description="Cấu hình gốc áp dụng cho từng vai trò khi chưa có ghi đè theo team hoặc cá nhân."
        footer={
          <div className="flex items-center justify-between gap-3 w-full">
            <div>
              {isStrictAdmin && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleResetToDefaults}
                  className="h-[34px] px-3.5 rounded-[8px] border border-[#FFA39E] bg-[#FFF1F0] hover:bg-[#FFCCC7] dark:bg-red-950/40 dark:border-red-900/60 text-[#CF1322] dark:text-red-300 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Khôi phục về mặc định này</span>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowDefaultsModal(false)}
              className="saho-modal-btn-secondary"
            >
              Đóng
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Summary counts per global role */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {(['Admin', 'Leader', 'Advisor', 'Member'] as UserRole[]).map((role) => {
              const count = visibleFeatures.filter(
                (f) => role === 'Admin' || f.defaultRoles.includes(role)
              ).length;
              return (
                <div
                  key={role}
                  className="rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB] dark:bg-slate-800/50 px-3 py-2.5 flex items-center justify-between"
                >
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: getLevelColorHex(role) }}
                    />
                    {role === 'Admin' ? 'Admin (Owner)' : role}
                  </span>
                  <span className="text-[12px] font-mono font-bold text-[#1890FF]">
                    {count}/{visibleFeatures.length}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 overflow-x-auto bg-white dark:bg-slate-900">
            <table className="w-full min-w-[640px] border-collapse text-left">
              <thead>
                <tr className="bg-[#F8FAFB] dark:bg-slate-800/70 border-b border-[#E8E9EF] dark:border-slate-800 text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300">
                  <th className="px-4 py-2.5">Module / Chức năng</th>
                  <th className="px-3 py-2.5 text-center w-[88px]">Admin</th>
                  <th className="px-3 py-2.5 text-center w-[88px]">Leader</th>
                  <th className="px-3 py-2.5 text-center w-[88px]">Advisor</th>
                  <th className="px-3 py-2.5 text-center w-[88px]">Member</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] dark:divide-slate-800">
                {SYSTEM_FEATURE_CATEGORIES.map((cat) => {
                  const catFeatures = visibleFeatures.filter((f) => f.category === cat.key);
                  return (
                    <React.Fragment key={`def-cat-${cat.key}`}>
                      <tr className="bg-[#FAFBFD] dark:bg-slate-800/35">
                        <td colSpan={5} className="px-4 py-2">
                          <span className="inline-flex items-center gap-2 text-[12.5px] font-semibold text-[#1D202A] dark:text-slate-100">
                            {getCategoryIcon(cat.key)}
                            <span>{cat.name.replace(/^[^\s]+\s/, '')}</span>
                          </span>
                        </td>
                      </tr>
                      {catFeatures.map((feat) => (
                        <tr
                          key={`def-feat-${feat.key}`}
                          className="hover:bg-[#FAFBFD] dark:hover:bg-slate-800/30 transition"
                        >
                          <td className="px-4 py-2.5 pl-9">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[13px] font-medium text-[#1D202A] dark:text-slate-100">
                                {feat.name}
                              </span>
                              {isRootAdminOnlyFeature(feat.key) && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#FFF7E6] text-[#D46B08] border border-[#FFD591] dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">
                                  <Lock className="w-2.5 h-2.5" />
                                  Chỉ @admin
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#838899] dark:text-slate-400">
                              {feat.description}
                            </div>
                            {feat.defaultAccounts && feat.defaultAccounts.length > 0 && (
                              <div className="text-[10.5px] text-[#096DD9] dark:text-sky-300 mt-0.5 font-medium">
                                Tài khoản mặc định: {feat.defaultAccounts.map((a) => `@${a}`).join(', ')}
                              </div>
                            )}
                          </td>
                          {(['Admin', 'Leader', 'Advisor', 'Member'] as UserRole[]).map((role) => {
                            const isRootOnly = isRootAdminOnlyFeature(feat.key);
                            const allowed = role === 'Admin' || feat.defaultRoles.includes(role);
                            return (
                              <td key={`${feat.key}-${role}`} className="px-3 py-2.5 text-center">
                                {role === 'Admin' && isRootOnly ? (
                                  <SahoTooltip content="Chỉ @admin mặc định bật" placement="top">
                                    <span className="inline-flex items-center justify-center px-1.5 py-0.5 rounded-full bg-[#FFF7E6] text-[#D46B08] border border-[#FFD591] text-[10px] font-semibold whitespace-nowrap dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800">
                                      @admin
                                    </span>
                                  </SahoTooltip>
                                ) : allowed ? (
                                  <span
                                    className={`inline-flex items-center justify-center w-6 h-6 rounded-full ${
                                      role === 'Admin'
                                        ? 'bg-[#E6F7FF] text-[#1890FF] dark:bg-sky-950/60'
                                        : 'bg-[#E6FCF5] text-[#0AB185] dark:bg-emerald-950/50'
                                    }`}
                                  >
                                    {role === 'Admin' ? (
                                      <Lock className="w-3 h-3" />
                                    ) : (
                                      <Check className="w-3.5 h-3.5" strokeWidth={2.75} />
                                    )}
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center justify-center text-[#CBD5E1] dark:text-slate-600">
                                    <Minus className="w-3.5 h-3.5" />
                                  </span>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </Modal>
    </div>
  );
};

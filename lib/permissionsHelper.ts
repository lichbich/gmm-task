import { UserRole, User, RoleItem, getUserRoleInSpec } from '../types/task';

export interface SystemFeatureDefinition {
  id: string;
  key: string;
  category: 'ai' | 'meetings' | 'tasks' | 'tickets' | 'admin';
  categoryName: string;
  name: string;
  description: string;
  badge?: string;
  defaultRoles: UserRole[];
  defaultAccounts?: string[];
  rootAdminOnly?: boolean;
}

export const SYSTEM_FEATURE_CATEGORIES = [
  { key: 'ai', name: '🤖 Trí Tuệ Nhân Tạo (AI Intelligence)', color: 'purple' },
  { key: 'meetings', name: '🎥 Giao Tiếp & Phòng Họp', color: 'emerald' },
  { key: 'tasks', name: '📋 Quản Lý Task & Tiến Độ', color: 'blue' },
  { key: 'tickets', name: '🎫 Yêu Cầu Phối Hợp (Tickets)', color: 'amber' },
  { key: 'admin', name: '⚙️ Quản Trị Hệ Thống (Admin)', color: 'rose' },
] as const;

export const ADMIN_ONLY_GOVERNANCE_FEATURES = [
  'user_manage',
  'role_manage',
  'permissions_manage',
] as const;

export function isAdminOnlyGovernanceFeature(featureKey: string): boolean {
  return (ADMIN_ONLY_GOVERNANCE_FEATURES as readonly string[]).includes(featureKey);
}

export const ROOT_ADMIN_ONLY_FEATURES = ['cat_cursor_access'] as const;

export function isRootAdminAccount(user?: Pick<User, 'account'> | null): boolean {
  return (user?.account || '').trim().toLowerCase() === 'admin';
}

export function isRootAdminOnlyFeature(featureKey: string): boolean {
  return (ROOT_ADMIN_ONLY_FEATURES as readonly string[]).includes(featureKey);
}

export function getVisibleSystemFeatures(
  viewer?: Pick<User, 'account'> | null
): SystemFeatureDefinition[] {
  if (isRootAdminAccount(viewer)) return SYSTEM_FEATURES;
  return SYSTEM_FEATURES.filter((f) => !isRootAdminOnlyFeature(f.key));
}

function syncRootKeysInRecord(
  prevMap: Record<string, boolean> | undefined,
  nextMap: Record<string, boolean> | undefined
): Record<string, boolean> | undefined {
  const result: Record<string, boolean> = nextMap ? { ...nextMap } : {};
  let changed = false;
  for (const key of ROOT_ADMIN_ONLY_FEATURES) {
    if (prevMap && prevMap[key] !== undefined) {
      result[key] = prevMap[key];
      changed = true;
    } else if (key in result) {
      delete result[key];
      changed = true;
    }
  }
  if (!changed && !nextMap) return undefined;
  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Guarantees non-@admin actors (e.g. @QuynhNV or PO) cannot overwrite, wipe, or inject
 * root-admin-only permission keys when saving or resetting the permissions matrix.
 */
export function preserveRootAdminOnlyPermissions(
  prevMatrix: SystemPermissionsMatrix | null | undefined,
  nextMatrix: SystemPermissionsMatrix
): SystemPermissionsMatrix {
  const cloned: SystemPermissionsMatrix = {
    ...nextMatrix,
    rolePermissions: JSON.parse(JSON.stringify(nextMatrix.rolePermissions || {})),
    teamOverrides: JSON.parse(JSON.stringify(nextMatrix.teamOverrides || {})),
    teamRoleOverrides: JSON.parse(JSON.stringify(nextMatrix.teamRoleOverrides || {})),
    userOverrides: JSON.parse(JSON.stringify(nextMatrix.userOverrides || {})),
    auditLogs: Array.isArray(nextMatrix.auditLogs) ? [...nextMatrix.auditLogs] : [],
  };

  if (!prevMatrix) return cloned;

  // 1. rolePermissions
  const roleKeys = new Set([
    ...Object.keys(prevMatrix.rolePermissions || {}),
    ...Object.keys(cloned.rolePermissions || {}),
  ]);
  roleKeys.forEach((roleKey) => {
    const synced = syncRootKeysInRecord(
      prevMatrix.rolePermissions?.[roleKey],
      cloned.rolePermissions?.[roleKey]
    );
    if (synced) cloned.rolePermissions[roleKey] = synced;
    else delete cloned.rolePermissions[roleKey];
  });

  // 2. teamOverrides
  const teamKeys = new Set([
    ...Object.keys(prevMatrix.teamOverrides || {}),
    ...Object.keys(cloned.teamOverrides || {}),
  ]);
  teamKeys.forEach((teamKey) => {
    const synced = syncRootKeysInRecord(
      prevMatrix.teamOverrides?.[teamKey],
      cloned.teamOverrides?.[teamKey]
    );
    if (synced) cloned.teamOverrides![teamKey] = synced;
    else delete cloned.teamOverrides![teamKey];
  });

  // 3. teamRoleOverrides
  const trTeamKeys = new Set([
    ...Object.keys(prevMatrix.teamRoleOverrides || {}),
    ...Object.keys(cloned.teamRoleOverrides || {}),
  ]);
  trTeamKeys.forEach((teamKey) => {
    const prevLevels = prevMatrix.teamRoleOverrides?.[teamKey] || {};
    const nextLevels = cloned.teamRoleOverrides?.[teamKey] || {};
    const levelKeys = new Set([...Object.keys(prevLevels), ...Object.keys(nextLevels)]);
    const mergedLevels: Record<string, Record<string, boolean>> = {};
    levelKeys.forEach((lvl) => {
      const synced = syncRootKeysInRecord(prevLevels[lvl], nextLevels[lvl]);
      if (synced) mergedLevels[lvl] = synced;
    });
    if (Object.keys(mergedLevels).length > 0) {
      cloned.teamRoleOverrides![teamKey] = mergedLevels;
    } else {
      delete cloned.teamRoleOverrides![teamKey];
    }
  });

  // 4. userOverrides (case-insensitive match so casing differences don't drop keys)
  const userKeyMap = new Map<string, { prevKey?: string; nextKey?: string }>();
  Object.keys(prevMatrix.userOverrides || {}).forEach((k) => {
    const lower = k.trim().toLowerCase();
    userKeyMap.set(lower, { ...(userKeyMap.get(lower) || {}), prevKey: k });
  });
  Object.keys(cloned.userOverrides || {}).forEach((k) => {
    const lower = k.trim().toLowerCase();
    userKeyMap.set(lower, { ...(userKeyMap.get(lower) || {}), nextKey: k });
  });
  userKeyMap.forEach(({ prevKey, nextKey }) => {
    const prevMap = prevKey ? prevMatrix.userOverrides?.[prevKey] : undefined;
    const nextMap = nextKey ? cloned.userOverrides?.[nextKey] : undefined;
    const targetKey = nextKey || prevKey;
    if (!targetKey) return;
    const synced = syncRootKeysInRecord(prevMap, nextMap);
    if (synced) cloned.userOverrides[targetKey] = synced;
    else delete cloned.userOverrides[targetKey];
  });

  return cloned;
}

export const SYSTEM_FEATURES: SystemFeatureDefinition[] = [
  // 1. AI Features
  {
    id: 'feat-ai-assistant',
    key: 'ai_assistant',
    category: 'ai',
    categoryName: 'Trí Tuệ Nhân Tạo (AI Features)',
    name: 'AI Trợ Lý Dự Án',
    description: 'Sử dụng chatbot AI thông minh để hỏi đáp dữ liệu, tra cứu tiến độ, phân tích rủi ro & giải đáp quy trình.',
    defaultRoles: ['Admin'],
    defaultAccounts: ['admin', 'LichDT', 'QuynhNV', 'NhiHT'],
  },
  {
    id: 'feat-ai-weekly-report',
    key: 'ai_weekly_report',
    category: 'ai',
    categoryName: 'Trí Tuệ Nhân Tạo (AI Features)',
    name: 'AI Báo Cáo Tuần',
    description: 'Tự động tạo báo cáo tổng hợp tiến độ tuần, phân tích điểm nghẽn, hiệu suất và đề xuất hành động bằng AI.',
    defaultRoles: ['Admin'],
    defaultAccounts: ['admin', 'LichDT', 'QuynhNV', 'NhiHT'],
  },

  // 1.5. Meetings & Voice/Video Communication
  {
    id: 'feat-meeting-access',
    key: 'meeting_access',
    category: 'meetings',
    categoryName: 'Giao Tiếp & Phòng Họp',
    name: 'Truy Cập Phòng Họp',
    description: 'Hiển thị mục Phòng Họp trên Sidebar, tham gia gọi thoại/video, chia sẻ màn hình, chat và ghi biên bản họp.',
    defaultRoles: ['Admin', 'Leader', 'Advisor', 'Member'],
  },
  {
    id: 'feat-meeting-edit',
    key: 'meeting_edit',
    category: 'meetings',
    categoryName: 'Giao Tiếp & Phòng Họp',
    name: 'Chỉnh Sửa Phòng Họp',
    description: 'Đổi tên, mô tả mọi phòng họp, ghim/bỏ ghim và kéo thả sắp xếp thứ tự phòng (thành viên luôn tự sửa được phòng do mình tạo).',
    defaultRoles: ['Admin'],
  },
  {
    id: 'feat-meeting-delete',
    key: 'meeting_delete',
    category: 'meetings',
    categoryName: 'Giao Tiếp & Phòng Họp',
    name: 'Xóa Phòng Họp',
    description: 'Xóa mọi phòng họp khỏi hệ thống (thành viên luôn tự xóa được phòng do chính mình tạo).',
    defaultRoles: ['Admin'],
  },

  // 2. Task Management
  {
    id: 'feat-task-create',
    key: 'task_create',
    category: 'tasks',
    categoryName: 'Quản Lý Task & Tiến Độ',
    name: 'Tạo Task Mới',
    description: 'Thêm mới các đầu việc vào Milestone của các nhóm chuyên môn.',
    defaultRoles: ['Admin', 'Leader', 'Advisor', 'Member'],
  },
  {
    id: 'feat-task-edit-all',
    key: 'task_edit_all',
    category: 'tasks',
    categoryName: 'Quản Lý Task & Tiến Độ',
    name: 'Chỉnh Sửa Mọi Task',
    description: 'Chỉnh sửa nội dung, role, hạn chót và người thực hiện của tất cả task trong hệ thống.',
    defaultRoles: ['Admin', 'Leader'],
  },
  {
    id: 'feat-task-delete',
    key: 'task_delete',
    category: 'tasks',
    categoryName: 'Quản Lý Task & Tiến Độ',
    name: 'Xóa Task',
    description: 'Xóa bỏ các đầu việc khỏi hệ thống quản lý.',
    defaultRoles: ['Admin', 'Leader'],
  },
  {
    id: 'feat-task-report-effort',
    key: 'task_report_effort',
    category: 'tasks',
    categoryName: 'Quản Lý Task & Tiến Độ',
    name: 'Báo Cáo Giờ Làm & Tiến Độ',
    description: 'Cập nhật giờ làm thực tế (Effort), phần trăm hoàn thành (%) và gửi ghi chú trao đổi.',
    defaultRoles: ['Admin', 'Leader', 'Advisor', 'Member'],
  },
  {
    id: 'feat-task-assign',
    key: 'task_assign',
    category: 'tasks',
    categoryName: 'Quản Lý Task & Tiến Độ',
    name: 'Phân Bổ & Giao Việc',
    description: 'Chỉ định nhân sự thực hiện (Assignee) và nhân sự phối hợp hỗ trợ (Supporters).',
    defaultRoles: ['Admin', 'Leader'],
  },
  {
    id: 'feat-milestone-manage',
    key: 'milestone_manage',
    category: 'tasks',
    categoryName: 'Quản Lý Task & Tiến Độ',
    name: 'Quản Lý Milestone',
    description: 'Tạo mới, sắp xếp thứ tự, đổi tên hoặc xóa các mốc giai đoạn (Milestone).',
    defaultRoles: ['Admin', 'Leader'],
  },
  {
    id: 'feat-week-rollover',
    key: 'week_rollover',
    category: 'tasks',
    categoryName: 'Quản Lý Task & Tiến Độ',
    name: 'Chốt Tuần & Rollback',
    description: 'Thực hiện chốt tuần, luân chuyển task tồn đọng sang tuần mới và hoàn tác chốt tuần.',
    defaultRoles: ['Admin', 'Leader'],
  },

  // 3. Tickets
  {
    id: 'feat-ticket-create',
    key: 'ticket_create',
    category: 'tickets',
    categoryName: 'Yêu Cầu Phối Hợp (Tickets)',
    name: 'Tạo Ticket Yêu Cầu',
    description: 'Gửi ticket yêu cầu hỗ trợ hoặc phối hợp nghiệp vụ sang bộ phận khác.',
    defaultRoles: ['Admin', 'Leader', 'Advisor', 'Member'],
  },
  {
    id: 'feat-ticket-assign',
    key: 'ticket_assign',
    category: 'tickets',
    categoryName: 'Yêu Cầu Phối Hợp (Tickets)',
    name: 'Phân Phối Ticket',
    description: 'Gán người xử lý cho các ticket được gửi tới bộ phận của mình.',
    defaultRoles: ['Admin', 'Leader'],
  },
  {
    id: 'feat-ticket-close-resolve',
    key: 'ticket_close_resolve',
    category: 'tickets',
    categoryName: 'Yêu Cầu Phối Hợp (Tickets)',
    name: 'Nghiệm Thu & Đóng Ticket',
    description: 'Xác nhận xử lý hoàn tất hoặc hủy/đóng các ticket yêu cầu.',
    defaultRoles: ['Admin', 'Leader'],
  },

  // 4. System Administration
  {
    id: 'feat-user-manage',
    key: 'user_manage',
    category: 'admin',
    categoryName: 'Quản Trị Hệ Thống',
    name: 'Quản Lý Tài Khoản Thành Viên',
    description: 'Thêm, sửa, xóa, khóa tài khoản nhân sự và cấp lại mật khẩu đăng nhập.',
    defaultRoles: ['Admin'],
  },
  {
    id: 'feat-role-manage',
    key: 'role_manage',
    category: 'admin',
    categoryName: 'Quản Trị Hệ Thống',
    name: 'Quản Lý Danh Mục Role & Chuyên Môn',
    description: 'Tạo mới, chỉnh sửa danh mục các vị trí chuyên môn và bảng màu nhận diện.',
    defaultRoles: ['Admin'],
  },
  {
    id: 'feat-resource-manage',
    key: 'resource_manage',
    category: 'admin',
    categoryName: 'Quản Trị Hệ Thống',
    name: 'Quản Lý Tài Nguyên Dự Án',
    description: 'Thêm, sửa, xóa các liên kết tài liệu thiết kế, API và source code.',
    defaultRoles: ['Admin', 'Leader'],
  },
  {
    id: 'feat-permissions-manage',
    key: 'permissions_manage',
    category: 'admin',
    categoryName: 'Quản Trị Hệ Thống',
    name: 'Cấu Hình Ma Trận Phân Quyền',
    description: 'Toàn quyền điều chỉnh ma trận phân quyền hệ thống cho tất cả vai trò và thành viên.',
    defaultRoles: ['Admin'],
  },
  {
    id: 'feat-cat-cursor-access',
    key: 'cat_cursor_access',
    category: 'admin',
    categoryName: 'Quản Trị Hệ Thống',
    name: 'Cat Cursor (Mèo Con Trỏ)',
    description: 'Hiển thị biểu tượng cài đặt và sử dụng hiệu ứng mèo chạy theo con trỏ chuột trên hệ thống.',
    defaultRoles: [],
    defaultAccounts: ['admin'],
    rootAdminOnly: true,
  },
];

export interface PermissionAuditChange {
  featureKey: string;
  featureName: string;
  from: boolean | 'inherit';
  to: boolean | 'inherit';
}

export interface PermissionAuditLogEntry {
  id: string;
  timestamp: number;
  actorAccount: string;
  actorName: string;
  actorRole: string;
  targetType: 'role' | 'team' | 'team-role' | 'member' | 'reset';
  targetId: string;
  targetLabel: string;
  changes: PermissionAuditChange[];
}

export interface SystemPermissionsMatrix {
  rolePermissions: Record<string, Record<string, boolean>>;
  /** Optional team-wide overrides: teamOverrides[specCode][featureKey] = boolean */
  teamOverrides?: Record<string, Record<string, boolean>>;
  /** Optional team + role-level overrides: teamRoleOverrides[specCode][roleLevel][featureKey] = boolean */
  teamRoleOverrides?: Record<string, Record<string, Record<string, boolean>>>;
  userOverrides: Record<string, Record<string, boolean>>;
  /** Latest 100 permission change audit logs */
  auditLogs?: PermissionAuditLogEntry[];
  updatedAt?: number;
  updatedBy?: string;
}

function findCaseInsensitiveEntry<T>(
  map: Record<string, T> | undefined | null,
  targetKey?: string | null
): [string, T] | undefined {
  if (!map || !targetKey) return undefined;
  const cleanTarget = targetKey.trim().toLowerCase();
  if (!cleanTarget) return undefined;
  return Object.entries(map).find(([k]) => k.trim().toLowerCase() === cleanTarget);
}

export function getDefaultPermissionsMatrix(): SystemPermissionsMatrix {
  const rolePermissions: Record<string, Record<string, boolean>> = {
    Admin: {},
    Leader: {},
    Advisor: {},
    Member: {},
  };

  const userOverrides: Record<string, Record<string, boolean>> = {};

  SYSTEM_FEATURES.forEach((feat) => {
    rolePermissions.Admin[feat.key] = isRootAdminOnlyFeature(feat.key) ? false : true;
    rolePermissions.Leader[feat.key] = feat.defaultRoles.includes('Leader');
    rolePermissions.Advisor[feat.key] = feat.defaultRoles.includes('Advisor');
    rolePermissions.Member[feat.key] = feat.defaultRoles.includes('Member');

    if (feat.defaultAccounts) {
      feat.defaultAccounts.forEach((acc) => {
        if (!userOverrides[acc]) userOverrides[acc] = {};
        userOverrides[acc][feat.key] = true;
      });
    }
  });

  return {
    rolePermissions,
    teamOverrides: {},
    teamRoleOverrides: {},
    userOverrides,
    auditLogs: [],
    updatedAt: Date.now(),
  };
}

/**
 * Single source of truth for resolving a global Role's effective permission on a feature (Tier 1).
 */
export function getEffectiveRolePermission(
  role: UserRole,
  featureKey: string,
  matrix?: SystemPermissionsMatrix | null
): boolean {
  if (role === 'Admin') return !isRootAdminOnlyFeature(featureKey);
  const currentMatrix = matrix || getDefaultPermissionsMatrix();
  const explicit = currentMatrix.rolePermissions?.[role]?.[featureKey];
  if (explicit !== undefined) return Boolean(explicit);
  const feat = SYSTEM_FEATURES.find((f) => f.key === featureKey);
  return feat ? feat.defaultRoles.includes(role) : false;
}

/**
 * A team-wide override is redundant when all three non-admin global roles
 * already resolve to the exact same boolean value for this feature.
 */
export function isTeamOverrideRedundant(
  featureKey: string,
  explicitVal: boolean,
  matrix?: SystemPermissionsMatrix | null
): boolean {
  const levels: UserRole[] = ['Leader', 'Advisor', 'Member'];
  return levels.every(
    (lvl) => getEffectiveRolePermission(lvl, featureKey, matrix) === explicitVal
  );
}

/**
 * Resolve a team-wide permission (Tier 2a) with fallback to a global role (default: Leader or specified fallbackRole).
 */
export function getEffectiveTeamPermission(
  specCode: string,
  featureKey: string,
  fallbackRole: UserRole = 'Member',
  matrix?: SystemPermissionsMatrix | null
): { allowed: boolean; source: 'team' | 'role'; explicit?: boolean } {
  const currentMatrix = matrix || getDefaultPermissionsMatrix();
  const teamEntry = findCaseInsensitiveEntry(currentMatrix.teamOverrides, specCode)?.[1];
  if (teamEntry && teamEntry[featureKey] !== undefined) {
    const val = Boolean(teamEntry[featureKey]);
    if (!isTeamOverrideRedundant(featureKey, val, currentMatrix)) {
      return { allowed: val, source: 'team', explicit: val };
    }
  }
  return {
    allowed: getEffectiveRolePermission(fallbackRole, featureKey, currentMatrix),
    source: 'role',
    explicit: undefined,
  };
}

/**
 * Resolve a team + role-level permission (Tier 2b: e.g. BA -> Leader).
 * Order: teamRoleOverrides[spec][roleLevel] -> teamOverrides[spec] -> rolePermissions[roleLevel].
 */
export function getEffectiveTeamRolePermission(
  specCode: string,
  roleLevel: UserRole,
  featureKey: string,
  matrix?: SystemPermissionsMatrix | null
): { allowed: boolean; source: 'team-role' | 'team' | 'role'; explicit?: boolean } {
  if (roleLevel === 'Admin') {
    return { allowed: !isRootAdminOnlyFeature(featureKey), source: 'role', explicit: undefined };
  }
  const currentMatrix = matrix || getDefaultPermissionsMatrix();
  const teamRes = getEffectiveTeamPermission(specCode, featureKey, roleLevel, currentMatrix);
  const teamRoleMap = findCaseInsensitiveEntry(currentMatrix.teamRoleOverrides, specCode)?.[1];
  const levelMap = teamRoleMap ? teamRoleMap[roleLevel] : undefined;
  if (levelMap && levelMap[featureKey] !== undefined) {
    const val = Boolean(levelMap[featureKey]);
    if (val !== teamRes.allowed) {
      return { allowed: val, source: 'team-role', explicit: val };
    }
  }

  return {
    allowed: teamRes.allowed,
    source: teamRes.source,
    explicit: undefined,
  };
}

export interface ResolvedUserPermission {
  allowed: boolean;
  source: 'admin' | 'member-override' | 'team-role' | 'team' | 'role' | 'default-account';
  sourceDetail?: string;
  inheritedAllowed: boolean;
  explicitOverride?: boolean;
}

/**
 * Full 3-tier permission resolver for a user:
 *  Admin (locked true)
 *  -> Tier 3: userOverrides[account][featureKey]
 *  -> Tier 2: teamRoleOverrides[spec][specRole][featureKey] -> teamOverrides[spec][featureKey]
 *     (if user belongs to multiple teams with explicit overrides, any explicit true wins)
 *  -> Tier 1: rolePermissions[user.role][featureKey] -> defaultAccounts -> feature defaultRoles
 */
export function resolveUserFeaturePermission(
  user: User,
  featureKey: string,
  matrix?: SystemPermissionsMatrix | null
): ResolvedUserPermission {
  const lowerAcc = (user.account || '').toLowerCase().trim();
  const role = user.role || 'Member';

  if (lowerAcc === 'admin') {
    return {
      allowed: true,
      source: 'admin',
      inheritedAllowed: true,
    };
  }

  if (role === 'Admin') {
    if (!isRootAdminOnlyFeature(featureKey)) {
      return {
        allowed: true,
        source: 'admin',
        inheritedAllowed: true,
      };
    }
    // Non-root Admin (e.g. @QuynhNV) does NOT auto-inherit root-admin-only features
    // from Admin role or team overrides; only explicit Tier 3 userOverrides set by @admin apply.
    const currentMatrix = matrix || getDefaultPermissionsMatrix();
    const userOverride = findCaseInsensitiveEntry(currentMatrix.userOverrides, lowerAcc)?.[1];
    if (userOverride && userOverride[featureKey] !== undefined) {
      const explicitVal = Boolean(userOverride[featureKey]);
      if (explicitVal !== false) {
        return {
          allowed: explicitVal,
          source: 'member-override',
          sourceDetail: 'Mặc định: Tắt (Chỉ @admin)',
          inheritedAllowed: false,
          explicitOverride: explicitVal,
        };
      }
    }
    return {
      allowed: false,
      source: 'role',
      sourceDetail: 'Chỉ @admin',
      inheritedAllowed: false,
      explicitOverride: undefined,
    };
  }

  const currentMatrix = matrix || getDefaultPermissionsMatrix();

  // Compute Tier 2 inherited overrides across all user's specializations (ignoring redundant overrides)
  const specs = Array.isArray(user.specializations) ? user.specializations.filter(Boolean) : [];
  const tier2Matches: Array<{
    allowed: boolean;
    source: 'team-role' | 'team';
    detail: string;
  }> = [];

  for (const spec of specs) {
    const specRole = getUserRoleInSpec(user, spec);
    const eff = getEffectiveTeamRolePermission(spec, specRole, featureKey, currentMatrix);
    if (eff.source === 'team-role') {
      tier2Matches.push({
        allowed: eff.allowed,
        source: 'team-role',
        detail: `${spec} · ${specRole}`,
      });
    } else if (eff.source === 'team') {
      tier2Matches.push({
        allowed: eff.allowed,
        source: 'team',
        detail: spec,
      });
    }
  }

  let inheritedAllowed: boolean;
  let inheritedSource: ResolvedUserPermission['source'];
  let inheritedDetail: string | undefined;

  if (tier2Matches.length > 0) {
    const allowMatch = tier2Matches.find((m) => m.allowed);
    const chosen = allowMatch || tier2Matches[0];
    inheritedAllowed = chosen.allowed;
    inheritedSource = chosen.source;
    inheritedDetail = chosen.detail;
  } else {
    const explicitRolePerm = currentMatrix.rolePermissions?.[role]?.[featureKey];
    const feat = SYSTEM_FEATURES.find((f) => f.key === featureKey);
    if (explicitRolePerm !== undefined) {
      inheritedAllowed = Boolean(explicitRolePerm);
      inheritedSource = 'role';
      inheritedDetail = role;
    } else if (feat?.defaultAccounts?.some((a) => a.toLowerCase() === lowerAcc)) {
      inheritedAllowed = true;
      inheritedSource = 'default-account';
      inheritedDetail = 'Mặc định tài khoản';
    } else {
      inheritedAllowed = getEffectiveRolePermission(role, featureKey, currentMatrix);
      inheritedSource = 'role';
      inheritedDetail = role;
    }
  }

  // Tier 3: Individual member override takes highest precedence (only when differing from inherited value)
  const userOverride = findCaseInsensitiveEntry(currentMatrix.userOverrides, lowerAcc)?.[1];
  if (userOverride && userOverride[featureKey] !== undefined) {
    const explicitVal = Boolean(userOverride[featureKey]);
    if (explicitVal !== inheritedAllowed) {
      return {
        allowed: explicitVal,
        source: 'member-override',
        sourceDetail: inheritedDetail,
        inheritedAllowed,
        explicitOverride: explicitVal,
      };
    }
  }

  return {
    allowed: inheritedAllowed,
    source: inheritedSource,
    sourceDetail: inheritedDetail,
    inheritedAllowed,
    explicitOverride: undefined,
  };
}

/**
 * Clean up redundant overrides top-down (Tier 2a -> Tier 2b -> Tier 3)
 * whenever a child override matches what it already inherits from its parent.
 */
export function pruneRedundantOverrides(
  matrix: SystemPermissionsMatrix,
  users: User[]
): SystemPermissionsMatrix {
  const next: SystemPermissionsMatrix = {
    rolePermissions: JSON.parse(JSON.stringify(matrix.rolePermissions || {})),
    teamOverrides: JSON.parse(JSON.stringify(matrix.teamOverrides || {})),
    teamRoleOverrides: JSON.parse(JSON.stringify(matrix.teamRoleOverrides || {})),
    userOverrides: JSON.parse(JSON.stringify(matrix.userOverrides || {})),
    auditLogs: Array.isArray(matrix.auditLogs) ? [...matrix.auditLogs] : [],
    updatedAt: matrix.updatedAt,
    updatedBy: matrix.updatedBy,
  };

  // Tier 2a: teamOverrides
  if (next.teamOverrides) {
    Object.keys(next.teamOverrides).forEach((specCode) => {
      const featMap = next.teamOverrides![specCode];
      if (!featMap) {
        delete next.teamOverrides![specCode];
        return;
      }
      Object.keys(featMap).forEach((fk) => {
        const rawVal = featMap[fk];
        if (rawVal === undefined || isTeamOverrideRedundant(fk, Boolean(rawVal), next)) {
          delete featMap[fk];
        }
      });
      if (Object.keys(featMap).length === 0) {
        delete next.teamOverrides![specCode];
      }
    });
  }

  // Tier 2b: teamRoleOverrides
  if (next.teamRoleOverrides) {
    Object.keys(next.teamRoleOverrides).forEach((specCode) => {
      const levelMap = next.teamRoleOverrides![specCode];
      if (!levelMap) {
        delete next.teamRoleOverrides![specCode];
        return;
      }
      Object.keys(levelMap).forEach((lvl) => {
        const featMap = levelMap[lvl];
        if (!featMap) {
          delete levelMap[lvl];
          return;
        }
        Object.keys(featMap).forEach((fk) => {
          const rawVal = featMap[fk];
          if (rawVal === undefined) {
            delete featMap[fk];
            return;
          }
          const parent = getEffectiveTeamPermission(specCode, fk, lvl as UserRole, next);
          if (Boolean(rawVal) === parent.allowed) {
            delete featMap[fk];
          }
        });
        if (Object.keys(featMap).length === 0) {
          delete levelMap[lvl];
        }
      });
      if (Object.keys(levelMap).length === 0) {
        delete next.teamRoleOverrides![specCode];
      }
    });
  }

  // Tier 3: userOverrides
  const userByLowerAccount = new Map<string, User>();
  users.forEach((u) => {
    const lower = (u.account || '').trim().toLowerCase();
    if (lower) userByLowerAccount.set(lower, u);
  });

  if (next.userOverrides) {
    Object.keys(next.userOverrides).forEach((accKey) => {
      const featMap = next.userOverrides[accKey];
      if (!featMap) {
        delete next.userOverrides[accKey];
        return;
      }
      const user = userByLowerAccount.get(accKey.trim().toLowerCase());
      if (!user) return; // Leave entries for unknown/unloaded accounts untouched
      Object.keys(featMap).forEach((fk) => {
        const rawVal = featMap[fk];
        if (
          isRootAdminAccount(user) ||
          rawVal === undefined ||
          resolveUserFeaturePermission(user, fk, next).source !== 'member-override'
        ) {
          delete featMap[fk];
        }
      });
      if (Object.keys(featMap).length === 0) {
        delete next.userOverrides[accKey];
      }
    });
  }

  return next;
}

export function checkUserSystemPermission(
  user?: User | null,
  featureKey?: string,
  matrix?: SystemPermissionsMatrix | null
): boolean {
  if (!user || !featureKey || user.disabled || user.status === 'disabled') return false;
  return resolveUserFeaturePermission(user, featureKey, matrix).allowed;
}

/**
 * Compute grouped audit log entries comparing previous and next SystemPermissionsMatrix states.
 */
export function computePermissionsDiffLogs(
  prevMatrix: SystemPermissionsMatrix,
  nextMatrix: SystemPermissionsMatrix,
  actor: Pick<User, 'account' | 'name' | 'role'> | null | undefined,
  roles: RoleItem[],
  users: User[],
  features: SystemFeatureDefinition[] = SYSTEM_FEATURES
): PermissionAuditLogEntry[] {
  const entries: PermissionAuditLogEntry[] = [];
  const now = Date.now();
  const actorAccount = actor?.account || 'admin';
  const actorName = actor?.name || actorAccount;
  const actorRole = actor?.role || 'Admin';

  const featureNameMap = new Map(features.map((f) => [f.key, f.name]));
  const roleNameMap = new Map(roles.map((r) => [r.code.trim().toLowerCase(), r.name || r.code]));
  const userNameMap = new Map(users.map((u) => [u.account.trim().toLowerCase(), u.name || u.account]));

  const makeId = (prefix: string, idx: number) =>
    `perm-log-${now}-${prefix}-${idx}-${Math.random().toString(36).slice(2, 6)}`;

  let seq = 0;

  // 1. Tier 1: Global role permissions (Leader, Advisor, Member)
  (['Leader', 'Advisor', 'Member'] as UserRole[]).forEach((role) => {
    const changes: PermissionAuditChange[] = [];
    features.forEach((feat) => {
      const prevVal = getEffectiveRolePermission(role, feat.key, prevMatrix);
      const nextVal = getEffectiveRolePermission(role, feat.key, nextMatrix);
      if (prevVal !== nextVal) {
        changes.push({
          featureKey: feat.key,
          featureName: featureNameMap.get(feat.key) || feat.key,
          from: prevVal,
          to: nextVal,
        });
      }
    });
    if (changes.length > 0) {
      entries.push({
        id: makeId('role', seq++),
        timestamp: now,
        actorAccount,
        actorName,
        actorRole,
        targetType: 'role',
        targetId: role,
        targetLabel: `Vai trò ${role}`,
        changes,
      });
    }
  });

  // 2. Tier 2a: Team-wide overrides (case-insensitive key grouping)
  const teamCodeMap = new Map<string, string>();
  Object.keys(prevMatrix.teamOverrides || {}).forEach((k) => {
    const lower = k.trim().toLowerCase();
    if (!teamCodeMap.has(lower)) teamCodeMap.set(lower, k);
  });
  Object.keys(nextMatrix.teamOverrides || {}).forEach((k) => {
    const lower = k.trim().toLowerCase();
    if (!teamCodeMap.has(lower)) teamCodeMap.set(lower, k);
  });
  teamCodeMap.forEach((displayCode, lowerCode) => {
    const changes: PermissionAuditChange[] = [];
    features.forEach((feat) => {
      const prevEff = getEffectiveTeamPermission(displayCode, feat.key, 'Member', prevMatrix);
      const nextEff = getEffectiveTeamPermission(displayCode, feat.key, 'Member', nextMatrix);
      const prevVal: boolean | 'inherit' = prevEff.source === 'team' ? prevEff.allowed : 'inherit';
      const nextVal: boolean | 'inherit' = nextEff.source === 'team' ? nextEff.allowed : 'inherit';
      if (prevVal !== nextVal) {
        changes.push({
          featureKey: feat.key,
          featureName: featureNameMap.get(feat.key) || feat.key,
          from: prevVal,
          to: nextVal,
        });
      }
    });
    if (changes.length > 0) {
      const displayName = roleNameMap.get(lowerCode);
      entries.push({
        id: makeId('team', seq++),
        timestamp: now,
        actorAccount,
        actorName,
        actorRole,
        targetType: 'team',
        targetId: displayCode,
        targetLabel:
          displayName && displayName.toLowerCase() !== lowerCode
            ? `Team ${displayCode} (${displayName})`
            : `Team ${displayCode}`,
        changes,
      });
    }
  });

  // 3. Tier 2b: Team + Role-level overrides (case-insensitive key grouping)
  const teamRoleCodeMap = new Map<string, string>();
  Object.keys(prevMatrix.teamRoleOverrides || {}).forEach((k) => {
    const lower = k.trim().toLowerCase();
    if (!teamRoleCodeMap.has(lower)) teamRoleCodeMap.set(lower, k);
  });
  Object.keys(nextMatrix.teamRoleOverrides || {}).forEach((k) => {
    const lower = k.trim().toLowerCase();
    if (!teamRoleCodeMap.has(lower)) teamRoleCodeMap.set(lower, k);
  });
  teamRoleCodeMap.forEach((displayCode) => {
    (['Leader', 'Advisor', 'Member'] as UserRole[]).forEach((level) => {
      const changes: PermissionAuditChange[] = [];
      features.forEach((feat) => {
        const prevEff = getEffectiveTeamRolePermission(displayCode, level, feat.key, prevMatrix);
        const nextEff = getEffectiveTeamRolePermission(displayCode, level, feat.key, nextMatrix);
        const prevVal: boolean | 'inherit' =
          prevEff.source === 'team-role' ? prevEff.allowed : 'inherit';
        const nextVal: boolean | 'inherit' =
          nextEff.source === 'team-role' ? nextEff.allowed : 'inherit';
        if (prevVal !== nextVal) {
          changes.push({
            featureKey: feat.key,
            featureName: featureNameMap.get(feat.key) || feat.key,
            from: prevVal,
            to: nextVal,
          });
        }
      });
      if (changes.length > 0) {
        entries.push({
          id: makeId('tr', seq++),
          timestamp: now,
          actorAccount,
          actorName,
          actorRole,
          targetType: 'team-role',
          targetId: `${displayCode}::${level}`,
          targetLabel: `${displayCode} · ${level}`,
          changes,
        });
      }
    });
  });

  // 4. Tier 3: Individual member overrides (case-insensitive key grouping)
  const accountMap = new Map<string, string>();
  Object.keys(prevMatrix.userOverrides || {}).forEach((k) => {
    const lower = k.trim().toLowerCase();
    if (!accountMap.has(lower)) accountMap.set(lower, k);
  });
  Object.keys(nextMatrix.userOverrides || {}).forEach((k) => {
    const lower = k.trim().toLowerCase();
    if (!accountMap.has(lower)) accountMap.set(lower, k);
  });
  const userByLowerAcc = new Map(users.map((u) => [u.account.trim().toLowerCase(), u]));
  accountMap.forEach((displayAcc, lowerAcc) => {
    const userObj = userByLowerAcc.get(lowerAcc);
    const prevMap = findCaseInsensitiveEntry(prevMatrix.userOverrides, lowerAcc)?.[1] || {};
    const nextMap = findCaseInsensitiveEntry(nextMatrix.userOverrides, lowerAcc)?.[1] || {};
    const changes: PermissionAuditChange[] = [];
    features.forEach((feat) => {
      let prevVal: boolean | 'inherit';
      let nextVal: boolean | 'inherit';
      if (userObj) {
        const prevEff = resolveUserFeaturePermission(userObj, feat.key, prevMatrix);
        const nextEff = resolveUserFeaturePermission(userObj, feat.key, nextMatrix);
        prevVal = prevEff.source === 'member-override' ? prevEff.allowed : 'inherit';
        nextVal = nextEff.source === 'member-override' ? nextEff.allowed : 'inherit';
      } else {
        prevVal = prevMap[feat.key] !== undefined ? Boolean(prevMap[feat.key]) : 'inherit';
        nextVal = nextMap[feat.key] !== undefined ? Boolean(nextMap[feat.key]) : 'inherit';
      }
      if (prevVal !== nextVal) {
        changes.push({
          featureKey: feat.key,
          featureName: featureNameMap.get(feat.key) || feat.key,
          from: prevVal,
          to: nextVal,
        });
      }
    });
    if (changes.length > 0) {
      const name = userNameMap.get(lowerAcc);
      entries.push({
        id: makeId('user', seq++),
        timestamp: now,
        actorAccount,
        actorName,
        actorRole,
        targetType: 'member',
        targetId: displayAcc,
        targetLabel: name && name !== displayAcc ? `${name} (@${displayAcc})` : `@${displayAcc}`,
        changes,
      });
    }
  });

  return entries;
}

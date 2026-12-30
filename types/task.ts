export type UserRole = 'Admin' | 'Leader' | 'Member' | 'Advisor';

export type Specialization = string;

export interface RoleItem {
  id: string;
  code: string; // e.g. "BA", "Design", "FE", "BE", "QA", "Mobile"
  name: string; // Tên hiển thị đầy đủ
  description?: string;
  color?: string; // e.g. "purple", "amber", "blue", "emerald", "rose", "indigo", "cyan", "slate"
  order?: number;
  createdAt?: string;
}

export interface User {
  id: string;
  name: string; // Họ và tên đầy đủ
  account: string; // Staff Code (Username dùng để đăng nhập, e.g. "QuynhNV", "ThanhNDT")
  role: UserRole; // Level / Vai trò cao nhất trong hệ thống (Admin, Leader, Member, Advisor)
  specializations: Specialization[]; // Multi-specialization (e.g. ['PO'], ['BA'], ['FE'], ['BE'], ['PM'])
  specializationRoles?: Record<Specialization, UserRole>; // Vai trò chi tiết theo từng chuyên môn (e.g. { 'PM': 'Leader', 'BA': 'Advisor' })
  cccd?: string; // Số Căn cước công dân
  bankAccount?: string; // Tài khoản ngân hàng
  email?: string; // Địa chỉ Gmail / Email
  phone?: string; // Số điện thoại liên hệ
  telegramAccount?: string; // Account Telegram (username không có @, VD: "lichbich")
  telegramUserId?: string; // ID số cố định của Telegram (tự động liên kết khi tương tác với Bot)
  technologies?: string; // Công nghệ / Kỹ năng
  birthDate?: string | number; // Năm sinh
  onboardDate?: string; // Ngày onboard (YYYY-MM-DD) để theo dõi và tính thâm niên
  totalEffort?: number; // Tổng giờ Effort tích lũy
  avatarUrl?: string;
  password?: string;
  tempPassword?: string; // Stored temporary password for Admin reference until first login completion
  firstLoginCompleted?: boolean;
  disabled?: boolean; // Set to true when user account is disabled/hidden
  status?: 'active' | 'disabled';
  disabledAt?: string; // ISO date string ghi nhận thời điểm tài khoản bị vô hiệu hóa
}

export const isUserDisabled = (user?: User | null): boolean =>
  Boolean(user && (user.disabled || user.status === 'disabled'));

/**
 * Standardize role name or specialization string to a canonical token (prevent substring false positives like "Back Office" matching "BA")
 */
export const normalizeRoleToken = (role?: string): string => {
  if (!role) return '';
  const r = role.toLowerCase().trim();
  if (r === 'des' || r === 'designer' || r === 'design' || r.includes('thiết kế')) return 'design';
  if (r === 'fe' || r === 'frontend' || r.includes('front-end') || r.includes('giao diện')) return 'fe';
  if (r === 'be' || r === 'backend' || r.includes('back-end') || r.includes('máy chủ')) return 'be';
  if (r === 'ba' || r.includes('business analyst') || r.includes('nghiệp vụ')) return 'ba';
  if (r === 'devops' || r === 'ops' || r.includes('hạ tầng') || r.includes('cloud')) return 'devops';
  if (r === 'ai' || r.includes('trí tuệ') || r.includes('machine learning')) return 'ai';
  if (r === 'po' || r.includes('product owner')) return 'po';
  if (r === 'qa' || r.includes('quality assurance')) return 'qa';
  if (r === 'qc' || r.includes('qc') || r.includes('tester') || r.includes('kiểm thử')) return 'qc';
  if (r === 'sa' || r.includes('kiến trúc')) return 'sa';
  if (r === 'pm' || r === 'project manager' || r.includes('quản lý dự án')) return 'pm';
  if (r === 'back office' || r === 'backoffice' || r === 'bop' || r.includes('hành chính') || r.includes('văn phòng')) return 'back office';
  return r;
};

/**
 * Dynamic role matching driven by the live `roles` table (no hardcoded role names/codes, no substring `.includes()`).
 * Matches when exact case-insensitive equality holds, or both values resolve to the exact same `RoleItem`
 * (by exact `id`, `code`, or `name`) in `roles`.
 */
export const isRoleMatched = (
  specA?: string,
  specB?: string,
  roles?: RoleItem[]
): boolean => {
  if (!specA || !specB) return false;
  const a = specA.trim().toLowerCase();
  const b = specB.trim().toLowerCase();
  if (!a || !b) return false;
  if (a === b) return true;

  if (roles && roles.length > 0) {
    const findRole = (val: string) =>
      roles.find((r) => {
        const rId = (r.id || '').trim().toLowerCase();
        const rCode = (r.code || '').trim().toLowerCase();
        const rName = (r.name || '').trim().toLowerCase();
        return val === rId || val === rCode || val === rName;
      });
    const roleA = findRole(a);
    const roleB = findRole(b);
    if (roleA && roleB) {
      return (
        roleA.id === roleB.id ||
        roleA.code.trim().toLowerCase() === roleB.code.trim().toLowerCase()
      );
    }
  }

  return false;
};

/**
 * Check if a specialization string matches a target role code accurately
 */
export const isSpecializationMatchingRole = (spec?: string, roleCode?: string): boolean => {
  if (!spec || !roleCode) return false;
  const sNorm = normalizeRoleToken(spec);
  const rNorm = normalizeRoleToken(roleCode);
  return sNorm === rNorm;
};

/**
 * Lấy vai trò của người dùng trong một nghiệp vụ chuyên môn cụ thể.
 * Ưu tiên specializationRoles[spec].
 * Nếu user ĐÃ có bản đồ specializationRoles thì bất kỳ team nào chưa được gán rõ ràng đều mặc định là 'Member'
 * (tránh việc Leader tự tích thêm team mới rồi vô tình thành Leader ở tất cả team đó).
 * Chỉ tài khoản legacy chưa có specializationRoles mới fallback về user.role cho chuyên môn hiện có.
 */
export const getUserRoleInSpec = (user?: User | null, spec?: string): UserRole => {
  if (!user) return 'Member';
  if (user.role === 'Admin') return 'Admin';
  if (!spec || spec === 'ALL') return user.role;

  const hasExplicitSpecRoles =
    Boolean(user.specializationRoles) &&
    Object.keys(user.specializationRoles || {}).length > 0;

  if (hasExplicitSpecRoles && user.specializationRoles) {
    // 1. Exact key match
    if (user.specializationRoles[spec]) {
      return user.specializationRoles[spec];
    }
    // 2. Case-insensitive or alias key match (e.g. Design vs Designer)
    for (const [key, roleVal] of Object.entries(user.specializationRoles)) {
      if (isSpecializationMatchingRole(key, spec) && roleVal) {
        return roleVal;
      }
    }
    // Team is NOT explicitly granted Leader/Advisor in specializationRoles -> always Member
    return 'Member';
  }

  // 3. Legacy fallback (only when user has no specializationRoles map stored yet)
  const hasSpec = (user.specializations || []).some((s) => isSpecializationMatchingRole(s, spec));
  if (hasSpec) {
    return user.role || 'Member';
  }

  // 4. User does NOT belong to this specialization -> they are a regular Member for this foreign team
  return 'Member';
};

/**
 * Chuẩn hóa `specializationRoles` và `role` tổng khi cập nhật danh sách team (`specializations`):
 * - Giữ nguyên vai trò hiện có cho các team cũ mà user đã có trước đó.
 * - Mọi team MỚI được tích thêm luôn mặc định là `'Member'` (chỉ Admin mới được đổi sang Leader/Advisor).
 * - Loại bỏ các team đã bỏ tích khỏi `specializationRoles` và tính lại `role` cao nhất.
 */
export const buildNormalizedSpecRoles = (
  prevUser: User,
  nextSpecs: Specialization[],
  explicitSpecRoles?: Record<Specialization, UserRole>
): { specializationRoles: Record<Specialization, UserRole>; role: UserRole } => {
  const cleanSpecs = Array.from(new Set((nextSpecs || []).filter(Boolean)));
  const result: Record<Specialization, UserRole> = {};

  if (explicitSpecRoles) {
    cleanSpecs.forEach((spec) => {
      if (explicitSpecRoles[spec]) {
        result[spec] = explicitSpecRoles[spec];
        return;
      }
      const matched = Object.entries(explicitSpecRoles).find(
        ([k, v]) => Boolean(v) && isSpecializationMatchingRole(k, spec)
      );
      result[spec] = matched ? matched[1] : 'Member';
    });
  } else {
    const prevSpecs = prevUser.specializations || [];
    const prevExplicitMap = prevUser.specializationRoles || {};
    const hasPrevExplicitMap = Object.keys(prevExplicitMap).length > 0;

    cleanSpecs.forEach((spec) => {
      // 1. Preserve existing explicit role if this spec was already in prevUser.specializationRoles
      if (hasPrevExplicitMap) {
        if (prevExplicitMap[spec]) {
          result[spec] = prevExplicitMap[spec];
          return;
        }
        const matched = Object.entries(prevExplicitMap).find(
          ([k, v]) => Boolean(v) && isSpecializationMatchingRole(k, spec)
        );
        if (matched) {
          result[spec] = matched[1];
          return;
        }
        // Newly added team -> ALWAYS Member
        result[spec] = 'Member';
        return;
      }

      // 2. Legacy user without specializationRoles map yet:
      // preserve their prior role ONLY for teams they ALREADY belonged to; any NEW team defaults to Member
      const belongedBefore = prevSpecs.some((s) => isSpecializationMatchingRole(s, spec));
      if (belongedBefore) {
        result[spec] = prevUser.role === 'Admin' ? 'Member' : prevUser.role || 'Member';
      } else {
        result[spec] = 'Member';
      }
    });
  }

  const nextRole: UserRole =
    prevUser.role === 'Admin' ? 'Admin' : calculateHighestRole(result, 'Member');

  return { specializationRoles: result, role: nextRole };
};

/**
 * Kiểm tra người dùng có phải là Project Manager (PM) hay không.
 * PM có vai trò điều phối, toàn quyền trên task & milestones tương đương Admin.
 */
export const isUserPM = (user?: User | null): boolean => {
  if (!user) return false;
  if (user.role === 'Admin') return true;
  const normalizedSpecs = (user.specializations || []).map((s) => s.trim().toUpperCase());
  if (normalizedSpecs.includes('PM') || normalizedSpecs.includes('PROJECT MANAGER')) return true;
  if (user.specializationRoles) {
    for (const [spec, roleVal] of Object.entries(user.specializationRoles)) {
      const norm = spec.trim().toUpperCase();
      if ((norm === 'PM' || norm === 'PROJECT MANAGER') && roleVal) {
        return true;
      }
    }
  }
  return false;
};

/**
 * Kiểm tra người dùng có quyền quản trị cấp cao (Admin hoặc PM) hay không.
 */
export const isUserAdminOrPM = (user?: User | null): boolean => {
  if (!user) return false;
  return user.role === 'Admin' || isUserPM(user);
};

/**
 * Kiểm tra người dùng có phải là Product Owner (PO) hay không.
 */
export const isUserPO = (user?: User | null): boolean => {
  if (!user) return false;
  if (user.role === 'Admin') return true;
  const normalizedSpecs = (user.specializations || []).map((s) => s.trim().toUpperCase());
  if (normalizedSpecs.includes('PO') || normalizedSpecs.includes('PRODUCT OWNER')) return true;
  if (user.specializationRoles) {
    for (const [spec, roleVal] of Object.entries(user.specializationRoles)) {
      const norm = spec.trim().toUpperCase();
      if ((norm === 'PO' || norm === 'PRODUCT OWNER') && roleVal) {
        return true;
      }
    }
  }
  return false;
};

/**
 * Kiểm tra người dùng có phải là Admin hoặc Product Owner (PO) hay không.
 */
export const isUserAdminOrPO = (user?: User | null): boolean => {
  if (!user) return false;
  return user.role === 'Admin' || isUserPO(user);
};

/**
 * Tính toán vai trò tổng thể cao nhất của user dựa trên các vai trò từng nghiệp vụ.
 * Leader > Advisor > Member (Admin giữ nguyên)
 */
export const calculateHighestRole = (
  specRoles?: Record<Specialization, UserRole>,
  defaultRole: UserRole = 'Member'
): UserRole => {
  if (defaultRole === 'Admin') return 'Admin';
  if (!specRoles || Object.keys(specRoles).length === 0) return defaultRole;
  const rolesList = Object.values(specRoles);
  if (rolesList.includes('Leader')) return 'Leader';
  if (rolesList.includes('Advisor')) return 'Advisor';
  return 'Member';
};

export interface RoleLevelRule {
  role: UserRole;
  title: string;
  subtitle: string;
  responsibility: string;
  min?: number;
  max?: number;
  unlimited?: boolean;
  quotaText: string;
  badgeClass: string;
  iconColor: string;
  canBreakTasks: boolean;
  canAssignTasks: boolean;
}

export const ROLE_LEVEL_RULES: Record<UserRole, RoleLevelRule> = {
  Leader: {
    role: 'Leader',
    title: 'Leader (Trưởng nhóm)',
    subtitle: 'Chủ động phân rã & giao việc',
    responsibility: 'Leader có trách nhiệm chủ động bẻ task từ milestones cho tất cả thành viên (Advisor, Member)',
    min: 0,
    max: 1,
    quotaText: 'Tối đa: 1 người',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-700',
    iconColor: 'text-amber-600',
    canBreakTasks: true,
    canAssignTasks: true,
  },
  Advisor: {
    role: 'Advisor',
    title: 'Advisor (Cố vấn dự án)',
    subtitle: 'Hỗ trợ bẻ task & phối hợp',
    responsibility: 'Advisor (cố vấn, trình độ tương đồng Leader), có thể hỗ trợ bẻ task từ milestones cho chính mình / cho Members khi Leader chưa xử lý kịp',
    min: 1,
    max: 3,
    quotaText: 'Tối thiểu 1 người, tối đa 3 người',
    badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-700',
    iconColor: 'text-emerald-600',
    canBreakTasks: true,
    canAssignTasks: true,
  },
  Member: {
    role: 'Member',
    title: 'Member (Thành viên)',
    subtitle: 'Thực hiện & nộp báo cáo',
    responsibility: 'Member thực hiện nhận task từ Leader / Advisor, hoàn thành công việc và nộp báo cáo tiến độ',
    unlimited: true,
    quotaText: 'Không hạn chế',
    badgeClass: 'bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-700',
    iconColor: 'text-blue-600',
    canBreakTasks: false,
    canAssignTasks: false,
  },
  Admin: {
    role: 'Admin',
    title: 'Admin (Quản trị hệ thống)',
    subtitle: 'Toàn quyền cấu hình & giám sát',
    responsibility: 'Quản trị tài khoản, phân quyền, cấu hình hệ thống và giám sát toàn bộ hoạt động dự án',
    unlimited: true,
    quotaText: 'Không hạn chế',
    badgeClass: 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-700',
    iconColor: 'text-purple-600',
    canBreakTasks: true,
    canAssignTasks: true,
  },
};

export const validateRoleQuota = (
  targetRole: UserRole,
  specializations: Specialization[],
  users: User[],
  editingUserId?: string,
  specializationRoles?: Record<Specialization, UserRole>
): { valid: boolean; error?: string; warning?: string } => {
  if (targetRole === 'Admin') {
    return { valid: true };
  }

  const activeUsers = users.filter((u) => !u.disabled && u.status !== 'disabled');
  const otherUsers = editingUserId ? activeUsers.filter((u) => u.id !== editingUserId) : activeUsers;
  const targetSpecs = specializations && specializations.length > 0 ? specializations : ['BA'];

  for (const spec of targetSpecs) {
    // Determine the exact role assigned for this specific specialization
    const roleInThisSpec = specializationRoles?.[spec] || targetRole;

    if (roleInThisSpec === 'Leader') {
      const existingLeadersInSpec = otherUsers.filter((u) => {
        const uRoleInSpec = getUserRoleInSpec(u, spec);
        return uRoleInSpec === 'Leader' && u.specializations?.includes(spec);
      });
      if (existingLeadersInSpec.length >= 1) {
        const leaderNames = existingLeadersInSpec.map((u) => `${u.name} (@${u.account})`).join(', ');
        return {
          valid: false,
          error: `Nghiệp vụ "${spec}" đã có Leader: ${leaderNames}. Định mức cho mỗi nghiệp vụ chỉ tối đa 1 Leader. Vui lòng điều chỉnh vai trò Leader hiện tại trước khi phân công Leader mới cho ${spec}.`,
        };
      }
    }

    if (roleInThisSpec === 'Advisor') {
      const existingAdvisorsInSpec = otherUsers.filter((u) => {
        const uRoleInSpec = getUserRoleInSpec(u, spec);
        return uRoleInSpec === 'Advisor' && u.specializations?.includes(spec);
      });
      if (existingAdvisorsInSpec.length >= 3) {
        const advisorNames = existingAdvisorsInSpec.map((u) => `${u.name} (@${u.account})`).join(', ');
        return {
          valid: false,
          error: `Nghiệp vụ "${spec}" đã đủ định mức 3 Advisor: ${advisorNames}. Mỗi nghiệp vụ chỉ tối đa 3 Advisor.`,
        };
      }
    }
  }

  return { valid: true };
};

export type TaskStatus = 'To do' | 'In Progress' | 'Done';

export interface Milestone {
  id: string;
  title: string;
  goal?: string;
  description?: string;
  timeline?: string;
  deadline?: string;
  targetDate?: string;
  moduleCode?: string;
  deliverable?: string;
  order: number;
  status: 'Planned' | 'In Progress' | 'Completed';
  role?: Specialization | 'ALL';
}

export interface TaskActivityLog {
  id: string;
  timestamp: string; // ISO date string
  authorName: string; // Tên người thực hiện
  authorAccount: string; // Staff Code
  authorRole?: string; // Vai trò: Admin, Leader, Member...
  actionType:
    | 'CREATE'
    | 'STATUS_CHANGE'
    | 'REPORT_SUBMIT'
    | 'EFFORT_CHANGE'
    | 'PROGRESS_CHANGE'
    | 'ASSIGNEE_CHANGE'
    | 'DESC_UPDATE'
    | 'NOTE_ADD'
    | 'TASK_CODE_CHANGE'
    | 'GENERAL_UPDATE';
  summary: string; // Tóm tắt nội dung thay đổi
}

export const TRASH_RETENTION_DAYS = 30;

export interface DeletedTaskRecord {
  id: string;
  deletedAt: string; // ISO timestamp when moved to trash
  deletedBy: string; // Staff code (account) who deleted the task
  deletedByName?: string; // Display name of deleter
  expiresAt?: string; // ISO timestamp when automatically purged (deletedAt + 30 days)
  taskSnapshot?: Task; // Full original Task object preserved for restore
}

export interface TaskWeeklyHistoryEntry {
  weekKey: string; // e.g. "2026-W98"
  weekNumber: number;
  year: number;
  actualEffort: number;
  estimatedEffort: number;
  completionPercentage: number;
  status: TaskStatus;
  assigneeAccount: string;
  supporterAccounts?: string[];
  memberEfforts?: Record<string, number>;
  lastSubmittedAt?: string;
  isSubmittedLate?: boolean;
  notes?: string;
  archivedAt: string;
  archivedBy?: string;
  updatedByAdminAt?: string;
  updatedByAdminAccount?: string;
}

export interface Task {
  id: string;
  code?: string; // Mã phân cấp trực quan: [SCOPE]-[ROLE]-[NUMBER][.SUB] (VD: MS01-FE-015, MS01-FE-015.01, ADH-BE-008)
  title: string;
  description?: string; // Chi tiết task mô tả bởi Leader
  createdBy?: string; // Người tạo đầu việc (e.g. "QuynhNV (Leader)")
  createdAt?: string; // Thời gian tạo (ISO date string)
  updatedBy?: string; // Người cập nhật gần nhất (e.g. "Đoàn Việt Dũng (@DungDV)")
  updatedAt?: string; // Thời gian cập nhật gần nhất (ISO date string)
  priority?: 'High' | 'Medium' | 'Low'; // Mức độ ưu tiên
  role: Specialization;
  estimatedEffort: number;
  actualEffort: number;
  memberEfforts?: Record<string, number>; // Bóc tách giờ làm theo từng thành viên (VD: { "ChauNNB": 9, "AnhNHM": 3 })
  status: TaskStatus;
  assigneeAccount: string; // e.g. "NhiHT" or "" if unassigned
  supporterAccounts?: string[]; // Danh sách tài khoản người hỗ trợ task (Supporters)
  milestoneId: string;
  orderInMilestone: number;
  completionPercentage: number; // 0 - 100
  lastSubmittedAt?: string;
  isSubmittedLate?: boolean;
  weekNumber?: number;
  plannedNextWeek?: number; // Đánh dấu Leader đã lên kế hoạch tiếp tục ở tuần kế tiếp (KHÔNG khóa hay đổi weekNumber cho đến khi PO bấm Chốt tuần)
  year: number;
  startDate?: string; // Ngày bắt đầu (YYYY-MM-DD)
  endDate?: string; // Ngày hoàn thành (YYYY-MM-DD)
  notes?: string; // Ghi chú gửi Leader
  assignmentRequestedBy?: string; // Tài khoản member xin nhận task
  assignmentRequestStatus?: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED'; // Trạng thái phê duyệt của Leader
  requestedWeekNumber?: number; // Mốc tuần yêu cầu phân công
  telegramClaimMessage?: {
    chatId: string;
    threadId?: number;
    messageId: number;
    sentAt?: string;
  }; // Lưu metadata tin nhắn Telegram để tự động đồng bộ gỡ nút khi duyệt/từ chối
  parentTaskId?: string; // ID của task gốc khi rolled over sang tuần mới
  weeklyHistory?: Record<string, TaskWeeklyHistoryEntry>; // Bảng map bất biến lưu dữ liệu lịch sử chốt từng tuần (chỉ Admin được sửa)
  activityLogs?: TaskActivityLog[]; // Nhật ký lịch sử các lần cập nhật task
  ticketId?: string; // ID của request ticket liên kết nếu task được sinh ra từ ticket
  // --- SUBTASK HIERARCHY SYSTEM ---
  isParentTask?: boolean; // true nếu đây là Main task chứa các Subtask
  isSubtask?: boolean; // true nếu đây là Subtask trực thuộc một Main task
  subtaskParentId?: string; // ID của Main task mà subtask này trực thuộc
  subtaskParentTitle?: string; // Tên Main task
  subtaskReviewerAccount?: string; // Người phụ trách / Reviewer của Main task
  isManualOverride?: boolean; // Legacy field (deprecated)
  legacyParentEffort?: number; // Effort riêng cũ tồn dư trước khi chuyển sang Main task (chỉ hiển thị cảnh báo khi > tổng subtask)
  legacyEffortResolved?: boolean; // true sau khi người dùng đã xác nhận sắp xếp lại effort cho các subtask
}

export interface TelegramConfig {
  enabled: boolean;
  chatId: string; // ID supergroup Telegram (VD: "-1001234567890")
  defaultThreadId?: number; // Topic fallback (VD: General) khi role chưa có mapping riêng
  roleTopicMap: Record<string, number>; // Canonical role token (ba, design, fe, be, sa, qc, devops...) -> message_thread_id
  updatedAt?: string;
  updatedBy?: string;
}

/**
 * Lấy số giờ Effort thực tế của một thành viên cụ thể trong task (cho cả task đơn và task collab).
 */
export const getMemberTaskEffort = (task?: Task | null, account?: string): number => {
  if (!task) return 0;
  if (!task.actualEffort || Number(task.actualEffort) <= 0 || task.completionPercentage === 0) return 0;
  if (!account || !account.trim()) return Number(task.actualEffort) || 0;

  const cleanAcc = account.trim().toLowerCase();

  if (task.memberEfforts && typeof task.memberEfforts === 'object') {
    // 1. Direct match
    if (task.memberEfforts[account] !== undefined) {
      return Number(task.memberEfforts[account]) || 0;
    }
    // 2. Case-insensitive key match
    for (const [key, val] of Object.entries(task.memberEfforts)) {
      if (key.trim().toLowerCase() === cleanAcc) {
        return Number(val) || 0;
      }
    }
  }

  // Fallback: If no memberEfforts map exists yet
  const primaryAcc = (task.assigneeAccount || '').trim().toLowerCase();
  const isSupporter = task.supporterAccounts?.some((s) => s.trim().toLowerCase() === cleanAcc);

  if (primaryAcc === cleanAcc) {
    return Number(task.actualEffort) || 0;
  }

  if (isSupporter) {
    return 0;
  }

  return Number(task.actualEffort) || 0;
};

export interface WeeklyAwardSummary {
  account: string;
  userName: string;
  role: UserRole;
  specializations: Specialization[];
  totalEffort: number;
  submittedCount: number;
  totalTasks: number;
  isTopEffort: boolean; // Báo Xanh (Top 3 Effort)
  topEffortRank?: 1 | 2 | 3; // Hạng Top 3 Effort (1: +100K, 2: +50K, 3: +20K)
  bonusAmount?: number; // Mức thưởng VNĐ (100000 | 50000 | 20000)
  isLate: boolean; // Báo Đỏ (Nộp muộn sau 22:00 CN hoặc Chưa nộp)
  lastSubmittedAt?: string;
  isMissingReport?: boolean; // Chưa nộp đủ báo cáo trước 22:00 CN
  isLateSubmission?: boolean; // Có ít nhất 1 task nộp muộn sau 22:00 CN
  lateCount?: number; // Số task nộp muộn sau 22:00 CN
  penaltyType?: 'LATE' | 'MISSING' | 'BOTH' | 'NONE';
  penaltyReason?: string;
}

export interface ArchiveAccountSnapshotMetrics {
  lateCount: number;
  leafReportedEffort: number;
  leafTotalCount: number;
  leafReportedCount: number;
  parentContainerEffort: number;
  parentContainerTotal: number;
  parentContainerReported: number;
}

export interface WeeklyHistoryArchive {
  id: string;
  weekNumber: number;
  year: number;
  startDate?: string;
  endDate?: string;
  archivedAt: string;
  completedTasksCount: number;
  rolledOverTasksCount: number;
  awards: WeeklyAwardSummary[];
  tasksSnapshot?: Task[];
  // Compact metadata persisted alongside split IndexedDB storage so full `tasksSnapshot`
  // never needs to sit in RAM for all historical weeks at once.
  tasksSnapshotCount?: number;
  doneTasksSnapshotCount?: number;
  containerParentIds?: string[];
  snapshotTaskIds?: string[];
  snapshotAwardStats?: Record<string, ArchiveAccountSnapshotMetrics>;
}

export const isTaskUnworked = (t: Task): boolean => {
  const pct = t.completionPercentage || 0;
  const effort = t.actualEffort || 0;
  const isDone = t.status === 'Done';
  return pct === 0 && effort === 0 && !isDone;
};

export const getEffectiveTaskStatus = (t: Task): TaskStatus => {
  const pct = t.completionPercentage || 0;
  if (pct >= 100 || t.status === 'Done') return 'Done';
  if (pct > 0) return 'In Progress';
  return 'To do';
};

/**
 * Lấy chuỗi ngày YYYY-MM-DD cho input type="date"
 */
export const getTodayDateOnlyString = (baseTime?: string): string => {
  const d = baseTime ? new Date(baseTime) : new Date();
  if (isNaN(d.getTime())) {
    const fallback = new Date();
    return `${fallback.getFullYear()}-${String(fallback.getMonth() + 1).padStart(2, '0')}-${String(fallback.getDate()).padStart(2, '0')}`;
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/**
 * Format chuỗi ngày YYYY-MM-DD hoặc ISO sang DD/MM/YYYY
 */
export const formatDateOnlyDisplay = (dateStr?: string): string => {
  if (!dateStr) return '';
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      const [y, m, d] = dateStr.split('-');
      return `${d}/${m}/${y}`;
    }
    const dt = new Date(dateStr);
    if (!isNaN(dt.getTime())) {
      const day = String(dt.getDate()).padStart(2, '0');
      const month = String(dt.getMonth() + 1).padStart(2, '0');
      const year = dt.getFullYear();
      return `${day}/${month}/${year}`;
    }
    return dateStr;
  } catch {
    return dateStr;
  }
};

/**
 * Chuẩn hóa chuỗi ngày onboard (YYYY-MM-DD, YYYY/MM/DD, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY)
 * về định dạng chuẩn YYYY-MM-DD. Trả về '' nếu trống hoặc ngày không hợp lệ.
 */
export const normalizeOnboardDate = (raw?: string | null): string => {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';

  let y = 0;
  let m = 0;
  let d = 0;

  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  const dmyMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);

  if (isoMatch) {
    y = Number(isoMatch[1]);
    m = Number(isoMatch[2]);
    d = Number(isoMatch[3]);
  } else if (dmyMatch) {
    d = Number(dmyMatch[1]);
    m = Number(dmyMatch[2]);
    y = Number(dmyMatch[3]);
  } else {
    return '';
  }

  if (y < 1990 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return '';
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
    return '';
  }

  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

export interface TenureInfo {
  totalDays: number;
  years: number;
  months: number;
  days: number;
  shortLabel: string;
  fullLabel: string;
  isFuture: boolean;
}

/**
 * Tính thâm niên dựa trên ngày onboard (chuẩn hóa YYYY-MM-DD) so với refDate (mặc định hôm nay).
 */
export const calculateTenureInfo = (
  onboardDate?: string | null,
  refDate: Date = new Date()
): TenureInfo | null => {
  const normalized = normalizeOnboardDate(onboardDate);
  if (!normalized) return null;

  const [startY, startM, startD] = normalized.split('-').map(Number);
  const refY = refDate.getFullYear();
  const refM = refDate.getMonth();
  const refD = refDate.getDate();

  const startMs = new Date(startY, startM - 1, startD).getTime();
  const todayMs = new Date(refY, refM, refD).getTime();
  const totalDays = Math.round((todayMs - startMs) / 86400000);

  if (totalDays < 0) {
    const remaining = Math.abs(totalDays);
    return {
      totalDays,
      years: 0,
      months: 0,
      days: remaining,
      shortLabel: 'Chưa onboard',
      fullLabel: `Còn ${remaining} ngày nữa`,
      isFuture: true,
    };
  }

  let years = refY - startY;
  let months = refM - (startM - 1);
  let days = refD - startD;

  if (days < 0) {
    const daysInPrevMonth = new Date(refY, refM, 0).getDate();
    days += daysInPrevMonth;
    months -= 1;
  }
  if (months < 0) {
    months += 12;
    years -= 1;
  }

  let shortLabel = '';
  let fullLabel = '';
  if (years > 0) {
    shortLabel = months > 0 ? `${years} năm ${months} tháng` : `${years} năm`;
    if (months > 0 && days > 0) {
      fullLabel = `${years} năm ${months} tháng ${days} ngày`;
    } else if (months === 0 && days > 0) {
      fullLabel = `${years} năm ${days} ngày`;
    } else {
      fullLabel = shortLabel;
    }
  } else if (months > 0) {
    shortLabel = `${months} tháng`;
    fullLabel = days > 0 ? `${months} tháng ${days} ngày` : `${months} tháng`;
  } else {
    shortLabel = totalDays === 0 ? 'Hôm nay' : `${totalDays} ngày`;
    fullLabel = totalDays === 0 ? 'Onboard hôm nay' : `${totalDays} ngày`;
  }

  return {
    totalDays,
    years,
    months,
    days,
    shortLabel,
    fullLabel,
    isFuture: false,
  };
};

export type ResourceLevel =
  | 'Business Plan'
  | 'Level 1 - Business'
  | 'Level 2 - Design'
  | 'Level 3 - Implementation';

export interface ProjectResource {
  id: string;
  level: ResourceLevel;
  name: string; // Tên hạng mục tài liệu
  content?: string; // Nội dung / Mô tả
  tool?: string; // Công cụ (Google doc, Draw.io, Figma, Sheet, etc.)
  primaryLink: string; // Link (break down) - ưu tiên
  primaryLinkLabel?: string;
  originLink?: string; // Link (origin) - trường hợp đặc biệt
  originLinkLabel?: string;
  order?: number;
  createdAt?: string;
  updatedAt?: string;
}

export type TicketPriority = 'Low' | 'Medium' | 'High' | 'Urgent';
export type TicketStatus = 'Open' | 'In Progress' | 'Resolved' | 'Closed' | 'Rejected';

export interface TicketComment {
  id: string;
  ticketId: string;
  authorAccount: string;
  authorName: string;
  authorRole?: UserRole;
  authorSpecialization?: string;
  content: string;
  createdAt: string;
  attachments?: string[];
}

export interface TicketActivityLog {
  id: string;
  timestamp: string; // ISO date string
  authorName: string;
  authorAccount: string;
  authorRole?: string;
  actionType:
    | 'CREATE'
    | 'STATUS_CHANGE'
    | 'ASSIGNEE_CHANGE'
    | 'PRIORITY_CHANGE'
    | 'DESC_UPDATE'
    | 'RESOLVE'
    | 'REOPEN'
    | 'CLOSE'
    | 'COMMENT_ADD'
    | 'GENERAL_UPDATE';
  summary: string;
}

export interface Ticket {
  id: string;
  code: string; // e.g. "REQ-001"
  title: string;
  description: string;
  fromRole: Specialization; // Role / Team gửi request (e.g. "Design", "FE", "BE")
  fromAccount: string; // Staff Code người tạo
  fromName: string; // Tên người tạo
  fromUserRole?: UserRole; // 'Admin', 'Leader', 'Advisor', 'Member'
  toRole: Specialization; // Role / Team tiếp nhận xử lý (e.g. "BA", "BE", "Design")
  assignedTo?: string; // Staff Code người trong team toRole được phân công
  assignedToName?: string; // Tên người được phân công
  createdTaskId?: string; // ID của task tương ứng đã tạo trong danh sách task của người được phân công
  createdTaskTitle?: string;
  priority: TicketPriority;
  status: TicketStatus;
  relatedTaskId?: string; // Liên kết task liên quan nếu có
  relatedTaskTitle?: string;
  relatedMilestoneId?: string; // Liên kết milestone liên quan nếu có
  relatedMilestoneTitle?: string;
  attachments?: string[]; // Danh sách link tài liệu, thiết kế, figma đính kèm
  resolutionNote?: string; // Ghi chú giải pháp hoặc kết quả xử lý
  resolvedBy?: string;
  resolvedByName?: string;
  resolvedAt?: string;
  closedAt?: string;
  comments?: TicketComment[];
  activityLogs?: TicketActivityLog[]; // Nhật ký lịch sử các lần cập nhật request
  createdAt: string;
  updatedAt?: string;
}

/**
 * Return tailwind text color class matching the user's role level (Leader: yellow/amber, Advisor: emerald/green, Admin: purple, Member: blue)
 */
export const getUserRoleColorClass = (role?: UserRole | string): string => {
  switch (role) {
    case 'Leader':
      return 'text-amber-600 dark:text-amber-400 font-bold';
    case 'Advisor':
      return 'text-emerald-600 dark:text-emerald-400 font-bold';
    case 'Admin':
      return 'text-purple-600 dark:text-purple-400 font-bold';
    case 'Member':
      return 'text-blue-600 dark:text-blue-400 font-semibold';
    default:
      return 'text-slate-700 dark:text-slate-200 font-semibold';
  }
};

/**
 * Return numeric rank for sorting users by role level:
 * Admin (1) -> Leader (2) -> Advisor (3) -> Member (4)
 */
export const getUserLevelRank = (role?: UserRole | string): number => {
  if (!role) return 99;
  const r = role.trim().toLowerCase();
  if (r === 'admin') return 1;
  if (r === 'leader') return 2;
  if (r === 'advisor') return 3;
  if (r === 'member') return 4;
  return 10;
};


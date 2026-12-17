import { RoleItem } from '../types/task';

/**
 * Task Title Role Prefix Helper for Saho Task System.
 * 100% driven by dynamic Admin-configured roles from Firebase (no hardcoded role maps).
 */

/**
 * Escape a string for use in a RegExp
 */
function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strictly resolve a role string against Admin-configured dynamic roles.
 */
function findDynamicRole(token: string, roles?: RoleItem[]): RoleItem | undefined {
  if (!token || !roles || roles.length === 0) return undefined;
  const trimmed = token.trim();
  const tUpper = trimmed.toUpperCase();
  const tLower = trimmed.toLowerCase();

  const byCode = roles.find((r) => r.code?.trim().toUpperCase() === tUpper);
  if (byCode) return byCode;

  const byNameOrId = roles.find(
    (r) =>
      r.name?.trim().toLowerCase() === tLower ||
      r.id?.trim().toLowerCase() === tLower
  );
  if (byNameOrId) return byNameOrId;

  const byNameSegment = roles.find((r) => {
    if (!r.name) return false;
    const segments = r.name
      .split(/[\/(),-]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    return segments.includes(tLower);
  });
  return byNameSegment;
}

/**
 * Check if a token string represents a recognized Admin-configured role in the system
 */
export function isRecognizedRoleToken(token: string, roles?: RoleItem[]): boolean {
  if (!token) return false;
  return Boolean(findDynamicRole(token, roles));
}

/**
 * Get the standard role prefix string for a role or specialization.
 * Strictly uses Admin-configured role codes from Firebase; falls back to the raw role string.
 */
export function getRoleTaskPrefix(role?: string, roles?: RoleItem[]): string {
  if (!role) return '';
  const trimmed = role.trim();
  if (!trimmed) return '';

  const matched = findDynamicRole(trimmed, roles);
  if (matched?.code) {
    return `${matched.code.trim()} | `;
  }

  return `${trimmed} | `;
}

/**
 * Checks if a task title already starts with a role prefix.
 * If a role is provided, checks strictly if it starts with THAT role's prefix.
 * If role is omitted, checks if it starts with ANY pipe or bracket prefix.
 */
export function hasTaskPrefix(title: string, role?: string, roles?: RoleItem[]): boolean {
  if (!title) return false;
  const trimmed = title.trim();

  // 1. If role is provided, check specifically for this role's prefix
  if (role) {
    const rolePrefix = getRoleTaskPrefix(role, roles);
    if (rolePrefix && trimmed.toLowerCase().startsWith(rolePrefix.toLowerCase())) {
      return true;
    }
    const directPrefix = `${role.trim().toLowerCase()} |`;
    if (trimmed.toLowerCase().startsWith(directPrefix)) {
      return true;
    }
    const bracketPattern = new RegExp(`^\\[${escapeRegExp(role.trim())}\\]\\s*`, 'i');
    if (bracketPattern.test(trimmed)) {
      return true;
    }
    return false;
  }

  // 2. If NO role was provided, check if starts with ANY pipe prefix (e.g. "Design | ", "BA | ", "FE | ", etc.)
  const pipePrefixRegex = /^[A-Za-z0-9_.\-&/]+\s*\|\s+/;
  if (pipePrefixRegex.test(trimmed)) {
    return true;
  }

  // 3. Check bracket prefix (e.g. "[Design] ", "[BA] ")
  const bracketPrefixRegex = /^\[[A-Za-z0-9_.\-&/]+\]\s+/;
  if (bracketPrefixRegex.test(trimmed)) {
    return true;
  }

  return false;
}

/**
 * Ensures that a task title has the appropriate role prefix.
 * Guarantees that:
 * 1. If the title starts with the correct role prefix, standardizes casing and preserves it.
 * 2. If the title starts with a MISMATCHED role prefix (e.g. "QA | ..." on a QC task),
 *    automatically replaces it with the correct role prefix ("QC | ...").
 * 3. If missing, prepends the correct role prefix.
 *
 * Example:
 * - ensureTaskTitlePrefix("Discuss week progress...", "QC") -> "QC | Discuss week progress..."
 * - ensureTaskTitlePrefix("QA | Discuss week progress...", "QC") -> "QC | Discuss week progress..."
 */
export function ensureTaskTitlePrefix(
  title: string,
  role?: string,
  roles?: RoleItem[]
): string {
  if (!title || !title.trim()) return title || '';
  const trimmed = title.trim();
  if (!role) return trimmed;

  const targetPrefix = getRoleTaskPrefix(role, roles);
  if (!targetPrefix) return trimmed;

  // 1. Check if title already starts with the matching role prefix
  if (trimmed.toLowerCase().startsWith(targetPrefix.toLowerCase())) {
    return `${targetPrefix}${trimmed.slice(targetPrefix.length).trimStart()}`;
  }
  const directPrefix = `${role.trim().toLowerCase()} |`;
  if (trimmed.toLowerCase().startsWith(directPrefix)) {
    return `${targetPrefix}${trimmed.slice(directPrefix.length).trimStart()}`;
  }

  // 2. Check bracket prefix matching this role (e.g. "[QC] Title" -> "QC | Title")
  const bracketMatchSame = new RegExp(`^\\[${escapeRegExp(role.trim())}\\]\\s*`, 'i');
  if (bracketMatchSame.test(trimmed)) {
    return `${targetPrefix}${trimmed.replace(bracketMatchSame, '').trimStart()}`;
  }

  // 3. Check if starts with a recognized role prefix that belongs to a DIFFERENT role
  // e.g. "QA | ..." when current role is "QC" -> replace with "QC | ..."
  const pipeMatch = trimmed.match(/^([A-Za-z0-9_.\-&/]+)\s*\|\s*(.*)$/);
  if (pipeMatch) {
    const existingToken = pipeMatch[1].trim();
    const remainingText = pipeMatch[2].trim();
    if (isRecognizedRoleToken(existingToken, roles)) {
      return `${targetPrefix}${remainingText}`;
    }
  }

  // Bracket format: e.g. "[QA] ..." when current role is "QC"
  const bracketMatchOther = trimmed.match(/^\[([A-Za-z0-9_.\-&/]+)\]\s*(.*)$/);
  if (bracketMatchOther) {
    const existingBracketToken = bracketMatchOther[1].trim();
    const remainingText = bracketMatchOther[2].trim();
    if (isRecognizedRoleToken(existingBracketToken, roles)) {
      return `${targetPrefix}${remainingText}`;
    }
  }

  // 4. If no recognized prefix was present, prepend targetPrefix
  return `${targetPrefix}${trimmed}`;
}

/**
 * Resolves the canonical role code of a task strictly from its title prefix first
 * (e.g. "FE | ..." -> "FE", "OPS | ..." -> "OPS"), falling back to `fallbackRole` (`task.role`).
 * Guarantees a task with prefix "FE | ..." is ALWAYS classified under role FE regardless of
 * what other specializations its assignee or collaborators hold.
 */
export function resolveTaskDisplayRole(
  title?: string,
  fallbackRole?: string,
  roles?: RoleItem[]
): string {
  const mapTokenToCanonicalRole = (token: string): string => {
    const trimmed = token.trim();
    const matched = findDynamicRole(trimmed, roles);
    if (matched?.code) return matched.code.trim();
    return trimmed;
  };

  const trimmedTitle = (title || '').trim();
  if (trimmedTitle) {
    const pipeMatch = trimmedTitle.match(/^([A-Za-z0-9_.\-&/]+)\s*\|\s*/);
    if (pipeMatch && isRecognizedRoleToken(pipeMatch[1], roles)) {
      return mapTokenToCanonicalRole(pipeMatch[1]);
    }

    const bracketMatch = trimmedTitle.match(/^\[([A-Za-z0-9_.\-&/]+)\]\s*/);
    if (bracketMatch && isRecognizedRoleToken(bracketMatch[1], roles)) {
      return mapTokenToCanonicalRole(bracketMatch[1]);
    }
  }

  return fallbackRole ? mapTokenToCanonicalRole(fallbackRole) : '';
}

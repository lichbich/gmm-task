'use client';

import React, { useState, useRef, useEffect, useCallback, useImperativeHandle, forwardRef } from 'react';
import {
  User,
  getUserRoleColorClass,
  getUserLevelRank,
  isSpecializationMatchingRole,
} from '../../types/task';
import { parseNoteLine, splitNotesIntoEntries } from '../../lib/notesHelper';
import { UserAvatar } from './UserAvatar';
import {
  getSahoInputShellClasses,
  SAHO_INPUT_INNER_CLASSES,
  SahoInputSize,
} from './SahoInput';

export interface MentionContext {
  /** Logged-in user (always excluded from suggestions) */
  currentUser?: User | null;
  /** Role / team code of the current task or ticket (e.g. 'DES', 'FE', 'BA') */
  taskRole?: string;
  /** Creator raw string (e.g. "Đoàn Trọng Lịch (@LichDT)") or account code */
  createdBy?: string;
  /** Primary assignee account of the task/ticket */
  assigneeAccount?: string;
  /** Collaborator / supporter accounts on the task */
  supporterAccounts?: string[];
  /** Raw task notes stream (used to derive recent active chatters automatically) */
  notesText?: string;
  /** Explicit ordered list of active chatter accounts (most recent first), e.g. from ticket comments */
  activeChatters?: string[];
}

export interface MentionInputProps {
  value: string;
  onChange: (val: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onPaste?: (e: React.ClipboardEvent<any>) => void;
  onFocus?: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onBlur?: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  placeholder?: string;
  /** Extra classes for the outer shell (in `saho` variant) or the raw input (in `unstyled` variant) */
  className?: string;
  /** Extra classes for the inner input/textarea element when using `variant="saho"` */
  inputClassName?: string;
  /** `saho` (default) wraps the input in the unified Figma BaseComponents/input flex-centered shell. `unstyled` renders a bare control for custom composite cards. */
  variant?: 'saho' | 'unstyled';
  size?: SahoInputSize;
  leftIcon?: React.ReactNode;
  rightAction?: React.ReactNode;
  invalid?: boolean;
  as?: 'input' | 'textarea';
  rows?: number;
  autoGrow?: boolean;
  maxAutoGrowHeight?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  users: User[];
  mentionPlacement?: 'top' | 'bottom';
  dropdownClassName?: string;
  mentionContext?: MentionContext;
  id?: string;
}

export interface MentionInputHandle {
  focus: () => void;
  blur: () => void;
  getElement: () => HTMLInputElement | HTMLTextAreaElement | null;
  triggerMentionCheck: () => void;
}

/**
 * Resolves a creator string (e.g. "LichDT", "Đoàn Trọng Lịch (@LichDT)", "QuynhNV (Leader)")
 * to a normalized lowercase account code matching `users`.
 */
function resolveAccountFromRaw(raw: string | undefined, users: User[]): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();

  // 1. Direct "@Account" match inside string
  const atMatch = trimmed.match(/@([a-zA-Z0-9._-]+)/);
  if (atMatch) {
    const accLower = atMatch[1].trim().toLowerCase();
    const matched = users.find((u) => u.account && u.account.trim().toLowerCase() === accLower);
    if (matched) return matched.account.trim().toLowerCase();
    return accLower;
  }

  const lower = trimmed.toLowerCase();

  // 2. Exact account match
  const exactAcc = users.find((u) => u.account && u.account.trim().toLowerCase() === lower);
  if (exactAcc) return exactAcc.account.trim().toLowerCase();

  // 3. Exact or substring match against user name / account (prefer longer matches to avoid partial collisions)
  const sortedByNameLen = [...users].sort((a, b) => (b.name?.length || 0) - (a.name?.length || 0));
  const byNameOrAcc = sortedByNameLen.find(
    (u) =>
      (u.name && u.name.trim().length > 1 && lower.includes(u.name.trim().toLowerCase())) ||
      (u.account && u.account.trim().length > 1 && lower.includes(u.account.trim().toLowerCase()))
  );
  return byNameOrAcc ? byNameOrAcc.account.trim().toLowerCase() : null;
}

/**
 * Extracts active chatter accounts (most recent speaker first) from a task's formatted notes stream.
 */
function extractRecentChattersFromNotes(notesText: string | undefined, users: User[]): string[] {
  if (!notesText || !notesText.trim()) return [];
  const entries = splitNotesIntoEntries(notesText);

  const ordered: string[] = [];
  const seen = new Set<string>();

  for (let i = entries.length - 1; i >= 0; i--) {
    const parsed = parseNoteLine(entries[i], null);
    if (!parsed.isTagged || !parsed.baseAuthor) continue;
    const accLower = resolveAccountFromRaw(parsed.baseAuthor, users);
    if (accLower && !seen.has(accLower)) {
      seen.add(accLower);
      ordered.push(accLower);
    }
  }
  return ordered;
}

export const MentionInput = forwardRef<MentionInputHandle, MentionInputProps>(
  (
    {
      value,
      onChange,
      onKeyDown,
      onPaste,
      onFocus,
      onBlur,
      placeholder,
      className = '',
      inputClassName = '',
      variant = 'saho',
      size = 'md',
      leftIcon,
      rightAction,
      invalid = false,
      as = 'input',
      rows = 3,
      autoGrow = false,
      maxAutoGrowHeight = 128,
      disabled = false,
      autoFocus = false,
      users = [],
      mentionPlacement = 'top',
      dropdownClassName = 'w-72 sm:w-80',
      mentionContext,
      id,
    },
    ref
  ) => {
    const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const dropdownRef = useRef<HTMLDivElement>(null);

    const [isOpen, setIsOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [mentionStartIndex, setMentionStartIndex] = useState<number>(-1);
    const [selectedIndex, setSelectedIndex] = useState(0);

    // Smart prioritized, self-excluding, already-mentioned-excluding user suggestions
    const filteredUsers = React.useMemo(() => {
      if (!isOpen) return [];

      const activeList = users.filter((u) => !u.disabled && u.status !== 'disabled');
      const currentUser = mentionContext?.currentUser;
      const selfAccLower = currentUser?.account?.trim().toLowerCase() || '';
      const selfId = currentUser?.id || '';

      // 1. Collect accounts already @mentioned elsewhere in the current input value
      const alreadyMentioned = new Set<string>();
      const activeEnd =
        mentionStartIndex >= 0 ? mentionStartIndex + 1 + query.length : value.length;
      const textOutsideActiveToken =
        mentionStartIndex >= 0
          ? `${value.slice(0, mentionStartIndex)} ${value.slice(activeEnd)}`
          : value;
      const mentionRegex = /(?:^|\s)@([a-zA-Z0-9._-]+)/g;
      let m: RegExpExecArray | null;
      while ((m = mentionRegex.exec(textOutsideActiveToken)) !== null) {
        if (m[1]) alreadyMentioned.add(m[1].trim().toLowerCase());
      }

      // 2. Build context priority sets
      const activeChatterOrder = new Map<string, number>();
      const pushChatter = (acc: string | null | undefined) => {
        if (!acc) return;
        const clean = acc.trim().toLowerCase();
        if (!clean || clean === selfAccLower) return;
        if (!activeChatterOrder.has(clean)) {
          activeChatterOrder.set(clean, activeChatterOrder.size);
        }
      };

      if (mentionContext?.activeChatters && mentionContext.activeChatters.length > 0) {
        mentionContext.activeChatters.forEach((acc) => pushChatter(acc));
      }
      if (mentionContext?.notesText) {
        extractRecentChattersFromNotes(mentionContext.notesText, activeList).forEach((acc) =>
          pushChatter(acc)
        );
      }

      const creatorAccLower = resolveAccountFromRaw(mentionContext?.createdBy, activeList) || '';
      const assigneeAccLower = mentionContext?.assigneeAccount?.trim().toLowerCase() || '';
      const supporterSet = new Set(
        (mentionContext?.supporterAccounts || [])
          .map((s) => String(s || '').trim().toLowerCase())
          .filter(Boolean)
      );

      const taskRole = mentionContext?.taskRole?.trim() || '';
      const currentUserSpecs = currentUser?.specializations || [];

      const isUserInSameTeam = (u: User): boolean => {
        const uSpecs = u.specializations || [];
        if (uSpecs.length === 0) return false;
        if (taskRole) {
          return uSpecs.some((spec) => isSpecializationMatchingRole(spec, taskRole));
        }
        if (currentUserSpecs.length > 0) {
          return uSpecs.some((spec) =>
            currentUserSpecs.some((mySpec) => isSpecializationMatchingRole(spec, mySpec))
          );
        }
        return false;
      };

      // Priority tier (lower = higher priority):
      // 0: Active chatters currently conversing in this thread (most recent first)
      // 1: Task/Ticket creator (whether Leader/Advisor of same team, other team, PO, or Admin)
      // 2: Primary assignee & collab supporters on this task
      // 3: Same team / role members
      // 4: Other system members
      const getPriorityScore = (u: User): [number, number, number] => {
        const accLower = (u.account || '').trim().toLowerCase();
        const chatterIdx = activeChatterOrder.get(accLower);
        if (chatterIdx !== undefined) {
          return [0, chatterIdx, getUserLevelRank(u.role)];
        }
        if (creatorAccLower && accLower === creatorAccLower) {
          return [1, 0, getUserLevelRank(u.role)];
        }
        if (assigneeAccLower && accLower === assigneeAccLower) {
          return [2, 0, getUserLevelRank(u.role)];
        }
        if (supporterSet.has(accLower)) {
          return [2, 1, getUserLevelRank(u.role)];
        }
        if (isUserInSameTeam(u)) {
          return [3, getUserLevelRank(u.role), 0];
        }
        return [4, getUserLevelRank(u.role), 0];
      };

      const cleanQ = query.trim().toLowerCase();

      const eligible = activeList.filter((u) => {
        const accLower = (u.account || '').trim().toLowerCase();
        // Rule: Never suggest self
        if ((selfAccLower && accLower === selfAccLower) || (selfId && u.id === selfId)) {
          return false;
        }
        // Rule: Never suggest someone already mentioned in this message
        if (accLower && alreadyMentioned.has(accLower)) {
          return false;
        }
        if (!cleanQ) return true;

        const matchAcc = accLower.includes(cleanQ);
        const matchName = (u.name || '').toLowerCase().includes(cleanQ);
        const matchSpec = (u.specializations || []).some((s) => s.toLowerCase().includes(cleanQ));
        const matchRole = (u.role || '').toLowerCase().includes(cleanQ);
        return matchAcc || matchName || matchSpec || matchRole;
      });

      eligible.sort((a, b) => {
        const scoreA = getPriorityScore(a);
        const scoreB = getPriorityScore(b);
        if (scoreA[0] !== scoreB[0]) return scoreA[0] - scoreB[0];
        if (scoreA[1] !== scoreB[1]) return scoreA[1] - scoreB[1];
        if (scoreA[2] !== scoreB[2]) return scoreA[2] - scoreB[2];
        if (cleanQ) {
          const aStarts = (a.account || '').toLowerCase().startsWith(cleanQ) ? 0 : 1;
          const bStarts = (b.account || '').toLowerCase().startsWith(cleanQ) ? 0 : 1;
          if (aStarts !== bStarts) return aStarts - bStarts;
        }
        return (a.name || a.account || '').localeCompare(b.name || b.account || '', 'vi');
      });

      return eligible.slice(0, 8);
    }, [users, isOpen, query, value, mentionStartIndex, mentionContext]);

    // Keep selectedIndex within bounds if filteredUsers shrinks
    useEffect(() => {
      if (selectedIndex >= filteredUsers.length) {
        setSelectedIndex(0);
      }
    }, [filteredUsers.length, selectedIndex]);

    // Check for @mention trigger at cursor position
    const checkMentionTrigger = useCallback(() => {
      const el = inputRef.current;
      if (!el) return;

      const currentVal = el.value;
      const cursor = el.selectionStart ?? currentVal.length;
      const textBefore = currentVal.slice(0, cursor);

      // Match '@word' right before the cursor (e.g. '@' or '@Hai' or '@long')
      const match = textBefore.match(/(?:^|\s)@([a-zA-Z0-9._\u00C0-\u1EF9-]*)$/);

      if (match) {
        const mentionText = match[1];
        const atIdx = cursor - mentionText.length - 1;
        setMentionStartIndex(atIdx);
        setQuery(mentionText);
        setSelectedIndex(0);
        setIsOpen(true);
      } else {
        setIsOpen(false);
      }
    }, []);

    useImperativeHandle(ref, () => ({
      focus: () => inputRef.current?.focus(),
      blur: () => inputRef.current?.blur(),
      getElement: () => inputRef.current,
      triggerMentionCheck: () => checkMentionTrigger(),
    }), [checkMentionTrigger]);

    const handleSelectUser = useCallback(
      (user: User) => {
        const el = inputRef.current;
        if (!el || mentionStartIndex < 0) return;

        const currentVal = el.value;
        const cursor = el.selectionStart ?? currentVal.length;
        const beforeAt = currentVal.slice(0, mentionStartIndex);
        const afterCursor = currentVal.slice(cursor);

        const mentionTag = `@${user.account} `;
        const newValue = `${beforeAt}${mentionTag}${afterCursor}`;

        onChange(newValue);
        setIsOpen(false);

        const nextCursorPos = mentionStartIndex + mentionTag.length;
        setTimeout(() => {
          if (inputRef.current) {
            inputRef.current.focus();
            inputRef.current.setSelectionRange(nextCursorPos, nextCursorPos);
          }
        }, 10);
      },
      [mentionStartIndex, onChange]
    );

    const handleKeyDownInternal = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (isOpen && filteredUsers.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setSelectedIndex((prev) => (prev + 1) % filteredUsers.length);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setSelectedIndex((prev) => (prev - 1 + filteredUsers.length) % filteredUsers.length);
          return;
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          const target = filteredUsers[selectedIndex];
          if (target) {
            handleSelectUser(target);
          }
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          setIsOpen(false);
          return;
        }
      }

      if (onKeyDown) {
        onKeyDown(e);
      }
    };

    // Close on click outside
    useEffect(() => {
      const handleClickOutside = (e: MouseEvent) => {
        if (
          containerRef.current &&
          !containerRef.current.contains(e.target as Node) &&
          dropdownRef.current &&
          !dropdownRef.current.contains(e.target as Node)
        ) {
          setIsOpen(false);
        }
      };

      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      onChange(e.target.value);
    };

    const handleKeyUp = (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === 'Escape') {
        return;
      }
      checkMentionTrigger();
    };

    // Auto-grow textarea height cleanly when enabled (ideal for Shift+Enter multi-line chat)
    useEffect(() => {
      if (as !== 'textarea' || !autoGrow) return;
      const el = inputRef.current as HTMLTextAreaElement | null;
      if (!el) return;

      if (variant === 'saho') {
        const lineH = parseFloat(window.getComputedStyle(el).lineHeight) || 18;
        if (!value) {
          el.style.height = `${lineH}px`;
          el.style.overflowY = 'hidden';
          return;
        }
        el.style.height = '0px';
        const measured = Math.max(lineH, el.scrollHeight);
        const nextHeight = Math.min(measured, maxAutoGrowHeight);
        el.style.height = `${nextHeight}px`;
        el.style.overflowY = measured > maxAutoGrowHeight ? 'auto' : 'hidden';
        return;
      }

      const cs = window.getComputedStyle(el);
      const borderY =
        cs.boxSizing === 'border-box'
          ? (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)
          : 0;
      el.style.height = 'auto';
      const naturalHeight = el.scrollHeight + borderY;
      const nextHeight = Math.min(naturalHeight, maxAutoGrowHeight);
      el.style.height = `${nextHeight}px`;
      el.style.overflowY = naturalHeight > maxAutoGrowHeight ? 'auto' : 'hidden';
    }, [value, as, autoGrow, maxAutoGrowHeight, variant]);

    const isMultilineFixed = as === 'textarea' && !autoGrow && rows > 1;
    const sahoShellClasses =
      variant === 'saho'
        ? `${getSahoInputShellClasses({
            size,
            invalid,
            disabled,
            multilineFixed: isMultilineFixed,
          })} ${className}`
        : '';

    const handleShellMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
      if (disabled) return;
      if (e.target === e.currentTarget) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };

    return (
      <div ref={containerRef} className="relative w-full flex-1 min-w-0">
        {/* Autocomplete Dropdown Popup */}
        {isOpen && filteredUsers.length > 0 && (
          <div
            ref={dropdownRef}
            className={`absolute z-[150] ${dropdownClassName} bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden animate-in fade-in zoom-in-95 duration-100 ${
              mentionPlacement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'
            }`}
          >
            <div className="px-3 py-1.5 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 font-semibold">
              <span>Gợi ý thành viên (@tag)</span>
              <span className="text-[10px] text-slate-400">Dùng ↑↓ & Enter</span>
            </div>

            <div className="p-1 max-h-56 overflow-y-auto custom-scrollbar space-y-0.5">
              {filteredUsers.map((u, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={u.id || u.account}
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => handleSelectUser(u)}
                    className={`w-full text-left p-2 rounded-xl flex items-center justify-between gap-2 transition cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-50 dark:bg-indigo-950/70 border border-indigo-200 dark:border-indigo-800/80'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800 border border-transparent'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <UserAvatar user={u} account={u.account} size="xs" shape="circle" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className={`text-xs font-bold truncate ${getUserRoleColorClass(u.role)}`}>
                            {u.name}
                          </span>
                        </div>
                        <span className={`text-[11px] font-mono font-medium block truncate ${getUserRoleColorClass(u.role)}`}>
                          @{u.account}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0 flex flex-col items-end gap-0.5">
                      <span
                        className={`px-1.5 py-0.2 rounded text-[9px] font-extrabold border ${
                          u.role === 'Admin'
                            ? 'bg-purple-100 text-purple-700 border-purple-300'
                            : u.role === 'Leader'
                            ? 'bg-amber-100 text-amber-700 border-amber-300'
                            : u.role === 'Advisor'
                            ? 'bg-emerald-100 text-emerald-700 border-emerald-300'
                            : 'bg-blue-100 text-blue-700 border-blue-300'
                        }`}
                      >
                        {u.role}
                      </span>
                      {u.specializations && u.specializations.length > 0 && (
                        <span className="text-[9px] text-slate-400 font-medium">
                          {u.specializations.join(', ')}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Input / Textarea */}
        {variant === 'saho' ? (
          <div onMouseDown={handleShellMouseDown} className={sahoShellClasses}>
            {leftIcon && (
              <span className="shrink-0 flex items-center text-[#838899] dark:text-[#9AA0A6]">
                {leftIcon}
              </span>
            )}
            {as === 'textarea' ? (
              <textarea
                ref={inputRef as React.RefObject<HTMLTextAreaElement>}
                id={id}
                value={value}
                onChange={handleChange}
                onKeyUp={handleKeyUp}
                onKeyDown={handleKeyDownInternal}
                onPaste={onPaste}
                onFocus={onFocus}
                onBlur={onBlur}
                onClick={checkMentionTrigger}
                placeholder={placeholder}
                className={`${SAHO_INPUT_INNER_CLASSES} resize-none ${inputClassName}`}
                rows={rows}
                disabled={disabled}
                autoFocus={autoFocus}
              />
            ) : (
              <input
                ref={inputRef as React.RefObject<HTMLInputElement>}
                id={id}
                type="text"
                value={value}
                onChange={handleChange}
                onKeyUp={handleKeyUp}
                onKeyDown={handleKeyDownInternal}
                onPaste={onPaste}
                onFocus={onFocus}
                onBlur={onBlur}
                onClick={checkMentionTrigger}
                placeholder={placeholder}
                className={`${SAHO_INPUT_INNER_CLASSES} ${inputClassName}`}
                disabled={disabled}
                autoFocus={autoFocus}
              />
            )}
            {rightAction && (
              <div className="shrink-0 flex items-center gap-1.5">{rightAction}</div>
            )}
          </div>
        ) : as === 'textarea' ? (
          <textarea
            ref={inputRef as React.RefObject<HTMLTextAreaElement>}
            id={id}
            value={value}
            onChange={handleChange}
            onKeyUp={handleKeyUp}
            onKeyDown={handleKeyDownInternal}
            onPaste={onPaste}
            onFocus={onFocus}
            onBlur={onBlur}
            onClick={checkMentionTrigger}
            placeholder={placeholder}
            className={`block ${className}`}
            rows={rows}
            disabled={disabled}
            autoFocus={autoFocus}
          />
        ) : (
          <input
            ref={inputRef as React.RefObject<HTMLInputElement>}
            id={id}
            type="text"
            value={value}
            onChange={handleChange}
            onKeyUp={handleKeyUp}
            onKeyDown={handleKeyDownInternal}
            onPaste={onPaste}
            onFocus={onFocus}
            onBlur={onBlur}
            onClick={checkMentionTrigger}
            placeholder={placeholder}
            className={`block ${className}`}
            disabled={disabled}
            autoFocus={autoFocus}
          />
        )}
      </div>
    );
  }
);

MentionInput.displayName = 'MentionInput';

'use client';

import React, { useRef, useEffect } from 'react';
import { MessageSquare, Send, Trash2 } from 'lucide-react';
import { User } from '../../types/task';
import {
  parseNoteLine,
  splitNotesIntoEntries,
  formatNewNoteLine,
  formatUntaggedNoteLines,
  renderFormattedMessage,
  NoteReplyQuoteBlock,
} from '../../lib/notesHelper';
import { MentionInput, MentionContext } from './MentionInput';

export interface TaskNotesDraftSectionProps {
  notes: string;
  onChangeNotes: (nextNotes: string) => void;
  draftInput: string;
  onChangeDraftInput: (nextDraft: string) => void;
  users: User[];
  currentUser?: User | null;
  mentionContext?: MentionContext;
}

/**
 * Merges any unsent text currently typed in `draftInput` into `notes` when the user submits the task form,
 * ensuring nothing is ever lost even if they forget to click "Gửi" first.
 */
export function mergeDraftNoteBeforeSave(
  notes: string,
  draftInput: string,
  prevNotes: string | undefined,
  currentUser: User | null | undefined
): string {
  const formattedExisting = formatUntaggedNoteLines(notes, prevNotes, currentUser);
  const trimmedDraft = (draftInput || '').trim();
  if (!trimmedDraft) return formattedExisting;
  const newEntry = formatNewNoteLine(trimmedDraft, currentUser);
  return formattedExisting ? `${formattedExisting}\n${newEntry}` : newEntry;
}

export const TaskNotesDraftSection: React.FC<TaskNotesDraftSectionProps> = ({
  notes,
  onChangeNotes,
  draftInput,
  onChangeDraftInput,
  users,
  currentUser,
  mentionContext,
}) => {
  const listRef = useRef<HTMLDivElement>(null);

  const noteLines = splitNotesIntoEntries(notes);

  useEffect(() => {
    if (listRef.current && noteLines.length > 0) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [noteLines.length]);

  const handleSendNote = () => {
    const trimmed = draftInput.trim();
    if (!trimmed) return;
    const newEntry = formatNewNoteLine(trimmed, currentUser);
    const updated = notes.trim() ? `${notes.trim()}\n${newEntry}` : newEntry;
    onChangeNotes(updated);
    onChangeDraftInput('');
  };

  const handleRemoveNoteLine = (idx: number) => {
    const nextLines = noteLines.filter((_, i) => i !== idx);
    onChangeNotes(nextLines.join('\n'));
  };

  return (
    <div className="saho-modal-card border rounded-[12px] p-3.5 sm:p-4 space-y-2.5 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-[#1D202A] dark:text-slate-200 flex items-center gap-1.5">
          <MessageSquare className="w-3.5 h-3.5 text-[#1890FF] dark:text-sky-400" />
          <span>
            Ghi Chú &amp; Trao Đổi Luồng Task
            {noteLines.length > 0 ? ` (${noteLines.length})` : ''}:
          </span>
        </label>
        <span className="text-[10px] text-[#838899]">Các thành viên cùng theo dõi &amp; phản hồi</span>
      </div>

      {/* Existing / Sent Note Bubbles */}
      {noteLines.length > 0 && (
        <div
          ref={listRef}
          className="space-y-2 max-h-48 overflow-y-auto custom-scrollbar pr-0.5"
        >
          {noteLines.map((line, idx) => {
            const parsed = parseNoteLine(line, currentUser);
            return (
              <div
                key={`draft-note-${idx}`}
                className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700/80 rounded-[10px] px-3 py-2 text-xs space-y-1 min-w-0"
              >
                <div className="flex items-center justify-between gap-2">
                  {parsed.isTagged ? (
                    <span className="text-[10.5px] font-bold text-[#096DD9] dark:text-sky-300 truncate">
                      {parsed.baseAuthor}
                      {parsed.editedTime && (
                        <span className="ml-1 font-normal text-[#838899]">
                          • đã sửa {parsed.editedTime}
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="text-[10.5px] font-semibold text-[#838899]">Ghi chú</span>
                  )}

                  {parsed.isMyMessage && (
                    <button
                      type="button"
                      onClick={() => handleRemoveNoteLine(idx)}
                      className="inline-flex items-center gap-1 text-[10px] font-medium text-[#838899] hover:text-[#FF4D4F] transition cursor-pointer shrink-0"
                      title="Xóa ghi chú này"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Xóa</span>
                    </button>
                  )}
                </div>

                {parsed.replyTo && <NoteReplyQuoteBlock replyTo={parsed.replyTo} />}

                <div className="text-[#1D202A] dark:text-slate-100 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                  {renderFormattedMessage(parsed.messageBody, users)}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Input + Gửi Button (matching TaskDetailModal & TaskDiscussionModal, supports Shift+Enter) */}
      <div className="flex items-end gap-2 min-w-0">
        <MentionInput
          as="textarea"
          rows={1}
          autoGrow
          value={draftInput}
          onChange={onChangeDraftInput}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              handleSendNote();
            }
          }}
          users={users}
          mentionPlacement="top"
          mentionContext={{
            ...mentionContext,
            currentUser,
            notesText: notes,
          }}
          placeholder={`Gửi ghi chú/trao đổi luồng (${currentUser?.name || 'thành viên'} - @ tag, Shift+Enter xuống dòng)...`}
          className="w-full bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-700 rounded-[10px] px-3.5 py-2 text-xs text-[#1D202A] dark:text-slate-100 placeholder-[#838899] dark:placeholder-slate-500 focus:outline-none focus:border-[#1890FF] focus:ring-2 focus:ring-[#1890FF]/15 transition resize-none leading-relaxed"
        />
        <button
          type="button"
          onClick={handleSendNote}
          disabled={!draftInput.trim()}
          className="h-[34px] px-3.5 bg-[#1890FF] hover:bg-[#40A9FF] active:bg-[#096DD9] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold rounded-[8px] shadow-xs transition inline-flex items-center justify-center gap-1.5 shrink-0 active:scale-95 cursor-pointer"
        >
          <Send className="w-3.5 h-3.5" />
          <span>Gửi</span>
        </button>
      </div>
    </div>
  );
};

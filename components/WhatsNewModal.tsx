'use client';

import React from 'react';
import {
  X,
  FolderOpen,
  FolderPlus,
  Link2,
  Plus,
  AlertTriangle,
  Check,
  ChevronDown,
  ArrowRight,
  CornerDownRight,
} from 'lucide-react';
import { Modal } from './common/Modal';
import { APP_VERSION, APP_RELEASE_DATE } from '../lib/version';

export const WHATS_NEW_STORAGE_KEY = 'saho_whats_new_seen_version';

export function hasSeenCurrentWhatsNew(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(WHATS_NEW_STORAGE_KEY) === APP_VERSION;
  } catch {
    return false;
  }
}

export function markCurrentWhatsNewSeen(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(WHATS_NEW_STORAGE_KEY, APP_VERSION);
  } catch {}
}

interface WhatsNewModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const WhatsNewModal: React.FC<WhatsNewModalProps> = ({ isOpen, onClose }) => {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="3xl"
      hideHeader
      noBodyPadding
      footer={
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="saho-modal-btn-primary px-5 font-semibold"
          >
            Đã hiểu
          </button>
        </div>
      }
    >
      {/* HERO BANNER */}
      <div className="relative bg-gradient-to-br from-[#0E1E38] via-[#13325E] to-[#1890FF] px-5 sm:px-6 py-5 text-white overflow-hidden">
        <div className="pointer-events-none absolute -top-12 -right-10 w-52 h-52 rounded-full bg-sky-300/20 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-16 left-20 w-44 h-44 rounded-full bg-blue-400/20 blur-2xl" />

        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng"
          className="absolute top-3.5 right-3.5 w-8 h-8 rounded-[8px] bg-white/10 hover:bg-white/20 text-white/90 flex items-center justify-center transition cursor-pointer z-10"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4 pr-6">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/15 border border-white/20 text-[11px] font-semibold text-sky-100">
              <span>Có gì mới • {APP_RELEASE_DATE}</span>
            </div>
            <h2 className="text-2xl sm:text-[26px] font-extrabold tracking-tight leading-none">
              Saho Task v{APP_VERSION}
            </h2>
            <p className="text-xs text-sky-100/90 max-w-sm leading-relaxed">
              Thay đổi cách quản lý <strong>Main task</strong> và <strong>Subtask</strong> cho gọn và dễ theo dõi hơn.
            </p>
          </div>

          {/* Hero Mini Visual: Tree Preview */}
          <div className="hidden sm:block w-[275px] shrink-0 rounded-[12px] bg-white/95 dark:bg-slate-900/95 text-[#1D202A] dark:text-slate-100 p-3 shadow-[0_12px_28px_rgba(0,0,0,0.22)] border border-white/40">
            <div className="flex items-center gap-1.5 text-[11px] font-bold">
              <ChevronDown className="w-3.5 h-3.5 text-[#838899]" />
              <span className="truncate">DES | Thiết kế Profile</span>
              <span className="px-1.5 py-0.2 rounded bg-[rgba(24,144,255,0.12)] text-[#1890FF] text-[9.5px] font-semibold shrink-0">
                2 Subtask
              </span>
            </div>
            <div className="relative pl-6 mt-1.5 space-y-1.5 text-[10.5px]">
              <span className="absolute left-[6.5px] -top-1 bottom-2.5 w-[1.5px] bg-[#D0D5DF] dark:bg-slate-700" />
              <div className="relative flex items-center justify-between gap-2 py-0.5">
                <svg viewBox="0 0 18 14" fill="none" className="absolute -left-[17.5px] top-1/2 -translate-y-1/2 w-[15px] h-[12px] text-[#C5CBD8]">
                  <path d="M0.75 7 H14.5 M11.25 3.75 L14.75 7 L11.25 10.25" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="font-medium truncate">UI Danh sách</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono font-bold text-[#1890FF]">3h</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-emerald-50 text-emerald-700 font-semibold text-[9px]">Done</span>
                </div>
              </div>
              <div className="relative flex items-center justify-between gap-2 py-0.5">
                <svg viewBox="0 0 18 14" fill="none" className="absolute -left-[17.5px] top-1/2 -translate-y-1/2 w-[15px] h-[12px] text-[#C5CBD8]">
                  <path d="M0.75 0 V3 Q0.75 7 4.75 7 H14.5 M11.25 3.75 L14.75 7 L11.25 10.25" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="font-medium truncate">UI Chi tiết</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="font-mono font-semibold text-slate-600 dark:text-slate-300">2h</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-blue-50 text-blue-700 font-semibold text-[9px]">40%</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* BODY CONTENT */}
      <div className="p-5 sm:p-6 space-y-4">
        {/* SECTION 1: Main task = nhóm chứa Subtask + Cảnh báo effort dư */}
        <div className="saho-modal-card rounded-[12px] border p-4 space-y-3">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-[7px] bg-[rgba(24,144,255,0.12)] text-[#1890FF] flex items-center justify-center font-bold text-xs shrink-0">
              1
            </span>
            <h3 className="text-[13.5px] font-bold text-[#1D202A] dark:text-slate-100">
              Main task chỉ dùng để gom các Subtask
            </h3>
          </div>

          <p className="text-xs text-[#5A5F72] dark:text-slate-400 leading-relaxed">
            Task cha đổi tên thành <strong>Main task</strong> và không còn tính effort hay báo cáo riêng. Effort của Main task sẽ cộng từ các Subtask con, mọi người cập nhật và báo cáo trực tiếp trên từng Subtask nhé.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            {/* Mini Table Visual */}
            <div className="md:col-span-7 rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB] dark:bg-slate-950/60 p-3 space-y-2">
              <div className="grid grid-cols-12 text-[9.5px] font-bold uppercase tracking-wider text-[#838899] px-1">
                <span className="col-span-6">Task</span>
                <span className="col-span-2 text-center">Effort</span>
                <span className="col-span-2 text-center">Status</span>
                <span className="col-span-2 text-right">Tiến độ</span>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-[8px] border border-[#E8E9EF] dark:border-slate-800 overflow-hidden">
                <div className="grid grid-cols-12 items-center px-2.5 py-2 text-[11px]">
                  <div className="col-span-12 flex items-center gap-1.5 font-bold text-[#1D202A] dark:text-slate-100">
                    <ChevronDown className="w-3.5 h-3.5 text-[#838899] shrink-0" />
                    <span className="truncate">FE | Quản lý tài khoản</span>
                    <span className="px-1.5 py-0.2 rounded bg-[rgba(24,144,255,0.12)] text-[#1890FF] text-[9.5px] font-semibold shrink-0">
                      2 Subtask
                    </span>
                  </div>
                </div>

                <div className="relative grid grid-cols-12 items-center pl-7 pr-2.5 py-1.5 text-[10.5px] border-t border-slate-100/80 dark:border-slate-800/70">
                  <span className="absolute left-[16px] top-0 bottom-0 w-[1.5px] bg-[#D0D5DF] dark:bg-slate-700" />
                  <svg viewBox="0 0 16 12" fill="none" className="absolute left-[16px] top-1/2 -translate-y-1/2 w-[13px] h-[10px] text-[#C5CBD8]">
                    <path d="M0.75 6 H13 M10 3 L13.25 6 L10 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className="col-span-6 font-medium text-[#1D202A] dark:text-slate-200 truncate">Tạo bảng danh sách</span>
                  <span className="col-span-2 text-center font-mono font-bold text-[#1890FF]">3h</span>
                  <span className="col-span-2 text-center">
                    <span className="px-1.5 py-0.2 rounded-full bg-emerald-50 text-emerald-700 text-[9px] font-semibold">Done</span>
                  </span>
                  <span className="col-span-2 text-right font-mono text-[10px] text-emerald-600 font-bold">100%</span>
                </div>

                <div className="relative grid grid-cols-12 items-center pl-7 pr-2.5 py-1.5 text-[10.5px] border-t border-slate-100/80 dark:border-slate-800/70">
                  <span className="absolute left-[16px] top-0 h-[calc(50%-3px)] w-[1.5px] bg-[#D0D5DF] dark:bg-slate-700" />
                  <svg viewBox="0 0 16 12" fill="none" className="absolute left-[16px] top-1/2 -translate-y-1/2 w-[13px] h-[10px] text-[#C5CBD8]">
                    <path d="M0.75 0 V2.5 Q0.75 6 4.25 6 H13 M10 3 L13.25 6 L10 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span className="col-span-6 font-medium text-[#1D202A] dark:text-slate-200 truncate">Lọc &amp; tìm kiếm</span>
                  <span className="col-span-2 text-center font-mono font-semibold text-slate-600 dark:text-slate-300">2h</span>
                  <span className="col-span-2 text-center">
                    <span className="px-1.5 py-0.2 rounded-full bg-blue-50 text-blue-700 text-[9px] font-semibold">Doing</span>
                  </span>
                  <span className="col-span-2 text-right font-mono text-[10px] text-[#1890FF] font-bold">50%</span>
                </div>
              </div>
            </div>

            {/* Legacy Excess Effort Alert Visual */}
            <div className="md:col-span-5 rounded-[10px] border border-amber-300/90 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/35 p-3 flex flex-col justify-between gap-2.5">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-[11px] font-bold text-amber-900 dark:text-amber-200 leading-snug">
                    Task cha cũ còn dư effort?
                  </p>
                  <p className="text-[10.5px] text-amber-800/90 dark:text-amber-300/90 leading-relaxed">
                    Nếu trước đó có nhập giờ trên task cha, hệ thống sẽ báo ngay dưới ô Effort để bạn chia lại vào các Subtask cho khớp.
                  </p>
                </div>
              </div>
              <div className="flex justify-end">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[6px] bg-amber-600 text-white text-[10px] font-semibold">
                  <Check className="w-3 h-3" />
                  Đã sắp xếp xong
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 2: Cách tạo Main task mới */}
        <div className="saho-modal-card rounded-[12px] border p-4 space-y-3">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-[7px] bg-[rgba(24,144,255,0.12)] text-[#1890FF] flex items-center justify-center font-bold text-xs shrink-0">
              2
            </span>
            <h3 className="text-[13.5px] font-bold text-[#1D202A] dark:text-slate-100">
              Tạo Main task mới cần có ít nhất 1 Subtask
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Step 1 Visual */}
            <div className="rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB] dark:bg-slate-950/60 p-3 space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#1D202A] dark:text-slate-200">
                <span className="text-[#1890FF]">Bước 1</span>
                <ArrowRight className="w-3 h-3 text-[#A2A6B4]" />
                <span>Chọn tab Main task khi tạo mới</span>
              </div>
              <div className="bg-white dark:bg-slate-900 rounded-[8px] border border-[#E8E9EF] dark:border-slate-800 p-2.5 space-y-2">
                <div className="inline-flex items-center p-0.5 bg-[#F3F4F7] dark:bg-slate-800 rounded-[8px] border border-[#E8E9EF] dark:border-slate-700 text-[10.5px]">
                  <span className="px-2.5 py-1 text-[#838899] font-medium">Task</span>
                  <span className="px-2.5 py-1 rounded-[6px] bg-white dark:bg-slate-900 text-[#1890FF] font-bold shadow-2xs inline-flex items-center gap-1 border border-[#E8E9EF]/80 dark:border-slate-700">
                    <FolderOpen className="w-3 h-3" />
                    Main task
                  </span>
                </div>
                <div className="h-7 px-2.5 rounded-[6px] border border-[#1890FF]/50 bg-[#F8FAFB] dark:bg-slate-800 flex items-center text-[10.5px] text-[#1D202A] dark:text-slate-200 font-medium">
                  DES | Thiết kế màn hình hồ sơ
                </div>
              </div>
            </div>

            {/* Step 2 Visual */}
            <div className="rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB] dark:bg-slate-950/60 p-3 space-y-2.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#1D202A] dark:text-slate-200">
                <span className="text-[#1890FF]">Bước 2</span>
                <ArrowRight className="w-3 h-3 text-[#A2A6B4]" />
                <span>Thêm hoặc Tạo Subtask trước khi lưu</span>
              </div>
              <div className="bg-white dark:bg-slate-900 rounded-[8px] border border-[#E8E9EF] dark:border-slate-800 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-1.5 flex-wrap">
                  <span className="text-[10.5px] font-bold text-[#1D202A] dark:text-slate-200 whitespace-nowrap">
                    Subtask <span className="text-red-500">*</span>
                  </span>
                  <div className="flex items-center gap-1">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[9.5px] font-semibold text-[#1D202A] dark:text-slate-200 whitespace-nowrap">
                      <Link2 className="w-2.5 h-2.5 text-[#1890FF] shrink-0" />
                      Thêm subtask
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[rgba(24,144,255,0.12)] border border-[rgba(24,144,255,0.3)] text-[9.5px] font-semibold text-[#1890FF] whitespace-nowrap">
                      <Plus className="w-2.5 h-2.5 shrink-0" />
                      Tạo subtask mới
                    </span>
                  </div>
                </div>
                <div className="px-2 py-1.5 rounded-[6px] bg-[#F8FAFB] dark:bg-slate-800/80 border border-[#E8E9EF] dark:border-slate-700 flex items-center justify-between text-[10px]">
                  <span className="flex items-center gap-1 font-medium truncate">
                    <CornerDownRight className="w-3 h-3 text-[#1890FF] shrink-0" />
                    <span className="truncate">DES | Component Header</span>
                  </span>
                  <span className="font-mono font-bold text-[#1890FF] shrink-0">2h</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* SECTION 3: Add to Main task + Các cải thiện khác */}
        <div className="saho-modal-card rounded-[12px] border p-4 space-y-3">
          <div className="flex items-center gap-2">
            <span className="w-6 h-6 rounded-[7px] bg-[rgba(24,144,255,0.12)] text-[#1890FF] flex items-center justify-center font-bold text-xs shrink-0">
              3
            </span>
            <h3 className="text-[13.5px] font-bold text-[#1D202A] dark:text-slate-100">
              Đưa task lẻ vào Main task bằng nút Add to Main task
            </h3>
          </div>

          <div className="rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB] dark:bg-slate-950/60 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 text-[11px] text-[#5A5F72] dark:text-slate-300">
              <FolderPlus className="w-4 h-4 text-[#1890FF] shrink-0" />
              <span>Chọn Main task có sẵn hoặc tạo mới ngay bên trong, giữ nguyên effort và lịch sử cũ.</span>
            </div>
            <span className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-[#1890FF] text-white text-[11px] font-semibold shrink-0 self-start sm:self-auto whitespace-nowrap">
              <FolderPlus className="w-3.5 h-3.5" />
              <span>Add to Main task</span>
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap pt-0.5 text-[11px] text-[#5A5F72] dark:text-slate-400">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 font-medium">
              <Check className="w-3 h-3 text-emerald-500" />
              Bấm Back / Forward về đúng trang trước
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 font-medium">
              <Check className="w-3 h-3 text-emerald-500" />
              Collab ưu tiên người cùng team lên đầu
            </span>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 font-medium">
              <Check className="w-3 h-3 text-emerald-500" />
              Mô tả dài có nút Xem thêm / Thu gọn
            </span>
          </div>
        </div>
      </div>
    </Modal>
  );
};

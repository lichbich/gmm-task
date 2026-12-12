'use client';

import React from 'react';
import {
  FolderOpen,
  FolderPlus,
  Link2,
  Plus,
  AlertTriangle,
  Check,
  ChevronDown,
  ArrowRight,
  CornerDownRight,
  Megaphone,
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
      icon={
        <div className="w-9 h-9 rounded-[10px] bg-[rgba(24,144,255,0.12)] text-[#1890FF] flex items-center justify-center">
          <Megaphone className="w-4 h-4" />
        </div>
      }
      eyebrow={
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#1890FF]">
          <span>Phiên bản v{APP_VERSION}</span>
          <span className="text-[#A2A6B4]">•</span>
          <span className="text-[#838899] font-normal">{APP_RELEASE_DATE}</span>
        </span>
      }
      title="Có gì mới trên Saho Task?"
      description="Một vài thay đổi về cách tạo Main task và tính effort từ bản cập nhật này."
      bodyClassName="space-y-4"
      footer={
        <div className="flex items-center justify-between gap-3 w-full">
          <span className="text-[11px] text-[#838899] dark:text-slate-400">
            Thông báo này chỉ hiện 1 lần cho bản v{APP_VERSION}.
          </span>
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
      {/* SECTION 1: Main task = gom Subtask + cảnh báo effort dư */}
      <div className="saho-modal-card border rounded-[12px] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-[6px] bg-[rgba(24,144,255,0.12)] text-[#1890FF] flex items-center justify-center font-bold text-[11px] shrink-0">
            1
          </span>
          <h3 className="text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
            Main task chỉ để gom Subtask, không tính effort riêng
          </h3>
        </div>

        <p className="text-xs text-[#5A5F72] dark:text-slate-400 leading-relaxed">
          Task cha đổi tên thành <strong>Main task</strong> và không còn cập nhật hay báo cáo riêng nữa. Tổng effort sẽ cộng từ các Subtask bên trong — bạn chỉ cần cập nhật tiến độ ở từng Subtask.
        </p>

        {/* Visual Mockup Grid: Clean Tree Row + Legacy Effort Alert */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          {/* Mini Table Mockup */}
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

          {/* Legacy Excess Effort Alert Mockup */}
          <div className="md:col-span-5 rounded-[10px] border border-amber-300/90 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/35 p-3 flex flex-col justify-between gap-2.5">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-[11px] font-bold text-amber-900 dark:text-amber-200 leading-snug">
                  Task cha cũ còn dư effort?
                </p>
                <p className="text-[10.5px] text-amber-800/90 dark:text-amber-300/90 leading-relaxed">
                  Nếu task cha trước đây có nhập giờ riêng, bảng thông báo sẽ hiện ngay dưới ô Effort để bạn chia lại vào Subtask.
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
      <div className="saho-modal-card border rounded-[12px] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-[6px] bg-[rgba(24,144,255,0.12)] text-[#1890FF] flex items-center justify-center font-bold text-[11px] shrink-0">
            2
          </span>
          <h3 className="text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
            Tạo Main task mới sẽ thêm Subtask ngay
          </h3>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {/* Step 1 Visual */}
          <div className="rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB] dark:bg-slate-950/60 p-3 space-y-2.5">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#1D202A] dark:text-slate-200">
              <span className="text-[#1890FF]">Bước 1</span>
              <ArrowRight className="w-3 h-3 text-[#A2A6B4]" />
              <span>Bấm Tạo Task Mới → chọn Main task</span>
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
              <span>Chọn Thêm subtask hoặc Tạo subtask mới</span>
            </div>
            <div className="bg-white dark:bg-slate-900 rounded-[8px] border border-[#E8E9EF] dark:border-slate-800 p-2.5 space-y-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[10px] font-semibold text-[#1D202A] dark:text-slate-200 whitespace-nowrap">
                  <Link2 className="w-3 h-3 text-[#1890FF] shrink-0" />
                  Thêm subtask
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-[6px] bg-[rgba(24,144,255,0.12)] border border-[rgba(24,144,255,0.3)] text-[10px] font-semibold text-[#1890FF] whitespace-nowrap">
                  <Plus className="w-3 h-3 shrink-0" />
                  Tạo subtask mới
                </span>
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

      {/* SECTION 3: Đưa task lẻ vào Main task + vài chỉnh sửa nhỏ */}
      <div className="saho-modal-card border rounded-[12px] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-[6px] bg-[rgba(24,144,255,0.12)] text-[#1890FF] flex items-center justify-center font-bold text-[11px] shrink-0">
            3
          </span>
          <h3 className="text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
            Gom task lẻ vào Main task
          </h3>
        </div>

        <div className="rounded-[10px] border border-[#E8E9EF] dark:border-slate-800 bg-[#F8FAFB] dark:bg-slate-950/60 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-[11.5px] text-[#5A5F72] dark:text-slate-300">
            <FolderPlus className="w-4 h-4 text-[#1890FF] shrink-0" />
            <span>Mở task lẻ → bấm nút này để đưa vào Main task có sẵn hoặc tạo mới (giữ nguyên effort &amp; lịch sử).</span>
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
            Collab ưu tiên hiện người cùng team
          </span>
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 font-medium">
            <Check className="w-3 h-3 text-emerald-500" />
            Mô tả dài tự thu gọn
          </span>
        </div>
      </div>
    </Modal>
  );
};

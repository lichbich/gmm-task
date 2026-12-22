'use client';

import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  Video,
  VideoOff,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Hand,
  PenTool,
  Radio,
  MessageSquare,
  CalendarPlus,
  Clock,
  Lock,
  UserPlus,
  Search,
  Bell,
  FileText,
  FilePenLine,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Upload,
  ShieldCheck,
  Maximize2,
  Minimize2,
  Pin,
  Volume2,
  MousePointer2,
  Eraser,
  Image as ImageIcon,
  Square,
  Circle,
  Type,
  StickyNote,
  HelpCircle,
  Send,
  Copy,
  Users,
  Undo2,
  Redo2,
  Download,
  Trash2,
  Plus,
  RotateCcw,
  Grid3X3,
  Moon,
  CircleDot,
  MoreVertical,
} from 'lucide-react';
import { Modal } from './common/Modal';
import { SahoStatusTag, SahoToggle } from './common/SahoControls';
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

type FeatureCategory = 'all' | 'meeting' | 'ai_whiteboard' | 'schedule' | 'ux';

interface FeatureGuideStep {
  title: string;
  desc: string;
}

interface WhatsNewFeature {
  id: string;
  category: Exclude<FeatureCategory, 'all'>;
  categoryLabel: string;
  title: string;
  shortDesc: string;
  featured?: boolean;
  highlights: string[];
  steps: FeatureGuideStep[];
  tip?: string;
  renderPreview: (expanded?: boolean) => React.ReactNode;
}

const CATEGORY_TABS: Array<{ id: FeatureCategory; label: string }> = [
  { id: 'all', label: 'Tất cả tính năng' },
  { id: 'meeting', label: 'Phòng họp' },
  { id: 'ai_whiteboard', label: 'AI & Bảng vẽ' },
  { id: 'schedule', label: 'Lịch & Tự động' },
  { id: 'ux', label: 'Tìm kiếm & UX' },
];

/* ============================================================================
 * REAL SAHO UI PREVIEWS (Matching actual live Saho Task screens & components)
 * ============================================================================ */

const MeetingStageMiniPreview: React.FC<{ expanded?: boolean }> = ({ expanded }) => (
  <div
    className={`w-full rounded-[12px] border border-[#E8E9EF] dark:border-[#323438] bg-[#F3F4F7] dark:bg-[#141414] overflow-hidden select-none ${
      expanded ? 'p-2.5' : 'p-2'
    }`}
  >
    <div className="grid grid-cols-12 gap-2">
      {/* Real Sidebar: GIAO TIẾP & HỌP -> Phòng Họp -> Active Room + Nested Participants */}
      <div className="col-span-4 rounded-[10px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] p-2 space-y-1.5 flex flex-col justify-between">
        <div className="space-y-1">
          <div className="text-[7.5px] font-bold uppercase tracking-wider text-[#A2A6B4] px-1">
            GIAO TIẾP &amp; HỌP
          </div>
          {/* Active Phòng Họp Nav Pill */}
          <div className="h-6 px-1.5 rounded-[7px] bg-[rgba(24,144,255,0.10)] text-[#1890FF] flex items-center justify-between text-[9px] font-bold">
            <span className="inline-flex items-center gap-1 truncate">
              <Video className="w-2.5 h-2.5 shrink-0" />
              Phòng Họp
            </span>
            <span className="w-3.5 h-3.5 rounded-full bg-[#0AB185] text-white text-[8px] font-bold flex items-center justify-center shrink-0">
              1
            </span>
          </div>
          {/* Pinned Room */}
          <div className="px-2 py-0.5 text-[8.5px] text-[#838899] flex items-center gap-1 truncate">
            <Pin className="w-2 h-2 text-[#1890FF] shrink-0" />
            <span>GMM</span>
          </div>
          {/* Active Room Row (exact emerald tint) */}
          <div className="rounded-[6px] bg-[rgba(10,177,133,0.12)] px-1.5 py-1 space-y-1">
            <div className="flex items-center justify-between text-[8.5px] font-semibold text-[#088E6A] dark:text-emerald-300">
              <span className="truncate">Phòng Designer</span>
              <span className="font-mono text-[8px] text-[#0AB185] tabular-nums">12:40</span>
            </div>
            <div className="pl-1 space-y-0.5 text-[8px] text-[#1D202A] dark:text-slate-200">
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1 truncate">
                  <span className="w-3 h-3 rounded-full bg-[#1890FF] text-white text-[6.5px] font-bold flex items-center justify-center shrink-0">
                    L
                  </span>
                  <span className="truncate">Đoàn Trọng Lịch</span>
                </span>
                <MonitorUp className="w-2.5 h-2.5 text-[#1890FF] shrink-0" />
              </div>
              <div className="flex items-center justify-between gap-1">
                <span className="inline-flex items-center gap-1 truncate">
                  <span className="w-3 h-3 rounded-full bg-[#0AB185] text-white text-[6.5px] font-bold flex items-center justify-center shrink-0">
                    K
                  </span>
                  <span className="truncate">Trần P. Khánh</span>
                </span>
                <MicOff className="w-2.5 h-2.5 text-[#838899] shrink-0" />
              </div>
            </div>
          </div>
          <div className="px-2 py-0.5 text-[8.5px] text-[#838899] truncate">Team BA · Team FE</div>
        </div>
      </div>

      {/* Real Active Room Main Area (Top Bar + White Bento Stage + Real Bottom Dock) */}
      <div className="col-span-8 flex flex-col gap-1.5">
        {/* Real Top Bar */}
        <div className="rounded-[8px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] px-2 py-1 flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 min-w-0">
            <span className="px-1.5 py-0.5 rounded-[5px] bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 text-[8px] font-medium inline-flex items-center gap-0.5 shrink-0">
              <Minimize2 className="w-2 h-2" />
              Thu nhỏ
            </span>
            <span className="text-[8.5px] font-bold text-[#1D202A] dark:text-slate-100 inline-flex items-center gap-0.5 truncate">
              Phòng Designer
              <ChevronDown className="w-2 h-2 text-[#838899]" />
            </span>
            <span className="px-1.5 py-0.5 rounded-[5px] bg-[rgba(24,144,255,0.10)] border border-[#1890FF]/25 text-[#1890FF] text-[7.5px] font-semibold inline-flex items-center gap-0.5 shrink-0">
              <UserPlus className="w-2 h-2" />
              Invite
            </span>
          </div>
          <div className="flex items-center gap-1 font-mono text-[8px] font-bold text-[#1D202A] dark:text-slate-100 shrink-0 tabular-nums">
            <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185]" />
            00:12:40
          </div>
        </div>

        {/* Real White Bento Stage Card (exact dark pill badge top-left + red mic-off top-right + centered avatar) */}
        <div className="relative rounded-[10px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] px-2.5 py-2.5 flex flex-col items-center justify-center min-h-[78px]">
          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-[5px] bg-[#4B505C]/90 text-white text-[7.5px] font-semibold">
            Đoàn Trọng Lịch <span className="opacity-75">(Bạn)</span>
          </span>
          <span className="absolute top-1.5 right-1.5 w-4.5 h-4.5 rounded-[5px] bg-[#FF4D4F] text-white flex items-center justify-center">
            <MicOff className="w-2.5 h-2.5" />
          </span>

          <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#1890FF] to-[#096DD9] text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-[#1890FF]/20">
            L
          </div>
          <div className="text-[9.5px] font-bold text-[#1D202A] dark:text-slate-100 mt-1 leading-tight">
            Đoàn Trọng Lịch
          </div>
          <div className="flex items-center gap-1 mt-0.5">
            <span className="text-[7.5px] text-[#838899]">@LichDT</span>
            <span className="px-1 py-0.2 rounded bg-[rgba(24,144,255,0.12)] text-[#1890FF] text-[7px] font-bold">
              Leader
            </span>
          </div>
        </div>

        {/* Real Floating Bottom Call Dock (exact Saho pill groups + red circular PhoneOff button) */}
        <div className="rounded-[10px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] px-1.5 py-1 flex items-center justify-center gap-1 flex-wrap">
          <span className="h-5 px-1.5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 inline-flex items-center gap-0.5">
            <ChevronUp className="w-2 h-2 text-[#838899]" />
            <Volume2 className="w-2.5 h-2.5" />
          </span>
          <span className="h-5 pl-1 pr-0.5 rounded-full bg-[rgba(255,77,79,0.12)] inline-flex items-center gap-0.5">
            <ChevronUp className="w-2 h-2 text-[#FF4D4F]" />
            <span className="w-4 h-4 rounded-full bg-[#FF4D4F] text-white flex items-center justify-center">
              <MicOff className="w-2.5 h-2.5" />
            </span>
          </span>
          <span className="h-5 px-1.5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 inline-flex items-center gap-0.5">
            <ChevronUp className="w-2 h-2 text-[#838899]" />
            <VideoOff className="w-2.5 h-2.5" />
          </span>
          {/* Center Red Hangup Button */}
          <span className="w-6 h-6 rounded-full bg-[#FF4D4F] text-white flex items-center justify-center shadow-[0_2px_6px_rgba(255,77,79,0.35)]">
            <PhoneOff className="w-3 h-3" />
          </span>
          <span className="h-5 px-1.5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 text-[#1890FF] inline-flex items-center gap-0.5">
            <ChevronUp className="w-2 h-2 text-[#838899]" />
            <MonitorUp className="w-2.5 h-2.5" />
          </span>
          <span className="w-5 h-5 rounded-full bg-[rgba(24,144,255,0.12)] text-[#1890FF] flex items-center justify-center">
            <PenTool className="w-2.5 h-2.5" />
          </span>
          <span className="w-5 h-5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 flex items-center justify-center">
            <CircleDot className="w-2.5 h-2.5" />
          </span>
          <span className="w-5 h-5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 flex items-center justify-center">
            <Hand className="w-2.5 h-2.5" />
          </span>
          <span className="w-5 h-5 rounded-full bg-[rgba(24,144,255,0.12)] border border-[#1890FF]/30 text-[#1890FF] flex items-center justify-center">
            <MessageSquare className="w-2.5 h-2.5" />
          </span>
          <span className="w-4 h-5 text-[#838899] flex items-center justify-center">
            <MoreVertical className="w-2.5 h-2.5" />
          </span>
        </div>
      </div>
    </div>
  </div>
);

const WhiteboardMiniPreview: React.FC<{ expanded?: boolean }> = ({ expanded }) => (
  <div
    className={`w-full rounded-[12px] border border-[#E8E9EF] dark:border-[#323438] bg-[#F3F4F7] dark:bg-[#141414] overflow-hidden select-none space-y-1.5 ${
      expanded ? 'p-2.5' : 'p-2'
    }`}
  >
    {/* Exact Real Saho Whiteboard Single-Row Horizontal Toolbar */}
    <div className="flex items-center justify-between gap-1 rounded-[9px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] px-1.5 py-1 overflow-hidden">
      <div className="flex items-center gap-0.5 min-w-0">
        <span className="h-5 px-1.5 rounded-[5px] bg-[rgba(24,144,255,0.10)] text-[#1890FF] text-[8px] font-bold inline-flex items-center gap-0.5 shrink-0">
          <PenTool className="w-2.5 h-2.5" />
          Bảng vẽ
        </span>
        <span className="w-4.5 h-4.5 rounded text-[#5B6070] dark:text-slate-300 flex items-center justify-center">
          <MousePointer2 className="w-2.5 h-2.5" />
        </span>
        <span className="w-4.5 h-4.5 rounded bg-[#1890FF] text-white flex items-center justify-center">
          <PenTool className="w-2.5 h-2.5" />
        </span>
        <span className="w-4.5 h-4.5 rounded text-[#5B6070] dark:text-slate-300 flex items-center justify-center">
          <Eraser className="w-2.5 h-2.5" />
        </span>
        <span className="w-px h-3 bg-[#E8E9EF] dark:bg-slate-700 mx-0.5" />
        <span className="w-4 h-4 rounded text-[#5B6070] dark:text-slate-300 flex items-center justify-center">
          <Square className="w-2.5 h-2.5" />
        </span>
        <span className="w-4 h-4 rounded text-[#5B6070] dark:text-slate-300 flex items-center justify-center">
          <Circle className="w-2.5 h-2.5" />
        </span>
        <span className="w-4 h-4 rounded text-[#5B6070] dark:text-slate-300 flex items-center justify-center">
          <Type className="w-2.5 h-2.5" />
        </span>
        <span className="w-4 h-4 rounded text-[#5B6070] dark:text-slate-300 flex items-center justify-center">
          <ImageIcon className="w-2.5 h-2.5" />
        </span>
        <span className="w-px h-3 bg-[#E8E9EF] dark:bg-slate-700 mx-0.5" />
        {/* Exact 6-color dot pill */}
        <div className="flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700">
          <span className="w-2 h-2 rounded-full bg-[#1D202A] ring-1 ring-[#1890FF] ring-offset-1" />
          <span className="w-2 h-2 rounded-full bg-[#1890FF]" />
          <span className="w-2 h-2 rounded-full bg-[#FF4D4F]" />
          <span className="w-2 h-2 rounded-full bg-[#FA8C16]" />
          <span className="w-2 h-2 rounded-full bg-[#0AB185]" />
          <span className="w-2 h-2 rounded-full bg-[#722ED1]" />
        </div>
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        <span className="w-4 h-4 rounded text-[#838899] hidden sm:flex items-center justify-center">
          <Undo2 className="w-2.5 h-2.5" />
        </span>
        <span className="w-4 h-4 rounded text-[#838899] hidden sm:flex items-center justify-center">
          <Download className="w-2.5 h-2.5" />
        </span>
        <span className="h-5 px-1.5 rounded-[5px] bg-[rgba(255,77,79,0.10)] border border-[#FF4D4F]/25 text-[#FF4D4F] text-[7.5px] font-bold inline-flex items-center gap-0.5">
          <X className="w-2 h-2" />
          Đóng
        </span>
      </div>
    </div>

    {/* Real White Dotted Canvas + Bottom-Left Floating Zoom Controls */}
    <div
      className="relative rounded-[9px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#202124] h-[94px] p-2.5 overflow-hidden shadow-2xs"
      style={{
        backgroundImage: 'radial-gradient(rgba(162,166,180,0.34) 1px, transparent 1px)',
        backgroundSize: '11px 11px',
      }}
    >
      {/* Flowchart matching user's real whiteboard drawing */}
      <div className="flex items-center justify-between gap-1.5 h-[62px] px-1">
        <div className="px-2.5 py-2 rounded-[5px] border-[1.5px] border-[#1D202A] dark:border-slate-200 bg-white dark:bg-slate-900 text-[8.5px] font-semibold text-[#1D202A] dark:text-slate-100">
          <span className="px-1 py-0.2 rounded bg-amber-200/70 dark:bg-amber-700/40">Test text</span>
        </div>
        <ArrowRight className="w-3.5 h-3.5 text-[#1D202A] dark:text-slate-300 shrink-0" />
        <div className="px-2.5 py-2 rounded-[5px] border-[1.5px] border-[#1D202A] dark:border-slate-200 bg-white dark:bg-slate-900 text-[8px] font-medium text-[#5B6070] dark:text-slate-300">
          Phác thảo
        </div>
        <div className="px-2 py-1.5 rounded-[5px] border border-[#F59E0B]/45 bg-[#FFF7E6] dark:bg-amber-950/50 text-[8px] font-semibold text-[#92400E] dark:text-amber-200 shadow-2xs self-start">
          Note
        </div>
      </div>

      {/* Exact Real Bottom-Left Floating Zoom Capsule */}
      <div className="absolute bottom-1.5 left-1.5 h-5 px-1.5 rounded-[6px] bg-white dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#3C4043] shadow-2xs flex items-center gap-1.5 text-[7.5px] text-[#5B6070] dark:text-slate-300">
        <span>−</span>
        <span className="font-mono font-bold text-[#1D202A] dark:text-slate-100">66%</span>
        <span>+</span>
        <RotateCcw className="w-2.5 h-2.5 text-[#838899]" />
        <span className="w-3.5 h-3.5 rounded bg-[rgba(24,144,255,0.14)] text-[#1890FF] flex items-center justify-center">
          <Grid3X3 className="w-2 h-2" />
        </span>
        <Moon className="w-2.5 h-2.5 text-[#838899]" />
      </div>
    </div>
  </div>
);

const AiNoteMiniPreview: React.FC<{ expanded?: boolean }> = ({ expanded }) => (
  <div
    className={`w-full rounded-[12px] border border-[#E8E9EF] dark:border-[#323438] bg-[#F3F4F7] dark:bg-[#141414] space-y-1.5 select-none ${
      expanded ? 'p-2.5' : 'p-2'
    }`}
  >
    {/* Real 2-column Meeting Note Modal Layout (Left: Notes + Speakers | Right: Room Info + Nhật ký cập nhật + Comment) */}
    <div className="rounded-[9px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] overflow-hidden grid grid-cols-12">
      <div className="col-span-7 p-2 space-y-1.5 border-r border-[#E8E9EF] dark:border-[#323438]">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[9px] font-bold text-[#1D202A] dark:text-slate-100 truncate">
            Biên bản họp · GMM
          </span>
          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-[rgba(24,144,255,0.12)] text-[#1890FF] text-[7.5px] font-bold shrink-0">
            <Radio className="w-2 h-2 animate-pulse" />
            AI Record
          </span>
        </div>
        <div className="rounded-[6px] bg-[#FAFBFD] dark:bg-[#1B1B1C] border border-[#E8E9EF] dark:border-[#323438] p-1.5 space-y-1 text-[8px]">
          <div className="font-semibold text-[#1890FF]">Nội dung từng người nói</div>
          <div className="text-[#5B6070] dark:text-slate-300 truncate">
            <strong className="text-[#1D202A] dark:text-slate-100">LichDT:</strong> Chốt layout Bento &amp; Whiteboard
          </div>
          <div className="text-[#5B6070] dark:text-slate-300 truncate">
            <strong className="text-[#1D202A] dark:text-slate-100">HuyPQ:</strong> Đồng bộ quyền phòng họp
          </div>
        </div>
      </div>

      {/* Right Column: Room info + Nhật ký cập nhật + Comment */}
      <div className="col-span-5 p-2 bg-[#FAFBFD] dark:bg-[#1B1B1C] flex flex-col justify-between gap-1.5">
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[7.5px]">
            <span className="font-bold text-[#1D202A] dark:text-slate-200">Thông tin họp</span>
            <span className="px-1 py-0.2 rounded bg-white dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[#5B6070] dark:text-slate-300 font-semibold">
              Nhật ký cập nhật
            </span>
          </div>
          <div className="text-[7.5px] text-[#838899] truncate">2 thành viên · 35 phút</div>
        </div>
        <div className="flex items-center gap-1 rounded-[6px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] px-1.5 py-1 text-[7.5px] text-[#A2A6B4]">
          <span className="truncate flex-1">Viết bình luận...</span>
          <Send className="w-2.5 h-2.5 text-[#1890FF] shrink-0" />
        </div>
      </div>
    </div>

    {/* Real Dashed Upload Box from Right Calendar Sidebar */}
    <div className="rounded-[9px] border border-dashed border-[#C7CBD6] dark:border-slate-700 bg-white dark:bg-[#202124] px-2.5 py-1.5 flex items-center justify-center gap-1.5 text-center">
      <Upload className="w-3 h-3 text-[#1890FF] shrink-0" />
      <span className="text-[8.5px] font-semibold text-[#1D202A] dark:text-slate-200">
        Upload thông tin họp
      </span>
      <span className="text-[7.5px] text-[#838899] hidden sm:inline">
        (.webm, .mp4, .mp3, .wav, .txt)
      </span>
    </div>
  </div>
);

const BookMeetingMiniPreview: React.FC<{ expanded?: boolean }> = ({ expanded }) => (
  <div
    className={`w-full rounded-[12px] border border-[#E8E9EF] dark:border-[#323438] bg-[#F3F4F7] dark:bg-[#141414] space-y-2 select-none ${
      expanded ? 'p-2.5' : 'p-2'
    }`}
  >
    {/* Real TodayMeetingBanner (exact top blue tint banner) */}
    <div className="rounded-[9px] bg-[#EBF5FF] dark:bg-[#1890FF]/15 border border-[#BAE0FF] dark:border-[#1890FF]/35 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[8.5px]">
      <span className="inline-flex items-center gap-1.5 text-[#1D202A] dark:text-slate-100 truncate">
        <CalendarPlus className="w-3 h-3 text-[#1890FF] shrink-0" />
        <span className="truncate">
          Bạn có cuộc họp vào lúc <strong>13:00 – 14:00</strong> hôm nay: <strong>Họp tuần</strong>
        </span>
      </span>
      <div className="flex items-center gap-1 shrink-0">
        <span className="px-1.5 py-0.5 rounded-[5px] bg-white dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 text-[7.5px] font-semibold">
          Chi tiết
        </span>
        <span className="px-1.5 py-0.5 rounded-[5px] bg-[#1890FF] text-white text-[7.5px] font-semibold">
          Vào phòng
        </span>
      </div>
    </div>

    {/* Real 2-Column Book Meeting Modal + Live Day Timeline */}
    <div className="rounded-[10px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] overflow-hidden grid grid-cols-12">
      {/* Left: Real Book Meeting Icon-Rail Form & Toggles */}
      <div className="col-span-8 p-2 space-y-1.5 border-r border-[#E8E9EF] dark:border-[#323438]">
        {/* Date & Time Row */}
        <div className="flex items-center gap-1.5">
          <Clock className="w-3 h-3 text-[#838899] shrink-0" />
          <div className="flex items-center gap-1 flex-1 min-w-0 text-[8px] font-medium">
            <span className="px-1.5 py-0.5 rounded-[5px] border border-[#E8E9EF] dark:border-[#323438] bg-white dark:bg-[#1B1B1C] text-[#1D202A] dark:text-slate-100">
              22/12/2026
            </span>
            <span className="px-1.5 py-0.5 rounded-[5px] border border-[#E8E9EF] dark:border-[#323438] font-mono text-[#1D202A] dark:text-slate-100">
              13:00
            </span>
            <span className="px-1.5 py-0.5 rounded-[5px] border border-[#E8E9EF] dark:border-[#323438] font-mono text-[#1D202A] dark:text-slate-100">
              14:00
            </span>
          </div>
        </div>

        {/* Room + Create Room Row */}
        <div className="flex items-center gap-1.5">
          <Video className="w-3 h-3 text-[#838899] shrink-0" />
          <div className="flex items-center gap-1 flex-1 min-w-0">
            <span className="flex-1 px-1.5 py-0.5 rounded-[5px] border border-[#E8E9EF] dark:border-[#323438] text-[8px] font-semibold text-[#1D202A] dark:text-slate-100 flex items-center justify-between">
              <span className="truncate">GMM</span>
              <ChevronDown className="w-2.5 h-2.5 text-[#838899]" />
            </span>
            <span className="px-1.5 py-0.5 rounded-[5px] bg-[rgba(24,144,255,0.08)] border border-[#1890FF]/30 text-[#1890FF] text-[7.5px] font-semibold inline-flex items-center gap-0.5 shrink-0">
              <Plus className="w-2 h-2" />
              Tạo phòng
            </span>
          </div>
        </div>

        {/* Real Row 6 Options Card with FilePenLine + real SahoToggle */}
        <div className="flex items-start gap-1.5">
          <FilePenLine className="w-3 h-3 text-[#838899] shrink-0 mt-1" />
          <div className="flex-1 rounded-[7px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] divide-y divide-[#E8E9EF] dark:divide-[#323438] pointer-events-none">
            <div className="px-2 py-1 flex items-center justify-between gap-1 text-[8px]">
              <span className="font-medium text-[#1D202A] dark:text-slate-100 inline-flex items-center gap-1 truncate">
                Ghi meeting note
                <HelpCircle className="w-2.5 h-2.5 text-[#A2A6B4]" />
              </span>
              <div className="scale-75 origin-right">
                <SahoToggle size="sm" checked={true} onChange={() => {}} />
              </div>
            </div>
            <div className="px-2 py-1 flex items-center justify-between gap-1 text-[8px]">
              <span className="font-medium text-[#1D202A] dark:text-slate-100 inline-flex items-center gap-1 truncate">
                Tạo task họp 100%
                <HelpCircle className="w-2.5 h-2.5 text-[#A2A6B4]" />
              </span>
              <div className="scale-75 origin-right">
                <SahoToggle size="sm" checked={true} onChange={() => {}} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right: Real Day Timeline Column */}
      <div className="col-span-4 bg-[#FAFBFD] dark:bg-[#1B1B1C] p-2 flex flex-col justify-between gap-1.5">
        <div className="leading-tight">
          <div className="text-[7.5px] text-[#838899]">Thứ 3 · Tháng 12</div>
          <div className="text-[13px] font-extrabold text-[#1890FF] tabular-nums">22</div>
        </div>
        <div className="space-y-1 relative">
          {/* Red current time line */}
          <div className="flex items-center">
            <span className="w-1.5 h-1.5 rounded-full bg-[#FF4D4F]" />
            <span className="flex-1 h-[1px] bg-[#FF4D4F]" />
          </div>
          {/* Emerald new slot block */}
          <div className="rounded-[5px] bg-[rgba(10,177,133,0.14)] border border-[#0AB185]/60 px-1.5 py-1 text-[7.5px] text-[#088E6A] dark:text-emerald-300">
            <div className="font-bold truncate">Cuộc họp mới</div>
            <div className="font-mono text-[7px] opacity-80">12:15–13:15 · GMM</div>
          </div>
          {/* Blue existing slot block */}
          <div className="rounded-[5px] border-l-2 border-[#1890FF] bg-[rgba(24,144,255,0.12)] px-1.5 py-1 text-[7.5px] text-[#1D202A] dark:text-slate-100">
            <div className="font-bold truncate">
              <span className="text-[#1890FF] font-mono mr-0.5">13:00</span>Họp tuần
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
);

const PrivateInviteMiniPreview: React.FC<{ expanded?: boolean }> = ({ expanded }) => (
  <div
    className={`w-full rounded-[12px] border border-[#E8E9EF] dark:border-[#323438] bg-[#F3F4F7] dark:bg-[#141414] space-y-1.5 select-none ${
      expanded ? 'p-2.5' : 'p-2'
    }`}
  >
    {/* Real Top Room Bar with Private Badge + Invite Button */}
    <div className="rounded-[8px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] px-2 py-1 flex items-center justify-between gap-1">
      <div className="flex items-center gap-1 min-w-0">
        <span className="text-[8.5px] font-bold text-[#1D202A] dark:text-slate-100 truncate">
          Review Lương Q4
        </span>
        <span className="px-1.5 py-0.2 rounded-[5px] bg-[rgba(245,158,11,0.12)] border border-[#F59E0B]/35 text-[#B45309] dark:text-amber-300 text-[7.5px] font-bold inline-flex items-center gap-0.5 shrink-0">
          <Lock className="w-2 h-2" />
          Private
        </span>
      </div>
      <span className="px-1.5 py-0.5 rounded-[5px] bg-[rgba(24,144,255,0.10)] border border-[#1890FF]/25 text-[#1890FF] text-[8px] font-semibold inline-flex items-center gap-0.5 shrink-0">
        <UserPlus className="w-2.5 h-2.5" />
        Invite
      </span>
    </div>

    {/* Real Invite Modal Body & Footer */}
    <div className="rounded-[9px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] p-2 space-y-1.5">
      <div className="px-2 py-1 rounded-[6px] bg-[rgba(245,158,11,0.10)] border border-[#F59E0B]/25 text-[#B45309] dark:text-amber-300 text-[7.5px] flex items-center gap-1">
        <Lock className="w-2.5 h-2.5 shrink-0" />
        <span className="truncate">Tự động cấp quyền vào phòng riêng tư</span>
      </div>

      <div className="divide-y divide-[#F3F4F7] dark:divide-[#2E3033] text-[8.5px]">
        <div className="py-1 flex items-center justify-between gap-1">
          <span className="font-semibold text-[#1D202A] dark:text-slate-100 inline-flex items-center gap-1.5 truncate">
            <span className="w-4 h-4 rounded-full bg-[#1890FF] text-white text-[7px] font-bold flex items-center justify-center shrink-0">
              L
            </span>
            Đoàn Trọng Lịch
          </span>
          <SahoStatusTag variant="success" size="sm" shape="pill">
            Đang họp
          </SahoStatusTag>
        </div>
        <div className="py-1 flex items-center justify-between gap-1">
          <span className="font-semibold text-[#1D202A] dark:text-slate-100 inline-flex items-center gap-1.5 truncate">
            <span className="w-4 h-4 rounded-full bg-[#0AB185] text-white text-[7px] font-bold flex items-center justify-center shrink-0">
              K
            </span>
            Trần Phương Khánh
          </span>
          <span className="w-3.5 h-3.5 rounded-[4px] bg-[#1890FF] text-white flex items-center justify-center shrink-0">
            <Check className="w-2.5 h-2.5" />
          </span>
        </div>
      </div>

      <div className="flex items-center justify-between pt-1 border-t border-[#F3F4F7] dark:border-[#2E3033]">
        <span className="px-1.5 py-0.5 rounded-[5px] border border-[#E8E9EF] dark:border-slate-700 text-[#5B6070] dark:text-slate-300 text-[7.5px] font-medium inline-flex items-center gap-0.5">
          <Copy className="w-2 h-2" />
          Copy link
        </span>
        <span className="px-2 py-0.5 rounded-[5px] bg-[#1890FF] text-white text-[7.5px] font-semibold inline-flex items-center gap-0.5">
          <UserPlus className="w-2 h-2" />
          Gửi lời mời (1)
        </span>
      </div>
    </div>
  </div>
);

const SearchUxMiniPreview: React.FC<{ expanded?: boolean }> = ({ expanded }) => (
  <div
    className={`w-full rounded-[12px] border border-[#E8E9EF] dark:border-[#323438] bg-[#F3F4F7] dark:bg-[#141414] space-y-1.5 select-none ${
      expanded ? 'p-2.5' : 'p-2'
    }`}
  >
    {/* Real Header Global Search Bar + Scrollable Pills */}
    <div className="rounded-[9px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] p-2 space-y-1.5">
      <div className="h-6 px-2 rounded-[7px] bg-[#F8FAFB] dark:bg-[#1B1B1C] border border-[#E8E9EF] dark:border-[#323438] flex items-center justify-between text-[8.5px]">
        <span className="inline-flex items-center gap-1 text-[#838899] truncate">
          <Search className="w-2.5 h-2.5 text-[#838899] shrink-0" />
          Tìm task, chưa gán, thành viên, phòng họp...
        </span>
        <span className="px-1 py-0.2 rounded bg-white dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 font-mono text-[7.5px] font-semibold text-[#838899] shrink-0">
          Ctrl K
        </span>
      </div>
      <div className="flex items-center gap-1 overflow-hidden text-[7.5px] font-semibold">
        <span className="px-2 py-0.5 rounded-full bg-[#1890FF] text-white shrink-0">Tất cả</span>
        <span className="px-2 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 shrink-0">
          Chưa gán
        </span>
        <span className="px-2 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 shrink-0">
          Phòng họp
        </span>
        <span className="px-2 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-slate-800 text-[#5B6070] dark:text-slate-300 shrink-0">
          Thành viên
        </span>
      </div>
    </div>

    {/* Real Meeting Chat Panel (Telegram date pill + #1890FF right bubble + MentionInput) */}
    <div className="rounded-[9px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] p-2 space-y-1.5">
      <div className="flex justify-center">
        <span className="px-2 py-0.2 rounded-full bg-[#F3F4F7] dark:bg-slate-800 text-[7.5px] font-semibold text-[#838899]">
          Hôm nay
        </span>
      </div>
      <div className="flex items-end justify-end gap-1">
        <div className="px-2 py-1 rounded-[9px] rounded-br-[3px] bg-[#1890FF] text-white text-[8px] max-w-[85%] leading-snug">
          <span>
            <strong className="underline">@KhanhTP</strong> check giúp mình link Figma nhé
          </span>
          <span className="ml-1.5 text-[7px] text-white/75 font-mono">13:15</span>
        </div>
      </div>
      <div className="flex items-center gap-1">
        <div className="flex-1 h-5.5 px-2 rounded-[6px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] text-[7.5px] text-[#A2A6B4] flex items-center">
          Nhập tin nhắn... (@ để tag)
        </div>
        <span className="w-5.5 h-5.5 rounded-full bg-[#1890FF] text-white flex items-center justify-center shrink-0">
          <Send className="w-2.5 h-2.5" />
        </span>
      </div>
    </div>
  </div>
);

/* ============================================================================
 * FEATURE CATALOG (ALL NEW CAPABILITIES FROM PHÒNG HỌP -> V3.3.0)
 * ============================================================================ */

const WHATS_NEW_FEATURES: WhatsNewFeature[] = [
  {
    id: 'meeting-room-bento',
    category: 'meeting',
    categoryLabel: 'Phòng họp',
    title: 'Phòng Họp Trực Tuyến · Bento & Sidebar kiểu Discord',
    shortDesc:
      'Họp trực tiếp ngay trên Saho Task với layout Bento mượt kiểu FaceTime, lọc nhiễu AI RNNoise, chọn riêng nguồn Mic/Loa và chia sẻ màn hình linh hoạt.',
    featured: true,
    highlights: [
      'Sidebar hiện danh sách phòng & thành viên đang họp',
      'Bento tự zoom màn hình share, chia đôi 2 màn hình',
      'RNNoise lọc ồn AI + Test Mic + chọn nguồn Loa',
      'Đổi nguồn share màn hình & share chính tab này',
    ],
    steps: [
      {
        title: 'Vào nhanh từ Sidebar hoặc tab Phòng Họp',
        desc: 'Mở rộng mục Phòng Họp ở Sidebar trái để thấy ngay ai đang trong phòng nào và bấm vào tên phòng để tham gia tức thì. Mọi phòng họp đều bình đẳng, có thể ghim lên đầu và kéo thả đổi thứ tự dùng chung.',
      },
      {
        title: 'Bố cục Bento thích ứng thông minh',
        desc: 'Khi có 1 người chia sẻ màn hình, hệ thống tự động phóng to màn hình chia sẻ và xếp thẻ thành viên gọn bên dưới (ai giơ tay sẽ nổi lên đầu). Có 2 người cùng share sẽ chia đôi song song; bấm Ghim để phóng to bất kỳ ai.',
      },
      {
        title: 'Chia sẻ màn hình & Đổi nguồn mượt mà',
        desc: 'Hỗ trợ chia sẻ chính tab Saho Task hiện tại để trình bày số liệu. Đang share vẫn có thể bấm Đổi nguồn để chuyển cửa sổ khác mà không ngắt chia sẻ; tự động chống vọng lặp tiếng khi share kèm âm thanh.',
      },
      {
        title: 'Âm thanh rõ ràng với RNNoise, Test Mic & Chọn Loa',
        desc: 'Bấm mũi tên cạnh nút Mic hoặc Loa để bật lọc tiếng ồn AI RNNoise, bấm Test Mic để nghe thử giọng nói của chính mình, chọn thiết bị Mic / Loa phát riêng biệt và điều chỉnh âm lượng từng thành viên.',
      },
    ],
    tip: 'Khi phóng to toàn màn hình trên máy tính, chỉ cần di chuột là thanh công cụ (kèm Share & Record) tự hiện; trên điện thoại chạm nhẹ màn hình để bật/tắt thanh công cụ.',
    renderPreview: (expanded) => <MeetingStageMiniPreview expanded={expanded} />,
  },
  {
    id: 'meeting-whiteboard',
    category: 'ai_whiteboard',
    categoryLabel: 'Bảng vẽ cộng tác',
    title: 'Bảng Vẽ Cộng Tác (Whiteboard)',
    shortDesc:
      'Phác thảo luồng, vẽ sơ đồ, dán ảnh chụp màn hình trực tiếp và cùng chỉnh sửa ngay trong phòng họp.',
    highlights: [
      'Con trỏ chọn & di chuyển hình/chữ linh hoạt',
      'Tẩy từng đoạn nét mịn + dán ảnh Ctrl+V tức thì',
      'Giữ Ctrl + cuộn chuột để zoom mượt',
      'Thu gọn dải thành viên để mở rộng bảng vẽ',
    ],
    steps: [
      {
        title: 'Mở bảng vẽ dùng chung',
        desc: 'Bấm biểu tượng Bảng vẽ (cây bút) trên thanh công cụ dưới cùng của phòng họp. Toàn bộ thành viên trong phòng sẽ cùng thấy nét vẽ.',
      },
      {
        title: 'Đầy đủ công cụ thiết kế & tẩy theo nét',
        desc: 'Dùng con trỏ Chọn (V) để kéo di chuyển đối tượng, Bàn tay (H) để kéo khung nhìn, Bút vẽ / Bút dạ quang, Tẩy từng đoạn nét (E), Hình khối, Mũi tên, Chữ và Sticky Note.',
      },
      {
        title: 'Dán ảnh trực tiếp bằng Ctrl+V',
        desc: 'Chụp màn hình rồi nhấn Ctrl+V (hoặc bấm nút Thêm ảnh) để dán ảnh trực tiếp lên bảng vẽ mà không cần upload phức tạp; ảnh được nén tối ưu ngay trên trình duyệt.',
      },
      {
        title: 'Zoom bằng Ctrl + Cuộn & Mở rộng không gian',
        desc: 'Giữ phím Ctrl và lăn chuột để phóng to/thu nhỏ bảng vẽ mà không làm zoom trang web. Bấm nút mũi tên thu gọn hàng thành viên bên dưới để có khung vẽ rộng tối đa.',
      },
    ],
    tip: 'Di chuột vào bất kỳ công cụ nào trên thanh bảng vẽ để xem Tooltip hướng dẫn tên công cụ và phím tắt nhanh.',
    renderPreview: (expanded) => <WhiteboardMiniPreview expanded={expanded} />,
  },
  {
    id: 'ai-record-meeting-note',
    category: 'ai_whiteboard',
    categoryLabel: 'AI Meeting Note',
    title: 'AI Record, Biên Bản Họp Chi Tiết & Upload File Họp',
    shortDesc:
      'Ghi âm nhẹ trực tiếp trong cuộc họp hoặc kéo thả file video/audio để AI tổng hợp biên bản theo từng người nói và lưu nhật ký chỉnh sửa.',
    highlights: [
      'Nút AI Record chủ động, hỏi tải bản ghi .webm khi dừng',
      'Tóm tắt chi tiết từng người nói + Action Items',
      'Kéo thả upload file họp (.webm, .mp4, .mp3, .wav)',
      'Tự gắn biên bản vào lịch họp & Nhật ký cập nhật',
    ],
    steps: [
      {
        title: 'Ghi âm thông minh với nút AI Record',
        desc: 'Bấm AI Record khi bắt đầu nội dung cần tổng hợp. Hệ thống tự tách đoạn nén nhẹ để họp 1–2 tiếng vẫn mượt; khi dừng sẽ hỏi bạn có muốn tải bản ghi .webm về máy không.',
      },
      {
        title: 'Tạo biên bản AI bám sát thực tế',
        desc: 'Bấm Tạo biên bản AI trong tab Ghi chú để Gemini trích xuất Tóm tắt, Quyết định, Nội dung từng người nói (chỉ đọc chat trong phiên họp hiện tại, tự chặn nếu không có giọng nói để tránh AI tự bịa).',
      },
      {
        title: 'Kéo thả Upload thông tin họp có sẵn',
        desc: 'Ở cột Lịch họp bên phải, bạn có thể kéo thả trực tiếp file .webm, .mp4, .mp3, .wav hoặc .txt vào ô "Upload thông tin họp" để AI phân tích biên bản.',
      },
      {
        title: 'Bình luận & Theo dõi Nhật ký cập nhật',
        desc: 'Mở chi tiết biên bản họp để thảo luận bằng bình luận bên phải và kiểm tra Nhật ký cập nhật ghi lại rõ ai đã sửa nội dung nào vào lúc nào.',
      },
    ],
    renderPreview: (expanded) => <AiNoteMiniPreview expanded={expanded} />,
  },
  {
    id: 'book-meeting-automation',
    category: 'schedule',
    categoryLabel: 'Lịch & Tự động',
    title: 'Book Meeting, Chống Trùng Phòng & Tự Động Tạo Task 100%',
    shortDesc:
      'Đặt lịch họp trực quan với timeline trống theo giờ, tự động bật AI Record đúng giờ và tự tạo task hoàn thành 100% theo thời lượng họp từng người.',
    featured: true,
    highlights: [
      'Timeline xem giờ trống & chặn đặt trùng lịch cùng phòng',
      'Tự bật AI Record khi đến giờ họp (tùy chọn)',
      'Tự tạo task họp 100% Done theo thời lượng từng thành viên',
      'Banner nhắc lịch họp hôm nay ngay đầu màn hình chính',
    ],
    steps: [
      {
        title: 'Đặt lịch trực quan & Chặn trùng phòng',
        desc: 'Bấm Book meeting ở thẻ Lịch họp, chọn ngày giờ (hoặc bấm giờ gợi ý / khung giờ trên timeline phải), chọn phòng có sẵn hoặc bấm "+ Tạo phòng" ngay tại chỗ. Hệ thống tự chặn nếu khung giờ trùng lịch phòng đó.',
      },
      {
        title: 'Tùy chọn tự động Ghi meeting note',
        desc: 'Bật công tắc "Ghi meeting note" khi book lịch: đúng giờ bắt đầu cuộc họp, hệ thống tự kích hoạt AI Record cho đến khi kết thúc họp hoặc bạn chủ động tắt.',
      },
      {
        title: 'Tự động tạo Task họp cho từng thành viên (100% Done)',
        desc: 'Bật "Tạo task họp cho thành viên sau meeting": khi kết thúc họp, hệ thống lấy đúng thời gian tham gia thực tế của từng người (tính từ giờ bắt đầu họp) để tạo task riêng, ghi đúng effort và kéo sẵn 100% Done.',
      },
      {
        title: 'Banner nhắc họp & Kết thúc thông minh',
        desc: 'Người được mời sẽ thấy banner nhắc giờ họp ngay trên màn hình chính. Lịch họp tự kết thúc khi mọi người rời phòng hết, hoặc khi hết giờ mà không ai vào; nút Kết thúc thủ công chỉ hiện cho người tạo lịch hoặc Admin.',
      },
    ],
    tip: 'Di chuột vào biểu tượng dấu hỏi (?) cạnh từng công tắc trong Book meeting để xem mô tả nhanh cách hoạt động bất cứ lúc nào.',
    renderPreview: (expanded) => <BookMeetingMiniPreview expanded={expanded} />,
  },
  {
    id: 'private-meeting-invite',
    category: 'meeting',
    categoryLabel: 'Bảo mật & Mời họp',
    title: 'Phòng Họp & Lịch Họp Riêng Tư (Private) + Nút Invite',
    shortDesc:
      'Tạo phòng họp hoặc lịch họp Private chỉ dành cho thành viên được mời, kèm nút Invite ngay trong phòng để mời nhanh người hoặc cả team.',
    highlights: [
      'Phòng Private ẩn hoàn toàn với người chưa được mời',
      'Lịch họp Private tự khóa phòng trong khung giờ họp',
      'Nút Invite trong phòng chọn người/team & gửi thông báo tức thì',
      'Phân quyền chi tiết Truy cập / Sửa / Xóa phòng họp',
    ],
    steps: [
      {
        title: 'Tạo phòng họp hoặc đặt lịch Private',
        desc: 'Bật công tắc "Phòng họp riêng tư (Private)" khi Tạo/Sửa phòng họp hoặc "Cuộc họp riêng tư (Private)" khi Book meeting rồi chọn các thành viên được phép tham gia.',
      },
      {
        title: 'Bảo vệ truy cập tuyệt đối kể cả link trực tiếp',
        desc: 'Người không có trong danh sách mời sẽ không thấy phòng/lịch Private và bị chặn nếu mở trực tiếp đường dẫn phòng. Khi người khác kiểm tra lịch phòng, khung giờ vẫn được giữ chỗ nhưng ẩn tên cuộc họp.',
      },
      {
        title: 'Mời thành viên nhanh bằng nút Invite trong phòng',
        desc: 'Bấm nút Invite trên thanh đầu phòng họp để tìm theo tên, @account hoặc chọn cả Team. Khi bấm Gửi lời mời, thành viên sẽ được tự động cấp quyền vào phòng Private và nhận thông báo kèm link vào họp ngay.',
      },
      {
        title: 'Phân quyền phòng họp linh hoạt',
        desc: 'Admin và PO có thể bật/tắt riêng quyền Truy cập, Chỉnh sửa và Xóa phòng họp cho từng vai trò hoặc thành viên; mọi người luôn tự sửa/xóa được phòng do chính mình tạo.',
      },
    ],
    renderPreview: (expanded) => <PrivateInviteMiniPreview expanded={expanded} />,
  },
  {
    id: 'global-search-chat-ux',
    category: 'ux',
    categoryLabel: 'Tìm kiếm & UX',
    title: 'Tìm Kiếm Toàn Hệ Thống (Ctrl+K), Chat @Mention & Mobile UX',
    shortDesc:
      'Tìm mọi Task, Ticket, Profile, Phòng họp cực nhanh bằng Ctrl+K; chat họp có @mention + link preview; thông báo phân nhóm theo thời gian và tối ưu mượt cho điện thoại.',
    highlights: [
      'Global Search Ctrl+K có pill lọc kéo ngang mượt mà',
      'Chat phòng họp phân ngày, hỗ trợ @mention & preview link',
      'Thông báo nhóm Hôm nay / Hôm qua / Tuần trước & tự dọn sau 2 tháng',
      'Tối ưu điện thoại: vuốt xuống đóng popup, đồng bộ URL Back/Forward',
    ],
    steps: [
      {
        title: 'Tìm kiếm mọi thứ với Ctrl + K',
        desc: 'Bấm thanh tìm kiếm trên Header (hoặc nhấn Ctrl+K) để lọc nhanh Task chưa gán, Đang làm, Ưu tiên cao, Ticket, Milestone, Phòng họp, Lịch họp và mở thẳng Profile thành viên.',
      },
      {
        title: 'Chat phòng họp nâng cấp & Thông báo gọn hơn',
        desc: 'Tin nhắn trong phòng họp được ngăn theo từng ngày kiểu Telegram, hỗ trợ tag @tên và hiển thị thẻ link tự động. Hộp Thông báo phân nhóm Hôm nay / Hôm qua / Tuần trước / Tháng trước và tự dọn tin cũ quá 2 tháng.',
      },
      {
        title: 'Đồng bộ trình duyệt & Tối ưu giao diện Mobile',
        desc: 'Bấm nút Back/Forward trình duyệt hoạt động khớp đúng phòng họp, task và modal trước đó. Bỏ con trỏ nháy thừa trên văn bản tĩnh; trên điện thoại hỗ trợ vuốt xuống để đóng popup và giảm tải hiệu ứng nặng ở màn hình đăng nhập.',
      },
    ],
    renderPreview: (expanded) => <SearchUxMiniPreview expanded={expanded} />,
  },
];

interface WhatsNewModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const WhatsNewModal: React.FC<WhatsNewModalProps> = ({ isOpen, onClose }) => {
  const [activeCategory, setActiveCategory] = useState<FeatureCategory>('all');
  const [selectedFeatureId, setSelectedFeatureId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setActiveCategory('all');
      setSelectedFeatureId(null);
    }
  }, [isOpen]);

  const filteredFeatures =
    activeCategory === 'all'
      ? WHATS_NEW_FEATURES
      : WHATS_NEW_FEATURES.filter((f) => f.category === activeCategory);

  const selectedFeature = selectedFeatureId
    ? WHATS_NEW_FEATURES.find((f) => f.id === selectedFeatureId) || null
    : null;
  const selectedIndex = selectedFeature
    ? WHATS_NEW_FEATURES.findIndex((f) => f.id === selectedFeature.id)
    : -1;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="4xl"
      hideHeader
      noBodyPadding
      footer={
        <div className="flex items-center justify-between gap-3 w-full">
          <div className="text-[11.5px] text-[#838899] dark:text-slate-400 hidden sm:flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#0AB185]" />
            <span>
              Bạn có thể mở lại hướng dẫn này bất cứ lúc nào từ biểu tượng <strong>Có gì mới</strong> trên thanh Header.
            </span>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            {selectedFeature && (
              <button
                type="button"
                onClick={() => setSelectedFeatureId(null)}
                className="saho-modal-btn-secondary inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Tất cả tính năng</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="saho-modal-btn-primary px-5 font-semibold"
            >
              Bắt đầu trải nghiệm
            </button>
          </div>
        </div>
      }
    >
      {/* HERO HEADER */}
      <div className="relative bg-gradient-to-br from-[#0B1D39] via-[#123463] to-[#1890FF] px-5 sm:px-7 py-5 sm:py-6 text-white overflow-hidden">
        <div className="pointer-events-none absolute -top-16 -right-12 w-64 h-64 rounded-full bg-sky-300/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-20 left-16 w-56 h-56 rounded-full bg-emerald-400/15 blur-3xl" />

        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng"
          className="absolute top-3.5 right-3.5 w-8 h-8 rounded-[8px] bg-white/10 hover:bg-white/20 text-white/90 flex items-center justify-center transition cursor-pointer z-20"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4 pr-7">
          <div className="space-y-2 max-w-lg">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/15 border border-white/20 text-[11px] font-semibold text-sky-100">
                <span>Có gì mới • {APP_RELEASE_DATE}</span>
              </span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#0AB185]/25 border border-[#0AB185]/45 text-[10.5px] font-bold text-emerald-200">
                <Video className="w-3 h-3" />
                <span>Major Update</span>
              </span>
            </div>
            <h2 className="text-2xl sm:text-[28px] font-extrabold tracking-tight leading-tight">
              Khám phá Saho Task v{APP_VERSION}
            </h2>
            <p className="text-[12.5px] text-sky-100/90 leading-relaxed">
              Ra mắt hệ sinh thái <strong>Phòng Họp Trực Tuyến</strong> hoàn chỉnh: gọi họp giao diện Bento, <strong>Bảng vẽ cộng tác</strong>, <strong>AI Record &amp; Biên bản họp</strong>, <strong>Book meeting tự động tạo task 100%</strong>, <strong>Phòng Private</strong> và <strong>Tìm kiếm Ctrl+K</strong>.
            </p>
          </div>

          {/* Right Hero Live Meeting Status Pill Card */}
          <div className="hidden md:flex flex-col gap-2 w-[264px] shrink-0 rounded-[14px] bg-white/12 backdrop-blur-md border border-white/20 p-3 shadow-[0_12px_30px_rgba(0,0,0,0.22)]">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5 font-bold text-white">
                <span className="w-2 h-2 rounded-full bg-[#0AB185] animate-pulse" />
                Phòng Họp Saho
              </span>
              <span className="font-mono text-[10.5px] text-sky-200">v{APP_VERSION}</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
              <div className="rounded-[8px] bg-white/10 px-2 py-1.5 flex items-center gap-1.5">
                <Video className="w-3.5 h-3.5 text-sky-200 shrink-0" />
                <span className="truncate font-medium">Bento &amp; RNNoise</span>
              </div>
              <div className="rounded-[8px] bg-white/10 px-2 py-1.5 flex items-center gap-1.5">
                <PenTool className="w-3.5 h-3.5 text-emerald-200 shrink-0" />
                <span className="truncate font-medium">Whiteboard</span>
              </div>
              <div className="rounded-[8px] bg-white/10 px-2 py-1.5 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-rose-200 shrink-0" />
                <span className="truncate font-medium">AI Meeting Note</span>
              </div>
              <div className="rounded-[8px] bg-white/10 px-2 py-1.5 flex items-center gap-1.5">
                <CalendarPlus className="w-3.5 h-3.5 text-amber-200 shrink-0" />
                <span className="truncate font-medium">Auto Task 100%</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* BODY */}
      <div className="p-4 sm:p-6 bg-[#F8FAFB] dark:bg-[#18191B]">
        <AnimatePresence mode="wait">
          {selectedFeature ? (
            /* DETAILED STEP-BY-STEP GUIDE VIEW */
            <motion.div
              key={selectedFeature.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="space-y-4"
            >
              {/* Top Breadcrumb + Prev/Next */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setSelectedFeatureId(null)}
                  className="h-8 px-3 rounded-full bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] hover:border-[#1890FF] text-[12px] font-semibold text-[#1D202A] dark:text-slate-100 inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#1890FF]" />
                  <span>Quay lại tất cả tính năng</span>
                </button>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={selectedIndex <= 0}
                    onClick={() =>
                      selectedIndex > 0 &&
                      setSelectedFeatureId(WHATS_NEW_FEATURES[selectedIndex - 1].id)
                    }
                    className="h-8 px-2.5 rounded-full bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] disabled:opacity-40 text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 hover:text-[#1890FF] inline-flex items-center gap-1 transition cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ArrowLeft className="w-3 h-3" />
                    <span>Trước</span>
                  </button>
                  <span className="text-[11px] font-mono text-[#838899] px-1 tabular-nums">
                    {selectedIndex + 1}/{WHATS_NEW_FEATURES.length}
                  </span>
                  <button
                    type="button"
                    disabled={selectedIndex >= WHATS_NEW_FEATURES.length - 1}
                    onClick={() =>
                      selectedIndex < WHATS_NEW_FEATURES.length - 1 &&
                      setSelectedFeatureId(WHATS_NEW_FEATURES[selectedIndex + 1].id)
                    }
                    className="h-8 px-2.5 rounded-full bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] disabled:opacity-40 text-[11.5px] font-semibold text-[#5B6070] dark:text-slate-300 hover:text-[#1890FF] inline-flex items-center gap-1 transition cursor-pointer disabled:cursor-not-allowed"
                  >
                    <span>Tiếp</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Expanded Feature Detail Card */}
              <div className="rounded-[16px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] p-4 sm:p-5 space-y-5 shadow-2xs">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                  <div className="lg:col-span-6 space-y-2">
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[rgba(24,144,255,0.10)] text-[#1890FF] text-[11px] font-bold">
                      {selectedFeature.categoryLabel}
                    </span>
                    <h3 className="text-[18px] sm:text-[20px] font-extrabold text-[#1D202A] dark:text-slate-100 leading-snug">
                      {selectedFeature.title}
                    </h3>
                    <p className="text-[12.5px] text-[#5B6070] dark:text-slate-300 leading-relaxed">
                      {selectedFeature.shortDesc}
                    </p>
                  </div>
                  <div className="lg:col-span-6">{selectedFeature.renderPreview(true)}</div>
                </div>

                {/* Step-by-step Detailed Guide */}
                <div className="space-y-2.5 pt-1 border-t border-[#E8E9EF] dark:border-[#323438]">
                  <div className="text-[12px] font-bold uppercase tracking-wider text-[#838899] pt-2">
                    Hướng dẫn sử dụng chi tiết
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {selectedFeature.steps.map((step, idx) => (
                      <div
                        key={step.title}
                        className="rounded-[12px] border border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1B1B1C] p-3.5 space-y-1.5"
                      >
                        <div className="flex items-start gap-2">
                          <span className="w-5 h-5 rounded-[6px] bg-[#1890FF] text-white text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                            {idx + 1}
                          </span>
                          <h4 className="text-[13px] font-bold text-[#1D202A] dark:text-slate-100 leading-snug">
                            {step.title}
                          </h4>
                        </div>
                        <p className="text-[12px] text-[#5B6070] dark:text-slate-300 leading-relaxed pl-7">
                          {step.desc}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                {selectedFeature.tip && (
                  <div className="rounded-[10px] border border-[#BAE0FF] dark:border-[#1890FF]/35 bg-[#F0F7FF] dark:bg-[#1890FF]/12 px-3.5 py-2.5 flex items-start gap-2 text-[12px] text-[#096DD9] dark:text-sky-200">
                    <HelpCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      <strong>Mẹo sử dụng:</strong> {selectedFeature.tip}
                    </span>
                  </div>
                )}
              </div>
            </motion.div>
          ) : (
            /* MICROSOFT EDGE-INSPIRED BENTO DISCOVERY GRID */
            <motion.div
              key="grid"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="space-y-4"
            >
              {/* Centered Category Filter Pills */}
              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                {CATEGORY_TABS.map((tab) => {
                  const isActive = activeCategory === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveCategory(tab.id)}
                      className={`h-8 px-3.5 rounded-full text-[12px] font-semibold transition cursor-pointer ${
                        isActive
                          ? 'bg-[#1D202A] dark:bg-white text-white dark:text-[#1D202A] shadow-xs'
                          : 'bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF] hover:text-[#1890FF]'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Bento Feature Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {filteredFeatures.map((feat) => {
                  const spanWide = activeCategory === 'all' && feat.featured;
                  return (
                    <div
                      key={feat.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelectedFeatureId(feat.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setSelectedFeatureId(feat.id);
                        }
                      }}
                      className={`group rounded-[16px] bg-white dark:bg-[#202124] border border-[#E8E9EF] dark:border-[#323438] hover:border-[#1890FF]/60 hover:shadow-[0_10px_28px_rgba(24,144,255,0.10)] p-4 flex flex-col justify-between gap-3.5 transition-all duration-200 cursor-pointer text-left ${
                        spanWide ? 'md:col-span-2' : ''
                      }`}
                    >
                      <div
                        className={
                          spanWide
                            ? 'grid grid-cols-1 lg:grid-cols-12 gap-4 items-center'
                            : 'space-y-3'
                        }
                      >
                        <div className={spanWide ? 'lg:col-span-7' : ''}>
                          {feat.renderPreview(false)}
                        </div>

                        <div className={spanWide ? 'lg:col-span-5 space-y-2.5' : 'space-y-2'}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#F3F4F7] dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 text-[10.5px] font-semibold">
                              {feat.categoryLabel}
                            </span>
                            <span className="w-6 h-6 rounded-full bg-[#F8FAFB] dark:bg-[#292A2D] group-hover:bg-[#1890FF] text-[#838899] group-hover:text-white flex items-center justify-center transition">
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            </span>
                          </div>

                          <h3 className="text-[15px] font-extrabold text-[#1D202A] dark:text-slate-100 leading-snug group-hover:text-[#1890FF] transition-colors">
                            {feat.title}
                          </h3>

                          <p className="text-[12px] text-[#5B6070] dark:text-slate-400 leading-relaxed">
                            {feat.shortDesc}
                          </p>

                          <div className="space-y-1 pt-0.5">
                            {feat.highlights.slice(0, spanWide ? 4 : 3).map((hl) => (
                              <div
                                key={hl}
                                className="flex items-center gap-1.5 text-[11.5px] text-[#1D202A] dark:text-slate-200"
                              >
                                <Check className="w-3 h-3 text-[#0AB185] shrink-0" />
                                <span className="truncate">{hl}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-[#F3F4F7] dark:border-[#2E3033]">
                        <span className="text-[11px] text-[#838899]">
                          {feat.steps.length} bước hướng dẫn chi tiết
                        </span>
                        <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#1890FF] group-hover:translate-x-0.5 transition-transform">
                          <span>Xem hướng dẫn</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Modal>
  );
};

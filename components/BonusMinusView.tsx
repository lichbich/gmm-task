'use client';

import React, { useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import {
  ArrowLeft,
  Award,
  AlertTriangle,
  Wallet,
  Users,
  Search,
  X,
  Download,
  Clock,
  Calendar,
  TrendingUp,
  TrendingDown,
} from 'lucide-react';
import { Dropdown } from './common/Dropdown';
import { UserAvatar } from './common/UserAvatar';
import { SahoStatusTag } from './common/SahoControls';
import { getWeekDateRangeStr } from './WorkHistoryView';
import { readUrlFilterParam, useSyncFilterUrl } from '../lib/sahoUrl';

interface BonusMinusViewProps {
  onBack: () => void;
  isActive?: boolean;
}

export const PENALTY_AMOUNT_K = 30; // -30K cho mỗi vi phạm báo cáo tuần

interface BonusMinusEntry {
  id: string;
  account: string;
  userName: string;
  role: string;
  specializations: string[];
  weekNumber: number;
  year: number;
  dateLabel: string; // Ngày Chủ Nhật chốt tuần (DD/MM/YYYY)
  amountK: number; // +100, +50, +20, hoặc -30 (đơn vị: nghìn VNĐ)
  kind: 'BONUS' | 'MINUS';
  reasonTag: string; // Top 1, Top 2, Top 3, Chưa báo cáo, Báo cáo muộn
  reasonDetail: string;
  effortHours: number;
}

interface MemberBonusSummary {
  account: string;
  userName: string;
  role: string;
  specializations: string[];
  totalBonusK: number;
  totalMinusK: number; // lưu giá trị dương để hiển thị (-30K)
  netTotalK: number;
  bonusCount: number;
  minusCount: number;
  top1Count: number;
  top2Count: number;
  top3Count: number;
}

const formatSignedK = (val: number): string => {
  if (val > 0) return `+${val}K`;
  if (val < 0) return `${val}K`;
  return '0K';
};

export const BonusMinusView: React.FC<BonusMinusViewProps> = ({
  onBack,
  isActive = true,
}) => {
  const {
    weeklyArchives,
    getWeeklyAwardsForWeek,
    users,
    selectedYear,
  } = useApp();

  const [searchQuery, setSearchQuery] = useState<string>(
    () => readUrlFilterParam('/awards/bonus-minus', 'q') || ''
  );
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'BONUS' | 'MINUS'>(() => {
    const raw = readUrlFilterParam('/awards/bonus-minus', 'type')?.toUpperCase();
    if (raw === 'BONUS' || raw === 'MINUS') return raw;
    return 'ALL';
  });
  const [memberFilter, setMemberFilter] = useState<string>(
    () => readUrlFilterParam('/awards/bonus-minus', 'member') || 'ALL'
  );
  const [weekFilter, setWeekFilter] = useState<string>(
    () => readUrlFilterParam('/awards/bonus-minus', 'week') || 'ALL'
  );

  // Sync active filters to /awards/bonus-minus URL
  useSyncFilterUrl(
    isActive,
    '/awards/bonus-minus',
    {
      type: typeFilter !== 'ALL' ? typeFilter.toLowerCase() : undefined,
      member: memberFilter !== 'ALL' ? memberFilter : undefined,
      week: weekFilter !== 'ALL' ? weekFilter : undefined,
      q: searchQuery.trim() || undefined,
    },
    { debounceKeys: ['q'], debounceMs: 300 }
  );

  // Deduplicated finalized archives sorted newest-first
  const uniqueArchives = useMemo(() => {
    const map = new Map<string, typeof weeklyArchives[number]>();
    weeklyArchives.forEach((arch) => {
      const key = `${arch.year || selectedYear}-W${arch.weekNumber}`;
      const existing = map.get(key);
      if (
        !existing ||
        new Date(arch.archivedAt).getTime() >= new Date(existing.archivedAt).getTime()
      ) {
        map.set(key, arch);
      }
    });
    return Array.from(map.values()).sort(
      (a, b) => (b.year || selectedYear) - (a.year || selectedYear) || b.weekNumber - a.weekNumber
    );
  }, [weeklyArchives, selectedYear]);

  // Build full chronological Bonus & Minus ledger from all finalized weeks in system
  const { allEntries, memberSummaries, weekRangeMeta } = useMemo(() => {
    const entries: BonusMinusEntry[] = [];
    const summaryMap = new Map<string, MemberBonusSummary>();

    const ensureSummary = (
      account: string,
      userName: string,
      role: string,
      specializations: string[]
    ): MemberBonusSummary => {
      const key = account.trim().toLowerCase();
      let existing = summaryMap.get(key);
      if (!existing) {
        existing = {
          account,
          userName,
          role,
          specializations,
          totalBonusK: 0,
          totalMinusK: 0,
          netTotalK: 0,
          bonusCount: 0,
          minusCount: 0,
          top1Count: 0,
          top2Count: 0,
          top3Count: 0,
        };
        summaryMap.set(key, existing);
      }
      return existing;
    };

    uniqueArchives.forEach((arch) => {
      const archYear = arch.year || selectedYear;
      const range = getWeekDateRangeStr(arch.weekNumber, archYear);
      const sundayDateStr = range.endDate; // DD/MM/YYYY
      const weekAwards = getWeeklyAwardsForWeek(arch.weekNumber, archYear);

      weekAwards.forEach((w) => {
        // 1. Bonus entry (Top 1: +100K, Top 2: +50K, Top 3: +20K)
        if (w.isTopEffort && w.totalEffort > 0) {
          const rank = (w.topEffortRank || 1) as 1 | 2 | 3;
          const bonusK = w.bonusAmount
            ? Math.round(w.bonusAmount / 1000)
            : rank === 1
            ? 100
            : rank === 2
            ? 50
            : 20;

          entries.push({
            id: `bonus-${archYear}-w${arch.weekNumber}-${w.account}`,
            account: w.account,
            userName: w.userName,
            role: w.role,
            specializations: w.specializations || [],
            weekNumber: arch.weekNumber,
            year: archYear,
            dateLabel: sundayDateStr,
            amountK: bonusK,
            kind: 'BONUS',
            reasonTag: `Top ${rank}`,
            reasonDetail: `Top ${rank} Effort Tuần ${arch.weekNumber} (${w.totalEffort}h)`,
            effortHours: w.totalEffort,
          });

          const sum = ensureSummary(w.account, w.userName, w.role, w.specializations || []);
          sum.totalBonusK += bonusK;
          sum.netTotalK += bonusK;
          sum.bonusCount += 1;
          if (rank === 1) sum.top1Count += 1;
          else if (rank === 2) sum.top2Count += 1;
          else if (rank === 3) sum.top3Count += 1;
        }

        // 2. Minus entry (-30K for reporting violation: Chưa báo cáo / Báo cáo muộn)
        const hasMissing = Boolean(w.isMissingReport);
        const hasLateSub = Boolean(w.isLateSubmission) || (Boolean(w.isLate) && !hasMissing);

        if (hasMissing || hasLateSub) {
          const reasonTag =
            hasMissing && hasLateSub
              ? 'Chưa báo cáo & Muộn'
              : hasMissing
              ? 'Chưa báo cáo'
              : 'Báo cáo muộn';

          const reasonDetail =
            hasMissing && hasLateSub
              ? `Chưa báo cáo (${w.submittedCount}/${w.totalTasks}) & Báo cáo muộn ${w.lateCount || 1} task`
              : hasMissing
              ? `Chưa báo cáo đủ (${w.submittedCount}/${w.totalTasks} task trước 22:00 CN)`
              : w.lateCount && w.lateCount > 0
              ? `Báo cáo muộn ${w.lateCount} task sau 22:00 CN`
              : 'Báo cáo muộn sau 22:00 CN';

          entries.push({
            id: `minus-${archYear}-w${arch.weekNumber}-${w.account}`,
            account: w.account,
            userName: w.userName,
            role: w.role,
            specializations: w.specializations || [],
            weekNumber: arch.weekNumber,
            year: archYear,
            dateLabel: sundayDateStr,
            amountK: -PENALTY_AMOUNT_K,
            kind: 'MINUS',
            reasonTag,
            reasonDetail,
            effortHours: w.totalEffort,
          });

          const sum = ensureSummary(w.account, w.userName, w.role, w.specializations || []);
          sum.totalMinusK += PENALTY_AMOUNT_K;
          sum.netTotalK -= PENALTY_AMOUNT_K;
          sum.minusCount += 1;
        }
      });
    });

    // Sort entries: newest week first, then BONUS (+100 -> +50 -> +20) before MINUS
    entries.sort((a, b) => {
      if (b.year !== a.year) return b.year - a.year;
      if (b.weekNumber !== a.weekNumber) return b.weekNumber - a.weekNumber;
      if (b.amountK !== a.amountK) return b.amountK - a.amountK;
      return a.userName.localeCompare(b.userName, 'vi');
    });

    const summaries = Array.from(summaryMap.values()).sort((a, b) => {
      if (b.netTotalK !== a.netTotalK) return b.netTotalK - a.netTotalK;
      if (b.totalBonusK !== a.totalBonusK) return b.totalBonusK - a.totalBonusK;
      return a.userName.localeCompare(b.userName, 'vi');
    });

    const weekNumbers = uniqueArchives.map((a) => a.weekNumber);
    return {
      allEntries: entries,
      memberSummaries: summaries,
      weekRangeMeta: {
        count: uniqueArchives.length,
        minWeek: weekNumbers.length > 0 ? Math.min(...weekNumbers) : null,
        maxWeek: weekNumbers.length > 0 ? Math.max(...weekNumbers) : null,
      },
    };
  }, [uniqueArchives, getWeeklyAwardsForWeek, selectedYear]);

  // Filtered ledger entries
  const filteredEntries = useMemo(() => {
    return allEntries.filter((entry) => {
      if (typeFilter !== 'ALL' && entry.kind !== typeFilter) return false;
      if (
        memberFilter !== 'ALL' &&
        entry.account.trim().toLowerCase() !== memberFilter.trim().toLowerCase()
      ) {
        return false;
      }
      if (weekFilter !== 'ALL' && String(entry.weekNumber) !== weekFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hit =
          entry.userName.toLowerCase().includes(q) ||
          entry.account.toLowerCase().includes(q) ||
          entry.reasonTag.toLowerCase().includes(q) ||
          entry.reasonDetail.toLowerCase().includes(q) ||
          `tuần ${entry.weekNumber}`.includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [allEntries, typeFilter, memberFilter, weekFilter, searchQuery]);

  // Group filtered entries by week (newest week first) so each week renders as a distinct visual card
  const groupedWeekSections = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        weekNumber: number;
        year: number;
        dateLabel: string;
        rangeLabel: string;
        entries: BonusMinusEntry[];
        weekBonusK: number;
        weekMinusK: number;
        bonusCount: number;
        minusCount: number;
      }
    >();

    filteredEntries.forEach((entry) => {
      const key = `${entry.year}-W${entry.weekNumber}`;
      let group = map.get(key);
      if (!group) {
        const range = getWeekDateRangeStr(entry.weekNumber, entry.year);
        group = {
          key,
          weekNumber: entry.weekNumber,
          year: entry.year,
          dateLabel: entry.dateLabel,
          rangeLabel: `${range.startDate} – ${range.endDate}`,
          entries: [],
          weekBonusK: 0,
          weekMinusK: 0,
          bonusCount: 0,
          minusCount: 0,
        };
        map.set(key, group);
      }
      group.entries.push(entry);
      if (entry.kind === 'BONUS') {
        group.weekBonusK += entry.amountK;
        group.bonusCount += 1;
      } else {
        group.weekMinusK += Math.abs(entry.amountK);
        group.minusCount += 1;
      }
    });

    return Array.from(map.values()).sort(
      (a, b) => b.year - a.year || b.weekNumber - a.weekNumber
    );
  }, [filteredEntries]);

  // Overall KPI metrics (reflecting current week filter if chosen, or all weeks)
  const kpiStats = useMemo(() => {
    const scopeEntries =
      weekFilter !== 'ALL'
        ? allEntries.filter((e) => String(e.weekNumber) === weekFilter)
        : allEntries;
    let totalBonusK = 0;
    let totalMinusK = 0;
    let bonusCount = 0;
    let minusCount = 0;
    scopeEntries.forEach((e) => {
      if (e.kind === 'BONUS') {
        totalBonusK += e.amountK;
        bonusCount += 1;
      } else {
        totalMinusK += Math.abs(e.amountK);
        minusCount += 1;
      }
    });
    return {
      totalBonusK,
      totalMinusK,
      netTotalK: totalBonusK - totalMinusK,
      bonusCount,
      minusCount,
    };
  }, [allEntries, weekFilter]);

  const memberDropdownOptions = useMemo(
    () => [
      { value: 'ALL', label: 'Tất cả thành viên' },
      ...memberSummaries.map((m) => ({
        value: m.account,
        label: `${m.userName} (@${m.account})`,
      })),
    ],
    [memberSummaries]
  );

  const weekDropdownOptions = useMemo(
    () => [
      { value: 'ALL', label: 'Tất cả các tuần' },
      ...uniqueArchives.map((a) => {
        const range = getWeekDateRangeStr(a.weekNumber, a.year || selectedYear);
        return {
          value: String(a.weekNumber),
          label: `Tuần ${a.weekNumber} (${range.startDate.slice(0, 5)}-${range.endDate.slice(0, 5)})`,
        };
      }),
    ],
    [uniqueArchives, selectedYear]
  );

  // Export filtered ledger to CSV (UTF-8 BOM for clean Vietnamese in Excel / Google Sheets)
  const handleExportCsv = () => {
    const headers = ['Member', 'Họ và tên', 'Tuần', 'Ngày chốt', 'Thưởng / Phạt (K)', 'Loại', 'Lý do'];
    const rows = filteredEntries.map((e) => [
      e.account,
      e.userName,
      `Tuần ${e.weekNumber}`,
      e.dateLabel,
      e.amountK > 0 ? `+${e.amountK}` : String(e.amountK),
      e.reasonTag,
      e.reasonDetail,
    ]);
    const escapeCell = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
    const csvContent =
      '\uFEFF' +
      [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `saho-bonus-minus${weekFilter !== 'ALL' ? `-tuan-${weekFilter}` : ''}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const selectedMemberSummary =
    memberFilter !== 'ALL'
      ? memberSummaries.find((m) => m.account.toLowerCase() === memberFilter.toLowerCase())
      : undefined;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Top Page Header (Figma Detail Back Link + Title + Export) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1890FF] hover:text-[#40A9FF] mb-1.5 transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Quay lại Thưởng &amp; Cảnh Báo</span>
          </button>

          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-bold text-[#1D202A] dark:text-slate-100 tracking-tight">
              Thống Kê Bonus &amp; Minus
            </h1>
            <SahoStatusTag variant="info" size="sm">
              {weekRangeMeta.count} tuần đã chốt
            </SahoStatusTag>
          </div>
          <p className="text-xs text-[#838899] dark:text-slate-400 mt-0.5">
            {weekRangeMeta.minWeek && weekRangeMeta.maxWeek
              ? `Tổng hợp lũy kế từ Tuần ${weekRangeMeta.minWeek} đến Tuần ${weekRangeMeta.maxWeek}`
              : 'Tổng hợp lũy kế thưởng phạt toàn hệ thống'}{' '}
            · Top 1: <strong className="text-[#0AB185]">+100K</strong> · Top 2:{' '}
            <strong className="text-[#0AB185]">+50K</strong> · Top 3:{' '}
            <strong className="text-[#0AB185]">+20K</strong> · Vi phạm báo cáo:{' '}
            <strong className="text-[#FF4D4F]">-{PENALTY_AMOUNT_K}K</strong>
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={filteredEntries.length === 0}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 h-[34px] px-3.5 bg-white dark:bg-slate-900 hover:bg-[#F8FAFB] dark:hover:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 hover:border-[#1890FF] text-xs font-medium text-[#1D202A] dark:text-slate-200 hover:text-[#1890FF] rounded-[8px] transition active:scale-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
            title="Xuất bảng chi tiết Bonus & Minus ra file CSV (mở được bằng Excel / Google Sheets)"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Xuất CSV</span>
          </button>
        </div>
      </div>

      {/* 4 Saho KPI Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-[#F0FAF6] dark:bg-emerald-950/30 border border-[#D4F0E5] dark:border-emerald-900/60 rounded-[12px] p-3.5 flex flex-col justify-between min-h-[100px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#49526A] dark:text-slate-300">
              Tổng Tiền Thưởng
            </span>
            <span className="w-7 h-7 rounded-full bg-[#0AB185] text-white flex items-center justify-center shrink-0">
              <Award className="w-3.5 h-3.5" />
            </span>
          </div>
          <div>
            <p className="text-[24px] font-bold text-[#0AB185] leading-tight font-mono tabular-nums">
              +{kpiStats.totalBonusK}K
            </p>
            <p className="text-[11px] text-[#838899] mt-0.5">{kpiStats.bonusCount} lượt thưởng Top 3</p>
          </div>
        </div>

        <div className="bg-[#FFF2F0] dark:bg-rose-950/30 border border-[#FFCCC7] dark:border-rose-900/60 rounded-[12px] p-3.5 flex flex-col justify-between min-h-[100px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#49526A] dark:text-slate-300">
              Tổng Tiền Phạt
            </span>
            <span className="w-7 h-7 rounded-full bg-[#FF4D4F] text-white flex items-center justify-center shrink-0">
              <AlertTriangle className="w-3.5 h-3.5" />
            </span>
          </div>
          <div>
            <p className="text-[24px] font-bold text-[#FF4D4F] leading-tight font-mono tabular-nums">
              -{kpiStats.totalMinusK}K
            </p>
            <p className="text-[11px] text-[#838899] mt-0.5">{kpiStats.minusCount} lượt vi phạm</p>
          </div>
        </div>

        <div className="bg-[#F0F7FF] dark:bg-sky-950/30 border border-[#D6E9FF] dark:border-sky-900/60 rounded-[12px] p-3.5 flex flex-col justify-between min-h-[100px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#49526A] dark:text-slate-300">
              Tổng Ròng (Net)
            </span>
            <span className="w-7 h-7 rounded-full bg-[#1890FF] text-white flex items-center justify-center shrink-0">
              <Wallet className="w-3.5 h-3.5" />
            </span>
          </div>
          <div>
            <p
              className={`text-[24px] font-bold leading-tight font-mono tabular-nums ${
                kpiStats.netTotalK > 0
                  ? 'text-[#1890FF] dark:text-sky-400'
                  : kpiStats.netTotalK < 0
                  ? 'text-[#FF4D4F]'
                  : 'text-[#1D202A] dark:text-white'
              }`}
            >
              {formatSignedK(kpiStats.netTotalK)}
            </p>
            <p className="text-[11px] text-[#838899] mt-0.5">
              {weekFilter !== 'ALL' ? `Riêng Tuần ${weekFilter}` : `Toàn bộ ${weekRangeMeta.count} tuần`}
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-3.5 flex flex-col justify-between min-h-[100px]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#49526A] dark:text-slate-300">
              Thành Viên Ghi Nhận
            </span>
            <span className="w-7 h-7 rounded-full bg-[#F3F4F7] dark:bg-slate-800 text-[#49526A] dark:text-slate-300 flex items-center justify-center shrink-0">
              <Users className="w-3.5 h-3.5" />
            </span>
          </div>
          <div>
            <p className="text-[24px] font-bold text-[#1D202A] dark:text-white leading-tight tabular-nums">
              {memberSummaries.length}
            </p>
            <p className="text-[11px] text-[#838899] mt-0.5 truncate">
              {memberSummaries[0]
                ? `Cao nhất: @${memberSummaries[0].account} (${formatSignedK(memberSummaries[0].netTotalK)})`
                : 'Chưa có dữ liệu'}
            </p>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 min-w-0">
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#838899] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm thành viên, tuần, lý do..."
              className="w-full h-[34px] bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] pl-8 pr-7 text-xs text-[#1D202A] dark:text-slate-100 placeholder:text-[#A2A6B4] focus:bg-white focus:outline-none focus:border-[#1890FF] focus:shadow-[0_0_0_3px_#E6F7FF] transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#A2A6B4] hover:text-[#1D202A] p-0.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Type Segmented Pill */}
          <div className="inline-flex items-center bg-[#F8FAFB] dark:bg-slate-800 border border-[#E8E9EF] dark:border-slate-700 rounded-[8px] p-0.5 text-xs w-fit">
            <button
              type="button"
              onClick={() => setTypeFilter('ALL')}
              className={`h-[26px] px-2.5 rounded-[6px] font-medium transition cursor-pointer ${
                typeFilter === 'ALL'
                  ? 'bg-[#1890FF] text-white'
                  : 'text-[#838899] hover:text-[#1D202A] dark:hover:text-slate-200'
              }`}
            >
              Tất cả
            </button>
            <button
              type="button"
              onClick={() => setTypeFilter('BONUS')}
              className={`h-[26px] px-2.5 rounded-[6px] font-medium transition cursor-pointer inline-flex items-center gap-1 ${
                typeFilter === 'BONUS'
                  ? 'bg-[#0AB185] text-white'
                  : 'text-[#838899] hover:text-[#0AB185]'
              }`}
            >
              <TrendingUp className="w-3 h-3" />
              <span>Thưởng (+)</span>
            </button>
            <button
              type="button"
              onClick={() => setTypeFilter('MINUS')}
              className={`h-[26px] px-2.5 rounded-[6px] font-medium transition cursor-pointer inline-flex items-center gap-1 ${
                typeFilter === 'MINUS'
                  ? 'bg-[#FF4D4F] text-white'
                  : 'text-[#838899] hover:text-[#FF4D4F]'
              }`}
            >
              <TrendingDown className="w-3 h-3" />
              <span>Phạt (-)</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Dropdown
            value={memberFilter}
            onChange={setMemberFilter}
            options={memberDropdownOptions}
            size="sm"
            buttonClassName="h-[34px] py-0 px-3 text-xs font-medium bg-white dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF]"
          />
          <Dropdown
            value={weekFilter}
            onChange={setWeekFilter}
            options={weekDropdownOptions}
            size="sm"
            buttonClassName="h-[34px] py-0 px-3 text-xs font-medium bg-white dark:bg-slate-800 border-[#E8E9EF] dark:border-slate-700 text-[#1D202A] dark:text-slate-200 hover:border-[#1890FF]"
          />
        </div>
      </div>

      {/* Main 12-Col Split: Weekly Separated Ledger Left (8 cols) + Member Cumulative Totals Right (4 cols) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT: Detailed Bonus/Minus Ledger Separated by Week Cards */}
        <div className="xl:col-span-8 space-y-3.5">
          {/* Section Header Strip */}
          <div className="flex items-center justify-between gap-2 flex-wrap px-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[15px] font-bold text-[#1D202A] dark:text-slate-100 tracking-tight">
                Lịch Sử Chi Tiết Thưởng / Phạt
              </h2>
              <span className="text-[11px] font-medium text-[#838899] bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 px-2 py-0.5 rounded-full tabular-nums">
                {groupedWeekSections.length} tuần · {filteredEntries.length} bản ghi
              </span>
              {selectedMemberSummary && (
                <button
                  type="button"
                  onClick={() => setMemberFilter('ALL')}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#E6F7FF] text-[#1890FF] border border-[#BAE7FF] cursor-pointer hover:bg-[#BAE7FF]/60 transition"
                  title="Bấm để bỏ lọc thành viên này"
                >
                  <span>@{selectedMemberSummary.account}</span>
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <span className="text-[11px] text-[#A2A6B4]">Đơn vị: nghìn VNĐ (K)</span>
          </div>

          {groupedWeekSections.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] py-12 px-4 text-center text-xs text-[#A2A6B4] shadow-[0_1px_2px_rgba(29,32,42,0.03)]">
              Chưa có bản ghi thưởng / phạt nào phù hợp với bộ lọc hiện tại.
            </div>
          ) : (
            <div className="space-y-4">
              {groupedWeekSections.map((section) => (
                <div
                  key={section.key}
                  className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] overflow-hidden shadow-[0_1px_3px_rgba(29,32,42,0.04)]"
                >
                  {/* Distinct Week Card Header */}
                  <div className="px-4 py-2.5 bg-[#F8FAFB] dark:bg-slate-800/75 border-b border-[#E8E9EF] dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[6px] bg-[#E6F7FF] dark:bg-sky-950/70 text-[#1890FF] dark:text-sky-300 border border-[#BAE7FF] dark:border-sky-800/70 text-xs font-bold">
                        Tuần {section.weekNumber}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#6B7280] dark:text-slate-400 font-mono">
                        <Calendar className="w-3 h-3 text-[#A2A6B4]" />
                        <span>{section.rangeLabel}</span>
                      </span>
                      <span className="text-[11px] text-[#A2A6B4] hidden sm:inline">
                        · {section.entries.length} mục
                      </span>
                    </div>

                    {/* Per-Week Quick Bonus / Minus Totals */}
                    <div className="flex items-center gap-1.5 flex-wrap text-[11px] font-mono font-semibold tabular-nums">
                      {section.weekBonusK > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F0FAF6] dark:bg-emerald-950/50 text-[#0AB185] border border-[#D4F0E5] dark:border-emerald-900/60">
                          <TrendingUp className="w-3 h-3" />
                          <span>+{section.weekBonusK}K</span>
                        </span>
                      )}
                      {section.weekMinusK > 0 && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FFF2F0] dark:bg-rose-950/50 text-[#FF4D4F] border border-[#FFCCC7] dark:border-rose-900/60">
                          <TrendingDown className="w-3 h-3" />
                          <span>-{section.weekMinusK}K</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Desktop Week Table */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-left text-[13px] border-collapse">
                      <thead>
                        <tr className="h-[34px] bg-white dark:bg-slate-900 text-[#A2A6B4] dark:text-slate-500 text-[10.5px] font-semibold uppercase tracking-wider border-b border-[#E8E9EF]/80 dark:border-slate-800">
                          <th className="py-2 px-4 w-[240px]">Thành viên</th>
                          <th className="py-2 px-3 w-[120px] text-right whitespace-nowrap">
                            Thưởng / Phạt
                          </th>
                          <th className="py-2 px-4">Lý do</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E8E9EF]/70 dark:divide-slate-800/80">
                        {section.entries.map((entry, rowIdx) => {
                          const userObj = users.find(
                            (u) => u.account.toLowerCase() === entry.account.toLowerCase()
                          );
                          const isBonus = entry.kind === 'BONUS';
                          const prevEntry = rowIdx > 0 ? section.entries[rowIdx - 1] : null;
                          const isFirstMinusAfterBonus =
                            !isBonus && prevEntry && prevEntry.kind === 'BONUS';

                          return (
                            <tr
                              key={entry.id}
                              className={`transition-colors ${
                                isFirstMinusAfterBonus
                                  ? 'border-t-2 border-t-[#FFE4E1] dark:border-t-rose-900/60'
                                  : ''
                              } ${
                                isBonus
                                  ? 'hover:bg-[#F8FAFB] dark:hover:bg-slate-800/40'
                                  : 'bg-[#FFF2F0]/30 dark:bg-rose-950/15 hover:bg-[#FFF2F0]/55 dark:hover:bg-rose-950/25'
                              }`}
                            >
                              <td className="py-2.5 px-4">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMemberFilter(
                                      memberFilter.toLowerCase() === entry.account.toLowerCase()
                                        ? 'ALL'
                                        : entry.account
                                    )
                                  }
                                  className="flex items-center gap-2.5 text-left group cursor-pointer"
                                  title="Bấm để lọc theo thành viên này"
                                >
                                  <UserAvatar
                                    user={userObj}
                                    account={entry.account}
                                    name={entry.userName}
                                    role={entry.role}
                                    size="xs"
                                    shape="circle"
                                  />
                                  <div className="min-w-0">
                                    <span className="font-semibold text-[#1D202A] dark:text-slate-100 group-hover:text-[#1890FF] block text-xs truncate">
                                      {entry.userName}
                                    </span>
                                    <span className="text-[10.5px] font-mono text-[#A2A6B4] block truncate">
                                      @{entry.account}
                                    </span>
                                  </div>
                                </button>
                              </td>

                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <span
                                  className={`font-mono font-bold text-[13px] tabular-nums ${
                                    isBonus ? 'text-[#0AB185]' : 'text-[#FF4D4F]'
                                  }`}
                                >
                                  {formatSignedK(entry.amountK)}
                                </span>
                              </td>

                              <td className="py-2.5 px-4">
                                <div className="flex items-center gap-2 flex-wrap">
                                  {isBonus ? (
                                    <SahoStatusTag variant="success" size="sm">
                                      <Award className="w-3 h-3" />
                                      <span>{entry.reasonTag}</span>
                                    </SahoStatusTag>
                                  ) : entry.reasonTag.includes('Chưa báo cáo') ? (
                                    <SahoStatusTag variant="danger" showDot size="sm">
                                      {entry.reasonTag}
                                    </SahoStatusTag>
                                  ) : (
                                    <SahoStatusTag variant="warning" showDot size="sm">
                                      <Clock className="w-3 h-3" />
                                      <span>{entry.reasonTag}</span>
                                    </SahoStatusTag>
                                  )}
                                  <span className="text-xs text-[#838899] dark:text-slate-400">
                                    {entry.reasonDetail}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Week Items */}
                  <div className="md:hidden divide-y divide-[#E8E9EF]/80 dark:divide-slate-800">
                    {section.entries.map((entry) => {
                      const userObj = users.find(
                        (u) => u.account.toLowerCase() === entry.account.toLowerCase()
                      );
                      const isBonus = entry.kind === 'BONUS';
                      return (
                        <div
                          key={`mob-${entry.id}`}
                          className={`p-3 space-y-1.5 ${
                            !isBonus ? 'bg-[#FFF2F0]/35 dark:bg-rose-950/15' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <UserAvatar
                                user={userObj}
                                account={entry.account}
                                name={entry.userName}
                                role={entry.role}
                                size="xs"
                                shape="circle"
                              />
                              <div className="min-w-0">
                                <span className="font-semibold text-xs text-[#1D202A] dark:text-slate-100 block truncate">
                                  {entry.userName}
                                </span>
                                <span className="text-[10px] font-mono text-[#A2A6B4]">
                                  @{entry.account}
                                </span>
                              </div>
                            </div>
                            <span
                              className={`font-mono font-bold text-sm tabular-nums shrink-0 ${
                                isBonus ? 'text-[#0AB185]' : 'text-[#FF4D4F]'
                              }`}
                            >
                              {formatSignedK(entry.amountK)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                            <SahoStatusTag
                              variant={
                                isBonus
                                  ? 'success'
                                  : entry.reasonTag.includes('Chưa báo cáo')
                                  ? 'danger'
                                  : 'warning'
                              }
                              size="sm"
                            >
                              {entry.reasonTag}
                            </SahoStatusTag>
                            <span className="text-[11px] text-[#838899]">{entry.reasonDetail}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* RIGHT: Cumulative Totals by Member (Sheet SUMIF Cols G–H) */}
        <div className="xl:col-span-4 bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[12px] overflow-hidden shadow-[0_1px_2px_rgba(29,32,42,0.03)] xl:sticky xl:top-[72px]">
          <div className="px-4 py-3 border-b border-[#E8E9EF] dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-bold text-[#1D202A] dark:text-slate-100">
                Tổng Kết Thành Viên
              </h2>
              <p className="text-[11px] text-[#838899]">
                Bấm vào thành viên để lọc bảng chi tiết
              </p>
            </div>
            <span className="text-[11px] font-semibold text-[#1890FF] bg-[#E6F7FF] dark:bg-sky-950/60 px-2 py-0.5 rounded-full">
              Total
            </span>
          </div>

          {memberSummaries.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#A2A6B4]">
              Chưa có dữ liệu tổng kết.
            </div>
          ) : (
            <>
              <div className="divide-y divide-[#E8E9EF]/70 dark:divide-slate-800 max-h-[560px] overflow-y-auto custom-scrollbar">
                {memberSummaries.map((m, idx) => {
                  const isSelected =
                    memberFilter !== 'ALL' &&
                    memberFilter.toLowerCase() === m.account.toLowerCase();
                  const userObj = users.find(
                    (u) => u.account.toLowerCase() === m.account.toLowerCase()
                  );
                  return (
                    <button
                      key={m.account}
                      type="button"
                      onClick={() =>
                        setMemberFilter(isSelected ? 'ALL' : m.account)
                      }
                      className={`w-full px-4 py-2.5 flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[#E6F7FF]/80 dark:bg-sky-950/50'
                          : 'hover:bg-[#F8FAFB] dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="font-mono text-[11px] font-semibold text-[#A2A6B4] w-5 text-center shrink-0 tabular-nums">
                          {idx + 1}
                        </span>
                        <UserAvatar
                          user={userObj}
                          account={m.account}
                          name={m.userName}
                          role={m.role}
                          size="xs"
                          shape="circle"
                        />
                        <div className="min-w-0">
                          <span
                            className={`text-xs font-semibold block truncate ${
                              isSelected
                                ? 'text-[#1890FF]'
                                : 'text-[#1D202A] dark:text-slate-100'
                            }`}
                          >
                            {m.userName}
                          </span>
                          <div className="flex items-center gap-1.5 text-[10px] font-mono text-[#838899]">
                            <span>@{m.account}</span>
                            {m.totalBonusK > 0 && (
                              <span className="text-[#0AB185]">+{m.totalBonusK}K</span>
                            )}
                            {m.totalMinusK > 0 && (
                              <span className="text-[#FF4D4F]">-{m.totalMinusK}K</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <span
                        className={`font-mono font-bold text-[13px] tabular-nums shrink-0 px-2 py-0.5 rounded-[6px] ${
                          m.netTotalK > 0
                            ? 'text-[#0AB185] bg-[rgba(10,177,133,0.10)]'
                            : m.netTotalK < 0
                            ? 'text-[#FF4D4F] bg-[rgba(255,77,79,0.10)]'
                            : 'text-[#838899] bg-[#F3F4F7] dark:bg-slate-800'
                        }`}
                      >
                        {formatSignedK(m.netTotalK)}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Footer Grand Total */}
              <div className="px-4 py-3 bg-[#F8FAFB] dark:bg-slate-800/60 border-t border-[#E8E9EF] dark:border-slate-800 flex items-center justify-between text-xs">
                <span className="font-semibold text-[#49526A] dark:text-slate-300">
                  Tổng cộng ({memberSummaries.length} thành viên)
                </span>
                <span
                  className={`font-mono font-bold text-sm tabular-nums ${
                    kpiStats.netTotalK > 0
                      ? 'text-[#1890FF]'
                      : kpiStats.netTotalK < 0
                      ? 'text-[#FF4D4F]'
                      : 'text-[#1D202A] dark:text-white'
                  }`}
                >
                  {formatSignedK(
                    memberSummaries.reduce((acc, m) => acc + m.netTotalK, 0)
                  )}
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

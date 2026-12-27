'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../context/AppContext';
import { sahoToast } from './common/SahoToast';
import type {
  LakehouseAnalyticsResult,
  LakehouseStatusResult,
  LakehouseSyncResult,
} from '../lib/bigqueryLakehouse';
import {
  Database,
  RefreshCw,
  BarChart3,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HardDrive,
  TrendingUp,
  Users,
  Ticket,
  Video,
  Loader2,
  Network,
} from 'lucide-react';

interface LakehouseDashboardViewProps {
  canViewArchitecture?: boolean;
  onOpenArchitecture?: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDateTimeVi(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export const LakehouseDashboardView: React.FC<LakehouseDashboardViewProps> = ({
  canViewArchitecture = false,
  onOpenArchitecture,
}) => {
  const { currentUser } = useApp();
  const [status, setStatus] = useState<LakehouseStatusResult | null>(null);
  const [analytics, setAnalytics] = useState<LakehouseAnalyticsResult | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hoveredWeekKey, setHoveredWeekKey] = useState<string | null>(null);

  const loadAll = useCallback(async (showSpinner = true) => {
    if (showSpinner) setIsLoading(true);
    setErrorMsg(null);
    try {
      const [statusRes, analyticsRes] = await Promise.all([
        fetch('/api/lakehouse/status', { cache: 'no-store' }),
        fetch('/api/lakehouse/analytics', { cache: 'no-store' }),
      ]);
      const statusJson = (await statusRes.json().catch(() => null)) as LakehouseStatusResult | null;
      if (statusJson) setStatus(statusJson);

      if (analyticsRes.ok) {
        const analyticsJson = (await analyticsRes.json()) as LakehouseAnalyticsResult;
        setAnalytics(analyticsJson);
      } else {
        const errJson = await analyticsRes.json().catch(() => ({}));
        setAnalytics(null);
        if (errJson?.error) setErrorMsg(String(errJson.error));
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể tải dữ liệu.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll(true);
  }, [loadAll]);

  const handleSyncNow = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      const res = await fetch('/api/lakehouse/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dbRootNode: 'gmm-task',
          requestedByAccount: currentUser?.account || '',
        }),
      });
      const json = (await res.json().catch(() => ({}))) as Partial<LakehouseSyncResult> & {
        error?: string;
      };
      if (!res.ok || !json.ok) {
        sahoToast.error('Đồng bộ thất bại', json.error || 'Lỗi cấu hình BigQuery.');
        return;
      }
      const totalRows = (json.tables || []).reduce((sum, t) => sum + (t.rowCount || 0), 0);
      sahoToast.success(
        'Đồng bộ thành công',
        `${totalRows.toLocaleString('vi-VN')} dòng · ${json.tables?.length || 6} bảng · ${((json.durationMs || 0) / 1000).toFixed(1)}s`
      );
      await loadAll(false);
    } catch (err: any) {
      sahoToast.error('Đồng bộ thất bại', err?.message || 'Lỗi kết nối API.');
    } finally {
      setIsSyncing(false);
    }
  };

  const totalRows = useMemo(
    () => (status?.tables || []).reduce((sum, t) => sum + (t.numRows || 0), 0),
    [status]
  );

  const totalStoredBytes = useMemo(
    () => (status?.tables || []).reduce((sum, t) => sum + (t.numBytes || 0), 0),
    [status]
  );

  const latestWeek = analytics?.weeklyEffortTrend?.[0] ?? null;

  const weeklyChartData = useMemo(() => {
    const raw = analytics?.weeklyEffortTrend || [];
    return [...raw].slice(0, 16).reverse();
  }, [analytics]);

  const maxWeeklyEffort = useMemo(
    () => Math.max(10, ...weeklyChartData.map((w) => Number(w.total_effort) || 0)),
    [weeklyChartData]
  );

  // Sort teams by actual effort descending (fallback estimated) so core teams appear first
  const sortedRoleEffort = useMemo(() => {
    const rows = [...(analytics?.estimateVsActualByRole || [])];
    rows.sort(
      (a, b) =>
        (Number(b.total_actual) || 0) - (Number(a.total_actual) || 0) ||
        (Number(b.total_estimated) || 0) - (Number(a.total_estimated) || 0)
    );
    return rows;
  }, [analytics]);

  const totalTasksCount = useMemo(
    () => sortedRoleEffort.reduce((sum, r) => sum + (Number(r.task_count) || 0), 0),
    [sortedRoleEffort]
  );

  const totalOverrunTasks = useMemo(
    () => sortedRoleEffort.reduce((sum, r) => sum + (Number(r.overrun_tasks) || 0), 0),
    [sortedRoleEffort]
  );

  const maxRoleEffort = useMemo(
    () =>
      Math.max(
        10,
        ...sortedRoleEffort.map((r) =>
          Math.max(Number(r.total_estimated) || 0, Number(r.total_actual) || 0)
        )
      ),
    [sortedRoleEffort]
  );

  const bigQueryStudioUrl = `https://console.cloud.google.com/bigquery?project=${encodeURIComponent(
    status?.projectId || 'docugen-676bf'
  )}`;

  const lastSyncedAt = useMemo(() => {
    const times = (status?.tables || [])
      .map((t) => (t.lastModifiedTime ? new Date(t.lastModifiedTime).getTime() : 0))
      .filter((t) => t > 0);
    if (times.length === 0) return null;
    return new Date(Math.max(...times)).toISOString();
  }, [status]);

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-[10px] bg-gradient-to-br from-[#1890FF] to-[#096DD9] text-white flex items-center justify-center shadow-xs shrink-0">
            <BarChart3 className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-[18px] sm:text-[20px] font-bold text-[#1D202A] dark:text-slate-100 tracking-tight leading-tight">
              Phân Tích Lakehouse
            </h1>
            <p className="text-[12px] font-mono text-[#838899] dark:text-slate-400 truncate">
              {status?.projectId || 'docugen-676bf'}.{status?.datasetId || 'saho_lakehouse'} ·{' '}
              {status?.location || 'asia-southeast1'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {canViewArchitecture && onOpenArchitecture && (
            <button
              type="button"
              onClick={onOpenArchitecture}
              className="h-9 px-3 rounded-[9px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#722ED1] hover:text-[#722ED1] text-[#1D202A] dark:text-slate-200 text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Network className="w-4 h-4" />
              <span>Kiến trúc</span>
            </button>
          )}
          <a
            href={bigQueryStudioUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="h-9 px-3 rounded-[9px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#1890FF] hover:text-[#1890FF] text-[#1D202A] dark:text-slate-200 text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>BigQuery Studio</span>
          </a>
          <button
            type="button"
            onClick={() => void loadAll(true)}
            disabled={isLoading || isSyncing}
            className="h-9 px-3 rounded-[9px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#1890FF] hover:text-[#1890FF] text-[#1D202A] dark:text-slate-200 text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSyncNow()}
            disabled={isSyncing}
            className="h-9 px-3.5 rounded-[9px] bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 shadow-[0_2px_8px_rgba(24,144,255,0.28)] transition cursor-pointer active:scale-95 disabled:opacity-60"
          >
            {isSyncing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Database className="w-3.5 h-3.5" />
            )}
            <span>{isSyncing ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}</span>
          </button>
        </div>
      </div>

      {/* Error Banner */}
      {errorMsg && (
        <div className="px-4 py-3 rounded-[12px] bg-[#FFF7E6] dark:bg-amber-950/40 border border-[#FFD591] dark:border-amber-700/50 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-[12.5px] text-[#AD4E00] dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 text-[#FA8C16]" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void handleSyncNow()}
            disabled={isSyncing}
            className="h-7 px-3 rounded-[7px] bg-[#FA8C16] hover:bg-[#FFA940] text-white text-[12px] font-semibold cursor-pointer"
          >
            Đồng bộ
          </button>
        </div>
      )}

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 shadow-[0_1px_3px_rgba(29,32,42,0.03)]">
          <div className="flex items-center justify-between text-[12px] text-[#838899] dark:text-slate-400 font-medium">
            <span>Tổng bản ghi</span>
            <Database className="w-4 h-4 text-[#1890FF]" />
          </div>
          <div className="mt-2 text-[24px] font-bold text-[#1D202A] dark:text-slate-100 tabular-nums">
            {totalRows.toLocaleString('vi-VN')}
          </div>
          <div className="mt-1 flex items-center gap-1.5 text-[11.5px] text-[#838899] dark:text-slate-400">
            <span
              className={`inline-flex items-center gap-1 font-semibold ${
                status?.connected ? 'text-[#0AB185]' : 'text-[#FA8C16]'
              }`}
            >
              {status?.connected ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5" />
              )}
              {status?.connected ? 'Đã kết nối' : 'Chưa kết nối'}
            </span>
            <span>· {formatBytes(totalStoredBytes)}</span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 shadow-[0_1px_3px_rgba(29,32,42,0.03)]">
          <div className="flex items-center justify-between text-[12px] text-[#838899] dark:text-slate-400 font-medium">
            <span>{latestWeek ? `Tuần chốt gần nhất (W${latestWeek.week_number})` : 'Tuần chốt gần nhất'}</span>
            <TrendingUp className="w-4 h-4 text-[#0AB185]" />
          </div>
          <div className="mt-2 text-[24px] font-bold text-[#1D202A] dark:text-slate-100 tabular-nums">
            {latestWeek ? `${Number(latestWeek.total_effort).toFixed(1)}h` : '—'}
          </div>
          <div className="mt-1 text-[11.5px] text-[#838899] dark:text-slate-400 flex items-center gap-2">
            <span>{latestWeek ? `${latestWeek.active_members} TV` : '—'}</span>
            {latestWeek && (
              <>
                <span>· TB {Number(latestWeek.avg_effort_per_member).toFixed(1)}h</span>
                <span className={latestWeek.late_members > 0 ? 'text-[#FF4D4F] font-semibold' : ''}>
                  · {latestWeek.late_members} trễ
                </span>
              </>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 shadow-[0_1px_3px_rgba(29,32,42,0.03)]">
          <div className="flex items-center justify-between text-[12px] text-[#838899] dark:text-slate-400 font-medium">
            <span>Tổng Task</span>
            <Clock className="w-4 h-4 text-[#FA8C16]" />
          </div>
          <div className="mt-2 text-[24px] font-bold text-[#1D202A] dark:text-slate-100 tabular-nums">
            {totalTasksCount.toLocaleString('vi-VN')}
          </div>
          <div className="mt-1 text-[11.5px] text-[#838899] dark:text-slate-400">
            <span className={totalOverrunTasks > 0 ? 'text-[#D46B08] dark:text-amber-300 font-semibold' : ''}>
              {totalOverrunTasks} vượt estimate
            </span>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 shadow-[0_1px_3px_rgba(29,32,42,0.03)]">
          <div className="flex items-center justify-between text-[12px] text-[#838899] dark:text-slate-400 font-medium">
            <span>Dung lượng SQL quét</span>
            <HardDrive className="w-4 h-4 text-[#722ED1]" />
          </div>
          <div className="mt-2 text-[24px] font-bold text-[#1D202A] dark:text-slate-100 tabular-nums">
            {analytics
              ? analytics.totalBytesProcessed > 0
                ? formatBytes(analytics.totalBytesProcessed)
                : '0 B'
              : '—'}
          </div>
          <div className="mt-1 text-[11.5px] text-[#838899] dark:text-slate-400">
            {analytics && analytics.totalBytesProcessed === 0
              ? 'Kết quả từ cache BigQuery'
              : 'BigQuery Standard SQL'}
          </div>
        </div>
      </div>

      {/* Main Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Weekly Effort Chart */}
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 sm:p-5 flex flex-col gap-4 shadow-[0_1px_3px_rgba(29,32,42,0.03)]">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-[15px] font-bold text-[#1D202A] dark:text-slate-100">
                Effort &amp; Báo Cáo Trễ Theo Tuần
              </h2>
              <p className="text-[11.5px] font-mono text-[#838899] dark:text-slate-400">
                fact_weekly_awards · {weeklyChartData.length} tuần
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[#838899]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-[3px] bg-[#1890FF]" />
                Tổng giờ
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#FF4D4F]" />
                Có trễ hạn
              </span>
            </div>
          </div>

          {isLoading ? (
            <div className="h-[220px] flex items-center justify-center text-[13px] text-[#838899] gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#1890FF]" />
              <span>Đang tải...</span>
            </div>
          ) : weeklyChartData.length === 0 ? (
            <div className="h-[220px] flex items-center justify-center text-[13px] text-[#838899]">
              Chưa có dữ liệu.
            </div>
          ) : (
            <div className="overflow-x-auto pb-1">
              <div className="min-w-[440px] h-[230px] flex items-end gap-2 pt-8 pb-6 px-1 border-b border-[#E8E9EF] dark:border-slate-800 relative">
                {weeklyChartData.map((w) => {
                  const key = `${w.year}-W${w.week_number}`;
                  const pct = Math.max(4, Math.round((Number(w.total_effort) / maxWeeklyEffort) * 100));
                  const isHovered = hoveredWeekKey === key;
                  return (
                    <div
                      key={key}
                      onMouseEnter={() => setHoveredWeekKey(key)}
                      onMouseLeave={() => setHoveredWeekKey(null)}
                      className="flex-1 h-full flex flex-col justify-end items-center relative"
                    >
                      {isHovered && (
                        <div className="absolute -top-7 left-1/2 -translate-x-1/2 z-20 whitespace-nowrap px-2.5 py-1.5 rounded-[8px] bg-[#1D202A] dark:bg-slate-800 text-white text-[10.5px] shadow-lg border border-white/10 pointer-events-none">
                          <div className="font-bold">
                            W{w.week_number}/{w.year}
                          </div>
                          <div>
                            {Number(w.total_effort).toFixed(1)}h · TB{' '}
                            {Number(w.avg_effort_per_member).toFixed(1)}h
                          </div>
                          <div>
                            {w.active_members} TV ·{' '}
                            <span className={w.late_members > 0 ? 'text-[#FF7875] font-semibold' : 'text-[#5CDBD3]'}>
                              {w.late_members} trễ
                            </span>
                          </div>
                        </div>
                      )}
                      <div className="w-full max-w-[34px] flex-1 flex flex-col justify-end items-center">
                        <div className="flex items-center justify-center gap-0.5 mb-1">
                          <span className="text-[10px] font-mono text-[#838899] dark:text-slate-400 tabular-nums">
                            {Math.round(Number(w.total_effort))}
                          </span>
                          {w.late_members > 0 && (
                            <span
                              title={`${w.late_members} trễ`}
                              className="w-1.5 h-1.5 rounded-full bg-[#FF4D4F] shrink-0"
                            />
                          )}
                        </div>
                        <div
                          style={{ height: `${pct}%` }}
                          className={`w-full rounded-t-[6px] transition-all duration-200 ${
                            isHovered
                              ? 'bg-[#40A9FF] shadow-[0_0_12px_rgba(24,144,255,0.4)]'
                              : 'bg-gradient-to-t from-[#096DD9] to-[#40A9FF]'
                          }`}
                        />
                      </div>
                      <div className="mt-1.5 text-[10.5px] font-mono font-semibold text-[#5B6070] dark:text-slate-400">
                        W{w.week_number}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Estimate vs Actual by Role */}
        <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 sm:p-5 flex flex-col gap-3 shadow-[0_1px_3px_rgba(29,32,42,0.03)]">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-[15px] font-bold text-[#1D202A] dark:text-slate-100">
                Estimate vs Actual Theo Team
              </h2>
              <p className="text-[11.5px] font-mono text-[#838899] dark:text-slate-400">
                fact_tasks · Thực tế / Ước lượng
              </p>
            </div>
            <div className="flex items-center gap-2.5 text-[10.5px] text-[#838899]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-[3px] bg-[#CBD5E1] dark:bg-slate-600" />
                Est
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-[3px] bg-[#0AB185]" />
                Act
              </span>
            </div>
          </div>

          {isLoading ? (
            <div className="h-[220px] flex items-center justify-center text-[13px] text-[#838899] gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#0AB185]" />
              <span>Đang tải...</span>
            </div>
          ) : sortedRoleEffort.length === 0 ? (
            <div className="h-[220px] flex items-center justify-center text-[13px] text-[#838899]">
              Chưa có dữ liệu.
            </div>
          ) : (
            <div className="space-y-3 max-h-[260px] overflow-y-auto pr-1">
              {sortedRoleEffort.map((r) => {
                const estPct = Math.min(100, Math.round((Number(r.total_estimated) / maxRoleEffort) * 100));
                const actPct = Math.min(100, Math.round((Number(r.total_actual) / maxRoleEffort) * 100));
                return (
                  <div key={r.role} className="space-y-1">
                    <div className="flex items-center justify-between text-[12px] gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-[#1D202A] dark:text-slate-100 truncate">
                          {r.role}
                        </span>
                        <span className="text-[10.5px] text-[#838899] shrink-0">
                          {r.task_count} task · {Number(r.avg_completion_pct).toFixed(0)}%
                        </span>
                        {r.overrun_tasks > 0 && (
                          <span className="px-1.5 py-0.2 rounded bg-[rgba(255,77,79,0.12)] text-[#FF4D4F] text-[10px] font-semibold shrink-0">
                            {r.overrun_tasks} vượt
                          </span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-[#5B6070] dark:text-slate-300 tabular-nums shrink-0">
                        {Number(r.total_actual).toFixed(1)}h / {Number(r.total_estimated).toFixed(1)}h
                      </span>
                    </div>
                    <div className="space-y-1">
                      <div className="w-full h-2 rounded-full bg-[#F3F4F7] dark:bg-slate-800 overflow-hidden">
                        <div
                          style={{ width: `${Math.max(2, estPct)}%` }}
                          className="h-full rounded-full bg-[#CBD5E1] dark:bg-slate-600 transition-all duration-300"
                        />
                      </div>
                      <div className="w-full h-2 rounded-full bg-[#F3F4F7] dark:bg-slate-800 overflow-hidden">
                        <div
                          style={{ width: `${Math.max(2, actPct)}%` }}
                          className="h-full rounded-full bg-[#0AB185] transition-all duration-300"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Ticket Flow & Meeting Load */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 sm:p-5 space-y-3 shadow-[0_1px_3px_rgba(29,32,42,0.03)]">
          <div className="flex items-center gap-2">
            <Ticket className="w-4 h-4 text-[#FA8C16]" />
            <h2 className="text-[15px] font-bold text-[#1D202A] dark:text-slate-100">
              Ticket Chéo
            </h2>
            <span className="text-[11px] font-mono text-[#838899]">fact_tickets</span>
          </div>
          {(analytics?.crossRoleTicketFlow || []).length === 0 ? (
            <p className="text-[12.5px] text-[#838899]">Chưa có dữ liệu.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider text-[#838899] border-b border-[#E8E9EF] dark:border-slate-800">
                    <th className="py-2 pr-2">Luồng</th>
                    <th className="py-2 px-2 text-right">Ticket</th>
                    <th className="py-2 px-2 text-right">Đã xong</th>
                    <th className="py-2 pl-2 text-right">TB xử lý</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F7] dark:divide-slate-800/70">
                  {(analytics?.crossRoleTicketFlow || []).map((row) => (
                    <tr key={`${row.from_role}->${row.to_role}`}>
                      <td className="py-2 pr-2 font-semibold text-[#1D202A] dark:text-slate-200">
                        {row.from_role} <span className="text-[#838899] font-normal">→</span> {row.to_role}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums">
                        {row.ticket_count}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-[#0AB185]">
                        {row.resolved_count}
                      </td>
                      <td className="py-2 pl-2 text-right font-mono tabular-nums text-[#838899]">
                        {row.avg_resolution_hours !== null ? `${row.avg_resolution_hours}h` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 sm:p-5 space-y-3 shadow-[0_1px_3px_rgba(29,32,42,0.03)]">
          <div className="flex items-center gap-2">
            <Video className="w-4 h-4 text-[#722ED1]" />
            <h2 className="text-[15px] font-bold text-[#1D202A] dark:text-slate-100">
              Biên Bản Họp
            </h2>
            <span className="text-[11px] font-mono text-[#838899]">fact_meeting_summaries</span>
          </div>
          {(analytics?.meetingLoadByRole || []).length === 0 ? (
            <p className="text-[12.5px] text-[#838899]">Chưa có dữ liệu.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider text-[#838899] border-b border-[#E8E9EF] dark:border-slate-800">
                    <th className="py-2 pr-2">Nhóm</th>
                    <th className="py-2 px-2 text-right">Cuộc họp</th>
                    <th className="py-2 px-2 text-right">Tổng giờ</th>
                    <th className="py-2 pl-2 text-right">Action items</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F7] dark:divide-slate-800/70">
                  {(analytics?.meetingLoadByRole || []).map((row) => (
                    <tr key={row.group_key}>
                      <td className="py-2 pr-2 font-semibold text-[#1D202A] dark:text-slate-200">
                        {row.group_key}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums">
                        {row.meeting_count}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums text-[#1890FF]">
                        {Number(row.total_duration_hours).toFixed(2)}h
                      </td>
                      <td className="py-2 pl-2 text-right font-mono tabular-nums text-[#722ED1]">
                        {row.total_action_items}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* 6 BigQuery Tables */}
      <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 sm:p-5 space-y-3 shadow-[0_1px_3px_rgba(29,32,42,0.03)]">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#1890FF]" />
            <h2 className="text-[15px] font-bold text-[#1D202A] dark:text-slate-100">
              Bảng BigQuery
            </h2>
          </div>
          <span className="text-[11.5px] font-mono text-[#838899]">
            Sync cuối: {formatDateTimeVi(lastSyncedAt)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-wider text-[#838899] border-b border-[#E8E9EF] dark:border-slate-800">
                <th className="py-2 pr-3">Bảng</th>
                <th className="py-2 px-2">Trạng thái</th>
                <th className="py-2 px-2 text-right">Dòng</th>
                <th className="py-2 px-2 text-right">Dung lượng</th>
                <th className="py-2 pl-2 text-right">Cập nhật</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F3F4F7] dark:divide-slate-800/70">
              {(status?.tables || []).map((t) => (
                <tr key={t.name}>
                  <td className="py-2.5 pr-3 font-mono font-semibold text-[#1D202A] dark:text-slate-200">
                    {t.name}
                  </td>
                  <td className="py-2.5 px-2">
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        t.exists
                          ? 'bg-[rgba(10,177,133,0.12)] text-[#0AB185]'
                          : 'bg-[#F3F4F7] dark:bg-slate-800 text-[#838899]'
                      }`}
                    >
                      {t.exists ? 'OK' : 'Chưa tạo'}
                    </span>
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-[#1D202A] dark:text-slate-200">
                    {t.numRows.toLocaleString('vi-VN')}
                  </td>
                  <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#838899]">
                    {formatBytes(t.numBytes)}
                  </td>
                  <td className="py-2.5 pl-2 text-right text-[#838899] whitespace-nowrap">
                    {formatDateTimeVi(t.lastModifiedTime)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

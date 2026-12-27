'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { LakehouseStatusResult } from '../lib/bigqueryLakehouse';
import {
  Network,
  Play,
  Pause,
  BarChart3,
  Database,
  Layers,
  ShieldCheck,
  FileCode2,
  Lock,
} from 'lucide-react';

type FlowFilter = 'all' | 'hot' | 'etl' | 'query';
type ArchVersion = 'with_lakehouse' | 'legacy';

interface NodeMeta {
  id: string;
  title: string;
  group: string;
  description: string;
  notes?: string[];
  fields?: string[];
  files: string[];
  tableName?: string;
}

interface LakehouseArchitectureViewProps {
  canViewDashboard?: boolean;
  onOpenDashboard?: () => void;
}

const NODE_META: Record<string, NodeMeta> = {
  saho_app: {
    id: 'saho_app',
    title: 'Saho Task App',
    group: 'Nguồn dữ liệu',
    description: 'Work Schedule, Kanban, Milestones, Request Ticket, Bảng Vinh Danh, Chốt tuần.',
    files: ['components/MainAppClient.tsx', 'context/AppContext.tsx'],
  },
  meetings_app: {
    id: 'meetings_app',
    title: 'Phòng Họp & Whiteboard',
    group: 'Nguồn dữ liệu',
    description: 'Họp thoại/video qua Cloudflare SFU, bảng vẽ cộng tác, ghi âm và tóm tắt biên bản AI.',
    files: ['context/MeetingContext.tsx', 'components/MeetingWhiteboard.tsx', 'app/api/meetings/summarize/route.ts'],
  },
  firebase_rtdb: {
    id: 'firebase_rtdb',
    title: 'Firebase RTDB',
    group: 'Nguồn dữ liệu gốc',
    description: 'Database real-time chính thức tại asia-southeast1. Tách 2 node: /gmm-task và /saho-meetings.',
    files: ['lib/firebase.ts'],
  },
  sync_api: {
    id: 'sync_api',
    title: 'Sync API',
    group: 'Thu thập & Xử lý',
    description: 'POST /api/lakehouse/sync — đọc REST song song (Promise.all) 6 node từ Firebase RTDB ở chế độ chỉ đọc.',
    notes: [
      '1. /<dbRoot>/users → dim_users (thành viên, bỏ PII)',
      '2. /<dbRoot>/milestones → dim_milestones (cột mốc dự án)',
      '3. /<dbRoot>/tasks → fact_tasks (toàn bộ task & subtask)',
      '4. /<dbRoot>/weeklyArchives → fact_weekly_awards (snapshot chốt tuần & thưởng/phạt)',
      '5. /<dbRoot>/tickets → fact_tickets (request phối hợp chéo giữa các team)',
      '6. /<meetingsRoot>/summaries → fact_meeting_summaries (biên bản họp & action items)',
      'Mặc định prod: dbRoot = gmm-task, meetingsRoot = saho-meetings (môi trường test: gmm-task-test, saho-meetings-test).',
    ],
    files: ['app/api/lakehouse/sync/route.ts', 'lib/bigqueryLakehouse.ts'],
  },
  pii_filter: {
    id: 'pii_filter',
    title: 'Chuẩn hóa & Lọc PII',
    group: 'Thu thập & Xử lý',
    description: 'Loại bỏ toàn bộ thông tin định danh cá nhân (PII) và tính sẵn các cột dẫn xuất trước khi nạp vào BigQuery.',
    notes: [
      'Các trường bị loại bỏ tuyệt đối: password, tempPassword, cccd, bankAccount, phone, email.',
      'Giảm bề mặt rủi ro khi mở quyền SQL / BigQuery Studio / Looker Studio cho phân tích hoặc đẩy dữ liệu sang AI.',
      'Chuẩn hóa timestamp sang ISO-8601 và tính sẵn effort_variance (actual - estimated), resolution_hours.',
    ],
    files: ['lib/bigqueryLakehouse.ts'],
  },
  ndjson_loader: {
    id: 'ndjson_loader',
    title: 'NDJSON Batch Loader',
    group: 'Thu thập & Xử lý',
    description: 'Bộ nạp dữ liệu theo lô (Batch Load Job) từ bộ nhớ Node.js vào 6 bảng BigQuery bằng định dạng NDJSON.',
    notes: [
      'NDJSON (Newline-Delimited JSON): mỗi dòng là 1 JSON object độc lập, ngăn cách bởi ký tự xuống dòng (\\n), không bọc mảng [...]. BigQuery đọc stream từng dòng được mà không phải parse cả file lớn.',
      'Batch Load Job (table.createWriteStream): nạp cả lô miễn phí ($0 trên BigQuery), khác với Streaming Insert có tính phí theo MB và bị chặn trên gói BigQuery Sandbox.',
      'Chế độ WRITE_TRUNCATE: ghi đè toàn bộ bảng sau mỗi lần sync để chống trùng lặp bản ghi và tự động gia hạn lại mốc 60 ngày của BigQuery Sandbox.',
      'Cả 6 bảng được nạp song song với schema cố định (autodetect: false) để đảm bảo kiểu dữ liệu INT64 / FLOAT64 / BOOL / TIMESTAMP không bị lệch.',
    ],
    files: ['lib/bigqueryLakehouse.ts'],
  },
  iam_guard: {
    id: 'iam_guard',
    title: 'IAM & Auth',
    group: 'Xác thực & Phân quyền',
    description: 'Service Account (BigQuery Data Editor, BigQuery Job User), BIGQUERY_SYNC_SECRET và kiểm tra quyền lakehouse_dashboard.',
    files: ['app/api/lakehouse/sync/route.ts', 'lib/bigqueryLakehouse.ts'],
  },
  dim_users: {
    id: 'dim_users',
    title: 'dim_users',
    group: 'BigQuery · Dimension',
    description: 'Danh mục thành viên (đã lọc PII).',
    fields: ['user_id', 'account', 'name', 'role', 'specializations_json', 'status', 'is_disabled', 'total_effort', 'synced_at'],
    files: ['lib/bigqueryLakehouse.ts'],
    tableName: 'dim_users',
  },
  dim_milestones: {
    id: 'dim_milestones',
    title: 'dim_milestones',
    group: 'BigQuery · Dimension',
    description: 'Danh mục cột mốc dự án.',
    fields: ['milestone_id', 'title', 'module_code', 'role', 'status', 'deadline', 'target_date', 'order_index', 'synced_at'],
    files: ['lib/bigqueryLakehouse.ts'],
    tableName: 'dim_milestones',
  },
  fact_tasks: {
    id: 'fact_tasks',
    title: 'fact_tasks',
    group: 'BigQuery · Fact',
    description: 'Toàn bộ task & subtask kèm effort ước lượng, thực tế, chênh lệch và trạng thái.',
    fields: ['task_id', 'code', 'title', 'role', 'milestone_id', 'status', 'priority', 'assignee_account', 'estimated_effort', 'actual_effort', 'effort_variance', 'completion_pct', 'week_number', 'year', 'is_subtask', 'is_parent_task', 'is_submitted_late'],
    files: ['lib/bigqueryLakehouse.ts'],
    tableName: 'fact_tasks',
  },
  fact_weekly_awards: {
    id: 'fact_weekly_awards',
    title: 'fact_weekly_awards',
    group: 'BigQuery · Fact',
    description: 'Snapshot thưởng/phạt và tổng effort thành viên theo từng tuần đã chốt.',
    fields: ['archive_id', 'week_number', 'year', 'week_key', 'account', 'user_name', 'role', 'total_effort', 'submitted_count', 'total_tasks', 'is_top_effort', 'top_effort_rank', 'bonus_amount', 'is_late', 'penalty_type'],
    files: ['lib/bigqueryLakehouse.ts'],
    tableName: 'fact_weekly_awards',
  },
  fact_tickets: {
    id: 'fact_tickets',
    title: 'fact_tickets',
    group: 'BigQuery · Fact',
    description: 'Phiếu yêu cầu phối hợp giữa các team và thời gian xử lý.',
    fields: ['ticket_id', 'code', 'title', 'from_role', 'from_account', 'to_role', 'assigned_to', 'priority', 'status', 'created_at', 'resolved_at', 'resolution_hours', 'comments_count'],
    files: ['lib/bigqueryLakehouse.ts'],
    tableName: 'fact_tickets',
  },
  fact_meeting_summaries: {
    id: 'fact_meeting_summaries',
    title: 'fact_meeting_summaries',
    group: 'BigQuery · Fact',
    description: 'Biên bản họp, thời lượng, số người tham dự, quyết định và action items.',
    fields: ['summary_id', 'room_id', 'room_title', 'room_kind', 'role_code', 'schedule_date', 'duration_sec', 'participants_count', 'decisions_count', 'action_items_count', 'summary_text'],
    files: ['lib/bigqueryLakehouse.ts'],
    tableName: 'fact_meeting_summaries',
  },
  analytics_api: {
    id: 'analytics_api',
    title: 'Analytics API',
    group: 'Phục vụ',
    description: 'GET /api/lakehouse/analytics — chạy song song 4 câu Standard SQL trên BigQuery và trả về bytesProcessed.',
    files: ['app/api/lakehouse/analytics/route.ts', 'lib/bigqueryLakehouse.ts'],
  },
  bq_dashboard: {
    id: 'bq_dashboard',
    title: 'Dashboard Phân Tích',
    group: 'Phục vụ',
    description: 'Biểu đồ Effort tuần, Estimate vs Actual theo team, Ticket chéo, Biên bản họp và trạng thái 6 bảng.',
    files: ['components/LakehouseDashboardView.tsx'],
  },
  rbac_matrix: {
    id: 'rbac_matrix',
    title: 'Phân Quyền RBAC',
    group: 'Xác thực & Phân quyền',
    description: 'Quản lý quyền lakehouse_dashboard và lakehouse_architecture (mặc định chỉ Admin).',
    files: ['lib/permissionsHelper.ts', 'components/SystemPermissionsMatrixView.tsx'],
  },
  bq_studio: {
    id: 'bq_studio',
    title: 'BigQuery Studio',
    group: 'Phục vụ',
    description: 'Chạy SQL trực tiếp trên dataset docugen-676bf.saho_lakehouse hoặc kết nối Looker Studio.',
    files: ['Saho-Task/Features/BigQuery-Lakehouse-Setup.md'],
  },
  legacy_client_calc: {
    id: 'legacy_client_calc',
    title: 'AppContext (Client JS)',
    group: 'Kiến trúc cũ · Xử lý trên trình duyệt',
    description: 'Tải toàn bộ JSON tasks, weeklyArchives, tickets về RAM trình duyệt rồi filter/reduce bằng JavaScript.',
    files: ['context/AppContext.tsx', 'components/AwardLeaderboard.tsx', 'components/WorkHistoryView.tsx'],
  },
  legacy_rtdb_all: {
    id: 'legacy_rtdb_all',
    title: 'Firebase RTDB (Single Store)',
    group: 'Kiến trúc cũ · 1 kho duy nhất',
    description: 'Lưu chung cả dữ liệu nóng (Kanban, phòng họp) lẫn lịch sử nhiều tuần (weeklyArchives, activityLogs, summaries) trong cùng cây JSON.',
    files: ['lib/firebase.ts', 'context/AppContext.tsx'],
  },
  legacy_report_ui: {
    id: 'legacy_report_ui',
    title: 'Báo cáo & AI (Đọc JSON thô)',
    group: 'Kiến trúc cũ · Đầu ra',
    description: 'Xuất Word .docx, xem lịch sử từng tuần lẻ, gửi chuỗi JSON rút gọn sang Gemini AI. Không hỗ trợ SQL JOIN nhiều quý hay nối BI tool.',
    files: ['lib/docxExportHelper.ts', 'app/api/gemini/route.ts'],
  },
};

interface ConnectorDef {
  id: string;
  kind: 'hot' | 'etl' | 'query' | 'sec';
  d: string;
  color: string;
  dashed?: boolean;
  label?: { x: number; y: number; text: string };
  dur: number;
  reverse?: boolean;
}

// Exact pixel-matched orthogonal connectors for the 1160 × 540 stage
const CONNECTORS: ConnectorDef[] = [
  // HOT PATH (Green): Both Saho Task App & Phòng Họp sync real-time with Firebase RTDB
  {
    id: 'hot-app-rtdb',
    kind: 'hot',
    d: 'M 20 104 L 8 104 L 8 388 L 20 388',
    color: '#0AB185',
    dur: 2.4,
    reverse: true,
  },
  {
    id: 'hot-meet-rtdb',
    kind: 'hot',
    d: 'M 115 280 L 115 332',
    color: '#0AB185',
    label: { x: 115, y: 306, text: 'real-time' },
    dur: 1.6,
    reverse: true,
  },
  // ETL PATH (Amber)
  {
    id: 'etl-rtdb-sync',
    kind: 'etl',
    d: 'M 210 388 L 245 388 L 245 102 L 280 102',
    color: '#FA8C16',
    label: { x: 245, y: 244, text: 'REST GET' },
    dur: 2.8,
  },
  {
    id: 'etl-sync-pii',
    kind: 'etl',
    d: 'M 375 148 L 375 188',
    color: '#FA8C16',
    label: { x: 375, y: 168, text: '6 nodes' },
    dur: 1.4,
  },
  {
    id: 'etl-pii-loader',
    kind: 'etl',
    d: 'M 375 284 L 375 324',
    color: '#FA8C16',
    label: { x: 375, y: 304, text: 'NDJSON' },
    dur: 1.4,
  },
  {
    id: 'etl-loader-bq',
    kind: 'etl',
    d: 'M 470 370 L 540 370',
    color: '#FA8C16',
    label: { x: 505, y: 350, text: 'LOAD' },
    dur: 1.6,
  },
  // QUERY / SERVING PATH (Purple)
  {
    id: 'q-bq-api',
    kind: 'query',
    d: 'M 870 160 L 905 160 L 905 100 L 940 100',
    color: '#722ED1',
    label: { x: 905, y: 130, text: 'SQL' },
    dur: 2.0,
  },
  {
    id: 'q-api-dash',
    kind: 'query',
    d: 'M 1040 144 L 1040 180',
    color: '#722ED1',
    label: { x: 1040, y: 162, text: 'JSON' },
    dur: 1.4,
  },
  {
    id: 'q-bq-studio',
    kind: 'query',
    d: 'M 870 468 L 940 468',
    color: '#722ED1',
    label: { x: 905, y: 448, text: 'SQL' },
    dur: 1.8,
  },
  // SECURITY / RBAC (Red dashed)
  {
    id: 'sec-iam-loader',
    kind: 'sec',
    d: 'M 375 444 L 375 416',
    color: '#FF4D4F',
    dashed: true,
    dur: 2.0,
  },
  {
    id: 'sec-rbac-dash',
    kind: 'sec',
    d: 'M 1040 304 L 1040 268',
    color: '#FF4D4F',
    dashed: true,
    label: { x: 1040, y: 286, text: 'RBAC' },
    dur: 2.0,
  },
  {
    id: 'sec-iam-bq',
    kind: 'sec',
    d: 'M 470 480 L 540 480',
    color: '#FF4D4F',
    dashed: true,
    label: { x: 505, y: 462, text: 'IAM' },
    dur: 2.2,
  },
];

// Connectors for Legacy (Firebase-only) architecture on the same 1160 × 540 stage
const LEGACY_CONNECTORS: ConnectorDef[] = [
  {
    id: 'leg-app-rtdb',
    kind: 'hot',
    d: 'M 230 140 L 340 140 L 340 218 L 410 218',
    color: '#0AB185',
    label: { x: 325, y: 176, text: 'WebSocket' },
    dur: 2.0,
    reverse: true,
  },
  {
    id: 'leg-meet-rtdb',
    kind: 'hot',
    d: 'M 230 356 L 340 356 L 340 286 L 410 286',
    color: '#0AB185',
    label: { x: 325, y: 324, text: 'WebSocket' },
    dur: 2.1,
    reverse: true,
  },
  {
    id: 'leg-rtdb-client',
    kind: 'etl',
    d: 'M 690 250 L 790 250',
    color: '#FA8C16',
    label: { x: 740, y: 230, text: 'Full JSON' },
    dur: 1.8,
  },
  {
    id: 'leg-client-report',
    kind: 'query',
    d: 'M 940 310 L 940 370',
    color: '#722ED1',
    label: { x: 940, y: 340, text: 'JS filter' },
    dur: 1.5,
  },
];

const PROS_CONS = {
  pros: [
    'Tách tải phân tích khỏi Firebase RTDB: không kéo toàn bộ JSON lịch sử về trình duyệt khi thống kê nhiều tuần/quý.',
    'Hỗ trợ Standard SQL đầy đủ (JOIN, GROUP BY, WINDOW) và kết nối trực tiếp BigQuery Studio / Looker Studio.',
    'Lọc bỏ toàn bộ PII (password, CCCD, bank, SĐT, email) trước khi đưa vào lớp phân tích.',
    'Lưu trữ cột (columnar) tối ưu cho dữ liệu lịch sử dài hạn; dữ liệu gốc trên Firebase vẫn độc lập hoàn toàn.',
  ],
  cons: [
    'Dữ liệu báo cáo có độ trễ theo chu kỳ sync (không real-time từng giây như Firebase RTDB).',
    'Thêm bước vận hành: quản lý quyền IAM Service Account, biến BIGQUERY_SYNC_SECRET và lịch đồng bộ.',
    'Khi sửa schema bên Firebase (thêm trường mới cho Task/Ticket/Meeting) cần cập nhật mapper trong lib/bigqueryLakehouse.ts.',
    'BigQuery Sandbox tự xóa bảng sau 60 ngày nếu không sync lại hoặc chưa gắn Billing Account.',
  ],
};

export const LakehouseArchitectureView: React.FC<LakehouseArchitectureViewProps> = ({
  canViewDashboard = false,
  onOpenDashboard,
}) => {
  const [status, setStatus] = useState<LakehouseStatusResult | null>(null);
  const [archVersion, setArchVersion] = useState<ArchVersion>('with_lakehouse');
  const [selectedNodeId, setSelectedNodeId] = useState<string>('fact_tasks');
  const [flowFilter, setFlowFilter] = useState<FlowFilter>('all');
  const [isPlaying, setIsPlaying] = useState<boolean>(true);

  useEffect(() => {
    fetch('/api/lakehouse/status', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: LakehouseStatusResult) => setStatus(d))
      .catch(() => {});
  }, []);

  const tableRowsMap = useMemo(() => {
    const map: Record<string, number> = {};
    (status?.tables || []).forEach((t) => {
      map[t.name] = t.numRows;
    });
    return map;
  }, [status]);

  const isKindActive = (kind: 'hot' | 'etl' | 'query' | 'sec') => {
    if (flowFilter === 'all') return true;
    if (flowFilter === 'hot') return kind === 'hot';
    if (flowFilter === 'etl') return kind === 'etl' || kind === 'sec';
    return kind === 'query' || kind === 'sec';
  };

  const isNodeHighlighted = (kinds: Array<'hot' | 'etl' | 'query' | 'sec'>) => {
    if (flowFilter === 'all') return true;
    return kinds.some((k) => isKindActive(k));
  };

  const selected = NODE_META[selectedNodeId] || NODE_META.fact_tasks;

  const boxStyle = (
    id: string,
    activeKinds: Array<'hot' | 'etl' | 'query' | 'sec'>,
    accentBorder: string
  ) => {
    const isSel = selectedNodeId === id;
    const active = isNodeHighlighted(activeKinds);
    return `absolute z-10 rounded-[11px] px-3 py-2.5 text-left border transition-all duration-200 cursor-pointer ${
      active ? 'opacity-100' : 'opacity-30'
    } ${
      isSel
        ? `${accentBorder} bg-white dark:bg-[#252830] shadow-md ring-2 ring-offset-1 dark:ring-offset-[#17181A]`
        : 'border-[#D5DBE5] dark:border-[#343840] bg-white dark:bg-[#202124] hover:border-[#94A3B8]'
    }`;
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-[10px] bg-gradient-to-br from-[#722ED1] to-[#1890FF] text-white flex items-center justify-center shadow-xs shrink-0">
            <Network className="w-4.5 h-4.5" />
          </div>
          <div>
            <h1 className="text-[18px] sm:text-[20px] font-bold text-[#1D202A] dark:text-slate-100 tracking-tight leading-tight">
              Kiến Trúc Database &amp; Lakehouse
            </h1>
            <p className="text-[12px] font-mono text-[#838899] dark:text-slate-400">
              Firebase RTDB → Google BigQuery ({status?.projectId || 'docugen-676bf'}.
              {status?.datasetId || 'saho_lakehouse'})
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {canViewDashboard && onOpenDashboard && (
            <button
              type="button"
              onClick={onOpenDashboard}
              className="h-9 px-3 rounded-[9px] border border-[#E8E9EF] dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-[#1890FF] hover:text-[#1890FF] text-[#1D202A] dark:text-slate-200 text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <BarChart3 className="w-4 h-4" />
              <span>Dashboard</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsPlaying((v) => !v)}
            className={`h-9 px-3.5 rounded-[9px] text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
              isPlaying
                ? 'bg-[#1890FF] hover:bg-[#40A9FF] text-white'
                : 'bg-white dark:bg-slate-900 text-[#1D202A] dark:text-slate-200 border border-[#E8E9EF] dark:border-slate-700'
            }`}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? 'Tạm dừng' : 'Chạy luồng'}</span>
          </button>
        </div>
      </div>

      {/* Compact Legend & Filter Bar */}
      <div className="bg-white dark:bg-[#1B1B1C] border border-[#E8E9EF] dark:border-[#2E3033] rounded-[12px] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {/* Architecture Version Switch: Legacy vs + Lakehouse */}
          <div className="inline-flex items-center p-0.5 rounded-[9px] bg-[#F3F4F7] dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#3C4043]">
            <button
              type="button"
              onClick={() => {
                setArchVersion('legacy');
                setSelectedNodeId('legacy_rtdb_all');
              }}
              className={`h-7 px-3 rounded-[7px] text-[11.5px] font-semibold transition cursor-pointer ${
                archVersion === 'legacy'
                  ? 'bg-white dark:bg-[#1B1B1C] text-[#1D202A] dark:text-white shadow-xs'
                  : 'text-[#64748B] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200'
              }`}
            >
              Kiến trúc cũ (Chỉ Firebase)
            </button>
            <button
              type="button"
              onClick={() => {
                setArchVersion('with_lakehouse');
                setSelectedNodeId('fact_tasks');
              }}
              className={`h-7 px-3 rounded-[7px] text-[11.5px] font-semibold transition cursor-pointer ${
                archVersion === 'with_lakehouse'
                  ? 'bg-[#1890FF] text-white shadow-xs'
                  : 'text-[#64748B] dark:text-slate-400 hover:text-[#1D202A] dark:hover:text-slate-200'
              }`}
            >
              Kiến trúc mới (+ Lakehouse)
            </button>
          </div>

          {archVersion === 'with_lakehouse' && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'Tất cả', color: '#1890FF' },
                  { id: 'hot', label: 'Real-time', color: '#0AB185' },
                  { id: 'etl', label: 'Batch ETL', color: '#FA8C16' },
                  { id: 'query', label: 'Truy vấn SQL', color: '#722ED1' },
                ] as { id: FlowFilter; label: string; color: string }[]
              ).map((item) => {
                const active = flowFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFlowFilter(item.id)}
                    className={`h-7 px-2.5 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                      active
                        ? 'text-white'
                        : 'bg-[#F3F4F7] dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 hover:bg-[#E8E9EF] dark:hover:bg-[#323438]'
                    }`}
                    style={active ? { backgroundColor: item.color } : undefined}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: active ? '#FFFFFF' : item.color }}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#64748B] dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-[2px] bg-[#0AB185]" />
            Real-time
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-[2px] bg-[#FA8C16]" />
            {archVersion === 'legacy' ? 'Tải Full JSON' : 'Batch ETL'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-[2px] bg-[#722ED1]" />
            {archVersion === 'legacy' ? 'Lọc JS Client' : 'SQL / JSON'}
          </span>
          {archVersion === 'with_lakehouse' && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-4 border-t-2 border-dashed border-[#FF4D4F]" />
              IAM / RBAC
            </span>
          )}
        </div>
      </div>

      {/* Exact Pixel-Coordinate Diagram Stage (1160 × 540) */}
      <div className="bg-[#FAFBFC] dark:bg-[#17181A] border border-[#E8E9EF] dark:border-[#2E3033] rounded-[16px] overflow-x-auto">
        {archVersion === 'legacy' ? (
          <div
            className="relative mx-auto"
            style={{
              width: '1160px',
              minWidth: '1160px',
              height: '540px',
              backgroundImage: 'radial-gradient(rgba(148,163,184,0.22) 1px, transparent 1px)',
              backgroundSize: '18px 18px',
            }}
          >
            {/* Legacy Column Titles */}
            <div className="absolute left-[30px] top-[24px] w-[200px] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              1. Ứng dụng (Client)
            </div>
            <div className="absolute left-[410px] top-[24px] w-[280px] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              2. Kho duy nhất (Single Store)
            </div>
            <div className="absolute left-[790px] top-[24px] w-[320px] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
              3. Xử lý báo cáo trên trình duyệt
            </div>

            {/* Col 1: Sources */}
            <button
              type="button"
              onClick={() => setSelectedNodeId('saho_app')}
              style={{ left: 30, top: 84, width: 200, height: 112 }}
              className={boxStyle('saho_app', ['hot'], 'border-[#0AB185] ring-[#0AB185]/40')}
            >
              <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
                <span className="w-2 h-2 rounded-full bg-[#0AB185]" />
                <span>Saho Task App</span>
              </div>
              <p className="mt-1.5 text-[11px] leading-snug text-[#64748B] dark:text-slate-400">
                Work Schedule · Kanban
                <br />
                Milestones · Tickets · Awards
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSelectedNodeId('meetings_app')}
              style={{ left: 30, top: 302, width: 200, height: 108 }}
              className={boxStyle('meetings_app', ['hot'], 'border-[#0AB185] ring-[#0AB185]/40')}
            >
              <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
                <span className="w-2 h-2 rounded-full bg-[#0AB185]" />
                <span>Phòng Họp</span>
              </div>
              <p className="mt-1.5 text-[11px] leading-snug text-[#64748B] dark:text-slate-400">
                Cloudflare SFU · Whiteboard
                <br />
                Biên bản họp AI
              </p>
            </button>

            {/* Col 2: Single Store Firebase RTDB */}
            <button
              type="button"
              onClick={() => setSelectedNodeId('legacy_rtdb_all')}
              style={{ left: 410, top: 120, width: 280, height: 266 }}
              className={boxStyle('legacy_rtdb_all', ['hot', 'etl'], 'border-[#FA8C16] ring-[#FA8C16]/40')}
            >
              <div className="flex items-center gap-1.5 text-[14px] font-bold text-[#1D202A] dark:text-slate-100">
                <Database className="w-4 h-4 text-[#FA8C16]" />
                <span>Firebase RTDB (JSON Tree)</span>
              </div>
              <p className="mt-1 text-[11px] font-mono text-[#64748B] dark:text-slate-400">
                docugen-676bf · asia-southeast1
              </p>
              <div className="mt-3 space-y-1.5 text-[11px] font-mono">
                <div className="px-2.5 py-1.5 rounded bg-[#F8FAFB] dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#343840] text-[#1D202A] dark:text-slate-200">
                  /gmm-task/tasks · users · milestones
                </div>
                <div className="px-2.5 py-1.5 rounded bg-[#FFF7ED] dark:bg-[#2A2018] border border-[#F5CBA7] dark:border-amber-800/50 text-[#C2410C] dark:text-amber-300">
                  /gmm-task/weeklyArchives · tickets · logs
                </div>
                <div className="px-2.5 py-1.5 rounded bg-[#F8FAFB] dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#343840] text-[#1D202A] dark:text-slate-200">
                  /saho-meetings/rooms · summaries
                </div>
              </div>
              <p className="mt-3 text-[11px] text-[#FF4D4F] font-medium">
                Gộp chung OLTP (nóng) + lịch sử (lạnh)
              </p>
            </button>

            {/* Col 3: Client-side JS aggregation & reports */}
            <button
              type="button"
              onClick={() => setSelectedNodeId('legacy_client_calc')}
              style={{ left: 790, top: 186, width: 320, height: 124 }}
              className={boxStyle('legacy_client_calc', ['etl', 'query'], 'border-[#FA8C16] ring-[#FA8C16]/40')}
            >
              <div className="text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
                AppContext · Tổng hợp bằng JS trên Client
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#64748B] dark:text-slate-400">
                Tải nguyên cây JSON về RAM trình duyệt để filter/map/reduce.
                <br />
                Dữ liệu nhiều tuần làm tăng băng thông tải &amp; chậm UI.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSelectedNodeId('legacy_report_ui')}
              style={{ left: 790, top: 370, width: 320, height: 108 }}
              className={boxStyle('legacy_report_ui', ['query'], 'border-[#722ED1] ring-[#722ED1]/40')}
            >
              <div className="text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
                Báo cáo lẻ &amp; Xuất Word (.docx)
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#64748B] dark:text-slate-400">
                Xem từng tuần riêng lẻ · Không có SQL JOIN nhiều quý · Không nối được BI tool.
              </p>
            </button>

            {/* Legacy SVG Connectors */}
            <svg
              className="pointer-events-none absolute inset-0 z-20"
              width={1160}
              height={540}
              style={{ width: '1160px', height: '540px' }}
              viewBox="0 0 1160 540"
              aria-hidden="true"
            >
              <defs>
                <marker id="leg-arr-hot" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#0AB185" />
                </marker>
                <marker id="leg-arr-etl" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#FA8C16" />
                </marker>
                <marker id="leg-arr-query" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                  <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#722ED1" />
                </marker>
              </defs>
              {LEGACY_CONNECTORS.map((c) => (
                <g key={c.id}>
                  <path
                    d={c.d}
                    stroke={c.color}
                    strokeWidth={2.2}
                    fill="none"
                    markerEnd={`url(#leg-arr-${c.kind})`}
                  />
                  {isPlaying && (
                    <>
                      <circle r="6" fill={c.color} opacity="0.28">
                        <animateMotion dur={`${c.dur}s`} repeatCount="indefinite" path={c.d} />
                      </circle>
                      <circle r="3.4" fill={c.color}>
                        <animateMotion dur={`${c.dur}s`} repeatCount="indefinite" path={c.d} />
                      </circle>
                      {c.reverse && (
                        <circle r="3.2" fill="#34D399">
                          <animateMotion
                            dur={`${c.dur}s`}
                            begin={`${(c.dur / 2).toFixed(2)}s`}
                            keyPoints="1;0"
                            keyTimes="0;1"
                            calcMode="linear"
                            repeatCount="indefinite"
                            path={c.d}
                          />
                        </circle>
                      )}
                    </>
                  )}
                  {c.label && c.label.text && (
                    <g transform={`translate(${c.label.x}, ${c.label.y})`}>
                      <rect
                        x={-(c.label.text.length * 3.4 + 6)}
                        y={-9}
                        width={c.label.text.length * 6.8 + 12}
                        height={18}
                        rx={5}
                        className="fill-white dark:fill-[#1B1D21]"
                        stroke={c.color}
                        strokeWidth="1"
                      />
                      <text
                        x={0}
                        y={3.5}
                        textAnchor="middle"
                        fontSize="9.5"
                        fontWeight="700"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        fill={c.color}
                      >
                        {c.label.text}
                      </text>
                    </g>
                  )}
                </g>
              ))}
            </svg>
          </div>
        ) : (
        <div
          className="relative mx-auto"
          style={{
            width: '1160px',
            minWidth: '1160px',
            height: '540px',
            backgroundImage: 'radial-gradient(rgba(148,163,184,0.22) 1px, transparent 1px)',
            backgroundSize: '18px 18px',
          }}
        >
          {/* Column Titles */}
          <div className="absolute left-[20px] top-[18px] w-[190px] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
            Nguồn dữ liệu
          </div>
          <div className="absolute left-[280px] top-[18px] w-[190px] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
            Thu thập &amp; xử lý
          </div>
          <div className="absolute left-[540px] top-[18px] w-[330px] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
            Lakehouse · BigQuery
          </div>
          <div className="absolute left-[940px] top-[18px] w-[200px] text-[11px] font-bold uppercase tracking-wider text-[#64748B]">
            Phục vụ &amp; truy cập
          </div>

          {/* COLUMN 1: SOURCES */}
          <button
            type="button"
            onClick={() => setSelectedNodeId('saho_app')}
            style={{ left: 20, top: 56, width: 190, height: 96 }}
            className={boxStyle('saho_app', ['hot'], 'border-[#0AB185] ring-[#0AB185]/40')}
          >
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
              <span className="w-2 h-2 rounded-full bg-[#0AB185]" />
              <span>Saho Task App</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-snug text-[#64748B] dark:text-slate-400">
              Work Schedule · Kanban
              <br />
              Milestones · Request Ticket
            </p>
          </button>

          <button
            type="button"
            onClick={() => setSelectedNodeId('meetings_app')}
            style={{ left: 20, top: 192, width: 190, height: 88 }}
            className={boxStyle('meetings_app', ['hot'], 'border-[#0AB185] ring-[#0AB185]/40')}
          >
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
              <span className="w-2 h-2 rounded-full bg-[#0AB185]" />
              <span>Phòng Họp</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-snug text-[#64748B] dark:text-slate-400">
              Cloudflare SFU · Whiteboard
              <br />
              Biên bản AI
            </p>
          </button>

          <button
            type="button"
            onClick={() => setSelectedNodeId('firebase_rtdb')}
            style={{ left: 20, top: 332, width: 190, height: 112 }}
            className={boxStyle('firebase_rtdb', ['hot', 'etl'], 'border-[#0AB185] ring-[#0AB185]/40')}
          >
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
              <Database className="w-4 h-4 text-[#0AB185]" />
              <span>Firebase RTDB</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-snug text-[#64748B] dark:text-slate-400 font-mono">
              docugen-676bf
              <br />
              /gmm-task
              <br />
              /saho-meetings
            </p>
          </button>

          {/* COLUMN 2: ETL */}
          <button
            type="button"
            onClick={() => setSelectedNodeId('sync_api')}
            style={{ left: 280, top: 56, width: 190, height: 92 }}
            className={boxStyle('sync_api', ['etl'], 'border-[#FA8C16] ring-[#FA8C16]/40')}
          >
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
              <span className="w-2 h-2 rounded-full bg-[#FA8C16]" />
              <span>Sync API</span>
            </div>
            <p className="mt-1.5 text-[10.5px] font-mono text-[#64748B] dark:text-slate-400">
              POST /api/lakehouse/sync
            </p>
          </button>

          <button
            type="button"
            onClick={() => setSelectedNodeId('pii_filter')}
            style={{ left: 280, top: 188, width: 190, height: 96 }}
            className={boxStyle('pii_filter', ['etl'], 'border-[#FA8C16] ring-[#FA8C16]/40')}
          >
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
              <ShieldCheck className="w-4 h-4 text-[#FA8C16]" />
              <span>Chuẩn hóa &amp; Lọc PII</span>
            </div>
            <p className="mt-1.5 text-[11px] leading-snug text-[#64748B] dark:text-slate-400">
              Bỏ password, CCCD, bank, SĐT, email
            </p>
          </button>

          <button
            type="button"
            onClick={() => setSelectedNodeId('ndjson_loader')}
            style={{ left: 280, top: 324, width: 190, height: 92 }}
            className={boxStyle('ndjson_loader', ['etl'], 'border-[#FA8C16] ring-[#FA8C16]/40')}
          >
            <div className="text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
              NDJSON Batch Loader
            </div>
            <p className="mt-1.5 text-[10.5px] font-mono text-[#64748B] dark:text-slate-400">
              createWriteStream
              <br />
              WRITE_TRUNCATE
            </p>
          </button>

          <button
            type="button"
            onClick={() => setSelectedNodeId('iam_guard')}
            style={{ left: 280, top: 444, width: 190, height: 72 }}
            className={boxStyle('iam_guard', ['sec'], 'border-[#FF4D4F] ring-[#FF4D4F]/40')}
          >
            <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-[#1D202A] dark:text-slate-100">
              <Lock className="w-3.5 h-3.5 text-[#FF4D4F]" />
              <span>IAM &amp; Auth</span>
            </div>
            <p className="mt-1 text-[10.5px] text-[#64748B] dark:text-slate-400 truncate">
              Service Account · Sync Secret
            </p>
          </button>

          {/* COLUMN 3: BIGQUERY LAKEHOUSE */}
          <div
            style={{ left: 540, top: 44, width: 330, height: 472 }}
            className={`absolute z-10 rounded-[14px] border border-dashed border-[#94A3B8]/70 dark:border-[#474C56] bg-white/70 dark:bg-[#1B1D21]/85 transition-opacity duration-200 ${
              isNodeHighlighted(['etl', 'query', 'sec']) ? 'opacity-100' : 'opacity-35'
            }`}
          >
            <div className="flex items-center justify-between px-3.5 pt-2.5 text-[10.5px] font-bold font-mono text-[#64748B]">
              <span>saho_lakehouse</span>
              <span className="text-[#1890FF]">asia-southeast1</span>
            </div>

            {/* Dimension Group */}
            <div
              style={{ left: 16, top: 38, width: 132, height: 356 }}
              className="absolute rounded-[10px] border border-[#F5CBA7] dark:border-amber-800/50 bg-[#FFF7ED] dark:bg-[#291F17] p-2.5 flex flex-col gap-2.5"
            >
              <div className="flex items-center gap-1 text-[11px] font-bold text-[#C2410C] dark:text-amber-300">
                <Layers className="w-3.5 h-3.5" />
                <span>Dimension</span>
              </div>

              {(['dim_users', 'dim_milestones'] as const).map((tbl) => (
                <button
                  key={tbl}
                  type="button"
                  onClick={() => setSelectedNodeId(tbl)}
                  className={`rounded-[8px] px-2.5 py-2 text-left border transition cursor-pointer ${
                    selectedNodeId === tbl
                      ? 'border-[#FA8C16] bg-white dark:bg-[#1F2024] ring-2 ring-[#FA8C16]/35'
                      : 'border-[#FDE6CE] dark:border-white/10 bg-white/90 dark:bg-[#1E1F23] hover:border-[#FA8C16]'
                  }`}
                >
                  <div className="font-mono font-bold text-[10.5px] text-[#1D202A] dark:text-slate-100 truncate">
                    {tbl}
                  </div>
                  <div className="mt-0.5 text-[10px] font-mono text-[#64748B] tabular-nums">
                    {(tableRowsMap[tbl] ?? 0).toLocaleString('vi-VN')} dòng
                  </div>
                </button>
              ))}
            </div>

            {/* Fact Group */}
            <div
              style={{ left: 160, top: 38, width: 154, height: 356 }}
              className="absolute rounded-[10px] border border-[#E9D5FF] dark:border-purple-800/50 bg-[#FAF5FF] dark:bg-[#231A2E] p-2.5 flex flex-col gap-2"
            >
              <div className="text-[11px] font-bold text-[#7E22CE] dark:text-purple-300">
                Fact (4 bảng)
              </div>

              {(
                [
                  ['fact_tasks', 'Task & Effort'],
                  ['fact_weekly_awards', 'Chốt tuần'],
                  ['fact_tickets', 'Ticket chéo'],
                  ['fact_meeting_summaries', 'Biên bản họp'],
                ] as const
              ).map(([tbl, label]) => (
                <button
                  key={tbl}
                  type="button"
                  onClick={() => setSelectedNodeId(tbl)}
                  className={`rounded-[8px] px-2 py-2 text-left border transition cursor-pointer flex-1 flex flex-col justify-center ${
                    selectedNodeId === tbl
                      ? 'border-[#722ED1] bg-white dark:bg-[#1F2024] ring-2 ring-[#722ED1]/35'
                      : 'border-[#EFE2FF] dark:border-white/10 bg-white/90 dark:bg-[#1E1F23] hover:border-[#722ED1]'
                  }`}
                >
                  <div className="font-mono font-bold text-[10px] text-[#1D202A] dark:text-slate-100 truncate">
                    {tbl}
                  </div>
                  <div className="flex items-center justify-between gap-1 text-[9.5px] text-[#64748B] mt-0.5">
                    <span>{label}</span>
                    <span className="font-mono font-bold text-[#722ED1] dark:text-purple-300 tabular-nums">
                      {(tableRowsMap[tbl] ?? 0).toLocaleString('vi-VN')}
                    </span>
                  </div>
                </button>
              ))}
            </div>

            {/* Engine Footer */}
            <div
              style={{ left: 16, top: 410, width: 298, height: 44 }}
              className="absolute rounded-[8px] border border-[#DCE1EA] dark:border-[#343840] bg-[#F1F5F9] dark:bg-[#24262B] px-3 flex items-center justify-between text-[11px] font-mono text-[#475569] dark:text-slate-300"
            >
              <span className="font-semibold">BigQuery Standard SQL</span>
              <span className="text-[#0AB185] font-bold">Columnar</span>
            </div>
          </div>

          {/* COLUMN 4: SERVING */}
          <button
            type="button"
            onClick={() => setSelectedNodeId('analytics_api')}
            style={{ left: 940, top: 56, width: 200, height: 88 }}
            className={boxStyle('analytics_api', ['query'], 'border-[#722ED1] ring-[#722ED1]/40')}
          >
            <div className="text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
              Analytics API
            </div>
            <p className="mt-1.5 text-[10.5px] font-mono text-[#64748B] dark:text-slate-400">
              GET /api/lakehouse/analytics
            </p>
          </button>

          <button
            type="button"
            onClick={() => setSelectedNodeId('bq_dashboard')}
            style={{ left: 940, top: 180, width: 200, height: 88 }}
            className={boxStyle('bq_dashboard', ['query'], 'border-[#722ED1] ring-[#722ED1]/40')}
          >
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
              <BarChart3 className="w-4 h-4 text-[#722ED1]" />
              <span>Dashboard Phân Tích</span>
            </div>
            <p className="mt-1.5 text-[11px] text-[#64748B] dark:text-slate-400">
              Effort · Estimate · Ticket · Họp
            </p>
          </button>

          <button
            type="button"
            onClick={() => setSelectedNodeId('rbac_matrix')}
            style={{ left: 940, top: 304, width: 200, height: 84 }}
            className={boxStyle('rbac_matrix', ['sec'], 'border-[#FF4D4F] ring-[#FF4D4F]/40')}
          >
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
              <ShieldCheck className="w-4 h-4 text-[#FF4D4F]" />
              <span>Phân Quyền RBAC</span>
            </div>
            <p className="mt-1.5 text-[10.5px] font-mono text-[#64748B] dark:text-slate-400">
              lakehouse_dashboard
            </p>
          </button>

          <button
            type="button"
            onClick={() => setSelectedNodeId('bq_studio')}
            style={{ left: 940, top: 424, width: 200, height: 88 }}
            className={boxStyle('bq_studio', ['query'], 'border-[#722ED1] ring-[#722ED1]/40')}
          >
            <div className="flex items-center gap-1.5 text-[13px] font-bold text-[#1D202A] dark:text-slate-100">
              <Database className="w-4 h-4 text-[#1890FF]" />
              <span>BigQuery Studio</span>
            </div>
            <p className="mt-1.5 text-[11px] text-[#64748B] dark:text-slate-400">
              SQL Console · Looker Studio
            </p>
          </button>

          {/* SVG CONNECTORS & ANIMATED PACKETS (z-20 ON TOP OF GUTTERS, ZERO CARD OVERLAP) */}
          <svg
            className="pointer-events-none absolute inset-0 z-20"
            width={1160}
            height={540}
            style={{ width: '1160px', height: '540px' }}
            viewBox="0 0 1160 540"
            aria-hidden="true"
          >
            <defs>
              <marker id="arr-hot" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#0AB185" />
              </marker>
              <marker id="arr-etl" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#FA8C16" />
              </marker>
              <marker id="arr-query" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,0.8 L7,4 L0,7.2 Z" fill="#722ED1" />
              </marker>
              <marker id="arr-sec" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                <path d="M0,0.8 L6,3.5 L0,6.2 Z" fill="#FF4D4F" />
              </marker>
            </defs>

            {CONNECTORS.map((c) => {
              const active = isKindActive(c.kind);
              const markerId = `url(#arr-${c.kind})`;
              return (
                <g key={c.id} opacity={active ? 1 : 0.14} style={{ transition: 'opacity 200ms ease' }}>
                  <path
                    d={c.d}
                    stroke={c.color}
                    strokeWidth={c.dashed ? 1.8 : 2.2}
                    strokeDasharray={c.dashed ? '5 4' : undefined}
                    fill="none"
                    markerEnd={markerId}
                  />
                  {isPlaying && active && (
                    <>
                      <circle r="6" fill={c.color} opacity="0.28">
                        <animateMotion dur={`${c.dur}s`} repeatCount="indefinite" path={c.d} />
                      </circle>
                      <circle r="3.4" fill={c.color}>
                        <animateMotion dur={`${c.dur}s`} repeatCount="indefinite" path={c.d} />
                      </circle>
                      {c.reverse && (
                        <circle r="3.2" fill="#34D399">
                          <animateMotion
                            dur={`${c.dur}s`}
                            begin={`${(c.dur / 2).toFixed(2)}s`}
                            keyPoints="1;0"
                            keyTimes="0;1"
                            calcMode="linear"
                            repeatCount="indefinite"
                            path={c.d}
                          />
                        </circle>
                      )}
                    </>
                  )}
                  {c.label && c.label.text && (
                    <g transform={`translate(${c.label.x}, ${c.label.y})`}>
                      <rect
                        x={-(c.label.text.length * 3.4 + 6)}
                        y={-9}
                        width={c.label.text.length * 6.8 + 12}
                        height={18}
                        rx={5}
                        className="fill-white dark:fill-[#1B1D21]"
                        stroke={c.color}
                        strokeWidth="1"
                        opacity="0.96"
                      />
                      <text
                        x={0}
                        y={3.5}
                        textAnchor="middle"
                        fontSize="9.5"
                        fontWeight="700"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        fill={c.color}
                      >
                        {c.label.text}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
        )}
      </div>

      {/* Concise Factual Node Detail Panel */}
      <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 sm:p-5 space-y-3 shadow-[0_1px_3px_rgba(29,32,42,0.03)]">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#838899]">
              {selected.group}
            </span>
            <span className="text-[#CBD5E1]">·</span>
            <h2 className="text-[16px] font-bold text-[#1D202A] dark:text-slate-100 font-mono">
              {selected.title}
            </h2>
            {selected.tableName && (
              <span className="px-2 py-0.5 rounded-full bg-[rgba(114,46,209,0.12)] text-[#722ED1] dark:text-purple-300 text-[11px] font-mono font-bold tabular-nums">
                {(tableRowsMap[selected.tableName] ?? 0).toLocaleString('vi-VN')} dòng
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <FileCode2 className="w-3.5 h-3.5 text-[#1890FF]" />
            {selected.files.map((f) => (
              <code
                key={f}
                className="px-1.5 py-0.5 rounded bg-[#F3F4F7] dark:bg-slate-800 text-[#1D202A] dark:text-slate-200 text-[11px]"
              >
                {f}
              </code>
            ))}
          </div>
        </div>

        <p className="text-[13px] text-[#5B6070] dark:text-slate-300">{selected.description}</p>

        {selected.notes && selected.notes.length > 0 && (
          <ul className="space-y-1 text-[12.5px] text-[#5B6070] dark:text-slate-300 list-disc pl-4 pt-1">
            {selected.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}

        {selected.fields && selected.fields.length > 0 && (
          <div className="pt-2 border-t border-[#F0F2F5] dark:border-slate-800">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#838899] mb-1.5">
              Schema ({selected.fields.length} cột)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {selected.fields.map((col) => (
                <code
                  key={col}
                  className="px-2 py-0.5 rounded-[5px] bg-[#F8FAFB] dark:bg-slate-800/80 border border-[#E8E9EF] dark:border-slate-700 text-[11px] text-[#1D202A] dark:text-slate-200"
                >
                  {col}
                </code>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Pros & Cons of adding Lakehouse */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 sm:p-5 space-y-2.5">
          <h3 className="text-[14px] font-bold text-[#088E6A] dark:text-emerald-400">
            Ưu điểm khi áp dụng thêm Lakehouse (BigQuery)
          </h3>
          <ul className="space-y-1.5 text-[12.5px] text-[#5B6070] dark:text-slate-300 list-disc pl-4">
            {PROS_CONS.pros.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-[#E8E9EF] dark:border-slate-800 rounded-[14px] p-4 sm:p-5 space-y-2.5">
          <h3 className="text-[14px] font-bold text-[#D46B08] dark:text-amber-400">
            Nhược điểm &amp; đánh đổi
          </h3>
          <ul className="space-y-1.5 text-[12.5px] text-[#5B6070] dark:text-slate-300 list-disc pl-4">
            {PROS_CONS.cons.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};

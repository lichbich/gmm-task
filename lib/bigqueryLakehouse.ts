import { BigQuery, type Dataset, type Job, type TableField } from '@google-cloud/bigquery';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { DB_ROOT_NODE, FIREBASE_DATABASE_URL, PROD_DB_ROOT_NODE } from './firebase';
import type { Milestone, Task, Ticket, User, WeeklyHistoryArchive } from '../types/task';
import type { MeetingSummaryRecord } from '../types/meeting';

export type LakehouseTableName =
  | 'dim_users'
  | 'dim_milestones'
  | 'fact_tasks'
  | 'fact_weekly_awards'
  | 'fact_tickets'
  | 'fact_meeting_summaries';

export interface LakehouseConfigSummary {
  configured: boolean;
  projectId: string;
  datasetId: string;
  location: string;
  serviceAccountEmail: string | null;
  credentialSource: 'BIGQUERY_SERVICE_ACCOUNT' | 'FIREBASE_SERVICE_ACCOUNT' | 'securekey.json' | null;
}

export interface LakehouseTableStatus {
  name: LakehouseTableName;
  exists: boolean;
  numRows: number;
  numBytes: number;
  lastModifiedTime: string | null;
}

export interface LakehouseStatusResult extends LakehouseConfigSummary {
  connected: boolean;
  datasetExists: boolean;
  tables: LakehouseTableStatus[];
  error?: string;
}

export interface LakehouseSyncTableResult {
  table: LakehouseTableName;
  rowCount: number;
  jobId: string | null;
}

export interface LakehouseSyncResult {
  ok: true;
  projectId: string;
  datasetId: string;
  location: string;
  sourceDbRoot: string;
  sourceMeetingsRoot: string;
  syncedAt: string;
  durationMs: number;
  tables: LakehouseSyncTableResult[];
}

export interface LakehouseAnalyticsResult {
  projectId: string;
  datasetId: string;
  location: string;
  queriedAt: string;
  totalBytesProcessed: number;
  weeklyEffortTrend: Array<{
    year: number;
    week_number: number;
    total_effort: number;
    active_members: number;
    avg_effort_per_member: number;
    late_members: number;
  }>;
  estimateVsActualByRole: Array<{
    role: string;
    task_count: number;
    total_estimated: number;
    total_actual: number;
    total_variance: number;
    avg_completion_pct: number;
    overrun_tasks: number;
  }>;
  crossRoleTicketFlow: Array<{
    from_role: string;
    to_role: string;
    ticket_count: number;
    resolved_count: number;
    avg_resolution_hours: number | null;
  }>;
  meetingLoadByRole: Array<{
    group_key: string;
    meeting_count: number;
    total_duration_hours: number;
    total_action_items: number;
  }>;
}

interface LoadedServiceAccount {
  credentials: Record<string, any>;
  source: 'BIGQUERY_SERVICE_ACCOUNT' | 'FIREBASE_SERVICE_ACCOUNT' | 'securekey.json';
  projectId: string;
  clientEmail: string | null;
}

const DEFAULT_PROJECT_ID = 'docugen-676bf';
const DEFAULT_DATASET_ID = 'saho_lakehouse';
const DEFAULT_LOCATION = 'asia-southeast1';

export const LAKEHOUSE_SCHEMAS: Record<LakehouseTableName, TableField[]> = {
  dim_users: [
    { name: 'user_id', type: 'STRING' },
    { name: 'account', type: 'STRING' },
    { name: 'name', type: 'STRING' },
    { name: 'role', type: 'STRING' },
    { name: 'specializations_json', type: 'STRING' },
    { name: 'status', type: 'STRING' },
    { name: 'is_disabled', type: 'BOOL' },
    { name: 'total_effort', type: 'FLOAT64' },
    { name: 'synced_at', type: 'TIMESTAMP' },
  ],
  dim_milestones: [
    { name: 'milestone_id', type: 'STRING' },
    { name: 'title', type: 'STRING' },
    { name: 'module_code', type: 'STRING' },
    { name: 'role', type: 'STRING' },
    { name: 'status', type: 'STRING' },
    { name: 'deadline', type: 'STRING' },
    { name: 'target_date', type: 'STRING' },
    { name: 'order_index', type: 'INT64' },
    { name: 'synced_at', type: 'TIMESTAMP' },
  ],
  fact_tasks: [
    { name: 'task_id', type: 'STRING' },
    { name: 'code', type: 'STRING' },
    { name: 'title', type: 'STRING' },
    { name: 'role', type: 'STRING' },
    { name: 'milestone_id', type: 'STRING' },
    { name: 'status', type: 'STRING' },
    { name: 'priority', type: 'STRING' },
    { name: 'assignee_account', type: 'STRING' },
    { name: 'supporter_accounts_json', type: 'STRING' },
    { name: 'estimated_effort', type: 'FLOAT64' },
    { name: 'actual_effort', type: 'FLOAT64' },
    { name: 'effort_variance', type: 'FLOAT64' },
    { name: 'completion_pct', type: 'FLOAT64' },
    { name: 'week_number', type: 'INT64' },
    { name: 'year', type: 'INT64' },
    { name: 'is_subtask', type: 'BOOL' },
    { name: 'is_parent_task', type: 'BOOL' },
    { name: 'subtask_parent_id', type: 'STRING' },
    { name: 'is_submitted_late', type: 'BOOL' },
    { name: 'ticket_id', type: 'STRING' },
    { name: 'start_date', type: 'STRING' },
    { name: 'end_date', type: 'STRING' },
    { name: 'created_at', type: 'TIMESTAMP' },
    { name: 'updated_at', type: 'TIMESTAMP' },
    { name: 'synced_at', type: 'TIMESTAMP' },
  ],
  fact_weekly_awards: [
    { name: 'archive_id', type: 'STRING' },
    { name: 'week_number', type: 'INT64' },
    { name: 'year', type: 'INT64' },
    { name: 'week_key', type: 'STRING' },
    { name: 'account', type: 'STRING' },
    { name: 'user_name', type: 'STRING' },
    { name: 'role', type: 'STRING' },
    { name: 'total_effort', type: 'FLOAT64' },
    { name: 'submitted_count', type: 'INT64' },
    { name: 'total_tasks', type: 'INT64' },
    { name: 'is_top_effort', type: 'BOOL' },
    { name: 'top_effort_rank', type: 'INT64' },
    { name: 'bonus_amount', type: 'INT64' },
    { name: 'is_late', type: 'BOOL' },
    { name: 'is_missing_report', type: 'BOOL' },
    { name: 'is_late_submission', type: 'BOOL' },
    { name: 'late_count', type: 'INT64' },
    { name: 'penalty_type', type: 'STRING' },
    { name: 'archived_at', type: 'TIMESTAMP' },
    { name: 'synced_at', type: 'TIMESTAMP' },
  ],
  fact_tickets: [
    { name: 'ticket_id', type: 'STRING' },
    { name: 'code', type: 'STRING' },
    { name: 'title', type: 'STRING' },
    { name: 'from_role', type: 'STRING' },
    { name: 'from_account', type: 'STRING' },
    { name: 'to_role', type: 'STRING' },
    { name: 'assigned_to', type: 'STRING' },
    { name: 'priority', type: 'STRING' },
    { name: 'status', type: 'STRING' },
    { name: 'related_milestone_id', type: 'STRING' },
    { name: 'related_task_id', type: 'STRING' },
    { name: 'created_at', type: 'TIMESTAMP' },
    { name: 'resolved_at', type: 'TIMESTAMP' },
    { name: 'closed_at', type: 'TIMESTAMP' },
    { name: 'resolution_hours', type: 'FLOAT64' },
    { name: 'comments_count', type: 'INT64' },
    { name: 'synced_at', type: 'TIMESTAMP' },
  ],
  fact_meeting_summaries: [
    { name: 'summary_id', type: 'STRING' },
    { name: 'room_id', type: 'STRING' },
    { name: 'room_title', type: 'STRING' },
    { name: 'room_kind', type: 'STRING' },
    { name: 'role_code', type: 'STRING' },
    { name: 'schedule_id', type: 'STRING' },
    { name: 'schedule_date', type: 'STRING' },
    { name: 'schedule_topic', type: 'STRING' },
    { name: 'created_by_account', type: 'STRING' },
    { name: 'created_at', type: 'TIMESTAMP' },
    { name: 'duration_sec', type: 'INT64' },
    { name: 'participants_count', type: 'INT64' },
    { name: 'participants_json', type: 'STRING' },
    { name: 'decisions_count', type: 'INT64' },
    { name: 'action_items_count', type: 'INT64' },
    { name: 'summary_text', type: 'STRING' },
    { name: 'synced_at', type: 'TIMESTAMP' },
  ],
};

export const LAKEHOUSE_TABLE_NAMES = Object.keys(LAKEHOUSE_SCHEMAS) as LakehouseTableName[];

function getDatasetId(): string {
  return process.env.BIGQUERY_DATASET?.trim() || DEFAULT_DATASET_ID;
}

function getLocation(): string {
  return process.env.BIGQUERY_LOCATION?.trim() || DEFAULT_LOCATION;
}

function parseServiceAccountJson(raw: string): Record<string, any> | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.client_email && parsed.private_key) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function loadBigQueryServiceAccount(): LoadedServiceAccount | null {
  const bqEnv = process.env.BIGQUERY_SERVICE_ACCOUNT?.trim();
  if (bqEnv) {
    const creds = parseServiceAccountJson(bqEnv);
    if (creds) {
      return {
        credentials: creds,
        source: 'BIGQUERY_SERVICE_ACCOUNT',
        projectId: process.env.BIGQUERY_PROJECT_ID?.trim() || creds.project_id || DEFAULT_PROJECT_ID,
        clientEmail: String(creds.client_email || '') || null,
      };
    }
  }

  const fbEnv = process.env.FIREBASE_SERVICE_ACCOUNT?.trim();
  if (fbEnv) {
    const creds = parseServiceAccountJson(fbEnv);
    if (creds) {
      return {
        credentials: creds,
        source: 'FIREBASE_SERVICE_ACCOUNT',
        projectId: process.env.BIGQUERY_PROJECT_ID?.trim() || creds.project_id || DEFAULT_PROJECT_ID,
        clientEmail: String(creds.client_email || '') || null,
      };
    }
  }

  try {
    const keyPath = path.join(process.cwd(), 'securekey.json');
    if (fs.existsSync(keyPath)) {
      const creds = parseServiceAccountJson(fs.readFileSync(keyPath, 'utf8'));
      if (creds) {
        return {
          credentials: creds,
          source: 'securekey.json',
          projectId: process.env.BIGQUERY_PROJECT_ID?.trim() || creds.project_id || DEFAULT_PROJECT_ID,
          clientEmail: String(creds.client_email || '') || null,
        };
      }
    }
  } catch {
    // Ignore local fs errors in serverless environments
  }

  return null;
}

export function getLakehouseConfigSummary(): LakehouseConfigSummary {
  const sa = loadBigQueryServiceAccount();
  return {
    configured: Boolean(sa),
    projectId: sa?.projectId || process.env.BIGQUERY_PROJECT_ID?.trim() || DEFAULT_PROJECT_ID,
    datasetId: getDatasetId(),
    location: getLocation(),
    serviceAccountEmail: sa?.clientEmail || null,
    credentialSource: sa?.source || null,
  };
}

export function getBigQueryContext() {
  const sa = loadBigQueryServiceAccount();
  if (!sa) {
    throw new Error(
      'Chưa tìm thấy thông tin Service Account cho BigQuery (BIGQUERY_SERVICE_ACCOUNT, FIREBASE_SERVICE_ACCOUNT hoặc securekey.json).'
    );
  }
  const bigquery = new BigQuery({
    projectId: sa.projectId,
    credentials: {
      client_email: sa.credentials.client_email,
      private_key: sa.credentials.private_key,
    },
  });
  return {
    bigquery,
    projectId: sa.projectId,
    datasetId: getDatasetId(),
    location: getLocation(),
    clientEmail: sa.clientEmail,
    source: sa.source,
  };
}

function toIsoTimestampOrNull(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 0) return null;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    const d = new Date(trimmed);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

function toNumberOrZero(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function toIntOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function toCollectionEntries<T>(val: unknown): Array<[string, T]> {
  if (!val) return [];
  if (Array.isArray(val)) {
    const out: Array<[string, T]> = [];
    val.forEach((item, idx) => {
      if (item && typeof item === 'object') {
        const id = (item as any).id ? String((item as any).id) : String(idx);
        out.push([id, item as T]);
      }
    });
    return out;
  }
  if (typeof val === 'object') {
    return Object.entries(val as Record<string, T>).filter(
      ([, v]) => Boolean(v && typeof v === 'object')
    );
  }
  return [];
}

async function readRtdbNode<T = unknown>(nodePath: string): Promise<T | null> {
  try {
    const res = await fetch(`${FIREBASE_DATABASE_URL}/${nodePath}.json`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    return (await res.json()) as T | null;
  } catch (err) {
    console.warn(`[Lakehouse] Failed reading RTDB node ${nodePath}:`, err);
    return null;
  }
}

export async function ensureDatasetExists(
  bigquery: BigQuery,
  datasetId: string,
  location: string
): Promise<Dataset> {
  const dataset = bigquery.dataset(datasetId);
  const [exists] = await dataset.exists();
  if (!exists) {
    await bigquery.createDataset(datasetId, { location });
  }
  return dataset;
}

async function loadTableFromRows(
  dataset: Dataset,
  tableName: LakehouseTableName,
  rows: Record<string, unknown>[]
): Promise<LakehouseSyncTableResult> {
  const schemaFields = LAKEHOUSE_SCHEMAS[tableName];
  const table = dataset.table(tableName);

  // Ensure empty tables still exist with full schema so analytics SQL never throws "Table not found"
  if (rows.length === 0) {
    const [exists] = await table.exists();
    if (!exists) {
      await dataset.createTable(tableName, { schema: { fields: schemaFields } });
    }
    return { table: tableName, rowCount: 0, jobId: null };
  }

  const ndjson = rows.map((row) => JSON.stringify(row)).join('\n');

  const job = await new Promise<Job>((resolve, reject) => {
    let settled = false;
    const finishResolve = (j: Job) => {
      if (settled) return;
      settled = true;
      resolve(j);
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const writeStream = table.createWriteStream({
      sourceFormat: 'NEWLINE_DELIMITED_JSON',
      writeDisposition: 'WRITE_TRUNCATE',
      schema: { fields: schemaFields },
      autodetect: false,
    });

    writeStream.on('error', finishReject);
    writeStream.on('complete', (completedJob: Job) => {
      const errorResult = completedJob?.metadata?.status?.errorResult;
      if (errorResult) {
        finishReject(
          new Error(
            `BigQuery load job failed for ${tableName}: ${errorResult.message || JSON.stringify(errorResult)}`
          )
        );
        return;
      }
      finishResolve(completedJob);
    });

    Readable.from([Buffer.from(ndjson, 'utf8')]).pipe(writeStream);
  });

  return {
    table: tableName,
    rowCount: rows.length,
    jobId: job?.id || null,
  };
}

export async function syncFirebaseToBigQuery(options?: {
  dbRootNode?: string;
  meetingsRootNode?: string;
}): Promise<LakehouseSyncResult> {
  const startedAt = Date.now();
  const syncedAt = new Date(startedAt).toISOString();

  const sourceDbRoot = (options?.dbRootNode || DB_ROOT_NODE || PROD_DB_ROOT_NODE).trim();
  const sourceMeetingsRoot = (
    options?.meetingsRootNode ||
    (sourceDbRoot === PROD_DB_ROOT_NODE ? 'saho-meetings' : 'saho-meetings-test')
  ).trim();

  const { bigquery, projectId, datasetId, location } = getBigQueryContext();
  const dataset = await ensureDatasetExists(bigquery, datasetId, location);

  const [usersRaw, milestonesRaw, tasksRaw, archivesRaw, ticketsRaw, summariesRaw] =
    await Promise.all([
      readRtdbNode(`${sourceDbRoot}/users`),
      readRtdbNode(`${sourceDbRoot}/milestones`),
      readRtdbNode(`${sourceDbRoot}/tasks`),
      readRtdbNode(`${sourceDbRoot}/weeklyArchives`),
      readRtdbNode(`${sourceDbRoot}/tickets`),
      readRtdbNode(`${sourceMeetingsRoot}/summaries`),
    ]);

  // 1. dim_users (STRICTLY excludes PII: password, tempPassword, cccd, bankAccount, phone, email)
  const dimUsersRows = toCollectionEntries<User>(usersRaw).map(([key, u]) => ({
    user_id: String(u.id || key),
    account: String(u.account || ''),
    name: String(u.name || ''),
    role: String(u.role || 'Member'),
    specializations_json: JSON.stringify(Array.isArray(u.specializations) ? u.specializations : []),
    status: String(u.status || (u.disabled ? 'disabled' : 'active')),
    is_disabled: Boolean(u.disabled || u.status === 'disabled'),
    total_effort: toNumberOrZero(u.totalEffort),
    synced_at: syncedAt,
  }));

  // 2. dim_milestones
  const dimMilestonesRows = toCollectionEntries<Milestone>(milestonesRaw).map(([key, m]) => ({
    milestone_id: String(m.id || key),
    title: String(m.title || ''),
    module_code: m.moduleCode ? String(m.moduleCode) : null,
    role: m.role ? String(m.role) : null,
    status: String(m.status || 'Planned'),
    deadline: m.deadline ? String(m.deadline) : null,
    target_date: m.targetDate ? String(m.targetDate) : null,
    order_index: toIntOrNull(m.order),
    synced_at: syncedAt,
  }));

  // 3. fact_tasks
  const factTasksRows = toCollectionEntries<Task>(tasksRaw).map(([key, t]) => {
    const est = toNumberOrZero(t.estimatedEffort);
    const act = toNumberOrZero(t.actualEffort);
    return {
      task_id: String(t.id || key),
      code: t.code ? String(t.code) : null,
      title: String(t.title || ''),
      role: String(t.role || ''),
      milestone_id: t.milestoneId ? String(t.milestoneId) : null,
      status: String(t.status || 'To do'),
      priority: t.priority ? String(t.priority) : null,
      assignee_account: t.assigneeAccount ? String(t.assigneeAccount) : null,
      supporter_accounts_json: JSON.stringify(
        Array.isArray(t.supporterAccounts) ? t.supporterAccounts : []
      ),
      estimated_effort: est,
      actual_effort: act,
      effort_variance: Number((act - est).toFixed(4)),
      completion_pct: toNumberOrZero(t.completionPercentage),
      week_number: toIntOrNull(t.weekNumber),
      year: toIntOrNull(t.year),
      is_subtask: Boolean(t.isSubtask),
      is_parent_task: Boolean(t.isParentTask),
      subtask_parent_id: t.subtaskParentId ? String(t.subtaskParentId) : null,
      is_submitted_late: Boolean(t.isSubmittedLate),
      ticket_id: t.ticketId ? String(t.ticketId) : null,
      start_date: t.startDate ? String(t.startDate) : null,
      end_date: t.endDate ? String(t.endDate) : null,
      created_at: toIsoTimestampOrNull(t.createdAt),
      updated_at: toIsoTimestampOrNull(t.updatedAt),
      synced_at: syncedAt,
    };
  });

  // 4. fact_weekly_awards
  const factWeeklyAwardsRows: Record<string, unknown>[] = [];
  toCollectionEntries<WeeklyHistoryArchive>(archivesRaw).forEach(([key, arch]) => {
    const archiveId = String(arch.id || key);
    const year = toIntOrNull(arch.year);
    const weekNumber = toIntOrNull(arch.weekNumber);
    const weekKey = year && weekNumber ? `${year}-W${weekNumber}` : archiveId;
    const archivedAt = toIsoTimestampOrNull(arch.archivedAt);
    const awards = Array.isArray(arch.awards)
      ? arch.awards
      : arch.awards && typeof arch.awards === 'object'
      ? Object.values(arch.awards as Record<string, any>)
      : [];

    awards.forEach((aw) => {
      if (!aw || typeof aw !== 'object') return;
      factWeeklyAwardsRows.push({
        archive_id: archiveId,
        week_number: weekNumber,
        year,
        week_key: weekKey,
        account: String(aw.account || ''),
        user_name: String(aw.userName || ''),
        role: String(aw.role || 'Member'),
        total_effort: toNumberOrZero(aw.totalEffort),
        submitted_count: toIntOrNull(aw.submittedCount) ?? 0,
        total_tasks: toIntOrNull(aw.totalTasks) ?? 0,
        is_top_effort: Boolean(aw.isTopEffort),
        top_effort_rank: toIntOrNull(aw.topEffortRank),
        bonus_amount: toIntOrNull(aw.bonusAmount) ?? 0,
        is_late: Boolean(aw.isLate),
        is_missing_report: Boolean(aw.isMissingReport),
        is_late_submission: Boolean(aw.isLateSubmission),
        late_count: toIntOrNull(aw.lateCount) ?? 0,
        penalty_type: aw.penaltyType ? String(aw.penaltyType) : 'NONE',
        archived_at: archivedAt,
        synced_at: syncedAt,
      });
    });
  });

  // 5. fact_tickets
  const factTicketsRows = toCollectionEntries<Ticket>(ticketsRaw).map(([key, tk]) => {
    const createdIso = toIsoTimestampOrNull(tk.createdAt);
    const resolvedIso = toIsoTimestampOrNull(tk.resolvedAt);
    const closedIso = toIsoTimestampOrNull(tk.closedAt);
    let resolutionHours: number | null = null;
    if (createdIso && resolvedIso) {
      const diffMs = new Date(resolvedIso).getTime() - new Date(createdIso).getTime();
      if (Number.isFinite(diffMs) && diffMs >= 0) {
        resolutionHours = Number((diffMs / 3_600_000).toFixed(2));
      }
    }
    const commentsCount = Array.isArray(tk.comments)
      ? tk.comments.length
      : tk.comments && typeof tk.comments === 'object'
      ? Object.keys(tk.comments as Record<string, unknown>).length
      : 0;

    return {
      ticket_id: String(tk.id || key),
      code: tk.code ? String(tk.code) : null,
      title: String(tk.title || ''),
      from_role: tk.fromRole ? String(tk.fromRole) : null,
      from_account: tk.fromAccount ? String(tk.fromAccount) : null,
      to_role: tk.toRole ? String(tk.toRole) : null,
      assigned_to: tk.assignedTo ? String(tk.assignedTo) : null,
      priority: tk.priority ? String(tk.priority) : null,
      status: String(tk.status || 'Open'),
      related_milestone_id: tk.relatedMilestoneId ? String(tk.relatedMilestoneId) : null,
      related_task_id: tk.relatedTaskId ? String(tk.relatedTaskId) : null,
      created_at: createdIso,
      resolved_at: resolvedIso,
      closed_at: closedIso,
      resolution_hours: resolutionHours,
      comments_count: commentsCount,
      synced_at: syncedAt,
    };
  });

  // 6. fact_meeting_summaries
  const factMeetingRows = toCollectionEntries<MeetingSummaryRecord>(summariesRaw).map(([key, s]) => {
    const participants = Array.isArray(s.participants) ? s.participants : [];
    const decisions = Array.isArray(s.decisions) ? s.decisions : [];
    const actionItems = Array.isArray(s.actionItems) ? s.actionItems : [];
    return {
      summary_id: String(s.id || key),
      room_id: String(s.roomId || ''),
      room_title: String(s.roomTitle || ''),
      room_kind: String(s.roomKind || 'team'),
      role_code: s.roleCode ? String(s.roleCode) : null,
      schedule_id: s.scheduleId ? String(s.scheduleId) : null,
      schedule_date: s.scheduleDate ? String(s.scheduleDate) : null,
      schedule_topic: s.scheduleTopic ? String(s.scheduleTopic) : null,
      created_by_account: s.createdByAccount ? String(s.createdByAccount) : null,
      created_at: toIsoTimestampOrNull(s.createdAt),
      duration_sec: toIntOrNull(s.durationSec) ?? 0,
      participants_count: participants.length,
      participants_json: JSON.stringify(participants),
      decisions_count: decisions.length,
      action_items_count: actionItems.length,
      summary_text: s.summary ? String(s.summary) : null,
      synced_at: syncedAt,
    };
  });

  const tableLoads: Array<[LakehouseTableName, Record<string, unknown>[]]> = [
    ['dim_users', dimUsersRows],
    ['dim_milestones', dimMilestonesRows],
    ['fact_tasks', factTasksRows],
    ['fact_weekly_awards', factWeeklyAwardsRows],
    ['fact_tickets', factTicketsRows],
    ['fact_meeting_summaries', factMeetingRows],
  ];

  const results = await Promise.all(
    tableLoads.map(([name, rows]) => loadTableFromRows(dataset, name, rows))
  );

  return {
    ok: true,
    projectId,
    datasetId,
    location,
    sourceDbRoot,
    sourceMeetingsRoot,
    syncedAt,
    durationMs: Date.now() - startedAt,
    tables: results,
  };
}

export async function getLakehouseStatus(): Promise<LakehouseStatusResult> {
  const summary = getLakehouseConfigSummary();
  const emptyTables: LakehouseTableStatus[] = LAKEHOUSE_TABLE_NAMES.map((name) => ({
    name,
    exists: false,
    numRows: 0,
    numBytes: 0,
    lastModifiedTime: null,
  }));

  if (!summary.configured) {
    return {
      ...summary,
      connected: false,
      datasetExists: false,
      tables: emptyTables,
      error:
        'Chưa cấu hình Service Account (BIGQUERY_SERVICE_ACCOUNT, FIREBASE_SERVICE_ACCOUNT hoặc file local securekey.json).',
    };
  }

  try {
    const { bigquery, datasetId } = getBigQueryContext();
    const dataset = bigquery.dataset(datasetId);
    const [datasetExists] = await dataset.exists();

    if (!datasetExists) {
      return {
        ...summary,
        connected: true,
        datasetExists: false,
        tables: emptyTables,
      };
    }

    const tables = await Promise.all(
      LAKEHOUSE_TABLE_NAMES.map(async (name): Promise<LakehouseTableStatus> => {
        const table = dataset.table(name);
        const [exists] = await table.exists();
        if (!exists) {
          return {
            name,
            exists: false,
            numRows: 0,
            numBytes: 0,
            lastModifiedTime: null,
          };
        }
        const [meta] = await table.getMetadata();
        return {
          name,
          exists: true,
          numRows: Number(meta?.numRows || 0),
          numBytes: Number(meta?.numBytes || 0),
          lastModifiedTime: meta?.lastModifiedTime
            ? toIsoTimestampOrNull(Number(meta.lastModifiedTime))
            : null,
        };
      })
    );

    return {
      ...summary,
      connected: true,
      datasetExists: true,
      tables,
    };
  } catch (err: any) {
    return {
      ...summary,
      connected: false,
      datasetExists: false,
      tables: emptyTables,
      error: err?.message || 'Không thể kết nối Google BigQuery.',
    };
  }
}

export async function queryLakehouseAnalytics(): Promise<LakehouseAnalyticsResult> {
  const { bigquery, projectId, datasetId, location } = getBigQueryContext();
  const tablePrefix = `\`${projectId}.${datasetId}\``;

  const runQuery = async <T>(sql: string): Promise<{ rows: T[]; bytesProcessed: number }> => {
    const [job] = await bigquery.createQueryJob({
      query: sql,
      location,
      useLegacySql: false,
    });
    const [rows] = await job.getQueryResults();
    const [meta] = await job.getMetadata();
    const bytesProcessed = Number(
      meta?.statistics?.query?.totalBytesProcessed ||
        meta?.statistics?.totalBytesProcessed ||
        0
    );
    return {
      rows: rows as T[],
      bytesProcessed: Number.isFinite(bytesProcessed) ? bytesProcessed : 0,
    };
  };

  const weeklyEffortSql = `
    SELECT
      year,
      week_number,
      ROUND(SUM(total_effort), 2) AS total_effort,
      COUNT(DISTINCT account) AS active_members,
      ROUND(AVG(total_effort), 2) AS avg_effort_per_member,
      COUNTIF(is_late) AS late_members
    FROM ${tablePrefix}.fact_weekly_awards
    WHERE year IS NOT NULL AND week_number IS NOT NULL
    GROUP BY year, week_number
    ORDER BY year DESC, week_number DESC
    LIMIT 52
  `;

  const roleVarianceSql = `
    SELECT
      COALESCE(NULLIF(role, ''), 'Unassigned') AS role,
      COUNT(*) AS task_count,
      ROUND(SUM(estimated_effort), 2) AS total_estimated,
      ROUND(SUM(actual_effort), 2) AS total_actual,
      ROUND(SUM(effort_variance), 2) AS total_variance,
      ROUND(AVG(completion_pct), 1) AS avg_completion_pct,
      COUNTIF(actual_effort > estimated_effort AND estimated_effort > 0) AS overrun_tasks
    FROM ${tablePrefix}.fact_tasks
    WHERE is_parent_task IS NOT TRUE
    GROUP BY role
    ORDER BY total_variance DESC
  `;

  const ticketFlowSql = `
    SELECT
      COALESCE(NULLIF(from_role, ''), 'Unknown') AS from_role,
      COALESCE(NULLIF(to_role, ''), 'Unknown') AS to_role,
      COUNT(*) AS ticket_count,
      COUNTIF(status IN ('Resolved', 'Closed')) AS resolved_count,
      ROUND(AVG(resolution_hours), 1) AS avg_resolution_hours
    FROM ${tablePrefix}.fact_tickets
    GROUP BY from_role, to_role
    ORDER BY ticket_count DESC
    LIMIT 50
  `;

  const meetingLoadSql = `
    SELECT
      COALESCE(NULLIF(role_code, ''), room_kind, 'other') AS group_key,
      COUNT(*) AS meeting_count,
      ROUND(SUM(duration_sec) / 3600.0, 2) AS total_duration_hours,
      SUM(action_items_count) AS total_action_items
    FROM ${tablePrefix}.fact_meeting_summaries
    GROUP BY group_key
    ORDER BY total_duration_hours DESC
  `;

  const [weekly, roleVar, ticketFlow, meetingLoad] = await Promise.all([
    runQuery<LakehouseAnalyticsResult['weeklyEffortTrend'][number]>(weeklyEffortSql),
    runQuery<LakehouseAnalyticsResult['estimateVsActualByRole'][number]>(roleVarianceSql),
    runQuery<LakehouseAnalyticsResult['crossRoleTicketFlow'][number]>(ticketFlowSql),
    runQuery<LakehouseAnalyticsResult['meetingLoadByRole'][number]>(meetingLoadSql),
  ]);

  return {
    projectId,
    datasetId,
    location,
    queriedAt: new Date().toISOString(),
    totalBytesProcessed:
      weekly.bytesProcessed +
      roleVar.bytesProcessed +
      ticketFlow.bytesProcessed +
      meetingLoad.bytesProcessed,
    weeklyEffortTrend: weekly.rows,
    estimateVsActualByRole: roleVar.rows,
    crossRoleTicketFlow: ticketFlow.rows,
    meetingLoadByRole: meetingLoad.rows,
  };
}

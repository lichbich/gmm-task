import { NextRequest, NextResponse } from 'next/server';
import { syncFirebaseToBigQuery } from '@/lib/bigqueryLakehouse';
import { DB_ROOT_NODE, FIREBASE_DATABASE_URL, PROD_DB_ROOT_NODE } from '@/lib/firebase';
import {
  checkUserSystemPermission,
  type SystemPermissionsMatrix,
} from '@/lib/permissionsHelper';
import type { User } from '@/types/task';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function extractProvidedSecret(req: NextRequest): string {
  const authHeader = req.headers.get('authorization')?.trim() || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  const headerSecret = req.headers.get('x-lakehouse-secret')?.trim();
  if (headerSecret) return headerSecret;
  return req.nextUrl.searchParams.get('secret')?.trim() || '';
}

async function verifyUserCanSyncLakehouse(
  account: string,
  dbRootNode: string
): Promise<boolean> {
  const cleanAcc = account.trim().toLowerCase();
  if (!cleanAcc) return false;
  try {
    const [usersRes, permsRes] = await Promise.all([
      fetch(`${FIREBASE_DATABASE_URL}/${dbRootNode}/users.json`, { cache: 'no-store' }),
      fetch(`${FIREBASE_DATABASE_URL}/${dbRootNode}/systemPermissions.json`, { cache: 'no-store' }),
    ]);
    if (!usersRes.ok) return false;
    const usersRaw = await usersRes.json();
    const permsRaw = permsRes.ok ? ((await permsRes.json()) as SystemPermissionsMatrix | null) : null;

    const usersList: User[] = Array.isArray(usersRaw)
      ? usersRaw.filter(Boolean)
      : usersRaw && typeof usersRaw === 'object'
      ? Object.values(usersRaw)
      : [];

    const matched = usersList.find(
      (u) => u && typeof u.account === 'string' && u.account.trim().toLowerCase() === cleanAcc
    );
    if (!matched || matched.disabled || matched.status === 'disabled') return false;

    return checkUserSystemPermission(matched, 'lakehouse_dashboard', permsRaw);
  } catch (err) {
    console.warn('[Lakehouse/Sync] Permission check failed:', err);
    return false;
  }
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    dbRootNode?: string;
    meetingsRootNode?: string;
    requestedByAccount?: string;
  };

  const requestedDbRoot =
    typeof body?.dbRootNode === 'string' && body.dbRootNode.trim()
      ? body.dbRootNode.trim()
      : DB_ROOT_NODE;
  const requestedMeetingsRoot =
    typeof body?.meetingsRootNode === 'string' && body.meetingsRootNode.trim()
      ? body.meetingsRootNode.trim()
      : requestedDbRoot === PROD_DB_ROOT_NODE
      ? 'saho-meetings'
      : 'saho-meetings-test';

  const configuredSecret = process.env.BIGQUERY_SYNC_SECRET?.trim();
  const providedSecret = extractProvidedSecret(req);
  let authorized = false;

  if (configuredSecret && providedSecret && providedSecret === configuredSecret) {
    authorized = true;
  }

  if (!authorized && typeof body?.requestedByAccount === 'string' && body.requestedByAccount.trim()) {
    authorized = await verifyUserCanSyncLakehouse(body.requestedByAccount, requestedDbRoot);
  }

  if (!authorized && !configuredSecret && process.env.NODE_ENV !== 'production') {
    authorized = true;
  }

  if (!authorized) {
    return NextResponse.json(
      {
        error:
          'Unauthorized: cần BIGQUERY_SYNC_SECRET hoặc tài khoản có quyền "Dashboard Phân Tích Lakehouse" để đồng bộ.',
      },
      { status: 401 }
    );
  }

  try {
    const result = await syncFirebaseToBigQuery({
      dbRootNode: requestedDbRoot,
      meetingsRootNode: requestedMeetingsRoot,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err: any) {
    console.error('[Lakehouse/Sync] Error:', err);
    return NextResponse.json(
      {
        ok: false,
        error: err?.message || 'Đồng bộ dữ liệu sang Google BigQuery thất bại.',
      },
      { status: 500 }
    );
  }
}

import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { DB_ROOT_NODE, FIREBASE_DATABASE_URL } from '@/lib/firebase';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FIREBASE_REST_URL = `${FIREBASE_DATABASE_URL}/${DB_ROOT_NODE}`;
const HANDOFF_TTL_MS = 90_000; // 90 seconds single-use window

const ALLOWED_ISSUE_HOSTS = new Set([
  'gmm-task.vercel.app',
  'sahotask.site',
  'www.sahotask.site',
  'localhost',
  '127.0.0.1',
]);

const ALLOWED_CONSUME_HOSTS = new Set([
  'www.sahotask.site',
  'sahotask.site',
  'localhost',
  '127.0.0.1',
]);

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getRequestHost(req: NextRequest): string {
  const origin = req.headers.get('origin');
  if (origin) {
    try {
      return new URL(origin).hostname.toLowerCase();
    } catch {
      // ignore invalid origin
    }
  }
  const hostHeader = req.headers.get('x-forwarded-host') || req.headers.get('host') || '';
  return hostHeader.split(':')[0].trim().toLowerCase();
}

async function fetchUserByIdOrAccount(userId: string, account?: string): Promise<any | null> {
  if (userId) {
    try {
      const directRes = await fetch(
        `${FIREBASE_REST_URL}/users/${encodeURIComponent(userId)}.json`,
        { cache: 'no-store' }
      );
      if (directRes.ok) {
        const u = await directRes.json();
        if (u && typeof u === 'object' && u.account) return u;
      }
    } catch {
      // Fallback to collection lookup
    }
  }

  try {
    const allRes = await fetch(`${FIREBASE_REST_URL}/users.json`, { cache: 'no-store' });
    if (!allRes.ok) return null;
    const allUsers = await allRes.json();
    if (!allUsers || typeof allUsers !== 'object') return null;
    const accLower = (account || '').trim().toLowerCase();
    return (
      Object.values(allUsers).find((u: any) => {
        if (!u || typeof u !== 'object') return false;
        if (userId && u.id === userId) return true;
        return Boolean(accLower && String(u.account || '').trim().toLowerCase() === accLower);
      }) || null
    );
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || '').trim();
    const reqHost = getRequestHost(req);

    if (action === 'issue') {
      if (reqHost && !ALLOWED_ISSUE_HOSTS.has(reqHost) && !reqHost.endsWith('.vercel.app')) {
        return NextResponse.json({ success: false, error: 'Origin không hợp lệ.' }, { status: 403 });
      }

      const userId = String(body?.userId || '').trim();
      const account = String(body?.account || '').trim();
      const storedPassword = String(body?.password || '');

      if (!userId || !account || !storedPassword) {
        return NextResponse.json(
          { success: false, error: 'Thiếu thông tin phiên đăng nhập cần chuyển.' },
          { status: 400 }
        );
      }

      const authUser = await fetchUserByIdOrAccount(userId, account);
      if (!authUser) {
        return NextResponse.json({ success: false, error: 'Không tìm thấy tài khoản.' }, { status: 404 });
      }

      if (authUser.disabled || authUser.status === 'disabled') {
        return NextResponse.json({ success: false, error: 'Tài khoản đã bị vô hiệu hóa.' }, { status: 403 });
      }

      if (String(authUser.account || '').trim().toLowerCase() !== account.toLowerCase()) {
        return NextResponse.json({ success: false, error: 'Thông tin tài khoản không khớp.' }, { status: 403 });
      }

      const dbPass = String(authUser.password || '');
      const hashedCandidate = sha256Hex(storedPassword);
      const isPasswordValid =
        dbPass.length > 0 &&
        (timingSafeEqualStr(storedPassword, dbPass) || timingSafeEqualStr(hashedCandidate, dbPass));

      if (!isPasswordValid) {
        return NextResponse.json({ success: false, error: 'Phiên đăng nhập cũ đã hết hiệu lực.' }, { status: 401 });
      }

      const token = crypto.randomBytes(32).toString('base64url');
      const tokenHash = sha256Hex(token);
      const now = Date.now();

      // Sanitize optional personal Quick Resources payload carried over from legacy domain localStorage
      const rawQr = body?.quickResources;
      const incomingPinned: string[] = Array.isArray(rawQr?.pinnedIds)
        ? Array.from(
            new Set(
              rawQr.pinnedIds
                .filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
                .slice(0, 200)
            )
          )
        : [];
      const incomingLinks = Array.isArray(rawQr?.customLinks)
        ? rawQr.customLinks
            .filter(
              (l: any) =>
                l &&
                typeof l === 'object' &&
                typeof l.name === 'string' &&
                typeof l.url === 'string' &&
                l.name.trim() &&
                l.url.trim()
            )
            .slice(0, 200)
            .map((l: any) => ({
              id: String(l.id || `cql-${now}`),
              name: String(l.name).trim(),
              url: String(l.url).trim(),
              ...(l.tool ? { tool: String(l.tool).trim() } : {}),
              ...(l.note ? { note: String(l.note).trim() } : {}),
              createdAt: String(l.createdAt || new Date(now).toISOString()),
            }))
        : [];

      const quickResources =
        incomingPinned.length > 0 || incomingLinks.length > 0
          ? { pinnedIds: incomingPinned, customLinks: incomingLinks }
          : undefined;

      // Also persist carried Quick Resources directly into Firebase under userQuickResources/<account>
      if (quickResources) {
        const accKey = String(authUser.account || '')
          .trim()
          .toLowerCase()
          .replace(/[.#$/\[\]\s]/g, '_');
        if (accKey) {
          try {
            const qrUrl = `${FIREBASE_REST_URL}/userQuickResources/${encodeURIComponent(accKey)}.json`;
            const existingQrRes = await fetch(qrUrl, { cache: 'no-store' });
            const existingQr = existingQrRes.ok ? await existingQrRes.json() : null;
            const existingPinned: string[] = Array.isArray(existingQr?.pinnedIds)
              ? existingQr.pinnedIds.filter((x: unknown): x is string => typeof x === 'string')
              : [];
            const existingLinks: any[] = Array.isArray(existingQr?.customLinks)
              ? existingQr.customLinks
              : [];
            const mergedPinned = Array.from(new Set([...existingPinned, ...incomingPinned]));
            const seenUrls = new Set(
              existingLinks.map((l) => String(l?.url || '').trim().toLowerCase())
            );
            const mergedLinks = [
              ...existingLinks,
              ...incomingLinks.filter((l: any) => !seenUrls.has(l.url.toLowerCase())),
            ];
            await fetch(qrUrl, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                pinnedIds: mergedPinned,
                customLinks: mergedLinks,
                updatedAt: new Date(now).toISOString(),
              }),
              cache: 'no-store',
            });
          } catch {
            // Non-blocking: handoff still carries quickResources in token record
          }
        }
      }

      const saveRes = await fetch(
        `${FIREBASE_REST_URL}/authHandoffs/${encodeURIComponent(tokenHash)}.json`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: authUser.id,
            account: authUser.account,
            createdAt: now,
            expiresAt: now + HANDOFF_TTL_MS,
            ...(quickResources ? { quickResources } : {}),
          }),
          cache: 'no-store',
        }
      );

      if (!saveRes.ok) {
        return NextResponse.json(
          { success: false, error: 'Không thể khởi tạo mã chuyển phiên.' },
          { status: 500 }
        );
      }

      return NextResponse.json({ success: true, token });
    }

    if (action === 'consume') {
      if (reqHost && !ALLOWED_CONSUME_HOSTS.has(reqHost) && !reqHost.endsWith('.vercel.app')) {
        return NextResponse.json({ success: false, error: 'Origin không hợp lệ.' }, { status: 403 });
      }

      const token = String(body?.token || '').trim();
      if (!/^[A-Za-z0-9_-]{20,128}$/.test(token)) {
        return NextResponse.json({ success: false, error: 'Mã chuyển phiên không hợp lệ.' }, { status: 400 });
      }

      const tokenHash = sha256Hex(token);
      const recordUrl = `${FIREBASE_REST_URL}/authHandoffs/${encodeURIComponent(tokenHash)}.json`;

      const recordRes = await fetch(recordUrl, { cache: 'no-store' });
      const record = recordRes.ok ? await recordRes.json() : null;

      // Immediately burn the one-time token (strict single-use anti-replay)
      await fetch(recordUrl, { method: 'DELETE', cache: 'no-store' }).catch(() => {});

      if (!record || typeof record !== 'object' || !record.userId) {
        return NextResponse.json(
          { success: false, error: 'Mã chuyển phiên không tồn tại hoặc đã được sử dụng.' },
          { status: 404 }
        );
      }

      if (Date.now() > Number(record.expiresAt || 0)) {
        return NextResponse.json(
          { success: false, error: 'Mã chuyển phiên đã hết hạn.' },
          { status: 410 }
        );
      }

      const freshUser = await fetchUserByIdOrAccount(String(record.userId), String(record.account || ''));
      if (!freshUser || freshUser.disabled || freshUser.status === 'disabled') {
        return NextResponse.json(
          { success: false, error: 'Tài khoản không còn hoạt động.' },
          { status: 403 }
        );
      }

      return NextResponse.json({
        success: true,
        user: freshUser,
        ...(record.quickResources ? { quickResources: record.quickResources } : {}),
      });
    }

    return NextResponse.json({ success: false, error: 'Invalid action' }, { status: 400 });
  } catch (err: any) {
    console.error('[api/auth/handoff] Error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Lỗi chuyển phiên đăng nhập.' },
      { status: 500 }
    );
  }
}

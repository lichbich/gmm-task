import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function isLocalhost(req: NextRequest): boolean {
  const host = (req.headers.get('host') || '').toLowerCase();
  return (
    host.startsWith('localhost:') ||
    host === 'localhost' ||
    host.startsWith('127.0.0.1:') ||
    host === '127.0.0.1'
  );
}

export async function GET(req: NextRequest) {
  if (!isLocalhost(req)) {
    return NextResponse.json(
      { error: 'Endpoint thiết lập OAuth này chỉ hoạt động trên localhost.' },
      { status: 403 }
    );
  }

  const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID?.trim();
  if (!clientId) {
    return new NextResponse(
      `<!doctype html><html lang="vi"><meta charset="utf-8"><body style="font-family:sans-serif;padding:32px;max-width:600px;margin:0 auto;">
      <h2>Thiếu GOOGLE_CALENDAR_CLIENT_ID trong .env.local</h2>
      <p>Vui lòng thêm <code>GOOGLE_CALENDAR_CLIENT_ID</code> và <code>GOOGLE_CALENDAR_CLIENT_SECRET</code> vào file <code>.env.local</code>, khởi động lại <code>npm run dev</code>, rồi mở lại trang này.</p>
      </body></html>`,
      { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  const redirectUri = `${req.nextUrl.origin}/api/meetings/google-calendar/callback`;
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'https://www.googleapis.com/auth/calendar.events');
  authUrl.searchParams.set('access_type', 'offline');
  authUrl.searchParams.set('prompt', 'consent');

  return NextResponse.redirect(authUrl.toString());
}

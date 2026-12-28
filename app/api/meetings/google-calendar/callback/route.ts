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

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function GET(req: NextRequest) {
  if (!isLocalhost(req)) {
    return NextResponse.json(
      { error: 'Endpoint thiết lập OAuth này chỉ hoạt động trên localhost.' },
      { status: 403 }
    );
  }

  const code = req.nextUrl.searchParams.get('code');
  const oauthError = req.nextUrl.searchParams.get('error');

  if (oauthError) {
    return new NextResponse(
      `<!doctype html><html lang="vi"><meta charset="utf-8"><body style="font-family:sans-serif;padding:32px;max-width:640px;margin:0 auto;">
      <h2>Đã hủy hoặc lỗi xác thực Google</h2><p>${escapeHtml(oauthError)}</p></body></html>`,
      { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  if (!code) {
    return new NextResponse(
      `<!doctype html><html lang="vi"><meta charset="utf-8"><body style="font-family:sans-serif;padding:32px;max-width:640px;margin:0 auto;">
      <h2>Thiếu authorization code từ Google.</h2></body></html>`,
      { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return new NextResponse(
      `<!doctype html><html lang="vi"><meta charset="utf-8"><body style="font-family:sans-serif;padding:32px;max-width:640px;margin:0 auto;">
      <h2>Thiếu GOOGLE_CALENDAR_CLIENT_ID hoặc GOOGLE_CALENDAR_CLIENT_SECRET trong .env.local</h2></body></html>`,
      { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  const redirectUri = `${req.nextUrl.origin}/api/meetings/google-calendar/callback`;
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }).toString(),
    cache: 'no-store',
  });

  const data = (await tokenRes.json().catch(() => null)) as {
    refresh_token?: string;
    error?: string;
    error_description?: string;
  } | null;

  if (!tokenRes.ok || !data?.refresh_token) {
    return new NextResponse(
      `<!doctype html><html lang="vi"><meta charset="utf-8"><body style="font-family:sans-serif;padding:32px;max-width:640px;margin:0 auto;">
      <h2>Không lấy được refresh_token</h2>
      <pre style="background:#f1f5f9;padding:12px;border-radius:8px;overflow:auto;">${escapeHtml(
        JSON.stringify(data || { status: tokenRes.status }, null, 2)
      )}</pre>
      <p>Gợi ý: thử truy cập lại <code>/api/meetings/google-calendar/auth</code> (đã bật <code>prompt=consent</code>).</p>
      </body></html>`,
      { status: 400, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }

  const safeToken = escapeHtml(data.refresh_token);
  const envLine = `GOOGLE_CALENDAR_REFRESH_TOKEN=${safeToken}`;

  return new NextResponse(
    `<!doctype html><html lang="vi"><meta charset="utf-8">
    <title>Google Calendar Refresh Token</title>
    <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:40px 20px;background:#F3F4F7;color:#1D202A;">
      <div style="max-width:680px;margin:0 auto;background:#fff;border:1px solid #E8E9EF;border-radius:14px;padding:24px;">
        <h2 style="margin:0 0 8px;">Kết nối Google Calendar thành công</h2>
        <p style="margin:0 0 16px;font-size:14px;color:#5B6070;">
          Sao chép dòng bên dưới dán vào <code>.env.local</code> và thêm biến <code>GOOGLE_CALENDAR_REFRESH_TOKEN</code> lên Vercel Environment Variables (cả Production &amp; Preview):
        </p>
        <textarea id="tok" readonly style="width:100%;height:88px;padding:12px;border:1px solid #CBD5E1;border-radius:8px;font-family:ui-monospace,monospace;font-size:12.5px;box-sizing:border-box;">${envLine}</textarea>
        <div style="margin-top:12px;display:flex;gap:8px;align-items:center;">
          <button id="copyBtn" onclick="navigator.clipboard.writeText(document.getElementById('tok').value).then(()=>{this.textContent='Đã sao chép!'})" style="padding:9px 16px;background:#1890FF;color:#fff;border:0;border-radius:8px;font-weight:600;cursor:pointer;">Sao chép</button>
          <span style="font-size:12px;color:#838899;">Không commit token này lên GitHub.</span>
        </div>
      </div>
    </body></html>`,
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

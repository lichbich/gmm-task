import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SFU_BASE = 'https://rtc.live.cloudflare.com/v1/apps';
const SESSION_ID_REGEX = /^[a-zA-Z0-9_-]{8,160}$/;

type SfuAction =
  | 'new-session'
  | 'init-and-add-tracks'
  | 'add-tracks'
  | 'renegotiate'
  | 'close-tracks';

export async function POST(request: NextRequest) {
  const appId = process.env.CLOUDFLARE_SFU_APP_ID?.trim();
  const appToken = process.env.CLOUDFLARE_SFU_APP_TOKEN?.trim();

  if (!appId || !appToken) {
    return NextResponse.json(
      { error: 'Chưa cấu hình CLOUDFLARE_SFU_APP_ID / CLOUDFLARE_SFU_APP_TOKEN trên server.' },
      { status: 500 }
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const action = body?.action as SfuAction | undefined;
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId.trim() : '';

    if (!action) {
      return NextResponse.json({ error: 'Missing action' }, { status: 400 });
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${appToken}`,
    };

    let url = '';
    let method: 'POST' | 'PUT' = 'POST';
    let payload: string | undefined;

    if (action === 'init-and-add-tracks') {
      // Combined server-side action: creates a new Cloudflare SFU session AND adds tracks
      // in ONE Vercel serverless invocation (cuts API invocations by 50% on join/subscribe).
      const newSessionRes = await fetch(
        `${SFU_BASE}/${encodeURIComponent(appId)}/sessions/new`,
        {
          method: 'POST',
          headers,
          signal: AbortSignal.timeout(10000),
        }
      );
      const newSessionData = await newSessionRes.json().catch(() => ({}));
      if (!newSessionRes.ok || !newSessionData?.sessionId) {
        return NextResponse.json(
          {
            error:
              newSessionData?.errorDescription ||
              newSessionData?.error ||
              `Cloudflare SFU new-session HTTP ${newSessionRes.status}`,
            details: newSessionData,
          },
          { status: newSessionRes.status || 500 }
        );
      }

      const createdSessionId = String(newSessionData.sessionId);
      const reqObj: Record<string, any> = {
        tracks: Array.isArray(body.tracks) ? body.tracks : [],
      };
      if (body.sessionDescription) {
        reqObj.sessionDescription = body.sessionDescription;
      }

      const tracksRes = await fetch(
        `${SFU_BASE}/${encodeURIComponent(appId)}/sessions/${encodeURIComponent(createdSessionId)}/tracks/new`,
        {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(reqObj),
          signal: AbortSignal.timeout(12000),
        }
      );
      const tracksData = await tracksRes.json().catch(() => ({}));
      if (!tracksRes.ok) {
        return NextResponse.json(
          {
            error:
              tracksData?.errorDescription ||
              tracksData?.error ||
              `Cloudflare SFU tracks HTTP ${tracksRes.status}`,
            details: tracksData,
            sessionId: createdSessionId,
          },
          { status: tracksRes.status }
        );
      }

      return NextResponse.json(
        {
          sessionId: createdSessionId,
          ...tracksData,
        },
        { status: 200 }
      );
    }

    if (action === 'new-session') {
      url = `${SFU_BASE}/${encodeURIComponent(appId)}/sessions/new`;
      method = 'POST';
      // Cloudflare SFU /sessions/new accepts an empty body (or optional sessionDescription)
      if (body.sessionDescription) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify({ sessionDescription: body.sessionDescription });
      }
    } else {
      if (!SESSION_ID_REGEX.test(sessionId)) {
        return NextResponse.json({ error: 'Invalid sessionId' }, { status: 400 });
      }
      headers['Content-Type'] = 'application/json';

      if (action === 'add-tracks') {
        url = `${SFU_BASE}/${encodeURIComponent(appId)}/sessions/${encodeURIComponent(sessionId)}/tracks/new`;
        method = 'POST';
        const reqObj: Record<string, any> = {
          tracks: Array.isArray(body.tracks) ? body.tracks : [],
        };
        if (body.sessionDescription) {
          reqObj.sessionDescription = body.sessionDescription;
        }
        payload = JSON.stringify(reqObj);
      } else if (action === 'renegotiate') {
        url = `${SFU_BASE}/${encodeURIComponent(appId)}/sessions/${encodeURIComponent(sessionId)}/renegotiate`;
        method = 'PUT';
        payload = JSON.stringify({
          sessionDescription: body.sessionDescription,
        });
      } else if (action === 'close-tracks') {
        url = `${SFU_BASE}/${encodeURIComponent(appId)}/sessions/${encodeURIComponent(sessionId)}/tracks/close`;
        method = 'PUT';
        const reqObj: Record<string, any> = {
          tracks: Array.isArray(body.tracks) ? body.tracks : [],
          force: Boolean(body.force),
        };
        if (body.sessionDescription) {
          reqObj.sessionDescription = body.sessionDescription;
        }
        payload = JSON.stringify(reqObj);
      } else {
        return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
      }
    }

    const cfRes = await fetch(url, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(12000),
    });

    const data = await cfRes.json().catch(() => ({}));
    if (!cfRes.ok) {
      return NextResponse.json(
        {
          error: data?.errorDescription || data?.error || `Cloudflare SFU HTTP ${cfRes.status}`,
          details: data,
        },
        { status: cfRes.status }
      );
    }

    return NextResponse.json(data, { status: 200 });
  } catch (err: any) {
    console.error('[Meetings/SFU] Proxy error:', err);
    return NextResponse.json(
      { error: err?.message || 'Lỗi kết nối Cloudflare SFU' },
      { status: 500 }
    );
  }
}

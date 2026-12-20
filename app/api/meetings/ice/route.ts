import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FALLBACK_ICE_SERVERS = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
];

export async function POST() {
  const turnKeyId = process.env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const turnApiToken = process.env.CLOUDFLARE_TURN_API_TOKEN?.trim();

  if (!turnKeyId || !turnApiToken) {
    return NextResponse.json({
      iceServers: FALLBACK_ICE_SERVERS,
      turnEnabled: false,
    });
  }

  try {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(turnKeyId)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${turnApiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: 43200 }), // 12 hours
        signal: AbortSignal.timeout(8000),
      }
    );

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.iceServers) {
      console.warn('[Meetings/ICE] Cloudflare TURN returned non-OK:', res.status);
      return NextResponse.json({
        iceServers: FALLBACK_ICE_SERVERS,
        turnEnabled: false,
      });
    }

    return NextResponse.json({
      iceServers: data.iceServers,
      turnEnabled: true,
    });
  } catch (err) {
    console.warn('[Meetings/ICE] Failed to issue TURN credentials:', err);
    return NextResponse.json({
      iceServers: FALLBACK_ICE_SERVERS,
      turnEnabled: false,
    });
  }
}

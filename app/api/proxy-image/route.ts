import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_PROXY_BYTES = 25 * 1024 * 1024; // 25MB safety cap
const FETCH_TIMEOUT_MS = 8_000;
const MAX_FETCH_ATTEMPTS = 2;

function isPrivateOrDisallowedHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // Block IPv4 loopback, private RFC1918, link-local / cloud metadata (169.254.x.x), and CGNAT
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  // Block IPv6 private/link-local literals
  if (host.includes(':') && (/^(fc|fd|fe8|fe9|fea|feb|::ffff:127\.|::ffff:10\.|::ffff:192\.168\.|::ffff:169\.254\.)/i.test(host))) {
    return true;
  }
  return false;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const imageUrl = searchParams.get('url');

    if (!imageUrl) {
      return NextResponse.json({ error: 'Missing image url parameter' }, { status: 400 });
    }

    let parsed: URL;
    try {
      parsed = new URL(imageUrl);
    } catch {
      return NextResponse.json({ error: 'Invalid URL format' }, { status: 400 });
    }

    // Security check: only allow http/https protocols and public hostnames (anti-SSRF)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return NextResponse.json({ error: 'Invalid protocol' }, { status: 400 });
    }
    if (isPrivateOrDisallowedHost(parsed.hostname)) {
      return NextResponse.json({ error: 'Disallowed target host' }, { status: 403 });
    }

    // Fetch binary from source with timeout and 1 automatic retry on transient timeout/5xx
    let response: Response | null = null;
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      try {
        const res = await fetch(imageUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
          },
        });
        response = res;
        if (res.ok || (res.status >= 400 && res.status < 500)) {
          break;
        }
      } catch (err: any) {
        lastError = err;
        // Don't burn another 8s if the upstream already timed out (AbortError)
        if (err?.name === 'AbortError') {
          break;
        }
      } finally {
        clearTimeout(timeoutId);
      }
    }

    if (!response) {
      throw lastError || new Error('Upstream image fetch failed');
    }

    if (!response.ok) {
      return NextResponse.json(
        { error: `Source returned HTTP ${response.status}` },
        { status: response.status }
      );
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_PROXY_BYTES) {
      return NextResponse.json({ error: 'Image exceeds maximum allowed size' }, { status: 413 });
    }

    const contentType = response.headers.get('content-type') || 'application/octet-stream';
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > MAX_PROXY_BYTES) {
      return NextResponse.json({ error: 'Image exceeds maximum allowed size' }, { status: 413 });
    }

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(buffer.byteLength),
        // Cache at browser + Vercel Edge CDN globally so subsequent views hit Edge POP in ~30-100ms
        // without re-invoking the serverless function or re-fetching from ImgBB/Catbox.
        'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable',
        'CDN-Cache-Control': 'public, s-maxage=31536000, stale-while-revalidate=86400, immutable',
        'Vercel-CDN-Cache-Control': 'public, s-maxage=31536000, immutable',
        'Access-Control-Allow-Origin': '*',
      },
    });
  } catch (err: any) {
    console.error('Error in /api/proxy-image:', err);
    return NextResponse.json({ error: err?.message || 'Proxy error' }, { status: 500 });
  }
}

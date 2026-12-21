import { NextRequest, NextResponse } from 'next/server';

export interface LinkPreviewMetadata {
  url: string;
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
  favicon?: string;
  hostname: string;
}

const MAX_HTML_BYTES = 80 * 1024; // Only read first 80KB (head metadata)
const FETCH_TIMEOUT_MS = 4500;

function isPrivateOrBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().trim();
  if (
    !h ||
    h === 'localhost' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  // Block IPv4 private / loopback / link-local ranges
  const ipv4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  // Block raw IPv6 literals
  if (h.startsWith('[') || h.includes(':')) {
    return true;
  }
  return false;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return '';
      }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return '';
      }
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveAbsoluteUrl(candidate: string | undefined, baseUrl: string): string | undefined {
  if (!candidate) return undefined;
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.startsWith('data:')) return undefined;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
      return resolved.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function parseMetaTags(html: string, baseUrl: string, hostname: string): LinkPreviewMetadata {
  const headMatch = html.match(/<head[\s\S]*?<\/head>/i);
  const head = headMatch ? headMatch[0] : html;

  const metaMap = new Map<string, string>();
  const metaTagRegex = /<meta\s+[^>]*>/gi;
  let m: RegExpExecArray | null;

  while ((m = metaTagRegex.exec(head)) !== null) {
    const tag = m[0];
    const keyMatch = tag.match(/(?:property|name)\s*=\s*["']([^"']+)["']/i);
    const contentMatch = tag.match(/content\s*=\s*["']([^"']*)["']/i);
    if (keyMatch && contentMatch) {
      const key = keyMatch[1].toLowerCase().trim();
      const val = decodeHtmlEntities(contentMatch[1]);
      if (val && !metaMap.has(key)) {
        metaMap.set(key, val);
      }
    }
  }

  let title =
    metaMap.get('og:title') ||
    metaMap.get('twitter:title') ||
    metaMap.get('title');

  if (!title) {
    const titleTag = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleTag && titleTag[1]) {
      title = decodeHtmlEntities(titleTag[1]);
    }
  }

  const description =
    metaMap.get('og:description') ||
    metaMap.get('twitter:description') ||
    metaMap.get('description');

  const rawImage =
    metaMap.get('og:image:secure_url') ||
    metaMap.get('og:image') ||
    metaMap.get('twitter:image') ||
    metaMap.get('twitter:image:src');

  const image = resolveAbsoluteUrl(rawImage, baseUrl);
  const siteName = metaMap.get('og:site_name') || hostname;

  // Try to find icon link in <head>
  let favicon: string | undefined;
  const linkTagRegex = /<link\s+[^>]*>/gi;
  while ((m = linkTagRegex.exec(head)) !== null) {
    const tag = m[0];
    if (/rel\s*=\s*["'][^"']*icon[^"']*["']/i.test(tag)) {
      const hrefMatch = tag.match(/href\s*=\s*["']([^"']+)["']/i);
      if (hrefMatch && hrefMatch[1]) {
        favicon = resolveAbsoluteUrl(hrefMatch[1], baseUrl);
        if (favicon) break;
      }
    }
  }

  if (!favicon) {
    favicon = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`;
  }

  return {
    url: baseUrl,
    title: title ? title.slice(0, 160) : undefined,
    description: description ? description.slice(0, 220) : undefined,
    image,
    siteName: siteName.slice(0, 60),
    favicon,
    hostname,
  };
}

export async function GET(req: NextRequest) {
  const rawUrl = req.nextUrl.searchParams.get('url')?.trim();
  if (!rawUrl) {
    return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 });
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return NextResponse.json({ error: 'Invalid URL' }, { status: 400 });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return NextResponse.json({ error: 'Unsupported protocol' }, { status: 400 });
  }

  const hostname = parsed.hostname.replace(/^www\./i, '');
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    return NextResponse.json(
      {
        url: parsed.toString(),
        siteName: hostname,
        hostname,
      } satisfies LinkPreviewMetadata,
      {
        headers: {
          'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
        },
      }
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const upstream = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (compatible; SahoTaskBot/1.0; +https://www.sahotask.site)',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7',
      },
    });

    const contentType = upstream.headers.get('content-type') || '';
    if (!upstream.ok || !contentType.toLowerCase().includes('text/html')) {
      return NextResponse.json(
        {
          url: parsed.toString(),
          siteName: hostname,
          favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`,
          hostname,
        } satisfies LinkPreviewMetadata,
        {
          headers: {
            'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
          },
        }
      );
    }

    // Stream only up to MAX_HTML_BYTES so large pages never bloat memory/latency
    let html = '';
    if (upstream.body) {
      const reader = upstream.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let bytesRead = 0;
      while (bytesRead < MAX_HTML_BYTES) {
        const { value, done } = await reader.read();
        if (done || !value) break;
        bytesRead += value.byteLength;
        html += decoder.decode(value, { stream: true });
        if (html.toLowerCase().includes('</head>')) {
          break;
        }
      }
      try {
        await reader.cancel();
      } catch {
        // Ignore stream cancel error
      }
    } else {
      html = (await upstream.text()).slice(0, MAX_HTML_BYTES);
    }

    const meta = parseMetaTags(html, upstream.url || parsed.toString(), hostname);

    return NextResponse.json(meta, {
      headers: {
        'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=604800',
      },
    });
  } catch {
    return NextResponse.json(
      {
        url: parsed.toString(),
        siteName: hostname,
        favicon: `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=64`,
        hostname,
      } satisfies LinkPreviewMetadata,
      {
        headers: {
          'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=3600',
        },
      }
    );
  } finally {
    clearTimeout(timeout);
  }
}

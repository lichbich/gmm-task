'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Globe, CheckSquare, Video } from 'lucide-react';
import { Task, WeeklyHistoryArchive } from '../../types/task';
import { MeetingRoomRecord } from '../../types/meeting';
import { findTaskByRouteIdentifier } from '../../lib/sahoUrl';

export interface LinkPreviewData {
  url: string;
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
  favicon?: string;
  hostname: string;
}

const MEMORY_CACHE = new Map<string, LinkPreviewData>();
const INFLIGHT_MAP = new Map<string, Promise<LinkPreviewData | null>>();
const SESSION_PREFIX = 'saho_link_meta_v1:';

function readSessionCache(url: string): LinkPreviewData | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(`${SESSION_PREFIX}${url}`);
    if (!raw) return null;
    return JSON.parse(raw) as LinkPreviewData;
  } catch {
    return null;
  }
}

function writeSessionCache(url: string, data: LinkPreviewData) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(`${SESSION_PREFIX}${url}`, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

async function fetchLinkPreviewOnce(url: string): Promise<LinkPreviewData | null> {
  if (MEMORY_CACHE.has(url)) {
    return MEMORY_CACHE.get(url)!;
  }
  const fromSession = readSessionCache(url);
  if (fromSession) {
    MEMORY_CACHE.set(url, fromSession);
    return fromSession;
  }
  const existing = INFLIGHT_MAP.get(url);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const res = await fetch(`/api/link-preview?url=${encodeURIComponent(url)}`);
      if (!res.ok) return null;
      const data = (await res.json()) as LinkPreviewData;
      if (data && data.hostname) {
        MEMORY_CACHE.set(url, data);
        writeSessionCache(url, data);
        return data;
      }
      return null;
    } catch {
      return null;
    } finally {
      INFLIGHT_MAP.delete(url);
    }
  })();

  INFLIGHT_MAP.set(url, promise);
  return promise;
}

export function extractUniqueUrls(text: string, limit = 2): string[] {
  if (!text) return [];
  const regex = /(https?:\/\/[^\s\)<>"]+)/gi;
  const found: string[] = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const clean = m[1].replace(/[.,;:!?]+$/, '');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(clean);
    if (found.length >= limit) break;
  }
  return found;
}

interface ChatLinkMetadataCardProps {
  url: string;
  isSelf?: boolean;
  tasks?: Task[];
  weeklyArchives?: WeeklyHistoryArchive[];
  rooms?: MeetingRoomRecord[];
}

export const ChatLinkMetadataCard: React.FC<ChatLinkMetadataCardProps> = ({
  url,
  isSelf = false,
  tasks = [],
  weeklyArchives = [],
  rooms = [],
}) => {
  // 1. Instant zero-network resolution for internal Saho Task / Meeting links
  const internalMeta = useMemo(() => {
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
      const currentHost =
        typeof window !== 'undefined'
          ? window.location.hostname.replace(/^www\./i, '').toLowerCase()
          : '';
      const isInternal =
        host === 'sahotask.site' ||
        host === 'localhost' ||
        host === '127.0.0.1' ||
        (currentHost && host === currentHost);

      if (!isInternal) return null;

      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments[0] === 'task' && segments[1] && segments[1] !== 'create') {
        const matchedTask = findTaskByRouteIdentifier(segments[1], tasks, weeklyArchives);
        if (matchedTask) {
          const cleanDesc = (matchedTask.description || '')
            .replace(/!\[[^\]]*\]\([^\)]+\)/g, '')
            .replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1')
            .replace(/[#*_`>-]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          return {
            kind: 'task' as const,
            badge: matchedTask.code || segments[1],
            status: matchedTask.status,
            role: matchedTask.role,
            assignee: matchedTask.assigneeAccount,
            title: matchedTask.title,
            description:
              cleanDesc ||
              [
                matchedTask.role ? `Team ${matchedTask.role}` : '',
                matchedTask.assigneeAccount ? `Phụ trách @${matchedTask.assigneeAccount}` : '',
                matchedTask.estimatedEffort ? `Est ${matchedTask.estimatedEffort}h` : '',
              ]
                .filter(Boolean)
                .join(' • '),
          };
        }
      }

      if (segments[0] === 'meetings' && segments[1]) {
        const roomId = decodeURIComponent(segments[1]);
        const matchedRoom = rooms.find((r) => r.id === roomId);
        if (matchedRoom) {
          return {
            kind: 'room' as const,
            badge: matchedRoom.roleCode || 'Phòng họp',
            title: matchedRoom.title,
            description: matchedRoom.description || 'Phòng họp trực tuyến trên Saho Task',
          };
        }
      }

      return null;
    } catch {
      return null;
    }
  }, [url, tasks, weeklyArchives, rooms]);

  const fallbackHost = useMemo(() => {
    try {
      return new URL(url).hostname.replace(/^www\./i, '');
    } catch {
      return url;
    }
  }, [url]);

  const [meta, setMeta] = useState<LinkPreviewData | null>(() => {
    if (internalMeta) return null;
    return MEMORY_CACHE.get(url) || readSessionCache(url);
  });
  const [isLoading, setIsLoading] = useState<boolean>(() => !internalMeta && !meta);
  const [imgFailed, setImgFailed] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);

  useEffect(() => {
    if (internalMeta) {
      setIsLoading(false);
      return;
    }
    const cached = MEMORY_CACHE.get(url) || readSessionCache(url);
    if (cached) {
      setMeta(cached);
      setIsLoading(false);
      return;
    }
    let cancelled = false;
    setIsLoading(true);
    fetchLinkPreviewOnce(url).then((res) => {
      if (cancelled) return;
      if (res) setMeta(res);
      setIsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [url, internalMeta]);

  const cardShellClass = isSelf
    ? 'mt-1.5 block rounded-[10px] overflow-hidden bg-white dark:bg-[#1E2024] text-[#1D202A] dark:text-slate-100 border border-white/25 shadow-xs hover:brightness-[0.98] transition text-left'
    : 'mt-1.5 block rounded-[10px] overflow-hidden bg-white dark:bg-[#17181B] text-[#1D202A] dark:text-slate-100 border border-[#E8E9EF] dark:border-[#323438] hover:border-[#1890FF]/50 transition text-left';

  // Render instant rich Saho Task / Meeting Room metadata card
  if (internalMeta) {
    const statusColor =
      internalMeta.kind === 'task'
        ? internalMeta.status === 'Done'
          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
          : internalMeta.status === 'In Progress'
            ? 'bg-blue-50 dark:bg-blue-950/50 text-[#1890FF] dark:text-[#69B1FF]'
            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
        : 'bg-[#E6F4FF] dark:bg-[#1890FF]/20 text-[#1890FF]';

    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className={cardShellClass}
        title={url}
      >
        <div className="p-2.5 space-y-1 border-l-[3px] border-l-[#1890FF]">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5 min-w-0">
              {internalMeta.kind === 'task' ? (
                <CheckSquare className="w-3.5 h-3.5 text-[#1890FF] shrink-0" />
              ) : (
                <Video className="w-3.5 h-3.5 text-[#1890FF] shrink-0" />
              )}
              <span className="text-[10.5px] font-bold text-[#1890FF] truncate">
                {internalMeta.badge}
              </span>
              {internalMeta.kind === 'task' && internalMeta.status && (
                <span className={`px-1.5 py-0.2 rounded text-[9.5px] font-semibold shrink-0 ${statusColor}`}>
                  {internalMeta.status}
                </span>
              )}
            </div>
            <ExternalLink className="w-3 h-3 text-[#A2A6B4] shrink-0" />
          </div>
          <div className="text-[11.5px] font-semibold text-[#1D202A] dark:text-slate-100 line-clamp-2 leading-snug">
            {internalMeta.title}
          </div>
          {internalMeta.description && (
            <div className="text-[10.5px] text-[#5C6070] dark:text-[#9AA0A6] line-clamp-2 leading-snug">
              {internalMeta.description}
            </div>
          )}
        </div>
      </a>
    );
  }

  // Loading state (minimal compact bar)
  if (isLoading && !meta) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className={cardShellClass}
        title={url}
      >
        <div className="px-2.5 py-2 flex items-center gap-2">
          <Globe className="w-3.5 h-3.5 text-[#838899] animate-pulse shrink-0" />
          <span className="text-[11px] text-[#5C6070] dark:text-[#9AA0A6] truncate flex-1">
            {fallbackHost}
          </span>
        </div>
      </a>
    );
  }

  const displayTitle = meta?.title || meta?.siteName || fallbackHost;
  const displaySite = meta?.siteName || meta?.hostname || fallbackHost;
  const showImage = Boolean(meta?.image && !imgFailed);

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={cardShellClass}
      title={url}
    >
      {showImage && (
        <div className="w-full h-[116px] bg-[#F3F4F7] dark:bg-[#292A2D] overflow-hidden border-b border-[#E8E9EF]/80 dark:border-[#323438]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={meta!.image}
            alt={displayTitle}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover"
          />
        </div>
      )}
      <div className="p-2.5 space-y-1">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            {meta?.favicon && !faviconFailed ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={meta.favicon}
                alt=""
                width={13}
                height={13}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setFaviconFailed(true)}
                className="w-3.5 h-3.5 rounded-[3px] shrink-0 object-contain"
              />
            ) : (
              <Globe className="w-3.5 h-3.5 text-[#838899] shrink-0" />
            )}
            <span className="text-[10.5px] font-medium text-[#838899] dark:text-[#9AA0A6] truncate">
              {displaySite}
            </span>
          </div>
          <ExternalLink className="w-3 h-3 text-[#A2A6B4] shrink-0" />
        </div>

        <div className="text-[11.5px] font-semibold text-[#1D202A] dark:text-slate-100 line-clamp-2 leading-snug">
          {displayTitle}
        </div>

        {meta?.description && (
          <div className="text-[10.5px] text-[#5C6070] dark:text-[#9AA0A6] line-clamp-2 leading-snug">
            {meta.description}
          </div>
        )}
      </div>
    </a>
  );
};

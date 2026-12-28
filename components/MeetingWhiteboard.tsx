'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { onDisconnect } from 'firebase/database';
import { database, ref, onValue, set, remove } from '../lib/firebase';
import { MEETINGS_ROOT_NODE } from '../context/MeetingContext';
import { sahoToast } from './common/SahoToast';
import { SahoTooltip } from './common/SahoTooltip';
import { SeasonalWhiteboardCorner } from './events/SeasonalEventProvider';
import type {
  MeetingWhiteboardItem,
  MeetingWhiteboardLiveCursor,
  MeetingWhiteboardPoint,
  MeetingWhiteboardTool,
} from '../types/meeting';
import {
  MousePointer2,
  Pencil,
  Highlighter,
  Minus,
  ArrowUpRight,
  Square,
  Circle,
  Type,
  StickyNote,
  ImagePlus,
  Eraser,
  Hand,
  Undo2,
  Redo2,
  Trash2,
  Download,
  Copy,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Grid,
  Sun,
  Moon,
  X,
  EyeOff,
  Maximize2,
  Minimize2,
  Check,
  Users,
  MoreHorizontal,
} from 'lucide-react';

export type MeetingWhiteboardViewMode = 'personal' | 'shared-by-me' | 'shared-by-other';

interface MeetingWhiteboardProps {
  roomId: string;
  roomTitle: string;
  myPeerId: string;
  currentUserAccount: string;
  currentUserName: string;
  /** Safe account key owning this board (scopes Firebase path to personal/<ownerKey> so each user has an isolated board, and sharing instantaneously exposes their own drawings!) */
  boardOwnerKey?: string;
  /** Current view mode */
  viewMode: MeetingWhiteboardViewMode;
  /** Name of the person sharing the board when viewMode === 'shared-by-other' */
  openedByName?: string;
  /** Admin can stop someone else's shared whiteboard if needed */
  canForceStopShare?: boolean;
  isInFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  /** Close whiteboard locally (personal mode) or hide locally (shared-by-other) or stop sharing + close (shared-by-me) */
  onClose: () => void;
  /** Share my board to everyone in the room */
  onShareToRoom: () => void;
  /** Stop sharing to room (keeps sharer in personal mode, or for Admin closes room share) */
  onStopSharing: () => void;
  /** Switch to my own personal board while someone else is sharing */
  onSwitchToPersonal?: () => void;
}

type HandleKind = 'nw' | 'ne' | 'sw' | 'se' | 'start' | 'end';

type HistoryEntry =
  | { kind: 'add'; item: MeetingWhiteboardItem }
  | { kind: 'delete'; item: MeetingWhiteboardItem }
  | { kind: 'update'; prevItem: MeetingWhiteboardItem; nextItem: MeetingWhiteboardItem };

interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

const WORLD_W = 1600;
const WORLD_H = 900;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 2.5;
const LIVE_BROADCAST_MS = 90;
const STALE_LIVE_MS = 12_000;
const MAX_IMAGES_PER_BOARD = 6;
const MAX_IMAGE_DATA_URL_BYTES = 145_000; // ~140 KB compressed WebP/JPEG max (zero server storage!)

const PALETTE = [
  { hex: '#1D202A', label: 'Đen / Mực' },
  { hex: '#1890FF', label: 'Xanh dương' },
  { hex: '#FF4D4F', label: 'Đỏ' },
  { hex: '#0AB185', label: 'Xanh lá' },
  { hex: '#FFA940', label: 'Cam vàng' },
  { hex: '#9254DE', label: 'Tím' },
  { hex: '#64748B', label: 'Xám' },
];

const STICKY_BG_MAP: Record<string, { bg: string; border: string; text: string }> = {
  '#1D202A': { bg: '#FFF9DB', border: '#F59F00', text: '#1D202A' },
  '#FFA940': { bg: '#FFF4E6', border: '#FFA940', text: '#1D202A' },
  '#1890FF': { bg: '#E6F7FF', border: '#40A9FF', text: '#1D202A' },
  '#0AB185': { bg: '#E6FCF5', border: '#0AB185', text: '#1D202A' },
  '#FF4D4F': { bg: '#FFF1F0', border: '#FF7875', text: '#1D202A' },
  '#9254DE': { bg: '#F9F0FF', border: '#B37FEB', text: '#1D202A' },
  '#64748B': { bg: '#F1F5F9', border: '#94A3B8', text: '#1D202A' },
};

const STROKE_WIDTHS = [
  { value: 2.5, label: 'Mảnh', dotClass: 'w-1.5 h-1.5' },
  { value: 4.5, label: 'Vừa', dotClass: 'w-2.5 h-2.5' },
  { value: 8.5, label: 'Đậm', dotClass: 'w-3.5 h-3.5' },
];

interface ToolDef {
  id: MeetingWhiteboardTool;
  label: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}

// Grouped cleanly by function: Pointer/Hand | Pens/Eraser | Shapes/Lines | Text/Sticky
const TOOL_GROUPS: { key: string; items: ToolDef[] }[] = [
  {
    key: 'navigate',
    items: [
      { id: 'select', label: 'Chọn & Di chuyển / Đổi cỡ', shortcut: 'V', icon: MousePointer2 },
      { id: 'pan', label: 'Bàn tay kéo bảng (Space)', shortcut: 'H', icon: Hand },
    ],
  },
  {
    key: 'draw',
    items: [
      { id: 'pen', label: 'Bút vẽ', shortcut: 'P', icon: Pencil },
      { id: 'highlighter', label: 'Bút dạ quang', shortcut: 'M', icon: Highlighter },
      { id: 'eraser', label: 'Tẩy từng nét', shortcut: 'E', icon: Eraser },
    ],
  },
  {
    key: 'shapes',
    items: [
      { id: 'line', label: 'Đường thẳng', shortcut: 'L', icon: Minus },
      { id: 'arrow', label: 'Mũi tên', shortcut: 'A', icon: ArrowUpRight },
      { id: 'rect', label: 'Hình chữ nhật', shortcut: 'R', icon: Square },
      { id: 'ellipse', label: 'Hình tròn / Elip', shortcut: 'O', icon: Circle },
    ],
  },
  {
    key: 'content',
    items: [
      { id: 'text', label: 'Viết chữ', shortcut: 'T', icon: Type },
      { id: 'sticky', label: 'Ghi chú dính', shortcut: 'S', icon: StickyNote },
    ],
  },
];

const TOOL_LIST: ToolDef[] = TOOL_GROUPS.flatMap((g) => g.items);

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function resolveDisplayColor(hex: string, darkBoard: boolean): string {
  const upper = (hex || '#1D202A').toUpperCase();
  if (darkBoard && upper === '#1D202A') return '#E8EAED';
  if (!darkBoard && upper === '#E8EAED') return '#1D202A';
  return hex;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  paragraphs.forEach((p) => {
    if (!p) {
      lines.push('');
      return;
    }
    const words = p.split(' ');
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth || !current) {
        current = test;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  });
  return lines;
}

function getItemBounds(
  item: Pick<
    MeetingWhiteboardItem,
    'type' | 'points' | 'x' | 'y' | 'x2' | 'y2' | 'width' | 'height' | 'text' | 'strokeWidth'
  >,
  ctx?: CanvasRenderingContext2D | null
): Bounds {
  if (item.type === 'pen' || item.type === 'highlighter') {
    const pts = item.points || [];
    if (pts.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
    let minX = pts[0].x;
    let maxX = pts[0].x;
    let minY = pts[0].y;
    let maxY = pts[0].y;
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].x < minX) minX = pts[i].x;
      if (pts[i].x > maxX) maxX = pts[i].x;
      if (pts[i].y < minY) minY = pts[i].y;
      if (pts[i].y > maxY) maxY = pts[i].y;
    }
    const pad = item.type === 'highlighter' ? Math.max(8, item.strokeWidth * 1.8) : Math.max(4, item.strokeWidth / 2 + 2);
    return {
      x: minX - pad,
      y: minY - pad,
      w: Math.max(12, maxX - minX + pad * 2),
      h: Math.max(12, maxY - minY + pad * 2),
    };
  }
  if (item.type === 'line' || item.type === 'arrow' || item.type === 'rect' || item.type === 'ellipse') {
    const x1 = item.x ?? 0;
    const y1 = item.y ?? 0;
    const x2 = item.x2 ?? x1;
    const y2 = item.y2 ?? y1;
    const minX = Math.min(x1, x2);
    const minY = Math.min(y1, y2);
    return {
      x: minX,
      y: minY,
      w: Math.max(8, Math.abs(x2 - x1)),
      h: Math.max(8, Math.abs(y2 - y1)),
    };
  }
  if (item.type === 'sticky') {
    return {
      x: item.x ?? 0,
      y: item.y ?? 0,
      w: item.width ?? 210,
      h: item.height ?? 140,
    };
  }
  if (item.type === 'image') {
    return {
      x: item.x ?? 0,
      y: item.y ?? 0,
      w: item.width ?? 360,
      h: item.height ?? 240,
    };
  }
  if (item.type === 'text') {
    const x = item.x ?? 0;
    const y = item.y ?? 0;
    const lines = (item.text || '').split('\n');
    const fontSize = Math.max(16, Math.round(item.strokeWidth * 4.5 + 8));
    let maxW = 48;
    if (ctx) {
      ctx.save();
      ctx.font = `600 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      for (const l of lines) {
        maxW = Math.max(maxW, ctx.measureText(l).width);
      }
      ctx.restore();
    } else {
      const maxChars = Math.max(3, ...lines.map((l) => l.length));
      maxW = maxChars * fontSize * 0.6;
    }
    const h = Math.max(fontSize * 1.32, lines.length * fontSize * 1.32);
    return { x: x - 4, y: y - 4, w: maxW + 8, h: h + 8 };
  }
  return { x: 0, y: 0, w: 0, h: 0 };
}

function translateItem(item: MeetingWhiteboardItem, dx: number, dy: number): MeetingWhiteboardItem {
  if (item.type === 'pen' || item.type === 'highlighter') {
    return {
      ...item,
      points: (item.points || []).map((p) => ({ x: round1(p.x + dx), y: round1(p.y + dy) })),
    };
  }
  if (item.type === 'line' || item.type === 'arrow' || item.type === 'rect' || item.type === 'ellipse') {
    return {
      ...item,
      x: round1((item.x ?? 0) + dx),
      y: round1((item.y ?? 0) + dy),
      x2: round1((item.x2 ?? 0) + dx),
      y2: round1((item.y2 ?? 0) + dy),
    };
  }
  return {
    ...item,
    x: round1((item.x ?? 0) + dx),
    y: round1((item.y ?? 0) + dy),
  };
}

function resizeItemWithHandle(
  orig: MeetingWhiteboardItem,
  handle: HandleKind,
  pt: MeetingWhiteboardPoint
): MeetingWhiteboardItem {
  if (orig.type === 'line' || orig.type === 'arrow') {
    if (handle === 'start') {
      return { ...orig, x: round1(pt.x), y: round1(pt.y) };
    }
    return { ...orig, x2: round1(pt.x), y2: round1(pt.y) };
  }

  if (orig.type === 'rect' || orig.type === 'ellipse') {
    const minX = Math.min(orig.x ?? 0, orig.x2 ?? 0);
    const maxX = Math.max(orig.x ?? 0, orig.x2 ?? 0);
    const minY = Math.min(orig.y ?? 0, orig.y2 ?? 0);
    const maxY = Math.max(orig.y ?? 0, orig.y2 ?? 0);

    let nx1 = minX;
    let ny1 = minY;
    let nx2 = maxX;
    let ny2 = maxY;
    if (handle === 'nw') {
      nx1 = pt.x;
      ny1 = pt.y;
    } else if (handle === 'ne') {
      nx2 = pt.x;
      ny1 = pt.y;
    } else if (handle === 'sw') {
      nx1 = pt.x;
      ny2 = pt.y;
    } else if (handle === 'se') {
      nx2 = pt.x;
      ny2 = pt.y;
    }
    return {
      ...orig,
      x: round1(Math.min(nx1, nx2)),
      y: round1(Math.min(ny1, ny2)),
      x2: round1(Math.max(nx1, nx2)),
      y2: round1(Math.max(ny1, ny2)),
    };
  }

  if (orig.type === 'sticky' || orig.type === 'image') {
    const ox = orig.x ?? 0;
    const oy = orig.y ?? 0;
    const ow = Math.max(40, orig.width ?? (orig.type === 'image' ? 320 : 210));
    const oh = Math.max(40, orig.height ?? (orig.type === 'image' ? 220 : 140));
    const right = ox + ow;
    const bottom = oy + oh;
    const minSize = orig.type === 'sticky' ? 96 : 60;

    let nx = ox;
    let ny = oy;
    let nw = ow;
    let nh = oh;

    if (orig.type === 'image') {
      // Preserve image aspect ratio cleanly while dragging any corner
      const aspect = ow / oh;
      if (handle === 'se') {
        nw = Math.max(minSize, pt.x - ox);
        nh = nw / aspect;
      } else if (handle === 'sw') {
        nw = Math.max(minSize, right - pt.x);
        nh = nw / aspect;
        nx = right - nw;
      } else if (handle === 'ne') {
        nw = Math.max(minSize, pt.x - ox);
        nh = nw / aspect;
        ny = bottom - nh;
      } else if (handle === 'nw') {
        nw = Math.max(minSize, right - pt.x);
        nh = nw / aspect;
        nx = right - nw;
        ny = bottom - nh;
      }
    } else {
      if (handle === 'se') {
        nw = Math.max(minSize, pt.x - ox);
        nh = Math.max(minSize, pt.y - oy);
      } else if (handle === 'sw') {
        nw = Math.max(minSize, right - pt.x);
        nh = Math.max(minSize, pt.y - oy);
        nx = right - nw;
      } else if (handle === 'ne') {
        nw = Math.max(minSize, pt.x - ox);
        nh = Math.max(minSize, bottom - pt.y);
        ny = bottom - nh;
      } else if (handle === 'nw') {
        nw = Math.max(minSize, right - pt.x);
        nh = Math.max(minSize, bottom - pt.y);
        nx = right - nw;
        ny = bottom - nh;
      }
    }

    return {
      ...orig,
      x: round1(nx),
      y: round1(ny),
      width: round1(nw),
      height: round1(nh),
    };
  }

  return orig;
}

function getItemHandles(
  item: MeetingWhiteboardItem,
  ctx?: CanvasRenderingContext2D | null
): { kind: HandleKind; x: number; y: number }[] {
  if (item.type === 'line' || item.type === 'arrow') {
    return [
      { kind: 'start', x: item.x ?? 0, y: item.y ?? 0 },
      { kind: 'end', x: item.x2 ?? item.x ?? 0, y: item.y2 ?? item.y ?? 0 },
    ];
  }
  if (
    item.type === 'rect' ||
    item.type === 'ellipse' ||
    item.type === 'sticky' ||
    item.type === 'image'
  ) {
    const b = getItemBounds(item, ctx);
    return [
      { kind: 'nw', x: b.x, y: b.y },
      { kind: 'ne', x: b.x + b.w, y: b.y },
      { kind: 'sw', x: b.x, y: b.y + b.h },
      { kind: 'se', x: b.x + b.w, y: b.y + b.h },
    ];
  }
  return [];
}

function drawWhiteboardItem(
  ctx: CanvasRenderingContext2D,
  item: Omit<MeetingWhiteboardItem, 'id' | 'authorAccount' | 'authorName' | 'createdAt'>,
  darkBoard: boolean,
  imageCache: Map<string, HTMLImageElement>,
  onImageLoad?: () => void,
  isHoveredForErase = false
) {
  ctx.save();
  const displayColor = resolveDisplayColor(item.color, darkBoard);
  ctx.strokeStyle = displayColor;
  ctx.fillStyle = displayColor;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (isHoveredForErase) {
    ctx.globalAlpha = 0.35;
  }

  if (item.type === 'image' && item.imageDataUrl) {
    const x = item.x ?? 0;
    const y = item.y ?? 0;
    const w = item.width ?? 360;
    const h = item.height ?? 240;

    let img = imageCache.get(item.imageDataUrl);
    if (!img) {
      img = new Image();
      img.onload = () => onImageLoad?.();
      img.src = item.imageDataUrl;
      imageCache.set(item.imageDataUrl, img);
    }

    ctx.save();
    ctx.shadowColor = darkBoard ? 'rgba(0,0,0,0.36)' : 'rgba(29,32,42,0.10)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    drawRoundedRectPath(ctx, x, y, w, h, 8);
    ctx.fillStyle = darkBoard ? '#292A2D' : '#F8FAFB';
    ctx.fill();
    ctx.restore();

    ctx.save();
    drawRoundedRectPath(ctx, x, y, w, h, 8);
    ctx.clip();
    if (img.complete && img.naturalWidth > 0) {
      ctx.drawImage(img, x, y, w, h);
    }
    ctx.restore();

    drawRoundedRectPath(ctx, x, y, w, h, 8);
    ctx.strokeStyle = darkBoard ? 'rgba(255,255,255,0.14)' : 'rgba(29,32,42,0.10)';
    ctx.lineWidth = 1;
    ctx.stroke();
  } else if (item.type === 'pen' || item.type === 'highlighter' || item.type === 'eraser') {
    const pts = item.points || [];
    if (pts.length === 0) {
      ctx.restore();
      return;
    }
    if (item.type === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = '#000000';
      ctx.fillStyle = '#000000';
      ctx.lineWidth = Math.max(14, item.strokeWidth * 4.5);
    } else if (item.type === 'highlighter') {
      ctx.globalAlpha = isHoveredForErase ? 0.18 : 0.32;
      ctx.lineWidth = Math.max(14, item.strokeWidth * 3.6);
    } else {
      ctx.lineWidth = item.strokeWidth;
    }

    ctx.beginPath();
    if (pts.length === 1) {
      ctx.arc(pts[0].x, pts[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length - 1; i++) {
        const midX = (pts[i].x + pts[i + 1].x) / 2;
        const midY = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x, last.y);
      ctx.stroke();
    }
  } else if (item.type === 'line' || item.type === 'arrow') {
    const x1 = item.x ?? 0;
    const y1 = item.y ?? 0;
    const x2 = item.x2 ?? x1;
    const y2 = item.y2 ?? y1;
    ctx.lineWidth = item.strokeWidth;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    if (item.type === 'arrow') {
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = Math.max(12, item.strokeWidth * 3.6);
      ctx.beginPath();
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle - Math.PI / 6),
        y2 - headLen * Math.sin(angle - Math.PI / 6)
      );
      ctx.moveTo(x2, y2);
      ctx.lineTo(
        x2 - headLen * Math.cos(angle + Math.PI / 6),
        y2 - headLen * Math.sin(angle + Math.PI / 6)
      );
      ctx.stroke();
    }
  } else if (item.type === 'rect') {
    const x1 = item.x ?? 0;
    const y1 = item.y ?? 0;
    const x2 = item.x2 ?? x1;
    const y2 = item.y2 ?? y1;
    const rx = Math.min(x1, x2);
    const ry = Math.min(y1, y2);
    const rw = Math.abs(x2 - x1);
    const rh = Math.abs(y2 - y1);
    ctx.lineWidth = item.strokeWidth;
    drawRoundedRectPath(ctx, rx, ry, rw, rh, 10);
    ctx.stroke();
  } else if (item.type === 'ellipse') {
    const x1 = item.x ?? 0;
    const y1 = item.y ?? 0;
    const x2 = item.x2 ?? x1;
    const y2 = item.y2 ?? y1;
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const rx = Math.abs(x2 - x1) / 2;
    const ry = Math.abs(y2 - y1) / 2;
    ctx.lineWidth = item.strokeWidth;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
    ctx.stroke();
  } else if (item.type === 'text') {
    const x = item.x ?? 0;
    const y = item.y ?? 0;
    const fontSize = Math.max(16, Math.round(item.strokeWidth * 4.5 + 8));
    ctx.font = `600 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.textBaseline = 'top';
    const lines = (item.text || '').split('\n');
    const lineHeight = fontSize * 1.32;
    lines.forEach((line, idx) => {
      ctx.fillText(line, x, y + idx * lineHeight);
    });
  } else if (item.type === 'sticky') {
    const x = item.x ?? 0;
    const y = item.y ?? 0;
    const w = item.width ?? 210;
    const h = item.height ?? 140;
    const theme = STICKY_BG_MAP[item.color] || STICKY_BG_MAP['#FFA940'];
    // Scale typography & padding proportionally with the sticky note size (default 210×140 -> 15px)
    const scale = Math.min(w / 210, h / 140);
    const fontSize = Math.round(Math.max(11, Math.min(96, 15 * scale)));
    const pad = Math.round(Math.max(8, Math.min(48, 14 * scale)));
    const lineHeight = Math.round(fontSize * 1.38);
    const radius = Math.round(Math.max(8, Math.min(24, 12 * scale)));

    ctx.shadowColor = darkBoard ? 'rgba(0,0,0,0.38)' : 'rgba(29,32,42,0.12)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 5;
    drawRoundedRectPath(ctx, x, y, w, h, radius);
    ctx.fillStyle = theme.bg;
    ctx.fill();

    ctx.shadowColor = 'transparent';
    ctx.lineWidth = Math.max(1.5, Math.min(3, 1.5 * scale));
    ctx.strokeStyle = theme.border;
    ctx.stroke();

    ctx.fillStyle = theme.text;
    ctx.font = `500 ${fontSize}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.textBaseline = 'top';
    const wrapped = wrapTextLines(ctx, item.text || '', Math.max(20, w - pad * 2));
    const maxVisibleLines = Math.max(1, Math.floor((h - pad * 2) / lineHeight));
    wrapped.slice(0, maxVisibleLines).forEach((line, idx) => {
      ctx.fillText(line, x + pad, y + pad + idx * lineHeight);
    });
  }

  ctx.restore();
}

function distToSegment(p: MeetingWhiteboardPoint, a: MeetingWhiteboardPoint, b: MeetingWhiteboardPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function hitTestItem(
  item: MeetingWhiteboardItem,
  pt: MeetingWhiteboardPoint,
  radius: number,
  includeFilledInterior: boolean,
  ctx?: CanvasRenderingContext2D | null
): boolean {
  if (item.type === 'eraser') return false;
  if (item.type === 'pen' || item.type === 'highlighter') {
    const pts = item.points || [];
    const hitR = radius + (item.type === 'highlighter' ? item.strokeWidth * 2 : item.strokeWidth / 2);
    if (pts.length === 1) {
      return Math.hypot(pt.x - pts[0].x, pt.y - pts[0].y) <= hitR;
    }
    for (let i = 0; i < pts.length - 1; i++) {
      if (distToSegment(pt, pts[i], pts[i + 1]) <= hitR) return true;
    }
    return false;
  }
  if (item.type === 'line' || item.type === 'arrow') {
    const a = { x: item.x ?? 0, y: item.y ?? 0 };
    const b = { x: item.x2 ?? a.x, y: item.y2 ?? a.y };
    return distToSegment(pt, a, b) <= radius + item.strokeWidth / 2 + 5;
  }
  if (item.type === 'rect') {
    const minX = Math.min(item.x ?? 0, item.x2 ?? 0);
    const maxX = Math.max(item.x ?? 0, item.x2 ?? 0);
    const minY = Math.min(item.y ?? 0, item.y2 ?? 0);
    const maxY = Math.max(item.y ?? 0, item.y2 ?? 0);
    const pad = radius + item.strokeWidth / 2;
    const inOuter = pt.x >= minX - pad && pt.x <= maxX + pad && pt.y >= minY - pad && pt.y <= maxY + pad;
    if (includeFilledInterior) return inOuter;
    const inInner = pt.x >= minX + pad && pt.x <= maxX - pad && pt.y >= minY + pad && pt.y <= maxY - pad;
    return inOuter && !inInner;
  }
  if (item.type === 'ellipse') {
    const cx = ((item.x ?? 0) + (item.x2 ?? 0)) / 2;
    const cy = ((item.y ?? 0) + (item.y2 ?? 0)) / 2;
    const rx = Math.max(1, Math.abs((item.x2 ?? 0) - (item.x ?? 0)) / 2);
    const ry = Math.max(1, Math.abs((item.y2 ?? 0) - (item.y ?? 0)) / 2);
    const norm = Math.hypot((pt.x - cx) / rx, (pt.y - cy) / ry);
    const avgR = (rx + ry) / 2;
    const tol = (radius + item.strokeWidth) / Math.max(10, avgR);
    if (includeFilledInterior) return norm <= 1 + tol;
    return Math.abs(norm - 1) <= tol;
  }
  if (item.type === 'sticky' || item.type === 'image') {
    const b = getItemBounds(item, ctx);
    return pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h;
  }
  if (item.type === 'text') {
    const b = getItemBounds(item, ctx);
    return pt.x >= b.x - 4 && pt.x <= b.x + b.w + 4 && pt.y >= b.y - 4 && pt.y <= b.y + b.h + 4;
  }
  return false;
}

/**
 * Pure client-side image compression for ephemeral whiteboard pasting.
 * Zero server uploads, zero storage buckets — produces a lightweight WebP/JPEG data URL (< 140 KB).
 */
async function compressImageFileForWhiteboard(
  file: Blob
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const natW = img.naturalWidth || 400;
      const natH = img.naturalHeight || 300;
      const maxEdges = [760, 620, 480, 360];
      const qualities = [0.76, 0.62, 0.5, 0.4];

      const tryEncode = (mime: string, maxEdge: number, quality: number) => {
        const scale = Math.min(1, maxEdge / Math.max(natW, natH));
        const w = Math.max(40, Math.round(natW * scale));
        const h = Math.max(40, Math.round(natH * scale));
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d');
        if (!ctx) return null;
        if (mime === 'image/jpeg') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
        }
        ctx.drawImage(img, 0, 0, w, h);
        return { dataUrl: off.toDataURL(mime, quality), w, h };
      };

      // Prefer WebP (smaller & supports transparency), fall back to JPEG
      for (const maxEdge of maxEdges) {
        for (const q of qualities) {
          const webp = tryEncode('image/webp', maxEdge, q);
          if (webp && webp.dataUrl.startsWith('data:image/webp') && webp.dataUrl.length <= MAX_IMAGE_DATA_URL_BYTES) {
            const displayScale = Math.min(1, 460 / Math.max(webp.w, webp.h));
            resolve({
              dataUrl: webp.dataUrl,
              width: round1(Math.max(140, webp.w * displayScale)),
              height: round1(Math.max(100, webp.h * displayScale)),
            });
            return;
          }
          const jpg = tryEncode('image/jpeg', maxEdge, q);
          if (jpg && jpg.dataUrl.length <= MAX_IMAGE_DATA_URL_BYTES) {
            const displayScale = Math.min(1, 460 / Math.max(jpg.w, jpg.h));
            resolve({
              dataUrl: jpg.dataUrl,
              width: round1(Math.max(140, jpg.w * displayScale)),
              height: round1(Math.max(100, jpg.h * displayScale)),
            });
            return;
          }
        }
      }
      resolve(null);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

export const MeetingWhiteboard: React.FC<MeetingWhiteboardProps> = ({
  roomId,
  roomTitle,
  myPeerId,
  currentUserAccount,
  currentUserName,
  boardOwnerKey,
  viewMode,
  openedByName,
  canForceStopShare = false,
  isInFullscreen = false,
  onToggleFullscreen,
  onClose,
  onShareToRoom,
  onStopSharing,
  onSwitchToPersonal,
}) => {
  const boardBasePath = useMemo(
    () =>
      boardOwnerKey
        ? `${MEETINGS_ROOT_NODE}/whiteboards/${roomId}/personal/${boardOwnerKey}`
        : `${MEETINGS_ROOT_NODE}/whiteboards/${roomId}`,
    [roomId, boardOwnerKey]
  );
  const isSharedMode = viewMode === 'shared-by-me' || viewMode === 'shared-by-other';
  const boardRootRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const annotationCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const eraserCursorWorldRef = useRef<MeetingWhiteboardPoint | null>(null);
  const toolRef = useRef<MeetingWhiteboardTool>('pen');
  const strokeWidthRef = useRef<number>(4.5);

  const [tool, setTool] = useState<MeetingWhiteboardTool>('pen');
  const [color, setColor] = useState<string>('#1D202A');
  const [strokeWidth, setStrokeWidth] = useState<number>(4.5);
  toolRef.current = tool;
  strokeWidthRef.current = strokeWidth;
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [darkBoard, setDarkBoard] = useState<boolean>(false);
  const [confirmClear, setConfirmClear] = useState<boolean>(false);
  const [copiedPng, setCopiedPng] = useState<boolean>(false);
  const [isDraggingImageFile, setIsDraggingImageFile] = useState<boolean>(false);
  const [showMobileToolsMenu, setShowMobileToolsMenu] = useState<boolean>(false);
  const [showMobileStylePopover, setShowMobileStylePopover] = useState<boolean>(false);

  // Synced items & remote live cursors from Firebase RTDB
  const [itemsMap, setItemsMap] = useState<Record<string, MeetingWhiteboardItem>>({});
  const [liveCursorsMap, setLiveCursorsMap] = useState<Record<string, MeetingWhiteboardLiveCursor>>({});

  // Selection & hover cursor state
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [hoverCursorOverride, setHoverCursorOverride] = useState<string | null>(null);

  // Per-user Undo / Redo history stacks
  const [undoStack, setUndoStack] = useState<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([]);

  // Viewport transform (pan/zoom of the 1600x900 virtual board)
  const [viewport, setViewport] = useState<{ x: number; y: number; zoom: number }>({
    x: 0,
    y: 0,
    zoom: 1,
  });
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  // Active local draft item while drawing
  const draftItemRef = useRef<
    Omit<MeetingWhiteboardItem, 'id' | 'authorAccount' | 'authorName' | 'createdAt'> | null
  >(null);

  // Active drag/resize state for `select` tool
  const selectionActionRef = useRef<{
    mode: 'move' | 'resize';
    handle?: HandleKind;
    itemId: string;
    origItem: MeetingWhiteboardItem;
    startWorld: MeetingWhiteboardPoint;
    currentItem: MeetingWhiteboardItem;
    moved: boolean;
  } | null>(null);

  const isDrawingRef = useRef(false);
  const isPanningRef = useRef(false);
  const isSpaceHeldRef = useRef(false);
  const panStartRef = useRef<{ clientX: number; clientY: number; vpX: number; vpY: number } | null>(null);
  const lastLiveBroadcastRef = useRef<number>(0);
  const hoveredEraseIdRef = useRef<string | null>(null);
  const erasedDuringDragRef = useRef<Set<string>>(new Set());

  // Inline text / sticky editor overlay (supports both creating new & double-click editing existing)
  const [textEditor, setTextEditor] = useState<{
    mode: 'text' | 'sticky';
    editingItemId?: string;
    worldX: number;
    worldY: number;
    value: string;
    color: string;
  } | null>(null);
  const textEditorInputRef = useRef<HTMLTextAreaElement>(null);

  // Layered order: images in background layer, annotations (strokes/shapes/arrows/text/stickies) on top!
  const itemsList = useMemo(() => {
    const all = Object.values(itemsMap).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const images = all.filter((i) => i.type === 'image');
    const annotations = all.filter((i) => i.type !== 'image');
    return [...images, ...annotations];
  }, [itemsMap]);

  const selectedItem = selectedItemId ? itemsMap[selectedItemId] || null : null;

  const remoteLiveCursors = useMemo(() => {
    const now = Date.now();
    return Object.values(liveCursorsMap).filter(
      (c) => c.peerId !== myPeerId && now - (c.updatedAt || 0) < STALE_LIVE_MS
    );
  }, [liveCursorsMap, myPeerId]);

  const itemsListRef = useRef(itemsList);
  itemsListRef.current = itemsList;
  const itemsMapRef = useRef(itemsMap);
  itemsMapRef.current = itemsMap;
  const selectedItemIdRef = useRef(selectedItemId);
  selectedItemIdRef.current = selectedItemId;
  const remoteLiveRef = useRef(remoteLiveCursors);
  remoteLiveRef.current = remoteLiveCursors;
  const showGridRef = useRef(showGrid);
  showGridRef.current = showGrid;
  const darkBoardRef = useRef(darkBoard);
  darkBoardRef.current = darkBoard;

  // Clear selection if selected item was deleted remotely
  useEffect(() => {
    if (selectedItemId && !itemsMap[selectedItemId]) {
      setSelectedItemId(null);
    }
  }, [selectedItemId, itemsMap]);

  const hasUserAdjustedViewportRef = useRef<boolean>(false);

  // Fit 1600x900 board comfortably inside container & keep perfectly centered
  const fitBoardToContainer = useCallback((resetManualFlag = false) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width < 40 || rect.height < 40) return;
    if (resetManualFlag) {
      hasUserAdjustedViewportRef.current = false;
    }
    const padX = 20;
    const padY = 20;
    const availW = Math.max(100, rect.width - padX * 2);
    const availH = Math.max(100, rect.height - padY * 2);
    const fitZoom = Math.max(MIN_ZOOM, Math.min(1.15, Math.min(availW / WORLD_W, availH / WORLD_H)));
    const x = (rect.width - WORLD_W * fitZoom) / 2;
    const y = (rect.height - WORLD_H * fitZoom) / 2;
    setViewport({ x, y, zoom: fitZoom });
  }, []);

  useEffect(() => {
    fitBoardToContainer(true);
    const container = containerRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => {
      if (!hasUserAdjustedViewportRef.current) {
        fitBoardToContainer(false);
      } else {
        requestRenderRef.current();
      }
    });
    ro.observe(container);
    return () => ro.disconnect();
  }, [fitBoardToContainer]);

  // Reset selection/history cleanly only when switching to a different board owner/path
  useEffect(() => {
    setSelectedItemId(null);
    setUndoStack([]);
    setRedoStack([]);
    setTextEditor(null);
    setConfirmClear(false);
  }, [boardBasePath]);

  // Subscribe to isolated Firebase whiteboard node ONLY while mounted
  useEffect(() => {
    if (!roomId || !boardBasePath) return;
    const itemsRef = ref(database, `${boardBasePath}/items`);
    const unsubItems = onValue(itemsRef, (snap) => {
      setItemsMap((snap.val() as Record<string, MeetingWhiteboardItem>) || {});
    });

    if (!isSharedMode) {
      setLiveCursorsMap({});
      return () => {
        unsubItems();
      };
    }

    const liveRef = ref(database, `${boardBasePath}/live`);
    const myLiveRef = ref(database, `${boardBasePath}/live/${myPeerId}`);

    try {
      onDisconnect(myLiveRef).remove().catch(() => {});
    } catch {}

    const unsubLive = onValue(liveRef, (snap) => {
      setLiveCursorsMap((snap.val() as Record<string, MeetingWhiteboardLiveCursor>) || {});
    });

    return () => {
      unsubItems();
      unsubLive();
      remove(myLiveRef).catch(() => {});
    };
  }, [roomId, boardBasePath, isSharedMode, myPeerId]);

  useEffect(() => {
    if (!confirmClear) return;
    const t = setTimeout(() => setConfirmClear(false), 3500);
    return () => clearTimeout(t);
  }, [confirmClear]);

  useEffect(() => {
    if (textEditor) {
      requestAnimationFrame(() => textEditorInputRef.current?.focus());
    }
  }, [textEditor]);

  // Core 60fps canvas render pass
  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.floor(rect.width * dpr));
    const targetH = Math.max(1, Math.floor(rect.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const vp = viewportRef.current;
    const isDark = darkBoardRef.current;
    const activeTransform = selectionActionRef.current;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Outer desk surround
    ctx.fillStyle = isDark ? '#141414' : '#EEF1F6';
    ctx.fillRect(0, 0, rect.width, rect.height);

    // Transform into logical 1600x900 board space
    ctx.translate(vp.x, vp.y);
    ctx.scale(vp.zoom, vp.zoom);

    // Board paper sheet with subtle elevation
    ctx.save();
    ctx.shadowColor = isDark ? 'rgba(0,0,0,0.45)' : 'rgba(29,32,42,0.08)';
    ctx.shadowBlur = 24 / vp.zoom;
    ctx.shadowOffsetY = 6 / vp.zoom;
    drawRoundedRectPath(ctx, 0, 0, WORLD_W, WORLD_H, 16);
    ctx.fillStyle = isDark ? '#1E1F22' : '#FFFFFF';
    ctx.fill();
    ctx.restore();

    // Subtle paper border
    drawRoundedRectPath(ctx, 0, 0, WORLD_W, WORLD_H, 16);
    ctx.strokeStyle = isDark ? '#323438' : '#E2E6EF';
    ctx.lineWidth = 1.5 / vp.zoom;
    ctx.stroke();

    // Clip drawing inside the board paper
    ctx.save();
    drawRoundedRectPath(ctx, 0, 0, WORLD_W, WORLD_H, 16);
    ctx.clip();

    // Optional dot grid (FigJam style)
    if (showGridRef.current) {
      ctx.fillStyle = isDark ? 'rgba(255,255,255,0.11)' : 'rgba(131,136,153,0.24)';
      const step = 32;
      for (let gx = step; gx < WORLD_W; gx += step) {
        for (let gy = step; gy < WORLD_H; gy += step) {
          ctx.fillRect(gx - 0.9, gy - 0.9, 1.8, 1.8);
        }
      }
    }

    // 1. Background layer: committed images (drawn beneath annotations so eraser never damages pasted screenshots)
    let renderedSelectedItem: MeetingWhiteboardItem | null = null;
    for (const rawItem of itemsListRef.current) {
      const item =
        activeTransform && activeTransform.itemId === rawItem.id
          ? activeTransform.currentItem
          : rawItem;
      if (item.id === selectedItemIdRef.current) {
        renderedSelectedItem = item;
      }
      if (item.type === 'image') {
        drawWhiteboardItem(
          ctx,
          item,
          isDark,
          imageCacheRef.current,
          () => requestRenderRef.current(),
          false
        );
      }
    }

    // 2. Annotation layer (strokes, shapes, arrows, text, stickies + freehand destination-out eraser)
    // Drawn on a dedicated offscreen canvas so erasing slices cleanly through strokes/shapes while
    // preserving the board paper, dot grid, and pasted background images!
    if (!annotationCanvasRef.current) {
      annotationCanvasRef.current = document.createElement('canvas');
    }
    const annCanvas = annotationCanvasRef.current;
    if (annCanvas.width !== targetW || annCanvas.height !== targetH) {
      annCanvas.width = targetW;
      annCanvas.height = targetH;
    }
    const annCtx = annCanvas.getContext('2d');
    if (annCtx) {
      annCtx.setTransform(1, 0, 0, 1, 0, 0);
      annCtx.clearRect(0, 0, targetW, targetH);
      annCtx.save();
      annCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      annCtx.translate(vp.x, vp.y);
      annCtx.scale(vp.zoom, vp.zoom);

      for (const rawItem of itemsListRef.current) {
        if (rawItem.type === 'image') continue;
        const item =
          activeTransform && activeTransform.itemId === rawItem.id
            ? activeTransform.currentItem
            : rawItem;
        drawWhiteboardItem(
          annCtx,
          item,
          isDark,
          imageCacheRef.current,
          () => requestRenderRef.current(),
          false
        );
      }

      // Remote live previews (in-progress strokes/erasers/moves from teammates)
      for (const remote of remoteLiveRef.current) {
        if (remote.preview && remote.preview.type !== 'image') {
          drawWhiteboardItem(
            annCtx,
            remote.preview,
            isDark,
            imageCacheRef.current,
            () => requestRenderRef.current(),
            false
          );
        }
      }

      // Local active draft stroke (including live freehand eraser!)
      if (draftItemRef.current && draftItemRef.current.type !== 'image') {
        drawWhiteboardItem(
          annCtx,
          draftItemRef.current,
          isDark,
          imageCacheRef.current,
          () => requestRenderRef.current(),
          false
        );
      }
      annCtx.restore();

      // Composite annotation layer pixel-for-pixel inside the clipped board paper
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(annCanvas, 0, 0);
      ctx.restore();
    }

    // Subtle circular brush preview ring when Eraser tool is active
    if (toolRef.current === 'eraser' && eraserCursorWorldRef.current) {
      const ep = eraserCursorWorldRef.current;
      const brushRadius = Math.max(14, strokeWidthRef.current * 4.5) / 2;
      ctx.save();
      ctx.beginPath();
      ctx.arc(ep.x, ep.y, brushRadius, 0, Math.PI * 2);
      ctx.fillStyle = isDark ? 'rgba(255,255,255,0.10)' : 'rgba(29,32,42,0.06)';
      ctx.fill();
      ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.65)' : 'rgba(29,32,42,0.45)';
      ctx.lineWidth = 1.25 / vp.zoom;
      ctx.setLineDash([4 / vp.zoom, 3 / vp.zoom]);
      ctx.stroke();
      ctx.restore();
    }

    // Selection bounding box & corner/endpoint handles
    if (renderedSelectedItem) {
      ctx.save();
      const b = getItemBounds(renderedSelectedItem, ctx);
      const pad = 5 / vp.zoom;
      ctx.strokeStyle = '#1890FF';
      ctx.lineWidth = 1.5 / vp.zoom;
      if (renderedSelectedItem.type === 'line' || renderedSelectedItem.type === 'arrow') {
        ctx.setLineDash([4 / vp.zoom, 4 / vp.zoom]);
        ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
      } else {
        ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
      }
      ctx.setLineDash([]);

      const handles = getItemHandles(renderedSelectedItem, ctx);
      const handleR = 5.5 / vp.zoom;
      for (const h of handles) {
        ctx.beginPath();
        if (h.kind === 'start' || h.kind === 'end') {
          ctx.arc(h.x, h.y, handleR, 0, Math.PI * 2);
        } else {
          ctx.rect(h.x - handleR, h.y - handleR, handleR * 2, handleR * 2);
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = '#1890FF';
        ctx.lineWidth = 1.8 / vp.zoom;
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.restore(); // end clip

    // Remote live cursors + name pills (drawn above clip so badges stay crisp)
    for (const remote of remoteLiveRef.current) {
      const cx = remote.x;
      const cy = remote.y;
      if (typeof cx !== 'number' || typeof cy !== 'number') continue;
      const badgeColor = remote.color && remote.color !== '#1D202A' ? remote.color : '#1890FF';

      ctx.save();
      ctx.translate(cx, cy);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 14 / vp.zoom);
      ctx.lineTo(4.5 / vp.zoom, 10.5 / vp.zoom);
      ctx.lineTo(10.5 / vp.zoom, 11.5 / vp.zoom);
      ctx.closePath();
      ctx.fillStyle = badgeColor;
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.4 / vp.zoom;
      ctx.stroke();

      const label = remote.name || remote.account;
      const fontPx = 11 / vp.zoom;
      ctx.font = `600 ${fontPx}px system-ui, -apple-system, sans-serif`;
      const textW = ctx.measureText(label).width;
      const pillPadX = 6 / vp.zoom;
      const pillH = 19 / vp.zoom;
      const pillX = 11 / vp.zoom;
      const pillY = 12 / vp.zoom;
      drawRoundedRectPath(ctx, pillX, pillY, textW + pillPadX * 2, pillH, 6 / vp.zoom);
      ctx.fillStyle = badgeColor;
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pillX + pillPadX, pillY + pillH / 2);
      ctx.restore();
    }

    ctx.restore();
  }, []);

  const requestRenderRef = useRef<() => void>(() => {});
  const rafScheduledRef = useRef(false);
  const scheduleRender = useCallback(() => {
    if (rafScheduledRef.current) return;
    rafScheduledRef.current = true;
    requestAnimationFrame(() => {
      rafScheduledRef.current = false;
      renderCanvas();
    });
  }, [renderCanvas]);
  requestRenderRef.current = scheduleRender;

  useEffect(() => {
    scheduleRender();
  }, [itemsList, remoteLiveCursors, viewport, showGrid, darkBoard, selectedItemId, scheduleRender]);

  // Coordinate conversions
  const screenToWorld = useCallback((clientX: number, clientY: number): MeetingWhiteboardPoint => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const vp = viewportRef.current;
    return {
      x: round1((clientX - rect.left - vp.x) / vp.zoom),
      y: round1((clientY - rect.top - vp.y) / vp.zoom),
    };
  }, []);

  const worldToScreen = useCallback((wx: number, wy: number): { left: number; top: number } => {
    const vp = viewportRef.current;
    return {
      left: vp.x + wx * vp.zoom,
      top: vp.y + wy * vp.zoom,
    };
  }, []);

  const broadcastLiveCursor = useCallback(
    (
      pt: MeetingWhiteboardPoint,
      preview: Omit<MeetingWhiteboardItem, 'id' | 'authorAccount' | 'authorName' | 'createdAt'> | null,
      force = false
    ) => {
      if (!isSharedMode) return;
      const now = Date.now();
      if (!force && now - lastLiveBroadcastRef.current < LIVE_BROADCAST_MS) return;
      lastLiveBroadcastRef.current = now;

      let compactPreview = preview;
      if (preview && preview.type === 'image') {
        // Never duplicate image base64 in live preview channel; broadcast cursor box only
        compactPreview = null;
      } else if (preview && preview.points && preview.points.length > 90) {
        const stride = Math.ceil(preview.points.length / 90);
        const sampled = preview.points.filter((_, i) => i % stride === 0);
        const last = preview.points[preview.points.length - 1];
        if (sampled[sampled.length - 1] !== last) sampled.push(last);
        compactPreview = { ...preview, points: sampled };
      }

      const payload: MeetingWhiteboardLiveCursor = {
        peerId: myPeerId,
        account: currentUserAccount,
        name: currentUserName,
        color,
        x: pt.x,
        y: pt.y,
        updatedAt: now,
        preview: compactPreview || null,
      };
      set(ref(database, `${boardBasePath}/live/${myPeerId}`), payload).catch(() => {});
    },
    [boardBasePath, isSharedMode, myPeerId, currentUserAccount, currentUserName, color]
  );

  const commitItemToFirebase = useCallback(
    async (
      draft: Omit<MeetingWhiteboardItem, 'id' | 'authorAccount' | 'authorName' | 'createdAt'>
    ): Promise<MeetingWhiteboardItem> => {
      const id = `wb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      const item: MeetingWhiteboardItem = {
        ...draft,
        id,
        authorAccount: currentUserAccount,
        authorName: currentUserName,
        createdAt: Date.now(),
      };
      setUndoStack((prev) => [...prev.slice(-39), { kind: 'add', item }]);
      setRedoStack([]);
      await set(ref(database, `${boardBasePath}/items/${id}`), item).catch(() => {});
      return item;
    },
    [boardBasePath, currentUserAccount, currentUserName]
  );

  const updateItemInFirebase = useCallback(
    async (prevItem: MeetingWhiteboardItem, nextItem: MeetingWhiteboardItem) => {
      setUndoStack((prev) => [...prev.slice(-39), { kind: 'update', prevItem, nextItem }]);
      setRedoStack([]);
      await set(ref(database, `${boardBasePath}/items/${nextItem.id}`), nextItem).catch(
        () => {}
      );
    },
    [boardBasePath]
  );

  const deleteItemFromFirebase = useCallback(
    async (item: MeetingWhiteboardItem) => {
      setUndoStack((prev) => [...prev.slice(-39), { kind: 'delete', item }]);
      setRedoStack([]);
      if (selectedItemIdRef.current === item.id) {
        setSelectedItemId(null);
      }
      await remove(ref(database, `${boardBasePath}/items/${item.id}`)).catch(() => {});
    },
    [boardBasePath]
  );

  // Paste / Drop / Pick Image handler (client-side compressed, zero server storage!)
  const insertImageFile = useCallback(
    async (file: Blob) => {
      const existingImages = itemsListRef.current.filter((i) => i.type === 'image');
      if (existingImages.length >= MAX_IMAGES_PER_BOARD) {
        sahoToast.info(
          `Bảng vẽ hỗ trợ tối đa ${MAX_IMAGES_PER_BOARD} ảnh cùng lúc để giữ mượt. Hãy xóa bớt ảnh cũ trước nhé.`
        );
        return;
      }

      const compressed = await compressImageFileForWhiteboard(file);
      if (!compressed) {
        sahoToast.error('Không thể đọc hoặc nén ảnh này. Hãy thử ảnh nhỏ hơn.');
        return;
      }

      // Place cleanly in the center of the current visible viewport (clamped inside board)
      const container = containerRef.current;
      const vp = viewportRef.current;
      let centerX = WORLD_W / 2;
      let centerY = WORLD_H / 2;
      if (container) {
        const rect = container.getBoundingClientRect();
        centerX = (rect.width / 2 - vp.x) / vp.zoom;
        centerY = (rect.height / 2 - vp.y) / vp.zoom;
      }
      const x = round1(Math.max(24, Math.min(WORLD_W - compressed.width - 24, centerX - compressed.width / 2)));
      const y = round1(Math.max(24, Math.min(WORLD_H - compressed.height - 24, centerY - compressed.height / 2)));

      const created = await commitItemToFirebase({
        type: 'image',
        color: '#1D202A',
        strokeWidth: 2,
        x,
        y,
        width: compressed.width,
        height: compressed.height,
        imageDataUrl: compressed.dataUrl,
      });

      setTool('select');
      setSelectedItemId(created.id);
      sahoToast.success('Đã dán ảnh lên bảng vẽ — kéo để di chuyển hoặc đổi kích thước');
    },
    [commitItemToFirebase]
  );

  // Global Ctrl+V Paste listener while Whiteboard is mounted (skips text inputs/chat!)
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isEditingInput) return;

      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const blob = items[i].getAsFile();
          if (blob) {
            e.preventDefault();
            insertImageFile(blob);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [insertImageFile]);

  const handleUndo = useCallback(async () => {
    if (undoStack.length === 0) return;
    const entry = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-39), entry]);

    if (entry.kind === 'add') {
      if (selectedItemIdRef.current === entry.item.id) setSelectedItemId(null);
      await remove(ref(database, `${boardBasePath}/items/${entry.item.id}`)).catch(() => {});
    } else if (entry.kind === 'delete') {
      await set(ref(database, `${boardBasePath}/items/${entry.item.id}`), entry.item).catch(
        () => {}
      );
    } else if (entry.kind === 'update') {
      await set(
        ref(database, `${boardBasePath}/items/${entry.prevItem.id}`),
        entry.prevItem
      ).catch(() => {});
    }
  }, [undoStack, boardBasePath]);

  const handleRedo = useCallback(async () => {
    if (redoStack.length === 0) return;
    const entry = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-39), entry]);

    if (entry.kind === 'add') {
      await set(ref(database, `${boardBasePath}/items/${entry.item.id}`), entry.item).catch(
        () => {}
      );
    } else if (entry.kind === 'delete') {
      if (selectedItemIdRef.current === entry.item.id) setSelectedItemId(null);
      await remove(ref(database, `${boardBasePath}/items/${entry.item.id}`)).catch(() => {});
    } else if (entry.kind === 'update') {
      await set(
        ref(database, `${boardBasePath}/items/${entry.nextItem.id}`),
        entry.nextItem
      ).catch(() => {});
    }
  }, [redoStack, boardBasePath]);

  const handleClearBoard = useCallback(async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    setSelectedItemId(null);
    setUndoStack([]);
    setRedoStack([]);
    await remove(ref(database, `${boardBasePath}/items`)).catch(() => {});
    sahoToast.info('Đã xóa toàn bộ bảng vẽ');
  }, [confirmClear, boardBasePath]);

  const commitTextEditor = useCallback(() => {
    if (!textEditor) return;
    const trimmed = textEditor.value.trim();

    if (textEditor.editingItemId) {
      const existing = itemsMapRef.current[textEditor.editingItemId];
      if (existing) {
        if (!trimmed) {
          deleteItemFromFirebase(existing);
        } else if (trimmed !== existing.text) {
          updateItemInFirebase(existing, { ...existing, text: trimmed });
        }
      }
      setTextEditor(null);
      return;
    }

    if (trimmed) {
      if (textEditor.mode === 'sticky') {
        commitItemToFirebase({
          type: 'sticky',
          color: textEditor.color,
          strokeWidth,
          x: round1(textEditor.worldX),
          y: round1(textEditor.worldY),
          width: 210,
          height: 140,
          text: trimmed,
        });
      } else {
        commitItemToFirebase({
          type: 'text',
          color: textEditor.color,
          strokeWidth,
          x: round1(textEditor.worldX),
          y: round1(textEditor.worldY),
          text: trimmed,
        });
      }
    }
    setTextEditor(null);
  }, [textEditor, strokeWidth, commitItemToFirebase, updateItemInFirebase, deleteItemFromFirebase]);

  // Keyboard shortcuts (Ctrl+Z, Ctrl+Y, Delete selected, Space pan, tool keys)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isEditingInput) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const selId = selectedItemIdRef.current;
        if (selId && itemsMapRef.current[selId]) {
          e.preventDefault();
          deleteItemFromFirebase(itemsMapRef.current[selId]);
          return;
        }
      }
      if (e.key === 'Escape' && selectedItemIdRef.current) {
        setSelectedItemId(null);
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        isSpaceHeldRef.current = true;
        return;
      }

      const key = e.key.toLowerCase();
      const matched = TOOL_LIST.find((t) => t.shortcut.toLowerCase() === key);
      if (matched) {
        setTool(matched.id);
        if (matched.id !== 'select') setSelectedItemId(null);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        isSpaceHeldRef.current = false;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleUndo, handleRedo, deleteItemFromFirebase]);

  // Find topmost item at world point (annotations prioritized over background images!)
  const pickItemAtPoint = useCallback(
    (pt: MeetingWhiteboardPoint, includeFilledInterior: boolean): MeetingWhiteboardItem | null => {
      const radius = 12 / Math.max(0.5, viewportRef.current.zoom);
      const ctx = canvasRef.current?.getContext('2d') || null;
      // itemsList already places images first & annotations last, so reverse iteration hits annotations first!
      for (let i = itemsListRef.current.length - 1; i >= 0; i--) {
        const item = itemsListRef.current[i];
        if (hitTestItem(item, pt, radius, includeFilledInterior, ctx)) {
          return item;
        }
      }
      return null;
    },
    []
  );

  // Check if pointer is over a resize/endpoint handle of the currently selected item
  const pickHandleAtPoint = useCallback(
    (item: MeetingWhiteboardItem, pt: MeetingWhiteboardPoint): HandleKind | null => {
      const ctx = canvasRef.current?.getContext('2d') || null;
      const handles = getItemHandles(item, ctx);
      const hitRadius = 11 / Math.max(0.5, viewportRef.current.zoom);
      for (const h of handles) {
        if (Math.hypot(pt.x - h.x, pt.y - h.y) <= hitRadius) {
          return h.kind;
        }
      }
      return null;
    },
    []
  );

  // Erase helper
  const eraseAtPoint = useCallback(
    (pt: MeetingWhiteboardPoint) => {
      const hit = pickItemAtPoint(pt, false);
      if (hit && !erasedDuringDragRef.current.has(hit.id)) {
        erasedDuringDragRef.current.add(hit.id);
        deleteItemFromFirebase(hit);
      }
    },
    [pickItemAtPoint, deleteItemFromFirebase]
  );

  // Pointer handlers on Canvas
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (textEditor) {
      commitTextEditor();
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);

    // Middle-click, Space+Drag, or Pan tool -> Pan viewport
    if (tool === 'pan' || isSpaceHeldRef.current || e.button === 1) {
      isPanningRef.current = true;
      panStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        vpX: viewportRef.current.x,
        vpY: viewportRef.current.y,
      };
      return;
    }

    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const pt = screenToWorld(e.clientX, e.clientY);

    // SELECT / MOVE / RESIZE tool
    if (tool === 'select') {
      const curSelected = selectedItemIdRef.current
        ? itemsMapRef.current[selectedItemIdRef.current] || null
        : null;

      // 1. Check handle hit on currently selected item first
      if (curSelected) {
        const hitHandle = pickHandleAtPoint(curSelected, pt);
        if (hitHandle) {
          selectionActionRef.current = {
            mode: 'resize',
            handle: hitHandle,
            itemId: curSelected.id,
            origItem: curSelected,
            startWorld: pt,
            currentItem: curSelected,
            moved: false,
          };
          scheduleRender();
          return;
        }
      }

      // 2. Check object hit to select & start dragging
      const hitItem = pickItemAtPoint(pt, true);
      if (hitItem) {
        setSelectedItemId(hitItem.id);
        selectionActionRef.current = {
          mode: 'move',
          itemId: hitItem.id,
          origItem: hitItem,
          startWorld: pt,
          currentItem: hitItem,
          moved: false,
        };
      } else {
        setSelectedItemId(null);
      }
      scheduleRender();
      return;
    }

    if (tool === 'text' || tool === 'sticky') {
      setSelectedItemId(null);
      const clampedX = Math.max(16, Math.min(WORLD_W - (tool === 'sticky' ? 226 : 160), pt.x));
      const clampedY = Math.max(16, Math.min(WORLD_H - (tool === 'sticky' ? 156 : 50), pt.y));
      setTextEditor({
        mode: tool,
        worldX: clampedX,
        worldY: clampedY,
        value: '',
        color: tool === 'sticky' && color === '#1D202A' ? '#FFA940' : color,
      });
      return;
    }

    setSelectedItemId(null);
    isDrawingRef.current = true;
    if (tool === 'pen' || tool === 'highlighter' || tool === 'eraser') {
      if (tool === 'eraser') {
        eraserCursorWorldRef.current = pt;
      }
      draftItemRef.current = {
        type: tool,
        color,
        strokeWidth,
        points: [pt],
      };
    } else {
      draftItemRef.current = {
        type: tool,
        color,
        strokeWidth,
        x: pt.x,
        y: pt.y,
        x2: pt.x,
        y2: pt.y,
      };
    }
    broadcastLiveCursor(pt, draftItemRef.current, true);
    scheduleRender();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();

    if (isPanningRef.current && panStartRef.current) {
      hasUserAdjustedViewportRef.current = true;
      const start = panStartRef.current;
      const nextX = start.vpX + (e.clientX - start.clientX);
      const nextY = start.vpY + (e.clientY - start.clientY);
      setViewport((prev) => ({
        ...prev,
        x: nextX,
        y: nextY,
      }));
      return;
    }

    const pt = screenToWorld(e.clientX, e.clientY);

    // Active drag / resize in `select` mode
    if (selectionActionRef.current) {
      const act = selectionActionRef.current;
      if (act.mode === 'move') {
        const dx = pt.x - act.startWorld.x;
        const dy = pt.y - act.startWorld.y;
        if (Math.hypot(dx, dy) >= 1.5) {
          act.moved = true;
          act.currentItem = translateItem(act.origItem, dx, dy);
          scheduleRender();
          broadcastLiveCursor(pt, act.currentItem);
        }
      } else if (act.mode === 'resize' && act.handle) {
        act.moved = true;
        act.currentItem = resizeItemWithHandle(act.origItem, act.handle, pt);
        scheduleRender();
        broadcastLiveCursor(pt, act.currentItem);
      }
      return;
    }

    // Hover cursor feedback in `select` mode
    if (tool === 'select') {
      const curSelected = selectedItemIdRef.current
        ? itemsMapRef.current[selectedItemIdRef.current] || null
        : null;
      if (curSelected) {
        const h = pickHandleAtPoint(curSelected, pt);
        if (h === 'nw' || h === 'se') {
          setHoverCursorOverride('cursor-nwse-resize');
          return;
        }
        if (h === 'ne' || h === 'sw') {
          setHoverCursorOverride('cursor-nesw-resize');
          return;
        }
        if (h === 'start' || h === 'end') {
          setHoverCursorOverride('cursor-grab');
          return;
        }
      }
      const hovered = pickItemAtPoint(pt, true);
      setHoverCursorOverride(hovered ? 'cursor-move' : null);
      return;
    }

    if (hoverCursorOverride) setHoverCursorOverride(null);

    if (tool === 'eraser') {
      eraserCursorWorldRef.current = pt;
      if (!isDrawingRef.current) {
        scheduleRender();
        return;
      }
    } else if (eraserCursorWorldRef.current) {
      eraserCursorWorldRef.current = null;
    }

    if (!isDrawingRef.current || !draftItemRef.current) {
      return;
    }

    const draft = draftItemRef.current;
    if (draft.type === 'pen' || draft.type === 'highlighter' || draft.type === 'eraser') {
      const pts = draft.points || [];
      const prevPt = pts[pts.length - 1];
      if (!prevPt || Math.hypot(pt.x - prevPt.x, pt.y - prevPt.y) >= 2.5) {
        draft.points = [...pts, pt];
        scheduleRender();
        broadcastLiveCursor(pt, draft);
      }
    } else {
      draft.x2 = pt.x;
      draft.y2 = pt.y;
      scheduleRender();
      broadcastLiveCursor(pt, draft);
    }
  };

  const finishPointerAction = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (isPanningRef.current) {
      isPanningRef.current = false;
      panStartRef.current = null;
      return;
    }

    if (selectionActionRef.current) {
      const act = selectionActionRef.current;
      selectionActionRef.current = null;
      if (isSharedMode) {
        remove(ref(database, `${boardBasePath}/live/${myPeerId}`)).catch(() => {});
      }
      if (act.moved) {
        updateItemInFirebase(act.origItem, act.currentItem);
      }
      scheduleRender();
      return;
    }

    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    const draft = draftItemRef.current;
    draftItemRef.current = null;

    if (isSharedMode) {
      remove(ref(database, `${boardBasePath}/live/${myPeerId}`)).catch(() => {});
    }

    if (!draft) return;

    if (
      (draft.type === 'line' ||
        draft.type === 'arrow' ||
        draft.type === 'rect' ||
        draft.type === 'ellipse') &&
      Math.hypot((draft.x2 ?? 0) - (draft.x ?? 0), (draft.y2 ?? 0) - (draft.y ?? 0)) < 4
    ) {
      scheduleRender();
      return;
    }

    commitItemToFirebase(draft);
    scheduleRender();
  };

  // Double-click text or sticky note in Select mode to re-edit inline!
  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    const pt = screenToWorld(e.clientX, e.clientY);
    const hit = pickItemAtPoint(pt, true);
    if (hit && (hit.type === 'text' || hit.type === 'sticky')) {
      setSelectedItemId(hit.id);
      setTextEditor({
        mode: hit.type,
        editingItemId: hit.id,
        worldX: hit.x ?? pt.x,
        worldY: hit.y ?? pt.y,
        value: hit.text || '',
        color: hit.color,
      });
    }
  };

  // Native non-passive wheel listener so Ctrl/Cmd + Wheel (and trackpad pinch) zooms ONLY the whiteboard
  // around the cursor without triggering Chrome's browser page zoom!
  useEffect(() => {
    const rootEl = boardRootRef.current;
    if (!rootEl) return;

    const onNativeWheel = (e: WheelEvent) => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const isCtrlZoom = e.ctrlKey || e.metaKey;
      const isOverCanvas = e.target === canvas || containerRef.current?.contains(e.target as Node);

      if (!isCtrlZoom && !isOverCanvas) return;

      e.preventDefault();
      e.stopPropagation();

      hasUserAdjustedViewportRef.current = true;
      const rect = canvas.getBoundingClientRect();
      const mouseX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const mouseY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));

      // Smooth exponential zoom factor (great for both mouse wheel notches & trackpad pinch)
      const clampedDelta = Math.max(-180, Math.min(180, e.deltaY));
      const sensitivity = isCtrlZoom ? 0.0026 : 0.0018;
      const zoomFactor = Math.exp(-clampedDelta * sensitivity);

      setViewport((prev) => {
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.zoom * zoomFactor));
        const worldX = (mouseX - prev.x) / prev.zoom;
        const worldY = (mouseY - prev.y) / prev.zoom;
        return {
          zoom: nextZoom,
          x: mouseX - worldX * nextZoom,
          y: mouseY - worldY * nextZoom,
        };
      });
    };

    rootEl.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => {
      rootEl.removeEventListener('wheel', onNativeWheel);
    };
  }, []);

  const adjustZoom = (delta: number) => {
    hasUserAdjustedViewportRef.current = true;
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    setViewport((prev) => {
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.zoom + delta));
      const worldX = (cx - prev.x) / prev.zoom;
      const worldY = (cy - prev.y) / prev.zoom;
      return {
        zoom: nextZoom,
        x: cx - worldX * nextZoom,
        y: cy - worldY * nextZoom,
      };
    });
  };

  // Drag & Drop image file onto whiteboard
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (Array.from(e.dataTransfer.types || []).includes('Files')) {
      e.preventDefault();
      e.stopPropagation();
      setIsDraggingImageFile(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setIsDraggingImageFile(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingImageFile(false);
    const file = Array.from(e.dataTransfer.files || []).find((f) => f.type.startsWith('image/'));
    if (file) {
      insertImageFile(file);
    }
  };

  // Export crisp 1600x900 PNG snapshot
  const buildExportBlob = useCallback(async (): Promise<Blob | null> => {
    const off = document.createElement('canvas');
    off.width = WORLD_W;
    off.height = WORLD_H;
    const ctx = off.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = darkBoard ? '#1E1F22' : '#FFFFFF';
    ctx.fillRect(0, 0, WORLD_W, WORLD_H);

    if (showGrid) {
      ctx.fillStyle = darkBoard ? 'rgba(255,255,255,0.09)' : 'rgba(131,136,153,0.20)';
      for (let gx = 32; gx < WORLD_W; gx += 32) {
        for (let gy = 32; gy < WORLD_H; gy += 32) {
          ctx.fillRect(gx - 0.9, gy - 0.9, 1.8, 1.8);
        }
      }
    }

    for (const item of itemsList) {
      if (item.type === 'image') {
        drawWhiteboardItem(ctx, item, darkBoard, imageCacheRef.current, undefined, false);
      }
    }

    const annOff = document.createElement('canvas');
    annOff.width = WORLD_W;
    annOff.height = WORLD_H;
    const annCtx = annOff.getContext('2d');
    if (annCtx) {
      for (const item of itemsList) {
        if (item.type !== 'image') {
          drawWhiteboardItem(annCtx, item, darkBoard, imageCacheRef.current, undefined, false);
        }
      }
      ctx.drawImage(annOff, 0, 0);
    }

    return new Promise((resolve) => off.toBlob((blob) => resolve(blob), 'image/png'));
  }, [itemsList, darkBoard, showGrid]);

  const handleDownloadPng = async () => {
    const blob = await buildExportBlob();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeTitle = (roomTitle || 'whiteboard').replace(/[^a-zA-Z0-9\u00C0-\u1EF9_-]+/g, '-');
    a.href = url;
    a.download = `whiteboard-${safeTitle}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    sahoToast.success('Đã tải ảnh bảng vẽ (.png)');
  };

  const handleCopyPng = async () => {
    const blob = await buildExportBlob();
    if (!blob) return;
    try {
      if (navigator.clipboard && 'ClipboardItem' in window) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setCopiedPng(true);
        sahoToast.success('Đã sao chép ảnh bảng vẽ — dán thẳng vào Task hoặc Chat!');
        setTimeout(() => setCopiedPng(false), 2000);
      } else {
        await handleDownloadPng();
      }
    } catch {
      await handleDownloadPng();
    }
  };

  const cursorClass =
    hoverCursorOverride ||
    (tool === 'select'
      ? 'cursor-default'
      : tool === 'pan'
      ? 'cursor-grab active:cursor-grabbing'
      : tool === 'text'
      ? 'cursor-text'
      : tool === 'eraser'
      ? 'cursor-pointer'
      : 'cursor-crosshair');

  const editorScreenPos = textEditor ? worldToScreen(textEditor.worldX, textEditor.worldY) : null;

  return (
    <div
      ref={boardRootRef}
      onClick={(e) => e.stopPropagation()}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex-1 min-w-0 min-h-0 rounded-[16px] border border-[#E8E9EF] dark:border-[#323438] bg-[#EEF1F6] dark:bg-[#141414] overflow-hidden flex flex-col select-none shadow-[0_2px_12px_rgba(29,32,42,0.06)]"
    >
      {/* Hidden file picker for 1-click Image insertion */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) insertImageFile(file);
          e.target.value = '';
        }}
      />

      {/* TOP BAR (Desktop): Single balanced horizontal row — Tools grouped logically on left/center, actions on right */}
      <div className="hidden md:flex px-2.5 py-1.5 bg-white/95 dark:bg-[#202124]/95 border-b border-[#E8E9EF] dark:border-[#323438] items-center justify-between gap-2 flex-nowrap shrink-0 z-20">
        {/* Left + Center: Scrollable Grouped Tool Ribbon (never breaks onto a second crooked line) */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto no-scrollbar">
          {/* Compact Board Badge (reflects Personal vs Shared mode) */}
          {viewMode === 'shared-by-me' ? (
            <div className="inline-flex items-center gap-1.5 h-7 px-2 rounded-[8px] bg-[rgba(10,177,133,0.12)] border border-[#0AB185]/30 text-[#088E6A] dark:text-emerald-300 text-[11.5px] font-bold shrink-0">
              <span className="w-2 h-2 rounded-full bg-[#0AB185] animate-pulse shrink-0" />
              <span className="hidden sm:inline">Đang chia sẻ</span>
            </div>
          ) : viewMode === 'shared-by-other' ? (
            <div
              className="inline-flex items-center gap-1.5 h-7 px-2 rounded-[8px] bg-[rgba(24,144,255,0.12)] border border-[#1890FF]/25 text-[#1890FF] text-[11.5px] font-bold shrink-0 max-w-[170px]"
              title={`Đang xem bảng vẽ chia sẻ bởi ${openedByName || 'thành viên'}`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline truncate">
                Bảng của {openedByName || 'thành viên'}
              </span>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 h-7 px-2 rounded-[8px] bg-[#F3F4F7] dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#3C4043] text-[#4B5563] dark:text-slate-200 text-[11.5px] font-bold shrink-0">
              <Pencil className="w-3.5 h-3.5 text-[#1890FF]" />
              <span className="hidden sm:inline">Bảng cá nhân</span>
            </div>
          )}

          {isSharedMode && remoteLiveCursors.length > 0 && (
            <SahoTooltip
              content={`${remoteLiveCursors.length} thành viên đang vẽ`}
              placement="bottom"
            >
              <span className="inline-flex items-center gap-1 h-6 px-2 rounded-full bg-[rgba(10,177,133,0.12)] text-[#0AB185] text-[10.5px] font-semibold shrink-0">
                <Users className="w-3 h-3" />
                <span>{remoteLiveCursors.length}</span>
              </span>
            </SahoTooltip>
          )}

          {/* Grouped Tool Palette: Pointer & Hand | Pens & Eraser | Shapes & Lines | Text, Sticky & Image | Colors | Stroke Width */}
          <div className="flex items-center gap-0.5 p-0.5 rounded-[10px] bg-[#F3F4F7] dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#3C4043] shrink-0">
            {TOOL_GROUPS.map((group, gIdx) => (
              <React.Fragment key={group.key}>
                {gIdx > 0 && (
                  <span className="w-px h-4 bg-[#D8DCE6] dark:bg-[#3C4043] mx-0.5 shrink-0" />
                )}
                {group.items.map((t) => {
                  const Icon = t.icon;
                  const active = tool === t.id;
                  return (
                    <SahoTooltip
                      key={t.id}
                      content={t.label}
                      shortcut={t.shortcut}
                      placement="bottom"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setTool(t.id);
                          if (t.id !== 'select') setSelectedItemId(null);
                        }}
                        aria-label={t.label}
                        className={`w-7 h-7 rounded-[7px] flex items-center justify-center transition cursor-pointer shrink-0 ${
                          active
                            ? 'bg-[#1890FF] text-white shadow-xs'
                            : 'text-[#5B6070] dark:text-slate-300 hover:bg-white dark:hover:bg-[#323438] hover:text-[#1D202A] dark:hover:text-white'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </button>
                    </SahoTooltip>
                  );
                })}
              </React.Fragment>
            ))}

            {/* Insert / Paste Image (grouped cleanly right after Text & Sticky Note) */}
            <SahoTooltip
              content="Chèn ảnh (kéo thả hoặc dán)"
              shortcut="Ctrl+V"
              placement="bottom"
            >
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                aria-label="Chèn ảnh"
                className="w-7 h-7 rounded-[7px] flex items-center justify-center transition cursor-pointer shrink-0 text-[#5B6070] dark:text-slate-300 hover:bg-white dark:hover:bg-[#323438] hover:text-[#1890FF]"
              >
                <ImagePlus className="w-3.5 h-3.5" />
              </button>
            </SahoTooltip>

            <span className="w-px h-4 bg-[#D8DCE6] dark:bg-[#3C4043] mx-1 shrink-0" />

            {/* Color Swatches (also recolors currently selected object!) */}
            <div className="flex items-center gap-1 px-0.5 shrink-0">
              {PALETTE.map((c) => {
                const active = selectedItem ? selectedItem.color === c.hex : color === c.hex;
                const swatchHex = resolveDisplayColor(c.hex, darkBoard);
                return (
                  <SahoTooltip
                    key={c.hex}
                    content={selectedItem ? `Đổi màu sang ${c.label}` : c.label}
                    placement="bottom"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setColor(c.hex);
                        if (selectedItem && selectedItem.type !== 'image' && selectedItem.color !== c.hex) {
                          updateItemInFirebase(selectedItem, { ...selectedItem, color: c.hex });
                        } else if (tool === 'eraser' || tool === 'pan') {
                          setTool('pen');
                        }
                      }}
                      aria-label={c.label}
                      className={`w-4 h-4 rounded-full transition cursor-pointer shrink-0 ${
                        active
                          ? 'ring-2 ring-offset-1 ring-[#1890FF] dark:ring-offset-[#292A2D] scale-110'
                          : 'hover:scale-110 ring-1 ring-black/15 dark:ring-white/20'
                      }`}
                      style={{ backgroundColor: swatchHex }}
                    />
                  </SahoTooltip>
                );
              })}
            </div>

            <span className="w-px h-4 bg-[#D8DCE6] dark:bg-[#3C4043] mx-1 shrink-0" />

            {/* Stroke Width Dots (also updates currently selected object!) */}
            <div className="flex items-center gap-0.5 px-0.5 shrink-0">
              {STROKE_WIDTHS.map((sw) => {
                const active = selectedItem
                  ? selectedItem.strokeWidth === sw.value
                  : strokeWidth === sw.value;
                return (
                  <SahoTooltip
                    key={sw.value}
                    content={`Độ dày nét: ${sw.label}`}
                    placement="bottom"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setStrokeWidth(sw.value);
                        if (
                          selectedItem &&
                          selectedItem.type !== 'image' &&
                          selectedItem.type !== 'sticky' &&
                          selectedItem.strokeWidth !== sw.value
                        ) {
                          updateItemInFirebase(selectedItem, { ...selectedItem, strokeWidth: sw.value });
                        }
                      }}
                      aria-label={`Nét ${sw.label}`}
                      className={`w-6 h-7 rounded-[6px] flex items-center justify-center transition cursor-pointer ${
                        active
                          ? 'bg-white dark:bg-[#3C4043] shadow-2xs ring-1 ring-[#1890FF]/45'
                          : 'hover:bg-white/70 dark:hover:bg-[#323438]'
                      }`}
                    >
                      <span
                        className={`${sw.dotClass} rounded-full`}
                        style={{ backgroundColor: active ? '#1890FF' : darkBoard ? '#E8EAED' : '#5B6070' }}
                      />
                    </button>
                  </SahoTooltip>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Other Actions (Undo/Redo | Export/Clear | Fullscreen/Hide/Close) */}
        <div className="flex items-center gap-1 shrink-0">
          <SahoTooltip content="Hoàn tác" shortcut="Ctrl+Z" placement="bottom">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              aria-label="Hoàn tác"
              className="w-7 h-7 rounded-[7px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF] hover:text-[#1890FF] disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
          </SahoTooltip>
          <SahoTooltip content="Làm lại" shortcut="Ctrl+Y" placement="bottom">
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              aria-label="Làm lại"
              className="w-7 h-7 rounded-[7px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF] hover:text-[#1890FF] disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center transition cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </SahoTooltip>

          <span className="w-px h-4 bg-[#E8E9EF] dark:bg-[#3C4043] mx-0.5" />

          <SahoTooltip content="Sao chép ảnh bảng vẽ" placement="bottom">
            <button
              type="button"
              onClick={handleCopyPng}
              aria-label="Sao chép ảnh bảng vẽ"
              className="w-7 h-7 rounded-[7px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF] hover:text-[#1890FF] flex items-center justify-center transition cursor-pointer"
            >
              {copiedPng ? <Check className="w-3.5 h-3.5 text-[#0AB185]" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </SahoTooltip>

          <SahoTooltip content="Tải ảnh PNG" placement="bottom">
            <button
              type="button"
              onClick={handleDownloadPng}
              aria-label="Tải ảnh PNG"
              className="w-7 h-7 rounded-[7px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF] hover:text-[#1890FF] flex items-center justify-center transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </SahoTooltip>

          <SahoTooltip
            content={confirmClear ? 'Bấm lần nữa để xóa hết bảng' : 'Xóa toàn bộ bảng vẽ'}
            placement="bottom"
          >
            <button
              type="button"
              onClick={handleClearBoard}
              disabled={itemsList.length === 0}
              aria-label="Xóa toàn bộ bảng vẽ"
              className={`h-7 px-2 rounded-[7px] border text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                confirmClear
                  ? 'bg-[#FF4D4F] border-[#FF4D4F] text-white'
                  : 'border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 hover:border-[#FF4D4F] hover:text-[#FF4D4F]'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {confirmClear && <span>Xác nhận?</span>}
            </button>
          </SahoTooltip>

          <span className="w-px h-4 bg-[#E8E9EF] dark:bg-[#3C4043] mx-0.5" />

          {onToggleFullscreen && (
            <SahoTooltip
              content={isInFullscreen ? 'Thu nhỏ toàn màn hình' : 'Phóng to toàn màn hình'}
              placement="bottom"
            >
              <button
                type="button"
                onClick={onToggleFullscreen}
                aria-label={isInFullscreen ? 'Thu nhỏ toàn màn hình' : 'Phóng to toàn màn hình'}
                className="w-7 h-7 rounded-[7px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF] hover:text-[#1890FF] flex items-center justify-center transition cursor-pointer"
              >
                {isInFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </SahoTooltip>
          )}

          {/* Explicit Room Broadcast / Personal Mode Controls */}
          {viewMode === 'personal' && (
            <SahoTooltip
              content="Chia sẻ bảng vẽ này cho tất cả mọi người trong phòng cùng xem"
              placement="bottom"
            >
              <button
                type="button"
                onClick={onShareToRoom}
                aria-label="Mở cho mọi người"
                className="h-7 px-2.5 rounded-[7px] bg-[#1890FF] hover:bg-[#40A9FF] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0 active:scale-95"
              >
                <Users className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Mở cho mọi người</span>
              </button>
            </SahoTooltip>
          )}

          {viewMode === 'shared-by-me' && (
            <SahoTooltip
              content="Ngừng hiển thị cho mọi người, giữ lại làm bảng cá nhân của bạn"
              placement="bottom"
            >
              <button
                type="button"
                onClick={onStopSharing}
                aria-label="Dừng chia sẻ"
                className="h-7 px-2.5 rounded-[7px] border border-[#0AB185]/45 bg-[rgba(10,177,133,0.10)] hover:bg-[rgba(10,177,133,0.18)] text-[#088E6A] dark:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0 active:scale-95"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Dừng chia sẻ</span>
              </button>
            </SahoTooltip>
          )}

          {viewMode === 'shared-by-other' && (
            <>
              {onSwitchToPersonal && (
                <SahoTooltip
                  content="Chuyển sang bảng vẽ cá nhân của riêng bạn"
                  placement="bottom"
                >
                  <button
                    type="button"
                    onClick={onSwitchToPersonal}
                    aria-label="Bảng riêng"
                    className="h-7 px-2 rounded-[7px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 hover:border-[#1890FF] hover:text-[#1890FF] text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer shrink-0"
                  >
                    <Pencil className="w-3 h-3" />
                    <span className="hidden xl:inline">Bảng riêng</span>
                  </button>
                </SahoTooltip>
              )}
              {canForceStopShare && (
                <SahoTooltip
                  content="Tắt chia sẻ bảng vẽ cho cả phòng (Admin)"
                  placement="bottom"
                >
                  <button
                    type="button"
                    onClick={onStopSharing}
                    aria-label="Dừng chia sẻ"
                    className="h-7 px-2 rounded-[7px] border border-[#FFA940]/50 bg-[rgba(255,169,64,0.12)] hover:bg-[rgba(255,169,64,0.22)] text-[#D46B08] dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer shrink-0"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span className="hidden xl:inline">Dừng chia sẻ</span>
                  </button>
                </SahoTooltip>
              )}
            </>
          )}

          <SahoTooltip
            content={
              viewMode === 'shared-by-me'
                ? 'Dừng chia sẻ & đóng bảng vẽ'
                : viewMode === 'shared-by-other'
                ? 'Ẩn bảng vẽ trên màn hình của bạn'
                : 'Đóng bảng vẽ cá nhân'
            }
            placement="bottom"
          >
            <button
              type="button"
              onClick={onClose}
              aria-label={viewMode === 'shared-by-other' ? 'Ẩn bảng vẽ' : 'Đóng bảng vẽ'}
              className="h-7 px-2 rounded-[7px] border border-[#FF4D4F]/35 bg-[rgba(255,77,79,0.08)] hover:bg-[#FF4D4F] text-[#FF4D4F] hover:text-white text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">
                {viewMode === 'shared-by-other' ? 'Ẩn' : 'Đóng'}
              </span>
            </button>
          </SahoTooltip>
        </div>
      </div>

      {/* TOP BAR (Mobile): Compact single row prioritizing Draw, Erase, Color/Size, Undo/Redo, Clear + collapsed More menu */}
      <div className="relative flex md:hidden flex-col shrink-0 z-20 bg-white/95 dark:bg-[#202124]/95 border-b border-[#E8E9EF] dark:border-[#323438]">
        <div className="px-2 py-1.5 flex items-center justify-between gap-1">
          {/* Primary Draw / Erase / Style group */}
          <div className="flex items-center gap-1">
            <div className="flex items-center gap-0.5 p-0.5 rounded-[9px] bg-[#F3F4F7] dark:bg-[#292A2D] border border-[#E8E9EF] dark:border-[#3C4043]">
              <button
                type="button"
                onClick={() => {
                  setTool('pen');
                  setSelectedItemId(null);
                  setShowMobileToolsMenu(false);
                }}
                aria-label="Bút vẽ"
                className={`w-8 h-8 rounded-[7px] flex items-center justify-center transition cursor-pointer ${
                  tool === 'pen'
                    ? 'bg-[#1890FF] text-white shadow-xs'
                    : 'text-[#5B6070] dark:text-slate-300'
                }`}
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setTool('eraser');
                  setSelectedItemId(null);
                  setShowMobileToolsMenu(false);
                  setShowMobileStylePopover(false);
                }}
                aria-label="Tẩy từng nét"
                className={`w-8 h-8 rounded-[7px] flex items-center justify-center transition cursor-pointer ${
                  tool === 'eraser'
                    ? 'bg-[#1890FF] text-white shadow-xs'
                    : 'text-[#5B6070] dark:text-slate-300'
                }`}
              >
                <Eraser className="w-4 h-4" />
              </button>
              {/* Show active secondary tool badge if user selected something else from More menu */}
              {tool !== 'pen' && tool !== 'eraser' && (() => {
                const activeDef = TOOL_LIST.find((t) => t.id === tool);
                if (!activeDef) return null;
                const ActiveIcon = activeDef.icon;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMobileToolsMenu((v) => !v);
                      setShowMobileStylePopover(false);
                    }}
                    aria-label={activeDef.label}
                    className="w-8 h-8 rounded-[7px] flex items-center justify-center bg-[#1890FF] text-white shadow-xs cursor-pointer"
                  >
                    <ActiveIcon className="w-4 h-4" />
                  </button>
                );
              })()}
            </div>

            {/* Color & Stroke Width toggle */}
            <button
              type="button"
              onClick={() => {
                setShowMobileStylePopover((v) => !v);
                setShowMobileToolsMenu(false);
              }}
              aria-label="Màu và độ dày nét"
              className={`w-8 h-8 rounded-[8px] border flex items-center justify-center transition cursor-pointer ${
                showMobileStylePopover
                  ? 'border-[#1890FF] bg-[rgba(24,144,255,0.10)]'
                  : 'border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D]'
              }`}
            >
              <span
                className="w-4 h-4 rounded-full ring-1 ring-black/15 dark:ring-white/25"
                style={{
                  backgroundColor: resolveDisplayColor(
                    selectedItem ? selectedItem.color : color,
                    darkBoard
                  ),
                }}
              />
            </button>
          </div>

          {/* Right: Undo / Redo / Clear / Share / More / Close */}
          <div className="flex items-center gap-0.5 sm:gap-1">
            <button
              type="button"
              onClick={handleUndo}
              disabled={undoStack.length === 0}
              aria-label="Hoàn tác"
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-[8px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 disabled:opacity-35 flex items-center justify-center cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              aria-label="Làm lại"
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-[8px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 disabled:opacity-35 flex items-center justify-center cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleClearBoard}
              disabled={itemsList.length === 0}
              aria-label="Xóa toàn bộ bảng vẽ"
              className={`h-7 sm:h-8 rounded-[8px] border text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer disabled:opacity-35 ${
                confirmClear
                  ? 'px-2 bg-[#FF4D4F] border-[#FF4D4F] text-white'
                  : 'w-7 sm:w-8 border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {confirmClear && <span>Xóa?</span>}
            </button>
            {viewMode === 'personal' && (
              <button
                type="button"
                onClick={onShareToRoom}
                aria-label="Mở cho mọi người xem"
                className="w-7 h-7 sm:w-8 sm:h-8 rounded-[8px] border border-[#1890FF]/35 bg-[rgba(24,144,255,0.12)] text-[#1890FF] flex items-center justify-center cursor-pointer"
              >
                <Users className="w-3.5 h-3.5" />
              </button>
            )}
            {viewMode === 'shared-by-me' && (
              <button
                type="button"
                onClick={onStopSharing}
                aria-label="Dừng chia sẻ"
                className="relative w-7 h-7 sm:w-8 sm:h-8 rounded-[8px] border border-[#0AB185]/45 bg-[rgba(10,177,133,0.14)] text-[#088E6A] dark:text-emerald-300 flex items-center justify-center cursor-pointer"
              >
                <Users className="w-3.5 h-3.5" />
                <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#0AB185] animate-pulse" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShowMobileToolsMenu((v) => !v);
                setShowMobileStylePopover(false);
              }}
              aria-label="Thêm công cụ"
              className={`w-7 h-7 sm:w-8 sm:h-8 rounded-[8px] border flex items-center justify-center transition cursor-pointer ${
                showMobileToolsMenu
                  ? 'border-[#1890FF] bg-[rgba(24,144,255,0.10)] text-[#1890FF]'
                  : 'border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300'
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={viewMode === 'shared-by-other' ? 'Ẩn bảng vẽ' : 'Đóng bảng vẽ'}
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-[8px] border border-[#FF4D4F]/35 bg-[rgba(255,77,79,0.08)] text-[#FF4D4F] flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Slim mobile status strip when in shared mode */}
        {isSharedMode && (
          <div className="px-2.5 py-1 border-t border-[#E8E9EF] dark:border-[#323438] bg-[#F8FAFC] dark:bg-[#1C1D20] flex items-center justify-between gap-2 text-[11px]">
            {viewMode === 'shared-by-me' ? (
              <>
                <span className="inline-flex items-center gap-1.5 text-[#088E6A] dark:text-emerald-300 font-semibold truncate">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0AB185] animate-pulse shrink-0" />
                  <span className="truncate">Đang chia sẻ cho cả phòng</span>
                </span>
                <button
                  type="button"
                  onClick={onStopSharing}
                  className="h-6 px-2 rounded-[6px] border border-[#0AB185]/45 bg-[rgba(10,177,133,0.10)] text-[#088E6A] dark:text-emerald-300 text-[10.5px] font-semibold shrink-0 cursor-pointer"
                >
                  Dừng chia sẻ
                </button>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5 text-[#1890FF] font-semibold truncate">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#1890FF] shrink-0" />
                  <span className="truncate">
                    Đang xem bảng của {openedByName || 'thành viên'}
                  </span>
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {onSwitchToPersonal && (
                    <button
                      type="button"
                      onClick={onSwitchToPersonal}
                      className="h-6 px-2 rounded-[6px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 text-[10.5px] font-semibold cursor-pointer"
                    >
                      Bảng riêng
                    </button>
                  )}
                  {canForceStopShare && (
                    <button
                      type="button"
                      onClick={onStopSharing}
                      className="h-6 px-2 rounded-[6px] border border-[#FFA940]/50 bg-[rgba(255,169,64,0.12)] text-[#D46B08] dark:text-amber-300 text-[10.5px] font-semibold cursor-pointer"
                    >
                      Dừng
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* Mobile inline Color & Stroke Width row */}
        {showMobileStylePopover && (
          <div className="px-2.5 py-2 border-t border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1C1D20] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {PALETTE.map((c) => {
                const active = selectedItem ? selectedItem.color === c.hex : color === c.hex;
                const swatchHex = resolveDisplayColor(c.hex, darkBoard);
                return (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => {
                      setColor(c.hex);
                      if (selectedItem && selectedItem.type !== 'image' && selectedItem.color !== c.hex) {
                        updateItemInFirebase(selectedItem, { ...selectedItem, color: c.hex });
                      } else if (tool === 'eraser' || tool === 'pan') {
                        setTool('pen');
                      }
                      setShowMobileStylePopover(false);
                    }}
                    aria-label={c.label}
                    className={`w-6 h-6 rounded-full transition cursor-pointer shrink-0 ${
                      active
                        ? 'ring-2 ring-offset-2 ring-[#1890FF] dark:ring-offset-[#1C1D20] scale-105'
                        : 'ring-1 ring-black/15 dark:ring-white/25'
                    }`}
                    style={{ backgroundColor: swatchHex }}
                  />
                );
              })}
            </div>

            <span className="w-px h-5 bg-[#D8DCE6] dark:bg-[#3C4043] shrink-0" />

            <div className="flex items-center gap-1 shrink-0">
              {STROKE_WIDTHS.map((sw) => {
                const active = selectedItem
                  ? selectedItem.strokeWidth === sw.value
                  : strokeWidth === sw.value;
                return (
                  <button
                    key={sw.value}
                    type="button"
                    onClick={() => {
                      setStrokeWidth(sw.value);
                      if (
                        selectedItem &&
                        selectedItem.type !== 'image' &&
                        selectedItem.type !== 'sticky' &&
                        selectedItem.strokeWidth !== sw.value
                      ) {
                        updateItemInFirebase(selectedItem, { ...selectedItem, strokeWidth: sw.value });
                      }
                      setShowMobileStylePopover(false);
                    }}
                    aria-label={`Nét ${sw.label}`}
                    className={`w-7 h-7 rounded-[7px] flex items-center justify-center transition cursor-pointer ${
                      active
                        ? 'bg-white dark:bg-[#3C4043] shadow-2xs ring-1 ring-[#1890FF]/50'
                        : 'hover:bg-white/70 dark:hover:bg-[#323438]'
                    }`}
                  >
                    <span
                      className={`${sw.dotClass} rounded-full`}
                      style={{ backgroundColor: active ? '#1890FF' : darkBoard ? '#E8EAED' : '#5B6070' }}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Mobile collapsed More Tools & Actions panel */}
        {showMobileToolsMenu && (
          <div className="px-2.5 py-2.5 border-t border-[#E8E9EF] dark:border-[#323438] bg-[#FAFBFD] dark:bg-[#1C1D20] flex flex-col gap-2.5">
            {/* Other drawing tools */}
            <div>
              <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#838899] dark:text-slate-400 mb-1.5 px-0.5">
                Công cụ khác
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {TOOL_LIST.filter((t) => t.id !== 'pen' && t.id !== 'eraser').map((t) => {
                  const Icon = t.icon;
                  const active = tool === t.id;
                  const shortLabel =
                    t.id === 'select'
                      ? 'Chọn'
                      : t.id === 'pan'
                      ? 'Kéo'
                      : t.id === 'highlighter'
                      ? 'Dạ quang'
                      : t.id === 'line'
                      ? 'Đường'
                      : t.id === 'arrow'
                      ? 'Mũi tên'
                      : t.id === 'rect'
                      ? 'Chữ nhật'
                      : t.id === 'ellipse'
                      ? 'Hình tròn'
                      : t.id === 'text'
                      ? 'Chữ'
                      : 'Note';
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setTool(t.id);
                        if (t.id !== 'select') setSelectedItemId(null);
                        setShowMobileToolsMenu(false);
                      }}
                      className={`py-1.5 px-1 rounded-[8px] border flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition cursor-pointer ${
                        active
                          ? 'bg-[#1890FF] border-[#1890FF] text-white'
                          : 'bg-white dark:bg-[#292A2D] border-[#E8E9EF] dark:border-[#3C4043] text-[#5B6070] dark:text-slate-300'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span className="truncate max-w-full">{shortLabel}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileToolsMenu(false);
                    imageInputRef.current?.click();
                  }}
                  className="py-1.5 px-1 rounded-[8px] border bg-white dark:bg-[#292A2D] border-[#E8E9EF] dark:border-[#3C4043] text-[#5B6070] dark:text-slate-300 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>Chèn ảnh</span>
                </button>
              </div>
            </div>

            {/* Secondary actions & view toggles */}
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#E8E9EF] dark:border-[#323438]">
              <button
                type="button"
                onClick={() => {
                  handleCopyPng();
                  setShowMobileToolsMenu(false);
                }}
                className="h-7 px-2.5 rounded-[7px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedPng ? <Check className="w-3.5 h-3.5 text-[#0AB185]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Chép ảnh</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  handleDownloadPng();
                  setShowMobileToolsMenu(false);
                }}
                className="h-7 px-2.5 rounded-[7px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Tải PNG</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowGrid((v) => !v);
                  setShowMobileToolsMenu(false);
                }}
                className={`h-7 px-2.5 rounded-[7px] border text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                  showGrid
                    ? 'border-[#1890FF]/40 bg-[rgba(24,144,255,0.10)] text-[#1890FF]'
                    : 'border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                <span>Lưới</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDarkBoard((v) => !v);
                  setShowMobileToolsMenu(false);
                }}
                className="h-7 px-2.5 rounded-[7px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                {darkBoard ? <Sun className="w-3.5 h-3.5 text-[#FFA940]" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{darkBoard ? 'Nền sáng' : 'Nền tối'}</span>
              </button>
              {onToggleFullscreen && (
                <button
                  type="button"
                  onClick={() => {
                    onToggleFullscreen();
                    setShowMobileToolsMenu(false);
                  }}
                  className="h-7 px-2.5 rounded-[7px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {isInFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  <span>{isInFullscreen ? 'Thu nhỏ' : 'Toàn màn'}</span>
                </button>
              )}
              {viewMode === 'personal' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileToolsMenu(false);
                    onShareToRoom();
                  }}
                  className="h-7 px-2.5 rounded-[7px] bg-[#1890FF] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Mở cho mọi người xem</span>
                </button>
              )}
              {viewMode === 'shared-by-me' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileToolsMenu(false);
                    onStopSharing();
                  }}
                  className="h-7 px-2.5 rounded-[7px] border border-[#0AB185]/45 bg-[rgba(10,177,133,0.10)] text-[#088E6A] dark:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>Dừng chia sẻ cả phòng</span>
                </button>
              )}
              {viewMode === 'shared-by-other' && onSwitchToPersonal && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileToolsMenu(false);
                    onSwitchToPersonal();
                  }}
                  className="h-7 px-2.5 rounded-[7px] border border-[#E8E9EF] dark:border-[#3C4043] bg-white dark:bg-[#292A2D] text-[#5B6070] dark:text-slate-300 text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>Chuyển sang bảng riêng</span>
                </button>
              )}
              {viewMode === 'shared-by-other' && canForceStopShare && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMobileToolsMenu(false);
                    onStopSharing();
                  }}
                  className="h-7 px-2.5 rounded-[7px] border border-[#FFA940]/50 bg-[rgba(255,169,64,0.12)] text-[#D46B08] dark:text-amber-300 text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  <span>Dừng chia sẻ</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setShowMobileToolsMenu(false);
                  onClose();
                }}
                className="h-7 px-2.5 rounded-[7px] border border-[#FF4D4F]/35 bg-[rgba(255,77,79,0.08)] text-[#FF4D4F] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>{viewMode === 'shared-by-other' ? 'Ẩn bảng' : 'Đóng bảng'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* INTERACTIVE CANVAS STAGE */}
      <div ref={containerRef} className="relative flex-1 min-h-0 w-full overflow-hidden">
        <SeasonalWhiteboardCorner />
        <canvas
          ref={canvasRef}
          onPointerDown={(e) => {
            if (showMobileToolsMenu) setShowMobileToolsMenu(false);
            if (showMobileStylePopover) setShowMobileStylePopover(false);
            handlePointerDown(e);
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointerAction}
          onPointerCancel={finishPointerAction}
          onPointerLeave={() => {
            if (eraserCursorWorldRef.current) {
              eraserCursorWorldRef.current = null;
              scheduleRender();
            }
          }}
          onDoubleClick={handleDoubleClick}
          className={`block w-full h-full touch-none ${cursorClass}`}
        />

        {/* Drag-over Image Drop Overlay */}
        {isDraggingImageFile && (
          <div className="pointer-events-none absolute inset-3 z-30 rounded-[14px] border-2 border-dashed border-[#1890FF] bg-[rgba(24,144,255,0.10)] backdrop-blur-[1px] flex items-center justify-center">
            <div className="px-4 py-2.5 rounded-[10px] bg-white dark:bg-[#202124] border border-[#1890FF]/40 shadow-lg text-[13px] font-semibold text-[#1890FF] inline-flex items-center gap-2">
              <ImagePlus className="w-4 h-4" />
              <span>Thả ảnh vào đây để dán lên bảng vẽ</span>
            </div>
          </div>
        )}

        {/* Inline Floating Text / Sticky Note Editor */}
        {textEditor && editorScreenPos && (
          <div
            style={{
              left: `${Math.max(12, Math.min((containerRef.current?.clientWidth || 400) - 230, editorScreenPos.left))}px`,
              top: `${Math.max(12, Math.min((containerRef.current?.clientHeight || 300) - 150, editorScreenPos.top))}px`,
            }}
            className="absolute z-30"
          >
            {textEditor.mode === 'sticky' ? (
              <div
                style={{
                  backgroundColor: (STICKY_BG_MAP[textEditor.color] || STICKY_BG_MAP['#FFA940']).bg,
                  borderColor: (STICKY_BG_MAP[textEditor.color] || STICKY_BG_MAP['#FFA940']).border,
                }}
                className="w-[216px] rounded-[12px] border-2 shadow-xl p-2.5"
              >
                <textarea
                  ref={textEditorInputRef}
                  rows={4}
                  value={textEditor.value}
                  onChange={(e) =>
                    setTextEditor((prev) => (prev ? { ...prev, value: e.target.value } : null))
                  }
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Escape') {
                      setTextEditor(null);
                    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || !e.shiftKey)) {
                      e.preventDefault();
                      commitTextEditor();
                    }
                  }}
                  placeholder="Nhập ghi chú dính... (Enter để dán)"
                  className="saho-input-inner w-full bg-transparent text-[13px] leading-snug text-[#1D202A] placeholder:text-[#838899] resize-none outline-none border-0 p-0"
                />
                <div className="flex items-center justify-end gap-1 mt-1.5">
                  <button
                    type="button"
                    onClick={() => setTextEditor(null)}
                    className="h-6 px-2 rounded text-[11px] font-medium text-[#5B6070] hover:bg-black/5 cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={commitTextEditor}
                    className="h-6 px-2.5 rounded bg-[#1890FF] text-white text-[11px] font-semibold hover:bg-[#40A9FF] cursor-pointer"
                  >
                    {textEditor.editingItemId ? 'Lưu' : 'Dán'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-white/95 dark:bg-[#202124]/95 border-2 border-[#1890FF] rounded-[10px] shadow-xl px-2.5 py-2 min-w-[180px] max-w-[320px]">
                <textarea
                  ref={textEditorInputRef}
                  rows={2}
                  value={textEditor.value}
                  onChange={(e) =>
                    setTextEditor((prev) => (prev ? { ...prev, value: e.target.value } : null))
                  }
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Escape') {
                      setTextEditor(null);
                    } else if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      commitTextEditor();
                    }
                  }}
                  onBlur={commitTextEditor}
                  placeholder="Nhập chữ... (Enter để xong)"
                  style={{ color: resolveDisplayColor(textEditor.color, darkBoard) }}
                  className="saho-input-inner w-full bg-transparent text-[14px] font-semibold leading-snug placeholder:text-[#A2A6B4] resize-none outline-none border-0 p-0"
                />
              </div>
            )}
          </div>
        )}

        {/* Empty-state subtle hint */}
        {itemsList.length === 0 && !textEditor && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-4">
            <div className="px-4 py-2 rounded-full bg-white/85 dark:bg-[#202124]/85 border border-[#E8E9EF] dark:border-[#323438] text-[12px] text-[#838899] dark:text-slate-400 backdrop-blur-xs shadow-xs text-center">
              <span className="sm:hidden">Chạm để vẽ phác thảo lên bảng</span>
              <span className="hidden sm:inline">
                Vẽ phác thảo hoặc bấm <strong className="font-semibold text-[#1D202A] dark:text-slate-200">Ctrl+V</strong> để dán ảnh trực tiếp lên bảng
              </span>
            </div>
          </div>
        )}

        {/* Selected Object Floating Action Bar (bottom-right) */}
        {selectedItem && !textEditor && (
          <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] bg-white/95 dark:bg-[#202124]/95 border border-[#1890FF]/35 backdrop-blur-md shadow-sm text-[11px] text-[#5B6070] dark:text-slate-300">
            <span className="hidden sm:inline">
              Kéo để di chuyển
              {selectedItem.type === 'text' || selectedItem.type === 'sticky'
                ? ' · Double-click để sửa chữ'
                : selectedItem.type === 'image' ||
                  selectedItem.type === 'rect' ||
                  selectedItem.type === 'ellipse'
                ? ' · Kéo góc để đổi cỡ'
                : ''}
            </span>
            <SahoTooltip content="Xóa đối tượng đang chọn" shortcut="Del" placement="top">
              <button
                type="button"
                onClick={() => deleteItemFromFirebase(selectedItem)}
                className="h-6 px-2 rounded-[6px] bg-[rgba(255,77,79,0.10)] hover:bg-[#FF4D4F] text-[#FF4D4F] hover:text-white font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Xóa</span>
              </button>
            </SahoTooltip>
          </div>
        )}

        {/* BOTTOM-LEFT FLOATING VIEW CONTROLS (Compact on mobile: zoom only; full controls on desktop) */}
        <div className="absolute bottom-2.5 left-2.5 sm:bottom-3 sm:left-3 z-20 flex items-center gap-0.5 sm:gap-1 px-1 sm:px-1.5 py-0.5 sm:py-1 rounded-[10px] bg-white/92 dark:bg-[#202124]/92 border border-[#E8E9EF] dark:border-[#3C4043] backdrop-blur-md shadow-sm">
          <SahoTooltip content="Thu nhỏ bảng (Ctrl + cuộn xuống)" placement="top">
            <button
              type="button"
              onClick={() => adjustZoom(-0.15)}
              aria-label="Thu nhỏ bảng"
              className="w-6 h-6 rounded-[6px] hover:bg-[#F3F4F7] dark:hover:bg-[#323438] text-[#5B6070] dark:text-slate-300 flex items-center justify-center transition cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
          </SahoTooltip>
          <SahoTooltip content="Căn vừa khung hình" placement="top">
            <button
              type="button"
              onClick={() => fitBoardToContainer(true)}
              aria-label="Căn vừa khung hình"
              className="px-1 sm:px-1.5 h-6 rounded-[6px] hover:bg-[#F3F4F7] dark:hover:bg-[#323438] text-[10.5px] sm:text-[11px] font-mono font-semibold text-[#1D202A] dark:text-slate-200 tabular-nums transition cursor-pointer"
            >
              {Math.round(viewport.zoom * 100)}%
            </button>
          </SahoTooltip>
          <SahoTooltip content="Phóng to bảng (Ctrl + cuộn lên)" placement="top">
            <button
              type="button"
              onClick={() => adjustZoom(0.15)}
              aria-label="Phóng to bảng"
              className="w-6 h-6 rounded-[6px] hover:bg-[#F3F4F7] dark:hover:bg-[#323438] text-[#5B6070] dark:text-slate-300 flex items-center justify-center transition cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </SahoTooltip>
          <SahoTooltip content="Đặt lại góc nhìn" placement="top">
            <button
              type="button"
              onClick={() => fitBoardToContainer(true)}
              aria-label="Đặt lại góc nhìn"
              className="hidden sm:flex w-6 h-6 rounded-[6px] hover:bg-[#F3F4F7] dark:hover:bg-[#323438] text-[#5B6070] dark:text-slate-300 items-center justify-center transition cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          </SahoTooltip>

          <span className="hidden sm:block w-px h-4 bg-[#E8E9EF] dark:bg-[#3C4043] mx-0.5" />

          <SahoTooltip content={showGrid ? 'Ẩn lưới chấm' : 'Hiện lưới chấm'} placement="top">
            <button
              type="button"
              onClick={() => setShowGrid((v) => !v)}
              aria-label={showGrid ? 'Ẩn lưới chấm' : 'Hiện lưới chấm'}
              className={`hidden sm:flex w-6 h-6 rounded-[6px] items-center justify-center transition cursor-pointer ${
                showGrid
                  ? 'bg-[rgba(24,144,255,0.12)] text-[#1890FF]'
                  : 'hover:bg-[#F3F4F7] dark:hover:bg-[#323438] text-[#5B6070] dark:text-slate-300'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
            </button>
          </SahoTooltip>
          <SahoTooltip
            content={darkBoard ? 'Chuyển nền bảng sáng' : 'Chuyển nền bảng tối'}
            placement="top"
          >
            <button
              type="button"
              onClick={() => setDarkBoard((v) => !v)}
              aria-label={darkBoard ? 'Chuyển nền bảng sáng' : 'Chuyển nền bảng tối'}
              className="hidden sm:flex w-6 h-6 rounded-[6px] hover:bg-[#F3F4F7] dark:hover:bg-[#323438] text-[#5B6070] dark:text-slate-300 items-center justify-center transition cursor-pointer"
            >
              {darkBoard ? <Sun className="w-3.5 h-3.5 text-[#FFA940]" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
          </SahoTooltip>
        </div>
      </div>
    </div>
  );
};

import type { MeetingRecurrence } from '../types/meeting';

export interface CalendarAttendee {
  email: string;
  name?: string;
}

export interface MeetingCalendarEventParams {
  scheduleId: string;
  topic: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  recurrence: MeetingRecurrence;
  roomId: string;
  roomTitle: string;
  description?: string;
  organizerName: string;
  organizerEmail: string;
  attendees: CalendarAttendee[];
  siteUrl: string;
  sequence?: number;
  method?: 'REQUEST' | 'CANCEL';
}

const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseDateParts(dateStr: string): { y: number; m: number; d: number } {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return { y, m, d };
  }
  const now = new Date();
  return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}

function parseTimeParts(hhmm: string, fallbackH: number): { h: number; min: number } {
  const [h, min] = (hhmm || '').split(':').map(Number);
  return {
    h: Number.isFinite(h) ? Math.max(0, Math.min(23, h)) : fallbackH,
    min: Number.isFinite(min) ? Math.max(0, Math.min(59, min)) : 0,
  };
}

/**
 * Formats local Asia/Ho_Chi_Minh date + HH:mm into iCal / Google Calendar local timestamp `YYYYMMDDTHHMMSS`.
 * Automatically rolls endTime +1 hour if endTime <= startTime.
 */
export function buildLocalCalendarTimestamps(
  dateStr: string,
  startTime: string,
  endTime: string
): { startStamp: string; endStamp: string } {
  const { y, m, d } = parseDateParts(dateStr);
  const st = parseTimeParts(startTime, 9);
  const en = parseTimeParts(endTime, 10);

  const startMins = st.h * 60 + st.min;
  const endMins = en.h * 60 + en.min;

  const startStamp = `${y}${pad2(m)}${pad2(d)}T${pad2(st.h)}${pad2(st.min)}00`;

  if (endMins > startMins) {
    const endStamp = `${y}${pad2(m)}${pad2(d)}T${pad2(en.h)}${pad2(en.min)}00`;
    return { startStamp, endStamp };
  }

  // Crosses midnight or invalid -> default +1 hour
  const nextDate = new Date(Date.UTC(y, m - 1, d, st.h + 1, st.min, 0));
  const endStamp = `${nextDate.getUTCFullYear()}${pad2(nextDate.getUTCMonth() + 1)}${pad2(
    nextDate.getUTCDate()
  )}T${pad2(nextDate.getUTCHours())}${pad2(nextDate.getUTCMinutes())}00`;
  return { startStamp, endStamp };
}

export function buildMeetingRoomJoinUrl(siteUrl: string, roomId: string): string {
  const cleanBase = (siteUrl || 'https://www.sahotask.site').replace(/\/+$/, '');
  return `${cleanBase}/meetings/${encodeURIComponent(roomId)}`;
}

function escapeIcsText(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function sanitizeIcsParam(raw: string): string {
  return String(raw || '')
    .replace(/["\r\n;:]/g, ' ')
    .trim();
}

/**
 * RFC 5545 line folding (max 75 octets per line, continuation lines start with single space).
 */
function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const chunks: string[] = [];
  let current = '';
  const maxBytes = 75;
  for (const ch of line) {
    const next = current + ch;
    if (encoder.encode(next).length > maxBytes) {
      chunks.push(current);
      current = ' ' + ch;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks.join('\r\n');
}

function formatUtcStamp(date: Date = new Date()): string {
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(
    date.getUTCDate()
  )}T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;
}

export function buildRecurrenceRule(recurrence: MeetingRecurrence): string | null {
  if (recurrence === 'weekly') return 'FREQ=WEEKLY';
  if (recurrence === 'monthly') return 'FREQ=MONTHLY';
  return null;
}

/**
 * Generates an RFC 5545 compliant iCalendar (.ics) string compatible with Google Calendar,
 * Apple Calendar, and Outlook for REQUEST (create/update) and CANCEL (delete) operations.
 */
export function buildMeetingIcsContent(params: MeetingCalendarEventParams): string {
  const method = params.method || 'REQUEST';
  const sequence = Math.max(0, Math.floor(params.sequence ?? 0));
  const { startStamp, endStamp } = buildLocalCalendarTimestamps(
    params.date,
    params.startTime,
    params.endTime
  );
  const joinUrl = buildMeetingRoomJoinUrl(params.siteUrl, params.roomId);
  const uid = `saho-meeting-${params.scheduleId.replace(/[^a-zA-Z0-9._-]/g, '-')}@sahotask.site`;
  const dtStamp = formatUtcStamp(new Date());

  const descriptionLines = [
    `Phòng họp Saho Task: ${params.roomTitle}`,
    `Link vào phòng họp: ${joinUrl}`,
    params.organizerName ? `Người đặt lịch: ${params.organizerName}` : '',
    params.description?.trim() ? `\nNội dung:\n${params.description.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'PRODID:-//Saho Task//Meeting Scheduler//VI',
    'VERSION:2.0',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    'BEGIN:VTIMEZONE',
    `TZID:${DEFAULT_TIMEZONE}`,
    'BEGIN:STANDARD',
    'TZOFFSETFROM:+0700',
    'TZOFFSETTO:+0700',
    'TZNAME:+07',
    'DTSTART:19700101T000000',
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${dtStamp}`,
    `SEQUENCE:${sequence}`,
    `STATUS:${method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`,
    `DTSTART;TZID=${DEFAULT_TIMEZONE}:${startStamp}`,
    `DTEND;TZID=${DEFAULT_TIMEZONE}:${endStamp}`,
    `SUMMARY:${escapeIcsText(params.topic)}`,
    `DESCRIPTION:${escapeIcsText(descriptionLines)}`,
    `LOCATION:${escapeIcsText(`${params.roomTitle} (${joinUrl})`)}`,
    `URL:${joinUrl}`,
    `ORGANIZER;CN="${sanitizeIcsParam(params.organizerName || 'Saho Task')}":mailto:${params.organizerEmail}`,
  ];

  const rrule = buildRecurrenceRule(params.recurrence);
  if (rrule) {
    lines.push(`RRULE:${rrule}`);
  }

  const seenEmails = new Set<string>();
  params.attendees.forEach((att) => {
    const email = (att.email || '').trim().toLowerCase();
    if (!email || seenEmails.has(email)) return;
    seenEmails.add(email);
    const cn = sanitizeIcsParam(att.name || email.split('@')[0]);
    lines.push(
      `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN="${cn}":mailto:${email}`
    );
  });

  if (method !== 'CANCEL') {
    lines.push(
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-PT10M',
      `DESCRIPTION:${escapeIcsText(`Sắp đến giờ họp: ${params.topic}`)}`,
      'END:VALARM'
    );
  }

  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

/**
 * Generates a direct "Add to Google Calendar" URL (Cách 3) with pre-filled event details,
 * Asia/Ho_Chi_Minh timezone, recurrence rule, meeting join URL, and guest emails.
 */
export function buildGoogleCalendarTemplateUrl(params: {
  topic: string;
  date: string;
  startTime: string;
  endTime: string;
  recurrence: MeetingRecurrence;
  roomId: string;
  roomTitle: string;
  description?: string;
  attendeeEmails?: string[];
  siteUrl?: string;
}): string {
  const { startStamp, endStamp } = buildLocalCalendarTimestamps(
    params.date,
    params.startTime,
    params.endTime
  );
  const joinUrl = buildMeetingRoomJoinUrl(
    params.siteUrl || 'https://www.sahotask.site',
    params.roomId
  );

  const detailsParts = [
    `Phòng họp: ${params.roomTitle}`,
    `Link vào phòng: ${joinUrl}`,
    params.description?.trim() ? `\n${params.description.trim()}` : '',
  ].filter(Boolean);

  const url = new URL('https://calendar.google.com/calendar/render');
  url.searchParams.set('action', 'TEMPLATE');
  url.searchParams.set('text', params.topic || 'Cuộc họp Saho Task');
  url.searchParams.set('dates', `${startStamp}/${endStamp}`);
  url.searchParams.set('ctz', DEFAULT_TIMEZONE);
  url.searchParams.set('location', `${params.roomTitle} — ${joinUrl}`);
  url.searchParams.set('details', detailsParts.join('\n'));

  const rrule = buildRecurrenceRule(params.recurrence);
  if (rrule) {
    url.searchParams.set('recur', `RRULE:${rrule}`);
  }

  const uniqueEmails = Array.from(
    new Set(
      (params.attendeeEmails || [])
        .map((e) => (e || '').trim().toLowerCase())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
    )
  );
  if (uniqueEmails.length > 0) {
    url.searchParams.set('add', uniqueEmails.join(','));
  }

  return url.toString();
}

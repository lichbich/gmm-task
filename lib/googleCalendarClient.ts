import {
  buildLocalCalendarTimestamps,
  buildMeetingRoomJoinUrl,
  buildRecurrenceRule,
  type CalendarAttendee,
} from './meetingCalendarHelper';
import type { MeetingRecurrence } from '../types/meeting';

const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';

interface TokenCache {
  accessToken: string;
  expiresAtMs: number;
}

let cachedToken: TokenCache | null = null;

function getGoogleCalendarEnv() {
  const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET?.trim() || '';
  const refreshToken = process.env.GOOGLE_CALENDAR_REFRESH_TOKEN?.trim() || '';
  const calendarId = process.env.GOOGLE_CALENDAR_ID?.trim() || 'primary';
  return { clientId, clientSecret, refreshToken, calendarId };
}

export function isGoogleCalendarConfigured(): boolean {
  const { clientId, clientSecret, refreshToken } = getGoogleCalendarEnv();
  return Boolean(clientId && clientSecret && refreshToken);
}

/**
 * Exchanges the stored OAuth2 refresh_token for a short-lived Google Calendar access token,
 * cached in module memory until 60 seconds before expiration.
 */
export async function getGoogleCalendarAccessToken(): Promise<string> {
  const { clientId, clientSecret, refreshToken } = getGoogleCalendarEnv();
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      'Chưa cấu hình đầy đủ GOOGLE_CALENDAR_CLIENT_ID, GOOGLE_CALENDAR_CLIENT_SECRET và GOOGLE_CALENDAR_REFRESH_TOKEN.'
    );
  }

  const now = Date.now();
  if (cachedToken && cachedToken.expiresAtMs > now + 60_000) {
    return cachedToken.accessToken;
  }

  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    cache: 'no-store',
  });

  const data = (await res.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
  } | null;

  if (!res.ok || !data?.access_token) {
    cachedToken = null;
    const detail = data?.error_description || data?.error || `HTTP ${res.status}`;
    throw new Error(`Không thể làm mới token Google Calendar: ${detail}`);
  }

  const expiresInSec = typeof data.expires_in === 'number' ? data.expires_in : 3600;
  cachedToken = {
    accessToken: data.access_token,
    expiresAtMs: now + expiresInSec * 1000,
  };
  return cachedToken.accessToken;
}

/**
 * Converts `YYYYMMDDTHHMMSS` into RFC 3339 local datetime `YYYY-MM-DDTHH:MM:SS` (without offset, paired with `timeZone`).
 */
function compactStampToIsoLocal(stamp: string): string {
  const y = stamp.slice(0, 4);
  const m = stamp.slice(4, 6);
  const d = stamp.slice(6, 8);
  const hh = stamp.slice(9, 11);
  const mm = stamp.slice(11, 13);
  const ss = stamp.slice(13, 15) || '00';
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}`;
}

export interface UpsertGoogleCalendarEventParams {
  existingEventId?: string;
  topic: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  recurrence: MeetingRecurrence;
  roomId: string;
  roomTitle: string;
  description?: string;
  organizerName?: string;
  attendees: CalendarAttendee[];
  siteUrl: string;
}

function buildEventPayload(params: UpsertGoogleCalendarEventParams) {
  const { startStamp, endStamp } = buildLocalCalendarTimestamps(
    params.date,
    params.startTime,
    params.endTime
  );
  const joinUrl = buildMeetingRoomJoinUrl(params.siteUrl, params.roomId);

  const descriptionLines = [
    `Phòng họp Saho Task: ${params.roomTitle}`,
    `Link vào phòng họp: ${joinUrl}`,
    params.organizerName ? `Người đặt lịch: ${params.organizerName}` : '',
    params.description?.trim() ? `\nNội dung:\n${params.description.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const rrule = buildRecurrenceRule(params.recurrence);

  return {
    summary: params.topic.trim(),
    location: `${params.roomTitle} (${joinUrl})`,
    description: descriptionLines,
    start: {
      dateTime: compactStampToIsoLocal(startStamp),
      timeZone: DEFAULT_TIMEZONE,
    },
    end: {
      dateTime: compactStampToIsoLocal(endStamp),
      timeZone: DEFAULT_TIMEZONE,
    },
    recurrence: rrule ? [`RRULE:${rrule}`] : [],
    attendees: params.attendees.map((a) => ({
      email: a.email,
      displayName: a.name || a.email.split('@')[0],
    })),
    reminders: {
      useDefault: false,
      overrides: [{ method: 'popup', minutes: 10 }],
    },
    guestsCanModify: false,
    guestsCanInviteOthers: false,
  };
}

/**
 * Inserts a new Google Calendar event (or PATCHes an existing one if `existingEventId` is provided).
 * Falls back to POST creating a new event if the prior event was deleted on Google Calendar (404 / 410).
 */
export async function upsertGoogleCalendarEvent(
  params: UpsertGoogleCalendarEventParams
): Promise<{ eventId: string; htmlLink?: string }> {
  const { calendarId } = getGoogleCalendarEnv();
  const accessToken = await getGoogleCalendarAccessToken();
  const bodyJson = JSON.stringify(buildEventPayload(params));
  const baseUrl = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
    calendarId
  )}/events`;

  const headers = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };

  if (params.existingEventId) {
    const patchRes = await fetch(
      `${baseUrl}/${encodeURIComponent(params.existingEventId)}?sendUpdates=all`,
      {
        method: 'PATCH',
        headers,
        body: bodyJson,
        cache: 'no-store',
      }
    );

    if (patchRes.ok) {
      const updated = (await patchRes.json()) as { id?: string; htmlLink?: string };
      return {
        eventId: updated.id || params.existingEventId,
        htmlLink: updated.htmlLink,
      };
    }

    // Event no longer exists on Google side -> recreate cleanly with POST
    if (patchRes.status !== 404 && patchRes.status !== 410) {
      const errData = (await patchRes.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      throw new Error(
        `Google Calendar API PATCH lỗi (${patchRes.status}): ${
          errData?.error?.message || 'Không rõ lỗi'
        }`
      );
    }
  }

  const postRes = await fetch(`${baseUrl}?sendUpdates=all`, {
    method: 'POST',
    headers,
    body: bodyJson,
    cache: 'no-store',
  });

  const created = (await postRes.json().catch(() => null)) as {
    id?: string;
    htmlLink?: string;
    error?: { message?: string };
  } | null;

  if (!postRes.ok || !created?.id) {
    throw new Error(
      `Google Calendar API POST lỗi (${postRes.status}): ${
        created?.error?.message || 'Không tạo được sự kiện'
      }`
    );
  }

  return {
    eventId: created.id,
    htmlLink: created.htmlLink,
  };
}

/**
 * Deletes an event from the shared Google Calendar and notifies attendees (`sendUpdates=all`).
 * Treats 404 / 410 (already deleted) as success.
 */
export async function deleteGoogleCalendarEvent(eventId: string): Promise<void> {
  if (!eventId) return;
  const { calendarId } = getGoogleCalendarEnv();
  const accessToken = await getGoogleCalendarAccessToken();
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
    calendarId
  )}/events/${encodeURIComponent(eventId)}?sendUpdates=all`;

  const res = await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });

  if (res.ok || res.status === 404 || res.status === 410) {
    return;
  }

  const errData = (await res.json().catch(() => null)) as {
    error?: { message?: string };
  } | null;
  throw new Error(
    `Google Calendar API DELETE lỗi (${res.status}): ${
      errData?.error?.message || 'Không xóa được sự kiện'
    }`
  );
}

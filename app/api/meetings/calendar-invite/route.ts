import { NextRequest, NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import {
  buildGoogleCalendarTemplateUrl,
  buildMeetingIcsContent,
  buildMeetingRoomJoinUrl,
  type CalendarAttendee,
} from '../../../../lib/meetingCalendarHelper';
import {
  deleteGoogleCalendarEvent,
  isGoogleCalendarConfigured,
  upsertGoogleCalendarEvent,
} from '../../../../lib/googleCalendarClient';
import type { MeetingRecurrence } from '../../../../types/meeting';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface CalendarInviteRequestBody {
  action?: 'request' | 'cancel';
  isUpdate?: boolean;
  scheduleId: string;
  googleCalendarEventId?: string;
  sequence?: number;
  topic: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  recurrence?: MeetingRecurrence;
  roomId: string;
  roomTitle: string;
  description?: string;
  organizerName?: string;
  organizerAccount?: string;
  attendees?: CalendarAttendee[];
  siteUrl?: string;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatViDate(dateStr: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-');
    return `${d}/${m}/${y}`;
  }
  return dateStr;
}

function recurrenceLabel(rec: MeetingRecurrence): string {
  if (rec === 'weekly') return 'Lặp lại hàng tuần';
  if (rec === 'monthly') return 'Lặp lại hàng tháng';
  return 'Một lần';
}

function createMailTransporter(smtpUser: string, smtpPass: string) {
  const cleanPass = smtpPass.replace(/\s+/g, '');
  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpPort = process.env.SMTP_PORT ? Number(process.env.SMTP_PORT) : undefined;

  if (smtpHost) {
    return nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort || 465,
      secure: (smtpPort || 465) === 465,
      auth: { user: smtpUser, pass: cleanPass },
    });
  }

  return nodemailer.createTransport({
    service: 'gmail',
    auth: { user: smtpUser, pass: cleanPass },
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Partial<CalendarInviteRequestBody> | null;
    if (!body || !body.scheduleId || !body.topic || !body.date || !body.roomId) {
      return NextResponse.json(
        { success: false, error: 'Thiếu thông tin lịch họp để gửi lời mời.' },
        { status: 400 }
      );
    }

    const validAttendees: CalendarAttendee[] = [];
    const seen = new Set<string>();
    for (const att of body.attendees || []) {
      const email = String(att?.email || '').trim().toLowerCase();
      if (!email || !EMAIL_REGEX.test(email) || seen.has(email)) continue;
      seen.add(email);
      validAttendees.push({
        email,
        name: String(att?.name || '').trim() || email.split('@')[0],
      });
    }

    if (validAttendees.length === 0) {
      return NextResponse.json(
        {
          success: false,
          code: 'NO_VALID_EMAILS',
          error: 'Không có thành viên nào trong danh sách mời có địa chỉ email hợp lệ.',
        },
        { status: 200 }
      );
    }

    const action: 'request' | 'cancel' = body.action === 'cancel' ? 'cancel' : 'request';
    const method: 'REQUEST' | 'CANCEL' = action === 'cancel' ? 'CANCEL' : 'REQUEST';
    const recurrence: MeetingRecurrence =
      body.recurrence === 'weekly' || body.recurrence === 'monthly'
        ? body.recurrence
        : 'one-time';

    const appUrl =
      (body.siteUrl && String(body.siteUrl).trim()) ||
      process.env.NEXT_PUBLIC_SITE_URL ||
      'https://www.sahotask.site';
    const joinUrl = buildMeetingRoomJoinUrl(appUrl, body.roomId);
    const organizerName =
      String(body.organizerName || '').trim() ||
      (process.env.SMTP_FROM_NAME || 'Saho Task').replace(/[\r\n"]/g, '').trim() ||
      'Saho Task';

    // Primary path (Cách B): Google Calendar API v3 using 1 shared Google account
    if (isGoogleCalendarConfigured()) {
      try {
        if (action === 'cancel') {
          if (body.googleCalendarEventId) {
            await deleteGoogleCalendarEvent(body.googleCalendarEventId);
            return NextResponse.json({
              success: true,
              provider: 'google-calendar',
              sentCount: validAttendees.length,
              recipients: validAttendees.map((a) => a.email),
            });
          }
          // Older schedule created before Cách B -> fall through to SMTP .ics cancel if available
        } else {
          const result = await upsertGoogleCalendarEvent({
            existingEventId: body.googleCalendarEventId,
            topic: body.topic.trim(),
            date: body.date,
            startTime: body.startTime || '09:00',
            endTime: body.endTime || '10:00',
            recurrence,
            roomId: body.roomId,
            roomTitle: body.roomTitle || body.roomId,
            description: body.description,
            organizerName,
            attendees: validAttendees,
            siteUrl: appUrl,
          });
          return NextResponse.json({
            success: true,
            provider: 'google-calendar',
            googleCalendarEventId: result.eventId,
            htmlLink: result.htmlLink,
            sentCount: validAttendees.length,
            recipients: validAttendees.map((a) => a.email),
          });
        }
      } catch (gErr: unknown) {
        console.error('[meetings/calendar-invite Google Calendar Error]', gErr);
        const msg =
          gErr instanceof Error ? gErr.message : 'Lỗi kết nối Google Calendar API.';
        return NextResponse.json(
          { success: false, provider: 'google-calendar', error: msg },
          { status: 500 }
        );
      }
    }

    // Fallback path: SMTP .ics email when Google Calendar OAuth env vars are not yet configured
    const smtpUser = process.env.SMTP_USER?.trim();
    const smtpPass = process.env.SMTP_PASS?.trim();
    if (!smtpUser || !smtpPass) {
      return NextResponse.json(
        {
          success: false,
          code: 'SMTP_NOT_CONFIGURED',
          error:
            'Chưa cấu hình Google Calendar API hoặc SMTP_USER/SMTP_PASS trong biến môi trường.',
        },
        { status: 503 }
      );
    }

    const smtpFromEmail =
      process.env.SMTP_MEETING_FROM_EMAIL?.trim() ||
      process.env.SMTP_FROM_EMAIL?.trim() ||
      smtpUser;
    const smtpFromName =
      (process.env.SMTP_FROM_NAME || 'Saho Task').replace(/[\r\n"]/g, '').trim() ||
      'Saho Task';

    const icsContent = buildMeetingIcsContent({
      scheduleId: body.scheduleId,
      topic: body.topic.trim(),
      date: body.date,
      startTime: body.startTime || '09:00',
      endTime: body.endTime || '10:00',
      recurrence,
      roomId: body.roomId,
      roomTitle: body.roomTitle || body.roomId,
      description: body.description,
      organizerName,
      organizerEmail: smtpFromEmail,
      attendees: validAttendees,
      siteUrl: appUrl,
      sequence: Number.isFinite(body.sequence) ? Number(body.sequence) : 0,
      method,
    });

    const gcalUrl = buildGoogleCalendarTemplateUrl({
      topic: body.topic.trim(),
      date: body.date,
      startTime: body.startTime || '09:00',
      endTime: body.endTime || '10:00',
      recurrence,
      roomId: body.roomId,
      roomTitle: body.roomTitle || body.roomId,
      description: body.description,
      attendeeEmails: validAttendees.map((a) => a.email),
      siteUrl: appUrl,
    });

    const displayDate = formatViDate(body.date);
    const timeRange = `${body.startTime || '09:00'} – ${body.endTime || '10:00'}`;
    const subjectPrefix =
      action === 'cancel'
        ? '[Hủy lịch họp]'
        : body.isUpdate
          ? '[Cập nhật lịch họp]'
          : '[Lịch họp]';
    const subject = `${subjectPrefix} ${body.topic.trim()} (${timeRange} · ${displayDate})`;

    const headerBg = action === 'cancel' ? '#CF1322' : '#1890FF';
    const statusLabel =
      action === 'cancel'
        ? 'Cuộc họp này đã bị hủy'
        : body.isUpdate
          ? 'Thông tin lịch họp vừa được cập nhật'
          : 'Bạn có lời mời tham gia cuộc họp trên Saho Task';

    const descHtml = body.description?.trim()
      ? `<div style="margin-top:12px;padding:10px 12px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;font-size:13px;color:#334155;white-space:pre-line;">${escapeHtml(
          body.description.trim()
        )}</div>`
      : '';

    const html = `<!doctype html>
<html lang="vi">
<body style="margin:0;padding:20px;background:#F3F4F7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1D202A;">
  <div style="max-width:560px;margin:0 auto;background:#FFFFFF;border:1px solid #E8E9EF;border-radius:14px;overflow:hidden;">
    <div style="background:${headerBg};padding:16px 20px;color:#FFFFFF;">
      <div style="font-size:12px;opacity:0.9;margin-bottom:4px;">${escapeHtml(statusLabel)}</div>
      <div style="font-size:18px;font-weight:700;line-height:1.3;">${escapeHtml(body.topic.trim())}</div>
    </div>
    <div style="padding:20px;">
      <table style="width:100%;border-collapse:collapse;font-size:13.5px;">
        <tr>
          <td style="padding:6px 0;color:#64748B;width:120px;">Thời gian</td>
          <td style="padding:6px 0;font-weight:600;color:#1D202A;">${escapeHtml(timeRange)} · ${escapeHtml(displayDate)} (${escapeHtml(recurrenceLabel(recurrence))})</td>
        </tr>
        <tr>
          <td style="padding:6px 0;color:#64748B;">Phòng họp</td>
          <td style="padding:6px 0;font-weight:600;color:#1D202A;">${escapeHtml(body.roomTitle || body.roomId)}</td>
        </tr>
        <tr>
          <td style="padding:6px 0;color:#64748B;">Người đặt lịch</td>
          <td style="padding:6px 0;color:#1D202A;">${escapeHtml(organizerName)}${body.organizerAccount ? ` (@${escapeHtml(body.organizerAccount)})` : ''}</td>
        </tr>
      </table>
      ${descHtml}
      ${
        action !== 'cancel'
          ? `<div style="margin-top:18px;">
              <a href="${escapeHtml(joinUrl)}" style="display:inline-block;margin:0 8px 8px 0;padding:10px 18px;background:#1890FF;color:#FFFFFF;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600;">Vào phòng họp ngay</a>
              <a href="${escapeHtml(gcalUrl)}" style="display:inline-block;margin:0 0 8px 0;padding:10px 16px;background:#F8FAFC;color:#1D202A;border:1px solid #CBD5E1;text-decoration:none;border-radius:8px;font-size:13px;font-weight:600;">Mở trên Google Calendar</a>
            </div>`
          : ''
      }
    </div>
  </div>
</body>
</html>`;

    const text = [
      `${subjectPrefix} ${body.topic.trim()}`,
      `Thời gian: ${timeRange} ngày ${displayDate} (${recurrenceLabel(recurrence)})`,
      `Phòng họp: ${body.roomTitle || body.roomId}`,
      `Link vào phòng: ${joinUrl}`,
      `Người đặt lịch: ${organizerName}`,
      body.description?.trim() ? `\nNội dung:\n${body.description.trim()}` : '',
      action !== 'cancel' ? `\nMở trên Google Calendar: ${gcalUrl}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const transporter = createMailTransporter(smtpUser, smtpPass);
    const info = await transporter.sendMail({
      from: `"${smtpFromName}" <${smtpFromEmail}>`,
      replyTo: smtpFromEmail,
      to: validAttendees.map((a) => a.email).join(', '),
      subject,
      text,
      html,
      headers: {
        'Auto-Submitted': 'auto-generated',
        'X-Auto-Response-Suppress': 'OOF, AutoReply',
      },
      icalEvent: {
        filename: 'invite.ics',
        method,
        content: icsContent,
      },
    });

    return NextResponse.json({
      success: true,
      provider: 'smtp-ics',
      sentCount: validAttendees.length,
      recipients: validAttendees.map((a) => a.email),
      messageId: info.messageId,
    });
  } catch (err: unknown) {
    console.error('[meetings/calendar-invite Error]', err);
    const errCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    const message =
      errCode === 'EAUTH'
        ? 'Xác thực Gmail SMTP thất bại. Kiểm tra lại SMTP_USER và SMTP_PASS.'
        : 'Không thể gửi email lời mời lịch lúc này.';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

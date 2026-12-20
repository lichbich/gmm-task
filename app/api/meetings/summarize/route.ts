import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface SummarizeRequestBody {
  roomTitle?: string;
  roleCode?: string;
  notes?: string;
  chatMessages?: Array<{ senderName: string; senderAccount: string; text: string }>;
  participants?: string[];
  audioBase64?: string;
  audioMimeType?: string;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => ({}))) as SummarizeRequestBody;
    const roomTitle = (body.roomTitle || 'Cuộc họp Saho Task').trim();
    const roleCode = (body.roleCode || '').trim();
    const notes = (body.notes || '').trim();
    const chatMessages = Array.isArray(body.chatMessages) ? body.chatMessages.slice(-80) : [];
    const participants = Array.isArray(body.participants) ? body.participants : [];
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
    const audioMimeType = (body.audioMimeType || 'audio/webm').split(';')[0].trim();

    if (!notes && chatMessages.length === 0 && !audioBase64) {
      return NextResponse.json(
        { error: 'Chưa có nội dung ghi chú, tin nhắn chat hoặc file ghi âm để tổng hợp biên bản.' },
        { status: 400 }
      );
    }

    const chatBlock = chatMessages
      .map((m) => `- ${m.senderName} (@${m.senderAccount}): ${m.text}`)
      .join('\n');

    const promptText = [
      `Bạn là trợ lý thư ký dự án của hệ thống Saho Task.`,
      `Hãy tổng hợp biên bản cuộc họp bằng tiếng Việt tự nhiên, ngắn gọn, rõ ràng và trả về ĐÚNG định dạng JSON sau (không kèm markdown fence):`,
      `{`,
      `  "summary": "Đoạn tóm tắt ngắn gọn 2-4 câu về nội dung chính đã trao đổi",`,
      `  "decisions": ["Quyết định/thống nhất 1", "Quyết định 2"],`,
      `  "actionItems": [`,
      `    { "title": "Đầu việc cụ thể cần làm", "assigneeAccount": "account nếu xác định được hoặc để trống", "role": "${roleCode || ''}" }`,
      `  ]`,
      `}`,
      ``,
      `Thông tin cuộc họp:`,
      `- Tên phòng: ${roomTitle}`,
      roleCode ? `- Team/Role: ${roleCode}` : '',
      participants.length > 0 ? `- Thành viên tham gia: ${participants.join(', ')}` : '',
      notes ? `\n--- GHI CHÚ TRONG CUỘC HỌP ---\n${notes}` : '',
      chatBlock ? `\n--- TIN NHẮN CHAT TRONG PHÒNG ---\n${chatBlock}` : '',
      audioBase64
        ? `\n--- AUDIO CUỘC HỌP ---\nHãy nghe kỹ đoạn ghi âm đính kèm (tiếng Việt) để trích xuất đầy đủ nội dung trao đổi, quyết định đã chốt và đầu việc hành động (Action Items).`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    let rawResponse = '';

    if (geminiKey) {
      const ai = new GoogleGenAI({ apiKey: geminiKey });
      const parts: any[] = [{ text: promptText }];
      if (audioBase64) {
        parts.push({
          inlineData: {
            mimeType: audioMimeType || 'audio/webm',
            data: audioBase64,
          },
        });
      }
      const result = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: [{ role: 'user', parts }],
        config: {
          responseMimeType: 'application/json',
        },
      });
      rawResponse = result.text || '';
    } else if (process.env.DEEPSEEK_API_KEY && !audioBase64) {
      const dsRes = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.DEEPSEEK_API_KEY}`,
        },
        body: JSON.stringify({
          model: 'deepseek-chat',
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content: promptText }],
        }),
        signal: AbortSignal.timeout(30000),
      });
      const dsData = await dsRes.json();
      rawResponse = dsData?.choices?.[0]?.message?.content || '';
    } else {
      return NextResponse.json(
        { error: 'Chưa cấu hình GEMINI_API_KEY để tổng hợp biên bản AI.' },
        { status: 500 }
      );
    }

    const cleaned = rawResponse
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    let parsed: any = null;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      const match = cleaned.match(/\{[\s\S]*\}/);
      if (match) {
        parsed = JSON.parse(match[0]);
      }
    }

    if (!parsed || typeof parsed !== 'object') {
      return NextResponse.json({
        summary: cleaned || 'Không trích xuất được nội dung tóm tắt.',
        decisions: [],
        actionItems: [],
      });
    }

    return NextResponse.json({
      summary: String(parsed.summary || '').trim(),
      decisions: Array.isArray(parsed.decisions)
        ? parsed.decisions.map((d: any) => String(d || '').trim()).filter(Boolean)
        : [],
      actionItems: Array.isArray(parsed.actionItems)
        ? parsed.actionItems
            .filter((item: any) => item && String(item.title || '').trim())
            .map((item: any) => ({
              title: String(item.title).trim(),
              assigneeAccount: item.assigneeAccount ? String(item.assigneeAccount).replace(/^@+/, '').trim() : '',
              role: item.role ? String(item.role).trim() : roleCode,
            }))
        : [],
    });
  } catch (err: any) {
    console.error('[Meetings/Summarize] Error:', err);
    return NextResponse.json(
      { error: err?.message || 'Lỗi khi tạo biên bản AI.' },
      { status: 500 }
    );
  }
}

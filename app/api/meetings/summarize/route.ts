import { NextRequest, NextResponse } from 'next/server';
import { GoogleGenAI } from '@google/genai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

interface SummarizeRequestBody {
  mode?: 'full' | 'transcribe-chunk';
  roomTitle?: string;
  roleCode?: string;
  notes?: string;
  transcriptSegments?: string[];
  speakerTimeline?: string[];
  chunkRangeLabel?: string;
  chatMessages?: Array<{ senderName: string; senderAccount: string; text: string }>;
  participants?: string[];
  knownMembers?: string[];
  audioBase64?: string;
  audioMimeType?: string;
  sourceFileName?: string;
}

const GEMINI_AUDIO_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-2.0-flash',
];

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const status = err?.status || err?.code;
  return (
    status === 503 ||
    status === 429 ||
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('resource_exhausted')
  );
}

async function generateWithGeminiFallback(
  ai: GoogleGenAI,
  options: { contents: any; config?: any }
): Promise<string> {
  let lastError: any = null;

  for (const model of GEMINI_AUDIO_MODELS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const res = await ai.models.generateContent({
          model,
          contents: options.contents,
          config: options.config,
        });
        return String(res.text || '').trim();
      } catch (err: any) {
        lastError = err;
        console.warn(
          `[Meetings/Summarize] ${model} (attempt ${attempt}/2) failed:`,
          err?.message || err
        );
        if (isTransientError(err) && attempt < 2) {
          await sleep(1200);
          continue;
        }
        break;
      }
    }
  }

  throw lastError || new Error('Gemini tạm thời quá tải, vui lòng thử lại sau vài giây.');
}

async function callDeepSeekJson(promptText: string): Promise<string> {
  const dsKey = process.env.DEEPSEEK_API_KEY?.trim();
  if (!dsKey) {
    throw new Error('DEEPSEEK_API_KEY not configured');
  }
  const dsRes = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${dsKey}`,
    },
    body: JSON.stringify({
      model: 'deepseek-chat',
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: promptText }],
    }),
    signal: AbortSignal.timeout(35000),
  });
  const dsData = await dsRes.json();
  if (!dsRes.ok) {
    throw new Error(dsData?.error?.message || `DeepSeek HTTP ${dsRes.status}`);
  }
  return String(dsData?.choices?.[0]?.message?.content || '').trim();
}

export async function POST(request: NextRequest) {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();

  try {
    let body: SummarizeRequestBody = {};
    let audioBase64 = '';
    let audioMimeType = 'audio/mpeg';

    const contentType = (request.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const rawPayload = formData.get('payload');
      if (typeof rawPayload === 'string' && rawPayload.trim()) {
        try {
          body = JSON.parse(rawPayload) as SummarizeRequestBody;
        } catch {}
      }
      const audioEntry = formData.get('audio');
      if (audioEntry && typeof audioEntry !== 'string') {
        const buf = Buffer.from(await audioEntry.arrayBuffer());
        if (buf.byteLength > 0) {
          audioBase64 = buf.toString('base64');
        }
        const entryMime = (audioEntry.type || body.audioMimeType || 'audio/mpeg').split(';')[0].trim();
        audioMimeType = entryMime || 'audio/mpeg';
      }
    } else {
      body = (await request.json().catch(() => ({}))) as SummarizeRequestBody;
      audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      audioMimeType = (body.audioMimeType || 'audio/webm').split(';')[0].trim();
    }

    const mode = body.mode || 'full';
    const roomTitle = (body.roomTitle || 'Cuộc họp Saho Task').trim();
    const roleCode = (body.roleCode || '').trim();
    const notes = (body.notes || '').trim();
    const transcriptSegments = Array.isArray(body.transcriptSegments)
      ? body.transcriptSegments.map((s) => String(s || '').trim()).filter(Boolean)
      : [];
    const speakerTimeline = Array.isArray(body.speakerTimeline)
      ? body.speakerTimeline.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 120)
      : [];
    const chunkRangeLabel = (body.chunkRangeLabel || '').trim();
    const chatMessages = Array.isArray(body.chatMessages) ? body.chatMessages.slice(-80) : [];
    const participants = Array.isArray(body.participants) ? body.participants : [];
    const knownMembers = Array.isArray(body.knownMembers) ? body.knownMembers.slice(0, 60) : [];
    const sourceFileName = typeof body.sourceFileName === 'string' ? body.sourceFileName.trim() : '';

    // MODE 1: Extract structured Vietnamese notes from ONE short audio chunk (<= 2.2MB)
    if (mode === 'transcribe-chunk') {
      if (!audioBase64) {
        return NextResponse.json({ error: 'Thiếu dữ liệu âm thanh cho đoạn trích xuất.' }, { status: 400 });
      }
      if (!geminiKey) {
        return NextResponse.json(
          { error: 'Chưa cấu hình GEMINI_API_KEY để nghe và phân tích cuộc họp.' },
          { status: 500 }
        );
      }

      const ai = new GoogleGenAI({ apiKey: geminiKey });
      const chunkPrompt = [
        `Bạn là thư ký cuộc họp dự án phần mềm Saho Task.`,
        `Hãy nghe kỹ đoạn ghi âm cuộc họp tiếng Việt này${chunkRangeLabel ? ` (mốc ${chunkRangeLabel})` : ''} và ghi lại theo TỪNG LƯỢT NGƯỜI NÓI (phân biệt rõ từng giọng nói khác nhau) theo định dạng:`,
        `- [MM:SS] Tên người nói (hoặc Người nói 1 / Người nói 2): Tóm tắt ngắn gọn, đủ ý những gì người này nói.`,
        ``,
        `QUY TẮC PHÂN BIỆT NGƯỜI NÓI:`,
        `- Phân biệt rõ từng giọng nói khác nhau trong đoạn audio. Nếu nghe gọi tên nhau hoặc khớp với danh sách thành viên / timeline bên dưới thì ghi đúng tên thật; nếu không xác định được tên thì đánh số nhất quán "Người nói 1", "Người nói 2",...`,
        `- Giữ nguyên các chi tiết nghiệp vụ, thiết kế, kỹ thuật, quyết định đã chốt và đầu việc giao cho ai (nếu có).`,
        `- Nếu đoạn này chỉ có tiếng im lặng hoặc tạp âm không có lời nói đáng kể, chỉ trả về đúng chuỗi: KHÔNG_CÓ_NỘI_DUNG`,
        `- Tuyệt đối không bịa thêm thông tin không có trong audio.`,
        participants.length > 0 ? `- Thành viên trong phòng: ${participants.join(', ')}` : '',
        knownMembers.length > 0 ? `- Thành viên dự án (để nhận diện đúng tên khi nghe nhắc tới): ${knownMembers.join(', ')}` : '',
        speakerTimeline.length > 0
          ? `- Nhật ký người bật mic nói theo mốc thời gian:\n${speakerTimeline.join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      const text = await generateWithGeminiFallback(ai, {
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: audioMimeType || 'audio/wav',
                  data: audioBase64,
                },
              },
              { text: chunkPrompt },
            ],
          },
        ],
        config: {
          temperature: 0.1,
        },
      });

      return NextResponse.json({
        transcript: text === 'KHÔNG_CÓ_NỘI_DUNG' ? '' : text,
      });
    }

    // MODE 2: Full Meeting Note synthesis (from single short audio OR merged chunk transcripts + notes + chat)
    if (!notes && chatMessages.length === 0 && !audioBase64 && transcriptSegments.length === 0) {
      return NextResponse.json(
        { error: 'Chưa có nội dung ghi âm, bản ghi chép, ghi chú hoặc tin nhắn chat để tổng hợp biên bản.' },
        { status: 400 }
      );
    }

    const chatBlock = chatMessages
      .map((m) => `- ${m.senderName} (@${m.senderAccount}): ${m.text}`)
      .join('\n');

    const transcriptBlock = transcriptSegments.join('\n\n');

    const promptText = [
      `Bạn là thư ký dự án phần mềm chuyên nghiệp của hệ thống Saho Task.`,
      `Nhiệm vụ: Tổng hợp biên bản cuộc họp (Meeting Note) bằng tiếng Việt tự nhiên, chi tiết, mạch lạc, SÁT THỰC TẾ 100% — CÓ PHÂN TÁCH RÕ AI NÓI GÌ — và trả về ĐÚNG định dạng JSON sau (không kèm markdown fence):`,
      `{`,
      `  "hasMeaningfulContent": true,`,
      `  "summary": "Tóm tắt đầy đủ, rõ ràng 3-6 câu bao quát toàn bộ các nội dung chính đã trao đổi trong cuộc họp.",`,
      `  "dialogueHighlights": [`,
      `    { "speaker": "Tên người nói (hoặc Người nói 1 / Người nói 2)", "timestamp": "00:15", "content": "Tóm tắt ngắn gọn, rõ ý điều người này trình bày hoặc phản hồi" }`,
      `  ],`,
      `  "decisions": ["Quyết định/thống nhất cụ thể 1", "Quyết định 2"],`,
      `  "actionItems": [`,
      `    { "title": "Đầu việc cụ thể cần làm", "assigneeAccount": "account thành viên nếu xác định được hoặc để trống", "role": "${roleCode || ''}" }`,
      `  ]`,
      `}`,
      ``,
      `QUY TẮC CHỐNG BỊA ĐẶT (BẮT BUỘC TUYỆT ĐỐI):`,
      `- NẾU file âm thanh chỉ có im lặng, tiếng ồn nền/quạt/gõ phím, tiếng thử mic vài chữ rời rạc, hoặc KHÔNG nghe thấy bất kỳ lời nói thảo luận có nghĩa nào (và không có ghi chú/chat thảo luận thực sự), BẮT BUỘC trả về chính xác:`,
      `  { "hasMeaningfulContent": false, "summary": "", "dialogueHighlights": [], "decisions": [], "actionItems": [] }`,
      `- TUYỆT ĐỐI KHÔNG ĐƯỢC dựa vào "Tên phòng", "Thành viên tham gia" hay tên "Saho Task" để tự bịa ra cuộc họp, khai mạc, điểm danh, rà soát task hay quyết định giả!`,
      `- Nếu không có quyết định nào được chốt trong thực tế, để "decisions": []. Nếu không có đầu việc nào được giao trong thực tế, để "actionItems": [].`,
      audioBase64
        ? `- ƯU TIÊN SỐ 1: Nghe thật kỹ toàn bộ file âm thanh cuộc họp đính kèm (tiếng Việt, có thể pha thuật ngữ IT/Design/Product). Chỉ ghi đúng những gì THỰC SỰ nghe được trong audio.`
        : transcriptSegments.length > 0
        ? `- ƯU TIÊN SỐ 1: Chỉ tổng hợp đúng những gì có trong nội dung hội thoại bên dưới, giữ mạch trao đổi theo thứ tự thời gian và phân tách rõ từng người nói.`
        : `- Chỉ tổng hợp đúng từ ghi chú và chat bên dưới, tuyệt đối không bịa thêm nội dung.`,
      `- Trong "dialogueHighlights": Gộp các câu nói liên tiếp của cùng 1 người trong cùng 1 lượt thành 1 mục tóm tắt súc tích (1-2 câu/lượt). Nếu xác định được tên thật qua giọng/ngữ cảnh/timeline thì ghi tên thật, ngược lại giữ nhãn nhất quán "Người nói 1", "Người nói 2",...`,
      `- Nếu xác định được người nhận việc khớp danh sách thành viên, điền đúng account (không có dấu @) vào assigneeAccount.`,
      ``,
      `Thông tin ngữ cảnh (CHỈ dùng để nhận diện đúng tên phòng/người, KHÔNG dùng để bịa nội dung họp):`,
      `- Tên phòng / Cuộc họp: ${roomTitle}`,
      sourceFileName ? `- Nguồn file: ${sourceFileName}` : '',
      roleCode ? `- Team/Role: ${roleCode}` : '',
      participants.length > 0 ? `- Thành viên tham gia: ${participants.join(', ')}` : '',
      knownMembers.length > 0 ? `- Danh sách nhân sự dự án (chỉ để viết đúng tên & account khi nghe nhắc tới): ${knownMembers.join(', ')}` : '',
      speakerTimeline.length > 0
        ? `\n--- NHẬT KÝ NGƯỜI BẬT MIC NÓI TRONG PHÒNG ---\n${speakerTimeline.join('\n')}`
        : '',
      transcriptBlock ? `\n--- NỘI DUNG HỘI THOẠI TRONG CUỘC HỌP ---\n${transcriptBlock}` : '',
      notes ? `\n--- GHI CHÚ CHUNG TRONG PHÒNG ---\n${notes}` : '',
      chatBlock ? `\n--- TIN NHẮN CHAT TRONG PHÒNG ---\n${chatBlock}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    let rawResponse = '';

    if (geminiKey) {
      const ai = new GoogleGenAI({ apiKey: geminiKey });
      const parts: any[] = [];
      if (audioBase64) {
        parts.push({
          inlineData: {
            mimeType: audioMimeType || 'audio/wav',
            data: audioBase64,
          },
        });
      }
      parts.push({ text: promptText });

      try {
        rawResponse = await generateWithGeminiFallback(ai, {
          contents: [{ role: 'user', parts }],
          config: {
            responseMimeType: 'application/json',
            temperature: 0.1,
          },
        });
      } catch (geminiErr) {
        // Text-only final synthesis can safely fall back to DeepSeek if all Gemini models are overloaded
        if (!audioBase64 && process.env.DEEPSEEK_API_KEY) {
          console.warn('[Meetings/Summarize] All Gemini models busy, falling back to DeepSeek.');
          rawResponse = await callDeepSeekJson(promptText);
        } else {
          throw geminiErr;
        }
      }
    } else if (process.env.DEEPSEEK_API_KEY && !audioBase64) {
      rawResponse = await callDeepSeekJson(promptText);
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
        dialogueHighlights: [],
        decisions: [],
        actionItems: [],
      });
    }

    if (parsed.hasMeaningfulContent === false || !String(parsed.summary || '').trim()) {
      return NextResponse.json({
        noContent: true,
        message:
          'Không phát hiện nội dung trao đổi hoặc giọng nói rõ ràng trong bản ghi (có thể Micro đang tắt), nên AI không tạo biên bản.',
      });
    }

    return NextResponse.json({
      summary: String(parsed.summary || '').trim(),
      dialogueHighlights: Array.isArray(parsed.dialogueHighlights)
        ? parsed.dialogueHighlights
            .filter((item: any) => item && String(item.content || '').trim())
            .map((item: any) => ({
              speaker: String(item.speaker || 'Người nói').trim(),
              timestamp: item.timestamp ? String(item.timestamp).trim() : '',
              content: String(item.content).trim(),
            }))
        : [],
      decisions: Array.isArray(parsed.decisions)
        ? parsed.decisions.map((d: any) => String(d || '').trim()).filter(Boolean)
        : [],
      actionItems: Array.isArray(parsed.actionItems)
        ? parsed.actionItems
            .filter((item: any) => item && String(item.title || '').trim())
            .map((item: any) => ({
              title: String(item.title).trim(),
              assigneeAccount: item.assigneeAccount
                ? String(item.assigneeAccount).replace(/^@+/, '').trim()
                : '',
              role: item.role ? String(item.role).trim() : roleCode,
            }))
        : [],
    });
  } catch (err: any) {
    console.error('[Meetings/Summarize] Error:', err);
    const friendlyMsg = isTransientError(err)
      ? 'Máy chủ AI Gemini đang quá tải tạm thời (503). Vui lòng thử lại sau vài giây.'
      : err?.message || 'Lỗi khi tạo biên bản AI.';
    return NextResponse.json(
      { error: friendlyMsg },
      { status: isTransientError(err) ? 503 : 500 }
    );
  }
}

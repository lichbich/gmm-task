import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Server-side ImgBB API key (never exposed to browser bundle)
const DEFAULT_IMGBB_API_KEY = 'b190940f7b543c35ed7a4ae6285defc3';

/**
 * Upload image (including AES-256-GCM encrypted Lossless PNG `ENC2`) to ImgBB API v1.
 * Permanent storage (no expiration param) returning direct HTTPS CDN URL (i.ibb.co).
 */
async function uploadToImgBB(file: Blob, fileName: string): Promise<string | null> {
  try {
    const apiKey = (process.env.IMGBB_API_KEY || DEFAULT_IMGBB_API_KEY).trim();
    if (!apiKey) {
      console.error('ImgBB upload aborted: missing IMGBB_API_KEY');
      return null;
    }

    const arrayBuffer = await file.arrayBuffer();
    const base64Image = Buffer.from(arrayBuffer).toString('base64');

    const safeName = fileName
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 48) || `saho_${Date.now().toString(36)}`;

    const imgbbFormData = new FormData();
    imgbbFormData.append('key', apiKey);
    imgbbFormData.append('image', base64Image);
    imgbbFormData.append('name', safeName);

    const imgbbResponse = await fetch('https://api.imgbb.com/1/upload', {
      method: 'POST',
      body: imgbbFormData,
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'application/json',
      },
    });

    if (imgbbResponse.ok) {
      const json = await imgbbResponse.json();
      const directUrl: string | undefined = json?.data?.url || json?.data?.image?.url;
      if (json?.success && directUrl && /^https?:\/\//i.test(directUrl)) {
        return directUrl.replace(/^http:\/\//i, 'https://');
      }
      console.warn('ImgBB returned unexpected JSON payload:', JSON.stringify(json).slice(0, 300));
    } else {
      const errText = await imgbbResponse.text().catch(() => '');
      console.warn(`ImgBB upload returned HTTP ${imgbbResponse.status}: ${errText}`);
    }
  } catch (err) {
    console.warn('ImgBB upload request error:', err);
  }
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file');

    if (!file || !(file instanceof Blob)) {
      return NextResponse.json(
        { success: false, error: 'Không tìm thấy file ảnh hợp lệ để tải lên.' },
        { status: 400 }
      );
    }

    // Validate mime type (allow image/* or application/octet-stream for legacy encrypted files)
    const mimeType = file.type || '';
    const isEncrypted =
      mimeType === 'application/octet-stream' ||
      ((file as any).name && (file as any).name.endsWith('.enc'));

    if (!mimeType.startsWith('image/') && !isEncrypted) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Định dạng file không được hỗ trợ. Vui lòng chọn file hình ảnh (PNG, JPG, JPEG, GIF, WebP).',
        },
        { status: 400 }
      );
    }

    // Size limit: 20MB (ImgBB supports up to 32MB)
    const MAX_SIZE = 20 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      return NextResponse.json(
        { success: false, error: 'Dung lượng ảnh vượt quá giới hạn cho phép (tối đa 20MB).' },
        { status: 400 }
      );
    }

    const fileName = (file as any).name || `saho_${Date.now().toString(36)}.png`;

    // Upload to ImgBB storage (primary)
    const uploadedUrl = await uploadToImgBB(file, fileName);

    if (!uploadedUrl) {
      return NextResponse.json(
        {
          success: false,
          error: 'Dịch vụ lưu trữ ảnh ImgBB đang bận hoặc bị giới hạn mạng. Vui lòng thử lại sau giây lát.',
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      url: uploadedUrl,
      provider: 'imgbb',
      fileName,
      fileSize: file.size,
      mimeType: file.type,
    });
  } catch (err: any) {
    console.error('Error in /api/upload-image route:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Đã xảy ra lỗi không xác định khi tải ảnh lên.' },
      { status: 500 }
    );
  }
}

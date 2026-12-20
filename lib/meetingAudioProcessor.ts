'use client';

/**
 * Client-side meeting media processor ($0 server cost, 0 video bytes uploaded to Vercel).
 * Extracts ONLY the speech audio track from any `.webm` / `.mp4` / `.mp3` / `.wav` / `.m4a` / `.ogg`
 * recording locally in the browser, downsamples to 12kHz Mono PCM WAV (~24 KB/s),
 * skips silent segments, and splits into <= 2.2MB standalone WAV chunks that always stay
 * strictly within Vercel's 4.5MB serverless request body limit.
 */

export interface ExtractedAudioChunk {
  blob: Blob;
  mimeType: string;
  startSec: number;
  endSec: number;
}

export interface ExtractedMeetingAudioResult {
  chunks: ExtractedAudioChunk[];
  durationSec: number;
  skippedSilentChunks: number;
}

const TARGET_SAMPLE_RATE = 12000; // 12kHz -> 6kHz audio bandwidth (crystal-clear Vietnamese speech & IT terms)
const CHUNK_DURATION_SEC = 90; // 90s * 12000 * 2 bytes = 2.16 MB raw (~2.88 MB base64, safely < 4.5MB Vercel limit)
const SILENCE_RMS_THRESHOLD = 0.0015;

function writeAsciiString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function encodeMonoFloat32ToWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const dataSize = numSamples * 2; // 16-bit PCM
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // RIFF header
  writeAsciiString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAsciiString(view, 8, 'WAVE');

  // fmt chunk
  writeAsciiString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, 1, true); // NumChannels = 1 (Mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample

  // data chunk
  writeAsciiString(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(pos, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    pos += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  // Stride by 4 for instant speed on long buffers
  const step = 4;
  let count = 0;
  for (let i = 0; i < samples.length; i += step) {
    const v = samples[i];
    sumSq += v * v;
    count += 1;
  }
  return count > 0 ? Math.sqrt(sumSq / count) : 0;
}

export function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export async function extractSpeechWavChunksFromFile(
  file: File,
  onStatus?: (status: string) => void
): Promise<ExtractedMeetingAudioResult> {
  if (typeof window === 'undefined') {
    throw new Error('Chỉ hỗ trợ xử lý file âm thanh trên trình duyệt.');
  }

  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  const OfflineCtx = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  if (!AudioCtx || !OfflineCtx) {
    throw new Error('Trình duyệt không hỗ trợ Web Audio API để tách âm thanh.');
  }

  onStatus?.('Đang đọc file trên máy bạn (0 MB tải video)...');
  const rawBuffer = await file.arrayBuffer();

  onStatus?.('Đang tách âm thanh khỏi file trên trình duyệt...');
  const decodeCtx = new AudioCtx();
  let decoded: AudioBuffer;
  try {
    decoded = await decodeCtx.decodeAudioData(rawBuffer.slice(0));
  } catch {
    throw new Error(
      'Không đọc được luồng âm thanh trong file này. Hãy đảm bảo file có chứa âm thanh (.webm, .mp4, .mp3, .wav, .m4a, .ogg).'
    );
  } finally {
    try {
      await decodeCtx.close();
    } catch {}
  }

  const durationSec = decoded.duration || 0;
  if (durationSec <= 0.2) {
    throw new Error('File ghi âm quá ngắn hoặc không có dữ liệu âm thanh.');
  }

  // Resample to lightweight 12kHz Mono (fallback 16kHz if browser rejects 12kHz)
  onStatus?.('Đang nén âm thanh giọng nói ngay trên trình duyệt...');
  let targetRate = TARGET_SAMPLE_RATE;
  let renderedBuffer: AudioBuffer;
  try {
    const frameCount = Math.max(1, Math.ceil(durationSec * targetRate));
    const offline = new OfflineCtx(1, frameCount, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    renderedBuffer = await offline.startRendering();
  } catch {
    targetRate = 16000;
    const frameCount = Math.max(1, Math.ceil(durationSec * targetRate));
    const offline = new OfflineCtx(1, frameCount, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    renderedBuffer = await offline.startRendering();
  }

  const monoSamples = renderedBuffer.getChannelData(0);
  // Adjust chunk length so each WAV stays <= 2.2MB even at 16kHz fallback
  const maxChunkSec = targetRate <= 12000 ? CHUNK_DURATION_SEC : 68;
  const samplesPerChunk = maxChunkSec * targetRate;

  const chunks: ExtractedAudioChunk[] = [];
  let skippedSilentChunks = 0;

  for (let startIdx = 0; startIdx < monoSamples.length; startIdx += samplesPerChunk) {
    const endIdx = Math.min(startIdx + samplesPerChunk, monoSamples.length);
    const slice = monoSamples.subarray(startIdx, endIdx);
    const startSec = startIdx / targetRate;
    const endSec = endIdx / targetRate;

    if (endSec - startSec < 0.5) continue;

    const rms = computeRms(slice);
    if (rms < SILENCE_RMS_THRESHOLD) {
      skippedSilentChunks += 1;
      continue;
    }

    const wavBlob = encodeMonoFloat32ToWavBlob(slice, targetRate);
    chunks.push({
      blob: wavBlob,
      mimeType: 'audio/wav',
      startSec,
      endSec,
    });
  }

  // If the entire audio was ultra-quiet, keep the first chunk so AI can still attempt analysis
  if (chunks.length === 0 && monoSamples.length > 0) {
    const firstSlice = monoSamples.subarray(0, Math.min(samplesPerChunk, monoSamples.length));
    chunks.push({
      blob: encodeMonoFloat32ToWavBlob(firstSlice, targetRate),
      mimeType: 'audio/wav',
      startSec: 0,
      endSec: firstSlice.length / targetRate,
    });
  }

  return {
    chunks,
    durationSec,
    skippedSilentChunks,
  };
}

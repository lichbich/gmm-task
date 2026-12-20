'use client';

/**
 * Client-side meeting media processor ($0 server cost, 0 video bytes uploaded to Vercel).
 * Extracts ONLY the speech audio track from any `.webm` / `.mp4` / `.mp3` / `.wav` / `.m4a` / `.ogg`
 * locally in the browser, resamples to 16kHz Mono, compresses to 24kbps MP3 (~0.18 MB/min — 8x smaller
 * than WAV!), skips silent stretches, and splits into ~19-minute chunks (~3.4 MB binary each) so even
 * a 1-hour meeting only needs 3–4 lightweight requests on Vercel Hobby (4.5 MB body cap).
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

const TARGET_SAMPLE_RATE = 16000; // Native 16kHz speech rate (MPEG-2 Layer III compliant)
const MP3_KBPS = 24; // 3 KB/sec = 0.18 MB/min — crisp Vietnamese voice & IT acronyms
const MP3_CHUNK_DURATION_SEC = 19 * 60; // 19 minutes = ~3.42 MB binary (safely under 4.5MB Vercel limit)
const WAV_FALLBACK_CHUNK_SEC = 110; // ~3.5 MB binary at 16kHz Mono 16-bit WAV if MP3 encoder fails
const SILENCE_RMS_THRESHOLD = 0.003; // Windowed peak RMS threshold below which a segment has no audible speech
const ENCODE_BLOCK_SIZE = 1152;

function writeAsciiString(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function encodeMonoFloat32ToWavBlob(samples: Float32Array, sampleRate: number): Blob {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAsciiString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAsciiString(view, 8, 'WAVE');
  writeAsciiString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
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

function float32ToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

async function encodeMonoFloat32ToMp3Blob(
  samples: Float32Array,
  sampleRate: number,
  onProgressPct?: (pct: number) => void
): Promise<Blob> {
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const encoder = new Mp3Encoder(1, sampleRate, MP3_KBPS);
  const int16 = float32ToInt16(samples);
  const mp3Parts: BlobPart[] = [];

  const totalSamples = int16.length;
  let blocksSinceYield = 0;

  for (let i = 0; i < totalSamples; i += ENCODE_BLOCK_SIZE) {
    const slice = int16.subarray(i, Math.min(i + ENCODE_BLOCK_SIZE, totalSamples));
    const encoded = encoder.encodeBuffer(slice);
    if (encoded.length > 0) {
      mp3Parts.push(new Uint8Array(encoded));
    }
    blocksSinceYield += 1;
    // Yield periodically so UI progress stays smooth and never freezes on 1–2 hour recordings
    if (blocksSinceYield >= 220) {
      blocksSinceYield = 0;
      onProgressPct?.(Math.min(99, Math.round((i / totalSamples) * 100)));
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    mp3Parts.push(new Uint8Array(flushed));
  }
  onProgressPct?.(100);

  return new Blob(mp3Parts, { type: 'audio/mpeg' });
}

/**
 * Computes the peak 250ms-window RMS across a Float32 PCM buffer.
 * Using windowed peak RMS (instead of whole-file average RMS) ensures a 10-second spoken sentence
 * inside a 19-minute chunk is ALWAYS detected, while pure muted silence / faint fan hum is rejected!
 */
function computePeakWindowRms(samples: Float32Array, sampleRate: number): number {
  if (samples.length === 0) return 0;
  const winLen = Math.max(256, Math.floor(sampleRate * 0.25)); // 250ms windows
  let maxRms = 0;
  for (let start = 0; start < samples.length; start += winLen) {
    const end = Math.min(start + winLen, samples.length);
    let sumSq = 0;
    let count = 0;
    for (let i = start; i < end; i += 4) {
      const v = samples[i];
      sumSq += v * v;
      count += 1;
    }
    if (count > 0) {
      const rms = Math.sqrt(sumSq / count);
      if (rms > maxRms) maxRms = rms;
    }
  }
  return maxRms;
}

/**
 * Fast client-side check (~20ms) verifying whether an audio/video Blob actually contains
 * audible speech rather than muted digital silence (prevents sending silent clips to Gemini).
 */
export async function checkBlobHasAudibleSpeech(blob: Blob): Promise<boolean> {
  if (typeof window === 'undefined' || !blob || blob.size === 0) return false;
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) return true; // Fail open if Web Audio unavailable
  const ctx = new AudioCtx();
  try {
    const buf = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(buf.slice(0));
    let peak = 0;
    for (let ch = 0; ch < decoded.numberOfChannels; ch++) {
      const r = computePeakWindowRms(decoded.getChannelData(ch), decoded.sampleRate);
      if (r > peak) peak = r;
    }
    return peak >= SILENCE_RMS_THRESHOLD;
  } catch {
    // If browser cannot decode a specific container format directly, let server AI evaluate it
    return true;
  } finally {
    try {
      await ctx.close();
    } catch {}
  }
}

export function formatMmSs(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export async function extractSpeechAudioChunksFromFile(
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

  onStatus?.('Đang chuẩn hóa âm thanh giọng nói 16kHz Mono...');
  const frameCount = Math.max(1, Math.ceil(durationSec * TARGET_SAMPLE_RATE));
  const offline = new OfflineCtx(1, frameCount, TARGET_SAMPLE_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start(0);
  const renderedBuffer = await offline.startRendering();
  const monoSamples = renderedBuffer.getChannelData(0);

  // Try ultra-compact 24kbps MP3 encoding first (~19 min per ~3.4MB chunk!)
  try {
    const samplesPerChunk = MP3_CHUNK_DURATION_SEC * TARGET_SAMPLE_RATE;
    const totalChunkCount = Math.max(1, Math.ceil(monoSamples.length / samplesPerChunk));
    const chunks: ExtractedAudioChunk[] = [];
    let skippedSilentChunks = 0;

    for (let idx = 0; idx < totalChunkCount; idx++) {
      const startIdx = idx * samplesPerChunk;
      const endIdx = Math.min(startIdx + samplesPerChunk, monoSamples.length);
      const slice = monoSamples.subarray(startIdx, endIdx);
      const startSec = startIdx / TARGET_SAMPLE_RATE;
      const endSec = endIdx / TARGET_SAMPLE_RATE;
      if (endSec - startSec < 0.5) continue;

      const peakRms = computePeakWindowRms(slice, TARGET_SAMPLE_RATE);
      if (peakRms < SILENCE_RMS_THRESHOLD) {
        skippedSilentChunks += 1;
        continue;
      }

      const mp3Blob = await encodeMonoFloat32ToMp3Blob(slice, TARGET_SAMPLE_RATE, (pct) => {
        const overallPct = Math.min(99, Math.round(((idx + pct / 100) / totalChunkCount) * 100));
        onStatus?.(`Đang nén giọng nói MP3 trên máy (${overallPct}%)...`);
      });

      chunks.push({
        blob: mp3Blob,
        mimeType: 'audio/mpeg',
        startSec,
        endSec,
      });
    }

    return {
      chunks,
      durationSec,
      skippedSilentChunks,
    };
  } catch (mp3Err) {
    console.warn('[MeetingAudio] MP3 encode fallback to WAV:', mp3Err);
  }

  // Fallback to 16kHz Mono WAV chunks if MP3 encoder unavailable
  const wavSamplesPerChunk = WAV_FALLBACK_CHUNK_SEC * TARGET_SAMPLE_RATE;
  const fallbackChunks: ExtractedAudioChunk[] = [];
  let skippedSilentChunks = 0;

  for (let startIdx = 0; startIdx < monoSamples.length; startIdx += wavSamplesPerChunk) {
    const endIdx = Math.min(startIdx + wavSamplesPerChunk, monoSamples.length);
    const slice = monoSamples.subarray(startIdx, endIdx);
    const startSec = startIdx / TARGET_SAMPLE_RATE;
    const endSec = endIdx / TARGET_SAMPLE_RATE;
    if (endSec - startSec < 0.5) continue;

    if (computePeakWindowRms(slice, TARGET_SAMPLE_RATE) < SILENCE_RMS_THRESHOLD) {
      skippedSilentChunks += 1;
      continue;
    }

    fallbackChunks.push({
      blob: encodeMonoFloat32ToWavBlob(slice, TARGET_SAMPLE_RATE),
      mimeType: 'audio/wav',
      startSec,
      endSec,
    });
  }

  return {
    chunks: fallbackChunks,
    durationSec,
    skippedSilentChunks,
  };
}

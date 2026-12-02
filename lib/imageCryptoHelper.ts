/**
 * Image Encryption & Decryption Helper for ImgBB & Legacy Catbox Storage (AES-256-GCM)
 *
 * Supported Formats:
 * - ENC1 (Legacy Catbox raw binary `.enc`):
 *   [4B MAGIC "ENC1"] + [12B IV] + [1B MimeLen] + [MimeLen B MimeString] + [Ciphertext + 16B AuthTag]
 *
 * - ENC2 (ImgBB Lossless 8-bit RGB PNG container):
 *   Valid PNG whose RGB pixels contain:
 *   [4B MAGIC "ENC2"] + [4B uint32BE PayloadLen] + [ENC1 AES-256-GCM package] + [Random noise padding]
 *   Opening the raw ImgBB URL directly shows only random cryptographic noise;
 *   only Saho Task with the secret key can decrypt and view the real image.
 */

const MAGIC_ENC1 = new Uint8Array([0x45, 0x4E, 0x43, 0x31]); // 'ENC1'
const MAGIC_ENC2 = new Uint8Array([0x45, 0x4E, 0x43, 0x32]); // 'ENC2'
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const DEFAULT_SECRET_KEY =
  process.env.NEXT_PUBLIC_IMAGE_SECRET_KEY || 'SAHO_GMM_INTERNAL_SEC_KEY_2026_SECURE';

// Precomputed IEEE 802.3 CRC-32 table for pure binary PNG encoding
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32Bytes(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC32_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32Bytes(data: Uint8Array): number {
  let s1 = 1;
  let s2 = 0;
  const MOD = 65521;
  for (let i = 0; i < data.length; i++) {
    s1 = (s1 + data[i]) % MOD;
    s2 = (s2 + s1) % MOD;
  }
  return ((s2 << 16) | s1) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  chunk[4] = type.charCodeAt(0);
  chunk[5] = type.charCodeAt(1);
  chunk[6] = type.charCodeAt(2);
  chunk[7] = type.charCodeAt(3);
  chunk.set(data, 8);
  const crc = crc32Bytes(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return chunk;
}

/**
 * Wrap raw scanlines in a valid RFC-1950 zlib stream using uncompressed DEFLATE stored blocks.
 * Since AES-256-GCM ciphertext is already maximum-entropy random data, stored blocks add <0.02%
 * overhead while running in <2ms with zero dependencies.
 */
function encodeZlibStored(raw: Uint8Array): Uint8Array {
  const MAX_BLOCK = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / MAX_BLOCK));
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4);

  // zlib header: CMF=0x78 (DEFLATE, 32K window), FLG=0x01 (no dict, FCHECK valid)
  out[0] = 0x78;
  out[1] = 0x01;

  let srcPos = 0;
  let dstPos = 2;
  for (let b = 0; b < blockCount; b++) {
    const remaining = raw.length - srcPos;
    const len = Math.min(MAX_BLOCK, remaining);
    const isFinal = b === blockCount - 1;
    out[dstPos++] = isFinal ? 0x01 : 0x00; // BFINAL + BTYPE=00 (stored)
    out[dstPos++] = len & 0xff;
    out[dstPos++] = (len >>> 8) & 0xff;
    const nlen = ~len & 0xffff;
    out[dstPos++] = nlen & 0xff;
    out[dstPos++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(raw.subarray(srcPos, srcPos + len), dstPos);
      srcPos += len;
      dstPos += len;
    }
  }

  const adler = adler32Bytes(raw);
  const view = new DataView(out.buffer);
  view.setUint32(dstPos, adler, false);
  return out;
}

/**
 * Fast-path synchronous decoder for stored-block zlib streams (returns null if compressed).
 */
function tryDecodeZlibStored(zlibData: Uint8Array): Uint8Array | null {
  if (zlibData.length < 6) return null;
  const cmf = zlibData[0];
  const flg = zlibData[1];
  if ((cmf & 0x0f) !== 8 || ((cmf << 8) + flg) % 31 !== 0 || (flg & 0x20) !== 0) {
    return null;
  }

  // First pass: check all blocks are stored (BTYPE=00) and compute total uncompressed length
  let pos = 2;
  let totalLen = 0;
  const endLimit = zlibData.length - 4;
  while (pos < endLimit) {
    const header = zlibData[pos++];
    const btype = (header >>> 1) & 0x03;
    if (btype !== 0) return null; // Compressed deflate stream -> use DecompressionStream fallback
    if (pos + 4 > endLimit) return null;
    const len = zlibData[pos] | (zlibData[pos + 1] << 8);
    const nlen = zlibData[pos + 2] | (zlibData[pos + 3] << 8);
    pos += 4;
    if ((len ^ nlen) !== 0xffff || pos + len > endLimit) return null;
    totalLen += len;
    pos += len;
    if ((header & 0x01) !== 0) break; // BFINAL
  }

  const out = new Uint8Array(totalLen);
  pos = 2;
  let dst = 0;
  while (pos < endLimit) {
    const header = zlibData[pos++];
    const len = zlibData[pos] | (zlibData[pos + 1] << 8);
    pos += 4;
    out.set(zlibData.subarray(pos, pos + len), dst);
    dst += len;
    pos += len;
    if ((header & 0x01) !== 0) break;
  }
  return out;
}

async function decompressZlib(zlibData: Uint8Array): Promise<Uint8Array | null> {
  const stored = tryDecodeZlibStored(zlibData);
  if (stored) return stored;

  if (typeof DecompressionStream === 'undefined') {
    return null;
  }

  try {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    const copy = new Uint8Array(zlibData.byteLength);
    copy.set(zlibData);
    writer.write(copy).catch(() => {});
    writer.close().catch(() => {});
    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  } catch {
    return null;
  }
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Pack an ENC1 AES-256-GCM binary payload into a valid 8-bit RGB Lossless PNG (`ENC2`).
 */
function packEnc1IntoPng(enc1Payload: Uint8Array): Uint8Array {
  const headerAndDataLen = MAGIC_ENC2.length + 4 + enc1Payload.length;
  const totalPixels = Math.max(16, Math.ceil(headerAndDataLen / 3));
  const width = Math.ceil(Math.sqrt(totalPixels));
  const height = Math.ceil(totalPixels / width);
  const totalRgbBytes = width * height * 3;

  const rgbStream = new Uint8Array(totalRgbBytes);
  rgbStream.set(MAGIC_ENC2, 0);
  const lenView = new DataView(rgbStream.buffer);
  lenView.setUint32(4, enc1Payload.length, false);
  rgbStream.set(enc1Payload, 8);

  // Fill remaining trailing pixel bytes with random noise so the whole PNG looks uniform static
  const padStart = 8 + enc1Payload.length;
  if (padStart < totalRgbBytes) {
    const c = getCrypto();
    let p = padStart;
    while (p < totalRgbBytes) {
      const chunkLen = Math.min(65536, totalRgbBytes - p);
      c.getRandomValues(rgbStream.subarray(p, p + chunkLen));
      p += chunkLen;
    }
  }

  // Build PNG scanlines (filter byte 0 = None per row)
  const stride = width * 3;
  const scanlines = new Uint8Array(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rowDst = y * (1 + stride);
    scanlines[rowDst] = 0;
    scanlines.set(rgbStream.subarray(y * stride, (y + 1) * stride), rowDst + 1);
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 2; // Color type 2 = Truecolor RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const ihdrChunk = makePngChunk('IHDR', ihdr);
  const idatChunk = makePngChunk('IDAT', encodeZlibStored(scanlines));
  const iendChunk = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(
    PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length + iendChunk.length
  );
  let pos = 0;
  png.set(PNG_SIGNATURE, pos);
  pos += PNG_SIGNATURE.length;
  png.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  png.set(idatChunk, pos);
  pos += idatChunk.length;
  png.set(iendChunk, pos);
  return png;
}

/**
 * Check if a binary buffer is an ENC2-encrypted PNG and extract its inner ENC1 payload.
 * Returns null immediately for standard unencrypted PNGs or non-PNG files.
 */
async function extractEnc1FromPng(data: Uint8Array): Promise<Uint8Array | null> {
  if (data.length < 33) return null;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (data[i] !== PNG_SIGNATURE[i]) return null;
  }

  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatParts: Uint8Array[] = [];
  let totalIdatLen = 0;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  while (pos + 12 <= data.length) {
    const chunkLen = view.getUint32(pos, false);
    const type = String.fromCharCode(
      data[pos + 4],
      data[pos + 5],
      data[pos + 6],
      data[pos + 7]
    );
    const dataStart = pos + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd + 4 > data.length) return null;

    if (type === 'IHDR' && chunkLen >= 13) {
      width = view.getUint32(dataStart, false);
      height = view.getUint32(dataStart + 4, false);
      bitDepth = data[dataStart + 8];
      colorType = data[dataStart + 9];
    } else if (type === 'IDAT') {
      idatParts.push(data.subarray(dataStart, dataEnd));
      totalIdatLen += chunkLen;
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }

  // Only ENC2 8-bit RGB (2) or RGBA (6) PNGs can carry our pixel-packed ciphertext
  if (!width || !height || bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || totalIdatLen === 0) {
    return null;
  }

  const zlibBuf = new Uint8Array(totalIdatLen);
  let zPos = 0;
  for (const part of idatParts) {
    zlibBuf.set(part, zPos);
    zPos += part.length;
  }

  const scanlines = await decompressZlib(zlibBuf);
  if (!scanlines) return null;

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  if (scanlines.length < height * (1 + stride)) return null;

  // Unfilter PNG scanlines into RGB stream (supports filter types 0–4)
  const rawPixels = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const srcRow = y * (1 + stride);
    const filterType = scanlines[srcRow];
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const raw = scanlines[srcRow + 1 + x];
      const a = x >= bpp ? rawPixels[dstRow + x - bpp] : 0;
      const b = y > 0 ? rawPixels[prevRow + x] : 0;
      const c = x >= bpp && y > 0 ? rawPixels[prevRow + x - bpp] : 0;

      let val = raw;
      if (filterType === 1) val = (raw + a) & 0xff;
      else if (filterType === 2) val = (raw + b) & 0xff;
      else if (filterType === 3) val = (raw + ((a + b) >>> 1)) & 0xff;
      else if (filterType === 4) val = (raw + paethPredictor(a, b, c)) & 0xff;

      rawPixels[dstRow + x] = val;
    }
  }

  // Strip alpha channel if colorType === 6 (RGBA)
  let rgbBytes: Uint8Array;
  if (bpp === 4) {
    rgbBytes = new Uint8Array(width * height * 3);
    let d = 0;
    for (let i = 0; i < rawPixels.length; i += 4) {
      rgbBytes[d++] = rawPixels[i];
      rgbBytes[d++] = rawPixels[i + 1];
      rgbBytes[d++] = rawPixels[i + 2];
    }
  } else {
    rgbBytes = rawPixels;
  }

  if (rgbBytes.length < 12) return null;
  for (let i = 0; i < MAGIC_ENC2.length; i++) {
    if (rgbBytes[i] !== MAGIC_ENC2[i]) return null; // Normal unencrypted PNG
  }

  const rgbView = new DataView(rgbBytes.buffer, rgbBytes.byteOffset, rgbBytes.byteLength);
  const payloadLen = rgbView.getUint32(4, false);
  if (payloadLen <= 0 || 8 + payloadLen > rgbBytes.length) return null;

  return rgbBytes.slice(8, 8 + payloadLen);
}

// In-memory cache for decrypted Blob URLs to prevent redundant network & crypto work
const decryptedCache = new Map<string, string>();
const pendingDecryptions = new Map<string, Promise<string>>();

function getCrypto(): Crypto {
  if (typeof window !== 'undefined' && window.crypto) {
    return window.crypto;
  }
  if (typeof globalThis !== 'undefined' && globalThis.crypto) {
    return globalThis.crypto;
  }
  throw new Error('Web Crypto API is not available in this environment');
}

/**
 * Derive an AES-GCM 256-bit CryptoKey from a secret passphrase
 */
async function getCryptoKey(passphrase: string = DEFAULT_SECRET_KEY): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const c = getCrypto();
  const keyMaterial = await c.subtle.digest('SHA-256', enc.encode(passphrase));
  return c.subtle.importKey(
    'raw',
    keyMaterial,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypt an image File with AES-256-GCM and wrap it inside a Lossless RGB PNG (`ENC2`)
 * so ImgBB accepts and stores it bit-for-bit identically while keeping the contents 100% encrypted.
 */
export async function encryptImageFile(
  file: File,
  secretKey: string = DEFAULT_SECRET_KEY
): Promise<{ encryptedBlob: Blob; encryptedFileName: string }> {
  const key = await getCryptoKey(secretKey);
  const fileBuffer = await file.arrayBuffer();
  const c = getCrypto();

  // Generate a random 12-byte IV for AES-GCM
  const iv = c.getRandomValues(new Uint8Array(12));

  // Encrypt image buffer
  const ciphertext = await c.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
    },
    key,
    fileBuffer
  );

  // Encode mime type (e.g. "image/webp" or "image/png")
  const enc = new TextEncoder();
  const mimeBytes = enc.encode(file.type || 'image/png');
  const mimeLen = mimeBytes.length;

  // Build inner ENC1 package: [4B MAGIC "ENC1"] + [12B IV] + [1B MimeLen] + [Mime] + [Ciphertext+Tag]
  const totalLength = MAGIC_ENC1.length + iv.length + 1 + mimeLen + ciphertext.byteLength;
  const enc1Buffer = new Uint8Array(totalLength);

  let offset = 0;
  enc1Buffer.set(MAGIC_ENC1, offset);
  offset += MAGIC_ENC1.length;

  enc1Buffer.set(iv, offset);
  offset += iv.length;

  enc1Buffer[offset] = mimeLen;
  offset += 1;

  enc1Buffer.set(mimeBytes, offset);
  offset += mimeLen;

  enc1Buffer.set(new Uint8Array(ciphertext), offset);

  // Wrap encrypted bytes inside a valid Lossless RGB PNG (ENC2) for ImgBB compatibility
  const pngBytes = packEnc1IntoPng(enc1Buffer);
  const pngCopy = new Uint8Array(pngBytes.byteLength);
  pngCopy.set(pngBytes);
  const encryptedBlob = new Blob([pngCopy.buffer], { type: 'image/png' });

  // Anonymize filename so private file names are never leaked in ImgBB URLs
  const randomTag = Array.from(c.getRandomValues(new Uint8Array(4)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const encryptedFileName = `saho_${Date.now().toString(36)}_${randomTag}.png`;

  return {
    encryptedBlob,
    encryptedFileName,
  };
}

/**
 * Decrypt an inner ENC1 binary package into an Object URL
 */
async function decryptEnc1Payload(
  data: Uint8Array,
  secretKey: string = DEFAULT_SECRET_KEY
): Promise<{ blobUrl: string; mimeType: string } | null> {
  if (data.length < MAGIC_ENC1.length + 12 + 1) {
    return null;
  }

  for (let i = 0; i < MAGIC_ENC1.length; i++) {
    if (data[i] !== MAGIC_ENC1[i]) {
      return null;
    }
  }

  try {
    let offset = MAGIC_ENC1.length;

    // 1. Extract IV (12 bytes)
    const iv = data.slice(offset, offset + 12);
    offset += 12;

    // 2. Extract Mime Type
    const mimeLen = data[offset];
    offset += 1;

    const dec = new TextDecoder();
    const mimeType = dec.decode(data.slice(offset, offset + mimeLen)) || 'image/png';
    offset += mimeLen;

    // 3. Extract Ciphertext + AuthTag
    const ciphertext = data.slice(offset);

    // 4. Decrypt using AES-256-GCM
    const key = await getCryptoKey(secretKey);
    const c = getCrypto();
    const decryptedBuffer = await c.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
      },
      key,
      ciphertext
    );

    const blob = new Blob([decryptedBuffer], { type: mimeType });
    const blobUrl = URL.createObjectURL(blob);

    return { blobUrl, mimeType };
  } catch (err) {
    console.error('Failed to decrypt image:', err);
    return null;
  }
}

/**
 * Decrypt binary ArrayBuffer into an object URL.
 * Supports BOTH legacy Catbox `.enc` (ENC1) and ImgBB Lossless Encrypted PNG (ENC2).
 */
export async function decryptImageBuffer(
  buffer: ArrayBuffer,
  secretKey: string = DEFAULT_SECRET_KEY
): Promise<{ blobUrl: string; mimeType: string } | null> {
  const data = new Uint8Array(buffer);

  // 1. Check for legacy Catbox raw binary ENC1 package
  const enc1Direct = await decryptEnc1Payload(data, secretKey);
  if (enc1Direct) return enc1Direct;

  // 2. Check for ImgBB PNG-wrapped ENC2 package
  const extractedEnc1 = await extractEnc1FromPng(data);
  if (extractedEnc1) {
    return decryptEnc1Payload(extractedEnc1, secretKey);
  }

  // 3. Not an encrypted package (plain legacy image)
  return null;
}

/**
 * Fetch and decrypt image URL with caching and proxy fallback
 */
export async function loadDecryptedImageUrl(
  url: string,
  secretKey: string = DEFAULT_SECRET_KEY
): Promise<string> {
  if (!url || typeof url !== 'string') return url;

  // If already a local blob URL or data URL, return as-is
  if (url.startsWith('blob:') || url.startsWith('data:')) {
    return url;
  }

  // Check cache
  if (decryptedCache.has(url)) {
    return decryptedCache.get(url)!;
  }

  // Check if already in-flight to prevent duplicate requests
  if (pendingDecryptions.has(url)) {
    return pendingDecryptions.get(url)!;
  }

  const promise = (async () => {
    try {
      let buffer: ArrayBuffer | null = null;
      let contentType = 'image/png';

      // 1. Try Direct Client-side Fetch first (Fastest, zero serverless latency; both ImgBB & Catbox send CORS: *)
      try {
        const directRes = await fetch(url, { mode: 'cors' });
        if (directRes.ok) {
          buffer = await directRes.arrayBuffer();
          contentType = directRes.headers.get('content-type') || 'image/png';
        }
      } catch {
        // Direct fetch failed (e.g. cross-origin without CORS), fallback to proxy below
      }

      // 2. If Direct Fetch did not succeed, Try internal Next.js Proxy Route
      if (!buffer) {
        try {
          const proxyUrl = `/api/proxy-image?url=${encodeURIComponent(url)}`;
          const proxyRes = await fetch(proxyUrl);
          if (proxyRes.ok) {
            buffer = await proxyRes.arrayBuffer();
            contentType = proxyRes.headers.get('content-type') || 'image/png';
          }
        } catch {
          // Proxy also failed
        }
      }

      // If we could not fetch binary buffer from either method, return url as fallback
      if (!buffer) {
        return url;
      }

      // 3. Attempt decryption if it is an encrypted AES package (ENC1 Catbox or ENC2 ImgBB PNG)
      const decrypted = await decryptImageBuffer(buffer, secretKey);
      if (decrypted && decrypted.blobUrl) {
        decryptedCache.set(url, decrypted.blobUrl);
        return decrypted.blobUrl;
      }

      // 4. If not encrypted (legacy plain image), create standard Blob URL for caching
      const plainBlob = new Blob([buffer], { type: contentType });
      const plainBlobUrl = URL.createObjectURL(plainBlob);
      decryptedCache.set(url, plainBlobUrl);
      return plainBlobUrl;
    } catch (err) {
      console.warn('Could not decrypt image, using fallback URL:', err);
      return url;
    } finally {
      pendingDecryptions.delete(url);
    }
  })();

  pendingDecryptions.set(url, promise);
  return promise;
}

const SAMPLE_BYTES = 64 * 1024; // 64 KB per sample window (max 192 KB read total)

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Deterministic 64-bit FNV-1a fallback when crypto.subtle is unavailable
 * (e.g., plain HTTP dev servers or test environments without Web Crypto).
 */
function fallbackHash(data: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < data.length; i++) {
    const b = data[i] ?? 0;
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (b + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `fnv-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/**
 * Computes a fast content-based duplicate fingerprint from first 64 KB,
 * middle 64 KB, last 64 KB, and exact file size. Avoids loading multi-hundred-MB
 * FLAC/WAV files into RAM while still detecting renamed duplicate copies.
 */
export async function computeAudioFingerprint(file: Blob): Promise<string> {
  const size = file.size;
  const chunks: Uint8Array[] = [];

  if (size <= SAMPLE_BYTES * 3) {
    chunks.push(new Uint8Array(await file.arrayBuffer()));
  } else {
    const midStart = Math.floor((size - SAMPLE_BYTES) / 2);
    const tailStart = size - SAMPLE_BYTES;
    const [headBuf, midBuf, tailBuf] = await Promise.all([
      file.slice(0, SAMPLE_BYTES).arrayBuffer(),
      file.slice(midStart, midStart + SAMPLE_BYTES).arrayBuffer(),
      file.slice(tailStart, size).arrayBuffer(),
    ]);
    chunks.push(new Uint8Array(headBuf), new Uint8Array(midBuf), new Uint8Array(tailBuf));
  }

  // Append exact file size as 8 bytes so identical prefixes with different lengths diverge
  const sizeBytes = new Uint8Array(8);
  const view = new DataView(sizeBytes.buffer);
  view.setUint32(0, Math.floor(size / 0x100000000), false);
  view.setUint32(4, size >>> 0, false);
  chunks.push(sizeBytes);

  const totalLen = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const combined = new Uint8Array(totalLen);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const digest = await crypto.subtle.digest('SHA-256', combined);
    return `v1:${size}:${bytesToHex(new Uint8Array(digest))}`;
  }

  return `v1:${size}:${fallbackHash(combined)}`;
}

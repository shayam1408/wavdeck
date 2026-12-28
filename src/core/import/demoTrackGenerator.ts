import { importController } from './importEngine';

export interface DemoTrackSpec {
  trackNumber: number;
  title: string;
  genre: string;
  filename: string;
  accentHex: string;
  secondaryHex: string;
  synthesizeSample: (t: number) => number;
}

const SAMPLE_RATE = 22050;
const DURATION_SECONDS = 25;
const ARTIST = 'Wavdeck Test Lab';
const ALBUM = 'Offline Validation Pack';
const YEAR = '2026';

// Tiny 1x1 Obsidian PNG fallback if canvas is unavailable in non-DOM test environments
const FALLBACK_1X1_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1,
  8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 96, 96, 96,
  0, 0, 0, 4, 0, 1, 39, 52, 7, 15, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

const DEMO_SPECS: DemoTrackSpec[] = [
  {
    trackNumber: 1,
    title: 'Ambient Chord Pad',
    genre: 'Ambient',
    filename: '01 - Wavdeck Test Lab - Ambient Chord Pad.wav',
    accentHex: '#D99B52',
    secondaryHex: '#4EAD7A',
    synthesizeSample: (t: number) => {
      // Warm Am9 / Fmaj7 pad shifting every 6.25s
      const bar = Math.floor(t / 6.25) % 4;
      const roots = [220.0, 174.61, 196.0, 164.81]; // A3, F3, G3, E3
      const root = roots[bar] ?? 220.0;
      const lfo = 0.72 + 0.28 * Math.sin(2 * Math.PI * 0.16 * t);
      const chord =
        Math.sin(2 * Math.PI * root * t) * 0.34 +
        Math.sin(2 * Math.PI * (root * 1.1892) * t) * 0.22 + // minor 3rd / warmth
        Math.sin(2 * Math.PI * (root * 1.4983) * t) * 0.24 + // fifth
        Math.sin(2 * Math.PI * (root * 2.2449) * t) * 0.14; // ninth shimmer
      return chord * lfo * 0.55;
    },
  },
  {
    trackNumber: 2,
    title: 'Lo-Fi Pulse',
    genre: 'Lo-Fi',
    filename: '02 - Wavdeck Test Lab - Lo-Fi Pulse.wav',
    accentHex: '#6EA8D9',
    secondaryHex: '#D99B52',
    synthesizeSample: (t: number) => {
      // Gentle 80 BPM (0.75s beat) mellow electric-piano pulse
      const beatLen = 0.75;
      const beatPos = (t % beatLen) / beatLen;
      const env = Math.exp(-beatPos * 4.2);
      const step = Math.floor(t / (beatLen * 4)) % 4;
      const bassNotes = [110.0, 130.81, 98.0, 116.54]; // A2, C3, G2, Bb2
      const f0 = bassNotes[step] ?? 110.0;
      const keys =
        Math.sin(2 * Math.PI * (f0 * 2) * t) * 0.32 +
        Math.sin(2 * Math.PI * (f0 * 2.5) * t) * 0.22 +
        Math.sin(2 * Math.PI * (f0 * 3) * t) * 0.16;
      const sub = Math.sin(2 * Math.PI * f0 * t) * 0.28 * Math.exp(-beatPos * 2.4);
      return (keys * env + sub) * 0.62;
    },
  },
  {
    trackNumber: 3,
    title: 'Warm Synth Arpeggio',
    genre: 'Synth',
    filename: '03 - Wavdeck Test Lab - Warm Synth Arpeggio.wav',
    accentHex: '#C57EE0',
    secondaryHex: '#D99B52',
    synthesizeSample: (t: number) => {
      // Soft 16th-note Dorian arpeggio (0.25s per note)
      const notes = [293.66, 349.23, 440.0, 523.25, 440.0, 349.23, 392.0, 587.33];
      const stepLen = 0.25;
      const idx = Math.floor(t / stepLen) % notes.length;
      const local = (t % stepLen) / stepLen;
      const env = Math.min(1, local * 18) * Math.exp(-local * 4.8);
      const freq = notes[idx] ?? 293.66;
      const osc1 = Math.sin(2 * Math.PI * freq * t);
      const osc2 = Math.sin(2 * Math.PI * (freq * 1.004) * t) * 0.6; // subtle detune
      const drone = Math.sin(2 * Math.PI * 146.83 * t) * 0.18; // D3 anchor
      return ((osc1 + osc2) * 0.35 * env + drone) * 0.6;
    },
  },
];

function writeAscii(buf: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) {
    buf[offset + i] = text.charCodeAt(i) & 0x7f;
  }
}

function encodeAsciiTextFrame(frameId: string, text: string): Uint8Array {
  const payloadLen = 1 + text.length;
  const frame = new Uint8Array(10 + payloadLen);
  writeAscii(frame, 0, frameId);
  const view = new DataView(frame.buffer);
  view.setUint32(4, payloadLen, false); // Big-endian uint32 (ID3v2.3)
  frame[8] = 0;
  frame[9] = 0;
  frame[10] = 0; // ISO-8859-1 encoding
  writeAscii(frame, 11, text);
  return frame;
}

function encodeApicFrame(pngBytes: Uint8Array): Uint8Array {
  const mime = 'image/png';
  // encoding(1) + mime + null(1) + picType(1) + descNull(1) + pngBytes
  const headerPayloadLen = 1 + mime.length + 1 + 1 + 1;
  const payloadLen = headerPayloadLen + pngBytes.byteLength;
  const frame = new Uint8Array(10 + payloadLen);
  writeAscii(frame, 0, 'APIC');
  const view = new DataView(frame.buffer);
  view.setUint32(4, payloadLen, false);
  frame[8] = 0;
  frame[9] = 0;
  let pos = 10;
  frame[pos++] = 0; // ISO-8859-1
  writeAscii(frame, pos, mime);
  pos += mime.length;
  frame[pos++] = 0; // null terminator for MIME
  frame[pos++] = 3; // Front Cover
  frame[pos++] = 0; // empty description null terminator
  frame.set(pngBytes, pos);
  return frame;
}

function buildId3v2Tag(spec: DemoTrackSpec, pngBytes: Uint8Array): Uint8Array {
  const frames: Uint8Array[] = [
    encodeAsciiTextFrame('TIT2', spec.title),
    encodeAsciiTextFrame('TPE1', ARTIST),
    encodeAsciiTextFrame('TPE2', ARTIST),
    encodeAsciiTextFrame('TALB', ALBUM),
    encodeAsciiTextFrame('TCON', spec.genre),
    encodeAsciiTextFrame('TRCK', String(spec.trackNumber)),
    encodeAsciiTextFrame('TYER', YEAR),
    encodeApicFrame(pngBytes),
  ];

  const bodyLen = frames.reduce((sum, f) => sum + f.byteLength, 0);
  const tag = new Uint8Array(10 + bodyLen);
  writeAscii(tag, 0, 'ID3');
  tag[3] = 3; // ID3v2.3
  tag[4] = 0;
  tag[5] = 0;
  // Syncsafe 28-bit size
  tag[6] = (bodyLen >> 21) & 0x7f;
  tag[7] = (bodyLen >> 14) & 0x7f;
  tag[8] = (bodyLen >> 7) & 0x7f;
  tag[9] = bodyLen & 0x7f;

  let offset = 10;
  for (const frame of frames) {
    tag.set(frame, offset);
    offset += frame.byteLength;
  }
  return tag;
}

async function generateCoverPng(spec: DemoTrackSpec): Promise<Uint8Array> {
  if (typeof document === 'undefined') {
    return FALLBACK_1X1_PNG;
  }

  try {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return FALLBACK_1X1_PNG;

    // Obsidian base gradient
    const bg = ctx.createLinearGradient(0, 0, size, size);
    bg.addColorStop(0, '#0B0C0E');
    bg.addColorStop(1, '#181B22');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, size, size);

    // Subtle colored glow
    const glow = ctx.createRadialGradient(size * 0.5, size * 0.44, 10, size * 0.5, size * 0.44, 115);
    glow.addColorStop(0, `${spec.accentHex}44`);
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, size, size);

    // Outer vinyl ring
    ctx.strokeStyle = spec.accentHex;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(size / 2, size * 0.44, 58, 0, Math.PI * 2);
    ctx.stroke();

    // Inner ring
    ctx.strokeStyle = `${spec.secondaryHex}88`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(size / 2, size * 0.44, 38, 0, Math.PI * 2);
    ctx.stroke();

    // Track number badge
    ctx.fillStyle = '#F3F4F6';
    ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`0${spec.trackNumber}`, size / 2, size * 0.44);

    // Labels
    ctx.fillStyle = spec.accentHex;
    ctx.font = '600 11px system-ui, -apple-system, sans-serif';
    ctx.fillText('WAVDECK TEST LAB', size / 2, 202);

    ctx.fillStyle = '#E5E7EB';
    ctx.font = '600 13px system-ui, -apple-system, sans-serif';
    ctx.fillText(spec.title, size / 2, 224);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!blob || blob.size === 0) return FALLBACK_1X1_PNG;
    return new Uint8Array(await blob.arrayBuffer());
  } catch {
    return FALLBACK_1X1_PNG;
  }
}

/**
 * Encodes a 25-second 16-bit mono PCM WAV file with an embedded RIFF `id3 ` chunk
 * so `music-metadata` natively extracts Title, Artist, Album, Duration, and Cover Art.
 */
function encodeWavWithId3(spec: DemoTrackSpec, id3Bytes: Uint8Array): ArrayBuffer {
  const numSamples = SAMPLE_RATE * DURATION_SECONDS;
  const dataSize = numSamples * 2; // 16-bit mono
  const id3Pad = id3Bytes.byteLength % 2 === 1 ? 1 : 0;

  // RIFF header (12) + fmt chunk (24) + data chunk header (8) + PCM + id3 chunk header (8) + id3 + pad
  const totalBytes = 12 + 24 + 8 + dataSize + 8 + id3Bytes.byteLength + id3Pad;
  const buffer = new ArrayBuffer(totalBytes);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // RIFF header
  writeAscii(bytes, 0, 'RIFF');
  view.setUint32(4, totalBytes - 8, true);
  writeAscii(bytes, 8, 'WAVE');

  // fmt chunk
  writeAscii(bytes, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample

  // data chunk
  writeAscii(bytes, 36, 'data');
  view.setUint32(40, dataSize, true);

  const fadeSamples = Math.floor(SAMPLE_RATE * 0.4);
  let pcmOffset = 44;
  for (let i = 0; i < numSamples; i++) {
    const t = i / SAMPLE_RATE;
    let envelope = 1;
    if (i < fadeSamples) {
      envelope = i / fadeSamples;
    } else if (i > numSamples - fadeSamples) {
      envelope = (numSamples - i) / fadeSamples;
    }
    const sample = Math.max(-0.98, Math.min(0.98, spec.synthesizeSample(t) * envelope));
    view.setInt16(pcmOffset, Math.round(sample * 32767), true);
    pcmOffset += 2;
  }

  // Embedded RIFF `id3 ` chunk (natively parsed by music-metadata WaveParser)
  const id3Offset = 44 + dataSize;
  writeAscii(bytes, id3Offset, 'id3 ');
  view.setUint32(id3Offset + 4, id3Bytes.byteLength, true);
  bytes.set(id3Bytes, id3Offset + 8);
  if (id3Pad === 1) {
    bytes[id3Offset + 8 + id3Bytes.byteLength] = 0;
  }

  return buffer;
}

export async function generateDemoTrackFiles(): Promise<File[]> {
  const files: File[] = [];
  for (const spec of DEMO_SPECS) {
    const pngBytes = await generateCoverPng(spec);
    const id3Bytes = buildId3v2Tag(spec, pngBytes);
    const wavBuffer = encodeWavWithId3(spec, id3Bytes);
    files.push(
      new File([wavBuffer], spec.filename, {
        type: 'audio/wav',
        lastModified: 1767225600000 + spec.trackNumber * 1000,
      }),
    );
  }
  return files;
}

/**
 * Generates the 3 offline test WAV tracks and passes them through Wavdeck's exact
 * importEngine pipeline so IndexedDB commits match real user imports.
 */
export async function loadDemoTracksIntoLibrary(): Promise<void> {
  const files = await generateDemoTrackFiles();
  await importController.start(files);
}

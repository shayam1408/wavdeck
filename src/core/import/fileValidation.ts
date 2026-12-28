import type { AudioFormat } from '../../types/domain';

export const SUPPORTED_EXTENSIONS: Record<string, AudioFormat> = {
  mp3: 'mp3',
  m4a: 'm4a',
  wav: 'wav',
  flac: 'flac',
};

export const CANONICAL_MIME_TYPES: Record<AudioFormat, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  flac: 'audio/flac',
};

const MIME_TO_FORMAT: Record<string, AudioFormat> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/x-mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'm4a',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/vnd.wave': 'wav',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
};

export const FILE_INPUT_ACCEPT =
  '.mp3,.m4a,.wav,.flac,audio/mpeg,audio/mp4,audio/x-m4a,audio/wav,audio/x-wav,audio/flac,audio/x-flac';

export interface ValidatedAudioFile {
  ok: true;
  format: AudioFormat;
  mimeType: string;
}

export interface RejectedAudioFile {
  ok: false;
  reason: string;
}

export function getFileExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx === -1 || idx === filename.length - 1) return '';
  return filename.slice(idx + 1).toLowerCase();
}

export function validateAudioFileMeta(
  file: Pick<File, 'name' | 'type' | 'size'>,
): ValidatedAudioFile | RejectedAudioFile {
  if (file.size <= 0) {
    return { ok: false, reason: 'File is empty (0 bytes).' };
  }

  const ext = getFileExtension(file.name);
  const normalizedMime = file.type.trim().toLowerCase().split(';')[0] ?? '';

  const extFormat = ext ? SUPPORTED_EXTENSIONS[ext] : undefined;
  const mimeFormat = normalizedMime ? MIME_TO_FORMAT[normalizedMime] : undefined;

  const format = extFormat ?? mimeFormat;
  if (!format) {
    return {
      ok: false,
      reason: ext
        ? `Unsupported format ".${ext}". Supported: MP3, M4A, WAV, FLAC.`
        : 'Unsupported audio file type. Supported: MP3, M4A, WAV, FLAC.',
    };
  }

  const mimeType = normalizedMime && MIME_TO_FORMAT[normalizedMime] === format
    ? CANONICAL_MIME_TYPES[format]
    : CANONICAL_MIME_TYPES[format];

  return { ok: true, format, mimeType };
}

/**
 * Lightweight magic-byte header verification to reject clearly corrupt or renamed non-audio files
 * while allowing valid edge-case containers (e.g., MP3 with leading junk bytes).
 */
export async function verifyAudioHeader(
  file: Blob,
  expectedFormat: AudioFormat,
): Promise<{ ok: boolean; reason?: string }> {
  try {
    const headerLen = Math.min(32, file.size);
    const bytes = new Uint8Array(await file.slice(0, headerLen).arrayBuffer());
    if (bytes.length < 4) {
      return { ok: false, reason: 'File is too small to be a valid audio file.' };
    }

    const ascii = (start: number, len: number) =>
      String.fromCharCode(...bytes.slice(start, start + len));

    if (expectedFormat === 'flac') {
      if (ascii(0, 4) === 'fLaC' || ascii(0, 3) === 'ID3') return { ok: true };
      return { ok: false, reason: 'Missing FLAC header signature (file may be corrupted or renamed).' };
    }

    if (expectedFormat === 'wav') {
      if (ascii(0, 4) === 'RIFF' && bytes.length >= 12 && ascii(8, 4) === 'WAVE') {
        return { ok: true };
      }
      if (ascii(0, 4) === 'RF64') return { ok: true };
      return { ok: false, reason: 'Missing RIFF/WAVE header signature.' };
    }

    if (expectedFormat === 'm4a') {
      if (bytes.length >= 8 && ascii(4, 4) === 'ftyp') return { ok: true };
      // ADTS AAC fallback sometimes saved as .m4a
      if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xf0) === 0xf0) return { ok: true };
      return { ok: false, reason: 'Missing MP4/M4A ftyp header signature.' };
    }

    if (expectedFormat === 'mp3') {
      // ID3v2 header or MPEG frame sync
      if (ascii(0, 3) === 'ID3') return { ok: true };
      if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0) return { ok: true };
      // Some valid MP3 files start with zero padding or RIFF/WAV-wrapped MP3
      if (ascii(0, 4) === 'RIFF') return { ok: true };
      return { ok: true }; // Be lenient with MP3; music-metadata will validate frames
    }

    return { ok: true };
  } catch {
    return { ok: true };
  }
}

export function buildFileKey(file: Pick<File, 'name' | 'size' | 'lastModified'>): string {
  return `${file.name}::${file.size}::${file.lastModified}`;
}

export function isFolderPickerSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const input = document.createElement('input');
  return 'webkitdirectory' in input;
}

export function isLikelyIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

import type { AudioFormat } from '../../types/domain';

export type AudioDiagnosticEventType =
  | 'play'
  | 'playing'
  | 'pause'
  | 'ended'
  | 'nexttrack'
  | 'previoustrack'
  | 'seekto'
  | 'preload-hit'
  | 'preload-miss'
  | 'preload-ready'
  | 'src-reattach'
  | 'audiosession'
  | 'error'
  | 'info';

export interface AudioDiagnosticEntry {
  ts: string;
  event: AudioDiagnosticEventType;
  detail: string;
}

const MAX_LOG_ENTRIES = 25;
const ringBuffer: AudioDiagnosticEntry[] = [];
const listeners = new Set<() => void>();
let snapshotCache: AudioDiagnosticEntry[] = [];

function formatTimestamp(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function logAudioEvent(
  event: AudioDiagnosticEventType,
  detail: string = '',
): void {
  try {
    ringBuffer.push({ ts: formatTimestamp(), event, detail });
    if (ringBuffer.length > MAX_LOG_ENTRIES) {
      ringBuffer.splice(0, ringBuffer.length - MAX_LOG_ENTRIES);
    }
    snapshotCache = [...ringBuffer];
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // Never allow diagnostic subscribers to break playback
      }
    }
  } catch {
    // Logging must never throw
  }
}

export function getAudioEventLog(): AudioDiagnosticEntry[] {
  return snapshotCache;
}

export function clearAudioEventLog(): void {
  ringBuffer.length = 0;
  snapshotCache = [];
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore
    }
  }
}

export function subscribeAudioEventLog(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function formatAudioEventLog(entries: AudioDiagnosticEntry[] = snapshotCache): string {
  if (entries.length === 0) return '(no audio events recorded yet)';
  return entries
    .map((e) => `[${e.ts}] ${e.event}${e.detail ? ` — ${e.detail}` : ''}`)
    .join('\n');
}

/* --------------------------------------------------------------------------
 * Explicit Audio MIME Type Normalization (iOS WebKit offline safety)
 * ------------------------------------------------------------------------ */

const CANONICAL_AUDIO_MIMES: Record<string, string> = {
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/mp4',
  mp3: 'audio/mpeg',
  mpeg: 'audio/mpeg',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  wave: 'audio/wav',
};

const ACCEPTED_PLAYBACK_MIMES = new Set([
  'audio/mp4',
  'audio/mpeg',
  'audio/flac',
  'audio/ogg',
  'audio/wav',
]);

/**
 * Resolves a strict, non-empty, iOS-Safari-safe audio MIME type.
 * Never returns "" or "application/octet-stream".
 */
export function normalizeAudioMimeType(
  blobType: string | null | undefined,
  trackFormat?: AudioFormat | string | null,
  filename?: string | null,
): string {
  const cleanedBlobType = (blobType ?? '').trim().toLowerCase().split(';')[0] ?? '';

  if (cleanedBlobType && cleanedBlobType !== 'application/octet-stream') {
    if (cleanedBlobType === 'audio/x-m4a' || cleanedBlobType === 'audio/m4a' || cleanedBlobType === 'audio/aac') {
      return 'audio/mp4';
    }
    if (cleanedBlobType === 'audio/mp3' || cleanedBlobType === 'audio/x-mpeg') {
      return 'audio/mpeg';
    }
    if (cleanedBlobType === 'audio/x-flac') {
      return 'audio/flac';
    }
    if (cleanedBlobType === 'audio/x-wav' || cleanedBlobType === 'audio/wave' || cleanedBlobType === 'audio/vnd.wave') {
      return 'audio/wav';
    }
    if (ACCEPTED_PLAYBACK_MIMES.has(cleanedBlobType)) {
      return cleanedBlobType;
    }
  }

  const fmtKey = (trackFormat ?? '').trim().toLowerCase();
  if (fmtKey && CANONICAL_AUDIO_MIMES[fmtKey]) {
    return CANONICAL_AUDIO_MIMES[fmtKey]!;
  }

  if (filename) {
    const dot = filename.lastIndexOf('.');
    if (dot !== -1 && dot < filename.length - 1) {
      const ext = filename.slice(dot + 1).toLowerCase();
      if (CANONICAL_AUDIO_MIMES[ext]) {
        return CANONICAL_AUDIO_MIMES[ext]!;
      }
    }
  }

  // Safe default for Wavdeck's primary synced container
  return 'audio/mp4';
}

/**
 * Wraps a Blob in an explicit normalized audio MIME type if missing,
 * generic (`application/octet-stream`), or non-canonical.
 */
export function wrapBlobWithNormalizedMime(
  blob: Blob,
  trackFormat?: AudioFormat | string | null,
  filename?: string | null,
): { blob: Blob; mimeType: string; rawType: string } {
  const rawType = blob.type || '(empty)';
  const mimeType = normalizeAudioMimeType(blob.type, trackFormat, filename);
  if (blob.type === mimeType) {
    return { blob, mimeType, rawType };
  }
  const wrapped = new Blob([blob], { type: mimeType });
  return { blob: wrapped, mimeType, rawType };
}

/* --------------------------------------------------------------------------
 * iOS Safari / WebKit `navigator.audioSession` helper
 * ------------------------------------------------------------------------ */

interface NavigatorWithAudioSession extends Navigator {
  audioSession?: {
    type: string;
  };
}

export function isAudioSessionSupported(): boolean {
  return typeof navigator !== 'undefined' && 'audioSession' in navigator && Boolean((navigator as NavigatorWithAudioSession).audioSession);
}

export function getAudioSessionType(): string | null {
  if (!isAudioSessionSupported()) return null;
  try {
    return (navigator as NavigatorWithAudioSession).audioSession?.type ?? null;
  } catch {
    return null;
  }
}

export function ensurePlaybackAudioSession(): void {
  if (!isAudioSessionSupported()) return;
  try {
    const session = (navigator as NavigatorWithAudioSession).audioSession;
    if (session && session.type !== 'playback') {
      session.type = 'playback';
      logAudioEvent('audiosession', 'type=playback');
    }
  } catch (err) {
    logAudioEvent('audiosession', `set failed: ${err instanceof Error ? err.message : 'error'}`);
  }
}

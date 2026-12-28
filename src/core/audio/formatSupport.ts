import type { AudioFormat } from '../../types/domain';
import { CANONICAL_MIME_TYPES } from '../import/fileValidation';

export interface FormatSupportInfo {
  format: AudioFormat;
  label: string;
  mimeType: string;
  support: CanPlayTypeResult | 'unknown';
}

export function getAudioFormatSupport(): FormatSupportInfo[] {
  const probe =
    typeof document !== 'undefined' && typeof document.createElement === 'function'
      ? document.createElement('audio')
      : null;

  const formats: { format: AudioFormat; label: string }[] = [
    { format: 'mp3', label: 'MP3' },
    { format: 'm4a', label: 'M4A / AAC' },
    { format: 'wav', label: 'WAV' },
    { format: 'flac', label: 'FLAC' },
  ];

  return formats.map(({ format, label }) => {
    const mimeType = CANONICAL_MIME_TYPES[format];
    let support: CanPlayTypeResult | 'unknown' = 'unknown';
    if (probe && typeof probe.canPlayType === 'function') {
      try {
        support = probe.canPlayType(mimeType);
      } catch {
        support = 'unknown';
      }
    }
    return { format, label, mimeType, support };
  });
}

export function isMediaSessionSupported(): boolean {
  return typeof navigator !== 'undefined' && 'mediaSession' in navigator && Boolean(navigator.mediaSession);
}

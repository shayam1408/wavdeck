export interface ParsedFilenameMetadata {
  title: string;
  artist: string;
  trackNumber: number | null;
}

/**
 * Extracts sensible fallback metadata when audio tags are missing.
 * Supports common patterns:
 * - "01 - Artist - Title.mp3"
 * - "01. Artist - Title.flac"
 * - "03 Track Name.m4a"
 * - "Artist - Title.mp3"
 * - "plain_track_name.wav"
 */
export function parseMetadataFromFilename(filename: string): ParsedFilenameMetadata {
  const withoutExt = filename.replace(/\.[^.]+$/, '').trim();
  const normalized = withoutExt.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

  if (!normalized) {
    return { title: 'Untitled Track', artist: 'Unknown Artist', trackNumber: null };
  }

  let trackNumber: number | null = null;
  let rest = normalized;

  // Leading track number: "01 - ...", "01. ...", "01 ..."
  const numMatch = rest.match(/^(\d{1,3})\s*(?:[-._\s]\s*)+(.+)$/);
  if (numMatch && numMatch[1] && numMatch[2]) {
    const parsedNum = Number.parseInt(numMatch[1], 10);
    if (Number.isFinite(parsedNum) && parsedNum > 0 && parsedNum < 1000) {
      trackNumber = parsedNum;
      rest = numMatch[2].trim();
    }
  }

  // Split "Artist - Title" (preferring spaced hyphen / en-dash / em-dash)
  const parts = rest.split(/\s+[–—-]\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const artist = parts[0] || 'Unknown Artist';
    const title = parts.slice(1).join(' - ') || rest;
    return { title, artist, trackNumber };
  }

  return {
    title: rest || 'Untitled Track',
    artist: 'Unknown Artist',
    trackNumber,
  };
}

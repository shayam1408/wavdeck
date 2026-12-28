export interface LyricLine {
  timeSec: number | null;
  text: string;
}

export interface ParsedLyrics {
  synced: boolean;
  lines: LyricLine[];
}

const TIMESTAMP_RE = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const METADATA_TAG_RE = /^\[(ti|ar|al|by|offset|length|re|ve):.*\]$/i;

/**
 * Parses `.lrc` timestamped lyrics (supporting multiple timestamps per line)
 * or plain unsynced lyrics cleanly offline.
 */
export function parseLyrics(raw: string): ParsedLyrics {
  const cleaned = (raw ?? '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  if (!cleaned.trim()) {
    return { synced: false, lines: [] };
  }

  const syncedLines: LyricLine[] = [];
  const plainLines: LyricLine[] = [];
  let hasTimestamp = false;

  for (const rawLine of cleaned.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (METADATA_TAG_RE.test(trimmed)) continue;

    TIMESTAMP_RE.lastIndex = 0;
    const matches = Array.from(trimmed.matchAll(TIMESTAMP_RE));
    if (matches.length > 0) {
      hasTimestamp = true;
      const text = trimmed.replace(TIMESTAMP_RE, '').trim();
      if (!text) continue;
      for (const m of matches) {
        const mins = Number(m[1] ?? 0);
        const secs = Number(m[2] ?? 0);
        const fracRaw = m[3] ?? '';
        const frac =
          fracRaw.length === 0
            ? 0
            : Number(fracRaw) / Math.pow(10, fracRaw.length);
        syncedLines.push({
          timeSec: Math.round((mins * 60 + secs + frac) * 1000) / 1000,
          text,
        });
      }
    } else {
      plainLines.push({ timeSec: null, text: trimmed });
    }
  }

  if (hasTimestamp) {
    syncedLines.sort((a, b) => (a.timeSec ?? 0) - (b.timeSec ?? 0));
    return { synced: true, lines: syncedLines };
  }

  return { synced: false, lines: plainLines };
}

/**
 * Returns the active lyric line index for `currentTime` in synced `.lrc` mode.
 */
export function findActiveLyricIndex(
  lines: readonly LyricLine[],
  currentTime: number,
): number {
  if (lines.length === 0) return -1;
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]?.timeSec;
    if (t === null || t === undefined) continue;
    if (currentTime + 0.12 >= t) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}

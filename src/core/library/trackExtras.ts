/**
 * Non-destructive per-track metadata store (`dropTimeSec`, `moods`, `lyrics`).
 * Stored in localStorage under `wavdeck.trackExtras` keyed by `trackId` so we NEVER
 * modify or risk Dexie v2 `tracks` / `audioFiles` / `artwork` stores.
 */
export const MOOD_TAGS = ['Gym', 'Cycling', 'Study', 'Night Drive', 'Chill', 'Hindi'] as const;
export type MoodTag = (typeof MOOD_TAGS)[number];

export const TRACK_EXTRAS_KEY = 'wavdeck.trackExtras';

export interface TrackExtras {
  dropTimeSec?: number;
  moods?: MoodTag[];
  lyrics?: string;
}

type ExtrasMap = Record<string, TrackExtras>;

const listeners = new Set<() => void>();
let cache: ExtrasMap | null = null;

function readMap(): ExtrasMap {
  if (cache !== null) return cache;
  try {
    if (typeof localStorage === 'undefined') {
      cache = {};
      return cache;
    }
    const raw = localStorage.getItem(TRACK_EXTRAS_KEY);
    if (!raw) {
      cache = {};
      return cache;
    }
    const parsed = JSON.parse(raw) as unknown;
    cache = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as ExtrasMap)
      : {};
    return cache;
  } catch {
    cache = {};
    return cache;
  }
}

function writeMap(next: ExtrasMap): void {
  cache = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(TRACK_EXTRAS_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore localStorage quota / private browsing errors
  }
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function resetTrackExtrasCacheForTest(): void {
  cache = null;
}

export function subscribeTrackExtras(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getTrackExtras(trackId: string | null | undefined): TrackExtras {
  if (!trackId) return {};
  return readMap()[trackId] ?? {};
}

export function getAllTrackExtras(): ExtrasMap {
  return readMap();
}

function patchTrackExtras(trackId: string, patch: Partial<TrackExtras>): TrackExtras {
  const map = { ...readMap() };
  const current = map[trackId] ?? {};
  const updated: TrackExtras = { ...current, ...patch };
  if (updated.dropTimeSec === undefined) delete updated.dropTimeSec;
  if (!updated.moods || updated.moods.length === 0) delete updated.moods;
  if (!updated.lyrics || !updated.lyrics.trim()) delete updated.lyrics;
  if (Object.keys(updated).length === 0) {
    delete map[trackId];
  } else {
    map[trackId] = updated;
  }
  writeMap(map);
  return updated;
}

/* PR Beat-Drop Bookmark */
export function setTrackDropBookmark(trackId: string, seconds: number): number {
  const safe = Math.max(0, Number.isFinite(seconds) ? Math.round(seconds * 10) / 10 : 0);
  patchTrackExtras(trackId, { dropTimeSec: safe });
  return safe;
}

export function clearTrackDropBookmark(trackId: string): void {
  patchTrackExtras(trackId, { dropTimeSec: undefined });
}

export function getTrackDropBookmark(trackId: string | null | undefined): number | null {
  const val = getTrackExtras(trackId).dropTimeSec;
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : null;
}

/* 1-Tap Mood Tags */
export function getTrackMoods(trackId: string | null | undefined): MoodTag[] {
  const moods = getTrackExtras(trackId).moods;
  return Array.isArray(moods) ? moods : [];
}

export function toggleTrackMood(trackId: string, mood: MoodTag): MoodTag[] {
  const current = getTrackMoods(trackId);
  const next = current.includes(mood)
    ? current.filter((m) => m !== mood)
    : [...current, mood];
  patchTrackExtras(trackId, { moods: next });
  return next;
}

export function filterTracksByMood<T extends { id: string }>(
  tracks: readonly T[],
  mood: MoodTag | null,
): T[] {
  if (!mood) return [...tracks];
  const map = readMap();
  return tracks.filter((t) => Array.isArray(map[t.id]?.moods) && map[t.id]!.moods!.includes(mood));
}

/* Offline .lrc / plain lyrics */
export function getTrackLyrics(trackId: string | null | undefined): string {
  return getTrackExtras(trackId).lyrics ?? '';
}

export function setTrackLyrics(trackId: string, lyrics: string): void {
  patchTrackExtras(trackId, { lyrics: lyrics.trim() || undefined });
}

export function clearTrackLyrics(trackId: string): void {
  patchTrackExtras(trackId, { lyrics: undefined });
}

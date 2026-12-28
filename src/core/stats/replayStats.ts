import type { Track } from '../../types/domain';
import { isDemoTrack } from '../library/demoLibrary';

const STATS_STORAGE_KEY = 'wavdeck.replayStats';
const RECENT_PLAYS_STORAGE_KEY = 'wavdeck.recentTrackPlays';
const MAX_RECENT_PLAY_ENTRIES = 200;

export interface StoredReplayStats {
  totalSeconds: number;
  sessionsCount: number;
  lastUpdatedAt: number;
}

export interface ArtistStat {
  artist: string;
  plays: number;
  trackCount: number;
  artworkId: string | null;
}

export interface ReplayStatsSummary {
  totalMinutes: number;
  totalSeconds: number;
  totalPlays: number;
  topTracks: Track[];
  topArtists: ArtistStat[];
}

export function readStoredStats(): StoredReplayStats {
  try {
    const raw = localStorage.getItem(STATS_STORAGE_KEY);
    if (!raw) return { totalSeconds: 0, sessionsCount: 0, lastUpdatedAt: Date.now() };
    const parsed = JSON.parse(raw) as Partial<StoredReplayStats>;
    return {
      totalSeconds:
        typeof parsed.totalSeconds === 'number' && Number.isFinite(parsed.totalSeconds)
          ? Math.max(0, parsed.totalSeconds)
          : 0,
      sessionsCount:
        typeof parsed.sessionsCount === 'number' && Number.isFinite(parsed.sessionsCount)
          ? Math.max(0, parsed.sessionsCount)
          : 0,
      lastUpdatedAt: typeof parsed.lastUpdatedAt === 'number' ? parsed.lastUpdatedAt : Date.now(),
    };
  } catch {
    return { totalSeconds: 0, sessionsCount: 0, lastUpdatedAt: Date.now() };
  }
}

export function addListeningSeconds(seconds: number): void {
  if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 60) return;
  try {
    const cur = readStoredStats();
    cur.totalSeconds += seconds;
    cur.lastUpdatedAt = Date.now();
    localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(cur));
  } catch {
    // Ignore localStorage quota / private browsing errors
  }
}

export function getRecentTrackPlayMap(): Record<string, number> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(RECENT_PLAYS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, number> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        result[key] = val;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function recordRecentTrackPlay(trackId: string, playedAt: number = Date.now()): void {
  if (!trackId || !Number.isFinite(playedAt) || playedAt <= 0) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const map = getRecentTrackPlayMap();
    map[trackId] = playedAt;
    const entries = Object.entries(map);
    if (entries.length > MAX_RECENT_PLAY_ENTRIES) {
      entries.sort((a, b) => b[1] - a[1]);
      const pruned: Record<string, number> = {};
      for (const [id, ts] of entries.slice(0, MAX_RECENT_PLAY_ENTRIES)) {
        pruned[id] = ts;
      }
      localStorage.setItem(RECENT_PLAYS_STORAGE_KEY, JSON.stringify(pruned));
    } else {
      localStorage.setItem(RECENT_PLAYS_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore localStorage quota / private browsing errors
  }
}

/**
 * Deterministically and idempotently merges backup replay stats and recent play
 * timestamps (using `Math.max` so re-importing the same backup never inflates totals).
 */
export function mergeReplayStatsFromBackup(
  incomingStats: Partial<StoredReplayStats> | null | undefined,
  incomingRecentPlays: Record<string, number> | null | undefined,
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (incomingStats && typeof incomingStats === 'object') {
      const cur = readStoredStats();
      const merged: StoredReplayStats = {
        totalSeconds: Math.max(
          cur.totalSeconds,
          typeof incomingStats.totalSeconds === 'number' && Number.isFinite(incomingStats.totalSeconds)
            ? Math.max(0, incomingStats.totalSeconds)
            : 0,
        ),
        sessionsCount: Math.max(
          cur.sessionsCount,
          typeof incomingStats.sessionsCount === 'number' && Number.isFinite(incomingStats.sessionsCount)
            ? Math.max(0, incomingStats.sessionsCount)
            : 0,
        ),
        lastUpdatedAt: Math.max(
          cur.lastUpdatedAt,
          typeof incomingStats.lastUpdatedAt === 'number' && Number.isFinite(incomingStats.lastUpdatedAt)
            ? incomingStats.lastUpdatedAt
            : 0,
        ),
      };
      localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(merged));
    }

    if (incomingRecentPlays && typeof incomingRecentPlays === 'object') {
      const curMap = getRecentTrackPlayMap();
      for (const [id, ts] of Object.entries(incomingRecentPlays)) {
        if (!id || typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) continue;
        curMap[id] = Math.max(curMap[id] ?? 0, ts);
      }
      const entries = Object.entries(curMap);
      if (entries.length > MAX_RECENT_PLAY_ENTRIES) {
        entries.sort((a, b) => b[1] - a[1]);
        const pruned: Record<string, number> = {};
        for (const [id, ts] of entries.slice(0, MAX_RECENT_PLAY_ENTRIES)) {
          pruned[id] = ts;
        }
        localStorage.setItem(RECENT_PLAYS_STORAGE_KEY, JSON.stringify(pruned));
      } else {
        localStorage.setItem(RECENT_PLAYS_STORAGE_KEY, JSON.stringify(curMap));
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export function computeReplayStats(tracks: Track[]): ReplayStatsSummary {
  // Strictly exclude demo tracks from personal Replay statistics
  const personalTracks = tracks.filter((t) => !isDemoTrack(t));
  const stored = readStoredStats();
  const totalPlays = personalTracks.reduce((sum, t) => sum + (t.playCount || 0), 0);

  // If user played tracks before totalSeconds started accruing, provide a realistic floor
  const estimatedFromPlays = personalTracks.reduce(
    (sum, t) => sum + (t.playCount || 0) * (t.duration || 0),
    0,
  );
  const totalSeconds = Math.max(stored.totalSeconds, estimatedFromPlays);

  const topTracks = [...personalTracks]
    .filter((t) => t.playCount > 0)
    .sort((a, b) => b.playCount - a.playCount || (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0))
    .slice(0, 8);

  const artistMap = new Map<string, ArtistStat>();
  for (const t of personalTracks) {
    const key = t.artist || 'Unknown Artist';
    const existing = artistMap.get(key) ?? {
      artist: key,
      plays: 0,
      trackCount: 0,
      artworkId: null,
    };
    existing.plays += t.playCount || 0;
    existing.trackCount += 1;
    if (!existing.artworkId && t.hasArtwork && t.artworkId) {
      existing.artworkId = t.artworkId;
    }
    artistMap.set(key, existing);
  }

  const topArtists = Array.from(artistMap.values())
    .sort((a, b) => b.plays - a.plays || b.trackCount - a.trackCount)
    .slice(0, 6);

  return {
    totalMinutes: Math.round(totalSeconds / 60),
    totalSeconds,
    totalPlays,
    topTracks,
    topArtists,
  };
}

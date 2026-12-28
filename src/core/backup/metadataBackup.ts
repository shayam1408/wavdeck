import { db, type NoxDatabase } from '../../db/database';
import { getAllPlaylists, getPlaylistTracks } from '../../db/playlistsRepo';
import { loadSettings, saveSetting } from '../../db/stateRepo';
import { getAllTracks } from '../../db/tracksRepo';
import type {
  AppSettings,
  AudioFormat,
  MissingPlaylistTrack,
  PlaylistTrack,
  RepeatMode,
  SortDirection,
  ThemeId,
  Track,
  TrackSortField,
} from '../../types/domain';
import { playlistTrackKey } from '../../utils/ids';
import { isDemoTrack } from '../library/demoLibrary';
import {
  getAllTrackExtras,
  mergeTrackExtrasMap,
  MOOD_TAGS,
  type MoodTag,
  type TrackExtras,
} from '../library/trackExtras';
import {
  getRecentTrackPlayMap,
  mergeReplayStatsFromBackup,
  readStoredStats,
  type StoredReplayStats,
} from '../stats/replayStats';
import { applyTheme, normalizeThemeId } from '../theme/themeManager';
import { WAVDECK_VERSION } from '../version';

export const BACKUP_SCHEMA_VERSION = 1;

export interface BackupTrackEntry {
  id: string;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  duration: number;
  year: number | null;
  trackNumber: number | null;
  format: AudioFormat;
  originalFilename: string;
  fileSize: number;
  playCount: number;
  lastPlayedAt: number | null;
  isFavorite: 0 | 1;
  sha256?: string;
}

export interface BackupPlaylistEntry {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  /** Ordered track UUIDs present when exported */
  trackIds: string[];
  /** Previously preserved missing tracks carried forward losslessly */
  missingTracks?: MissingPlaylistTrack[];
}

export interface BackupSafeSettings {
  theme: ThemeId;
  repeatMode: RepeatMode;
  shuffleEnabled: boolean;
  volume: number;
  muted: boolean;
  sortBy: TrackSortField;
  sortOrder: SortDirection;
}

export interface WavdeckMetadataBackup {
  schemaVersion: 1;
  appVersion: string;
  exportedAt: string;
  backupType: 'metadata_only';
  tracks: BackupTrackEntry[];
  playlists: BackupPlaylistEntry[];
  trackExtras: Record<string, TrackExtras>;
  replayStats: StoredReplayStats;
  recentTrackPlays: Record<string, number>;
  settings: BackupSafeSettings;
}

const VALID_FORMATS = new Set<string>(['mp3', 'm4a', 'wav', 'flac']);
const VALID_REPEATS = new Set<string>(['off', 'all', 'one']);
const VALID_SORTS = new Set<string>([
  'title',
  'artist',
  'album',
  'importedAt',
  'lastPlayedAt',
  'playCount',
  'duration',
]);
const VALID_ORDERS = new Set<string>(['asc', 'desc']);
const VALID_MOODS = new Set<string>(MOOD_TAGS);

const FORBIDDEN_KEY_RE =
  /(serverurl|sync\.?token|synctoken|password|secret|authorization|bearer|credential|tailscale|api[_-]?key)/i;
const FORBIDDEN_VALUE_RE =
  /(https?:\/\/[^\s]*?(localhost|127\.0\.0\.1|\.ts\.net)|wavdeck\.sync\.|bearer\s+[a-z0-9._-]+)/i;

/**
 * Recursive privacy audit helper verifying zero private sync URLs, localhost/Tailscale IPs,
 * credentials, or tokens leaked anywhere inside a backup object (including nested values).
 */
export function findForbiddenBackupSecrets(value: unknown, path = '$'): string[] {
  const hits: string[] = [];
  if (typeof value === 'string') {
    if (FORBIDDEN_VALUE_RE.test(value)) {
      hits.push(`${path}: forbidden value`);
    }
    return hits;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      hits.push(...findForbiddenBackupSecrets(item, `${path}[${idx}]`));
    });
    return hits;
  }
  if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEY_RE.test(key)) {
        hits.push(`${path}.${key}: forbidden key`);
      }
      hits.push(...findForbiddenBackupSecrets(val, `${path}.${key}`));
    }
  }
  return hits;
}

function sanitizeTrackExtras(entry: unknown): TrackExtras | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const raw = entry as Record<string, unknown>;
  const out: TrackExtras = {};
  if (
    typeof raw.dropTimeSec === 'number' &&
    Number.isFinite(raw.dropTimeSec) &&
    raw.dropTimeSec >= 0
  ) {
    out.dropTimeSec = raw.dropTimeSec;
  }
  if (Array.isArray(raw.moods)) {
    const cleanMoods = Array.from(
      new Set(raw.moods.filter((m): m is MoodTag => typeof m === 'string' && VALID_MOODS.has(m))),
    );
    if (cleanMoods.length > 0) out.moods = cleanMoods;
  }
  if (typeof raw.lyrics === 'string' && raw.lyrics.trim()) {
    out.lyrics = raw.lyrics.trim();
  }
  return Object.keys(out).length > 0 ? out : null;
}

function normalizeMatchText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Builds a strict allowlist metadata-only JSON backup (`schemaVersion: 1`).
 * NEVER includes audio Blobs, artwork Blobs, demo tracks, sync URLs, tokens, or private config.
 */
export async function buildMetadataBackup(
  database: NoxDatabase = db,
): Promise<WavdeckMetadataBackup> {
  const [allTracks, allPlaylists, dbSettings] = await Promise.all([
    getAllTracks(database),
    getAllPlaylists(database),
    loadSettings(database),
  ]);

  const personalTracks = allTracks.filter((t) => !isDemoTrack(t));
  const personalIds = new Set(personalTracks.map((t) => t.id));

  const tracks: BackupTrackEntry[] = personalTracks.map((t) => ({
    id: t.id,
    title: t.title,
    artist: t.artist,
    album: t.album,
    albumArtist: t.albumArtist,
    genre: t.genre,
    duration: t.duration,
    year: t.year,
    trackNumber: t.trackNumber,
    format: t.format,
    originalFilename: t.originalFilename,
    fileSize: t.fileSize,
    playCount: t.playCount,
    lastPlayedAt: t.lastPlayedAt,
    isFavorite: t.isFavorite === 1 ? 1 : 0,
    ...(typeof t.sha256 === 'string' && t.sha256.length > 0 ? { sha256: t.sha256 } : {}),
  }));

  const playlists: BackupPlaylistEntry[] = [];
  for (const p of allPlaylists) {
    const entries = await getPlaylistTracks(p.id, database);
    const trackIds = entries.filter((t) => personalIds.has(t.id)).map((t) => t.id);
    const safeMissing = Array.isArray(p.missingTracks)
      ? p.missingTracks.map((m) => ({
          originalTrackId: m.originalTrackId,
          position: m.position,
          ...(m.sha256 ? { sha256: m.sha256 } : {}),
          title: m.title,
          artist: m.artist,
          ...(m.album ? { album: m.album } : {}),
          ...(typeof m.duration === 'number' ? { duration: m.duration } : {}),
          ...(typeof m.dropTimeSec === 'number' ? { dropTimeSec: m.dropTimeSec } : {}),
          ...(Array.isArray(m.moods) ? { moods: m.moods.filter((x) => VALID_MOODS.has(x)) } : {}),
          ...(m.lyrics ? { lyrics: m.lyrics } : {}),
        }))
      : [];

    playlists.push({
      id: p.id,
      name: p.name,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      trackIds,
      ...(safeMissing.length > 0 ? { missingTracks: safeMissing } : {}),
    });
  }

  // Strictly allowlist trackExtras for personal tracks only
  const rawExtras = getAllTrackExtras();
  const trackExtras: Record<string, TrackExtras> = {};
  for (const id of personalIds) {
    const cleaned = sanitizeTrackExtras(rawExtras[id]);
    if (cleaned) trackExtras[id] = cleaned;
  }

  // Strictly allowlist replayStats & recentTrackPlays for personal tracks only
  const storedStats = readStoredStats();
  const rawRecent = getRecentTrackPlayMap();
  const recentTrackPlays: Record<string, number> = {};
  for (const [id, ts] of Object.entries(rawRecent)) {
    if (personalIds.has(id) && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
      recentTrackPlays[id] = ts;
    }
  }

  // Strictly allowlist safe UI/playback preferences (NEVER copy localStorage wholesale)
  const themeFromLocal = (() => {
    try {
      return typeof localStorage !== 'undefined'
        ? localStorage.getItem('wavdeck.theme')
        : null;
    } catch {
      return null;
    }
  })();

  const settings: BackupSafeSettings = {
    theme: normalizeThemeId(themeFromLocal ?? dbSettings.theme),
    repeatMode: VALID_REPEATS.has(dbSettings.repeatMode) ? dbSettings.repeatMode : 'off',
    shuffleEnabled: Boolean(dbSettings.shuffleEnabled),
    volume: Number.isFinite(dbSettings.volume) ? Math.min(1, Math.max(0, dbSettings.volume)) : 1,
    muted: Boolean(dbSettings.muted),
    sortBy: VALID_SORTS.has(dbSettings.sortBy) ? dbSettings.sortBy : 'importedAt',
    sortOrder: VALID_ORDERS.has(dbSettings.sortOrder) ? dbSettings.sortOrder : 'desc',
  };

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: WAVDECK_VERSION,
    exportedAt: new Date().toISOString(),
    backupType: 'metadata_only',
    tracks,
    playlists,
    trackExtras,
    replayStats: {
      totalSeconds: storedStats.totalSeconds,
      sessionsCount: storedStats.sessionsCount,
      lastUpdatedAt: storedStats.lastUpdatedAt,
    },
    recentTrackPlays,
    settings,
  };
}

export type BackupParseResult =
  | { ok: true; backup: WavdeckMetadataBackup }
  | { ok: false; error: string };

/**
 * Strictly parses and validates a JSON backup envelope.
 * Rejects malformed JSON, unsupported `schemaVersion`, and invalid shapes cleanly.
 */
export function parseAndValidateBackup(rawJson: string): BackupParseResult {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    return { ok: false, error: 'Backup file is empty.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Invalid JSON backup file (could not parse).' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Backup root must be a JSON object.' };
  }

  const root = parsed as Record<string, unknown>;
  if (root.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported backup schemaVersion (${String(root.schemaVersion)}). Expected schemaVersion ${BACKUP_SCHEMA_VERSION}.`,
    };
  }

  if (!Array.isArray(root.tracks)) {
    return { ok: false, error: 'Backup is missing a valid "tracks" array.' };
  }
  if (!Array.isArray(root.playlists)) {
    return { ok: false, error: 'Backup is missing a valid "playlists" array.' };
  }

  const tracks: BackupTrackEntry[] = [];
  for (const item of root.tracks) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Backup contains an invalid track entry.' };
    }
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id.trim() || typeof r.title !== 'string') {
      return { ok: false, error: 'Each backup track must include string "id" and "title".' };
    }
    const fmt = typeof r.format === 'string' && VALID_FORMATS.has(r.format)
      ? (r.format as AudioFormat)
      : 'm4a';
    tracks.push({
      id: r.id,
      title: r.title,
      artist: typeof r.artist === 'string' ? r.artist : 'Unknown Artist',
      album: typeof r.album === 'string' ? r.album : 'Unknown Album',
      albumArtist: typeof r.albumArtist === 'string' ? r.albumArtist : (typeof r.artist === 'string' ? r.artist : 'Unknown Artist'),
      genre: typeof r.genre === 'string' ? r.genre : 'Unknown Genre',
      duration: typeof r.duration === 'number' && Number.isFinite(r.duration) ? Math.max(0, r.duration) : 0,
      year: typeof r.year === 'number' && Number.isFinite(r.year) ? r.year : null,
      trackNumber: typeof r.trackNumber === 'number' && Number.isFinite(r.trackNumber) ? r.trackNumber : null,
      format: fmt,
      originalFilename: typeof r.originalFilename === 'string' ? r.originalFilename : `${r.title}.${fmt}`,
      fileSize: typeof r.fileSize === 'number' && Number.isFinite(r.fileSize) ? Math.max(0, r.fileSize) : 0,
      playCount: typeof r.playCount === 'number' && Number.isFinite(r.playCount) ? Math.max(0, Math.floor(r.playCount)) : 0,
      lastPlayedAt: typeof r.lastPlayedAt === 'number' && Number.isFinite(r.lastPlayedAt) ? r.lastPlayedAt : null,
      isFavorite: r.isFavorite === 1 ? 1 : 0,
      ...(typeof r.sha256 === 'string' && r.sha256.trim() ? { sha256: r.sha256.trim().toLowerCase() } : {}),
    });
  }

  const playlists: BackupPlaylistEntry[] = [];
  for (const item of root.playlists) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: 'Backup contains an invalid playlist entry.' };
    }
    const r = item as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id.trim() || typeof r.name !== 'string' || !Array.isArray(r.trackIds)) {
      return { ok: false, error: 'Each backup playlist must include "id", "name", and "trackIds".' };
    }
    const missingTracks: MissingPlaylistTrack[] = [];
    if (Array.isArray(r.missingTracks)) {
      for (const m of r.missingTracks) {
        if (!m || typeof m !== 'object') continue;
        const mr = m as Record<string, unknown>;
        if (typeof mr.originalTrackId === 'string' && typeof mr.title === 'string') {
          missingTracks.push({
            originalTrackId: mr.originalTrackId,
            position: typeof mr.position === 'number' && Number.isFinite(mr.position) ? mr.position : 0,
            ...(typeof mr.sha256 === 'string' && mr.sha256.trim() ? { sha256: mr.sha256.trim().toLowerCase() } : {}),
            title: mr.title,
            artist: typeof mr.artist === 'string' ? mr.artist : 'Unknown Artist',
            ...(typeof mr.album === 'string' ? { album: mr.album } : {}),
            ...(typeof mr.duration === 'number' ? { duration: mr.duration } : {}),
            ...(typeof mr.dropTimeSec === 'number' ? { dropTimeSec: mr.dropTimeSec } : {}),
            ...(Array.isArray(mr.moods) ? { moods: mr.moods.filter((x): x is string => typeof x === 'string' && VALID_MOODS.has(x)) } : {}),
            ...(typeof mr.lyrics === 'string' ? { lyrics: mr.lyrics } : {}),
          });
        }
      }
    }
    playlists.push({
      id: r.id,
      name: r.name,
      createdAt: typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) ? r.createdAt : Date.now(),
      updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : Date.now(),
      trackIds: r.trackIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0),
      ...(missingTracks.length > 0 ? { missingTracks } : {}),
    });
  }

  const trackExtras: Record<string, TrackExtras> = {};
  if (root.trackExtras && typeof root.trackExtras === 'object' && !Array.isArray(root.trackExtras)) {
    for (const [id, entry] of Object.entries(root.trackExtras as Record<string, unknown>)) {
      const cleaned = sanitizeTrackExtras(entry);
      if (cleaned) trackExtras[id] = cleaned;
    }
  }

  const rawStats = (root.replayStats ?? {}) as Record<string, unknown>;
  const replayStats: StoredReplayStats = {
    totalSeconds:
      typeof rawStats.totalSeconds === 'number' && Number.isFinite(rawStats.totalSeconds)
        ? Math.max(0, rawStats.totalSeconds)
        : 0,
    sessionsCount:
      typeof rawStats.sessionsCount === 'number' && Number.isFinite(rawStats.sessionsCount)
        ? Math.max(0, Math.floor(rawStats.sessionsCount))
        : 0,
    lastUpdatedAt:
      typeof rawStats.lastUpdatedAt === 'number' && Number.isFinite(rawStats.lastUpdatedAt)
        ? rawStats.lastUpdatedAt
        : Date.now(),
  };

  const recentTrackPlays: Record<string, number> = {};
  if (root.recentTrackPlays && typeof root.recentTrackPlays === 'object' && !Array.isArray(root.recentTrackPlays)) {
    for (const [id, ts] of Object.entries(root.recentTrackPlays as Record<string, unknown>)) {
      if (id && typeof ts === 'number' && Number.isFinite(ts) && ts > 0) {
        recentTrackPlays[id] = ts;
      }
    }
  }

  const rawSet = (root.settings ?? {}) as Record<string, unknown>;
  const settings: BackupSafeSettings = {
    theme: normalizeThemeId(typeof rawSet.theme === 'string' ? rawSet.theme : 'spotify'),
    repeatMode: typeof rawSet.repeatMode === 'string' && VALID_REPEATS.has(rawSet.repeatMode)
      ? (rawSet.repeatMode as RepeatMode)
      : 'off',
    shuffleEnabled: Boolean(rawSet.shuffleEnabled),
    volume: typeof rawSet.volume === 'number' && Number.isFinite(rawSet.volume)
      ? Math.min(1, Math.max(0, rawSet.volume))
      : 1,
    muted: Boolean(rawSet.muted),
    sortBy: typeof rawSet.sortBy === 'string' && VALID_SORTS.has(rawSet.sortBy)
      ? (rawSet.sortBy as TrackSortField)
      : 'importedAt',
    sortOrder: typeof rawSet.sortOrder === 'string' && VALID_ORDERS.has(rawSet.sortOrder)
      ? (rawSet.sortOrder as SortDirection)
      : 'desc',
  };

  return {
    ok: true,
    backup: {
      schemaVersion: BACKUP_SCHEMA_VERSION,
      appVersion: typeof root.appVersion === 'string' ? root.appVersion : WAVDECK_VERSION,
      exportedAt: typeof root.exportedAt === 'string' ? root.exportedAt : new Date().toISOString(),
      backupType: 'metadata_only',
      tracks,
      playlists,
      trackExtras,
      replayStats,
      recentTrackPlays,
      settings,
    },
  };
}

export type RestoreMatchKind = 'exact_sha256' | 'uuid_match' | 'manual_candidate' | 'missing_audio';

export interface RestoreMatchItem {
  backupTrack: BackupTrackEntry;
  kind: RestoreMatchKind;
  matchedLocalTrack?: Track;
}

export interface RestorePreviewSummary {
  exactShaMatches: RestoreMatchItem[];
  uuidMatches: RestoreMatchItem[];
  manualCandidates: RestoreMatchItem[];
  missingAudio: RestoreMatchItem[];
  playlistCount: number;
  lyricsCount: number;
  moodCount: number;
  bookmarkCount: number;
}

/**
 * Computes safe identity matching & preview before making ANY changes to IndexedDB.
 * Order: exact SHA-256 -> stable UUID (non-conflicting hash) -> manual candidate (Title+Artist) -> missing audio.
 */
export async function buildRestorePreview(
  backup: WavdeckMetadataBackup,
  database: NoxDatabase = db,
): Promise<RestorePreviewSummary> {
  const localTracks = (await getAllTracks(database)).filter((t) => !isDemoTrack(t));
  const localBySha = new Map<string, Track>();
  const localById = new Map<string, Track>();
  const localByTitleArtist = new Map<string, Track>();

  for (const lt of localTracks) {
    localById.set(lt.id, lt);
    if (typeof lt.sha256 === 'string' && lt.sha256.trim()) {
      localBySha.set(lt.sha256.trim().toLowerCase(), lt);
    }
    const taKey = `${normalizeMatchText(lt.title)}::${normalizeMatchText(lt.artist)}`;
    if (!localByTitleArtist.has(taKey)) {
      localByTitleArtist.set(taKey, lt);
    }
  }

  const exactShaMatches: RestoreMatchItem[] = [];
  const uuidMatches: RestoreMatchItem[] = [];
  const manualCandidates: RestoreMatchItem[] = [];
  const missingAudio: RestoreMatchItem[] = [];

  for (const bt of backup.tracks) {
    const bSha = bt.sha256?.trim().toLowerCase();
    if (bSha && localBySha.has(bSha)) {
      exactShaMatches.push({
        backupTrack: bt,
        kind: 'exact_sha256',
        matchedLocalTrack: localBySha.get(bSha)!,
      });
      continue;
    }

    const byId = localById.get(bt.id);
    if (byId) {
      const lSha = byId.sha256?.trim().toLowerCase();
      // Guard: if BOTH have sha256 and they differ, never silently auto-attach
      if (!bSha || !lSha || bSha === lSha) {
        uuidMatches.push({
          backupTrack: bt,
          kind: 'uuid_match',
          matchedLocalTrack: byId,
        });
        continue;
      }
    }

    const taKey = `${normalizeMatchText(bt.title)}::${normalizeMatchText(bt.artist)}`;
    const byTa = localByTitleArtist.get(taKey);
    if (byTa) {
      manualCandidates.push({
        backupTrack: bt,
        kind: 'manual_candidate',
        matchedLocalTrack: byTa,
      });
      continue;
    }

    missingAudio.push({
      backupTrack: bt,
      kind: 'missing_audio',
    });
  }

  let lyricsCount = 0;
  let moodCount = 0;
  let bookmarkCount = 0;
  for (const ex of Object.values(backup.trackExtras)) {
    if (ex.lyrics && ex.lyrics.trim()) lyricsCount++;
    if (Array.isArray(ex.moods) && ex.moods.length > 0) moodCount++;
    if (typeof ex.dropTimeSec === 'number') bookmarkCount++;
  }

  return {
    exactShaMatches,
    uuidMatches,
    manualCandidates,
    missingAudio,
    playlistCount: backup.playlists.length,
    lyricsCount,
    moodCount,
    bookmarkCount,
  };
}

export interface RestoreApplyResult {
  matchedTracksUpdated: number;
  playlistsRestored: number;
  missingPlaylistEntriesPreserved: number;
  remappedTrackCount: number;
}

/**
 * Safely & idempotently applies a validated metadata backup without ever wiping
 * existing `audioFiles` Blobs or creating ghost/unplayable `tracks` rows.
 * Remaps playlists, `trackExtras`, and replay stats whenever backup UUID != local UUID.
 */
export async function applyMetadataRestore(
  backup: WavdeckMetadataBackup,
  preview: RestorePreviewSummary,
  confirmedCandidateBackupIds: ReadonlySet<string>,
  database: NoxDatabase = db,
  options?: { applyGlobalThemeToDom?: boolean },
): Promise<RestoreApplyResult> {
  const idRemap = new Map<string, string>();
  const matchedEntries: { backupTrack: BackupTrackEntry; localTrack: Track }[] = [];

  for (const item of [...preview.exactShaMatches, ...preview.uuidMatches]) {
    if (!item.matchedLocalTrack) continue;
    idRemap.set(item.backupTrack.id, item.matchedLocalTrack.id);
    matchedEntries.push({ backupTrack: item.backupTrack, localTrack: item.matchedLocalTrack });
  }

  for (const item of preview.manualCandidates) {
    if (!item.matchedLocalTrack) continue;
    if (!confirmedCandidateBackupIds.has(item.backupTrack.id)) continue;
    idRemap.set(item.backupTrack.id, item.matchedLocalTrack.id);
    matchedEntries.push({ backupTrack: item.backupTrack, localTrack: item.matchedLocalTrack });
  }

  const backupTrackById = new Map<string, BackupTrackEntry>();
  for (const bt of backup.tracks) backupTrackById.set(bt.id, bt);

  const remappedTrackCount = matchedEntries.filter(
    (e) => e.backupTrack.id !== e.localTrack.id,
  ).length;

  let playlistsRestored = 0;
  let missingPlaylistEntriesPreserved = 0;

  await database.transaction(
    'rw',
    database.tracks,
    database.playlists,
    database.playlistTracks,
    async () => {
      // 1. Update matched local track metadata idempotently (never touch audioFiles/artwork!)
      for (const { backupTrack, localTrack } of matchedEntries) {
        const fresh = await database.tracks.get(localTrack.id);
        if (!fresh) continue;
        await database.tracks.update(localTrack.id, {
          playCount: Math.max(fresh.playCount || 0, backupTrack.playCount || 0),
          lastPlayedAt:
            Math.max(fresh.lastPlayedAt ?? 0, backupTrack.lastPlayedAt ?? 0) || null,
          isFavorite: fresh.isFavorite === 1 || backupTrack.isFavorite === 1 ? 1 : 0,
        });
      }

      // 2. Restore playlists idempotently; preserve unmatched tracks in `playlist.missingTracks`
      for (const bp of backup.playlists) {
        const existingPl = await database.playlists.get(bp.id);
        const existingMembers = await database.playlistTracks
          .where('playlistId')
          .equals(bp.id)
          .sortBy('position');
        const existingMemberIds = new Set(existingMembers.map((m) => m.trackId));
        let nextPos =
          existingMembers.length === 0
            ? 0
            : Math.max(...existingMembers.map((m) => m.position)) + 1;

        const missingMap = new Map<string, MissingPlaylistTrack>();
        for (const m of existingPl?.missingTracks ?? []) {
          missingMap.set(m.originalTrackId, m);
        }
        for (const m of bp.missingTracks ?? []) {
          missingMap.set(m.originalTrackId, m);
        }

        const additions: PlaylistTrack[] = [];
        for (let pos = 0; pos < bp.trackIds.length; pos++) {
          const origId = bp.trackIds[pos]!;
          const mappedLocalId = idRemap.get(origId);
          if (mappedLocalId) {
            // Track matched locally: add deterministic membership if absent
            missingMap.delete(origId);
            if (!existingMemberIds.has(mappedLocalId)) {
              existingMemberIds.add(mappedLocalId);
              additions.push({
                id: playlistTrackKey(bp.id, mappedLocalId),
                playlistId: bp.id,
                trackId: mappedLocalId,
                position: nextPos++,
                addedAt: bp.updatedAt || Date.now(),
              });
            }
          } else {
            // Missing locally: preserve full metadata without ghost tracks / fake audio Blobs!
            const bt = backupTrackById.get(origId);
            const ex = backup.trackExtras[origId];
            if (bt) {
              missingMap.set(origId, {
                originalTrackId: origId,
                position: pos,
                ...(bt.sha256 ? { sha256: bt.sha256 } : {}),
                title: bt.title,
                artist: bt.artist,
                album: bt.album,
                duration: bt.duration,
                ...(typeof ex?.dropTimeSec === 'number' ? { dropTimeSec: ex.dropTimeSec } : {}),
                ...(Array.isArray(ex?.moods) && ex.moods.length > 0 ? { moods: [...ex.moods] } : {}),
                ...(ex?.lyrics ? { lyrics: ex.lyrics } : {}),
              });
            }
          }
        }

        const missingTracks = Array.from(missingMap.values()).sort(
          (a, b) => a.position - b.position,
        );
        missingPlaylistEntriesPreserved += missingTracks.length;

        await database.playlists.put({
          id: bp.id,
          name: bp.name,
          coverArtworkId: existingPl?.coverArtworkId ?? null,
          createdAt: existingPl?.createdAt ?? bp.createdAt,
          updatedAt: Math.max(existingPl?.updatedAt ?? 0, bp.updatedAt),
          ...(missingTracks.length > 0 ? { missingTracks } : {}),
        });

        if (additions.length > 0) {
          await database.playlistTracks.bulkPut(additions);
        }
        playlistsRestored++;
      }
    },
  );

  // 3. Remap & idempotently merge trackExtras for matched tracks ONLY
  const remappedExtras: Record<string, TrackExtras> = {};
  for (const [origId, ex] of Object.entries(backup.trackExtras)) {
    const targetId = idRemap.get(origId);
    if (!targetId) continue;
    remappedExtras[targetId] = ex;
  }
  mergeTrackExtrasMap(remappedExtras);

  // 4. Remap & idempotently merge replayStats & recentTrackPlays (`Math.max`)
  const remappedRecentPlays: Record<string, number> = {};
  for (const [origId, ts] of Object.entries(backup.recentTrackPlays)) {
    const targetId = idRemap.get(origId);
    if (!targetId) continue;
    remappedRecentPlays[targetId] = Math.max(remappedRecentPlays[targetId] ?? 0, ts);
  }
  mergeReplayStatsFromBackup(backup.replayStats, remappedRecentPlays);

  // 5. Restore safe allowlisted UI settings normalized via normalizeThemeId()
  const safeTheme = normalizeThemeId(backup.settings.theme);
  await Promise.all([
    saveSetting('theme', safeTheme, database),
    saveSetting('repeatMode', backup.settings.repeatMode as AppSettings['repeatMode'], database),
    saveSetting('shuffleEnabled', backup.settings.shuffleEnabled, database),
    saveSetting('volume', backup.settings.volume, database),
    saveSetting('muted', backup.settings.muted, database),
    saveSetting('sortBy', backup.settings.sortBy, database),
    saveSetting('sortOrder', backup.settings.sortOrder, database),
  ]);

  if (options?.applyGlobalThemeToDom !== false) {
    applyTheme(safeTheme);
  }

  return {
    matchedTracksUpdated: matchedEntries.length,
    playlistsRestored,
    missingPlaylistEntriesPreserved,
    remappedTrackCount,
  };
}

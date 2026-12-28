import Dexie, { type Table } from 'dexie';
import type {
  ArtworkRecord,
  AudioFileRecord,
  ImportJob,
  PlayerStateRecord,
  Playlist,
  PlaylistTrack,
  SettingRecord,
  Track,
} from '../types/domain';

export const NOX_DB_NAME = 'nox-music-db';

/**
 * NOX IndexedDB database powered by Dexie.
 *
 * CRITICAL DESIGN RULES:
 * 1. Audio Blobs live exclusively in `audioFiles` (never in `tracks`) so
 *    listing or searching 1,000+ songs never loads gigabytes into RAM.
 * 2. Artwork thumbnails & custom playlist covers live in `artwork`.
 * 3. Schema migrations are strictly additive and NEVER delete user music.
 */
export class NoxDatabase extends Dexie {
  tracks!: Table<Track, string>;
  audioFiles!: Table<AudioFileRecord, string>;
  artwork!: Table<ArtworkRecord, string>;
  playlists!: Table<Playlist, string>;
  playlistTracks!: Table<PlaylistTrack, string>;
  settings!: Table<SettingRecord, string>;
  playerState!: Table<PlayerStateRecord, 'current' | 'previous'>;
  importJobs!: Table<ImportJob, string>;

  constructor(name: string = NOX_DB_NAME) {
    super(name);

    this.version(1).stores({
      tracks:
        'id, title, artist, album, albumArtist, genre, importedAt, lastPlayedAt, playCount, isFavorite, fingerprint, [album+trackNumber]',
      audioFiles: 'trackId',
      artwork: 'id',
      playlists: 'id, name, createdAt, updatedAt',
      playlistTracks: 'id, playlistId, trackId, [playlistId+position], [playlistId+trackId]',
      settings: 'key',
      playerState: 'id',
      importJobs: 'id, status, startedAt, updatedAt',
    });

    // Additive v2 migration: adds non-unique `sha256` index for Tailscale sync.
    // Preserves all existing v1 tracks, audio Blobs, artwork, playlists, and settings.
    this.version(2).stores({
      tracks:
        'id, title, artist, album, albumArtist, genre, importedAt, lastPlayedAt, playCount, isFavorite, fingerprint, sha256, [album+trackNumber]',
      audioFiles: 'trackId',
      artwork: 'id',
      playlists: 'id, name, createdAt, updatedAt',
      playlistTracks: 'id, playlistId, trackId, [playlistId+position], [playlistId+trackId]',
      settings: 'key',
      playerState: 'id',
      importJobs: 'id, status, startedAt, updatedAt',
    });
  }
}

export const db = new NoxDatabase();

/**
 * Guard against multi-tab versionchange deadlocks during future app upgrades.
 * Does NOT delete data or abruptly kill playback unless another tab upgrades.
 */
export function attachDatabaseSafetyListeners(
  database: NoxDatabase = db,
  onVersionChange?: () => void,
): () => void {
  const handleVersionChange = () => {
    onVersionChange?.();
  };
  database.on('versionchange', handleVersionChange);
  return () => {
    database.on('versionchange').unsubscribe(handleVersionChange);
  };
}

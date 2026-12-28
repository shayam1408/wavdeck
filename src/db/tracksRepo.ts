import { db, type NoxDatabase } from './database';
import type {
  ArtworkRecord,
  AudioFileRecord,
  LibraryIntegrityReport,
  Track,
} from '../types/domain';
import { playlistTrackKey } from '../utils/ids';
import { isDemoTrack } from '../core/library/demoLibrary';
import { deleteTrackExtrasForIds } from '../core/library/trackExtras';

/**
 * Metadata-only track listing. NEVER touches `audioFiles` Blobs.
 */
export async function getAllTracks(database: NoxDatabase = db): Promise<Track[]> {
  return database.tracks.toArray();
}

export async function getTrackById(
  trackId: string,
  database: NoxDatabase = db,
): Promise<Track | undefined> {
  return database.tracks.get(trackId);
}

export async function getTracksByIds(
  trackIds: string[],
  database: NoxDatabase = db,
): Promise<Track[]> {
  if (trackIds.length === 0) return [];
  const results = await database.tracks.bulkGet(trackIds);
  return results.filter((t): t is Track => t !== undefined);
}

export async function getAudioBlob(
  trackId: string,
  database: NoxDatabase = db,
): Promise<AudioFileRecord | undefined> {
  return database.audioFiles.get(trackId);
}

export async function getArtworkRecord(
  artworkId: string,
  database: NoxDatabase = db,
): Promise<ArtworkRecord | undefined> {
  return database.artwork.get(artworkId);
}

export async function hasTrackFingerprint(
  fingerprint: string,
  database: NoxDatabase = db,
): Promise<Track | undefined> {
  return database.tracks.where('fingerprint').equals(fingerprint).first();
}

export async function getTrackBySha256(
  sha256: string,
  database: NoxDatabase = db,
): Promise<Track | undefined> {
  return database.tracks.where('sha256').equals(sha256).first();
}

export async function saveTrackSha256(
  trackId: string,
  sha256: string,
  database: NoxDatabase = db,
): Promise<void> {
  await database.tracks.update(trackId, { sha256 });
}

/**
 * Atomically commit a single track + audio Blob + optional thumbnail artwork.
 * If any write fails (e.g. QuotaExceededError), the entire track rolls back and
 * previously imported tracks remain completely untouched.
 */
export async function commitImportedTrack(
  track: Track,
  audioRecord: AudioFileRecord,
  artworkRecord?: ArtworkRecord | null,
  database: NoxDatabase = db,
): Promise<void> {
  await database.transaction(
    'rw',
    database.tracks,
    database.audioFiles,
    database.artwork,
    async () => {
      await database.tracks.put(track);
      await database.audioFiles.put(audioRecord);
      if (artworkRecord) {
        await database.artwork.put(artworkRecord);
      }
    },
  );
}

export async function toggleTrackFavorite(
  trackId: string,
  database: NoxDatabase = db,
): Promise<0 | 1 | null> {
  return database.transaction('rw', database.tracks, async () => {
    const existing = await database.tracks.get(trackId);
    if (!existing) return null;
    const next: 0 | 1 = existing.isFavorite === 1 ? 0 : 1;
    await database.tracks.update(trackId, { isFavorite: next });
    return next;
  });
}

export async function recordTrackPlay(
  trackId: string,
  playedAt: number = Date.now(),
  database: NoxDatabase = db,
): Promise<void> {
  await database.transaction('rw', database.tracks, async () => {
    const existing = await database.tracks.get(trackId);
    if (!existing) return;
    await database.tracks.update(trackId, {
      playCount: existing.playCount + 1,
      lastPlayedAt: playedAt,
    });
  });
}

export async function updateTrackMetadata(
  trackId: string,
  patch: Partial<Pick<Track, 'title' | 'artist' | 'album' | 'albumArtist' | 'genre' | 'year' | 'trackNumber'>>,
  database: NoxDatabase = db,
): Promise<void> {
  await database.tracks.update(trackId, patch);
}

/**
 * Deletes a track, its audio Blob, its artwork, and any playlist memberships.
 * Re-normalizes affected playlist positions to remain contiguous.
 */
export async function deleteTrack(
  trackId: string,
  database: NoxDatabase = db,
): Promise<void> {
  await database.transaction(
    'rw',
    database.tracks,
    database.audioFiles,
    database.artwork,
    database.playlistTracks,
    async () => {
      const track = await database.tracks.get(trackId);
      const memberships = await database.playlistTracks
        .where('trackId')
        .equals(trackId)
        .toArray();
      const affectedPlaylistIds = new Set(memberships.map((m) => m.playlistId));

      await database.tracks.delete(trackId);
      await database.audioFiles.delete(trackId);
      if (track?.artworkId) {
        await database.artwork.delete(track.artworkId);
      } else {
        await database.artwork.delete(trackId);
      }

      if (memberships.length > 0) {
        await database.playlistTracks.bulkDelete(
          memberships.map((m) => playlistTrackKey(m.playlistId, m.trackId)),
        );
      }

      for (const playlistId of affectedPlaylistIds) {
        const remaining = await database.playlistTracks
          .where('playlistId')
          .equals(playlistId)
          .sortBy('position');
        const updates = remaining
          .map((item, idx) => (item.position !== idx ? { ...item, position: idx } : null))
          .filter((item): item is NonNullable<typeof item> => item !== null);
        if (updates.length > 0) {
          await database.playlistTracks.bulkPut(updates);
        }
      }
    },
  );
}

/**
 * Deletes multiple tracks atomically along with their audio Blobs, artwork,
 * and playlist memberships. Re-normalizes affected playlist positions.
 */
export async function deleteTracksByIds(
  trackIds: string[],
  database: NoxDatabase = db,
): Promise<number> {
  const uniqueIds = Array.from(new Set(trackIds));
  if (uniqueIds.length === 0) return 0;

  return database.transaction(
    'rw',
    database.tracks,
    database.audioFiles,
    database.artwork,
    database.playlistTracks,
    async () => {
      const affectedPlaylistIds = new Set<string>();
      const artworkIdsToDelete: string[] = [];
      const membershipsToDelete: string[] = [];

      for (const trackId of uniqueIds) {
        const track = await database.tracks.get(trackId);
        const memberships = await database.playlistTracks
          .where('trackId')
          .equals(trackId)
          .toArray();
        for (const m of memberships) {
          affectedPlaylistIds.add(m.playlistId);
          membershipsToDelete.push(playlistTrackKey(m.playlistId, m.trackId));
        }
        artworkIdsToDelete.push(track?.artworkId ?? trackId);
      }

      await database.tracks.bulkDelete(uniqueIds);
      await database.audioFiles.bulkDelete(uniqueIds);
      await database.artwork.bulkDelete(artworkIdsToDelete);
      if (membershipsToDelete.length > 0) {
        await database.playlistTracks.bulkDelete(membershipsToDelete);
      }

      for (const playlistId of affectedPlaylistIds) {
        const remaining = await database.playlistTracks
          .where('playlistId')
          .equals(playlistId)
          .sortBy('position');
        const updates = remaining
          .map((item, idx) => (item.position !== idx ? { ...item, position: idx } : null))
          .filter((item): item is NonNullable<typeof item> => item !== null);
        if (updates.length > 0) {
          await database.playlistTracks.bulkPut(updates);
        }
      }

      return uniqueIds.length;
    },
  );
}

/**
 * Deletes ONLY demo/test tracks (matching `isDemo`, `origin === 'demo'`, or legacy
 * synthetic artist names), their audio Blobs, artwork, playlist memberships, and extras.
 * Never touches personal user-imported songs.
 */
export async function deleteDemoTracks(
  database: NoxDatabase = db,
): Promise<string[]> {
  const allTracks = await database.tracks.toArray();
  const ids = allTracks
    .filter((t) => isDemoTrack(t))
    .map((t) => t.id);
  if (ids.length > 0) {
    await deleteTracksByIds(ids, database);
    deleteTrackExtrasForIds(ids);
  }
  return ids;
}

/**
 * Legacy alias preserved for backwards compatibility.
 */
export async function deleteTestTracks(
  database: NoxDatabase = db,
): Promise<string[]> {
  return deleteDemoTracks(database);
}

/**
 * Clears all local tracks, audio Blobs, artwork, playlists, playlist memberships,
 * and saved player sessions. Settings are preserved.
 */
export async function clearEntireLibrary(
  database: NoxDatabase = db,
): Promise<void> {
  await database.transaction(
    'rw',
    [
      database.tracks,
      database.audioFiles,
      database.artwork,
      database.playlists,
      database.playlistTracks,
      database.playerState,
    ],
    async () => {
      await Promise.all([
        database.tracks.clear(),
        database.audioFiles.clear(),
        database.artwork.clear(),
        database.playlists.clear(),
        database.playlistTracks.clear(),
        database.playerState.clear(),
      ]);
    },
  );
}

/**
 * Counts only tracks that have BOTH metadata and a committed audio Blob key.
 * Uses primaryKeys() so NO Blob bytes are ever read into memory.
 */
export async function getCommittedLibraryStats(
  database: NoxDatabase = db,
): Promise<{ committedTrackCount: number; committedAudioBytes: number }> {
  const [tracks, audioKeys] = await Promise.all([
    database.tracks.toArray(),
    database.audioFiles.toCollection().primaryKeys(),
  ]);
  const audioKeySet = new Set(audioKeys);
  let committedTrackCount = 0;
  let committedAudioBytes = 0;
  for (const track of tracks) {
    if (audioKeySet.has(track.id)) {
      committedTrackCount++;
      committedAudioBytes += track.fileSize;
    }
  }
  return { committedTrackCount, committedAudioBytes };
}

/**
 * Full key-level integrity scan without reading any Blob payloads into RAM.
 */
export async function verifyLibraryIntegrity(
  database: NoxDatabase = db,
): Promise<LibraryIntegrityReport> {
  const [trackKeys, audioKeys] = await Promise.all([
    database.tracks.toCollection().primaryKeys(),
    database.audioFiles.toCollection().primaryKeys(),
  ]);

  const trackKeySet = new Set(trackKeys);
  const audioKeySet = new Set(audioKeys);

  const missingAudioTrackIds: string[] = [];
  let verifiedTracks = 0;
  for (const id of trackKeys) {
    if (audioKeySet.has(id)) {
      verifiedTracks++;
    } else {
      missingAudioTrackIds.push(id);
    }
  }

  const orphanAudioTrackIds: string[] = [];
  for (const id of audioKeys) {
    if (!trackKeySet.has(id)) {
      orphanAudioTrackIds.push(id);
    }
  }

  return {
    totalMetadataTracks: trackKeys.length,
    totalAudioBlobs: audioKeys.length,
    verifiedTracks,
    missingAudioTrackIds,
    orphanAudioTrackIds,
    checkedAt: Date.now(),
  };
}

export interface OfflineAudioIntegrityReport {
  totalTracks: number;
  verifiedTracks: number;
  missingBlobIds: string[];
  zeroByteBlobIds: string[];
  mimeSummary: Record<string, number>;
  checkedAt: number;
}

/**
 * Non-destructive offline audit checking every stored track's audio Blob presence,
 * byte size (> 0), and raw MIME type distribution — without reading audio bytes into RAM.
 */
export async function verifyOfflineAudioIntegrity(
  database: NoxDatabase = db,
): Promise<OfflineAudioIntegrityReport> {
  const tracks = await database.tracks.toArray();
  const missingBlobIds: string[] = [];
  const zeroByteBlobIds: string[] = [];
  const mimeSummary: Record<string, number> = {};
  let verifiedTracks = 0;

  for (const track of tracks) {
    const rec = await database.audioFiles.get(track.id);
    if (!rec || !rec.blob) {
      missingBlobIds.push(track.id);
      continue;
    }
    const size = typeof rec.blob.size === 'number' ? rec.blob.size : rec.size;
    if (size <= 0) {
      zeroByteBlobIds.push(track.id);
      continue;
    }
    verifiedTracks++;
    const typeLabel = (rec.blob.type || rec.mimeType || '(empty)').trim() || '(empty)';
    mimeSummary[typeLabel] = (mimeSummary[typeLabel] ?? 0) + 1;
  }

  return {
    totalTracks: tracks.length,
    verifiedTracks,
    missingBlobIds,
    zeroByteBlobIds,
    mimeSummary,
    checkedAt: Date.now(),
  };
}

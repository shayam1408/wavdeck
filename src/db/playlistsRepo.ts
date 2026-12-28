import { db, type NoxDatabase } from './database';
import type { ArtworkRecord, Playlist, PlaylistTrack, Track } from '../types/domain';
import { createId, playlistArtworkKey, playlistTrackKey } from '../utils/ids';

export interface PlaylistSummary extends Playlist {
  trackCount: number;
  totalDuration: number;
}

export async function getAllPlaylists(database: NoxDatabase = db): Promise<Playlist[]> {
  return database.playlists.orderBy('createdAt').reverse().toArray();
}

export async function getAllPlaylistSummaries(
  database: NoxDatabase = db,
): Promise<PlaylistSummary[]> {
  const [playlists, memberships, tracks] = await Promise.all([
    database.playlists.orderBy('createdAt').reverse().toArray(),
    database.playlistTracks.toArray(),
    database.tracks.toArray(),
  ]);

  const durationMap = new Map<string, number>();
  for (const t of tracks) {
    durationMap.set(t.id, t.duration);
  }

  const countMap = new Map<string, number>();
  const totalDurMap = new Map<string, number>();
  for (const m of memberships) {
    if (!durationMap.has(m.trackId)) continue;
    countMap.set(m.playlistId, (countMap.get(m.playlistId) ?? 0) + 1);
    totalDurMap.set(
      m.playlistId,
      (totalDurMap.get(m.playlistId) ?? 0) + (durationMap.get(m.trackId) ?? 0),
    );
  }

  return playlists.map((p) => ({
    ...p,
    trackCount: countMap.get(p.id) ?? 0,
    totalDuration: totalDurMap.get(p.id) ?? 0,
  }));
}

export async function createPlaylist(
  name: string,
  database: NoxDatabase = db,
): Promise<Playlist> {
  const trimmed = name.trim();
  if (!trimmed) {
    throw new Error('Playlist name cannot be empty.');
  }
  const now = Date.now();
  const playlist: Playlist = {
    id: createId(),
    name: trimmed,
    coverArtworkId: null,
    createdAt: now,
    updatedAt: now,
  };
  await database.playlists.add(playlist);
  return playlist;
}

export async function renamePlaylist(
  playlistId: string,
  newName: string,
  database: NoxDatabase = db,
): Promise<void> {
  const trimmed = newName.trim();
  if (!trimmed) {
    throw new Error('Playlist name cannot be empty.');
  }
  await database.playlists.update(playlistId, {
    name: trimmed,
    updatedAt: Date.now(),
  });
}

export async function deletePlaylist(
  playlistId: string,
  database: NoxDatabase = db,
): Promise<void> {
  await database.transaction(
    'rw',
    database.playlists,
    database.playlistTracks,
    database.artwork,
    async () => {
      const playlist = await database.playlists.get(playlistId);
      await database.playlists.delete(playlistId);
      await database.playlistTracks.where('playlistId').equals(playlistId).delete();
      if (playlist?.coverArtworkId) {
        await database.artwork.delete(playlist.coverArtworkId);
      } else {
        await database.artwork.delete(playlistArtworkKey(playlistId));
      }
    },
  );
}

export async function setPlaylistCover(
  playlistId: string,
  artworkBlob: { blob: Blob; mimeType: string; width: number; height: number },
  database: NoxDatabase = db,
): Promise<string> {
  const artworkId = playlistArtworkKey(playlistId);
  const record: ArtworkRecord = {
    id: artworkId,
    blob: artworkBlob.blob,
    mimeType: artworkBlob.mimeType,
    width: artworkBlob.width,
    height: artworkBlob.height,
    byteSize: artworkBlob.blob.size,
  };
  await database.transaction('rw', database.playlists, database.artwork, async () => {
    await database.artwork.put(record);
    await database.playlists.update(playlistId, {
      coverArtworkId: artworkId,
      updatedAt: Date.now(),
    });
  });
  return artworkId;
}

export async function clearPlaylistCover(
  playlistId: string,
  database: NoxDatabase = db,
): Promise<void> {
  await database.transaction('rw', database.playlists, database.artwork, async () => {
    const playlist = await database.playlists.get(playlistId);
    if (playlist?.coverArtworkId) {
      await database.artwork.delete(playlist.coverArtworkId);
    }
    await database.playlists.update(playlistId, {
      coverArtworkId: null,
      updatedAt: Date.now(),
    });
  });
}

export async function getPlaylistTracks(
  playlistId: string,
  database: NoxDatabase = db,
): Promise<Track[]> {
  const entries = await database.playlistTracks
    .where('playlistId')
    .equals(playlistId)
    .sortBy('position');
  if (entries.length === 0) return [];
  const tracks = await database.tracks.bulkGet(entries.map((e) => e.trackId));
  return tracks.filter((t): t is Track => t !== undefined);
}

/**
 * Adds one or more tracks to a playlist without creating duplicate entries.
 * Returns the number of newly inserted tracks.
 */
export async function addTracksToPlaylist(
  playlistId: string,
  trackIds: string[],
  database: NoxDatabase = db,
): Promise<number> {
  if (trackIds.length === 0) return 0;

  return database.transaction(
    'rw',
    database.playlists,
    database.playlistTracks,
    async () => {
      const playlist = await database.playlists.get(playlistId);
      if (!playlist) {
        throw new Error('Playlist not found.');
      }
      const existing = await database.playlistTracks
        .where('playlistId')
        .equals(playlistId)
        .toArray();
      const existingTrackIds = new Set(existing.map((e) => e.trackId));
      let nextPosition =
        existing.length === 0
          ? 0
          : Math.max(...existing.map((e) => e.position)) + 1;

      const now = Date.now();
      const additions: PlaylistTrack[] = [];
      const seenInBatch = new Set<string>();
      for (const trackId of trackIds) {
        if (existingTrackIds.has(trackId) || seenInBatch.has(trackId)) continue;
        seenInBatch.add(trackId);
        additions.push({
          id: playlistTrackKey(playlistId, trackId),
          playlistId,
          trackId,
          position: nextPosition++,
          addedAt: now,
        });
      }

      if (additions.length > 0) {
        await database.playlistTracks.bulkPut(additions);
        await database.playlists.update(playlistId, { updatedAt: now });
      }
      return additions.length;
    },
  );
}

export async function removeTrackFromPlaylist(
  playlistId: string,
  trackId: string,
  database: NoxDatabase = db,
): Promise<void> {
  await database.transaction(
    'rw',
    database.playlists,
    database.playlistTracks,
    async () => {
      await database.playlistTracks.delete(playlistTrackKey(playlistId, trackId));
      const remaining = await database.playlistTracks
        .where('playlistId')
        .equals(playlistId)
        .sortBy('position');
      const normalized = remaining.map((entry, idx) => ({
        ...entry,
        position: idx,
      }));
      if (normalized.length > 0) {
        await database.playlistTracks.bulkPut(normalized);
      }
      await database.playlists.update(playlistId, { updatedAt: Date.now() });
    },
  );
}

export async function reorderPlaylistTracks(
  playlistId: string,
  fromIndex: number,
  toIndex: number,
  database: NoxDatabase = db,
): Promise<void> {
  if (fromIndex === toIndex) return;
  await database.transaction(
    'rw',
    database.playlists,
    database.playlistTracks,
    async () => {
      const entries = await database.playlistTracks
        .where('playlistId')
        .equals(playlistId)
        .sortBy('position');
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= entries.length ||
        toIndex >= entries.length
      ) {
        return;
      }
      const [moved] = entries.splice(fromIndex, 1);
      if (!moved) return;
      entries.splice(toIndex, 0, moved);
      const updated = entries.map((entry, idx) => ({
        ...entry,
        position: idx,
      }));
      await database.playlistTracks.bulkPut(updated);
      await database.playlists.update(playlistId, { updatedAt: Date.now() });
    },
  );
}

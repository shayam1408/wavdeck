import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NoxDatabase } from '../db/database';
import {
  addTracksToPlaylist,
  createPlaylist,
  deletePlaylist,
  getAllPlaylistSummaries,
  getPlaylistTracks,
  removeTrackFromPlaylist,
  renamePlaylist,
  reorderPlaylistTracks,
} from '../db/playlistsRepo';
import { commitImportedTrack, deleteTrack } from '../db/tracksRepo';
import type { Track } from '../types/domain';

function seedTrack(id: string, title: string): Track {
  return {
    id,
    title,
    artist: 'Artist',
    album: 'Album',
    albumArtist: 'Artist',
    genre: 'Electronic',
    duration: 180,
    year: 2026,
    trackNumber: 1,
    format: 'mp3',
    mimeType: 'audio/mpeg',
    originalFilename: `${id}.mp3`,
    fileSize: 512,
    importedAt: Date.now(),
    playCount: 0,
    lastPlayedAt: null,
    isFavorite: 0,
    fingerprint: `v1:512:${id}`,
    hasArtwork: false,
    artworkId: null,
    sourceModifiedAt: null,
  };
}

describe('playlistsRepo', () => {
  let db: NoxDatabase;

  beforeEach(async () => {
    db = new NoxDatabase(`nox-playlist-test-${Math.random().toString(36).slice(2)}`);
    for (const id of ['a', 'b', 'c']) {
      await commitImportedTrack(
        seedTrack(id, `Track ${id.toUpperCase()}`),
        { trackId: id, blob: new Blob([id]), mimeType: 'audio/mpeg', size: 1 },
        null,
        db,
      );
    }
  });

  afterEach(async () => {
    await db.delete();
  });

  it('creates, renames, prevents duplicate tracks, reorders, and deletes playlists', async () => {
    const p = await createPlaylist('Night Drive', db);
    expect(p.name).toBe('Night Drive');

    await renamePlaylist(p.id, 'Late Night Drive', db);
    const summaries = await getAllPlaylistSummaries(db);
    expect(summaries[0]?.name).toBe('Late Night Drive');

    // Duplicate IDs inside batch & repeat add must not duplicate rows
    const inserted1 = await addTracksToPlaylist(p.id, ['a', 'b', 'a', 'c'], db);
    expect(inserted1).toBe(3);
    const inserted2 = await addTracksToPlaylist(p.id, ['b', 'c'], db);
    expect(inserted2).toBe(0);

    await reorderPlaylistTracks(p.id, 2, 0, db);
    let list = await getPlaylistTracks(p.id, db);
    expect(list.map((t) => t.id)).toEqual(['c', 'a', 'b']);

    await removeTrackFromPlaylist(p.id, 'a', db);
    list = await getPlaylistTracks(p.id, db);
    expect(list.map((t) => t.id)).toEqual(['c', 'b']);

    // Deleting a playlist preserves library tracks
    await deletePlaylist(p.id, db);
    expect(await db.tracks.count()).toBe(3);
    expect(await db.playlistTracks.count()).toBe(0);
  });

  it('cleans up playlist memberships when a track is deleted from library', async () => {
    const p = await createPlaylist('Focus', db);
    await addTracksToPlaylist(p.id, ['a', 'b', 'c'], db);

    await deleteTrack('b', db);
    const list = await getPlaylistTracks(p.id, db);
    expect(list.map((t) => t.id)).toEqual(['a', 'c']);
  });
});

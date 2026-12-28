import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NoxDatabase } from '../db/database';
import {
  commitImportedTrack,
  deleteTrack,
  getAllTracks,
  getCommittedLibraryStats,
  getTrackById,
  recordTrackPlay,
  toggleTrackFavorite,
  verifyLibraryIntegrity,
} from '../db/tracksRepo';
import type { AudioFileRecord, Track } from '../types/domain';

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: overrides.id ?? 't-1',
    title: overrides.title ?? 'Midnight Signal',
    artist: overrides.artist ?? 'Nox Test Artist',
    album: overrides.album ?? 'Obsidian Sessions',
    albumArtist: overrides.albumArtist ?? 'Nox Test Artist',
    genre: overrides.genre ?? 'Ambient',
    duration: overrides.duration ?? 210,
    year: overrides.year ?? 2026,
    trackNumber: overrides.trackNumber ?? 1,
    format: overrides.format ?? 'mp3',
    mimeType: overrides.mimeType ?? 'audio/mpeg',
    originalFilename: overrides.originalFilename ?? 'midnight.mp3',
    fileSize: overrides.fileSize ?? 1024,
    importedAt: overrides.importedAt ?? 1700000000000,
    playCount: overrides.playCount ?? 0,
    lastPlayedAt: overrides.lastPlayedAt ?? null,
    isFavorite: overrides.isFavorite ?? 0,
    fingerprint: overrides.fingerprint ?? 'v1:1024:abc',
    hasArtwork: overrides.hasArtwork ?? false,
    artworkId: overrides.artworkId ?? null,
    sourceModifiedAt: overrides.sourceModifiedAt ?? null,
  };
}

function makeAudio(trackId: string, size = 1024): AudioFileRecord {
  return {
    trackId,
    blob: new Blob([new Uint8Array(size)], { type: 'audio/mpeg' }),
    mimeType: 'audio/mpeg',
    size,
  };
}

describe('tracksRepo / Dexie database', () => {
  let db: NoxDatabase;

  beforeEach(() => {
    db = new NoxDatabase(`nox-test-db-${Math.random().toString(36).slice(2)}`);
  });

  afterEach(async () => {
    await db.delete();
  });

  it('commits track metadata and audio Blob atomically and lists metadata without Blob fields', async () => {
    const track = makeTrack({ id: 'track-1', fileSize: 2048 });
    await commitImportedTrack(track, makeAudio('track-1', 2048), null, db);

    const list = await getAllTracks(db);
    expect(list).toHaveLength(1);
    expect(list[0]?.title).toBe('Midnight Signal');
    expect('blob' in (list[0] as unknown as Record<string, unknown>)).toBe(false);

    const stats = await getCommittedLibraryStats(db);
    expect(stats.committedTrackCount).toBe(1);
    expect(stats.committedAudioBytes).toBe(2048);
  });

  it('toggles favorite flag and increments play count cleanly', async () => {
    await commitImportedTrack(makeTrack({ id: 't-fav' }), makeAudio('t-fav'), null, db);

    expect(await toggleTrackFavorite('t-fav', db)).toBe(1);
    expect((await getTrackById('t-fav', db))?.isFavorite).toBe(1);
    expect(await toggleTrackFavorite('t-fav', db)).toBe(0);

    await recordTrackPlay('t-fav', 1700000055555, db);
    const updated = await getTrackById('t-fav', db);
    expect(updated?.playCount).toBe(1);
    expect(updated?.lastPlayedAt).toBe(1700000055555);
  });

  it('detects missing audio Blobs and orphan audio records in integrity scan', async () => {
    await commitImportedTrack(makeTrack({ id: 'good' }), makeAudio('good'), null, db);
    await db.tracks.put(makeTrack({ id: 'meta-only', fingerprint: 'v1:1:m' }));
    await db.audioFiles.put(makeAudio('orphan-blob'));

    const report = await verifyLibraryIntegrity(db);
    expect(report.verifiedTracks).toBe(1);
    expect(report.missingAudioTrackIds).toEqual(['meta-only']);
    expect(report.orphanAudioTrackIds).toEqual(['orphan-blob']);

    const stats = await getCommittedLibraryStats(db);
    expect(stats.committedTrackCount).toBe(1);
  });

  it('deletes track, audio Blob, and artwork cleanly', async () => {
    await commitImportedTrack(
      makeTrack({ id: 't-del', hasArtwork: true, artworkId: 't-del' }),
      makeAudio('t-del'),
      {
        id: 't-del',
        blob: new Blob([new Uint8Array(12)], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
        width: 100,
        height: 100,
        byteSize: 12,
      },
      db,
    );

    await deleteTrack('t-del', db);
    expect(await getTrackById('t-del', db)).toBeUndefined();
    expect(await db.audioFiles.get('t-del')).toBeUndefined();
    expect(await db.artwork.get('t-del')).toBeUndefined();
  });
});

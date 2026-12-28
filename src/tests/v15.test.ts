import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoxDatabase } from '../db/database';
import {
  commitImportedTrack,
  deleteDemoTracks,
  getAllTracks,
  getAudioBlob,
} from '../db/tracksRepo';
import { addTracksToPlaylist, createPlaylist, getPlaylistTracks } from '../db/playlistsRepo';
import {
  applyMetadataRestore,
  buildMetadataBackup,
  buildRestorePreview,
  findForbiddenBackupSecrets,
  parseAndValidateBackup,
} from '../core/backup/metadataBackup';
import {
  isDemoTrack,
  loadBundledDemoLibrary,
} from '../core/library/demoLibrary';
import {
  getTrackDropBookmark,
  getTrackLyrics,
  getTrackMoods,
  resetTrackExtrasCacheForTest,
  setTrackDropBookmark,
  setTrackLyrics,
  toggleTrackMood,
} from '../core/library/trackExtras';
import {
  isOnboardingCompleted,
  markOnboardingCompleted,
  shouldShowFirstVisitWelcome,
} from '../core/onboarding/onboardingState';
import {
  addListeningSeconds,
  computeReplayStats,
  getRecentTrackPlayMap,
  readStoredStats,
  recordRecentTrackPlay,
} from '../core/stats/replayStats';
import { normalizeThemeId, THEMES } from '../core/theme/themeManager';
import type { AudioFileRecord, Track } from '../types/domain';

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: overrides.id ?? 't-personal-1',
    title: overrides.title ?? 'Golden Hour',
    artist: overrides.artist ?? 'Aarav',
    album: overrides.album ?? 'Coastline',
    albumArtist: overrides.albumArtist ?? 'Aarav',
    genre: overrides.genre ?? 'Indie',
    duration: overrides.duration ?? 215,
    year: overrides.year ?? 2026,
    trackNumber: overrides.trackNumber ?? 1,
    format: overrides.format ?? 'm4a',
    mimeType: overrides.mimeType ?? 'audio/mp4',
    originalFilename: overrides.originalFilename ?? 'golden.m4a',
    fileSize: overrides.fileSize ?? 4096,
    importedAt: overrides.importedAt ?? 1700000000000,
    playCount: overrides.playCount ?? 0,
    lastPlayedAt: overrides.lastPlayedAt ?? null,
    isFavorite: overrides.isFavorite ?? 0,
    fingerprint: overrides.fingerprint ?? `fp-${overrides.id ?? 't1'}`,
    ...(overrides.sha256 ? { sha256: overrides.sha256 } : {}),
    ...(overrides.isDemo !== undefined ? { isDemo: overrides.isDemo } : {}),
    ...(overrides.origin !== undefined ? { origin: overrides.origin } : {}),
    ...(overrides.license !== undefined ? { license: overrides.license } : {}),
    ...(overrides.provenance !== undefined ? { provenance: overrides.provenance } : {}),
    hasArtwork: overrides.hasArtwork ?? false,
    artworkId: overrides.artworkId ?? null,
    sourceModifiedAt: overrides.sourceModifiedAt ?? null,
  };
}

function makeAudio(trackId: string, byteFill = 7, size = 128): AudioFileRecord {
  const bytes = new Uint8Array(size).fill(byteFill);
  return {
    trackId,
    blob: new Blob([bytes], { type: 'audio/mp4' }),
    mimeType: 'audio/mp4',
    size,
  };
}

describe('Wavdeck v1.5 — Themes & Branding', () => {
  it('uses original public display labels while keeping internal IDs unchanged', () => {
    const byId = new Map(THEMES.map((t) => [t.id, t.name]));
    expect(byId.get('spotify')).toBe('Pulse Flow');
    expect(byId.get('apple')).toBe('Crimson Glass');
    expect(byId.get('batman')).toBe('Night Ops');
    expect(byId.get('vinyl')).toBe('Analog Atelier');
    expect(byId.get('cassette')).toBe('Tape Studio');
    expect(normalizeThemeId('glass')).toBe('apple');
    expect(normalizeThemeId('oled')).toBe('batman');
    expect(normalizeThemeId('amber')).toBe('vinyl');
    expect(normalizeThemeId('unknown')).toBe('spotify');
  });
});

describe('Wavdeck v1.5 — Onboarding Welcome Flag', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows Welcome only for genuinely new empty users and never re-shows after completion', () => {
    expect(
      shouldShowFirstVisitWelcome({
        trackCount: 0,
        playlistCount: 0,
        hasActiveOrPreviousSession: false,
      }),
    ).toBe(true);

    // Existing user with tracks auto-marks onboarding complete
    expect(
      shouldShowFirstVisitWelcome({
        trackCount: 3,
        playlistCount: 0,
        hasActiveOrPreviousSession: false,
      }),
    ).toBe(false);
    expect(isOnboardingCompleted()).toBe(true);

    // Even if user later deletes all tracks, Welcome stays hidden
    expect(
      shouldShowFirstVisitWelcome({
        trackCount: 0,
        playlistCount: 0,
        hasActiveOrPreviousSession: false,
      }),
    ).toBe(false);
  });

  it('respects explicit markOnboardingCompleted()', () => {
    markOnboardingCompleted();
    expect(
      shouldShowFirstVisitWelcome({
        trackCount: 0,
        playlistCount: 0,
        hasActiveOrPreviousSession: false,
      }),
    ).toBe(false);
  });
});

describe('Wavdeck v1.5 — Demo Isolation, Idempotent Loading & Cleanup', () => {
  let testDb: NoxDatabase;

  beforeEach(async () => {
    localStorage.clear();
    resetTrackExtrasCacheForTest();
    testDb = new NoxDatabase(`wavdeck-v15-demo-${Date.now()}-${Math.random()}`);
    await testDb.open();
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('excludes demo tracks from personal Replay stats and deletes ONLY demo tracks', async () => {
    const personal = makeTrack({ id: 'p1', title: 'My Song', artist: 'Real Artist', playCount: 4 });
    const demo1 = makeTrack({
      id: 'd1',
      title: 'Midnight Chord Pad',
      artist: 'Wavdeck Originals',
      isDemo: true,
      origin: 'demo',
      license: 'CC0-1.0',
      playCount: 99,
    });
    const demoLegacy = makeTrack({
      id: 'd2',
      title: 'Legacy Test',
      artist: 'Wavdeck Test Lab',
      playCount: 50,
    });

    await commitImportedTrack(personal, makeAudio('p1', 1), null, testDb);
    await commitImportedTrack(demo1, makeAudio('d1', 2), null, testDb);
    await commitImportedTrack(demoLegacy, makeAudio('d2', 3), null, testDb);

    expect(isDemoTrack(personal)).toBe(false);
    expect(isDemoTrack(demo1)).toBe(true);
    expect(isDemoTrack(demoLegacy)).toBe(true);

    // Demo track extras must vanish on cleanup; personal extras stay intact
    toggleTrackMood('p1', 'Study');
    toggleTrackMood('d1', 'Chill');
    setTrackLyrics('d1', 'Demo lyric');

    const pl = await createPlaylist('Mixed', testDb);
    await addTracksToPlaylist(pl.id, ['p1', 'd1'], testDb);

    const stats = computeReplayStats(await getAllTracks(testDb));
    expect(stats.totalPlays).toBe(4);
    expect(stats.topTracks.map((t) => t.id)).toEqual(['p1']);

    const removed = await deleteDemoTracks(testDb);
    expect(removed.sort()).toEqual(['d1', 'd2']);

    const remaining = await getAllTracks(testDb);
    expect(remaining.map((t) => t.id)).toEqual(['p1']);
    expect(await getAudioBlob('p1', testDb)).toBeDefined();
    expect(await getAudioBlob('d1', testDb)).toBeUndefined();
    expect((await getPlaylistTracks(pl.id, testDb)).map((t) => t.id)).toEqual(['p1']);
    expect(getTrackMoods('p1')).toEqual(['Study']);
    expect(getTrackMoods('d1')).toEqual([]);
    expect(getTrackLyrics('d1')).toBe('');
  });

  it('loads bundled demo pack idempotently (tapping twice creates zero duplicates)', async () => {
    const fsSpec = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (p: string) => Uint8Array;
    };
    const fsText = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (p: string, enc: string) => string;
    };
    const realManifest = JSON.parse(
      fsText.readFileSync('public/demo/manifest.json', 'utf8'),
    ) as {
      license: string;
      tracks: {
        file: string;
        title: string;
        artist: string;
        album: string;
        genre: string;
        trackNumber: number;
        duration: number;
        size: number;
      }[];
    };
    expect(realManifest.license).toBe('CC0-1.0');
    expect(realManifest.tracks).toHaveLength(4);
    for (const tr of realManifest.tracks) {
      expect(tr.duration).toBeGreaterThanOrEqual(30);
      expect(tr.duration).toBeLessThanOrEqual(40);
    }

    const firstAsset = realManifest.tracks[0]!;
    const assetBytes = fs.readFileSync(`public${firstAsset.file}`);
    const singleTrackManifest = {
      ...realManifest,
      tracks: [firstAsset],
    };

    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes('manifest.json')) {
        return {
          ok: true,
          status: 200,
          json: async () => singleTrackManifest,
        };
      }
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () =>
          assetBytes.buffer.slice(
            assetBytes.byteOffset,
            assetBytes.byteOffset + assetBytes.byteLength,
          ),
      };
    });

    const importOverrides = {
      extractMetadata: async () => ({
        title: firstAsset.title,
        artist: firstAsset.artist,
        album: firstAsset.album,
        albumArtist: firstAsset.artist,
        genre: firstAsset.genre,
        year: 2026,
        trackNumber: firstAsset.trackNumber,
        duration: firstAsset.duration,
        coverData: null,
        coverMimeType: null,
      }),
      compressArtwork: async () => null,
    };

    const first = await loadBundledDemoLibrary(
      testDb,
      fetchMock as unknown as typeof fetch,
      importOverrides,
    );
    expect(first.importedCount).toBe(1);
    expect(first.source).toBe('bundled');
    const second = await loadBundledDemoLibrary(
      testDb,
      fetchMock as unknown as typeof fetch,
      importOverrides,
    );
    expect(second.importedCount).toBe(0);
    expect(second.skippedCount).toBe(1);
    const tracks = await getAllTracks(testDb);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]?.isDemo).toBe(true);
    expect(tracks[0]?.origin).toBe('demo');
    expect(tracks[0]?.license).toBe('CC0-1.0');
  });
});

describe('Wavdeck v1.5 — Privacy-First Metadata Backup & Safe Restore', () => {
  let dbA: NoxDatabase;
  let dbB: NoxDatabase;

  beforeEach(async () => {
    localStorage.clear();
    resetTrackExtrasCacheForTest();
    dbA = new NoxDatabase(`wavdeck-v15-a-${Date.now()}-${Math.random()}`);
    dbB = new NoxDatabase(`wavdeck-v15-b-${Date.now()}-${Math.random()}`);
    await Promise.all([dbA.open(), dbB.open()]);
  });

  afterEach(async () => {
    await Promise.all([dbA.delete(), dbB.delete()]);
  });

  it('rejects malformed JSON and unsupported schemaVersion cleanly', () => {
    expect(parseAndValidateBackup('{not json').ok).toBe(false);
    expect(parseAndValidateBackup('[]').ok).toBe(false);
    expect(parseAndValidateBackup(JSON.stringify({ schemaVersion: 2, tracks: [], playlists: [] })).ok).toBe(false);
    expect(parseAndValidateBackup(JSON.stringify({ schemaVersion: 0, tracks: [], playlists: [] })).ok).toBe(false);
    expect(parseAndValidateBackup(JSON.stringify({ tracks: [], playlists: [] })).ok).toBe(false);
  });

  it('excludes private sync URLs, Tailscale hosts, tokens, and demo tracks from exported JSON', async () => {
    localStorage.setItem('wavdeck.sync.serverUrl', 'https://wavdeck-pc.tail9d7218.ts.net');
    localStorage.setItem('wavdeck.sync.token', 'super-secret-bearer-token-999');
    localStorage.setItem('wavdeck.theme', 'batman');

    const real = makeTrack({ id: 'real-1', sha256: '1111111111111111111111111111111111111111111111111111111111111111' });
    const demo = makeTrack({ id: 'demo-1', artist: 'Wavdeck Originals', isDemo: true, origin: 'demo' });
    await commitImportedTrack(real, makeAudio('real-1', 9), null, dbA);
    await commitImportedTrack(demo, makeAudio('demo-1', 2), null, dbA);

    const backup = await buildMetadataBackup(dbA);
    const serialized = JSON.stringify(backup);

    expect(backup.schemaVersion).toBe(1);
    expect(backup.appVersion).toBe('1.5.0');
    expect(backup.tracks.map((t) => t.id)).toEqual(['real-1']);
    expect(findForbiddenBackupSecrets(backup)).toEqual([]);
    expect(serialized).not.toContain('tail9d7218');
    expect(serialized).not.toContain('super-secret-bearer-token-999');
    expect(serialized).not.toContain('wavdeck.sync');
    expect(serialized).not.toContain('localhost');
    expect(serialized).not.toContain('127.0.0.1');
  });

  it('performs full round-trip, cross-ID SHA-256 remapping, idempotent merge, and preserves missing playlist entries', async () => {
    const shaMatched = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const shaMissing = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

    const t1 = makeTrack({
      id: 'orig-uuid-1',
      title: 'Sunrise Drive',
      artist: 'Kavya',
      sha256: shaMatched,
      playCount: 7,
      lastPlayedAt: 1710000000000,
      isFavorite: 1,
    });
    const tMissing = makeTrack({
      id: 'orig-uuid-missing',
      title: 'Lost Track',
      artist: 'Ghost Band',
      sha256: shaMissing,
      playCount: 3,
    });
    const tManual = makeTrack({
      id: 'orig-uuid-manual',
      title: 'Echoes',
      artist: 'Nova',
    });

    await commitImportedTrack(t1, makeAudio('orig-uuid-1', 10), null, dbA);
    await commitImportedTrack(tMissing, makeAudio('orig-uuid-missing', 20), null, dbA);
    await commitImportedTrack(tManual, makeAudio('orig-uuid-manual', 30), null, dbA);

    toggleTrackMood('orig-uuid-1', 'Gym');
    setTrackLyrics('orig-uuid-1', '[00:01.00]Rise up');
    setTrackDropBookmark('orig-uuid-1', 42.5);
    setTrackLyrics('orig-uuid-missing', '[00:00.00]Still remembered');
    addListeningSeconds(55);
    recordRecentTrackPlay('orig-uuid-1', 1710000000000);
    localStorage.setItem('wavdeck.theme', 'vinyl');

    const pl = await createPlaylist('Roadtrip', dbA);
    await addTracksToPlaylist(pl.id, ['orig-uuid-1', 'orig-uuid-missing', 'orig-uuid-manual'], dbA);

    const backup = await buildMetadataBackup(dbA);

    // Prepare isolated target DB B with:
    // - Same audio as t1 (same sha256) but DIFFERENT local UUID (`local-new-uuid-1`) -> MUST remap!
    // - Same title+artist as tManual (no sha256, different UUID) -> manual candidate (unchecked by default!)
    // - tMissing absent -> MUST preserve in playlist.missingTracks with zero ghost rows!
    localStorage.clear();
    resetTrackExtrasCacheForTest();
    localStorage.setItem('wavdeck.theme', 'spotify');

    const localMatched = makeTrack({
      id: 'local-new-uuid-1',
      title: 'Sunrise Drive (Re-imported)',
      artist: 'Kavya',
      sha256: shaMatched,
      playCount: 2,
    });
    const localManualCandidate = makeTrack({
      id: 'local-manual-1',
      title: 'Echoes',
      artist: 'Nova',
      fileSize: 9999,
    });
    const untouchedBlobBytes = new Uint8Array([42, 43, 44, 45]);
    await commitImportedTrack(
      localMatched,
      {
        trackId: 'local-new-uuid-1',
        blob: new Blob([untouchedBlobBytes], { type: 'audio/mp4' }),
        mimeType: 'audio/mp4',
        size: untouchedBlobBytes.byteLength,
      },
      null,
      dbB,
    );
    await commitImportedTrack(localManualCandidate, makeAudio('local-manual-1', 77), null, dbB);

    const preview = await buildRestorePreview(backup, dbB);
    expect(preview.exactShaMatches).toHaveLength(1);
    expect(preview.exactShaMatches[0]?.matchedLocalTrack?.id).toBe('local-new-uuid-1');
    expect(preview.manualCandidates).toHaveLength(1);
    expect(preview.manualCandidates[0]?.backupTrack.id).toBe('orig-uuid-manual');
    expect(preview.missingAudio).toHaveLength(1);
    expect(preview.missingAudio[0]?.backupTrack.id).toBe('orig-uuid-missing');

    // Apply with manual candidates UNCHECKED (default) -> only exact SHA-256 matches!
    const res1 = await applyMetadataRestore(backup, preview, new Set(), dbB, {
      applyGlobalThemeToDom: false,
    });
    expect(res1.remappedTrackCount).toBe(1);
    expect(res1.matchedTracksUpdated).toBe(1);

    // Existing audio Blob MUST be untouched byte-for-byte
    const blobAfter = await getAudioBlob('local-new-uuid-1', dbB);
    expect(blobAfter?.size).toBe(untouchedBlobBytes.byteLength);

    // ZERO ghost rows created in tracks / audioFiles for missing or unconfirmed items
    const tracksInB = await getAllTracks(dbB);
    expect(tracksInB.map((t) => t.id).sort()).toEqual(['local-manual-1', 'local-new-uuid-1']);
    expect(await getAudioBlob('orig-uuid-missing', dbB)).toBeUndefined();

    // Playlist preserved: playable track remapped to `local-new-uuid-1`; missing preserved in `missingTracks`
    const restoredPl = await dbB.playlists.get(pl.id);
    expect(restoredPl?.name).toBe('Roadtrip');
    expect(restoredPl?.missingTracks?.map((m) => m.originalTrackId).sort()).toEqual([
      'orig-uuid-manual',
      'orig-uuid-missing',
    ]);
    const lostMeta = restoredPl?.missingTracks?.find((m) => m.originalTrackId === 'orig-uuid-missing');
    expect(lostMeta?.lyrics).toContain('Still remembered');
    expect((await getPlaylistTracks(pl.id, dbB)).map((t) => t.id)).toEqual(['local-new-uuid-1']);

    // Extras remapped to `local-new-uuid-1`
    expect(getTrackMoods('local-new-uuid-1')).toEqual(['Gym']);
    expect(getTrackLyrics('local-new-uuid-1')).toBe('[00:01.00]Rise up');
    expect(getTrackDropBookmark('local-new-uuid-1')).toBe(42.5);

    // Replay stats & recent plays remapped to `local-new-uuid-1`
    expect(readStoredStats().totalSeconds).toBe(55);
    expect(getRecentTrackPlayMap()['local-new-uuid-1']).toBe(1710000000000);
    expect((await dbB.tracks.get('local-new-uuid-1'))?.playCount).toBe(7);

    // Idempotency check: applying exact same backup a SECOND time NEVER duplicates or inflates stats!
    const preview2 = await buildRestorePreview(backup, dbB);
    await applyMetadataRestore(backup, preview2, new Set(), dbB, {
      applyGlobalThemeToDom: false,
    });
    expect((await getPlaylistTracks(pl.id, dbB)).map((t) => t.id)).toEqual(['local-new-uuid-1']);
    expect((await dbB.tracks.get('local-new-uuid-1'))?.playCount).toBe(7);
    expect(readStoredStats().totalSeconds).toBe(55);
    expect((await dbB.playlists.get(pl.id))?.missingTracks).toHaveLength(2);
  });
});

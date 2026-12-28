import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ackAutoSyncTrack,
  backfillMatchingSizeHashes,
  cancelAutoSyncJob,
  classifyRemoteTracks,
  cleanSpotifyUrl,
  computeFullSha256,
  deleteSavedPlaylist,
  downloadAndVerifyTrack,
  fetchCsvPlaylistStatus,
  fetchLaptopDiskUsage,
  fetchSavedPlaylists,
  fetchSyncManifest,
  reclaimLaptopSpace,
  runAutoTempSyncLoop,
  sanitizeSyncFilename,
  savePlaylistLink,
  startAutoPilotJob,
  startAutoSyncJob,
  uploadExportifyCsv,
  UNAUTHORIZED_MESSAGE,
  UNREACHABLE_SERVER_MESSAGE,
  type AutoSyncJob,
} from '../core/sync/syncEngine';
import { NoxDatabase } from '../db/database';
import { commitImportedTrack, getTrackById } from '../db/tracksRepo';
import type { RemoteSyncTrack, Track } from '../types/domain';

function makeLocalTrack(overrides: Partial<Track> = {}): Track {
  return {
    id: overrides.id ?? 'l-1',
    title: overrides.title ?? 'Loser',
    artist: overrides.artist ?? 'Tame Impala',
    album: overrides.album ?? 'Singles',
    albumArtist: overrides.albumArtist ?? 'Tame Impala',
    genre: overrides.genre ?? 'Indie',
    duration: overrides.duration ?? 210,
    year: 2026,
    trackNumber: 1,
    format: 'm4a',
    mimeType: 'audio/mp4',
    originalFilename: 'Tame Impala - Loser.m4a',
    fileSize: overrides.fileSize ?? 1000,
    importedAt: 1700000000000,
    playCount: 0,
    lastPlayedAt: null,
    isFavorite: 0,
    fingerprint: overrides.fingerprint ?? 'fp-1',
    sha256: overrides.sha256,
    hasArtwork: false,
    artworkId: null,
    sourceModifiedAt: null,
  };
}

function makeRemoteTrack(overrides: Partial<RemoteSyncTrack> = {}): RemoteSyncTrack {
  return {
    sha256: overrides.sha256 ?? 'a'.repeat(64),
    size: overrides.size ?? 1000,
    title: overrides.title ?? 'Loser',
    artist: overrides.artist ?? 'Tame Impala',
    album: overrides.album ?? 'Singles',
    duration: overrides.duration ?? 210,
    ext: overrides.ext ?? '.m4a',
  };
}

describe('syncEngine', () => {
  let db: NoxDatabase;

  beforeEach(() => {
    db = new NoxDatabase(`wavdeck-sync-test-${Math.random().toString(36).slice(2)}`);
  });

  afterEach(async () => {
    await db.delete();
  });

  it('classifies remote tracks as saved, possible (<=2s diff), or new', () => {
    const locals: Track[] = [
      makeLocalTrack({ id: 'exact', sha256: 'b'.repeat(64), title: 'Exact Match' }),
      makeLocalTrack({ id: 'near', title: 'Loser', artist: 'Tame Impala', duration: 211.5 }),
      makeLocalTrack({ id: 'far', title: 'Different Length', artist: 'Artist X', duration: 100 }),
    ];

    const remotes: RemoteSyncTrack[] = [
      makeRemoteTrack({ sha256: 'b'.repeat(64), title: 'Exact Match' }),
      makeRemoteTrack({ sha256: 'c'.repeat(64), title: 'loser', artist: 'tame  impala', duration: 210 }),
      makeRemoteTrack({ sha256: 'd'.repeat(64), title: 'Different Length', artist: 'Artist X', duration: 105 }),
      makeRemoteTrack({ sha256: 'e'.repeat(64), title: 'Brand New Song', artist: 'New Artist', duration: 180 }),
    ];

    const result = classifyRemoteTracks(remotes, locals);
    expect(result.map((r) => r.classification)).toEqual([
      'saved',
      'possible',
      'new',
      'new',
    ]);
  });

  it('backfills sha256 only for local tracks whose byte size matches a remote track', async () => {
    const matchBytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const otherBytes = new Uint8Array([9, 10, 11]);
    const expectedHash = await computeFullSha256(matchBytes.buffer);

    await commitImportedTrack(
      makeLocalTrack({ id: 'match-size', fileSize: matchBytes.byteLength, fingerprint: 'fp-m' }),
      {
        trackId: 'match-size',
        blob: new Blob([matchBytes], { type: 'audio/mp4' }),
        mimeType: 'audio/mp4',
        size: matchBytes.byteLength,
      },
      null,
      db,
    );
    await commitImportedTrack(
      makeLocalTrack({ id: 'diff-size', fileSize: otherBytes.byteLength, fingerprint: 'fp-d' }),
      {
        trackId: 'diff-size',
        blob: new Blob([otherBytes], { type: 'audio/mp4' }),
        mimeType: 'audio/mp4',
        size: otherBytes.byteLength,
      },
      null,
      db,
    );

    const locals = await db.tracks.toArray();
    const remotes = [makeRemoteTrack({ sha256: expectedHash, size: matchBytes.byteLength })];
    const blobMap = new Map<string, Blob>([
      ['match-size', new Blob([matchBytes], { type: 'audio/mp4' })],
      ['diff-size', new Blob([otherBytes], { type: 'audio/mp4' })],
    ]);
    const loadBlob = vi.fn(async (id: string) => blobMap.get(id));
    await backfillMatchingSizeHashes(remotes, locals, db, loadBlob);

    expect(loadBlob).toHaveBeenCalledTimes(1);
    expect(loadBlob).toHaveBeenCalledWith('match-size');
    expect((await getTrackById('match-size', db))?.sha256).toBe(expectedHash);
    expect((await getTrackById('diff-size', db))?.sha256).toBeUndefined();
  });

  it('rejects downloads with size mismatch or SHA-256 mismatch', async () => {
    const payload = new Uint8Array([10, 20, 30, 40]);
    const realHash = await computeFullSha256(payload.buffer);

    const wrongSizeFetch = vi.fn(async () => new Response(payload, { status: 200 }));
    await expect(
      downloadAndVerifyTrack(
        'https://wavdeck-pc.tail9d7218.ts.net',
        'tok',
        makeRemoteTrack({ sha256: realHash, size: 999 }),
        undefined,
        wrongSizeFetch as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/size mismatch/i);

    const wrongHashFetch = vi.fn(async () => new Response(payload, { status: 200 }));
    await expect(
      downloadAndVerifyTrack(
        'https://wavdeck-pc.tail9d7218.ts.net',
        'tok',
        makeRemoteTrack({ sha256: 'f'.repeat(64), size: payload.byteLength }),
        undefined,
        wrongHashFetch as unknown as typeof fetch,
      ),
    ).rejects.toThrow(/sha-256 mismatch/i);

    const goodFetch = vi.fn(async () => new Response(payload, { status: 200 }));
    const file = await downloadAndVerifyTrack(
      'https://wavdeck-pc.tail9d7218.ts.net',
      'tok',
      makeRemoteTrack({ sha256: realHash, size: payload.byteLength, artist: 'Tame Impala', title: 'Loser', ext: '.m4a' }),
      undefined,
      goodFetch as unknown as typeof fetch,
    );
    expect(file.name).toBe('Tame Impala - Loser.m4a');
    expect(file.size).toBe(payload.byteLength);
  });

  it('returns clear separate errors for 401 unauthorized vs unreachable server', async () => {
    const unauthorizedFetch = vi.fn(async () => new Response(null, { status: 401 }));
    await expect(
      fetchSyncManifest(
        'https://wavdeck-pc.tail9d7218.ts.net',
        'bad-token',
        undefined,
        unauthorizedFetch as unknown as typeof fetch,
      ),
    ).rejects.toThrow(UNAUTHORIZED_MESSAGE);

    const offlineFetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      fetchSyncManifest(
        'https://wavdeck-pc.tail9d7218.ts.net',
        'tok',
        undefined,
        offlineFetch as unknown as typeof fetch,
      ),
    ).rejects.toThrow(UNREACHABLE_SERVER_MESSAGE);
  });

  it('sanitizes sync filenames cleanly', () => {
    expect(sanitizeSyncFilename('A/B:C', 'Song?*1', '.M4A')).toBe('ABC - Song1.m4a');
  });

  it('sends POST /sync/jobs, /ack, and /cancel with Bearer auth and bitrate', async () => {
    const mockJob: AutoSyncJob = {
      jobId: 'job-1',
      url: 'https://open.spotify.com/playlist/abc',
      bitrate: 96,
      status: 'running',
      totalCount: 1,
      completedCount: 0,
      failedCount: 0,
      maxStaged: 5,
      stagedBytes: 0,
      stagedTracks: [],
      errors: [],
      message: 'ok',
    };

    const mockFetch = vi.fn(async () => new Response(JSON.stringify(mockJob), { status: 202 }));
    await startAutoSyncJob(
      'https://wavdeck-pc.tail9d7218.ts.net',
      'secret',
      'https://open.spotify.com/playlist/abc',
      96,
      undefined,
      mockFetch as unknown as typeof fetch,
    );
    expect(mockFetch).toHaveBeenCalledWith(
      'https://wavdeck-pc.tail9d7218.ts.net/sync/jobs',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ url: 'https://open.spotify.com/playlist/abc', bitrate: 96 }),
      }),
    );

    await ackAutoSyncTrack(
      'https://wavdeck-pc.tail9d7218.ts.net',
      'secret',
      { jobId: 'job-1', trackId: 't-1', sha256: 'a'.repeat(64) },
      undefined,
      mockFetch as unknown as typeof fetch,
    );
    expect(mockFetch).toHaveBeenCalledWith(
      'https://wavdeck-pc.tail9d7218.ts.net/sync/jobs/ack',
      expect.objectContaining({ method: 'POST' }),
    );

    await cancelAutoSyncJob(
      'https://wavdeck-pc.tail9d7218.ts.net',
      'secret',
      undefined,
      mockFetch as unknown as typeof fetch,
    );
    expect(mockFetch).toHaveBeenCalledWith(
      'https://wavdeck-pc.tail9d7218.ts.net/sync/jobs/cancel',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('does NOT send ACK when a staged track fails SHA-256 verification', async () => {
    const payload = new Uint8Array([1, 2, 3, 4]);
    const calls: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('/audio/')) {
        return new Response(payload, { status: 200 });
      }
      return new Response(
        JSON.stringify({
          jobId: 'job-bad',
          url: 'https://open.spotify.com/track/xyz',
          bitrate: 128,
          status: 'completed',
          totalCount: 1,
          completedCount: 0,
          failedCount: 0,
          maxStaged: 5,
          stagedBytes: payload.byteLength,
          stagedTracks: [],
          errors: [],
          message: '',
        }),
        { status: 200 },
      );
    });

    const initialJob: AutoSyncJob = {
      jobId: 'job-bad',
      url: 'https://open.spotify.com/track/xyz',
      bitrate: 128,
      status: 'completed',
      totalCount: 1,
      completedCount: 0,
      failedCount: 0,
      maxStaged: 5,
      stagedBytes: payload.byteLength,
      stagedTracks: [
        {
          trackId: 't-bad',
          sha256: 'e'.repeat(64),
          size: payload.byteLength,
          title: 'Corrupt Song',
          artist: 'Artist',
          album: 'Album',
          duration: 120,
          ext: '.m4a',
        },
      ],
      errors: [],
      message: '',
    };

    const result = await runAutoTempSyncLoop({
      serverUrl: 'https://wavdeck-pc.tail9d7218.ts.net',
      token: 'secret',
      initialJob,
      database: db,
      fetchFn: mockFetch as unknown as typeof fetch,
      pollIntervalMs: 5,
    });

    expect(result.failedCount).toBe(1);
    expect(result.savedCount).toBe(0);
    expect(calls.some((u) => u.includes('/sync/jobs/ack'))).toBe(false);
    expect(await db.tracks.count()).toBe(0);
  });

  it('cleans Spotify tracking query params and calls Auto-Pilot playlists, batch, disk, and reclaim endpoints', async () => {
    expect(
      cleanSpotifyUrl('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M/?si=xyz123&utm_source=copy-link'),
    ).toBe('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M');

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/sync/playlists') || url.includes('/sync/playlists?')) {
        return new Response(
          JSON.stringify({
            playlists: [
              { id: 'p1', url: 'https://open.spotify.com/playlist/abc', name: 'Gym', addedAt: '2026-01-01', lastSyncedAt: null },
            ],
            added: { id: 'p1', url: 'https://open.spotify.com/playlist/abc', name: 'Gym', addedAt: '2026-01-01', lastSyncedAt: null },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/sync/disk')) {
        return new Response(
          JSON.stringify({
            libraryBytes: 50_000_000,
            libraryFiles: 12,
            stagingBytes: 0,
            stagingFiles: 0,
            totalBytes: 50_000_000,
            historyCount: 25,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/sync/reclaim-laptop-space')) {
        return new Response(
          JSON.stringify({
            freedBytes: 50_000_000,
            libraryFreedBytes: 50_000_000,
            stagingFreedBytes: 0,
            historyCount: 25,
            disk: { libraryBytes: 0, libraryFiles: 0, stagingBytes: 0, stagingFiles: 0, totalBytes: 0, historyCount: 25 },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          jobId: 'ap-1',
          url: 'https://open.spotify.com/playlist/abc',
          bitrate: 96,
          maxTracks: 25,
          status: 'resolving',
          totalCount: 0,
          completedCount: 0,
          skippedExistingCount: 0,
          failedCount: 0,
          maxStaged: 5,
          stagedBytes: 0,
          stagedTracks: [],
          errors: [],
          recentLogs: [],
          message: 'Checking...',
        }),
        { status: 202 },
      );
    });

    const base = 'https://wavdeck-pc.tail9d7218.ts.net';
    const saved = await savePlaylistLink(
      base,
      'tok',
      'https://open.spotify.com/playlist/abc?si=123',
      'Gym',
      undefined,
      mockFetch as unknown as typeof fetch,
    );
    expect(saved.playlists[0]?.name).toBe('Gym');

    const listed = await fetchSavedPlaylists(base, 'tok', undefined, mockFetch as unknown as typeof fetch);
    expect(listed).toHaveLength(1);

    await deleteSavedPlaylist(base, 'tok', 'p1', undefined, mockFetch as unknown as typeof fetch);
    expect(mockFetch).toHaveBeenCalledWith(
      `${base}/sync/playlists?id=p1`,
      expect.objectContaining({ method: 'DELETE' }),
    );

    const hashes = ['a'.repeat(64)];
    await startAutoPilotJob(
      base,
      'tok',
      { urls: 'all_saved', bitrate: 96, maxTracks: 25, knownHashes: hashes },
      undefined,
      mockFetch as unknown as typeof fetch,
    );
    expect(mockFetch).toHaveBeenCalledWith(
      `${base}/sync/jobs`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ bitrate: 96, maxTracks: 25, knownHashes: hashes, urls: 'all_saved' }),
      }),
    );

    const disk = await fetchLaptopDiskUsage(base, 'tok', undefined, mockFetch as unknown as typeof fetch);
    expect(disk.totalBytes).toBe(50_000_000);

    const reclaimed = await reclaimLaptopSpace(base, 'tok', undefined, mockFetch as unknown as typeof fetch);
    expect(reclaimed.freedBytes).toBe(50_000_000);
    expect(reclaimed.disk.totalBytes).toBe(0);
  });

  it('uploads Exportify CSV, fetches CSV status, and starts CSV batch jobs cleanly', async () => {
    const csvSample = 'Track URI,Track Name,Artist Name(s),Album Name,Duration (ms)\nspotify:track:4uLU6hMCjMI75M1A2tKUQC,Loser,Tame Impala,Singles,223000\n';
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/sync/csv')) {
        return new Response(
          JSON.stringify({
            loaded: true,
            filename: 'my_877.csv',
            totalTracks: 877,
            alreadySynced: 25,
            remainingTracks: 852,
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          jobId: 'csv-job-1',
          source: 'csv',
          url: '',
          bitrate: 96,
          maxTracks: 50,
          status: 'resolving',
          totalCount: 0,
          completedCount: 0,
          skippedExistingCount: 0,
          failedCount: 0,
          maxStaged: 5,
          stagedBytes: 0,
          stagedTracks: [],
          errors: [],
          recentLogs: [],
          message: 'Loading Exportify CSV queue...',
        }),
        { status: 202 },
      );
    });

    const base = 'https://wavdeck-pc.tail9d7218.ts.net';
    const uploaded = await uploadExportifyCsv(base, 'tok', csvSample, 'my_877.csv', undefined, mockFetch as unknown as typeof fetch);
    expect(uploaded.totalTracks).toBe(877);
    expect(uploaded.remainingTracks).toBe(852);
    expect(mockFetch).toHaveBeenCalledWith(
      `${base}/sync/csv`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ content: csvSample, filename: 'my_877.csv' }),
      }),
    );

    const status = await fetchCsvPlaylistStatus(base, 'tok', undefined, mockFetch as unknown as typeof fetch);
    expect(status.loaded).toBe(true);
    expect(status.filename).toBe('my_877.csv');

    const hashes = ['f'.repeat(64)];
    const job = await startAutoPilotJob(
      base,
      'tok',
      { source: 'csv', bitrate: 96, maxTracks: 50, knownHashes: hashes },
      undefined,
      mockFetch as unknown as typeof fetch,
    );
    expect(job.source).toBe('csv');
    expect(mockFetch).toHaveBeenCalledWith(
      `${base}/sync/jobs`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ bitrate: 96, maxTracks: 50, knownHashes: hashes, source: 'csv' }),
      }),
    );
  });
});

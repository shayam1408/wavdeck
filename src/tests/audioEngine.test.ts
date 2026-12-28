import { describe, expect, it, vi } from 'vitest';
import {
  clearAudioEventLog,
  getAudioEventLog,
  logAudioEvent,
  normalizeAudioMimeType,
  wrapBlobWithNormalizedMime,
} from '../core/audio/audioDiagnostics';
import { NoxAudioEngine, resolveEffectiveDuration } from '../core/audio/audioEngine';
import { MediaSessionBridge } from '../core/audio/mediaSession';
import { BlobUrlManager } from '../core/media/blobUrlManager';
import type { Track } from '../types/domain';

function makeTrack(id: string, title = id, format: Track['format'] = 'm4a'): Track {
  return {
    id,
    title,
    artist: 'Tester',
    album: 'Suite',
    albumArtist: 'Tester',
    genre: 'Test',
    duration: 120,
    year: 2026,
    trackNumber: 1,
    format,
    mimeType: format === 'm4a' ? 'audio/mp4' : 'audio/mpeg',
    originalFilename: `${id}.${format}`,
    fileSize: 100,
    importedAt: 1,
    playCount: 0,
    lastPlayedAt: null,
    isFavorite: 0,
    fingerprint: `fp-${id}`,
    hasArtwork: false,
    artworkId: null,
    sourceModifiedAt: null,
  };
}

class FakeAudioElement {
  private listeners = new Map<string, Set<() => void>>();
  srcAttr: string | null = null;
  srcSetCount = 0;
  preload = 'none';
  volume = 1;
  muted = false;
  paused = true;
  ended = false;
  currentTime = 0;
  duration = 120;
  readyState = 4;
  playbackRate = 1;
  error: MediaError | null = null;
  load = vi.fn();
  pause = vi.fn(() => {
    this.paused = true;
    this.emit('pause');
  });
  play = vi.fn(async () => {
    this.paused = false;
    this.ended = false;
    this.emit('play');
  });

  set src(value: string) {
    this.srcAttr = value;
    this.srcSetCount++;
  }
  get src(): string {
    return this.srcAttr ?? '';
  }
  getAttribute(name: string): string | null {
    return name === 'src' ? this.srcAttr : null;
  }
  removeAttribute(name: string): void {
    if (name === 'src') this.srcAttr = null;
  }
  setAttribute(): void {}
  addEventListener(event: string, cb: () => void): void {
    const set = this.listeners.get(event) ?? new Set();
    set.add(cb);
    this.listeners.set(event, set);
  }
  removeEventListener(event: string, cb: () => void): void {
    this.listeners.get(event)?.delete(cb);
  }
  emit(event: string): void {
    for (const cb of this.listeners.get(event) ?? []) cb();
  }
}

describe('NoxAudioEngine, audioDiagnostics & MediaSessionBridge', () => {
  it('normalizes empty or octet-stream MIME types to explicit audio MIME types', () => {
    expect(normalizeAudioMimeType('', 'm4a', 'song.m4a')).toBe('audio/mp4');
    expect(normalizeAudioMimeType('application/octet-stream', 'm4a', 'song.m4a')).toBe('audio/mp4');
    expect(normalizeAudioMimeType('', undefined, 'track.mp3')).toBe('audio/mpeg');
    expect(normalizeAudioMimeType('audio/x-flac', 'flac', 'lossless.flac')).toBe('audio/flac');
    expect(normalizeAudioMimeType('', undefined, 'podcast.ogg')).toBe('audio/ogg');
    expect(normalizeAudioMimeType('audio/x-wav', 'wav', 'sample.wav')).toBe('audio/wav');

    const raw = new Blob([new Uint8Array([1, 2, 3])], { type: 'application/octet-stream' });
    const wrapped = wrapBlobWithNormalizedMime(raw, 'm4a', 'Loser.m4a');
    expect(wrapped.mimeType).toBe('audio/mp4');
    expect(wrapped.blob.type).toBe('audio/mp4');
    expect(wrapped.rawType).toBe('application/octet-stream');
  });

  it('keeps a ring buffer capped at the last 25 audio diagnostic events', () => {
    clearAudioEventLog();
    for (let i = 1; i <= 32; i++) {
      logAudioEvent('info', `evt-${i}`);
    }
    const entries = getAudioEventLog();
    expect(entries).toHaveLength(25);
    expect(entries[0]?.detail).toBe('evt-8');
    expect(entries[24]?.detail).toBe('evt-32');
  });

  it('hot-preloads adjacent track and advances synchronously on ended without awaiting IndexedDB', async () => {
    const audio = new FakeAudioElement();
    let urlCounter = 0;
    const urlManager = new BlobUrlManager({
      createObjectURL: () => `blob:hot-${++urlCounter}`,
      revokeObjectURL: vi.fn(),
    });

    const tracks = new Map<string, Track>([
      ['t1', makeTrack('t1', 'First')],
      ['t2', makeTrack('t2', 'Second')],
      ['t3', makeTrack('t3', 'Third')],
    ]);

    const loadAudioBlob = vi.fn(async () => new Blob(['audio'], { type: 'audio/mp4' }));

    const engine = new NoxAudioEngine({
      createAudioElement: () => audio as unknown as HTMLAudioElement,
      urlManager,
      loadTrack: async (id) => tracks.get(id),
      loadAudioBlob,
      incrementPlayCount: async () => {},
      persistState: async () => {},
      persistSetting: async () => {},
      restoreState: async () => undefined,
      archivePrevious: async () => {},
    });

    // Throwing UI subscriber must NOT abort playback or auto-advance
    engine.subscribe(() => {
      throw new Error('ui error');
    });

    await engine.playQueue(['t1', 't2', 't3'], 0);
    // Allow background preload of t2 to finish
    await new Promise((r) => setTimeout(r, 20));
    expect(engine.getPreloadedTrackIds()).toContain('t2');

    const playCallsBeforeEnded = audio.play.mock.calls.length;

    // Fire ended twice — must switch synchronously to t2 and call play() immediately
    audio.emit('ended');
    audio.emit('ended');

    expect(engine.getSnapshot().currentTrackId).toBe('t2');
    expect(audio.play.mock.calls.length).toBe(playCallsBeforeEnded + 1);
    // t2 MUST have been served from preload cache (read only once total); the extra call is t3 preloading!
    expect(loadAudioBlob.mock.calls.filter((call) => (call as unknown[])[0] === 't2').length).toBe(1);

    // Wait for t3 preload and test synchronous next()
    await new Promise((r) => setTimeout(r, 20));
    expect(engine.getPreloadedTrackIds()).toContain('t3');
    void engine.next();
    expect(engine.getSnapshot().currentTrackId).toBe('t3');

    engine.dispose();
  });

  it('synchronously re-attaches cached blob URL on play() when src is missing or readyState is 0', async () => {
    const audio = new FakeAudioElement();
    const urlManager = new BlobUrlManager({
      createObjectURL: () => 'blob:resume-1',
      revokeObjectURL: vi.fn(),
    });

    const engine = new NoxAudioEngine({
      createAudioElement: () => audio as unknown as HTMLAudioElement,
      urlManager,
      loadTrack: async (id) => makeTrack(id, 'ResumeSong'),
      loadAudioBlob: async () => new Blob(['audio'], { type: 'audio/mp4' }),
      incrementPlayCount: async () => {},
      persistState: async () => {},
      persistSetting: async () => {},
      restoreState: async () => undefined,
      archivePrevious: async () => {},
    });

    await engine.playTrack('t1');
    engine.pause();

    // Simulate iOS dropping decoded media buffer while paused in background
    audio.removeAttribute('src');
    audio.readyState = 0;

    const playPromise = engine.play();
    expect(audio.getAttribute('src')).toBe('blob:resume-1');
    await playPromise;
    expect(engine.getSnapshot().status).toBe('playing');

    engine.dispose();
  });

  it('handles NotAllowedError without crashing and sets autoplayBlocked', async () => {
    const audio = new FakeAudioElement();
    audio.play = vi.fn(async () => {
      const err = new Error('User gesture required');
      err.name = 'NotAllowedError';
      throw err;
    });

    const engine = new NoxAudioEngine({
      createAudioElement: () => audio as unknown as HTMLAudioElement,
      urlManager: new BlobUrlManager({
        createObjectURL: () => 'blob:na',
        revokeObjectURL: () => {},
      }),
      loadTrack: async (id) => makeTrack(id),
      loadAudioBlob: async () => new Blob(['audio']),
      incrementPlayCount: async () => {},
      persistState: async () => {},
      persistSetting: async () => {},
      restoreState: async () => undefined,
      archivePrevious: async () => {},
    });

    await engine.playTrack('t1');
    expect(engine.getSnapshot().status).toBe('paused');
    expect(engine.getSnapshot().autoplayBlocked).toBe(true);
    engine.dispose();
  });

  it('clears seekbackward/seekforward, allows forced rebind, and rejects non-local artwork URLs', () => {
    const original = Object.getOwnPropertyDescriptor(navigator, 'mediaSession');
    const originalMM = Object.getOwnPropertyDescriptor(globalThis, 'MediaMetadata');
    const setActionHandler = vi.fn((action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      if (action === 'stop' && handler) {
        throw new TypeError('Unsupported action');
      }
    });
    const sessionMock = {
      setActionHandler,
      setPositionState: vi.fn(() => {
        throw new RangeError('Invalid state');
      }),
      metadata: null as unknown,
      playbackState: 'none',
    };
    Object.defineProperty(navigator, 'mediaSession', {
      value: sessionMock,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'MediaMetadata', {
      value: class {
        title?: string;
        artwork?: MediaImage[];
        constructor(init: MediaMetadataInit) {
          this.title = init.title;
          this.artwork = init.artwork ? [...init.artwork] : undefined;
        }
      },
      configurable: true,
    });

    try {
      const bridge = new MediaSessionBridge();
      const cbs = {
        onPlay: () => {},
        onPause: () => {},
        onPreviousTrack: () => {},
        onNextTrack: () => {},
        onSeekTo: () => {},
        onStop: () => {},
      };
      bridge.bindHandlers(cbs, false);
      bridge.bindHandlers(cbs, true); // forceRebind re-applies handlers
      expect(setActionHandler).toHaveBeenCalledWith('seekbackward', null);
      expect(setActionHandler).toHaveBeenCalledWith('seekforward', null);
      expect(setActionHandler.mock.calls.filter(([a]) => a === 'nexttrack').length).toBe(2);

      // Remote HTTP artwork URL must NOT be placed into MediaMetadata offline
      bridge.updateMetadata(makeTrack('t1'), 'https://example.com/cover.jpg', 'image/jpeg');
      expect((sessionMock.metadata as { artwork?: MediaImage[] }).artwork).toBeUndefined();

      // Local blob: artwork URL is kept
      bridge.updateMetadata(makeTrack('t1'), 'blob:local-cover', 'image/jpeg');
      expect((sessionMock.metadata as { artwork?: MediaImage[] }).artwork?.[0]?.src).toBe('blob:local-cover');

      expect(() => bridge.updatePositionState(10, 120, 1)).not.toThrow();
    } finally {
      if (original) Object.defineProperty(navigator, 'mediaSession', original);
      if (originalMM) Object.defineProperty(globalThis, 'MediaMetadata', originalMM);
    }
  });

  it('prefers metadata duration when iOS Safari reports doubled M4A duration', () => {
    expect(resolveEffectiveDuration(446, 223)).toBe(223);
    expect(resolveEffectiveDuration(224.2, 223)).toBe(224.2);
    expect(resolveEffectiveDuration(0, 223)).toBe(223);
    expect(resolveEffectiveDuration(Number.NaN, 223)).toBe(223);
  });

  it('creates strictly ONE primary audio element, unmutes before play(), and preserves user volume > 0', async () => {
    const createSpy = vi.spyOn(document, 'createElement');
    try {
      const defaultEngine = new NoxAudioEngine({
        urlManager: new BlobUrlManager({
          createObjectURL: () => 'blob:single',
          revokeObjectURL: () => {},
        }),
        loadTrack: async (id) => makeTrack(id),
        loadAudioBlob: async () => new Blob(['audio'], { type: 'audio/mp4' }),
        incrementPlayCount: async () => {},
        persistState: async () => {},
        persistSetting: async () => {},
        restoreState: async () => undefined,
        archivePrevious: async () => {},
      });
      const audioCreations = createSpy.mock.calls.filter(
        ([tag]) => String(tag).toLowerCase() === 'audio',
      );
      expect(audioCreations).toHaveLength(1);
      defaultEngine.dispose();
    } finally {
      createSpy.mockRestore();
    }

    // Verify muted=false & volume>0 are restored before play(), while user desktop volume is preserved
    const audio = new FakeAudioElement();
    audio.muted = true;
    audio.volume = 0;
    clearAudioEventLog();

    const engine = new NoxAudioEngine({
      createAudioElement: () => audio as unknown as HTMLAudioElement,
      urlManager: new BlobUrlManager({
        createObjectURL: () => 'blob:assert-unmuted',
        revokeObjectURL: () => {},
      }),
      loadTrack: async (id) => makeTrack(id, 'LoudSong'),
      loadAudioBlob: async () => new Blob(['audio'], { type: 'audio/mp4' }),
      incrementPlayCount: async () => {},
      persistState: async () => {},
      persistSetting: async () => {},
      restoreState: async () => undefined,
      archivePrevious: async () => {},
    });

    await engine.playTrack('t1');
    expect(audio.muted).toBe(false);
    expect(audio.volume).toBe(1);
    expect(getAudioEventLog().some((e) => e.detail.includes('muted=false') && e.detail.includes('vol=1'))).toBe(true);

    // Lower desktop volume intentionally — resume must preserve 0.45 and only unmute
    engine.pause();
    engine.setVolume(0.45);
    audio.muted = true;
    await engine.play();
    expect(audio.muted).toBe(false);
    expect(audio.volume).toBe(0.45);

    engine.dispose();
  });

  it('resumes paused playback directly without resetting valid src and trusts real audio.paused', async () => {
    const audio = new FakeAudioElement();
    let urlNum = 0;
    const engine = new NoxAudioEngine({
      createAudioElement: () => audio as unknown as HTMLAudioElement,
      urlManager: new BlobUrlManager({
        createObjectURL: () => `blob:resume-direct-${++urlNum}`,
        revokeObjectURL: () => {},
      }),
      loadTrack: async (id) => makeTrack(id, 'DirectResume'),
      loadAudioBlob: async () => new Blob(['audio'], { type: 'audio/mp4' }),
      incrementPlayCount: async () => {},
      persistState: async () => {},
      persistSetting: async () => {},
      restoreState: async () => undefined,
      archivePrevious: async () => {},
    });

    await engine.playTrack('t1');
    expect(audio.srcSetCount).toBe(1);
    audio.currentTime = 42.5;
    audio.readyState = 4;

    // Simulate OS-level pause where React snapshot status is still stale 'playing'
    audio.paused = true;
    await engine.togglePlayPause();
    expect(audio.srcSetCount).toBe(1);
    expect(audio.load).not.toHaveBeenCalled();
    expect(audio.currentTime).toBe(42.5);
    expect(engine.getSnapshot().status).toBe('playing');

    engine.dispose();
  });

  it('reconciles snapshot state on visibilitychange and pageshow', async () => {
    const audio = new FakeAudioElement();
    const engine = new NoxAudioEngine({
      createAudioElement: () => audio as unknown as HTMLAudioElement,
      urlManager: new BlobUrlManager({
        createObjectURL: () => 'blob:vis-sync',
        revokeObjectURL: () => {},
      }),
      loadTrack: async (id) => makeTrack(id, 'VisTrack'),
      loadAudioBlob: async () => new Blob(['audio'], { type: 'audio/mp4' }),
      incrementPlayCount: async () => {},
      persistState: async () => {},
      persistSetting: async () => {},
      restoreState: async () => undefined,
      archivePrevious: async () => {},
    });

    await engine.playTrack('t1');
    expect(engine.getSnapshot().status).toBe('playing');

    // Silent OS pause while backgrounded
    audio.paused = true;
    const origVis = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      expect(engine.getSnapshot().status).toBe('paused');

      // Resumed externally -> pageshow brings snapshot back to playing
      audio.paused = false;
      window.dispatchEvent(new Event('pageshow'));
      expect(engine.getSnapshot().status).toBe('playing');
    } finally {
      if (origVis) Object.defineProperty(document, 'visibilityState', origVis);
    }

    engine.dispose();
  });

  it('recovers once from revoked/error blob URL by minting a fresh normalized blob URL from IndexedDB', async () => {
    const audio = new FakeAudioElement();
    let urlNum = 0;
    let firstPlayAttempt = true;
    audio.play = vi.fn(async () => {
      if (firstPlayAttempt) {
        firstPlayAttempt = false;
        const err = new Error('Revoked blob URL');
        err.name = 'NotSupportedError';
        throw err;
      }
      audio.paused = false;
      audio.emit('play');
    });
    const loadAudioBlob = vi.fn(async () => new Blob(['fresh-audio'], { type: 'application/octet-stream' }));
    clearAudioEventLog();

    const engine = new NoxAudioEngine({
      createAudioElement: () => audio as unknown as HTMLAudioElement,
      urlManager: new BlobUrlManager({
        createObjectURL: () => `blob:recover-${++urlNum}`,
        revokeObjectURL: () => {},
      }),
      loadTrack: async (id) => makeTrack(id, 'RecoverSong'),
      loadAudioBlob,
      incrementPlayCount: async () => {},
      persistState: async () => {},
      persistSetting: async () => {},
      restoreState: async () => undefined,
      archivePrevious: async () => {},
    });

    await engine.playTrack('t1');
    expect(loadAudioBlob).toHaveBeenCalledTimes(2);
    expect(audio.getAttribute('src')).toBe('blob:recover-2');
    expect(engine.getSnapshot().status).toBe('playing');
    expect(getAudioEventLog().some((e) => e.detail.includes('recovery:retry'))).toBe(true);

    engine.dispose();
  });

  it('maintains a bounded 5-track preload window {prev2, prev1, current, next1, next2}', async () => {
    const audio = new FakeAudioElement();
    let urlCounter = 0;
    const urlManager = new BlobUrlManager({
      createObjectURL: () => `blob:win-${++urlCounter}`,
      revokeObjectURL: vi.fn(),
    });
    const ids = ['t1', 't2', 't3', 't4', 't5', 't6', 't7'];
    const tracks = new Map<string, Track>(ids.map((id) => [id, makeTrack(id, id)]));

    const engine = new NoxAudioEngine({
      createAudioElement: () => audio as unknown as HTMLAudioElement,
      urlManager,
      loadTrack: async (id) => tracks.get(id),
      loadAudioBlob: async () => new Blob(['audio'], { type: 'audio/mp4' }),
      incrementPlayCount: async () => {},
      persistState: async () => {},
      persistSetting: async () => {},
      restoreState: async () => undefined,
      archivePrevious: async () => {},
    });

    await engine.playQueue(ids, 3); // index 3 => t4
    await new Promise((r) => setTimeout(r, 30));

    const preloadedAtT4 = new Set(engine.getPreloadedTrackIds());
    expect(preloadedAtT4).toEqual(new Set(['t2', 't3', 't4', 't5', 't6']));
    expect(preloadedAtT4.has('t1')).toBe(false);
    expect(preloadedAtT4.has('t7')).toBe(false);

    // Rapid skip to t5 slides window to {t3, t4, t5, t6, t7} and drops t2
    void engine.next();
    await new Promise((r) => setTimeout(r, 30));
    const preloadedAtT5 = new Set(engine.getPreloadedTrackIds());
    expect(preloadedAtT5).toEqual(new Set(['t3', 't4', 't5', 't6', 't7']));
    expect(preloadedAtT5.has('t2')).toBe(false);

    engine.dispose();
  });

  it('persists shuffle toggle and plays Smart Anti-Repeat Shuffle order without re-shuffling', async () => {
    localStorage.removeItem('wavdeck.shuffle');
    localStorage.removeItem('wavdeck.recentTrackPlays');
    try {
      const audio = new FakeAudioElement();
      const tracks = [
        { ...makeTrack('u1', 'Unplayed1'), lastPlayedAt: null },
        { ...makeTrack('u2', 'Unplayed2'), lastPlayedAt: null },
        { ...makeTrack('old', 'Old'), lastPlayedAt: 1000 },
        { ...makeTrack('rec', 'Recent'), lastPlayedAt: 9999999999 },
      ];
      const byId = new Map(tracks.map((t) => [t.id, t]));

      const engine = new NoxAudioEngine({
        createAudioElement: () => audio as unknown as HTMLAudioElement,
        urlManager: new BlobUrlManager({
          createObjectURL: () => 'blob:shuf',
          revokeObjectURL: () => {},
        }),
        loadTrack: async (id) => byId.get(id),
        loadAudioBlob: async () => new Blob(['audio'], { type: 'audio/mp4' }),
        incrementPlayCount: async () => {},
        persistState: async () => {},
        persistSetting: async () => {},
        restoreState: async () => undefined,
        archivePrevious: async () => {},
      });

      engine.toggleShuffle();
      expect(localStorage.getItem('wavdeck.shuffle')).toBe('true');

      await engine.playSmartShuffle(tracks, { type: 'library', label: 'Shuffle Play' });
      const snap = engine.getSnapshot();
      expect(snap.shuffleEnabled).toBe(true);
      expect(snap.queueIndex).toBe(0);
      const qIds = snap.queue.map((i) => i.trackId);
      // Unplayed tracks come first, recent track comes last
      expect(new Set(qIds.slice(0, 2))).toEqual(new Set(['u1', 'u2']));
      expect(qIds[3]).toBe('rec');
      expect(snap.currentTrackId).toBe(qIds[0]);

      engine.dispose();

      // Newly constructed engine reads persisted wavdeck.shuffle immediately
      const engine2 = new NoxAudioEngine({
        createAudioElement: () => new FakeAudioElement() as unknown as HTMLAudioElement,
        urlManager: new BlobUrlManager({
          createObjectURL: () => 'blob:shuf2',
          revokeObjectURL: () => {},
        }),
        loadTrack: async (id) => byId.get(id),
        loadAudioBlob: async () => new Blob(['audio'], { type: 'audio/mp4' }),
        incrementPlayCount: async () => {},
        persistState: async () => {},
        persistSetting: async () => {},
        restoreState: async () => undefined,
        archivePrevious: async () => {},
      });
      expect(engine2.getSnapshot().shuffleEnabled).toBe(true);
      engine2.dispose();
    } finally {
      localStorage.removeItem('wavdeck.shuffle');
      localStorage.removeItem('wavdeck.recentTrackPlays');
    }
  });
});

import { getArtworkRecord, getAudioBlob, getTrackById, recordTrackPlay } from '../../db/tracksRepo';
import {
  archiveCurrentAsPreviousSession,
  loadPlayerState,
  loadSettings,
  savePlayerState,
  saveSetting,
} from '../../db/stateRepo';
import {
  EMPTY_SOURCE_CONTEXT,
  type NoxPlayerAPI,
  type PlaybackError,
  type PlaybackStatus,
  type PlayerSnapshot,
  type PlayerStateRecord,
  type PlayerTimeSnapshot,
  type RepeatMode,
  type SourceContext,
  type Track,
} from '../../types/domain';
import { BlobUrlManager, blobUrlManager } from '../media/blobUrlManager';
import {
  appendToQueue,
  buildQueue,
  clearQueueState,
  createQueueItem,
  insertPlayNext,
  moveQueueItem,
  readPersistedShuffle,
  removeQueueItem,
  removeTrackFromQueue,
  resolveNextIndex,
  resolvePreviousAction,
  smartAntiRepeatShuffle,
  toggleShuffleState,
  writePersistedShuffle,
  type QueueState,
} from '../queue/queueManager';
import {
  ensurePlaybackAudioSession,
  logAudioEvent,
  wrapBlobWithNormalizedMime,
} from './audioDiagnostics';
import { MediaSessionBridge } from './mediaSession';
import {
  addListeningSeconds,
  getRecentTrackPlayMap,
  recordRecentTrackPlay,
} from '../stats/replayStats';

export interface AudioEngineDependencies {
  createAudioElement?: () => HTMLAudioElement;
  urlManager?: BlobUrlManager;
  mediaSession?: MediaSessionBridge;
  loadTrack?: (trackId: string) => Promise<Track | undefined>;
  loadAudioBlob?: (trackId: string) => Promise<Blob | undefined>;
  loadArtworkBlob?: (artworkId: string) => Promise<{ blob: Blob; mimeType: string } | undefined>;
  incrementPlayCount?: (trackId: string) => Promise<void>;
  persistState?: (state: Omit<PlayerStateRecord, 'updatedAt'>) => Promise<void>;
  persistSetting?: typeof saveSetting;
  restoreState?: (id: 'current' | 'previous') => Promise<PlayerStateRecord | undefined>;
  archivePrevious?: () => Promise<void>;
  seekStepSeconds?: number;
}

interface PreloadedTrackEntry {
  track: Track;
  url: string;
  mimeType: string;
  rawBlobType: string;
  size: number;
}

const TIME_PERSIST_INTERVAL_MS = 5_000;

/**
 * Guards against the iOS Safari WebKit M4A/HE-AAC bug where `audio.duration`
 * reports an inflated/doubled value (e.g. 7:26 instead of 3:43).
 * Prefers accurate parsed metadata duration when `audio.duration` is missing
 * or >= 1.45x larger than metadata duration.
 */
export function resolveEffectiveDuration(
  audioDuration: number,
  metadataDuration: number,
): number {
  const validAudio = Number.isFinite(audioDuration) && audioDuration > 0;
  const validMeta = Number.isFinite(metadataDuration) && metadataDuration > 0;
  if (!validAudio) return validMeta ? metadataDuration : 0;
  if (validMeta && audioDuration >= metadataDuration * 1.45) {
    return metadataDuration;
  }
  return audioDuration;
}

/**
 * Core Wavdeck playback engine.
 *
 * CRITICAL iOS / OFFLINE RELIABILITY GUARANTEES:
 * - Uses STRICTLY ONE single primary persistent HTMLAudioElement (no secondary muted
 *   elements competing for iOS Safari's gesture-unlocked audio route).
 * - Asserts `audio.muted = false` and preserves intentional user volume (> 0) before every `.play()`.
 * - ZERO Web Audio API / AudioContext / createMediaElementSource().
 * - Hot-preloads a bounded 5-track window `{prev2, prev1, current, next1, next2}` with
 *   explicit normalized MIME types so rapid Control Center skips & `ended` swap
 *   synchronously onto cached `blob:` URLs and call `.play()` immediately WITHOUT
 *   awaiting IndexedDB.
 * - Sets `navigator.audioSession.type = 'playback'` where supported, re-applies
 *   MediaSession handlers inside `playing`, and guards every side effect in try/catch.
 */
export class NoxAudioEngine implements NoxPlayerAPI {
  private readonly audio: HTMLAudioElement;
  private readonly urls: BlobUrlManager;
  private readonly mediaSession: MediaSessionBridge;
  private readonly deps: Required<
    Pick<
      AudioEngineDependencies,
      | 'loadTrack'
      | 'loadAudioBlob'
      | 'loadArtworkBlob'
      | 'incrementPlayCount'
      | 'persistState'
      | 'persistSetting'
      | 'restoreState'
      | 'archivePrevious'
    >
  >;

  private initialized = false;
  private disposed = false;
  private loadToken = 0;
  private handledEndForToken = -1;
  private lastEndedHandledAtMs = 0;
  private recoveredPlayForToken = -1;
  private countedPlayForToken = -1;
  private pendingSeekTime: number | null = null;
  private lastPersistMs = 0;
  private lastMediaSessionPosMs = 0;
  private lastTimeSampleSec: number | null = null;
  private accruedListenSec = 0;
  private queueVersion = 0;
  private consecutiveErrorCount = 0;

  /** Hot-preload pool strictly retained to `{prev2, prev1, current, next1, next2}`. */
  private preloadedTracks = new Map<string, PreloadedTrackEntry>();
  private preloadingIds = new Set<string>();

  private queueState: QueueState = {
    queue: [],
    originalQueue: [],
    queueIndex: -1,
    shuffleEnabled: false,
    repeatMode: 'off',
  };

  private snapshot: PlayerSnapshot = {
    status: 'idle',
    currentTrack: null,
    currentTrackId: null,
    duration: 0,
    repeatMode: 'off',
    shuffleEnabled: false,
    volume: 1,
    muted: false,
    queue: [],
    queueIndex: -1,
    sourceContext: EMPTY_SOURCE_CONTEXT,
    error: null,
    autoplayBlocked: false,
    previousSession: null,
    queueVersion: 0,
  };

  private timeSnapshot: PlayerTimeSnapshot = {
    currentTime: 0,
    duration: 0,
  };

  private stateListeners = new Set<() => void>();
  private timeListeners = new Set<() => void>();

  private readonly onAudioPlay = () => {
    this.consecutiveErrorCount = 0;
    this.lastTimeSampleSec = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
    logAudioEvent('play', `${this.snapshot.currentTrack?.title ?? 'unknown'} (${this.getAudioRouteState()})`);
    try {
      if (this.snapshot.currentTrackId) {
        recordRecentTrackPlay(this.snapshot.currentTrackId);
      }
    } catch {
      // Never allow recency tracking to interrupt playback
    }
    this.updateSnapshot({ status: 'playing', error: null, autoplayBlocked: false });
    this.mediaSession.updatePlaybackState('playing');
    this.syncMediaSessionPosition(true);
    this.scheduleAdjacentPreload();
  };

  private readonly onAudioPlaying = () => {
    logAudioEvent('playing', `${this.snapshot.currentTrack?.title ?? 'unknown'} (${this.getAudioRouteState()})`);
    // Re-apply ALL Media Session handlers after playback actually starts on iOS Safari
    // so Control Center / Lock Screen retains play/pause/prev/next without +-10s skip icons.
    this.bindMediaSession(true);
    this.mediaSession.updatePlaybackState('playing');
    this.syncMediaSessionPosition(true);
  };

  private readonly onAudioPause = () => {
    if (this.snapshot.status === 'loading' || this.snapshot.status === 'error') return;
    if (this.snapshot.currentTrackId) {
      logAudioEvent('pause', `${this.snapshot.currentTrack?.title ?? 'unknown'} (t=${this.timeSnapshot.currentTime.toFixed(1)}s, ${this.getAudioRouteState()})`);
      this.updateSnapshot({ status: 'paused' });
      this.mediaSession.updatePlaybackState('paused');
      this.persistPlayerStateNow();
    }
  };

  private readonly onAudioEnded = () => {
    const now = Date.now();
    if (
      this.handledEndForToken === this.loadToken ||
      (this.lastEndedHandledAtMs > 0 && now - this.lastEndedHandledAtMs < 250)
    ) {
      return;
    }
    this.handledEndForToken = this.loadToken;
    this.lastEndedHandledAtMs = now;
    logAudioEvent('ended', `${this.snapshot.currentTrack?.title ?? 'unknown'}`);
    this.maybeRecordPlay(true);
    this.advanceAfterEndedSync();
  };

  private readonly onAudioLoadedMetadata = () => {
    const dur = resolveEffectiveDuration(
      this.audio.duration,
      this.snapshot.currentTrack?.duration ?? 0,
    );

    if (this.pendingSeekTime !== null && dur > 0) {
      const clamped = Math.max(0, Math.min(this.pendingSeekTime, dur));
      try {
        this.audio.currentTime = clamped;
      } catch {
        // Ignore if browser rejects early seek
      }
      this.pendingSeekTime = null;
      this.updateTime(clamped, dur);
    } else {
      this.updateTime(this.audio.currentTime || 0, dur);
    }

    if (dur !== this.snapshot.duration) {
      this.updateSnapshot({ duration: dur });
    }
    this.syncMediaSessionPosition(true);
  };

  private readonly onAudioDurationChange = () => {
    const dur = resolveEffectiveDuration(
      this.audio.duration,
      this.snapshot.currentTrack?.duration ?? this.snapshot.duration,
    );
    if (dur !== this.snapshot.duration) {
      this.updateSnapshot({ duration: dur });
      this.updateTime(this.audio.currentTime || 0, dur);
      this.syncMediaSessionPosition(true);
    }
  };

  private readonly onAudioTimeUpdate = () => {
    const cur = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
    const dur = resolveEffectiveDuration(
      this.audio.duration,
      this.snapshot.currentTrack?.duration ?? this.snapshot.duration,
    );
    try {
      if (this.lastTimeSampleSec !== null && this.snapshot.status === 'playing') {
        const delta = cur - this.lastTimeSampleSec;
        if (delta > 0 && delta <= 5) {
          this.accruedListenSec += delta;
          if (this.accruedListenSec >= 5) {
            addListeningSeconds(this.accruedListenSec);
            this.accruedListenSec = 0;
          }
        }
      }
    } catch {
      this.accruedListenSec = 0;
    }
    this.lastTimeSampleSec = cur;
    this.updateTime(cur, dur);
    this.maybeRecordPlay(false);
    this.syncMediaSessionPosition(false);

    const now = Date.now();
    if (now - this.lastPersistMs >= TIME_PERSIST_INTERVAL_MS) {
      this.persistPlayerStateNow();
    }
  };

  private readonly onAudioSeeked = () => {
    const cur = Number.isFinite(this.audio.currentTime) ? this.audio.currentTime : 0;
    this.updateTime(cur, this.snapshot.duration);
    this.syncMediaSessionPosition(true);
    this.persistPlayerStateNow();
  };

  private readonly onAudioError = () => {
    // Ignore spurious error when no src is loaded
    if (!this.snapshot.currentTrackId || !this.audio.getAttribute('src')) return;
    const mediaError = this.audio.error;
    const cached = this.preloadedTracks.get(this.snapshot.currentTrackId);
    const err = this.mapMediaError(mediaError, this.snapshot.currentTrackId);
    logAudioEvent(
      'error',
      `${this.snapshot.currentTrack?.title ?? this.snapshot.currentTrackId} code=${mediaError?.code ?? '?'} mime=${cached?.mimeType ?? '?'} raw=${cached?.rawBlobType ?? '?'} ${this.getAudioRouteState()}`,
    );
    this.consecutiveErrorCount++;
    this.updateSnapshot({ status: 'error', error: err });
    this.mediaSession.updatePlaybackState('paused');
  };

  private readonly onVisibilityChange = () => {
    if (typeof document === 'undefined') return;
    if (document.visibilityState === 'hidden') {
      this.persistPlayerStateNow();
    } else if (document.visibilityState === 'visible') {
      this.reconcileElementState('visibility');
    }
  };

  private readonly onPageHide = () => {
    this.persistPlayerStateNow();
  };

  private readonly onPageShow = () => {
    this.reconcileElementState('pageshow');
  };

  constructor(options: AudioEngineDependencies = {}) {
    this.audio = options.createAudioElement
      ? options.createAudioElement()
      : document.createElement('audio');
    this.audio.preload = 'auto';
    this.audio.setAttribute('playsinline', 'true');

    const persistedShuffle = readPersistedShuffle();
    if (persistedShuffle !== null) {
      this.queueState = { ...this.queueState, shuffleEnabled: persistedShuffle };
      this.snapshot = { ...this.snapshot, shuffleEnabled: persistedShuffle };
    }

    this.urls = options.urlManager ?? blobUrlManager;
    this.mediaSession = options.mediaSession ?? new MediaSessionBridge();

    this.deps = {
      loadTrack: options.loadTrack ?? ((id) => getTrackById(id)),
      loadAudioBlob:
        options.loadAudioBlob ??
        (async (id) => {
          const rec = await getAudioBlob(id);
          return rec?.blob;
        }),
      loadArtworkBlob:
        options.loadArtworkBlob ??
        (async (artworkId) => {
          const rec = await getArtworkRecord(artworkId);
          return rec ? { blob: rec.blob, mimeType: rec.mimeType } : undefined;
        }),
      incrementPlayCount: options.incrementPlayCount ?? ((id) => recordTrackPlay(id)),
      persistState: options.persistState ?? ((state) => savePlayerState(state)),
      persistSetting: options.persistSetting ?? saveSetting,
      restoreState: options.restoreState ?? ((id) => loadPlayerState(id)),
      archivePrevious: options.archivePrevious ?? (() => archiveCurrentAsPreviousSession()),
    };

    this.bindEvents();
    this.bindMediaSession(false);
  }

  private getAudioRouteState(): string {
    return `muted=${Boolean(this.audio.muted)} vol=${Number.isFinite(this.audio.volume) ? this.audio.volume : '?'} rs=${this.audio.readyState}`;
  }

  private ensureAudibleRoute(): void {
    try {
      if (this.audio.muted) {
        this.audio.muted = false;
      }
      if (!Number.isFinite(this.audio.volume) || this.audio.volume <= 0) {
        const target =
          Number.isFinite(this.snapshot.volume) && this.snapshot.volume > 0
            ? Math.min(1, this.snapshot.volume)
            : 1;
        this.audio.volume = target;
      }
    } catch {
      // iOS Safari may ignore programmatic volume assignment while muted remains writable
    }
  }

  private reconcileElementState(reason: string): void {
    if (this.disposed || !this.snapshot.currentTrackId) return;
    const hasSrc = Boolean(this.audio.getAttribute('src'));
    const hasErr = Boolean(this.audio.error);
    const actuallyPlaying = hasSrc && !hasErr && !this.audio.paused && !this.audio.ended;
    const cur = Number.isFinite(this.audio.currentTime)
      ? this.audio.currentTime
      : this.timeSnapshot.currentTime;
    const dur = resolveEffectiveDuration(
      this.audio.duration,
      this.snapshot.currentTrack?.duration ?? this.snapshot.duration,
    );
    this.updateTime(cur, dur);
    const nextStatus: PlaybackStatus = hasErr
      ? 'error'
      : actuallyPlaying
        ? 'playing'
        : 'paused';
    logAudioEvent(
      'info',
      `reconcile:${reason} status=${nextStatus} paused=${Boolean(this.audio.paused)} t=${cur.toFixed(1)}s (${this.getAudioRouteState()})`,
    );
    if (nextStatus !== this.snapshot.status) {
      this.updateSnapshot({ status: nextStatus });
    }
    this.mediaSession.updatePlaybackState(nextStatus === 'playing' ? 'playing' : 'paused');
    this.syncMediaSessionPosition(true);
  }

  private bindEvents(): void {
    this.audio.addEventListener('play', this.onAudioPlay);
    this.audio.addEventListener('playing', this.onAudioPlaying);
    this.audio.addEventListener('pause', this.onAudioPause);
    this.audio.addEventListener('ended', this.onAudioEnded);
    this.audio.addEventListener('loadedmetadata', this.onAudioLoadedMetadata);
    this.audio.addEventListener('durationchange', this.onAudioDurationChange);
    this.audio.addEventListener('timeupdate', this.onAudioTimeUpdate);
    this.audio.addEventListener('seeked', this.onAudioSeeked);
    this.audio.addEventListener('error', this.onAudioError);

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.onPageHide);
      window.addEventListener('pageshow', this.onPageShow);
    }
  }

  private bindMediaSession(forceRebind: boolean): void {
    this.mediaSession.bindHandlers(
      {
        onPlay: () => {
          logAudioEvent('play', 'remote:mediasession');
          void this.play();
        },
        onPause: () => {
          logAudioEvent('pause', 'remote:mediasession');
          this.pause();
        },
        onPreviousTrack: () => {
          logAudioEvent('previoustrack', 'remote:mediasession');
          void this.previous();
        },
        onNextTrack: () => {
          logAudioEvent('nexttrack', 'remote:mediasession');
          void this.next();
        },
        onSeekTo: (seconds) => {
          logAudioEvent('seekto', `remote:${seconds.toFixed(1)}s`);
          this.seek(seconds);
        },
        onStop: () => {
          this.pause();
          this.seek(0);
          this.mediaSession.updatePlaybackState('none');
        },
      },
      forceRebind,
    );
  }

  /**
   * Restores saved settings and last playback session WITHOUT auto-playing audio.
   */
  async init(): Promise<void> {
    if (this.initialized || this.disposed) return;
    this.initialized = true;

    try {
      const [settings, currentSaved, previousSaved] = await Promise.all([
        loadSettings(),
        this.deps.restoreState('current'),
        this.deps.restoreState('previous'),
      ]);

      this.applyAudioVolume(settings.volume, settings.muted);

      const persistedShuffle = readPersistedShuffle();
      const resolvedShuffle =
        persistedShuffle !== null
          ? persistedShuffle
          : (currentSaved?.shuffleEnabled ?? settings.shuffleEnabled);

      this.queueState = {
        ...this.queueState,
        repeatMode: currentSaved?.repeatMode ?? settings.repeatMode,
        shuffleEnabled: resolvedShuffle,
      };

      this.updateSnapshot({
        volume: settings.volume,
        muted: settings.muted,
        repeatMode: this.queueState.repeatMode,
        shuffleEnabled: this.queueState.shuffleEnabled,
        previousSession: previousSaved ?? null,
      });

      if (currentSaved && currentSaved.currentTrackId && currentSaved.queue.length > 0) {
        const track = await this.deps.loadTrack(currentSaved.currentTrackId);
        if (track) {
          this.queueState = {
            queue: currentSaved.queue,
            originalQueue:
              currentSaved.originalQueue.length > 0
                ? currentSaved.originalQueue
                : currentSaved.queue,
            queueIndex: Math.max(0, Math.min(currentSaved.queueIndex, currentSaved.queue.length - 1)),
            repeatMode: currentSaved.repeatMode,
            shuffleEnabled: resolvedShuffle,
          };
          this.queueVersion++;
          this.pendingSeekTime = currentSaved.currentTime;
          this.updateSnapshot({
            currentTrack: track,
            currentTrackId: track.id,
            duration: track.duration,
            queue: this.queueState.queue,
            queueIndex: this.queueState.queueIndex,
            sourceContext: currentSaved.sourceContext ?? EMPTY_SOURCE_CONTEXT,
            status: 'paused',
            queueVersion: this.queueVersion,
          });
          this.updateTime(currentSaved.currentTime, track.duration);
          await this.loadTrackMedia(track, {
            autoplay: false,
            startTime: currentSaved.currentTime,
          });
        }
      }
    } catch {
      // Initialization failure should never crash the app shell
    }
  }

  getSnapshot = (): PlayerSnapshot => this.snapshot;

  getTimeSnapshot = (): PlayerTimeSnapshot => this.timeSnapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  };

  subscribeTime = (listener: () => void): (() => void) => {
    this.timeListeners.add(listener);
    return () => this.timeListeners.delete(listener);
  };

  private updateSnapshot(patch: Partial<PlayerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.stateListeners) {
      try {
        listener();
      } catch {
        // Never allow a UI subscriber error to interrupt playback or auto-advance
      }
    }
  }

  private updateTime(currentTime: number, duration: number): void {
    const safeCur = Number.isFinite(currentTime) && currentTime >= 0 ? currentTime : 0;
    const safeDur = Number.isFinite(duration) && duration >= 0 ? duration : 0;
    if (this.timeSnapshot.currentTime === safeCur && this.timeSnapshot.duration === safeDur) {
      return;
    }
    this.timeSnapshot = { currentTime: safeCur, duration: safeDur };
    for (const listener of this.timeListeners) {
      try {
        listener();
      } catch {
        // Never allow a UI subscriber error to interrupt playback
      }
    }
  }

  private applyAudioVolume(volume: number, muted: boolean): void {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 1));
    try {
      this.audio.volume = clamped;
      this.audio.muted = muted;
    } catch {
      // iOS Safari may ignore programmatic volume changes
    }
  }

  private mapMediaError(error: MediaError | null, trackId: string | null): PlaybackError {
    if (!error) {
      return {
        code: 'UNKNOWN',
        message: 'Playback failed unexpectedly.',
        trackId,
        recoverable: true,
      };
    }
    switch (error.code) {
      case 1:
        return {
          code: 'ABORTED',
          message: 'Playback was interrupted.',
          trackId,
          recoverable: true,
        };
      case 2:
        return {
          code: 'NETWORK',
          message: 'Failed to read audio data from local storage.',
          trackId,
          recoverable: true,
        };
      case 3:
        return {
          code: 'DECODE',
          message: 'This audio file could not be decoded. It may be corrupted or use an unsupported codec variant.',
          trackId,
          recoverable: false,
        };
      case 4:
        return {
          code: 'UNSUPPORTED',
          message: 'This audio format is not supported by this browser/device.',
          trackId,
          recoverable: false,
        };
      default:
        return {
          code: 'UNKNOWN',
          message: 'Unable to play this track.',
          trackId,
          recoverable: true,
        };
    }
  }

  private maybeRecordPlay(forceFromEnd: boolean): void {
    if (!this.snapshot.currentTrackId) return;
    if (this.countedPlayForToken === this.loadToken) return;
    const dur = this.snapshot.duration;
    const threshold = dur > 0 ? Math.min(30, dur * 0.5) : 15;
    if (forceFromEnd || this.timeSnapshot.currentTime >= threshold) {
      this.countedPlayForToken = this.loadToken;
      try {
        void this.deps.incrementPlayCount(this.snapshot.currentTrackId).catch(() => {});
      } catch {
        // Guard against synchronous throw
      }
    }
  }

  private syncMediaSessionPosition(force: boolean): void {
    const now = Date.now();
    if (!force && now - this.lastMediaSessionPosMs < 1_000) return;
    this.lastMediaSessionPosMs = now;
    try {
      this.mediaSession.updatePositionState(
        this.timeSnapshot.currentTime,
        this.timeSnapshot.duration,
        this.audio.playbackRate || 1,
      );
    } catch {
      // Never break playback
    }
  }

  private persistPlayerStateNow(): void {
    this.lastPersistMs = Date.now();
    try {
      void this.deps
        .persistState({
          id: 'current',
          currentTrackId: this.snapshot.currentTrackId,
          queue: this.queueState.queue,
          originalQueue: this.queueState.originalQueue,
          queueIndex: this.queueState.queueIndex,
          currentTime: this.timeSnapshot.currentTime,
          repeatMode: this.queueState.repeatMode,
          shuffleEnabled: this.queueState.shuffleEnabled,
          sourceContext: this.snapshot.sourceContext,
        })
        .catch(() => {});
    } catch {
      // Guard against synchronous throw
    }
  }

  /* ------------------------------------------------------------------------
   * HOT-PRELOAD CACHE: Bounded 5-track window `{ prev2, prev1, current, next1, next2 }`
   * ---------------------------------------------------------------------- */

  private getPreloadWindow(): { keep: Set<string>; orderedToPreload: string[] } {
    const queue = this.queueState.queue;
    const len = queue.length;
    const idx = this.queueState.queueIndex;
    const currentId =
      (idx >= 0 && idx < len ? queue[idx]?.trackId : null) ?? this.snapshot.currentTrackId;

    const keep = new Set<string>();
    const orderedToPreload: string[] = [];

    if (currentId) keep.add(currentId);

    const resolveOffsetId = (offset: number): string | null => {
      if (len === 0 || idx < 0 || idx >= len) return null;
      const candidate = idx + offset;
      if (candidate >= 0 && candidate < len) {
        return queue[candidate]?.trackId ?? null;
      }
      if (this.queueState.repeatMode === 'all') {
        const wrapped = ((candidate % len) + len) % len;
        return queue[wrapped]?.trackId ?? null;
      }
      return null;
    };

    // Priority order: immediately adjacent tracks first, then +/-2 for rapid Control Center skips
    for (const offset of [1, -1, 2, -2]) {
      const id = resolveOffsetId(offset);
      if (!id) continue;
      if (!keep.has(id)) {
        keep.add(id);
        orderedToPreload.push(id);
      }
    }

    return { keep, orderedToPreload };
  }

  private prunePreloadPool(): void {
    const { keep } = this.getPreloadWindow();

    for (const id of Array.from(this.preloadedTracks.keys())) {
      if (!keep.has(id)) {
        this.preloadedTracks.delete(id);
      }
    }
    this.urls.retainAudioUrls(keep);
  }

  private scheduleAdjacentPreload(): void {
    if (this.disposed) return;
    const { orderedToPreload } = this.getPreloadWindow();
    this.prunePreloadPool();

    for (const id of orderedToPreload) {
      void this.preloadTrackById(id);
    }
  }

  private async preloadTrackById(trackId: string): Promise<void> {
    if (this.disposed) return;
    if (this.preloadedTracks.has(trackId)) return;
    if (this.preloadingIds.has(trackId)) return;
    this.preloadingIds.add(trackId);

    try {
      const [track, rawBlob] = await Promise.all([
        this.deps.loadTrack(trackId),
        this.deps.loadAudioBlob(trackId),
      ]);
      if (this.disposed || !track || !rawBlob || rawBlob.size === 0) return;

      // Ensure track is still within the 5-track window before committing URL to pool
      if (!this.getPreloadWindow().keep.has(trackId)) return;

      const { blob, mimeType, rawType } = wrapBlobWithNormalizedMime(
        rawBlob,
        track.format,
        track.originalFilename,
      );
      const url = this.urls.prepareAudioUrl(blob);
      if (!this.getPreloadWindow().keep.has(trackId) || this.disposed) {
        this.urls.discardUnusedAudioUrl(url);
        return;
      }

      this.urls.setPreloadedAudioUrl(trackId, url);
      this.preloadedTracks.set(trackId, {
        track,
        url,
        mimeType,
        rawBlobType: rawType,
        size: blob.size,
      });

      logAudioEvent('preload-ready', `${track.title} mime=${mimeType} raw=${rawType}`);
    } catch {
      // Preload errors are non-fatal; real transition falls back cleanly
    } finally {
      this.preloadingIds.delete(trackId);
    }
  }

  /**
   * SYNCHRONOUSLY swaps the primary `<audio>` element onto a hot-preloaded `blob:` URL
   * and immediately invokes `.play()` with ZERO `await` calls before play().
   */
  private activatePreloadedSync(
    entry: PreloadedTrackEntry,
    options: { autoplay: boolean; startTime?: number; queueIndex?: number },
  ): void {
    const token = ++this.loadToken;
    this.handledEndForToken = -1;
    this.recoveredPlayForToken = -1;
    this.countedPlayForToken = -1;
    this.pendingSeekTime = options.startTime ?? 0;

    if (typeof options.queueIndex === 'number') {
      this.queueState = { ...this.queueState, queueIndex: options.queueIndex };
      this.queueVersion++;
    }

    ensurePlaybackAudioSession();

    this.audio.src = entry.url;
    this.urls.commitAudioUrl(entry.url, entry.track.id);
    if (options.autoplay) {
      this.ensureAudibleRoute();
    } else {
      try {
        this.audio.load();
      } catch {
        // Ignore
      }
    }

    this.updateSnapshot({
      currentTrack: entry.track,
      currentTrackId: entry.track.id,
      duration: entry.track.duration,
      queue: this.queueState.queue,
      queueIndex: this.queueState.queueIndex,
      queueVersion: this.queueVersion,
      status: options.autoplay ? 'loading' : 'paused',
      error: null,
      autoplayBlocked: false,
    });
    this.updateTime(options.startTime ?? 0, entry.track.duration);

    if (options.autoplay) {
      // Call play() IMMEDIATELY inside the same synchronous turn as `ended` / remote command!
      void this.attemptPlay(token);
    } else {
      this.mediaSession.updatePlaybackState('paused');
    }

    // Non-blocking side effects AFTER play() has already been kicked off
    void this.syncMediaSessionTrack(entry.track, token);
    this.persistPlayerStateNow();
    this.scheduleAdjacentPreload();
  }

  private async loadTrackMedia(
    track: Track,
    options: { autoplay: boolean; startTime?: number },
  ): Promise<void> {
    const cached = this.preloadedTracks.get(track.id);
    if (cached) {
      logAudioEvent('preload-hit', `${track.title} (${this.getAudioRouteState()})`);
      this.activatePreloadedSync(
        { ...cached, track },
        { autoplay: options.autoplay, startTime: options.startTime },
      );
      return;
    }

    const token = ++this.loadToken;
    this.handledEndForToken = -1;
    this.recoveredPlayForToken = -1;
    this.countedPlayForToken = -1;
    this.pendingSeekTime = options.startTime ?? 0;

    ensurePlaybackAudioSession();

    this.updateSnapshot({
      currentTrack: track,
      currentTrackId: track.id,
      duration: track.duration,
      status: options.autoplay ? 'loading' : 'paused',
      error: null,
      autoplayBlocked: false,
    });
    this.updateTime(options.startTime ?? 0, track.duration);

    let rawBlob: Blob | undefined;
    try {
      rawBlob = await this.deps.loadAudioBlob(track.id);
    } catch {
      if (token !== this.loadToken) return;
      logAudioEvent('error', `IDB read failed: ${track.title}`);
      this.updateSnapshot({
        status: 'error',
        error: {
          code: 'STORAGE_READ',
          message: 'Failed to read audio file from IndexedDB.',
          trackId: track.id,
          recoverable: true,
        },
      });
      return;
    }

    if (token !== this.loadToken || this.disposed) return;

    if (!rawBlob || rawBlob.size === 0) {
      logAudioEvent('error', `missing/0-byte blob: ${track.title}`);
      this.updateSnapshot({
        status: 'error',
        error: {
          code: 'MISSING_BLOB',
          message: 'Audio data for this track is missing on this device.',
          trackId: track.id,
          recoverable: false,
        },
      });
      this.mediaSession.updatePlaybackState('paused');
      return;
    }

    const { blob, mimeType, rawType } = wrapBlobWithNormalizedMime(
      rawBlob,
      track.format,
      track.originalFilename,
    );
    const newUrl = this.urls.prepareAudioUrl(blob);
    if (token !== this.loadToken || this.disposed) {
      this.urls.discardUnusedAudioUrl(newUrl);
      return;
    }

    this.urls.setPreloadedAudioUrl(track.id, newUrl);
    this.preloadedTracks.set(track.id, {
      track,
      url: newUrl,
      mimeType,
      rawBlobType: rawType,
      size: blob.size,
    });

    this.audio.src = newUrl;
    this.urls.commitAudioUrl(newUrl, track.id);
    if (!options.autoplay) {
      try {
        this.audio.load();
      } catch {
        // Ignore
      }
    }

    void this.syncMediaSessionTrack(track, token);

    if (options.autoplay) {
      await this.attemptPlay(token);
    } else {
      this.mediaSession.updatePlaybackState('paused');
    }

    this.persistPlayerStateNow();
    this.scheduleAdjacentPreload();
  }

  private async syncMediaSessionTrack(track: Track, token: number): Promise<void> {
    if (!track.hasArtwork || !track.artworkId) {
      if (token !== this.loadToken) return;
      this.urls.setMediaSessionArtwork(null);
      this.mediaSession.updateMetadata(track, null);
      return;
    }
    try {
      const art = await this.deps.loadArtworkBlob(track.artworkId);
      if (token !== this.loadToken || this.disposed) return;
      if (art && art.blob && art.blob.size > 0) {
        const url = this.urls.setMediaSessionArtwork(art.blob);
        this.mediaSession.updateMetadata(track, url, art.mimeType);
      } else {
        this.urls.setMediaSessionArtwork(null);
        this.mediaSession.updateMetadata(track, null);
      }
    } catch {
      if (token !== this.loadToken) return;
      this.urls.setMediaSessionArtwork(null);
      this.mediaSession.updateMetadata(track, null);
    }
  }

  private attemptPlay(token: number): Promise<void> {
    ensurePlaybackAudioSession();
    this.ensureAudibleRoute();
    let playPromise: Promise<void> | undefined;
    try {
      playPromise = this.audio.play();
    } catch (err) {
      return this.handlePlayError(err, token);
    }
    if (playPromise && typeof playPromise.then === 'function') {
      return playPromise
        .then(() => {
          if (token !== this.loadToken) return;
          this.updateSnapshot({ status: 'playing', error: null, autoplayBlocked: false });
          this.mediaSession.updatePlaybackState('playing');
          this.syncMediaSessionPosition(true);
        })
        .catch((err) => this.handlePlayError(err, token));
    }
    if (token === this.loadToken) {
      this.updateSnapshot({ status: 'playing', error: null, autoplayBlocked: false });
      this.mediaSession.updatePlaybackState('playing');
      this.syncMediaSessionPosition(true);
    }
    return Promise.resolve();
  }

  private async recoverPlaybackWithFreshBlob(
    track: Track,
    token: number,
    resumeTime: number,
  ): Promise<void> {
    try {
      const rawBlob = await this.deps.loadAudioBlob(track.id);
      if (token !== this.loadToken || this.disposed) return;
      if (!rawBlob || rawBlob.size === 0) {
        logAudioEvent('error', `recovery:missing-blob ${track.title}`);
        this.updateSnapshot({
          status: 'error',
          error: {
            code: 'MISSING_BLOB',
            message: 'Audio data for this track is missing on this device.',
            trackId: track.id,
            recoverable: false,
          },
        });
        this.mediaSession.updatePlaybackState('paused');
        return;
      }

      const { blob, mimeType, rawType } = wrapBlobWithNormalizedMime(
        rawBlob,
        track.format,
        track.originalFilename,
      );
      const freshUrl = this.urls.prepareAudioUrl(blob);
      if (token !== this.loadToken || this.disposed) {
        this.urls.discardUnusedAudioUrl(freshUrl);
        return;
      }

      this.urls.setPreloadedAudioUrl(track.id, freshUrl);
      this.preloadedTracks.set(track.id, {
        track,
        url: freshUrl,
        mimeType,
        rawBlobType: rawType,
        size: blob.size,
      });

      this.audio.src = freshUrl;
      this.urls.commitAudioUrl(freshUrl, track.id);
      this.pendingSeekTime = resumeTime > 0 ? resumeTime : null;
      logAudioEvent('src-reattach', `recovery:retry ${track.title} mime=${mimeType} t=${resumeTime.toFixed(1)}s`);
      await this.attemptPlay(token);
    } catch (err) {
      if (token !== this.loadToken) return;
      logAudioEvent('error', `recovery:failed ${track.title}: ${err instanceof Error ? err.message : 'error'}`);
      this.updateSnapshot({
        status: 'error',
        error: {
          code: 'RECOVERY_FAILED',
          message: err instanceof Error ? err.message : 'Unable to recover audio playback.',
          trackId: track.id,
          recoverable: true,
        },
      });
      this.mediaSession.updatePlaybackState('paused');
    }
  }

  private handlePlayError(err: unknown, token: number): Promise<void> {
    if (token !== this.loadToken) return Promise.resolve();
    const name = err && typeof err === 'object' ? (err as { name?: string }).name : '';
    if (name === 'AbortError') {
      logAudioEvent('info', `play() aborted (${this.getAudioRouteState()})`);
      return Promise.resolve();
    }
    logAudioEvent('error', `play() rejected: ${name || 'Error'} ${err instanceof Error ? err.message : ''} (${this.getAudioRouteState()})`);
    if (name === 'NotAllowedError') {
      this.updateSnapshot({ status: 'paused', autoplayBlocked: true });
      this.mediaSession.updatePlaybackState('paused');
      return Promise.resolve();
    }

    // One-shot automatic recovery for evicted/revoked blob URL or media/source errors
    if (this.recoveredPlayForToken !== token && this.snapshot.currentTrack) {
      this.recoveredPlayForToken = token;
      const resumeTime = this.timeSnapshot.currentTime;
      logAudioEvent('src-reattach', `recovery:triggered ${this.snapshot.currentTrack.title} err=${name || 'Error'}`);
      return this.recoverPlaybackWithFreshBlob(this.snapshot.currentTrack, token, resumeTime);
    }

    this.updateSnapshot({
      status: 'error',
      error: {
        code: name || 'PLAY_FAILED',
        message: err instanceof Error ? err.message : 'Unable to start audio playback.',
        trackId: this.snapshot.currentTrackId,
        recoverable: true,
      },
    });
    this.mediaSession.updatePlaybackState('paused');
    return Promise.resolve();
  }

  async play(): Promise<void> {
    if (this.disposed) return;

    ensurePlaybackAudioSession();

    const activeTrackId = this.snapshot.currentTrackId;
    if (!activeTrackId) {
      const currentItem = this.queueState.queue[this.queueState.queueIndex];
      if (currentItem) {
        const cached = this.preloadedTracks.get(currentItem.trackId);
        if (cached) {
          logAudioEvent('preload-hit', `resume:${cached.track.title} (${this.getAudioRouteState()})`);
          this.activatePreloadedSync(cached, { autoplay: true, startTime: 0 });
          return;
        }
        const track = await this.deps.loadTrack(currentItem.trackId);
        if (track) {
          await this.loadTrackMedia(track, { autoplay: true });
        }
      }
      return;
    }

    // Only re-attach or rebuild `src` when missing, unloaded (`readyState === 0`), or in error.
    // On normal Pause -> Play resume with a live blob: URL and `readyState >= 1`, call play() directly!
    const currentSrc = this.audio.getAttribute('src');
    const hasMediaError = this.audio.error !== null;

    if (hasMediaError && this.snapshot.currentTrack) {
      logAudioEvent('src-reattach', `error-recovery:${this.snapshot.currentTrack.title} code=${this.audio.error?.code ?? '?'} (${this.getAudioRouteState()})`);
      this.recoveredPlayForToken = this.loadToken;
      await this.recoverPlaybackWithFreshBlob(
        this.snapshot.currentTrack,
        this.loadToken,
        this.timeSnapshot.currentTime,
      );
      return;
    }

    if (!currentSrc || this.audio.readyState === 0) {
      const cached = this.preloadedTracks.get(activeTrackId);
      const cachedUrl = cached?.url ?? this.urls.getPreloadedAudioUrl(activeTrackId) ?? this.urls.getActiveAudioInfo().url;
      if (cachedUrl) {
        logAudioEvent('src-reattach', `${this.snapshot.currentTrack?.title ?? activeTrackId} (hadSrc=${Boolean(currentSrc)}, ${this.getAudioRouteState()})`);
        this.audio.src = cachedUrl;
        this.urls.commitAudioUrl(cachedUrl, activeTrackId);
        this.pendingSeekTime = this.timeSnapshot.currentTime > 0 ? this.timeSnapshot.currentTime : null;
        await this.attemptPlay(this.loadToken);
        return;
      }
      if (this.snapshot.currentTrack) {
        logAudioEvent('preload-miss', `reattach:${this.snapshot.currentTrack.title} (${this.getAudioRouteState()})`);
        await this.loadTrackMedia(this.snapshot.currentTrack, {
          autoplay: true,
          startTime: this.timeSnapshot.currentTime,
        });
        return;
      }
    }

    // Fast path: live src with readyState >= 1 and no error -> direct resume (no src reset / load())
    await this.attemptPlay(this.loadToken);
  }

  pause(): void {
    try {
      this.audio.pause();
    } catch {
      // Ignore
    }
    if (this.snapshot.currentTrackId && this.snapshot.status !== 'error') {
      this.updateSnapshot({ status: 'paused' });
      this.mediaSession.updatePlaybackState('paused');
      this.persistPlayerStateNow();
    }
  }

  async togglePlayPause(): Promise<void> {
    if (!this.snapshot.currentTrackId && this.queueState.queue.length === 0) {
      return;
    }
    // Never trust stale React/snapshot state when an audio source is attached:
    // read the real HTMLAudioElement.paused flag directly so OS pauses never invert Play/Pause.
    const hasAttachedSrc = Boolean(this.audio.getAttribute('src'));
    const isActuallyPlaying = hasAttachedSrc
      ? !this.audio.paused && !this.audio.ended
      : this.snapshot.status === 'playing';
    if (isActuallyPlaying) {
      this.pause();
    } else {
      await this.play();
    }
  }

  async playTrack(trackId: string, context: SourceContext = EMPTY_SOURCE_CONTEXT): Promise<void> {
    await this.playQueue([trackId], 0, context);
  }

  async playQueue(
    trackIds: string[],
    startIndex: number = 0,
    context: SourceContext = EMPTY_SOURCE_CONTEXT,
  ): Promise<void> {
    if (trackIds.length === 0 || this.disposed) return;

    if (this.snapshot.currentTrackId && this.queueState.queue.length > 0) {
      try {
        void this.deps
          .archivePrevious()
          .then(() => this.deps.restoreState('previous'))
          .then((prev) => {
            if (prev) this.updateSnapshot({ previousSession: prev });
          })
          .catch(() => {});
      } catch {
        // Non-fatal
      }
    }

    this.queueState = buildQueue(
      trackIds,
      startIndex,
      this.queueState.shuffleEnabled,
      this.queueState.repeatMode,
    );
    this.queueVersion++;

    const activeItem = this.queueState.queue[this.queueState.queueIndex];
    if (!activeItem) return;

    this.updateSnapshot({
      queue: this.queueState.queue,
      queueIndex: this.queueState.queueIndex,
      sourceContext: context,
      queueVersion: this.queueVersion,
    });

    const cached = this.preloadedTracks.get(activeItem.trackId);
    if (cached) {
      logAudioEvent('preload-hit', `${cached.track.title} (${this.getAudioRouteState()})`);
      this.activatePreloadedSync(cached, { autoplay: true, startTime: 0 });
      return;
    }

    const track = await this.deps.loadTrack(activeItem.trackId);
    if (!track) return;
    await this.loadTrackMedia(track, { autoplay: true, startTime: 0 });
  }

  /**
   * 1-tap Smart Anti-Repeat Shuffle Play:
   * Builds a fresh queue prioritizing tracks not played recently, persists Shuffle ON
   * in `wavdeck.shuffle`, and starts playing Track 1 immediately (zero extra clicks).
   */
  async playSmartShuffle(
    tracks: Track[],
    context: SourceContext = EMPTY_SOURCE_CONTEXT,
  ): Promise<void> {
    if (tracks.length === 0 || this.disposed) return;

    if (this.snapshot.currentTrackId && this.queueState.queue.length > 0) {
      try {
        void this.deps
          .archivePrevious()
          .then(() => this.deps.restoreState('previous'))
          .then((prev) => {
            if (prev) this.updateSnapshot({ previousSession: prev });
          })
          .catch(() => {});
      } catch {
        // Non-fatal
      }
    }

    const recentMap = getRecentTrackPlayMap();
    const orderedIds = smartAntiRepeatShuffle(
      tracks,
      recentMap,
      Math.random,
      this.snapshot.currentTrackId,
    );
    const firstId = orderedIds[0];
    if (!firstId) return;

    this.queueState = {
      queue: orderedIds.map((id) => createQueueItem(id)),
      originalQueue: tracks.map((t) => createQueueItem(t.id)),
      queueIndex: 0,
      shuffleEnabled: true,
      repeatMode: this.queueState.repeatMode,
    };
    this.queueVersion++;

    writePersistedShuffle(true);
    try {
      void this.deps.persistSetting('shuffleEnabled', true).catch(() => {});
    } catch {
      // Ignore
    }

    this.updateSnapshot({
      shuffleEnabled: true,
      queue: this.queueState.queue,
      queueIndex: 0,
      sourceContext: context,
      queueVersion: this.queueVersion,
    });

    const cached = this.preloadedTracks.get(firstId);
    if (cached) {
      logAudioEvent('preload-hit', `smart-shuffle:${cached.track.title} (${this.getAudioRouteState()})`);
      this.activatePreloadedSync(cached, { autoplay: true, startTime: 0 });
      return;
    }

    const firstTrack =
      tracks.find((t) => t.id === firstId) ?? (await this.deps.loadTrack(firstId));
    if (!firstTrack) return;
    await this.loadTrackMedia(firstTrack, { autoplay: true, startTime: 0 });
  }

  /**
   * Transitions synchronously if target track is hot-preloaded (zero `await` before `.play()`).
   * Falls back to async IndexedDB read only on a preload miss.
   */
  playQueueIndex(index: number): Promise<void> {
    const item = this.queueState.queue[index];
    if (!item || this.disposed) return Promise.resolve();

    const cached = this.preloadedTracks.get(item.trackId);
    if (cached) {
      logAudioEvent('preload-hit', `${cached.track.title} (idx=${index}, ${this.getAudioRouteState()})`);
      this.activatePreloadedSync(cached, {
        autoplay: true,
        startTime: 0,
        queueIndex: index,
      });
      return Promise.resolve();
    }

    logAudioEvent('preload-miss', `id=${item.trackId} (idx=${index}, ${this.getAudioRouteState()})`);
    this.queueState = { ...this.queueState, queueIndex: index };
    this.queueVersion++;
    this.updateSnapshot({
      queue: this.queueState.queue,
      queueIndex: index,
      queueVersion: this.queueVersion,
    });

    return this.deps.loadTrack(item.trackId).then((track) => {
      if (!track || this.disposed) return;
      return this.loadTrackMedia(track, { autoplay: true, startTime: 0 });
    });
  }

  private advanceAfterEndedSync(): void {
    const nextIdx = resolveNextIndex(this.queueState, 'ended');
    if (nextIdx === null) {
      this.updateSnapshot({ status: 'paused' });
      this.updateTime(0, this.snapshot.duration);
      this.mediaSession.updatePlaybackState('paused');
      this.persistPlayerStateNow();
      return;
    }

    if (nextIdx === this.queueState.queueIndex && this.queueState.repeatMode === 'one') {
      this.handledEndForToken = -1;
      this.countedPlayForToken = -1;
      this.seek(0);
      void this.attemptPlay(this.loadToken);
      return;
    }

    // Prevent infinite skip loops if multiple consecutive tracks are corrupt
    if (this.consecutiveErrorCount >= Math.min(3, this.queueState.queue.length)) {
      this.pause();
      return;
    }

    void this.playQueueIndex(nextIdx);
  }

  next(): Promise<void> {
    const nextIdx = resolveNextIndex(this.queueState, 'manual');
    if (nextIdx === null) {
      this.pause();
      this.seek(0);
      return Promise.resolve();
    }
    return this.playQueueIndex(nextIdx);
  }

  previous(): Promise<void> {
    const action = resolvePreviousAction(this.queueState, this.timeSnapshot.currentTime, 3);
    if (action.action === 'none') return Promise.resolve();
    if (action.action === 'restart') {
      this.seek(0);
      return Promise.resolve();
    }
    return this.playQueueIndex(action.index);
  }

  seek(seconds: number): void {
    const dur = this.snapshot.duration;
    const clamped =
      dur > 0 ? Math.max(0, Math.min(seconds, dur)) : Math.max(0, seconds);
    try {
      if (this.audio.readyState >= 1) {
        this.audio.currentTime = clamped;
      } else {
        this.pendingSeekTime = clamped;
      }
    } catch {
      this.pendingSeekTime = clamped;
    }
    this.lastTimeSampleSec = clamped;
    this.updateTime(clamped, dur);
    this.syncMediaSessionPosition(true);
    this.persistPlayerStateNow();
  }

  seekBy(deltaSeconds: number): void {
    this.seek(this.timeSnapshot.currentTime + deltaSeconds);
  }

  setVolume(volume: number): void {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 1));
    const muted = clamped === 0 ? true : this.snapshot.muted && clamped > 0 ? false : this.snapshot.muted;
    this.applyAudioVolume(clamped, muted);
    this.updateSnapshot({ volume: clamped, muted });
    try {
      void this.deps.persistSetting('volume', clamped).catch(() => {});
      void this.deps.persistSetting('muted', muted).catch(() => {});
    } catch {
      // Ignore
    }
  }

  setMuted(muted: boolean): void {
    this.applyAudioVolume(this.snapshot.volume, muted);
    this.updateSnapshot({ muted });
    try {
      void this.deps.persistSetting('muted', muted).catch(() => {});
    } catch {
      // Ignore
    }
  }

  setRepeatMode(mode: RepeatMode): void {
    this.queueState = { ...this.queueState, repeatMode: mode };
    this.updateSnapshot({ repeatMode: mode });
    try {
      void this.deps.persistSetting('repeatMode', mode).catch(() => {});
    } catch {
      // Ignore
    }
    this.persistPlayerStateNow();
    this.scheduleAdjacentPreload();
  }

  toggleShuffle(): void {
    this.queueState = toggleShuffleState(this.queueState);
    this.queueVersion++;
    writePersistedShuffle(this.queueState.shuffleEnabled);
    this.updateSnapshot({
      shuffleEnabled: this.queueState.shuffleEnabled,
      queue: this.queueState.queue,
      queueIndex: this.queueState.queueIndex,
      queueVersion: this.queueVersion,
    });
    try {
      void this.deps.persistSetting('shuffleEnabled', this.queueState.shuffleEnabled).catch(() => {});
    } catch {
      // Ignore
    }
    this.persistPlayerStateNow();
    this.scheduleAdjacentPreload();
  }

  enqueueNext(trackIds: string | string[]): void {
    const ids = Array.isArray(trackIds) ? trackIds : [trackIds];
    if (ids.length === 0) return;
    const wasEmpty = this.queueState.queue.length === 0;
    this.queueState = insertPlayNext(this.queueState, ids);
    this.queueVersion++;
    this.updateSnapshot({
      queue: this.queueState.queue,
      queueIndex: this.queueState.queueIndex,
      queueVersion: this.queueVersion,
    });
    if (wasEmpty && ids[0]) {
      void this.deps.loadTrack(ids[0]).then((track) => {
        if (track && !this.snapshot.currentTrackId) {
          void this.loadTrackMedia(track, { autoplay: false, startTime: 0 });
        }
      });
    } else {
      this.persistPlayerStateNow();
      this.scheduleAdjacentPreload();
    }
  }

  enqueueEnd(trackIds: string | string[]): void {
    const ids = Array.isArray(trackIds) ? trackIds : [trackIds];
    if (ids.length === 0) return;
    const wasEmpty = this.queueState.queue.length === 0;
    this.queueState = appendToQueue(this.queueState, ids);
    this.queueVersion++;
    this.updateSnapshot({
      queue: this.queueState.queue,
      queueIndex: this.queueState.queueIndex,
      queueVersion: this.queueVersion,
    });
    if (wasEmpty && ids[0]) {
      void this.deps.loadTrack(ids[0]).then((track) => {
        if (track && !this.snapshot.currentTrackId) {
          void this.loadTrackMedia(track, { autoplay: false, startTime: 0 });
        }
      });
    } else {
      this.persistPlayerStateNow();
      this.scheduleAdjacentPreload();
    }
  }

  removeFromQueue(queueItemId: string): void {
    const removedIdx = this.queueState.queue.findIndex((i) => i.queueItemId === queueItemId);
    if (removedIdx === -1) return;
    const removedActive = removedIdx === this.queueState.queueIndex;

    this.queueState = removeQueueItem(this.queueState, queueItemId);
    this.queueVersion++;
    this.updateSnapshot({
      queue: this.queueState.queue,
      queueIndex: this.queueState.queueIndex,
      queueVersion: this.queueVersion,
    });

    if (this.queueState.queue.length === 0) {
      this.stopAndClearActive();
    } else if (removedActive) {
      const replacement = this.queueState.queue[this.queueState.queueIndex];
      if (replacement) {
        const shouldAutoplay = this.snapshot.status === 'playing';
        const cached = this.preloadedTracks.get(replacement.trackId);
        if (cached) {
          this.activatePreloadedSync(cached, { autoplay: shouldAutoplay, startTime: 0 });
        } else {
          void this.deps.loadTrack(replacement.trackId).then((track) => {
            if (track) {
              void this.loadTrackMedia(track, { autoplay: shouldAutoplay, startTime: 0 });
            }
          });
        }
      }
    } else {
      this.persistPlayerStateNow();
      this.scheduleAdjacentPreload();
    }
  }

  moveQueueItem(fromIndex: number, toIndex: number): void {
    this.queueState = moveQueueItem(this.queueState, fromIndex, toIndex);
    this.queueVersion++;
    this.updateSnapshot({
      queue: this.queueState.queue,
      queueIndex: this.queueState.queueIndex,
      queueVersion: this.queueVersion,
    });
    this.persistPlayerStateNow();
    this.scheduleAdjacentPreload();
  }

  clearQueue(): void {
    this.queueState = clearQueueState(this.queueState);
    this.queueVersion++;
    this.stopAndClearActive();
  }

  handleTrackDeleted(trackId: string): void {
    this.handleTracksDeleted([trackId]);
  }

  handleTracksDeleted(trackIds: string[]): void {
    if (trackIds.length === 0) return;
    const deletedSet = new Set(trackIds);
    const wasPlaying =
      this.snapshot.status === 'playing' || this.snapshot.status === 'loading';
    const wasActive =
      this.snapshot.currentTrackId !== null &&
      deletedSet.has(this.snapshot.currentTrackId);

    for (const id of deletedSet) {
      this.preloadedTracks.delete(id);
      this.urls.invalidateArtworkUrl(id);
    }

    let nextState = this.queueState;
    for (const id of deletedSet) {
      nextState = removeTrackFromQueue(nextState, id);
    }

    if (nextState.queue.length === this.queueState.queue.length && !wasActive) {
      this.prunePreloadPool();
      return;
    }

    this.queueState = nextState;
    this.queueVersion++;
    this.updateSnapshot({
      queue: this.queueState.queue,
      queueIndex: this.queueState.queueIndex,
      queueVersion: this.queueVersion,
    });

    if (nextState.queue.length === 0) {
      this.stopAndClearActive();
    } else if (wasActive) {
      this.urls.releaseActiveAudioUrl();
      const replacement = nextState.queue[nextState.queueIndex];
      if (replacement) {
        const cached = this.preloadedTracks.get(replacement.trackId);
        if (cached) {
          this.activatePreloadedSync(cached, { autoplay: wasPlaying, startTime: 0 });
        } else {
          void this.deps.loadTrack(replacement.trackId).then((track) => {
            if (track) {
              void this.loadTrackMedia(track, { autoplay: wasPlaying, startTime: 0 });
            } else {
              this.stopAndClearActive();
            }
          });
        }
      } else {
        this.stopAndClearActive();
      }
    } else {
      this.persistPlayerStateNow();
      this.scheduleAdjacentPreload();
    }
  }

  refreshCurrentTrack(track: Track): void {
    if (this.snapshot.currentTrackId === track.id) {
      this.updateSnapshot({ currentTrack: track });
    }
    const cached = this.preloadedTracks.get(track.id);
    if (cached) {
      this.preloadedTracks.set(track.id, { ...cached, track });
    }
  }

  setSeekStepSeconds(seconds: number): void {
    const safe = [5, 10, 15, 30].includes(seconds) ? seconds : 15;
    try {
      void this.deps.persistSetting('seekStepSeconds', safe).catch(() => {});
    } catch {
      // Ignore
    }
  }

  async restorePreviousSession(): Promise<void> {
    const prev = await this.deps.restoreState('previous');
    if (!prev || !prev.currentTrackId || prev.queue.length === 0) return;

    const track = await this.deps.loadTrack(prev.currentTrackId);
    if (!track) return;

    this.queueState = {
      queue: prev.queue,
      originalQueue: prev.originalQueue.length > 0 ? prev.originalQueue : prev.queue,
      queueIndex: Math.max(0, Math.min(prev.queueIndex, prev.queue.length - 1)),
      repeatMode: prev.repeatMode,
      shuffleEnabled: prev.shuffleEnabled,
    };
    this.queueVersion++;
    this.updateSnapshot({
      queue: this.queueState.queue,
      queueIndex: this.queueState.queueIndex,
      repeatMode: prev.repeatMode,
      shuffleEnabled: prev.shuffleEnabled,
      sourceContext: prev.sourceContext,
      queueVersion: this.queueVersion,
    });
    await this.loadTrackMedia(track, { autoplay: false, startTime: prev.currentTime });
  }

  getPreloadedTrackIds(): string[] {
    return Array.from(this.preloadedTracks.keys());
  }

  /**
   * Read-only accessor strictly for the opt-in foreground Audio Lab DSP graph.
   * When Audio Lab is OFF (the default), nothing connects to this element.
   */
  getAudioElement(): HTMLAudioElement {
    return this.audio;
  }

  private stopAndClearActive(): void {
    this.loadToken++;
    try {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
    } catch {
      // Ignore
    }
    this.preloadedTracks.clear();
    this.urls.releaseAllPreloadedAudioUrls();
    this.urls.releaseActiveAudioUrl();
    this.urls.setMediaSessionArtwork(null);
    this.mediaSession.updateMetadata(null, null);
    this.mediaSession.updatePlaybackState('none');
    this.updateTime(0, 0);
    this.updateSnapshot({
      status: 'idle',
      currentTrack: null,
      currentTrackId: null,
      duration: 0,
      queue: [],
      queueIndex: -1,
      error: null,
      autoplayBlocked: false,
      queueVersion: this.queueVersion,
    });
    this.persistPlayerStateNow();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      if (this.accruedListenSec > 0) {
        addListeningSeconds(this.accruedListenSec);
        this.accruedListenSec = 0;
      }
    } catch {
      this.accruedListenSec = 0;
    }
    this.persistPlayerStateNow();
    this.audio.removeEventListener('play', this.onAudioPlay);
    this.audio.removeEventListener('playing', this.onAudioPlaying);
    this.audio.removeEventListener('pause', this.onAudioPause);
    this.audio.removeEventListener('ended', this.onAudioEnded);
    this.audio.removeEventListener('loadedmetadata', this.onAudioLoadedMetadata);
    this.audio.removeEventListener('durationchange', this.onAudioDurationChange);
    this.audio.removeEventListener('timeupdate', this.onAudioTimeUpdate);
    this.audio.removeEventListener('seeked', this.onAudioSeeked);
    this.audio.removeEventListener('error', this.onAudioError);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.onPageHide);
      window.removeEventListener('pageshow', this.onPageShow);
    }
    this.mediaSession.unbind();
    try {
      this.audio.pause();
    } catch {
      // Ignore
    }
    this.preloadedTracks.clear();
    this.urls.dispose();
  }
}

let singletonEngine: NoxAudioEngine | null = null;

export function getAudioEngine(): NoxAudioEngine {
  if (!singletonEngine) {
    singletonEngine = new NoxAudioEngine();
  }
  return singletonEngine;
}

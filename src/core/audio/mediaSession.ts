import type { Track } from '../../types/domain';

export interface MediaSessionCallbacks {
  onPlay(): void;
  onPause(): void;
  onPreviousTrack(): void;
  onNextTrack(): void;
  onSeekTo(seconds: number): void;
  onStop(): void;
}

/**
 * Accepts only local offline-safe artwork URLs (`blob:` or `data:`) so
 * MediaMetadata never triggers blocking HTTP fetches or fails offline.
 */
function isLocalArtworkUrl(url: string | null | undefined): url is string {
  if (!url || typeof url !== 'string') return false;
  return url.startsWith('blob:') || url.startsWith('data:');
}

/**
 * Feature-detected Media Session API bridge.
 * Safely catches unsupported actions (common across WebKit / older browsers)
 * so lock-screen or Bluetooth setup never crashes playback.
 */
export class MediaSessionBridge {
  private readonly session: MediaSession | null;
  private bound = false;

  constructor() {
    this.session =
      typeof navigator !== 'undefined' && 'mediaSession' in navigator && navigator.mediaSession
        ? navigator.mediaSession
        : null;
  }

  isSupported(): boolean {
    return this.session !== null;
  }

  bindHandlers(callbacks: MediaSessionCallbacks, forceRebind: boolean = false): void {
    if (!this.session) return;
    if (this.bound && !forceRebind) return;
    this.bound = true;

    this.safeSetHandler('play', () => callbacks.onPlay());
    this.safeSetHandler('pause', () => callbacks.onPause());
    this.safeSetHandler('previoustrack', () => callbacks.onPreviousTrack());
    this.safeSetHandler('nexttrack', () => callbacks.onNextTrack());
    this.safeSetHandler('seekto', (details) => {
      if (details && typeof details.seekTime === 'number' && Number.isFinite(details.seekTime)) {
        callbacks.onSeekTo(Math.max(0, details.seekTime));
      }
    });
    // Explicitly clear seekbackward/seekforward so iOS WebKit displays
    // Previous Track / Next Track controls instead of -10s / +10s podcast buttons.
    this.safeSetHandler('seekbackward', null);
    this.safeSetHandler('seekforward', null);
    this.safeSetHandler('stop', () => callbacks.onStop());
  }

  updateMetadata(
    track: Track | null,
    artworkUrl: string | null,
    artworkMimeType: string = 'image/jpeg',
  ): void {
    if (!this.session) return;
    if (!track) {
      try {
        this.session.metadata = null;
      } catch {
        // Ignore
      }
      return;
    }

    if (typeof MediaMetadata === 'undefined') return;

    const safeArtwork: MediaImage[] = isLocalArtworkUrl(artworkUrl)
      ? [{ src: artworkUrl, sizes: '512x512', type: artworkMimeType || 'image/jpeg' }]
      : [];

    try {
      this.session.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album,
        ...(safeArtwork.length > 0 ? { artwork: safeArtwork } : {}),
      });
    } catch {
      // Fallback without artwork so missing/invalid cover art NEVER breaks track switching
      try {
        this.session.metadata = new MediaMetadata({
          title: track.title,
          artist: track.artist,
          album: track.album,
        });
      } catch {
        // Ignore
      }
    }
  }

  updatePlaybackState(state: MediaSessionPlaybackState): void {
    if (!this.session) return;
    try {
      this.session.playbackState = state;
    } catch {
      // Ignore
    }
  }

  updatePositionState(positionSeconds: number, durationSeconds: number, playbackRate: number = 1): void {
    if (!this.session || typeof this.session.setPositionState !== 'function') return;
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return;
    if (!Number.isFinite(positionSeconds) || positionSeconds < 0) return;

    try {
      this.session.setPositionState({
        duration: durationSeconds,
        position: Math.max(0, Math.min(positionSeconds, durationSeconds)),
        playbackRate: Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1,
      });
    } catch {
      // Guard against RangeError when duration updates slightly behind currentTime
    }
  }

  unbind(): void {
    if (!this.session || !this.bound) return;
    this.bound = false;
    const actions: MediaSessionAction[] = [
      'play',
      'pause',
      'previoustrack',
      'nexttrack',
      'seekto',
      'seekbackward',
      'seekforward',
      'stop',
    ];
    for (const action of actions) {
      this.safeSetHandler(action, null);
    }
  }

  private safeSetHandler(
    action: MediaSessionAction,
    handler: MediaSessionActionHandler | null,
  ): void {
    if (!this.session || typeof this.session.setActionHandler !== 'function') return;
    try {
      this.session.setActionHandler(action, handler);
    } catch {
      // Action not supported on this browser/OS version — gracefully ignore
    }
  }
}

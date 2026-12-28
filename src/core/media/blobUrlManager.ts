export interface UrlApi {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
}

interface CacheEntry {
  url: string;
  refs: number;
  lastUsed: number;
}

const DEFAULT_MAX_ARTWORK_URLS = 120;

/**
 * Manages Object URL lifecycle carefully to prevent both:
 * 1. Premature revocation (breaking active HTMLAudioElement playback or MediaMetadata artwork).
 * 2. Memory leaks during long sessions or virtualized scrolling over 1,000+ tracks.
 *
 * Also supports a bounded 5-track `{prev2, prev1, current, next1, next2}` hot-preloaded
 * audio URL pool so rapid track transitions on iOS background/offline never wait on IndexedDB.
 */
export class BlobUrlManager {
  private readonly urlApi: UrlApi;
  private readonly maxArtworkEntries: number;
  private activeAudioUrl: string | null = null;
  private activeAudioTrackId: string | null = null;
  private preloadedAudioUrls = new Map<string, string>();
  private activeMediaSessionUrl: string | null = null;
  private artworkCache = new Map<string, CacheEntry>();
  private tick = 0;

  constructor(
    urlApi: UrlApi = URL,
    maxArtworkEntries: number = DEFAULT_MAX_ARTWORK_URLS,
  ) {
    this.urlApi = urlApi;
    this.maxArtworkEntries = maxArtworkEntries;
  }

  /**
   * Creates a new Object URL for audio playback without revoking the previous one yet.
   * Call `commitAudioUrl(newUrl, trackId)` ONLY after assigning `audio.src = newUrl`.
   */
  prepareAudioUrl(blob: Blob): string {
    return this.urlApi.createObjectURL(blob);
  }

  /**
   * Marks `newUrl` as active and safely revokes the previous audio URL ONLY if it
   * is not retained in the `{prev2, prev1, current, next1, next2}` hot-preload cache.
   */
  commitAudioUrl(newUrl: string, trackId: string): void {
    const previous = this.activeAudioUrl;
    const previousTrackId = this.activeAudioTrackId;
    this.activeAudioUrl = newUrl;
    this.activeAudioTrackId = trackId;
    if (
      previous &&
      previous !== newUrl &&
      (!previousTrackId || this.preloadedAudioUrls.get(previousTrackId) !== previous)
    ) {
      this.safeRevoke(previous);
    }
  }

  /**
   * Stores a hot-preloaded audio Blob URL keyed by trackId.
   * If a different URL was already stored for this trackId and isn't active, revokes it.
   */
  setPreloadedAudioUrl(trackId: string, url: string): void {
    const existing = this.preloadedAudioUrls.get(trackId);
    this.preloadedAudioUrls.set(trackId, url);
    if (existing && existing !== url && existing !== this.activeAudioUrl) {
      this.safeRevoke(existing);
    }
  }

  getPreloadedAudioUrl(trackId: string): string | null {
    return this.preloadedAudioUrls.get(trackId) ?? null;
  }

  /**
   * Prunes the preloaded audio URL cache to keep ONLY `keepTrackIds` (typically
   * `{prev2, prev1, current, next1, next2}`) plus the currently playing URL. NEVER revokes the active URL.
   */
  retainAudioUrls(keepTrackIds: Set<string>): string[] {
    const evictedIds: string[] = [];
    for (const [trackId, url] of Array.from(this.preloadedAudioUrls.entries())) {
      if (keepTrackIds.has(trackId)) continue;
      if (url === this.activeAudioUrl || trackId === this.activeAudioTrackId) continue;
      this.preloadedAudioUrls.delete(trackId);
      this.safeRevoke(url);
      evictedIds.push(trackId);
    }
    return evictedIds;
  }

  /**
   * Immediately frees an unused prepared URL (e.g., when a stale async DB load is discarded).
   */
  discardUnusedAudioUrl(url: string): void {
    if (url === this.activeAudioUrl) return;
    for (const cached of this.preloadedAudioUrls.values()) {
      if (cached === url) return;
    }
    this.safeRevoke(url);
  }

  releaseActiveAudioUrl(): void {
    if (this.activeAudioUrl) {
      const old = this.activeAudioUrl;
      this.activeAudioUrl = null;
      this.activeAudioTrackId = null;
      let stillCached = false;
      for (const cached of this.preloadedAudioUrls.values()) {
        if (cached === old) {
          stillCached = true;
          break;
        }
      }
      if (!stillCached) {
        this.safeRevoke(old);
      }
    }
  }

  releaseAllPreloadedAudioUrls(): void {
    for (const [trackId, url] of Array.from(this.preloadedAudioUrls.entries())) {
      this.preloadedAudioUrls.delete(trackId);
      if (url !== this.activeAudioUrl && trackId !== this.activeAudioTrackId) {
        this.safeRevoke(url);
      }
    }
  }

  getActiveAudioInfo(): { trackId: string | null; url: string | null } {
    return { trackId: this.activeAudioTrackId, url: this.activeAudioUrl };
  }

  getPreloadedCount(): number {
    return this.preloadedAudioUrls.size;
  }

  /**
   * Sets a dedicated artwork URL held alive for MediaSession lock-screen metadata.
   */
  setMediaSessionArtwork(blob: Blob | null): string | null {
    const previous = this.activeMediaSessionUrl;
    if (!blob) {
      this.activeMediaSessionUrl = null;
      if (previous) this.safeRevoke(previous);
      return null;
    }
    const nextUrl = this.urlApi.createObjectURL(blob);
    this.activeMediaSessionUrl = nextUrl;
    if (previous && previous !== nextUrl) {
      this.safeRevoke(previous);
    }
    return nextUrl;
  }

  /**
   * Retrieves a cached artwork URL (incrementing ref count) if already present.
   */
  getCachedArtworkUrl(artworkId: string): string | null {
    const entry = this.artworkCache.get(artworkId);
    if (!entry) return null;
    entry.refs++;
    entry.lastUsed = ++this.tick;
    return entry.url;
  }

  /**
   * Stores or reuses an artwork Blob URL with reference counting and LRU eviction.
   */
  acquireArtworkUrl(artworkId: string, blob: Blob): string {
    const existing = this.artworkCache.get(artworkId);
    if (existing) {
      existing.refs++;
      existing.lastUsed = ++this.tick;
      return existing.url;
    }
    const url = this.urlApi.createObjectURL(blob);
    this.artworkCache.set(artworkId, {
      url,
      refs: 1,
      lastUsed: ++this.tick,
    });
    this.evictIfNeeded();
    return url;
  }

  /**
   * Decrements ref count for an artwork entry. Does not immediately revoke while
   * under LRU budget, so scrolling back/forth feels instantaneous.
   */
  releaseArtworkUrl(artworkId: string): void {
    const entry = this.artworkCache.get(artworkId);
    if (!entry) return;
    entry.refs = Math.max(0, entry.refs - 1);
    entry.lastUsed = ++this.tick;
    this.evictIfNeeded();
  }

  /**
   * Explicitly invalidates a specific artwork entry (e.g., when a playlist cover changes or track is deleted).
   */
  invalidateArtworkUrl(artworkId: string): void {
    const entry = this.artworkCache.get(artworkId);
    if (!entry) return;
    this.artworkCache.delete(artworkId);
    this.safeRevoke(entry.url);
  }

  private evictIfNeeded(): void {
    if (this.artworkCache.size <= this.maxArtworkEntries) return;
    const unreferenced = Array.from(this.artworkCache.entries())
      .filter(([, entry]) => entry.refs === 0)
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed);

    for (const [key, entry] of unreferenced) {
      if (this.artworkCache.size <= this.maxArtworkEntries) break;
      this.artworkCache.delete(key);
      this.safeRevoke(entry.url);
    }
  }

  dispose(): void {
    this.releaseAllPreloadedAudioUrls();
    this.releaseActiveAudioUrl();
    if (this.activeMediaSessionUrl) {
      this.safeRevoke(this.activeMediaSessionUrl);
      this.activeMediaSessionUrl = null;
    }
    for (const [, entry] of this.artworkCache) {
      this.safeRevoke(entry.url);
    }
    this.artworkCache.clear();
  }

  getArtworkCacheSize(): number {
    return this.artworkCache.size;
  }

  private safeRevoke(url: string): void {
    try {
      this.urlApi.revokeObjectURL(url);
    } catch {
      // Ignore revocation failures on already-freed URLs
    }
  }
}

export const blobUrlManager = new BlobUrlManager();

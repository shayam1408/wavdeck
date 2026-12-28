export type AudioFormat = 'mp3' | 'm4a' | 'wav' | 'flac';

export type RepeatMode = 'off' | 'all' | 'one';

export type ThemeId = 'spotify' | 'apple' | 'batman' | 'vinyl' | 'cassette';

export type NavSection = 'home' | 'search' | 'library' | 'playlists' | 'settings';

export type LibrarySubTab = 'songs' | 'albums' | 'artists';

export type TrackSortField =
  | 'title'
  | 'artist'
  | 'album'
  | 'importedAt'
  | 'lastPlayedAt'
  | 'playCount'
  | 'duration';

export type SortDirection = 'asc' | 'desc';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  genre: string;
  duration: number;
  year: number | null;
  trackNumber: number | null;
  format: AudioFormat;
  mimeType: string;
  originalFilename: string;
  fileSize: number;
  importedAt: number;
  playCount: number;
  lastPlayedAt: number | null;
  /** Numeric flag (0 | 1) for reliable IndexedDB indexing across WebKit */
  isFavorite: 0 | 1;
  fingerprint: string;
  /** Full file SHA-256 hex digest (set during Tailscale sync or lazy hash backfill) */
  sha256?: string;
  /** Optional non-indexed demo isolation & provenance metadata (Dexie v2 compatible) */
  isDemo?: boolean;
  origin?: 'demo' | 'user';
  license?: string;
  provenance?: string;
  hasArtwork: boolean;
  artworkId: string | null;
  sourceModifiedAt: number | null;
}

export interface RemoteSyncTrack {
  sha256: string;
  size: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  ext: string;
}

export interface SyncManifest {
  version: number;
  tracks: RemoteSyncTrack[];
}

export type SyncTrackClassification = 'saved' | 'possible' | 'new';

export interface ClassifiedSyncTrack {
  remote: RemoteSyncTrack;
  classification: SyncTrackClassification;
  matchedLocalTitle?: string;
}

export interface AudioFileRecord {
  trackId: string;
  blob: Blob;
  mimeType: string;
  size: number;
}

export interface ArtworkRecord {
  /** trackId for embedded covers, or `playlist:${playlistId}` for custom covers */
  id: string;
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
}

export interface MissingPlaylistTrack {
  originalTrackId: string;
  position: number;
  sha256?: string;
  title: string;
  artist: string;
  album?: string;
  duration?: number;
  dropTimeSec?: number;
  moods?: string[];
  lyrics?: string;
}

export interface Playlist {
  id: string;
  name: string;
  coverArtworkId: string | null;
  createdAt: number;
  updatedAt: number;
  /**
   * Optional preserved metadata for restored playlist entries whose audio file
   * is not yet present locally (Dexie v2 compatible, zero fake audio rows).
   */
  missingTracks?: MissingPlaylistTrack[];
}

export interface PlaylistTrack {
  /** Deterministic `${playlistId}:${trackId}` prevents duplicate track entries */
  id: string;
  playlistId: string;
  trackId: string;
  position: number;
  addedAt: number;
}

export interface QueueItem {
  queueItemId: string;
  trackId: string;
}

export type SourceContextType =
  | 'library'
  | 'playlist'
  | 'album'
  | 'artist'
  | 'favorites'
  | 'recent'
  | 'station'
  | 'manual';

export interface SourceContext {
  type: SourceContextType;
  id?: string;
  label?: string;
}

export interface PlayerStateRecord {
  id: 'current' | 'previous';
  currentTrackId: string | null;
  queue: QueueItem[];
  originalQueue: QueueItem[];
  queueIndex: number;
  currentTime: number;
  repeatMode: RepeatMode;
  shuffleEnabled: boolean;
  sourceContext: SourceContext;
  updatedAt: number;
}

export interface SettingRecord<T = unknown> {
  key: string;
  value: T;
  updatedAt: number;
}

export interface AppSettings {
  theme: ThemeId;
  repeatMode: RepeatMode;
  shuffleEnabled: boolean;
  volume: number;
  muted: boolean;
  seekStepSeconds: number;
  sortBy: TrackSortField;
  sortOrder: SortDirection;
}

export type ImportItemStatus =
  | 'pending'
  | 'imported'
  | 'skipped_duplicate'
  | 'skipped_unsupported'
  | 'failed'
  | 'cancelled';

export interface ImportJobItem {
  fileKey: string;
  filename: string;
  fileSize: number;
  lastModified: number;
  status: ImportItemStatus;
  fingerprint?: string;
  trackId?: string;
  reason?: string;
}

export type ImportJobStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed';

export interface ImportJob {
  id: string;
  status: ImportJobStatus;
  totalFiles: number;
  processedCount: number;
  importedCount: number;
  skippedDuplicatesCount: number;
  failedCount: number;
  currentFilename: string | null;
  items: ImportJobItem[];
  startedAt: number;
  updatedAt: number;
  errorMessage: string | null;
}

export type PlaybackStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

export interface PlaybackError {
  code: string;
  message: string;
  trackId: string | null;
  recoverable: boolean;
}

export interface PlayerSnapshot {
  status: PlaybackStatus;
  currentTrack: Track | null;
  currentTrackId: string | null;
  duration: number;
  repeatMode: RepeatMode;
  shuffleEnabled: boolean;
  volume: number;
  muted: boolean;
  queue: QueueItem[];
  queueIndex: number;
  sourceContext: SourceContext;
  error: PlaybackError | null;
  autoplayBlocked: boolean;
  previousSession: PlayerStateRecord | null;
  queueVersion: number;
}

export interface PlayerTimeSnapshot {
  currentTime: number;
  duration: number;
}

/**
 * Clean, reusable playback engine interface designed so future sibling apps
 * (e.g., DOSHE / ExamOS) can drive NOX playback without coupling to React UI.
 */
export interface NoxPlayerAPI {
  play(): Promise<void>;
  pause(): void;
  togglePlayPause(): Promise<void>;
  playTrack(trackId: string, context?: SourceContext): Promise<void>;
  playQueue(trackIds: string[], startIndex?: number, context?: SourceContext): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  seek(seconds: number): void;
  seekBy(deltaSeconds: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setRepeatMode(mode: RepeatMode): void;
  toggleShuffle(): void;
  enqueueNext(trackIds: string | string[]): void;
  enqueueEnd(trackIds: string | string[]): void;
  removeFromQueue(queueItemId: string): void;
  moveQueueItem(fromIndex: number, toIndex: number): void;
  clearQueue(): void;
  restorePreviousSession(): Promise<void>;
  getSnapshot(): PlayerSnapshot;
  getTimeSnapshot(): PlayerTimeSnapshot;
  subscribe(listener: () => void): () => void;
  subscribeTime(listener: () => void): () => void;
  dispose(): void;
}

export interface StorageDiagnostics {
  storageApiSupported: boolean;
  persistApiSupported: boolean;
  estimateApiSupported: boolean;
  persisted: boolean | null;
  usageBytes: number | null;
  quotaBytes: number | null;
  remainingBytes: number | null;
  usagePercent: number | null;
  warningLevel: 'ok' | 'low' | 'critical' | 'unknown';
  committedTrackCount: number;
  committedAudioBytes: number;
}

export interface LibraryIntegrityReport {
  totalMetadataTracks: number;
  totalAudioBlobs: number;
  verifiedTracks: number;
  missingAudioTrackIds: string[];
  orphanAudioTrackIds: string[];
  checkedAt: number;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'spotify',
  repeatMode: 'off',
  shuffleEnabled: false,
  volume: 1,
  muted: false,
  seekStepSeconds: 15,
  sortBy: 'importedAt',
  sortOrder: 'desc',
};

export const EMPTY_SOURCE_CONTEXT: SourceContext = {
  type: 'library',
  label: 'Library',
};

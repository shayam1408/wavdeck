import { getAudioBlob, saveTrackSha256 } from '../../db/tracksRepo';
import type { NoxDatabase } from '../../db/database';
import type {
  ClassifiedSyncTrack,
  RemoteSyncTrack,
  SyncManifest,
  Track,
} from '../../types/domain';
import { buildFileKey, CANONICAL_MIME_TYPES } from '../import/fileValidation';
import { runImportBatch } from '../import/importEngine';
import { requestPersistentStorage } from '../storage/storageManager';

const STORAGE_URL_KEY = 'wavdeck.sync.serverUrl';
const STORAGE_TOKEN_KEY = 'wavdeck.sync.token';

export const UNREACHABLE_SERVER_MESSAGE =
  'Check the laptop is awake, the server is running and Tailscale is on.';
export const UNAUTHORIZED_MESSAGE =
  'Invalid sync token (401). Copy the exact token from C:\\Wavdeck-Music\\sync-token.txt.';
export const FORBIDDEN_ORIGIN_MESSAGE =
  'Access denied by sync server (403). The server only accepts requests from https://wavdeck.pages.dev.';

export interface SyncConfig {
  serverUrl: string;
  token: string;
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function loadSyncConfig(): SyncConfig {
  try {
    return {
      serverUrl: localStorage.getItem(STORAGE_URL_KEY) ?? '',
      token: localStorage.getItem(STORAGE_TOKEN_KEY) ?? '',
    };
  } catch {
    return { serverUrl: '', token: '' };
  }
}

export function saveSyncConfig(config: SyncConfig): void {
  try {
    localStorage.setItem(STORAGE_URL_KEY, normalizeBaseUrl(config.serverUrl));
    localStorage.setItem(STORAGE_TOKEN_KEY, config.token.trim());
  } catch {
    // Ignore storage quota/privacy mode failures for localStorage prefs
  }
}

export class SyncHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'SyncHttpError';
    this.status = status;
  }
}

function classifyFetchError(err: unknown): Error {
  if (err instanceof SyncHttpError) return err;
  if (err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError') {
    return err as Error;
  }
  return new Error(UNREACHABLE_SERVER_MESSAGE);
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Computes full-file lowercase SHA-256 hex digest using Web Crypto.
 */
export async function computeFullSha256(input: Blob | ArrayBuffer): Promise<string> {
  if (typeof crypto === 'undefined' || !crypto.subtle || typeof crypto.subtle.digest !== 'function') {
    throw new Error('SHA-256 verification requires HTTPS (crypto.subtle is unavailable).');
  }
  let rawBuffer: ArrayBuffer;
  if (input instanceof ArrayBuffer) {
    rawBuffer = input;
  } else if (typeof input.arrayBuffer === 'function') {
    rawBuffer = await input.arrayBuffer();
  } else {
    throw new Error('Unable to read audio Blob for SHA-256 verification.');
  }
  // Normalize into a local-realm Uint8Array copy (avoids jsdom cross-realm digest errors)
  const view = new Uint8Array(rawBuffer.byteLength);
  view.set(new Uint8Array(rawBuffer));
  const digest = await crypto.subtle.digest('SHA-256', view);
  return bytesToHex(new Uint8Array(digest));
}

export function normalizeMatchText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function sanitizeSyncFilename(artist: string, title: string, ext: string): string {
  const cleanPart = (v: string, fallback: string) =>
    v.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, ' ').trim() || fallback;
  const normalizedExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  return `${cleanPart(artist, 'Unknown Artist')} - ${cleanPart(title, 'Untitled')}${normalizedExt}`;
}

function mimeForExt(ext: string): string {
  const clean = ext.replace(/^\./, '').toLowerCase();
  if (clean === 'mp3') return CANONICAL_MIME_TYPES.mp3;
  if (clean === 'm4a' || clean === 'aac') return CANONICAL_MIME_TYPES.m4a;
  if (clean === 'flac') return CANONICAL_MIME_TYPES.flac;
  if (clean === 'wav') return CANONICAL_MIME_TYPES.wav;
  return 'application/octet-stream';
}

/**
 * Classifies remote manifest tracks against local IndexedDB tracks:
 * - `saved`: exact lowercase sha256 match
 * - `possible`: no hash match, normalized title + artist match & duration within 2s
 * - `new`: everything else
 */
export function classifyRemoteTracks(
  remoteTracks: RemoteSyncTrack[],
  localTracks: Track[],
): ClassifiedSyncTrack[] {
  const localBySha = new Map<string, Track>();
  for (const t of localTracks) {
    if (t.sha256) {
      localBySha.set(t.sha256.toLowerCase(), t);
    }
  }

  return remoteTracks.map((remote) => {
    const remoteSha = remote.sha256.toLowerCase();
    const shaMatch = localBySha.get(remoteSha);
    if (shaMatch) {
      return {
        remote,
        classification: 'saved',
        matchedLocalTitle: shaMatch.title,
      };
    }

    const rTitle = normalizeMatchText(remote.title);
    const rArtist = normalizeMatchText(remote.artist);
    const possibleMatch = localTracks.find((local) => {
      if (rTitle === '' || rArtist === '') return false;
      const lTitle = normalizeMatchText(local.title);
      const lArtist = normalizeMatchText(local.artist);
      if (lTitle !== rTitle || lArtist !== rArtist) return false;
      return Math.abs((local.duration || 0) - (remote.duration || 0)) <= 2;
    });

    if (possibleMatch) {
      return {
        remote,
        classification: 'possible',
        matchedLocalTitle: possibleMatch.title,
      };
    }

    return { remote, classification: 'new' };
  });
}

/**
 * For older local tracks with no stored sha256, hashes ONLY blobs whose byte size
 * equals a remote track's byte size, then persists the computed sha256 locally.
 */
export async function backfillMatchingSizeHashes(
  remoteTracks: RemoteSyncTrack[],
  localTracks: Track[],
  database?: NoxDatabase,
  loadBlob: (trackId: string) => Promise<Blob | undefined> = async (id) =>
    (await getAudioBlob(id, database))?.blob,
): Promise<Track[]> {
  const remoteSizes = new Set(remoteTracks.map((t) => t.size));
  const updated: Track[] = [];

  for (const track of localTracks) {
    if (track.sha256 || !remoteSizes.has(track.fileSize)) {
      updated.push(track);
      continue;
    }

    try {
      const blob = await loadBlob(track.id);
      if (!blob || blob.size !== track.fileSize) {
        updated.push(track);
        continue;
      }
      const hash = await computeFullSha256(blob);
      await saveTrackSha256(track.id, hash, database);
      updated.push({ ...track, sha256: hash });
    } catch {
      updated.push(track);
    }
  }

  return updated;
}

/**
 * Fetches GET /manifest from wavdeck_server.py with Bearer auth and no-store caching.
 */
export async function fetchSyncManifest(
  serverUrl: string,
  token: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<SyncManifest> {
  const base = normalizeBaseUrl(serverUrl);
  if (!base) {
    throw new Error('Enter your Tailscale server URL first.');
  }
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error('Enter your sync token from sync-token.txt.');
  }

  let response: Response;
  try {
    response = await fetchFn(`${base}/manifest`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cleanToken}` },
      cache: 'no-store',
      signal,
    });
  } catch (err) {
    throw classifyFetchError(err);
  }

  if (response.status === 401) {
    throw new SyncHttpError(401, UNAUTHORIZED_MESSAGE);
  }
  if (response.status === 403) {
    throw new SyncHttpError(403, FORBIDDEN_ORIGIN_MESSAGE);
  }
  if (!response.ok) {
    throw new SyncHttpError(response.status, `Server returned HTTP ${response.status}.`);
  }

  const data = (await response.json()) as SyncManifest;
  if (!data || data.version !== 1 || !Array.isArray(data.tracks)) {
    throw new Error('Sync server returned an unexpected manifest format.');
  }
  return data;
}

/**
 * Downloads a single remote audio file, verifies EXACT byte size and full SHA-256,
 * and returns a File ready for Wavdeck's existing importEngine pipeline.
 */
export async function downloadAndVerifyTrack(
  serverUrl: string,
  token: string,
  remote: RemoteSyncTrack,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<File> {
  const base = normalizeBaseUrl(serverUrl);
  const cleanToken = token.trim();
  const expectedSha = remote.sha256.toLowerCase();

  if (!/^[0-9a-f]{64}$/.test(expectedSha)) {
    throw new Error('Invalid track SHA-256 digest in server manifest.');
  }

  let response: Response;
  try {
    response = await fetchFn(`${base}/audio/${expectedSha}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cleanToken}` },
      cache: 'no-store',
      signal,
    });
  } catch (err) {
    throw classifyFetchError(err);
  }

  if (response.status === 401) {
    throw new SyncHttpError(401, UNAUTHORIZED_MESSAGE);
  }
  if (response.status === 403) {
    throw new SyncHttpError(403, FORBIDDEN_ORIGIN_MESSAGE);
  }
  if (response.status === 404) {
    throw new SyncHttpError(404, `Track not found on laptop: ${remote.title}`);
  }
  if (!response.ok) {
    throw new SyncHttpError(response.status, `Download failed (HTTP ${response.status}).`);
  }

  const buffer = await response.arrayBuffer();
  if (buffer.byteLength !== remote.size) {
    throw new Error(
      `Size mismatch for "${remote.title}": expected ${remote.size} bytes, got ${buffer.byteLength} bytes.`,
    );
  }

  const actualSha = await computeFullSha256(buffer);
  if (actualSha !== expectedSha) {
    throw new Error(
      `SHA-256 mismatch for "${remote.title}". File was rejected and not saved.`,
    );
  }

  const filename = sanitizeSyncFilename(remote.artist, remote.title, remote.ext);
  return new File([buffer], filename, {
    type: mimeForExt(remote.ext),
    lastModified: Date.now(),
  });
}

export type SyncItemResultStatus = 'pending' | 'downloading' | 'saving' | 'saved' | 'skipped' | 'failed' | 'paused';

export interface SyncItemProgress {
  sha256: string;
  title: string;
  artist: string;
  status: SyncItemResultStatus;
  error?: string;
}

export interface SyncRunResult {
  status: 'completed' | 'cancelled' | 'paused_background';
  savedCount: number;
  skippedCount: number;
  failedCount: number;
  items: SyncItemProgress[];
}

export interface RunSyncOptions {
  serverUrl: string;
  token: string;
  tracks: RemoteSyncTrack[];
  signal?: AbortSignal;
  database?: NoxDatabase;
  fetchFn?: typeof fetch;
  onProgress?: (items: SyncItemProgress[], currentIndex: number) => void;
}

async function acquireWakeLock(): Promise<WakeLockSentinel | null> {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as Navigator & {
    wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinel> };
  };
  if (!nav.wakeLock || typeof nav.wakeLock.request !== 'function') return null;
  try {
    return await nav.wakeLock.request('screen');
  } catch {
    return null;
  }
}

/**
 * Downloads selected tracks ONE AT A TIME, verifies size + SHA-256 before committing,
 * holds a screen wake lock when supported, pauses cleanly if page becomes hidden,
 * and commits every track atomically through the existing `runImportBatch` pipeline.
 */
export async function runSyncDownloads(options: RunSyncOptions): Promise<SyncRunResult> {
  const { serverUrl, token, tracks, signal, database, fetchFn = fetch, onProgress } = options;

  const progressItems: SyncItemProgress[] = tracks.map((t) => ({
    sha256: t.sha256.toLowerCase(),
    title: t.title,
    artist: t.artist,
    status: 'pending',
  }));

  const emit = (currentIndex: number) => {
    onProgress?.(progressItems.map((p) => ({ ...p })), currentIndex);
  };

  // Best-effort persistent storage request before syncing new audio
  await requestPersistentStorage().catch(() => undefined);

  const wakeLock = await acquireWakeLock();
  let pausedByBackground = false;
  let internalAbort = new AbortController();

  const onExternalAbort = () => internalAbort.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      pausedByBackground = true;
      internalAbort.abort();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  let savedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  try {
    for (let i = 0; i < tracks.length; i++) {
      if (pausedByBackground) {
        progressItems[i]!.status = 'paused';
        emit(i);
        break;
      }
      if (signal?.aborted) {
        break;
      }

      const remote = tracks[i]!;
      const item = progressItems[i]!;
      item.status = 'downloading';
      emit(i);

      let verifiedFile: File;
      try {
        verifiedFile = await downloadAndVerifyTrack(
          serverUrl,
          token,
          remote,
          internalAbort.signal,
          fetchFn,
        );
      } catch (err) {
        if (pausedByBackground) {
          item.status = 'paused';
          item.error = 'Paused when app moved to background. Tap Sync again to resume.';
          emit(i);
          break;
        }
        if (signal?.aborted) {
          item.status = 'pending';
          emit(i);
          break;
        }
        item.status = 'failed';
        item.error = err instanceof Error ? err.message : UNREACHABLE_SERVER_MESSAGE;
        failedCount++;
        emit(i);
        continue;
      }

      item.status = 'saving';
      emit(i);

      const shaMap = new Map<string, string>([
        [buildFileKey(verifiedFile), remote.sha256.toLowerCase()],
      ]);

      try {
        const importJob = await runImportBatch([verifiedFile], {
          database,
          sha256ByFileKey: shaMap,
        });
        if (importJob.importedCount > 0) {
          item.status = 'saved';
          savedCount++;
        } else if (importJob.skippedDuplicatesCount > 0) {
          item.status = 'skipped';
          skippedCount++;
        } else {
          const failedItem = importJob.items.find((x) => x.status === 'failed' || x.status === 'skipped_unsupported');
          item.status = 'failed';
          item.error = failedItem?.reason || importJob.errorMessage || 'Failed to save track locally.';
          failedCount++;
        }
      } catch (err) {
        item.status = 'failed';
        item.error = err instanceof Error ? err.message : 'Failed to commit track to IndexedDB.';
        failedCount++;
      }

      emit(i);
    }

    const finalStatus: SyncRunResult['status'] = pausedByBackground
      ? 'paused_background'
      : signal?.aborted
        ? 'cancelled'
        : 'completed';

    return {
      status: finalStatus,
      savedCount,
      skippedCount,
      failedCount,
      items: progressItems,
    };
  } finally {
    signal?.removeEventListener('abort', onExternalAbort);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (wakeLock) {
      try {
        await wakeLock.release();
      } catch {
        // Ignore wake lock release errors
      }
    }
  }
}

/* ==========================================================================
 * Stage 2 — Auto-Temp Sync (rolling 5-track / ~25 MB staging + ACK deletion)
 * ========================================================================== */

export type SyncBitrate = 128 | 96;
export type MaxTracksOption = 25 | 50 | 100 | 0;

export interface SavedPlaylist {
  id: string;
  url: string;
  name: string;
  addedAt: string;
  lastSyncedAt: string | null;
}

export interface LaptopDiskUsage {
  libraryBytes: number;
  libraryFiles: number;
  stagingBytes: number;
  stagingFiles: number;
  totalBytes: number;
  historyCount: number;
}

export interface ReclaimSpaceResult {
  freedBytes: number;
  libraryFreedBytes: number;
  stagingFreedBytes: number;
  historyCount: number;
  disk: LaptopDiskUsage;
}

export interface CsvPlaylistStatus {
  loaded: boolean;
  filename: string;
  totalTracks: number;
  alreadySynced: number;
  remainingTracks: number;
}

export interface StagedSyncTrack extends RemoteSyncTrack {
  trackId: string;
}

export interface AutoSyncTrackError {
  trackId: string;
  title: string;
  error: string;
}

export type AutoSyncJobStatus =
  | 'idle'
  | 'resolving'
  | 'running'
  | 'completed'
  | 'cancelled'
  | 'failed';

export interface AutoSyncJob {
  jobId: string | null;
  source?: 'url' | 'csv';
  url: string;
  urls?: string[];
  bitrate: SyncBitrate;
  maxTracks?: number;
  status: AutoSyncJobStatus;
  totalCount: number;
  completedCount: number;
  skippedExistingCount?: number;
  failedCount: number;
  maxStaged: number;
  stagedBytes: number;
  stagedTracks: StagedSyncTrack[];
  errors: AutoSyncTrackError[];
  recentLogs?: string[];
  message: string;
}

const STRIP_QUERY_KEYS = new Set([
  'si',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'pt',
  'nd',
  'pi',
]);

/**
 * Strips Spotify share/tracking query params (`?si=...`, `&utm_source=...`).
 */
export function cleanSpotifyUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname.toLowerCase().includes('spotify.com')) {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (STRIP_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

function handleSyncHttpError(status: number, bodyText?: string): never {
  if (status === 401) throw new SyncHttpError(401, UNAUTHORIZED_MESSAGE);
  if (status === 403) throw new SyncHttpError(403, FORBIDDEN_ORIGIN_MESSAGE);
  let detail = '';
  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText) as { error?: string };
      if (parsed.error) detail = parsed.error;
    } catch {
      detail = bodyText;
    }
  }
  throw new SyncHttpError(status, detail || `Server returned HTTP ${status}.`);
}

async function syncRequestJson<T>(
  serverUrl: string,
  token: string,
  path: string,
  init: RequestInit = {},
  fetchFn: typeof fetch = fetch,
): Promise<T> {
  const base = normalizeBaseUrl(serverUrl);
  if (!base) throw new Error('Enter your Tailscale server URL first.');
  const cleanToken = token.trim();
  if (!cleanToken) throw new Error('Enter your sync token from sync-token.txt.');

  const headers: Record<string, string> = {
    Authorization: `Bearer ${cleanToken}`,
  };
  if (init.body) {
    headers['Content-Type'] = 'application/json';
  }

  let response: Response;
  try {
    response = await fetchFn(`${base}${path}`, {
      ...init,
      headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
      cache: 'no-store',
    });
  } catch (err) {
    throw classifyFetchError(err);
  }

  if (!response.ok) {
    let text = '';
    try {
      text = await response.text();
    } catch {
      text = '';
    }
    handleSyncHttpError(response.status, text);
  }

  return (await response.json()) as T;
}

export async function startAutoSyncJob(
  serverUrl: string,
  token: string,
  url: string,
  bitrate: SyncBitrate,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<AutoSyncJob> {
  return syncRequestJson<AutoSyncJob>(
    serverUrl,
    token,
    '/sync/jobs',
    {
      method: 'POST',
      body: JSON.stringify({ url: cleanSpotifyUrl(url), bitrate }),
      signal,
    },
    fetchFn,
  );
}

export interface StartAutoPilotPayload {
  source?: 'url' | 'csv';
  urls?: string[] | 'all_saved';
  bitrate: SyncBitrate;
  maxTracks: MaxTracksOption;
  knownHashes?: string[];
}

export async function startAutoPilotJob(
  serverUrl: string,
  token: string,
  payload: StartAutoPilotPayload,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<AutoSyncJob> {
  const isCsv = payload.source === 'csv';
  const body: Record<string, unknown> = {
    bitrate: payload.bitrate,
    maxTracks: payload.maxTracks,
    ...(payload.knownHashes && payload.knownHashes.length > 0
      ? { knownHashes: payload.knownHashes }
      : {}),
  };
  if (isCsv) {
    body.source = 'csv';
  } else {
    body.urls =
      payload.urls === 'all_saved'
        ? 'all_saved'
        : (payload.urls ?? []).map((u) => cleanSpotifyUrl(u)).filter(Boolean);
  }
  return syncRequestJson<AutoSyncJob>(
    serverUrl,
    token,
    '/sync/jobs',
    {
      method: 'POST',
      body: JSON.stringify(body),
      signal,
    },
    fetchFn,
  );
}

export async function uploadExportifyCsv(
  serverUrl: string,
  token: string,
  content: string,
  filename: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<CsvPlaylistStatus> {
  return syncRequestJson<CsvPlaylistStatus>(
    serverUrl,
    token,
    '/sync/csv',
    {
      method: 'POST',
      body: JSON.stringify({ content, filename }),
      signal,
    },
    fetchFn,
  );
}

export async function fetchCsvPlaylistStatus(
  serverUrl: string,
  token: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<CsvPlaylistStatus> {
  return syncRequestJson<CsvPlaylistStatus>(
    serverUrl,
    token,
    '/sync/csv',
    { method: 'GET', signal },
    fetchFn,
  );
}

export async function fetchSavedPlaylists(
  serverUrl: string,
  token: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<SavedPlaylist[]> {
  const res = await syncRequestJson<{ playlists: SavedPlaylist[] }>(
    serverUrl,
    token,
    '/sync/playlists',
    { method: 'GET', signal },
    fetchFn,
  );
  return Array.isArray(res.playlists) ? res.playlists : [];
}

export async function savePlaylistLink(
  serverUrl: string,
  token: string,
  url: string,
  name?: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<{ playlists: SavedPlaylist[]; added: SavedPlaylist }> {
  return syncRequestJson<{ playlists: SavedPlaylist[]; added: SavedPlaylist }>(
    serverUrl,
    token,
    '/sync/playlists',
    {
      method: 'POST',
      body: JSON.stringify({
        url: cleanSpotifyUrl(url),
        ...(name?.trim() ? { name: name.trim() } : {}),
      }),
      signal,
    },
    fetchFn,
  );
}

export async function deleteSavedPlaylist(
  serverUrl: string,
  token: string,
  id: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<SavedPlaylist[]> {
  const res = await syncRequestJson<{ playlists: SavedPlaylist[] }>(
    serverUrl,
    token,
    `/sync/playlists?id=${encodeURIComponent(id)}`,
    { method: 'DELETE', signal },
    fetchFn,
  );
  return Array.isArray(res.playlists) ? res.playlists : [];
}

export async function fetchLaptopDiskUsage(
  serverUrl: string,
  token: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<LaptopDiskUsage> {
  return syncRequestJson<LaptopDiskUsage>(
    serverUrl,
    token,
    '/sync/disk',
    { method: 'GET', signal },
    fetchFn,
  );
}

export async function reclaimLaptopSpace(
  serverUrl: string,
  token: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<ReclaimSpaceResult> {
  return syncRequestJson<ReclaimSpaceResult>(
    serverUrl,
    token,
    '/sync/reclaim-laptop-space',
    { method: 'POST', body: JSON.stringify({}), signal },
    fetchFn,
  );
}

export async function fetchCurrentAutoSyncJob(
  serverUrl: string,
  token: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<AutoSyncJob> {
  return syncRequestJson<AutoSyncJob>(
    serverUrl,
    token,
    '/sync/jobs/current',
    { method: 'GET', signal },
    fetchFn,
  );
}

export async function ackAutoSyncTrack(
  serverUrl: string,
  token: string,
  payload: { jobId: string; trackId: string; sha256: string },
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<AutoSyncJob> {
  return syncRequestJson<AutoSyncJob>(
    serverUrl,
    token,
    '/sync/jobs/ack',
    {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    },
    fetchFn,
  );
}

export async function cancelAutoSyncJob(
  serverUrl: string,
  token: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch,
): Promise<AutoSyncJob> {
  return syncRequestJson<AutoSyncJob>(
    serverUrl,
    token,
    '/sync/jobs/cancel',
    { method: 'POST', body: JSON.stringify({}), signal },
    fetchFn,
  );
}

export interface AutoTempSyncLoopOptions {
  serverUrl: string;
  token: string;
  initialJob: AutoSyncJob;
  signal?: AbortSignal;
  database?: NoxDatabase;
  fetchFn?: typeof fetch;
  pollIntervalMs?: number;
  onJobUpdate?: (job: AutoSyncJob) => void;
  onTrackStatus?: (message: string) => void;
}

export interface AutoTempSyncLoopResult {
  status: 'completed' | 'cancelled' | 'paused_background' | 'failed';
  savedCount: number;
  skippedCount: number;
  failedCount: number;
  lastJob: AutoSyncJob;
  errorMessage?: string;
}

function waitAbortable(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Foreground Auto-Temp sync loop:
 * 1. Polls GET /sync/jobs/current while laptop prepares staged batch (up to 5 files / ~25 MB).
 * 2. Downloads ONE staged track at a time -> verifies exact byte size + full SHA-256.
 * 3. Commits atomically via existing `runImportBatch`.
 * 4. ONLY after IndexedDB commit succeeds (imported or already saved duplicate), sends POST /sync/jobs/ack.
 * 5. Holds screen wake lock if available and pauses cleanly on `visibilitychange: hidden`.
 */
export async function runAutoTempSyncLoop(
  options: AutoTempSyncLoopOptions,
): Promise<AutoTempSyncLoopResult> {
  const {
    serverUrl,
    token,
    signal,
    database,
    fetchFn = fetch,
    pollIntervalMs = 2000,
    onJobUpdate,
    onTrackStatus,
  } = options;

  await requestPersistentStorage().catch(() => undefined);
  const wakeLock = await acquireWakeLock();

  let pausedByBackground = false;
  const internalAbort = new AbortController();
  const onExternalAbort = () => internalAbort.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      pausedByBackground = true;
      internalAbort.abort();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  let currentJob = options.initialJob;
  let savedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  const failedLocalIds = new Set<string>();

  try {
    while (true) {
      if (pausedByBackground) {
        return {
          status: 'paused_background',
          savedCount,
          skippedCount,
          failedCount,
          lastJob: currentJob,
        };
      }
      if (signal?.aborted) {
        return {
          status: 'cancelled',
          savedCount,
          skippedCount,
          failedCount,
          lastJob: currentJob,
        };
      }

      if (currentJob.status === 'failed') {
        return {
          status: 'failed',
          savedCount,
          skippedCount,
          failedCount,
          lastJob: currentJob,
          errorMessage: currentJob.message || 'Auto-Temp sync job failed on laptop.',
        };
      }
      if (currentJob.status === 'cancelled') {
        return {
          status: 'cancelled',
          savedCount,
          skippedCount,
          failedCount,
          lastJob: currentJob,
        };
      }
      if (currentJob.status === 'completed' && currentJob.stagedTracks.length === 0) {
        return {
          status: 'completed',
          savedCount,
          skippedCount,
          failedCount,
          lastJob: currentJob,
        };
      }

      const nextStaged = currentJob.stagedTracks.find((t) => !failedLocalIds.has(t.trackId));
      if (!nextStaged) {
        onTrackStatus?.(currentJob.message || 'Waiting for laptop to stage next track...');
        await waitAbortable(pollIntervalMs, internalAbort.signal);
        if (pausedByBackground || signal?.aborted) continue;
        try {
          currentJob = await fetchCurrentAutoSyncJob(serverUrl, token, internalAbort.signal, fetchFn);
          onJobUpdate?.(currentJob);
        } catch (err) {
          if (pausedByBackground) continue;
          if (signal?.aborted) continue;
          return {
            status: 'failed',
            savedCount,
            skippedCount,
            failedCount,
            lastJob: currentJob,
            errorMessage: err instanceof Error ? err.message : UNREACHABLE_SERVER_MESSAGE,
          };
        }
        continue;
      }

      // Download & verify exact byte size + SHA-256
      onTrackStatus?.(`Downloading: ${nextStaged.artist} - ${nextStaged.title}`);
      let verifiedFile: File;
      try {
        verifiedFile = await downloadAndVerifyTrack(
          serverUrl,
          token,
          nextStaged,
          internalAbort.signal,
          fetchFn,
        );
      } catch (err) {
        if (pausedByBackground || signal?.aborted) continue;
        failedLocalIds.add(nextStaged.trackId);
        failedCount++;
        onTrackStatus?.(
          `Failed: ${nextStaged.title} — ${err instanceof Error ? err.message : UNREACHABLE_SERVER_MESSAGE}`,
        );
        continue;
      }

      // Commit atomically to IndexedDB via existing runImportBatch pipeline
      onTrackStatus?.(`Saving to iPhone: ${nextStaged.title}`);
      const shaMap = new Map<string, string>([
        [buildFileKey(verifiedFile), nextStaged.sha256.toLowerCase()],
      ]);
      let committedOk = false;
      let wasDuplicate = false;
      try {
        const importJob = await runImportBatch([verifiedFile], {
          database,
          sha256ByFileKey: shaMap,
        });
        if (importJob.importedCount > 0) {
          committedOk = true;
          savedCount++;
        } else if (importJob.skippedDuplicatesCount > 0) {
          committedOk = true;
          wasDuplicate = true;
          skippedCount++;
        } else {
          failedLocalIds.add(nextStaged.trackId);
          failedCount++;
          const reason =
            importJob.items.find((x) => x.status === 'failed' || x.status === 'skipped_unsupported')?.reason ||
            importJob.errorMessage ||
            'Failed to save track locally.';
          onTrackStatus?.(`Not saved (PC temp file kept): ${nextStaged.title} — ${reason}`);
          continue;
        }
      } catch (err) {
        failedLocalIds.add(nextStaged.trackId);
        failedCount++;
        onTrackStatus?.(
          `IndexedDB error (PC temp file kept): ${err instanceof Error ? err.message : 'Write failed'}`,
        );
        continue;
      }

      // STRICT RULE: send ACK ONLY after IndexedDB commit succeeded!
      if (committedOk && currentJob.jobId) {
        onTrackStatus?.(
          wasDuplicate
            ? `Already on iPhone — cleaning laptop: ${nextStaged.title}`
            : `Cleaning laptop temp file: ${nextStaged.title}`,
        );
        try {
          currentJob = await ackAutoSyncTrack(
            serverUrl,
            token,
            {
              jobId: currentJob.jobId,
              trackId: nextStaged.trackId,
              sha256: nextStaged.sha256.toLowerCase(),
            },
            internalAbort.signal,
            fetchFn,
          );
          onJobUpdate?.(currentJob);
        } catch (err) {
          if (pausedByBackground || signal?.aborted) continue;
          // Do NOT delete/skip silently — surface error so user can retry (SHA-256 prevents duplicates)
          return {
            status: 'failed',
            savedCount,
            skippedCount,
            failedCount,
            lastJob: currentJob,
            errorMessage: `Track saved safely on iPhone, but cleanup ACK failed: ${err instanceof Error ? err.message : UNREACHABLE_SERVER_MESSAGE}`,
          };
        }
      }
    }
  } finally {
    signal?.removeEventListener('abort', onExternalAbort);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    if (wakeLock) {
      try {
        await wakeLock.release();
      } catch {
        // Ignore wake lock release errors
      }
    }
  }
}

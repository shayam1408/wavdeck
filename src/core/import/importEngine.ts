import { parseBlob } from 'music-metadata';
import {
  commitImportedTrack,
  getTrackBySha256,
  hasTrackFingerprint,
} from '../../db/tracksRepo';
import { saveImportJob } from '../../db/stateRepo';
import type { NoxDatabase } from '../../db/database';
import type {
  ArtworkRecord,
  AudioFileRecord,
  ImportJob,
  ImportJobItem,
  Track,
} from '../../types/domain';
import { createId } from '../../utils/ids';
import { compressArtworkBlob } from './artworkProcessor';
import { parseMetadataFromFilename } from './filenameParser';
import {
  buildFileKey,
  validateAudioFileMeta,
  verifyAudioHeader,
} from './fileValidation';
import { computeAudioFingerprint } from './fingerprint';
import type {
  MetadataWorkerResponse,
  RawExtractedMetadata,
} from './metadata.worker';
import {
  classifyStorageError,
  hasEstimatedSpaceForFile,
  isQuotaExceededError,
} from '../storage/storageManager';

const METADATA_TIMEOUT_MS = 12_000;

export interface ImportProgressSnapshot {
  activeJob: ImportJob | null;
  isRunning: boolean;
  isPaused: boolean;
}

class MetadataExtractorClient {
  private worker: Worker | null = null;
  private workerFailed = false;
  private nextId = 1;
  private pending = new Map<
    number,
    {
      resolve: (meta: RawExtractedMetadata) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  private ensureWorker(): Worker | null {
    if (this.workerFailed || typeof Worker === 'undefined') return null;
    if (this.worker) return this.worker;

    try {
      const worker = new Worker(new URL('./metadata.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.onmessage = (event: MessageEvent<MetadataWorkerResponse>) => {
        const msg = event.data;
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.ok && msg.metadata) {
          entry.resolve(msg.metadata);
        } else {
          entry.reject(new Error(msg.error || 'Worker metadata parse failed.'));
        }
      };
      worker.onerror = () => {
        this.workerFailed = true;
        this.dispose();
      };
      this.worker = worker;
      return worker;
    } catch {
      this.workerFailed = true;
      return null;
    }
  }

  async extract(file: Blob): Promise<RawExtractedMetadata> {
    const worker = this.ensureWorker();
    if (worker) {
      return new Promise<RawExtractedMetadata>((resolve, reject) => {
        const id = this.nextId++;
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error('Metadata parsing timed out.'));
        }, METADATA_TIMEOUT_MS);
        this.pending.set(id, { resolve, reject, timer });
        try {
          worker.postMessage({ id, file });
        } catch (err) {
          this.pending.delete(id);
          clearTimeout(timer);
          reject(err instanceof Error ? err : new Error('Worker postMessage failed.'));
        }
      });
    }

    // Main-thread fallback (pure ESM music-metadata, no Node polyfills)
    const parsed = await parseBlob(file, { duration: true, skipCovers: false });
    const { common, format } = parsed;
    const picture = common.picture?.[0];
    let coverData: ArrayBuffer | null = null;
    let coverMimeType: string | null = null;
    if (picture && picture.data && picture.data.byteLength > 0) {
      const copy = new Uint8Array(picture.data.byteLength);
      copy.set(picture.data);
      coverData = copy.buffer;
      coverMimeType = picture.format || 'image/jpeg';
    }
    return {
      title: common.title?.trim() || null,
      artist: common.artist?.trim() || common.artists?.filter(Boolean).join(', ').trim() || null,
      album: common.album?.trim() || null,
      albumArtist: common.albumArtist?.trim() || null,
      genre: common.genres?.filter(Boolean)[0]?.trim() || null,
      year: typeof common.year === 'number' && Number.isFinite(common.year) ? common.year : null,
      trackNumber:
        typeof common.trackNumber === 'number' && Number.isFinite(common.trackNumber)
          ? common.trackNumber
          : null,
      duration:
        typeof format.duration === 'number' && Number.isFinite(format.duration) && format.duration >= 0
          ? format.duration
          : 0,
      coverData,
      coverMimeType,
    };
  }

  dispose(): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Metadata worker disposed.'));
    }
    this.pending.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}

export interface ImportOptions {
  database?: NoxDatabase;
  extractMetadata?: (file: Blob) => Promise<RawExtractedMetadata>;
  compressArtwork?: (blob: Blob) => Promise<{ blob: Blob; mimeType: string; width: number; height: number } | null>;
  persistJob?: (job: ImportJob) => Promise<void>;
  checkStorageSpace?: (fileSize: number) => Promise<boolean>;
  /** Optional map of buildFileKey(file) -> verified full SHA-256 hex digest (used by sync) */
  sha256ByFileKey?: Map<string, string>;
  /** Optional non-indexed provenance/demo fields applied to every committed track in this batch. */
  defaultTrackExtras?: Pick<Track, 'isDemo' | 'origin' | 'license' | 'provenance'>;
  signal?: AbortSignal;
  waitIfPaused?: () => Promise<void>;
  onProgress?: (job: ImportJob) => void;
}

/**
 * Pure batch import runner usable directly from unit tests and the ImportEngine singleton.
 * Commits each track atomically in its own IndexedDB transaction so a failure or cancel
 * never damages previously imported tracks.
 */
export async function runImportBatch(
  files: File[],
  options: ImportOptions = {},
): Promise<ImportJob> {
  const {
    database,
    compressArtwork = compressArtworkBlob,
    persistJob = (job) => saveImportJob(job, database),
    checkStorageSpace = hasEstimatedSpaceForFile,
    sha256ByFileKey,
    defaultTrackExtras,
    signal,
    waitIfPaused,
    onProgress,
  } = options;

  const extractor = options.extractMetadata
    ? null
    : new MetadataExtractorClient();
  const extractMeta =
    options.extractMetadata ?? ((file: Blob) => extractor!.extract(file));

  const now = Date.now();
  const items: ImportJobItem[] = files.map((file) => ({
    fileKey: buildFileKey(file),
    filename: file.name,
    fileSize: file.size,
    lastModified: file.lastModified,
    status: 'pending',
  }));

  const job: ImportJob = {
    id: createId(),
    status: 'running',
    totalFiles: files.length,
    processedCount: 0,
    importedCount: 0,
    skippedDuplicatesCount: 0,
    failedCount: 0,
    currentFilename: null,
    items,
    startedAt: now,
    updatedAt: now,
    errorMessage: null,
  };

  const emit = async (forcePersist = false) => {
    job.updatedAt = Date.now();
    onProgress?.({ ...job, items: [...job.items] });
    if (forcePersist || job.processedCount % 5 === 0) {
      try {
        await persistJob({ ...job, items: [...job.items] });
      } catch {
        // Never abort music imports solely because job-log write hit a snag
      }
    }
  };

  await emit(true);

  let abortedByQuota = false;

  try {
    for (let i = 0; i < files.length; i++) {
      if (waitIfPaused) {
        await waitIfPaused();
      }
      if (signal?.aborted) {
        job.status = 'cancelled';
        for (let j = i; j < items.length; j++) {
          const remaining = items[j];
          if (remaining && remaining.status === 'pending') {
            remaining.status = 'cancelled';
            remaining.reason = 'Import cancelled by user.';
          }
        }
        break;
      }

      const file = files[i]!;
      const item = items[i]!;
      job.currentFilename = file.name;
      await emit(false);

      // 1. Validate format / size
      const validation = validateAudioFileMeta(file);
      if (!validation.ok) {
        item.status = 'skipped_unsupported';
        item.reason = validation.reason;
        job.failedCount++;
        job.processedCount++;
        await emit(false);
        continue;
      }

      // 2. Verify header signature
      const headerCheck = await verifyAudioHeader(file, validation.format);
      if (!headerCheck.ok) {
        item.status = 'failed';
        item.reason = headerCheck.reason || 'Invalid audio file header.';
        job.failedCount++;
        job.processedCount++;
        await emit(false);
        continue;
      }

      // 3. Duplicate check (verified full SHA-256 if provided, plus content-sampled fingerprint)
      const knownSha256 = sha256ByFileKey?.get(item.fileKey);
      let fingerprint: string;
      try {
        if (knownSha256) {
          const dupBySha = await getTrackBySha256(knownSha256, database);
          if (dupBySha) {
            item.status = 'skipped_duplicate';
            item.trackId = dupBySha.id;
            item.reason = `Already in library as "${dupBySha.title}".`;
            job.skippedDuplicatesCount++;
            job.processedCount++;
            await emit(false);
            continue;
          }
        }
        fingerprint = await computeAudioFingerprint(file);
        item.fingerprint = fingerprint;
        const duplicate = await hasTrackFingerprint(fingerprint, database);
        if (duplicate) {
          item.status = 'skipped_duplicate';
          item.trackId = duplicate.id;
          item.reason = `Already in library as "${duplicate.title}".`;
          job.skippedDuplicatesCount++;
          job.processedCount++;
          await emit(false);
          continue;
        }
      } catch (err) {
        item.status = 'failed';
        item.reason = classifyStorageError(err);
        job.failedCount++;
        job.processedCount++;
        await emit(false);
        continue;
      }

      // 4. Storage quota pre-flight check
      const hasSpace = await checkStorageSpace(file.size);
      if (!hasSpace) {
        item.status = 'failed';
        item.reason = 'Insufficient estimated browser storage remaining for this file.';
        job.failedCount++;
        job.processedCount++;
        job.errorMessage = 'Storage quota nearly full. Remaining files were not imported.';
        abortedByQuota = true;
        break;
      }

      // 5. Extract metadata (Web Worker with fallback)
      const fallback = parseMetadataFromFilename(file.name);
      let meta: RawExtractedMetadata | null = null;
      try {
        meta = await extractMeta(file);
      } catch {
        // Metadata parsing failure shouldn't drop a valid audio track; use filename fallback
        meta = null;
      }

      // 6. Compress embedded artwork (never store giant raw covers)
      const trackId = createId();
      let artworkRecord: ArtworkRecord | null = null;
      if (meta?.coverData && meta.coverData.byteLength > 0) {
        try {
          const rawCoverBlob = new Blob([meta.coverData], {
            type: meta.coverMimeType || 'image/jpeg',
          });
          const compressed = await compressArtwork(rawCoverBlob);
          if (compressed) {
            artworkRecord = {
              id: trackId,
              blob: compressed.blob,
              mimeType: compressed.mimeType,
              width: compressed.width,
              height: compressed.height,
              byteSize: compressed.blob.size,
            };
          }
        } catch {
          artworkRecord = null;
        }
      }

      // 7. Create owned standalone Blob (safe for Safari/WebKit IndexedDB persistence)
      //    Retains exact original audio bytes with zero recompression.
      let ownedBlob: Blob;
      try {
        ownedBlob = new Blob([await file.arrayBuffer()], {
          type: validation.mimeType,
        });
      } catch (err) {
        item.status = 'failed';
        item.reason = classifyStorageError(err);
        job.failedCount++;
        job.processedCount++;
        await emit(false);
        continue;
      }

      const track: Track = {
        id: trackId,
        title: meta?.title || fallback.title,
        artist: meta?.artist || fallback.artist,
        album: meta?.album || 'Unknown Album',
        albumArtist: meta?.albumArtist || meta?.artist || fallback.artist,
        genre: meta?.genre || 'Unknown Genre',
        duration: meta?.duration ?? 0,
        year: meta?.year ?? null,
        trackNumber: meta?.trackNumber ?? fallback.trackNumber,
        format: validation.format,
        mimeType: validation.mimeType,
        originalFilename: file.name,
        fileSize: file.size,
        importedAt: Date.now(),
        playCount: 0,
        lastPlayedAt: null,
        isFavorite: 0,
        fingerprint,
        ...(knownSha256 ? { sha256: knownSha256 } : {}),
        ...(defaultTrackExtras ?? {}),
        hasArtwork: artworkRecord !== null,
        artworkId: artworkRecord ? artworkRecord.id : null,
        sourceModifiedAt: file.lastModified || null,
      };

      const audioRecord: AudioFileRecord = {
        trackId,
        blob: ownedBlob,
        mimeType: validation.mimeType,
        size: ownedBlob.size,
      };

      // 8. Atomic per-file IndexedDB commit
      try {
        await commitImportedTrack(track, audioRecord, artworkRecord, database);
        item.status = 'imported';
        item.trackId = trackId;
        job.importedCount++;
      } catch (err) {
        item.status = 'failed';
        item.reason = classifyStorageError(err);
        job.failedCount++;
        if (isQuotaExceededError(err)) {
          job.errorMessage = item.reason;
          job.processedCount++;
          abortedByQuota = true;
          break;
        }
      }

      job.processedCount++;
      await emit(false);

      // Yield briefly to keep UI responsive and Cancel taps instantaneous
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    if (abortedByQuota) {
      job.status = 'failed';
    } else if (job.status === 'running') {
      job.status = signal?.aborted ? 'cancelled' : 'completed';
    }
    job.currentFilename = null;
    await emit(true);
    return job;
  } finally {
    extractor?.dispose();
  }
}

/**
 * Recursively collects files from a DataTransferItemList (desktop drag-and-drop),
 * supporting folder drops via webkitGetAsEntry when available.
 */
export async function extractFilesFromDataTransfer(
  dataTransfer: DataTransfer,
): Promise<File[]> {
  const items = Array.from(dataTransfer.items ?? []);
  if (items.length === 0) {
    return Array.from(dataTransfer.files ?? []);
  }

  const collected: File[] = [];

  const readEntry = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      const file = await new Promise<File | null>((resolve) => {
        fileEntry.file(
          (f) => resolve(f),
          () => resolve(null),
        );
      });
      if (file) collected.push(file);
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      // readEntries returns batches (often <= 100 entries on Chromium)
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((resolve) => {
          reader.readEntries(
            (entries) => resolve(entries),
            () => resolve([]),
          );
        });
        if (batch.length === 0) break;
        for (const child of batch) {
          await readEntry(child);
        }
      }
    }
  };

  let usedEntries = false;
  for (const item of items) {
    const maybeGetEntry = (
      item as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }
    ).webkitGetAsEntry;
    if (typeof maybeGetEntry === 'function') {
      const entry = maybeGetEntry.call(item);
      if (entry) {
        usedEntries = true;
        await readEntry(entry);
      }
    }
  }

  if (!usedEntries) {
    return Array.from(dataTransfer.files ?? []);
  }
  return collected;
}

/**
 * Singleton import controller exposing reactive status for the UI and PWA update guard.
 */
export class ImportController {
  private snapshot: ImportProgressSnapshot = {
    activeJob: null,
    isRunning: false,
    isPaused: false,
  };
  private listeners = new Set<() => void>();
  private abortController: AbortController | null = null;
  private pausePromise: Promise<void> | null = null;
  private resumeResolver: (() => void) | null = null;

  getSnapshot = (): ImportProgressSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private notify(): void {
    for (const listener of this.listeners) listener();
  }

  async start(files: File[]): Promise<ImportJob | null> {
    if (this.snapshot.isRunning || files.length === 0) return null;

    const controller = new AbortController();
    this.abortController = controller;
    this.pausePromise = null;
    this.resumeResolver = null;
    this.snapshot = { activeJob: null, isRunning: true, isPaused: false };
    this.notify();

    try {
      const result = await runImportBatch(files, {
        signal: controller.signal,
        waitIfPaused: async () => {
          while (this.pausePromise && !controller.signal.aborted) {
            await this.pausePromise;
          }
        },
        onProgress: (job) => {
          this.snapshot = {
            activeJob: this.snapshot.isPaused ? { ...job, status: 'paused' } : job,
            isRunning: job.status === 'running' || job.status === 'paused',
            isPaused: this.snapshot.isPaused && job.status !== 'cancelled' && job.status !== 'completed' && job.status !== 'failed',
          };
          this.notify();
        },
      });
      this.snapshot = {
        activeJob: result,
        isRunning: false,
        isPaused: false,
      };
      this.notify();
      return result;
    } finally {
      this.abortController = null;
      this.pausePromise = null;
      this.resumeResolver = null;
    }
  }

  pause(): void {
    if (!this.snapshot.isRunning || this.snapshot.isPaused) return;
    this.pausePromise = new Promise<void>((resolve) => {
      this.resumeResolver = resolve;
    });
    this.snapshot = {
      ...this.snapshot,
      isPaused: true,
      activeJob: this.snapshot.activeJob
        ? { ...this.snapshot.activeJob, status: 'paused' }
        : null,
    };
    this.notify();
  }

  resume(): void {
    if (!this.snapshot.isPaused) return;
    const resolver = this.resumeResolver;
    this.pausePromise = null;
    this.resumeResolver = null;
    this.snapshot = {
      ...this.snapshot,
      isPaused: false,
      activeJob: this.snapshot.activeJob
        ? { ...this.snapshot.activeJob, status: 'running' }
        : null,
    };
    this.notify();
    resolver?.();
  }

  cancel(): void {
    this.abortController?.abort();
    if (this.resumeResolver) {
      const resolver = this.resumeResolver;
      this.pausePromise = null;
      this.resumeResolver = null;
      resolver();
    }
  }

  dismissJob(): void {
    if (!this.snapshot.isRunning) {
      this.snapshot = { activeJob: null, isRunning: false, isPaused: false };
      this.notify();
    }
  }
}

export const importController = new ImportController();

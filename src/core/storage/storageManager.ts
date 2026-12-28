import { getCommittedLibraryStats } from '../../db/tracksRepo';
import type { NoxDatabase } from '../../db/database';
import type { StorageDiagnostics } from '../../types/domain';

export const STORAGE_SAFETY_MARGIN_BYTES = 15 * 1024 * 1024; // 15 MB headroom

function getStorageManager(): StorageManager | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return navigator.storage;
}

export function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string; inner?: unknown };
  if (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  ) {
    return true;
  }
  if (typeof e.message === 'string' && /quota\s*exceeded|out of storage|no space left/i.test(e.message)) {
    return true;
  }
  if (e.inner) {
    return isQuotaExceededError(e.inner);
  }
  return false;
}

export function classifyStorageError(err: unknown): string {
  if (isQuotaExceededError(err)) {
    return 'Storage quota exceeded. Free space on this device or remove unused tracks before importing more.';
  }
  if (err && typeof err === 'object') {
    const e = err as { name?: string; message?: string };
    if (e.name === 'NotReadableError') {
      return 'File could not be read. It may have moved, expired, or be locked by the OS.';
    }
    if (e.name === 'SecurityError') {
      return 'Browser blocked access to local storage in this context.';
    }
    if (e.name === 'InvalidStateError') {
      return 'Database connection was interrupted. Please retry the import.';
    }
    if (typeof e.message === 'string' && e.message.trim().length > 0) {
      return e.message;
    }
  }
  return 'Unexpected storage failure occurred.';
}

export async function checkPersistentStorage(): Promise<{
  supported: boolean;
  persisted: boolean | null;
}> {
  const manager = getStorageManager();
  if (!manager || typeof manager.persisted !== 'function') {
    return { supported: false, persisted: null };
  }
  try {
    const persisted = await manager.persisted();
    return { supported: true, persisted };
  } catch {
    return { supported: true, persisted: null };
  }
}

export async function requestPersistentStorage(): Promise<{
  supported: boolean;
  granted: boolean | null;
}> {
  const manager = getStorageManager();
  if (!manager || typeof manager.persist !== 'function') {
    return { supported: false, granted: null };
  }
  try {
    const granted = await manager.persist();
    return { supported: true, granted };
  } catch {
    return { supported: true, granted: null };
  }
}

export async function estimateStorageQuota(): Promise<{
  supported: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  remainingBytes: number | null;
  usagePercent: number | null;
}> {
  const manager = getStorageManager();
  if (!manager || typeof manager.estimate !== 'function') {
    return {
      supported: false,
      usageBytes: null,
      quotaBytes: null,
      remainingBytes: null,
      usagePercent: null,
    };
  }
  try {
    const estimate = await manager.estimate();
    const usageBytes =
      typeof estimate.usage === 'number' && Number.isFinite(estimate.usage)
        ? estimate.usage
        : null;
    const quotaBytes =
      typeof estimate.quota === 'number' && Number.isFinite(estimate.quota) && estimate.quota > 0
        ? estimate.quota
        : null;
    const remainingBytes =
      usageBytes !== null && quotaBytes !== null
        ? Math.max(0, quotaBytes - usageBytes)
        : null;
    const usagePercent =
      usageBytes !== null && quotaBytes !== null && quotaBytes > 0
        ? Math.min(100, (usageBytes / quotaBytes) * 100)
        : null;
    return {
      supported: true,
      usageBytes,
      quotaBytes,
      remainingBytes,
      usagePercent,
    };
  } catch {
    return {
      supported: true,
      usageBytes: null,
      quotaBytes: null,
      remainingBytes: null,
      usagePercent: null,
    };
  }
}

export async function getStorageDiagnostics(
  database?: NoxDatabase,
): Promise<StorageDiagnostics> {
  const [persistState, estimate, libraryStats] = await Promise.all([
    checkPersistentStorage(),
    estimateStorageQuota(),
    getCommittedLibraryStats(database),
  ]);

  let warningLevel: StorageDiagnostics['warningLevel'] = 'unknown';
  if (estimate.usagePercent !== null && estimate.remainingBytes !== null) {
    if (estimate.usagePercent >= 92 || estimate.remainingBytes < 50 * 1024 * 1024) {
      warningLevel = 'critical';
    } else if (estimate.usagePercent >= 80 || estimate.remainingBytes < 250 * 1024 * 1024) {
      warningLevel = 'low';
    } else {
      warningLevel = 'ok';
    }
  }

  return {
    storageApiSupported: Boolean(getStorageManager()),
    persistApiSupported: typeof getStorageManager()?.persist === 'function',
    estimateApiSupported: estimate.supported,
    persisted: persistState.persisted,
    usageBytes: estimate.usageBytes,
    quotaBytes: estimate.quotaBytes,
    remainingBytes: estimate.remainingBytes,
    usagePercent: estimate.usagePercent,
    warningLevel,
    committedTrackCount: libraryStats.committedTrackCount,
    committedAudioBytes: libraryStats.committedAudioBytes,
  };
}

export async function hasEstimatedSpaceForFile(fileSize: number): Promise<boolean> {
  const estimate = await estimateStorageQuota();
  if (estimate.remainingBytes === null) return true; // Unknown quota — attempt write and handle QuotaExceededError
  return estimate.remainingBytes >= fileSize + STORAGE_SAFETY_MARGIN_BYTES;
}

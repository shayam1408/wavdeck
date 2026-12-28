import { db, type NoxDatabase } from './database';
import {
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type ImportJob,
  type PlayerStateRecord,
} from '../types/domain';

export async function loadSettings(database: NoxDatabase = db): Promise<AppSettings> {
  const rows = await database.settings.toArray();
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    theme: (map.get('theme') as AppSettings['theme']) ?? DEFAULT_APP_SETTINGS.theme,
    repeatMode:
      (map.get('repeatMode') as AppSettings['repeatMode']) ??
      DEFAULT_APP_SETTINGS.repeatMode,
    shuffleEnabled:
      typeof map.get('shuffleEnabled') === 'boolean'
        ? (map.get('shuffleEnabled') as boolean)
        : DEFAULT_APP_SETTINGS.shuffleEnabled,
    volume:
      typeof map.get('volume') === 'number'
        ? Math.min(1, Math.max(0, map.get('volume') as number))
        : DEFAULT_APP_SETTINGS.volume,
    muted:
      typeof map.get('muted') === 'boolean'
        ? (map.get('muted') as boolean)
        : DEFAULT_APP_SETTINGS.muted,
    seekStepSeconds:
      typeof map.get('seekStepSeconds') === 'number'
        ? (map.get('seekStepSeconds') as number)
        : DEFAULT_APP_SETTINGS.seekStepSeconds,
    sortBy:
      (map.get('sortBy') as AppSettings['sortBy']) ?? DEFAULT_APP_SETTINGS.sortBy,
    sortOrder:
      (map.get('sortOrder') as AppSettings['sortOrder']) ??
      DEFAULT_APP_SETTINGS.sortOrder,
  };
}

export async function saveSetting<K extends keyof AppSettings>(
  key: K,
  value: AppSettings[K],
  database: NoxDatabase = db,
): Promise<void> {
  await database.settings.put({
    key,
    value,
    updatedAt: Date.now(),
  });
}

export async function loadPlayerState(
  id: 'current' | 'previous',
  database: NoxDatabase = db,
): Promise<PlayerStateRecord | undefined> {
  return database.playerState.get(id);
}

export async function savePlayerState(
  state: Omit<PlayerStateRecord, 'updatedAt'>,
  database: NoxDatabase = db,
): Promise<void> {
  await database.playerState.put({
    ...state,
    updatedAt: Date.now(),
  });
}

/**
 * Snapshot the current session into `previous` before overwriting with a brand-new queue.
 */
export async function archiveCurrentAsPreviousSession(
  database: NoxDatabase = db,
): Promise<void> {
  await database.transaction('rw', database.playerState, async () => {
    const current = await database.playerState.get('current');
    if (current && current.currentTrackId && current.queue.length > 0) {
      await database.playerState.put({
        ...current,
        id: 'previous',
        updatedAt: Date.now(),
      });
    }
  });
}

export async function saveImportJob(
  job: ImportJob,
  database: NoxDatabase = db,
): Promise<void> {
  await database.importJobs.put({ ...job, updatedAt: Date.now() });
}

export async function getRecentImportJobs(
  limit: number = 10,
  database: NoxDatabase = db,
): Promise<ImportJob[]> {
  return database.importJobs.orderBy('startedAt').reverse().limit(limit).toArray();
}

export async function getLatestImportJob(
  database: NoxDatabase = db,
): Promise<ImportJob | undefined> {
  return database.importJobs.orderBy('startedAt').reverse().first();
}

export async function deleteImportJob(
  jobId: string,
  database: NoxDatabase = db,
): Promise<void> {
  await database.importJobs.delete(jobId);
}

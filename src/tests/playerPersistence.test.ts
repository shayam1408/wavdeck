import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NoxDatabase } from '../db/database';
import {
  archiveCurrentAsPreviousSession,
  loadPlayerState,
  loadSettings,
  savePlayerState,
  saveSetting,
} from '../db/stateRepo';

describe('playerPersistence / stateRepo', () => {
  let db: NoxDatabase;

  beforeEach(() => {
    db = new NoxDatabase(`nox-state-test-${Math.random().toString(36).slice(2)}`);
  });

  afterEach(async () => {
    await db.delete();
  });

  it('persists and restores current & previous player sessions and settings', async () => {
    await saveSetting('repeatMode', 'all', db);
    await saveSetting('shuffleEnabled', true, db);
    await saveSetting('volume', 0.65, db);

    const settings = await loadSettings(db);
    expect(settings.repeatMode).toBe('all');
    expect(settings.shuffleEnabled).toBe(true);
    expect(settings.volume).toBe(0.65);

    await savePlayerState(
      {
        id: 'current',
        currentTrackId: 'track-1',
        queue: [{ queueItemId: 'q1', trackId: 'track-1' }],
        originalQueue: [{ queueItemId: 'q1', trackId: 'track-1' }],
        queueIndex: 0,
        currentTime: 42.5,
        repeatMode: 'all',
        shuffleEnabled: true,
        sourceContext: { type: 'library', label: 'Library' },
      },
      db,
    );

    await archiveCurrentAsPreviousSession(db);
    const prev = await loadPlayerState('previous', db);
    expect(prev?.currentTrackId).toBe('track-1');
    expect(prev?.currentTime).toBe(42.5);
  });
});

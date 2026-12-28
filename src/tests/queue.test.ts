import { describe, expect, it } from 'vitest';
import {
  SHUFFLE_STORAGE_KEY,
  appendToQueue,
  buildQueue,
  clearQueueState,
  cycleRepeatMode,
  insertPlayNext,
  moveQueueItem,
  readPersistedShuffle,
  removeQueueItem,
  resolveNextIndex,
  resolvePreviousAction,
  smartAntiRepeatShuffle,
  toggleShuffleState,
  writePersistedShuffle,
} from '../core/queue/queueManager';

describe('queueManager', () => {
  it('builds a queue and preserves the clicked track at index 0 when shuffle is enabled', () => {
    const q = buildQueue(['t1', 't2', 't3', 't4'], 2, true, 'off', () => 0.1);
    expect(q.queue[0]?.trackId).toBe('t3');
    expect(q.queueIndex).toBe(0);
    expect(q.originalQueue.map((i) => i.trackId)).toEqual(['t1', 't2', 't3', 't4']);
  });

  it('inserts Play Next right after active item and appends Add to Queue at end', () => {
    let q = buildQueue(['t1', 't2', 't3'], 0, false, 'off');
    q = insertPlayNext(q, ['next1']);
    expect(q.queue.map((i) => i.trackId)).toEqual(['t1', 'next1', 't2', 't3']);
    q = appendToQueue(q, ['end1']);
    expect(q.queue.map((i) => i.trackId)).toEqual(['t1', 'next1', 't2', 't3', 'end1']);
  });

  it('reorders queue items and keeps queueIndex pointing at the active track', () => {
    let q = buildQueue(['t1', 't2', 't3', 't4'], 1, false, 'off');
    // Move t4 from 3 to 0 -> active t2 shifts from 1 to 2
    q = moveQueueItem(q, 3, 0);
    expect(q.queue.map((i) => i.trackId)).toEqual(['t4', 't1', 't2', 't3']);
    expect(q.queue[q.queueIndex]?.trackId).toBe('t2');
  });

  it('removes items safely and adjusts active index', () => {
    let q = buildQueue(['t1', 't2', 't3'], 2, false, 'off');
    q = removeQueueItem(q, q.queue[0]!.queueItemId);
    expect(q.queue.map((i) => i.trackId)).toEqual(['t2', 't3']);
    expect(q.queue[q.queueIndex]?.trackId).toBe('t3');

    q = clearQueueState(q);
    expect(q.queue).toHaveLength(0);
    expect(q.queueIndex).toBe(-1);
  });

  it('toggles shuffle on and restores original order anchored on active track when toggled off', () => {
    const start = buildQueue(['a', 'b', 'c', 'd'], 1, false, 'off');
    const shuffled = toggleShuffleState(start, () => 0.42);
    expect(shuffled.shuffleEnabled).toBe(true);
    expect(shuffled.queue[0]?.trackId).toBe('b');

    const restored = toggleShuffleState(shuffled);
    expect(restored.shuffleEnabled).toBe(false);
    expect(restored.queue.map((i) => i.trackId)).toEqual(['a', 'b', 'c', 'd']);
    expect(restored.queue[restored.queueIndex]?.trackId).toBe('b');
  });

  it('handles Repeat Off, All, and One for both automatic ended and manual next', () => {
    expect(cycleRepeatMode('off')).toBe('all');
    expect(cycleRepeatMode('all')).toBe('one');
    expect(cycleRepeatMode('one')).toBe('off');

    const offEnd = buildQueue(['a', 'b'], 1, false, 'off');
    expect(resolveNextIndex(offEnd, 'ended')).toBeNull();

    const allEnd = buildQueue(['a', 'b'], 1, false, 'all');
    expect(resolveNextIndex(allEnd, 'ended')).toBe(0);

    const oneEnd = buildQueue(['a', 'b'], 1, false, 'one');
    expect(resolveNextIndex(oneEnd, 'ended')).toBe(1);
    expect(resolveNextIndex(oneEnd, 'manual')).toBeNull();
  });

  it('handles Previous track restart threshold (>3s restarts, <=3s jumps back)', () => {
    const q = buildQueue(['a', 'b', 'c'], 1, false, 'off');
    expect(resolvePreviousAction(q, 5)).toEqual({ action: 'restart' });
    expect(resolvePreviousAction(q, 2)).toEqual({ action: 'jump', index: 0 });

    const atStartAll = buildQueue(['a', 'b', 'c'], 0, false, 'all');
    expect(resolvePreviousAction(atStartAll, 1)).toEqual({ action: 'jump', index: 2 });
  });

  it('persists shuffle preference in localStorage under wavdeck.shuffle', () => {
    localStorage.removeItem(SHUFFLE_STORAGE_KEY);
    try {
      expect(readPersistedShuffle()).toBeNull();
      writePersistedShuffle(true);
      expect(localStorage.getItem(SHUFFLE_STORAGE_KEY)).toBe('true');
      expect(readPersistedShuffle()).toBe(true);
      writePersistedShuffle(false);
      expect(localStorage.getItem(SHUFFLE_STORAGE_KEY)).toBe('false');
      expect(readPersistedShuffle()).toBe(false);
    } finally {
      localStorage.removeItem(SHUFFLE_STORAGE_KEY);
    }
  });

  it('prioritizes unplayed and least-recently played tracks in smartAntiRepeatShuffle', () => {
    const tracks = [
      { id: 'unplayed-a', lastPlayedAt: null },
      { id: 'unplayed-b', lastPlayedAt: null },
      { id: 'old-1', lastPlayedAt: 100 },
      { id: 'old-2', lastPlayedAt: 200 },
      { id: 'old-3', lastPlayedAt: 300 },
      { id: 'recent-1', lastPlayedAt: 9000 },
      { id: 'recent-2', lastPlayedAt: 9500 },
    ];

    const order = smartAntiRepeatShuffle(tracks, {}, () => 0.25);
    expect(order).toHaveLength(tracks.length);
    expect(new Set(order)).toEqual(new Set(tracks.map((t) => t.id)));
    // Tier 0: unplayed first
    expect(new Set(order.slice(0, 2))).toEqual(new Set(['unplayed-a', 'unplayed-b']));
    // Tier 1: older played middle (3 rested tracks)
    expect(new Set(order.slice(2, 5))).toEqual(new Set(['old-1', 'old-2', 'old-3']));
    // Tier 2: most recently played last (2 recent tracks)
    expect(new Set(order.slice(5, 7))).toEqual(new Set(['recent-1', 'recent-2']));

    // recentPlayMap overrides stale DB timestamp
    const overridden = smartAntiRepeatShuffle(
      [
        { id: 'a', lastPlayedAt: null },
        { id: 'b', lastPlayedAt: 100 },
        { id: 'c', lastPlayedAt: 200 },
      ],
      { a: 99999 },
      () => 0.1,
    );
    expect(overridden[2]).toBe('a');

    // excludeFirstId avoids repeating currently playing track at index 0
    const avoided = smartAntiRepeatShuffle(
      [
        { id: 'x', lastPlayedAt: null },
        { id: 'y', lastPlayedAt: null },
      ],
      {},
      () => 0.99,
    );
    const avoidedWithExclude = smartAntiRepeatShuffle(
      [
        { id: 'x', lastPlayedAt: null },
        { id: 'y', lastPlayedAt: null },
      ],
      {},
      () => 0.99,
      avoided[0],
    );
    expect(avoidedWithExclude[0]).not.toBe(avoided[0]);
  });

  it('falls back cleanly to Fisher-Yates shuffle when no recency signal exists', () => {
    const tracks = [
      { id: 't1', lastPlayedAt: null },
      { id: 't2', lastPlayedAt: null },
      { id: 't3', lastPlayedAt: null },
      { id: 't4', lastPlayedAt: null },
    ];
    const order = smartAntiRepeatShuffle(tracks, {}, () => 0.35);
    expect(order).toHaveLength(4);
    expect(new Set(order)).toEqual(new Set(['t1', 't2', 't3', 't4']));
  });
});

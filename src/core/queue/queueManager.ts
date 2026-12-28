import type { QueueItem, RepeatMode, Track } from '../../types/domain';
import { createId } from '../../utils/ids';

export const SHUFFLE_STORAGE_KEY = 'wavdeck.shuffle';

export function readPersistedShuffle(): boolean | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SHUFFLE_STORAGE_KEY);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

export function writePersistedShuffle(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SHUFFLE_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore localStorage quota / private browsing errors
  }
}

export interface QueueState {
  queue: QueueItem[];
  originalQueue: QueueItem[];
  queueIndex: number;
  shuffleEnabled: boolean;
  repeatMode: RepeatMode;
}

export function createQueueItem(trackId: string): QueueItem {
  return { queueItemId: createId(), trackId };
}

/**
 * Fisher-Yates shuffle returning a new array (never mutates input).
 */
export function fisherYatesShuffle<T>(
  items: readonly T[],
  rng: () => number = Math.random,
): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Smart Anti-Repeat Shuffle:
 * Prioritizes tracks not played recently (merging Dexie `lastPlayedAt` with
 * optional local `recentPlayMap` timestamps), while still Fisher-Yates shuffling
 * inside each freshness tier so every tap feels fresh without repeating recent songs.
 * Falls back cleanly to pure Fisher-Yates shuffle when no recency signal exists.
 */
export function smartAntiRepeatShuffle(
  tracks: readonly Pick<Track, 'id' | 'lastPlayedAt'>[],
  recentPlayMap: Record<string, number> = {},
  rng: () => number = Math.random,
  excludeFirstId?: string | null,
): string[] {
  if (tracks.length <= 1) {
    return tracks.map((t) => t.id);
  }

  const annotated = tracks.map((track) => {
    const localTs = recentPlayMap[track.id] ?? 0;
    const dbTs = track.lastPlayedAt ?? 0;
    return {
      id: track.id,
      lastPlayed: Math.max(dbTs, localTs),
    };
  });

  const unplayed = annotated.filter((t) => t.lastPlayed <= 0);
  const played = annotated.filter((t) => t.lastPlayed > 0);

  let ordered: string[];
  if (played.length === 0) {
    ordered = fisherYatesShuffle(annotated, rng).map((t) => t.id);
  } else {
    const minTs = Math.min(...played.map((t) => t.lastPlayed));
    const maxTs = Math.max(...played.map((t) => t.lastPlayed));

    if (unplayed.length === 0 && minTs === maxTs) {
      ordered = fisherYatesShuffle(annotated, rng).map((t) => t.id);
    } else {
      const sortedPlayed = [...played].sort((a, b) => a.lastPlayed - b.lastPlayed);
      const recentCount =
        sortedPlayed.length === 1
          ? unplayed.length > 0
            ? 1
            : 0
          : Math.max(1, Math.floor(sortedPlayed.length * 0.4));
      const splitIdx = Math.max(0, sortedPlayed.length - recentCount);
      const rested = sortedPlayed.slice(0, splitIdx);
      const recent = sortedPlayed.slice(splitIdx);

      ordered = [
        ...fisherYatesShuffle(unplayed, rng).map((t) => t.id),
        ...fisherYatesShuffle(rested, rng).map((t) => t.id),
        ...fisherYatesShuffle(recent, rng).map((t) => t.id),
      ];
    }
  }

  if (excludeFirstId && ordered.length > 1 && ordered[0] === excludeFirstId) {
    const first = ordered[0]!;
    ordered[0] = ordered[1]!;
    ordered[1] = first;
  }

  return ordered;
}

/**
 * Builds a fresh playback queue from track IDs.
 * When shuffle is enabled, keeps the selected start item at index 0 so playback
 * starts on the exact track the user tapped.
 */
export function buildQueue(
  trackIds: string[],
  startIndex: number = 0,
  shuffleEnabled: boolean = false,
  repeatMode: RepeatMode = 'off',
  rng: () => number = Math.random,
): QueueState {
  if (trackIds.length === 0) {
    return {
      queue: [],
      originalQueue: [],
      queueIndex: -1,
      shuffleEnabled,
      repeatMode,
    };
  }

  const clampedStart = Math.max(0, Math.min(startIndex, trackIds.length - 1));
  const originalQueue = trackIds.map((id) => createQueueItem(id));

  if (!shuffleEnabled) {
    return {
      queue: [...originalQueue],
      originalQueue,
      queueIndex: clampedStart,
      shuffleEnabled: false,
      repeatMode,
    };
  }

  const anchor = originalQueue[clampedStart]!;
  const others = originalQueue.filter((_, idx) => idx !== clampedStart);
  const shuffled = [anchor, ...fisherYatesShuffle(others, rng)];

  return {
    queue: shuffled,
    originalQueue,
    queueIndex: 0,
    shuffleEnabled: true,
    repeatMode,
  };
}

export function toggleShuffleState(
  state: QueueState,
  rng: () => number = Math.random,
): QueueState {
  const nextShuffle = !state.shuffleEnabled;
  if (state.queue.length === 0) {
    return { ...state, shuffleEnabled: nextShuffle };
  }

  const currentItem = state.queue[state.queueIndex] ?? null;

  if (nextShuffle) {
    const originalSnapshot = [...state.queue];
    if (!currentItem) {
      return {
        ...state,
        shuffleEnabled: true,
        originalQueue: originalSnapshot,
        queue: fisherYatesShuffle(originalSnapshot, rng),
        queueIndex: 0,
      };
    }
    const others = originalSnapshot.filter(
      (item) => item.queueItemId !== currentItem.queueItemId,
    );
    return {
      ...state,
      shuffleEnabled: true,
      originalQueue: originalSnapshot,
      queue: [currentItem, ...fisherYatesShuffle(others, rng)],
      queueIndex: 0,
    };
  }

  // Turning shuffle OFF: restore original order anchored on the currently playing item
  const restored =
    state.originalQueue.length > 0 ? [...state.originalQueue] : [...state.queue];
  const anchorIndex = currentItem
    ? restored.findIndex((item) => item.queueItemId === currentItem.queueItemId)
    : -1;

  return {
    ...state,
    shuffleEnabled: false,
    queue: restored,
    queueIndex: anchorIndex >= 0 ? anchorIndex : Math.max(0, Math.min(state.queueIndex, restored.length - 1)),
  };
}

export function insertPlayNext(state: QueueState, trackIds: string[]): QueueState {
  if (trackIds.length === 0) return state;
  const newItems = trackIds.map((id) => createQueueItem(id));

  if (state.queue.length === 0 || state.queueIndex < 0) {
    return {
      ...state,
      queue: newItems,
      originalQueue: [...newItems],
      queueIndex: 0,
    };
  }

  const insertAt = Math.min(state.queue.length, state.queueIndex + 1);
  const nextQueue = [...state.queue];
  nextQueue.splice(insertAt, 0, ...newItems);

  const currentItem = state.queue[state.queueIndex];
  const nextOriginal = [...state.originalQueue];
  if (currentItem) {
    const origIdx = nextOriginal.findIndex(
      (i) => i.queueItemId === currentItem.queueItemId,
    );
    if (origIdx >= 0) {
      nextOriginal.splice(origIdx + 1, 0, ...newItems);
    } else {
      nextOriginal.push(...newItems);
    }
  } else {
    nextOriginal.push(...newItems);
  }

  return {
    ...state,
    queue: nextQueue,
    originalQueue: nextOriginal,
  };
}

export function appendToQueue(state: QueueState, trackIds: string[]): QueueState {
  if (trackIds.length === 0) return state;
  const newItems = trackIds.map((id) => createQueueItem(id));

  if (state.queue.length === 0 || state.queueIndex < 0) {
    return {
      ...state,
      queue: newItems,
      originalQueue: [...newItems],
      queueIndex: 0,
    };
  }

  return {
    ...state,
    queue: [...state.queue, ...newItems],
    originalQueue: [...state.originalQueue, ...newItems],
  };
}

export function removeQueueItem(state: QueueState, queueItemId: string): QueueState {
  const removeIdx = state.queue.findIndex((i) => i.queueItemId === queueItemId);
  if (removeIdx === -1) return state;

  const nextQueue = state.queue.filter((i) => i.queueItemId !== queueItemId);
  const nextOriginal = state.originalQueue.filter((i) => i.queueItemId !== queueItemId);

  let nextIndex = state.queueIndex;
  if (nextQueue.length === 0) {
    nextIndex = -1;
  } else if (removeIdx < state.queueIndex) {
    nextIndex = state.queueIndex - 1;
  } else if (removeIdx === state.queueIndex) {
    nextIndex = Math.min(state.queueIndex, nextQueue.length - 1);
  }

  return {
    ...state,
    queue: nextQueue,
    originalQueue: nextOriginal,
    queueIndex: nextIndex,
  };
}

export function removeTrackFromQueue(state: QueueState, trackId: string): QueueState {
  let next = state;
  const matchingIds = state.queue
    .filter((item) => item.trackId === trackId)
    .map((item) => item.queueItemId);
  for (const qid of matchingIds) {
    next = removeQueueItem(next, qid);
  }
  return next;
}

export function moveQueueItem(
  state: QueueState,
  fromIndex: number,
  toIndex: number,
): QueueState {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= state.queue.length ||
    toIndex >= state.queue.length
  ) {
    return state;
  }

  const nextQueue = [...state.queue];
  const [moved] = nextQueue.splice(fromIndex, 1);
  if (!moved) return state;
  nextQueue.splice(toIndex, 0, moved);

  let nextIndex = state.queueIndex;
  if (state.queueIndex === fromIndex) {
    nextIndex = toIndex;
  } else if (fromIndex < state.queueIndex && toIndex >= state.queueIndex) {
    nextIndex = state.queueIndex - 1;
  } else if (fromIndex > state.queueIndex && toIndex <= state.queueIndex) {
    nextIndex = state.queueIndex + 1;
  }

  // Keep originalQueue in sync when shuffle is off
  const nextOriginal = state.shuffleEnabled ? state.originalQueue : [...nextQueue];

  return {
    ...state,
    queue: nextQueue,
    originalQueue: nextOriginal,
    queueIndex: nextIndex,
  };
}

export function clearQueueState(state: QueueState): QueueState {
  return {
    ...state,
    queue: [],
    originalQueue: [],
    queueIndex: -1,
  };
}

/**
 * Resolves the next queue index.
 * - `reason === 'ended'` honors `repeatMode === 'one'` by replaying current index.
 * - `reason === 'manual'` always advances past current track even when `repeatMode === 'one'`.
 * Returns `null` when playback should stop at the end of the queue.
 */
export function resolveNextIndex(
  state: QueueState,
  reason: 'manual' | 'ended',
): number | null {
  if (state.queue.length === 0) return null;

  if (reason === 'ended' && state.repeatMode === 'one') {
    return state.queueIndex >= 0 ? state.queueIndex : 0;
  }

  const candidate = state.queueIndex + 1;
  if (candidate < state.queue.length) {
    return candidate;
  }

  if (state.repeatMode === 'all') {
    return 0;
  }

  return null;
}

/**
 * Resolves Previous button behavior:
 * - If currentTime > 3s, signals `{ action: 'restart' }`.
 * - Otherwise moves to previous track (wrapping if repeatMode === 'all').
 */
export function resolvePreviousAction(
  state: QueueState,
  currentTime: number,
  restartThresholdSeconds: number = 3,
): { action: 'restart' } | { action: 'jump'; index: number } | { action: 'none' } {
  if (state.queue.length === 0) return { action: 'none' };
  if (currentTime > restartThresholdSeconds) {
    return { action: 'restart' };
  }
  const prev = state.queueIndex - 1;
  if (prev >= 0) {
    return { action: 'jump', index: prev };
  }
  if (state.repeatMode === 'all') {
    return { action: 'jump', index: state.queue.length - 1 };
  }
  return { action: 'restart' };
}

export function cycleRepeatMode(mode: RepeatMode): RepeatMode {
  if (mode === 'off') return 'all';
  if (mode === 'all') return 'one';
  return 'off';
}

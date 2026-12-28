import { useSyncExternalStore } from 'react';
import { getAudioEngine } from '../core/audio/audioEngine';
import type { PlayerSnapshot, PlayerTimeSnapshot } from '../types/domain';

/**
 * Subscribes ONLY to coarse playback state (track, status, queue, shuffle, repeat, volume).
 * Never re-renders on `timeupdate`!
 */
export function usePlayerSnapshot(): PlayerSnapshot {
  const engine = getAudioEngine();
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot);
}

/**
 * Subscribes to high-frequency currentTime/duration updates.
 * Use ONLY inside seek bars and timestamp labels so library lists stay silky smooth.
 */
export function usePlayerTime(): PlayerTimeSnapshot {
  const engine = getAudioEngine();
  return useSyncExternalStore(
    engine.subscribeTime,
    engine.getTimeSnapshot,
    engine.getTimeSnapshot,
  );
}

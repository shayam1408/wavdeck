import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearTrackDropBookmark,
  clearTrackLyrics,
  filterTracksByMood,
  getTrackDropBookmark,
  getTrackLyrics,
  getTrackMoods,
  resetTrackExtrasCacheForTest,
  setTrackDropBookmark,
  setTrackLyrics,
  toggleTrackMood,
} from '../core/library/trackExtras';
import { findActiveLyricIndex, parseLyrics } from '../core/lyrics/lrcParser';
import { buildQueue, moveQueueItem } from '../core/queue/queueManager';
import { sleepTimer } from '../core/sleep/sleepTimer';
import {
  buildTimerSegments,
  resolveTimerPhase,
} from '../core/workout/intervalTimer';
import * as audioEngineModule from '../core/audio/audioEngine';

describe('Step C — Gym Interval Timer state machine', () => {
  it('builds 30m Ride, 45m Ride, HIIT 1m/1m, and clamped custom presets', () => {
    const ride30 = buildTimerSegments('ride30');
    expect(ride30.reduce((s, x) => s + x.durationSec, 0)).toBe(30 * 60);

    const ride45 = buildTimerSegments('ride45');
    expect(ride45.reduce((s, x) => s + x.durationSec, 0)).toBe(45 * 60);

    const hiit = buildTimerSegments('hiit');
    // 5m warm-up + 8x (1m hard + 1m easy) + 3m cool-down = 24m
    expect(hiit.reduce((s, x) => s + x.durationSec, 0)).toBe(24 * 60);
    expect(hiit.filter((s) => s.kind === 'hard')).toHaveLength(8);
    expect(hiit.filter((s) => s.kind === 'easy')).toHaveLength(8);

    const customMin = buildTimerSegments('custom', 0);
    expect(customMin[0]?.durationSec).toBe(60);
    const customMax = buildTimerSegments('custom', 999);
    expect(customMax[0]?.durationSec).toBe(240 * 60);
  });

  it('resolves warm-up, sprint, recovery, cool-down, and completion phases accurately', () => {
    const segs = buildTimerSegments('hiit');

    const start = resolveTimerPhase(segs, 0);
    expect(start.phaseKind).toBe('warmup');
    expect(start.phaseLabel).toBe('WARM-UP');
    expect(start.remainingPhaseSec).toBe(300);
    expect(start.completed).toBe(false);

    const hard1 = resolveTimerPhase(segs, 300);
    expect(hard1.phaseKind).toBe('hard');
    expect(hard1.phaseLabel).toBe('HARD SPRINT');
    expect(hard1.round).toBe(1);
    expect(hard1.totalRounds).toBe(8);

    const easy1 = resolveTimerPhase(segs, 365);
    expect(easy1.phaseKind).toBe('easy');
    expect(easy1.phaseLabel).toBe('EASY RECOVERY');
    expect(easy1.remainingPhaseSec).toBe(55);

    const cooldown = resolveTimerPhase(segs, 300 + 16 * 60 + 10);
    expect(cooldown.phaseKind).toBe('cooldown');
    expect(cooldown.completed).toBe(false);

    const done = resolveTimerPhase(segs, 99999);
    expect(done.completed).toBe(true);
    expect(done.phaseLabel).toBe('COMPLETE');
    expect(done.remainingTotalSec).toBe(0);
  });
});

describe('Step C — Track Extras (PR Beat-Drop, Mood Tags, Lyrics)', () => {
  beforeEach(() => {
    localStorage.clear();
    resetTrackExtrasCacheForTest();
  });

  it('sets, persists, and clears PR beat-drop bookmarks safely', () => {
    expect(getTrackDropBookmark('t1')).toBeNull();
    const saved = setTrackDropBookmark('t1', 74.26);
    expect(saved).toBe(74.3);
    expect(getTrackDropBookmark('t1')).toBe(74.3);

    resetTrackExtrasCacheForTest();
    expect(getTrackDropBookmark('t1')).toBe(74.3);

    expect(setTrackDropBookmark('t1', -5)).toBe(0);
    clearTrackDropBookmark('t1');
    expect(getTrackDropBookmark('t1')).toBeNull();
  });

  it('toggles mood tags and filters tracks by selected mood', () => {
    const tracks = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    toggleTrackMood('a', 'Gym');
    toggleTrackMood('a', 'Hindi');
    toggleTrackMood('b', 'Cycling');
    expect(getTrackMoods('a')).toEqual(['Gym', 'Hindi']);

    expect(filterTracksByMood(tracks, 'Gym').map((t) => t.id)).toEqual(['a']);
    expect(filterTracksByMood(tracks, 'Cycling').map((t) => t.id)).toEqual(['b']);
    expect(filterTracksByMood(tracks, 'Study')).toEqual([]);
    expect(filterTracksByMood(tracks, null)).toHaveLength(3);

    toggleTrackMood('a', 'Gym');
    expect(getTrackMoods('a')).toEqual(['Hindi']);
  });

  it('saves and clears offline lyrics without altering track records', () => {
    setTrackLyrics('t1', '[00:01.00]Hello\n[00:05.00]World');
    expect(getTrackLyrics('t1')).toContain('Hello');
    clearTrackLyrics('t1');
    expect(getTrackLyrics('t1')).toBe('');
  });
});

describe('Step C — Synced .LRC Parser', () => {
  it('parses metadata-stripped multi-timestamp .lrc lines and tracks active line', () => {
    const raw = [
      '[ti:Test Song]',
      '[ar:Wavdeck]',
      '[00:02.50][00:12.00]Chorus line',
      '[00:07.10]Verse line',
      '[00:15.00]',
    ].join('\n');
    const parsed = parseLyrics(raw);
    expect(parsed.synced).toBe(true);
    expect(parsed.lines).toEqual([
      { timeSec: 2.5, text: 'Chorus line' },
      { timeSec: 7.1, text: 'Verse line' },
      { timeSec: 12, text: 'Chorus line' },
    ]);

    expect(findActiveLyricIndex(parsed.lines, 0.5)).toBe(-1);
    expect(findActiveLyricIndex(parsed.lines, 2.5)).toBe(0);
    expect(findActiveLyricIndex(parsed.lines, 8.0)).toBe(1);
    expect(findActiveLyricIndex(parsed.lines, 14.0)).toBe(2);
  });

  it('falls back cleanly to plain unsynced lyrics', () => {
    const parsed = parseLyrics('Line one\n\nLine two');
    expect(parsed.synced).toBe(false);
    expect(parsed.lines).toEqual([
      { timeSec: null, text: 'Line one' },
      { timeSec: null, text: 'Line two' },
    ]);
  });
});

describe('Step C — Sleep Timer & Queue Reorder', () => {
  beforeEach(() => {
    sleepTimer.setMode('off');
    vi.restoreAllMocks();
  });

  it('pauses audio engine when countdown timer expires', () => {
    const pauseSpy = vi.fn();
    vi.spyOn(audioEngineModule, 'getAudioEngine').mockReturnValue({
      pause: pauseSpy,
      subscribe: () => () => {},
      getSnapshot: () => ({ currentTrackId: 't1' }),
    } as unknown as ReturnType<typeof audioEngineModule.getAudioEngine>);

    sleepTimer.setMode(15);
    expect(sleepTimer.getSnapshot().mode).toBe(15);
    expect(sleepTimer.tick(Date.now() + 5 * 60 * 1000)).toBe(false);
    expect(pauseSpy).not.toHaveBeenCalled();

    expect(sleepTimer.tick(Date.now() + 16 * 60 * 1000)).toBe(true);
    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(sleepTimer.getSnapshot().mode).toBe('off');
  });

  it('pauses audio engine at end of track when trackId changes', () => {
    const listeners = new Set<() => void>();
    let currentTrackId = 'track-1';
    const pauseSpy = vi.fn();

    vi.spyOn(audioEngineModule, 'getAudioEngine').mockReturnValue({
      pause: pauseSpy,
      subscribe: (fn: () => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      getSnapshot: () => ({ currentTrackId }),
    } as unknown as ReturnType<typeof audioEngineModule.getAudioEngine>);

    sleepTimer.setMode('end_of_track');
    expect(sleepTimer.getSnapshot().mode).toBe('end_of_track');

    currentTrackId = 'track-2';
    for (const fn of listeners) fn();

    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(sleepTimer.getSnapshot().mode).toBe('off');
  });

  it('reorders Up Next queue items and preserves active track index', () => {
    const state = buildQueue(['t1', 't2', 't3', 't4'], 1, false, 'off');
    const moved = moveQueueItem(state, 3, 0);
    expect(moved.queue.map((i) => i.trackId)).toEqual(['t4', 't1', 't2', 't3']);
    expect(moved.queueIndex).toBe(2);
  });
});

describe('Step C — Standalone PWA Chin-Gap CSS invariants', () => {
  it('declares standalone 100vh overrides, flush/float dock anchors, and spotify bleed apron', async () => {
    const fsSpec = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const globalCss = fs.readFileSync('src/styles/global.css', 'utf8');
    expect(globalCss).toContain('@media (display-mode: standalone)');
    expect(globalCss).toContain('html.ios-standalone');
    expect(globalCss).toContain('height: 100vh;');
    expect(globalCss).toContain('.wavdeck-app-shell');
    expect(globalCss).toContain('.mobile-dock-flush');
    expect(globalCss).toContain('.mobile-dock-float');
    expect(globalCss).toContain('.spotify-nav-bleed::after');
  });
});

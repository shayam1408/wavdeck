import { getAudioEngine } from '../audio/audioEngine';

export type SleepTimerMode = 'off' | 'end_of_track' | 15 | 30 | 45 | 60;

export interface SleepTimerSnapshot {
  mode: SleepTimerMode;
  remainingSec: number | null;
}

class SleepTimerController {
  private mode: SleepTimerMode = 'off';
  private endsAtMs: number | null = null;
  private remainingSec: number | null = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private unsubEngine: (() => void) | null = null;
  private armedTrackId: string | null = null;
  private listeners = new Set<() => void>();
  private snapshotCache: SleepTimerSnapshot = { mode: 'off', remainingSec: null };

  getSnapshot = (): SleepTimerSnapshot => this.snapshotCache;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  setMode(mode: SleepTimerMode): void {
    this.clearTimers();
    this.mode = mode;

    if (mode === 'off') {
      this.endsAtMs = null;
      this.remainingSec = null;
      this.armedTrackId = null;
      this.emit();
      return;
    }

    if (mode === 'end_of_track') {
      const engine = getAudioEngine();
      this.armedTrackId = engine.getSnapshot().currentTrackId;
      this.endsAtMs = null;
      this.remainingSec = null;
      this.unsubEngine = engine.subscribe(() => {
        const nextTrackId = engine.getSnapshot().currentTrackId;
        if (this.armedTrackId && nextTrackId && nextTrackId !== this.armedTrackId) {
          engine.pause();
          this.setMode('off');
        }
      });
      this.emit();
      return;
    }

    this.endsAtMs = Date.now() + mode * 60 * 1000;
    this.remainingSec = mode * 60;
    this.intervalId = setInterval(() => this.tick(), 1000);
    this.emit();
  }

  /** Helper for deterministic unit testing of countdown expiration. */
  tick(nowMs: number = Date.now()): boolean {
    if (this.endsAtMs === null) return false;
    const rem = Math.max(0, Math.ceil((this.endsAtMs - nowMs) / 1000));
    if (rem <= 0) {
      this.clearTimers();
      this.mode = 'off';
      this.endsAtMs = null;
      this.remainingSec = null;
      try {
        getAudioEngine().pause();
      } catch {
        // Ignore
      }
      this.emit();
      return true;
    }
    if (rem !== this.remainingSec) {
      this.remainingSec = rem;
      this.emit();
    }
    return false;
  }

  private clearTimers(): void {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.unsubEngine) {
      this.unsubEngine();
      this.unsubEngine = null;
    }
  }

  private emit(): void {
    this.snapshotCache = { mode: this.mode, remainingSec: this.remainingSec };
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // Ignore
      }
    }
  }
}

export const sleepTimer = new SleepTimerController();

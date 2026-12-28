import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Flame,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Timer,
  X,
  Zap,
} from 'lucide-react';
import { getAudioEngine } from '../../core/audio/audioEngine';
import {
  getTrackDropBookmark,
  setTrackDropBookmark,
  subscribeTrackExtras,
} from '../../core/library/trackExtras';
import {
  buildTimerSegments,
  INTERVAL_PRESETS,
  resolveTimerPhase,
  type IntervalPresetId,
} from '../../core/workout/intervalTimer';
import { usePlayerSnapshot, usePlayerTime } from '../../hooks/usePlayer';
import { formatDuration } from '../../utils/format';

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

interface GymModeOverlayProps {
  open: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Full-screen OLED sweaty-hand Workout / Cycling deck:
 * - Oversized left (Prev), center (Play/Pause), and right (Next) tap zones
 * - Built-in Spin Bike Interval Timer (30m, 45m, HIIT 1m/1m, custom minutes)
 * - PR Beat-Drop bookmark (Set Drop / Jump to Drop)
 * - Optional Screen Wake Lock with graceful fallback
 */
export function GymModeOverlay({ open, onClose, onNotify }: GymModeOverlayProps) {
  const engine = getAudioEngine();
  const player = usePlayerSnapshot();
  const { currentTime, duration } = usePlayerTime();
  const track = player.currentTrack;

  const [preset, setPreset] = useState<IntervalPresetId>('hiit');
  const [customMinutes, setCustomMinutes] = useState(20);
  const [timerRunning, setTimerRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [phaseFlash, setPhaseFlash] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [dropVersion, setDropVersion] = useState(0);

  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const lastPhaseIndexRef = useRef<number>(0);

  useEffect(() => subscribeTrackExtras(() => setDropVersion((v) => v + 1)), []);

  const dropTime = useMemo(() => {
    void dropVersion;
    return getTrackDropBookmark(track?.id);
  }, [track?.id, dropVersion]);

  const segments = useMemo(
    () => buildTimerSegments(preset, customMinutes),
    [preset, customMinutes],
  );
  const phase = useMemo(
    () => resolveTimerPhase(segments, elapsedSec),
    [segments, elapsedSec],
  );

  // Request Screen Wake Lock while Gym Mode is open (optional, never throws)
  useEffect(() => {
    if (!open) return;
    let active = true;

    const acquire = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
        };
        if (!nav.wakeLock?.request) return;
        const sentinel = await nav.wakeLock.request('screen');
        if (!active) {
          await sentinel.release().catch(() => {});
          return;
        }
        wakeLockRef.current = sentinel;
        setWakeLockActive(true);
      } catch {
        setWakeLockActive(false);
      }
    };

    void acquire();

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && active && !wakeLockRef.current) {
        void acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      const sentinel = wakeLockRef.current;
      wakeLockRef.current = null;
      setWakeLockActive(false);
      if (sentinel) {
        void sentinel.release().catch(() => {});
      }
    };
  }, [open]);

  // Interval timer tick loop (completely independent of audio playback)
  useEffect(() => {
    if (!open || !timerRunning) return;
    const id = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [open, timerRunning]);

  // Visual phase flash + gentle haptic on phase change
  useEffect(() => {
    if (!open) return;
    if (phase.completed && timerRunning) {
      setTimerRunning(false);
      setPhaseFlash(true);
      try {
        navigator.vibrate?.([120, 80, 120]);
      } catch {
        // Ignore
      }
      const t = setTimeout(() => setPhaseFlash(false), 750);
      return () => clearTimeout(t);
    }

    if (timerRunning && phase.segmentIndex !== lastPhaseIndexRef.current) {
      lastPhaseIndexRef.current = phase.segmentIndex;
      setPhaseFlash(true);
      try {
        navigator.vibrate?.([80, 40, 80]);
      } catch {
        // Ignore
      }
      const t = setTimeout(() => setPhaseFlash(false), 550);
      return () => clearTimeout(t);
    }
    lastPhaseIndexRef.current = phase.segmentIndex;
    return undefined;
  }, [open, phase.segmentIndex, phase.completed, timerRunning]);

  if (!open) return null;

  const isPlaying = player.status === 'playing' || player.status === 'loading';
  const effectiveDuration = duration || track?.duration || 0;
  const pct = effectiveDuration > 0 ? Math.min(100, (currentTime / effectiveDuration) * 100) : 0;

  const badgeTone =
    phase.phaseKind === 'hard'
      ? 'bg-red-500/20 text-red-400 border-red-500/40'
      : phase.phaseKind === 'easy'
        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
        : phase.phaseKind === 'warmup' || phase.phaseKind === 'cooldown'
          ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
          : 'bg-sky-500/20 text-sky-300 border-sky-500/40';

  const handleSelectPreset = (nextPreset: IntervalPresetId) => {
    setPreset(nextPreset);
    setTimerRunning(false);
    setElapsedSec(0);
    lastPhaseIndexRef.current = 0;
  };

  const handleSetDrop = () => {
    if (!track) return;
    const saved = setTrackDropBookmark(track.id, currentTime);
    onNotify?.(`PR Drop saved at ${formatDuration(saved)}`);
  };

  const handleJumpDrop = () => {
    if (!track || dropTime === null) return;
    engine.seek(dropTime);
    if (!isPlaying) {
      void engine.play();
    }
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex flex-col justify-between bg-black text-white pt-[calc(env(safe-area-inset-top,0px)+10px)] pb-[calc(env(safe-area-inset-bottom,0px)+14px)] px-4 transition-colors duration-300 ${
        phaseFlash
          ? phase.phaseKind === 'hard'
            ? 'bg-[#2a0909]'
            : 'bg-[#082115]'
          : 'bg-black'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="Gym and Cycling Mode"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--nox-accent-soft)] text-[var(--nox-accent)]">
            <Flame size={17} />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-white/90">
              Gym / Cycling
            </p>
            <p className="text-[10px] text-white/50">
              {wakeLockActive ? 'Screen Awake On' : 'High-Contrast Deck'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          aria-label="Exit Gym Mode"
        >
          <X size={20} />
        </button>
      </div>

      {/* Spin Bike / Interval Timer Panel */}
      <div className="mt-2 rounded-2xl border border-white/12 bg-[#0c0c0e] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${badgeTone}`}>
            <Timer size={12} />
            {phase.phaseLabel}
            {phase.round && phase.totalRounds ? ` · ${phase.round}/${phase.totalRounds}` : ''}
          </span>
          <span className="font-mono text-xs tabular-nums text-white/55">
            TOTAL LEFT {formatClock(phase.remainingTotalSec)}
          </span>
        </div>

        <div className="mt-2.5 flex items-end justify-between gap-3">
          <p className="font-mono text-[44px] font-bold leading-none tabular-nums tracking-tight text-white">
            {formatClock(phase.remainingPhaseSec)}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (phase.completed) {
                  setElapsedSec(0);
                  lastPhaseIndexRef.current = 0;
                }
                setTimerRunning((r) => !r);
              }}
              className="flex h-11 items-center gap-1.5 rounded-xl bg-[var(--nox-accent)] px-4 text-xs font-bold uppercase tracking-wider text-[var(--nox-text-on-accent)]"
            >
              {timerRunning ? <Pause size={15} className="fill-current" /> : <Play size={15} className="fill-current" />}
              {timerRunning ? 'Pause' : phase.completed ? 'Restart' : 'Start'}
            </button>
            <button
              type="button"
              onClick={() => {
                setTimerRunning(false);
                setElapsedSec(0);
                lastPhaseIndexRef.current = 0;
              }}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-white/5 text-white/80 hover:bg-white/10"
              aria-label="Reset interval timer"
            >
              <RotateCcw size={16} />
            </button>
          </div>
        </div>

        {/* Phase progress bar */}
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-[var(--nox-accent)] transition-[width] duration-300"
            style={{ width: `${phase.phaseProgressPct}%` }}
          />
        </div>

        {/* Presets */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {INTERVAL_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => handleSelectPreset(p.id)}
              className={`min-h-[30px] rounded-full px-2.5 text-[11px] font-semibold transition-colors ${
                preset === p.id
                  ? 'bg-white text-black'
                  : 'bg-white/10 text-white/75 hover:bg-white/18'
              }`}
            >
              {p.label}
            </button>
          ))}
          {preset === 'custom' && (
            <label className="ml-1 inline-flex items-center gap-1 text-[11px] text-white/70">
              <input
                type="number"
                min={1}
                max={240}
                value={customMinutes}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setCustomMinutes(Number.isFinite(val) ? Math.max(1, Math.min(240, val)) : 20);
                  setTimerRunning(false);
                  setElapsedSec(0);
                }}
                aria-label="Custom minutes"
                className="w-14 rounded-lg border border-white/20 bg-black px-2 py-1 text-center font-mono text-xs tabular-nums text-white"
              />
              min
            </label>
          )}
        </div>
      </div>

      {/* Huge Active Track Display + PR Beat-Drop */}
      <div className="my-2 text-center">
        <h1 className="line-clamp-2 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
          {track?.title ?? 'No track loaded'}
        </h1>
        <p className="mt-1 truncate text-base font-medium text-white/65">
          {track?.artist ?? 'Select music in Wavdeck'}
        </p>

        {/* Tabular track progress */}
        <div className="mx-auto mt-3 max-w-md">
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
            <div
              className="h-full rounded-full bg-[var(--nox-accent)]"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div className="mt-1 flex justify-between font-mono text-xs tabular-nums text-white/55">
            <span>{formatDuration(currentTime)}</span>
            <span>{formatDuration(effectiveDuration)}</span>
          </div>
        </div>

        {/* PR Beat-Drop Bookmark Controls */}
        {track && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={handleSetDrop}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 text-xs font-bold uppercase tracking-wider text-white hover:bg-white/20"
            >
              <Zap size={14} className="text-[var(--nox-accent)]" />
              Set Drop ({formatDuration(currentTime)})
            </button>
            {dropTime !== null && (
              <button
                type="button"
                onClick={handleJumpDrop}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-[var(--nox-accent)] px-4 text-xs font-bold uppercase tracking-wider text-[var(--nox-text-on-accent)]"
              >
                <Zap size={14} className="fill-current" />
                Jump to Drop · {formatDuration(dropTime)}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Sweaty-Hand Oversized Tap Zones: Prev | Huge Play/Pause | Next */}
      <div className="grid min-h-[168px] grid-cols-12 gap-2.5 sm:min-h-[196px]">
        <button
          type="button"
          onClick={() => void engine.previous()}
          className="col-span-3 flex flex-col items-center justify-center gap-2 rounded-3xl border border-white/15 bg-[#121215] text-white active:scale-[0.97] active:bg-white/15"
          aria-label="Previous or restart track"
        >
          <SkipBack size={36} className="fill-current" />
          <span className="text-[11px] font-bold uppercase tracking-wider text-white/70">Prev</span>
        </button>

        <button
          type="button"
          onClick={() => void engine.togglePlayPause()}
          className="col-span-6 flex flex-col items-center justify-center gap-2 rounded-3xl bg-white text-black active:scale-[0.97] active:bg-zinc-200"
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? (
            <Pause size={54} className="fill-current" />
          ) : (
            <Play size={54} className="ml-1.5 fill-current" />
          )}
          <span className="text-xs font-extrabold uppercase tracking-[0.18em]">
            {isPlaying ? 'Pause' : 'Play'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => void engine.next()}
          className="col-span-3 flex flex-col items-center justify-center gap-2 rounded-3xl border border-white/15 bg-[#121215] text-white active:scale-[0.97] active:bg-white/15"
          aria-label="Next track"
        >
          <SkipForward size={36} className="fill-current" />
          <span className="text-[11px] font-bold uppercase tracking-wider text-white/70">Next</span>
        </button>
      </div>
    </div>
  );
}

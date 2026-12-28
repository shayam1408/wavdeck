import { useEffect, useState } from 'react';
import {
  CloudRain,
  Sliders,
  Sparkles,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
import {
  AMBIENT_SOUNDS,
  audioLab,
  EQ_LABELS,
  EQ_PRESETS,
  SPEED_PRESETS,
  type AudioLabSnapshot,
} from '../../core/audio/audioLab';

interface AudioLabModalProps {
  open: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export function AudioLabModal({ open, onClose, onNotify }: AudioLabModalProps) {
  const [snap, setSnap] = useState<AudioLabSnapshot>(() => audioLab.getSnapshot());

  useEffect(() => audioLab.subscribe(() => setSnap(audioLab.getSnapshot())), []);

  if (!open) return null;

  const handleToggleMaster = () => {
    const next = !snap.enabled;
    audioLab.setEnabled(next);
    const updated = audioLab.getSnapshot();
    if (updated.error) {
      onNotify?.(updated.error);
    } else {
      onNotify?.(
        next
          ? 'Audio Lab ON (foreground DSP active).'
          : 'Audio Lab OFF — restored native offline playback path.',
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-2 sm:items-center sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Audio Lab"
      onClick={onClose}
    >
      <div
        className="flex max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-18px)] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] text-[var(--nox-text-primary)] shadow-2xl nox-glass-surface"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--nox-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--nox-accent-soft)] text-[var(--nox-accent)]">
              <Sliders size={16} />
            </span>
            <div>
              <h2 className="text-sm font-bold">Audio Lab</h2>
              <p className="text-[11px] text-[var(--nox-text-secondary)]">
                Opt-in foreground DSP · 0 KB offline ambient mixer
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--nox-text-muted)] hover:bg-[var(--nox-surface-hover)]"
            aria-label="Close Audio Lab"
          >
            <X size={17} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 pb-[calc(env(safe-area-inset-bottom,0px)+18px)]">
          {/* Master Opt-In Toggle */}
          <div className="rounded-2xl border border-[var(--nox-border)] bg-[var(--nox-surface)] p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">
                  Audio Lab:{' '}
                  <span className={snap.enabled ? 'text-[var(--nox-accent)]' : 'text-[var(--nox-text-muted)]'}>
                    {snap.enabled ? 'ON' : 'OFF'}
                  </span>
                </p>
                <p className="mt-0.5 text-[11px] leading-snug text-[var(--nox-text-secondary)]">
                  Foreground effects mode — turn OFF for maximum iOS background battery &amp; lock-screen stability.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={snap.enabled}
                onClick={handleToggleMaster}
                className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${
                  snap.enabled ? 'bg-[var(--nox-accent)]' : 'bg-white/15'
                }`}
              >
                <span
                  className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-transform ${
                    snap.enabled ? 'translate-x-7' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
            {snap.error && (
              <p className="mt-2 break-words text-[11px] text-[var(--nox-danger)]">{snap.error}</p>
            )}
          </div>

          {/* Speed & Slowed + Reverb */}
          <section className={snap.enabled ? '' : 'opacity-65'}>
            <div className="mb-2 flex items-center gap-1.5">
              <Sparkles size={14} className="text-[var(--nox-accent)]" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
                Speed &amp; Slowed + Reverb
              </h3>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {SPEED_PRESETS.map((p) => {
                const active = snap.speedPreset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => audioLab.applySpeedPreset(p.id)}
                    className={`rounded-full px-3 py-1.5 text-[11px] font-semibold transition-colors ${
                      active
                        ? 'bg-[var(--nox-accent)] text-[var(--nox-text-on-accent)]'
                        : 'bg-[var(--nox-surface)] text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)]'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 space-y-3 rounded-xl bg-[var(--nox-surface)] p-3">
              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-[var(--nox-text-secondary)]">Playback Speed</span>
                  <span className="font-mono font-semibold tabular-nums text-[var(--nox-accent)]">
                    {snap.speed.toFixed(2)}×
                  </span>
                </div>
                <input
                  type="range"
                  min={0.7}
                  max={1.4}
                  step={0.01}
                  value={snap.speed}
                  aria-label="Playback speed"
                  onChange={(e) => audioLab.setSpeed(Number(e.target.value))}
                  className="w-full accent-[var(--nox-accent)]"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between text-xs">
                  <span className="text-[var(--nox-text-secondary)]">Algorithmic Reverb (Wet)</span>
                  <span className="font-mono font-semibold tabular-nums text-[var(--nox-accent)]">
                    {Math.round(snap.reverbWet * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.7}
                  step={0.01}
                  value={snap.reverbWet}
                  aria-label="Reverb wet mix"
                  onChange={(e) => audioLab.setReverbWet(Number(e.target.value))}
                  className="w-full accent-[var(--nox-accent)]"
                />
              </div>

              <label className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--nox-text-secondary)]">
                  Pitch Shift (authentic Slowed / Nightcore)
                </span>
                <input
                  type="checkbox"
                  checked={snap.pitchShift}
                  onChange={(e) => audioLab.setPitchShift(e.target.checked)}
                  className="h-4 w-4 accent-[var(--nox-accent)]"
                />
              </label>
            </div>
          </section>

          {/* 10-Band Equalizer */}
          <section className={snap.enabled ? '' : 'opacity-65'}>
            <div className="mb-2 flex items-center gap-1.5">
              <Waves size={14} className="text-[var(--nox-accent)]" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
                10-Band Equalizer
              </h3>
            </div>

            <div className="mb-2.5 flex flex-wrap gap-1.5">
              {EQ_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => audioLab.applyEqPreset(p.id)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    snap.eqPreset === p.id
                      ? 'bg-[var(--nox-accent)] text-[var(--nox-text-on-accent)]'
                      : 'bg-[var(--nox-surface)] text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-5 gap-2 rounded-xl bg-[var(--nox-surface)] p-3 sm:grid-cols-10">
              {EQ_LABELS.map((label, idx) => {
                const db = snap.eqGains[idx] ?? 0;
                return (
                  <div key={label} className="flex flex-col items-center gap-1">
                    <span className="font-mono text-[9px] tabular-nums text-[var(--nox-accent)]">
                      {db > 0 ? `+${db}` : db}
                    </span>
                    <div className="flex h-24 w-6 items-center justify-center">
                      <input
                        type="range"
                        min={-12}
                        max={12}
                        step={0.5}
                        value={db}
                        aria-label={`EQ band ${label} Hz`}
                        onChange={(e) => audioLab.setEqBand(idx, Number(e.target.value))}
                        className="h-4 w-20 -rotate-90 accent-[var(--nox-accent)]"
                      />
                    </div>
                    <span className="font-mono text-[9px] text-[var(--nox-text-muted)]">{label}</span>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 100% Offline Study & Focus Ambient Soundscape Mixer */}
          <section className="border-t border-[var(--nox-border)] pt-4">
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <CloudRain size={14} className="text-[var(--nox-accent)]" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
                  Offline Study Ambient Mixer
                </h3>
              </div>
              {snap.activeAmbients.length > 0 && (
                <button
                  type="button"
                  onClick={() => audioLab.stopAllAmbient()}
                  className="rounded-full bg-[var(--nox-danger-soft)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--nox-danger)]"
                >
                  Stop Ambient
                </button>
              )}
            </div>
            <p className="mb-2.5 text-[11px] text-[var(--nox-text-secondary)]">
              0 KB procedural audio — works in Airplane Mode with or without music playing.
            </p>

            <div className="grid grid-cols-2 gap-2">
              {AMBIENT_SOUNDS.map((sound) => {
                const active = snap.activeAmbients.includes(sound.id);
                return (
                  <button
                    key={sound.id}
                    type="button"
                    onClick={() => audioLab.toggleAmbient(sound.id)}
                    aria-pressed={active}
                    className={`rounded-xl border p-2.5 text-left transition-colors ${
                      active
                        ? 'border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)]'
                        : 'border-[var(--nox-border)] bg-[var(--nox-surface)] hover:bg-[var(--nox-surface-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold">{sound.label}</span>
                      {active && (
                        <span className="h-2 w-2 rounded-full bg-[var(--nox-accent)] wayne-pulse" />
                      )}
                    </div>
                    <p className="mt-0.5 text-[10px] text-[var(--nox-text-muted)]">
                      {sound.subtitle}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex items-center gap-2.5 rounded-xl bg-[var(--nox-surface)] px-3 py-2">
              <Volume2 size={14} className="shrink-0 text-[var(--nox-text-muted)]" />
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={snap.ambientVolume}
                aria-label="Ambient mixer volume"
                onChange={(e) => audioLab.setAmbientVolume(Number(e.target.value))}
                className="w-full accent-[var(--nox-accent)]"
              />
              <span className="w-9 text-right font-mono text-[11px] tabular-nums text-[var(--nox-text-secondary)]">
                {Math.round(snap.ambientVolume * 100)}%
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

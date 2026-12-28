import { useEffect, useState } from 'react';
import { Moon, X } from 'lucide-react';
import { sleepTimer, type SleepTimerMode } from '../../core/sleep/sleepTimer';

interface SleepTimerModalProps {
  open: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

const OPTIONS: { mode: SleepTimerMode; label: string; detail: string }[] = [
  { mode: 15, label: '15 minutes', detail: 'Pause playback after 15m' },
  { mode: 30, label: '30 minutes', detail: 'Pause playback after 30m' },
  { mode: 45, label: '45 minutes', detail: 'Pause playback after 45m' },
  { mode: 60, label: '60 minutes', detail: 'Pause playback after 1h' },
  { mode: 'end_of_track', label: 'End of Track', detail: 'Stop after current song finishes' },
  { mode: 'off', label: 'Off', detail: 'Keep playing normally' },
];

function formatRem(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function SleepTimerModal({ open, onClose, onNotify }: SleepTimerModalProps) {
  const [snap, setSnap] = useState(() => sleepTimer.getSnapshot());

  useEffect(() => sleepTimer.subscribe(() => setSnap(sleepTimer.getSnapshot())), []);

  if (!open) return null;

  const handleSelect = (mode: SleepTimerMode, label: string) => {
    sleepTimer.setMode(mode);
    onNotify?.(mode === 'off' ? 'Sleep timer turned off.' : `Sleep timer set: ${label}`);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 pb-[calc(env(safe-area-inset-bottom,0px)+14px)] sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-label="Sleep and Study Timer"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] p-4 shadow-2xl nox-glass-surface"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Moon size={16} className="text-[var(--nox-accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--nox-text-primary)]">
                Sleep / Study Timer
              </h2>
              {snap.mode !== 'off' && (
                <p className="font-mono text-[11px] tabular-nums text-[var(--nox-accent)]">
                  {snap.mode === 'end_of_track'
                    ? 'Active · End of current track'
                    : `Remaining: ${formatRem(snap.remainingSec ?? 0)}`}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--nox-text-muted)] hover:bg-[var(--nox-surface-hover)]"
            aria-label="Close sleep timer"
          >
            <X size={16} />
          </button>
        </div>

        <div className="space-y-1">
          {OPTIONS.map((opt) => {
            const active = snap.mode === opt.mode;
            return (
              <button
                key={String(opt.mode)}
                type="button"
                onClick={() => handleSelect(opt.mode, opt.label)}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition-colors ${
                  active
                    ? 'bg-[var(--nox-accent-soft)] text-[var(--nox-accent)]'
                    : 'text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]'
                }`}
              >
                <div>
                  <p className="text-sm font-medium">{opt.label}</p>
                  <p className="text-[11px] text-[var(--nox-text-muted)]">{opt.detail}</p>
                </div>
                {active && (
                  <span className="rounded-full bg-[var(--nox-accent)] px-2 py-0.5 text-[10px] font-bold text-[var(--nox-text-on-accent)]">
                    Active
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

import { memo } from 'react';

interface EqualizerBarsProps {
  playing: boolean;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Fluid 5-bar micro-waveform equalizer using GPU-accelerated `transform: scaleY(...)`.
 * Pure CSS/DOM (ZERO Web Audio API / AudioContext) so iOS background & Lock Screen
 * playback remain 100% glitch-free.
 */
export const EqualizerBars = memo(function EqualizerBars({
  playing,
  size = 'md',
  className = '',
}: EqualizerBarsProps) {
  const heightClass = size === 'sm' ? 'h-3' : 'h-4';
  const barWidthClass = size === 'sm' ? 'w-[2px]' : 'w-[2.5px]';

  return (
    <span
      className={`nox-eq ${playing ? 'nox-eq-playing' : 'nox-eq-paused'} inline-flex items-end gap-[2.5px] ${heightClass} ${className}`}
      aria-hidden="true"
    >
      <span className={`nox-eq-bar nox-eq-bar-1 ${barWidthClass} h-full rounded-full bg-[var(--nox-accent)]`} />
      <span className={`nox-eq-bar nox-eq-bar-2 ${barWidthClass} h-full rounded-full bg-[var(--nox-accent)]`} />
      <span className={`nox-eq-bar nox-eq-bar-3 ${barWidthClass} h-full rounded-full bg-[var(--nox-accent)]`} />
      <span className={`nox-eq-bar nox-eq-bar-4 ${barWidthClass} h-full rounded-full bg-[var(--nox-accent)]`} />
      <span className={`nox-eq-bar nox-eq-bar-5 ${barWidthClass} h-full rounded-full bg-[var(--nox-accent)]`} />
    </span>
  );
});

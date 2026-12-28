import { memo, useState } from 'react';
import { getAudioEngine } from '../../core/audio/audioEngine';
import { usePlayerTime } from '../../hooks/usePlayer';
import { useTheme } from '../../hooks/useTheme';
import { formatDuration } from '../../utils/format';

interface SeekBarProps {
  compact?: boolean;
  showTimes?: boolean;
  className?: string;
}

/**
 * Isolated high-frequency time subscriber.
 * Adapts styling per skin: segmented precision rail (Wayne Tactical HUD),
 * thick translucent pill scrubber (Apple Music), signal-orange tape rail (Cassette).
 */
export const SeekBar = memo(function SeekBar({
  compact = false,
  showTimes = true,
  className = '',
}: SeekBarProps) {
  const theme = useTheme();
  const { currentTime, duration } = usePlayerTime();
  const [scrubValue, setScrubValue] = useState<number | null>(null);

  const displayedTime = scrubValue ?? currentTime;
  const max = duration > 0 ? duration : 0;
  const pct = max > 0 ? Math.min(100, Math.max(0, (displayedTime / max) * 100)) : 0;
  const isScrubbing = scrubValue !== null;

  if (compact) {
    return (
      <div className={`w-full h-[2px] bg-[var(--nox-border)] overflow-hidden ${className}`}>
        <div
          className="h-full bg-[var(--nox-accent)] transition-[width] duration-150 ease-linear"
          style={{ width: `${pct}%` }}
        />
      </div>
    );
  }

  return (
    <div className={`w-full ${className}`}>
      <div className="relative flex items-center h-6">
        {theme === 'batman' ? (
          /* Wayne Tactical HUD precision segmented rail (absolute so it spans 100% under the slider) */
          <div className="pointer-events-none absolute inset-x-0 flex h-2 items-center gap-[2px]">
            {Array.from({ length: 36 }).map((_, idx) => {
              const filled = ((idx + 0.5) / 36) * 100 <= pct;
              return (
                <span
                  key={idx}
                  className={`h-full flex-1 rounded-[1px] transition-colors ${
                    filled ? 'bg-[#e2e8f0]' : 'bg-white/14'
                  }`}
                />
              );
            })}
          </div>
        ) : (
          <div
            className={`pointer-events-none absolute inset-x-0 rounded-full overflow-hidden transition-[height] duration-150 ${
              theme === 'apple'
                ? isScrubbing
                  ? 'h-2.5 bg-white/28'
                  : 'h-1.5 bg-white/22'
                : 'h-1 bg-[var(--nox-border-strong)]'
            }`}
          >
            <div
              className={`h-full ${
                theme === 'apple' ? 'bg-white' : 'bg-[var(--nox-accent)]'
              }`}
              style={{ width: `${pct}%` }}
            />
          </div>
        )}
        <input
          type="range"
          min={0}
          max={max > 0 ? max : 1}
          step={0.1}
          value={Math.min(displayedTime, max > 0 ? max : 1)}
          disabled={max <= 0}
          aria-label="Seek playback position"
          onInput={(e) => {
            const v = Number((e.target as HTMLInputElement).value);
            setScrubValue(v);
          }}
          onChange={(e) => {
            const v = Number(e.target.value);
            setScrubValue(v);
          }}
          onPointerUp={() => {
            if (scrubValue !== null) {
              getAudioEngine().seek(scrubValue);
              setScrubValue(null);
            }
          }}
          onKeyUp={() => {
            if (scrubValue !== null) {
              getAudioEngine().seek(scrubValue);
              setScrubValue(null);
            }
          }}
          onBlur={() => {
            if (scrubValue !== null) {
              getAudioEngine().seek(scrubValue);
              setScrubValue(null);
            }
          }}
          className={`nox-range relative z-10 w-full h-6 ${theme === 'apple' || theme === 'batman' ? 'opacity-0' : ''}`}
        />
      </div>
      {showTimes && (
        <div
          className={`mt-1 flex items-center justify-between text-xs tabular-nums ${
            theme === 'batman' || theme === 'cassette'
              ? 'nox-meta-mono text-[11px] text-[var(--nox-text-secondary)]'
              : 'text-[var(--nox-text-muted)]'
          }`}
        >
          <span>{formatDuration(displayedTime)}</span>
          <span>{formatDuration(duration)}</span>
        </div>
      )}
    </div>
  );
});

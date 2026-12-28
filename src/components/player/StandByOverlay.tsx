import { useEffect, useState } from 'react';
import { Pause, Play, SkipBack, SkipForward, X } from 'lucide-react';
import { getAudioEngine } from '../../core/audio/audioEngine';
import { usePlayerSnapshot } from '../../hooks/usePlayer';
import { useTheme } from '../../hooks/useTheme';
import { ArtworkImage } from '../common/ArtworkImage';
import { WavdeckLogo } from '../common/WavdeckLogo';
import { CassetteDeckVisual } from './CassetteDeckVisual';
import { VinylTurntableVisual } from './VinylTurntableVisual';

interface StandByOverlayProps {
  open: boolean;
  onClose: () => void;
}

function getClockParts(d: Date) {
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const dateLabel = d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  return { hh, mm, dateLabel };
}

/**
 * Desk / Spin-Bike StandBy OLED Clock Mode:
 * Pitch-black OLED background, giant tabular clock, paired side-by-side in landscape
 * or stacked in portrait with the active track visual + minimal transport controls.
 */
export function StandByOverlay({ open, onClose }: StandByOverlayProps) {
  const engine = getAudioEngine();
  const player = usePlayerSnapshot();
  const theme = useTheme();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!open) return;
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(id);
  }, [open]);

  if (!open) return null;

  const { hh, mm, dateLabel } = getClockParts(now);
  const track = player.currentTrack;
  const isPlaying = player.status === 'playing' || player.status === 'loading';

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black text-white pt-[calc(env(safe-area-inset-top,0px)+12px)] pb-[calc(env(safe-area-inset-bottom,0px)+18px)] px-6"
      role="dialog"
      aria-modal="true"
      aria-label="Desk StandBy Clock Mode"
    >
      <div className="flex items-center justify-between">
        <div className="inline-flex items-center gap-2">
          <WavdeckLogo size={18} animated={isPlaying} />
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-white/45">
            Wavdeck · StandBy
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white/80 hover:bg-white/20"
          aria-label="Exit StandBy Mode"
        >
          <X size={18} />
        </button>
      </div>

      {/* Stacked on portrait, side-by-side on landscape / desktop */}
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-8 md:flex-row md:justify-around landscape:flex-row landscape:justify-around">
        {/* Giant OLED Clock */}
        <div className="text-center md:text-left landscape:text-left">
          <p className="font-mono text-[84px] font-bold leading-none tabular-nums tracking-tighter text-white/95 sm:text-[116px] lg:text-[148px]">
            {hh}
            <span className="text-[var(--nox-accent)]">:</span>
            {mm}
          </p>
          <p className="mt-2 font-mono text-sm uppercase tracking-[0.22em] text-white/45 sm:text-base">
            {dateLabel}
          </p>
        </div>

        {/* Active Track Live Visual + Minimal Controls */}
        <div className="flex w-full max-w-[320px] flex-col items-center gap-4">
          {track ? (
            <>
              <div className="flex w-full items-center justify-center scale-90 sm:scale-100">
                {theme === 'vinyl' ? (
                  <VinylTurntableVisual track={track} isPlaying={isPlaying} />
                ) : theme === 'cassette' ? (
                  <CassetteDeckVisual track={track} isPlaying={isPlaying} />
                ) : (
                  <ArtworkImage
                    artworkId={track.hasArtwork ? track.artworkId : null}
                    alt={track.album}
                    sizeClass="w-44 h-44 sm:w-52 sm:h-52"
                    roundedClass="rounded-2xl border border-white/10 shadow-2xl"
                    iconSize={48}
                  />
                )}
              </div>

              <div className="w-full text-center">
                <p className="truncate text-lg font-bold text-white/95">{track.title}</p>
                <p className="truncate text-sm text-white/55">{track.artist}</p>
              </div>
            </>
          ) : (
            <p className="text-sm text-white/45">No track loaded</p>
          )}

          <div className="flex items-center gap-5 pt-1">
            <button
              type="button"
              onClick={() => void engine.previous()}
              className="flex h-12 w-12 items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
              aria-label="Previous track"
            >
              <SkipBack size={24} className="fill-current" />
            </button>
            <button
              type="button"
              onClick={() => void engine.togglePlayPause()}
              className="flex h-14 w-14 items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/25 hover:bg-white/25"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause size={24} className="fill-current" /> : <Play size={24} className="ml-0.5 fill-current" />}
            </button>
            <button
              type="button"
              onClick={() => void engine.next()}
              className="flex h-12 w-12 items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
              aria-label="Next track"
            >
              <SkipForward size={24} className="fill-current" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

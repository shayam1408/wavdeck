import { memo } from 'react';
import { usePlayerTime } from '../../hooks/usePlayer';
import type { Track } from '../../types/domain';
import { formatDuration } from '../../utils/format';
import { ArtworkImage } from '../common/ArtworkImage';

interface CassetteDeckVisualProps {
  track: Track;
  isPlaying: boolean;
}

/**
 * Teenage Engineering / Walkman-inspired transparent smoked-acrylic cassette shell.
 * Subscribes locally to `usePlayerTime()` so spool radii smoothly transfer tape from
 * left supply reel to right take-up reel without re-rendering NowPlayingSheet.
 */
export const CassetteDeckVisual = memo(function CassetteDeckVisual({
  track,
  isPlaying,
}: CassetteDeckVisualProps) {
  const { currentTime, duration } = usePlayerTime();
  const progress = duration > 0 ? Math.min(1, Math.max(0, currentTime / duration)) : 0;

  // Physical spool shift: left reel shrinks as tape plays, right reel fills up
  const leftSpoolR = 41 - progress * 17;
  const rightSpoolR = 24 + progress * 17;

  return (
    <div className="relative mx-auto w-full max-w-[342px] select-none">
      {/* Subtle signal-orange hardware glow behind transparent cassette window while playing */}
      {isPlaying && (
        <div
          className="nox-artwork-halo pointer-events-none absolute inset-x-10 top-12 h-24 rounded-full blur-2xl"
          style={{ backgroundColor: 'rgba(255, 90, 31, 0.22)' }}
          aria-hidden="true"
        />
      )}

      {/* Outer smoked-acrylic cassette shell */}
      <div
        className="relative overflow-hidden rounded-[16px] border border-white/15 bg-gradient-to-b from-[#25282e] via-[#1c1e22] to-[#15171a] p-3 pb-0"
        style={{
          boxShadow:
            '0 24px 52px rgba(0, 0, 0, 0.68), inset 0 1px 0 rgba(255, 255, 255, 0.18), inset 0 -1px 0 rgba(255, 255, 255, 0.05)',
        }}
      >
        {/* Top corner Phillips screws */}
        <div className="pointer-events-none absolute left-2.5 top-2.5 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-[#383c44] ring-1 ring-black/60">
          <span className="h-[1px] w-1.5 bg-black/75" />
          <span className="absolute h-1.5 w-[1px] bg-black/75" />
        </div>
        <div className="pointer-events-none absolute right-2.5 top-2.5 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-[#383c44] ring-1 ring-black/60">
          <span className="h-[1px] w-1.5 bg-black/75" />
          <span className="absolute h-1.5 w-[1px] bg-black/75" />
        </div>

        {/* Printed Paper Tape Label */}
        <div className="relative mx-2 mt-1 overflow-hidden rounded-[8px] bg-[#ece7da] px-3 py-2 text-[#161718] shadow-inner">
          {/* Signal orange hardware stripe */}
          <div className="absolute inset-x-0 top-0 h-[4px] bg-[#ff5a1f]" />
          <div className="flex items-center gap-2.5 pt-0.5">
            <ArtworkImage
              artworkId={track.hasArtwork ? track.artworkId : null}
              alt={track.album}
              sizeClass="w-10 h-10"
              roundedClass="rounded-[4px] border border-black/15 shrink-0"
              iconSize={16}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="nox-meta-mono text-[9px] font-bold uppercase tracking-[0.14em] text-[#ff5a1f]">
                  SIDE A · HI-RES
                </span>
                <span className="nox-meta-mono text-[9px] font-semibold uppercase text-black/55">
                  {track.format} · LOCAL
                </span>
              </div>
              <p className="truncate text-[13px] font-extrabold leading-tight tracking-tight text-[#141517]">
                {track.title}
              </p>
              <p className="truncate text-[10px] font-medium text-black/65">
                {track.artist}
              </p>
            </div>
          </div>

          {/* Transparent Central Tape Window */}
          <div className="relative mt-2 overflow-hidden rounded-[10px] border border-black/30 bg-[#101215] shadow-[inset_0_2px_10px_rgba(0,0,0,0.85)]">
            <svg
              viewBox="0 0 280 96"
              className="block h-[92px] w-full"
              aria-hidden="true"
            >
              {/* Subtle window horizontal measurement ticks */}
              <g stroke="rgba(244,242,236,0.14)" strokeWidth="1">
                <line x1="112" y1="84" x2="168" y2="84" />
                <line x1="120" y1="80" x2="120" y2="84" />
                <line x1="140" y1="78" x2="140" y2="84" />
                <line x1="160" y1="80" x2="160" y2="84" />
              </g>

              {/* Magnetic dark brown/black tape ribbon path between spools */}
              <path
                d={`M ${78 - leftSpoolR * 0.35} ${48 + leftSpoolR * 0.9} L 202 ${48 + rightSpoolR * 0.9}`}
                stroke="#3b261d"
                strokeWidth="2.5"
                opacity="0.8"
              />

              {/* Left Supply Tape Spool (shrinks as track progresses) */}
              <circle cx="78" cy="48" r={leftSpoolR} fill="#2a1b14" stroke="#18120e" strokeWidth="1" />
              <circle cx="78" cy="48" r={Math.max(20, leftSpoolR - 4)} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />

              {/* Right Take-up Tape Spool (grows as track progresses) */}
              <circle cx="202" cy="48" r={rightSpoolR} fill="#2a1b14" stroke="#18120e" strokeWidth="1" />
              <circle cx="202" cy="48" r={Math.max(20, rightSpoolR - 4)} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />

              {/* Left Spinning 6-tooth Hub Reel (centered at 0,0 with symmetric bbox) */}
              <g transform="translate(78 48)">
                <g
                  className={`nox-reel-spin ${isPlaying ? 'is-spinning' : ''}`}
                  style={{ transformBox: 'fill-box', transformOrigin: '50% 50%' }}
                >
                  <circle cx="0" cy="0" r="19" fill="#f4f2ec" stroke="#0d0e10" strokeWidth="1.5" />
                  <circle cx="0" cy="0" r="13" fill="#17191c" />
                  {[0, 60, 120, 180, 240, 300].map((deg) => (
                    <rect
                      key={deg}
                      x="-2.2"
                      y="-14"
                      width="4.4"
                      height="6"
                      rx="1"
                      fill="#f4f2ec"
                      transform={`rotate(${deg})`}
                    />
                  ))}
                  <circle cx="0" cy="-16" r="1.8" fill="#ff5a1f" />
                </g>
              </g>

              {/* Right Spinning 6-tooth Hub Reel (centered at 0,0 with symmetric bbox) */}
              <g transform="translate(202 48)">
                <g
                  className={`nox-reel-spin ${isPlaying ? 'is-spinning' : ''}`}
                  style={{ transformBox: 'fill-box', transformOrigin: '50% 50%' }}
                >
                  <circle cx="0" cy="0" r="19" fill="#f4f2ec" stroke="#0d0e10" strokeWidth="1.5" />
                  <circle cx="0" cy="0" r="13" fill="#17191c" />
                  {[0, 60, 120, 180, 240, 300].map((deg) => (
                    <rect
                      key={deg}
                      x="-2.2"
                      y="-14"
                      width="4.4"
                      height="6"
                      rx="1"
                      fill="#f4f2ec"
                      transform={`rotate(${deg})`}
                    />
                  ))}
                  <circle cx="0" cy="-16" r="1.8" fill="#ff5a1f" />
                </g>
              </g>

              {/* Subtle acrylic glass reflection streak */}
              <path
                d="M 18 0 L 82 0 L 42 96 L -10 96 Z"
                fill="rgba(255,255,255,0.045)"
              />
            </svg>
          </div>
        </div>

        {/* Bottom LCD Counter & Trapezoidal Capstan Head Cutout */}
        <div className="mt-2.5 flex flex-col items-center">
          <div className="nox-meta-mono mb-2 inline-flex items-center gap-2 rounded bg-[#0c0e10] px-2.5 py-0.5 text-[10px] font-medium text-[#ff9f43] ring-1 ring-white/10">
            <span className={`h-1.5 w-1.5 rounded-full ${isPlaying ? 'bg-[#ff5a1f] wayne-pulse' : 'bg-white/25'}`} />
            <span>{formatDuration(currentTime)}</span>
            <span className="text-white/30">/</span>
            <span className="text-[#f4f2ec]/75">{formatDuration(duration)}</span>
          </div>

          <div className="relative flex h-[28px] w-[72%] items-center justify-around rounded-t-[10px] border-x border-t border-white/10 bg-[#111214] shadow-inner">
            <span className="h-3 w-3 rounded-full bg-[#070809] ring-1 ring-white/15" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#070809] ring-1 ring-white/15" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#070809] ring-1 ring-white/15" />
            <span className="h-3 w-3 rounded-full bg-[#070809] ring-1 ring-white/15" />
          </div>
        </div>

        {/* Bottom corner screws */}
        <div className="pointer-events-none absolute bottom-2 left-2.5 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-[#383c44] ring-1 ring-black/60">
          <span className="h-[1px] w-1.5 bg-black/75" />
        </div>
        <div className="pointer-events-none absolute bottom-2 right-2.5 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-[#383c44] ring-1 ring-black/60">
          <span className="h-[1px] w-1.5 bg-black/75" />
        </div>
      </div>
    </div>
  );
});

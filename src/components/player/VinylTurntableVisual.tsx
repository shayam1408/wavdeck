import { memo } from 'react';
import type { Track } from '../../types/domain';
import { ArtworkImage } from '../common/ArtworkImage';

interface VinylTurntableVisualProps {
  track: Track;
  isPlaying: boolean;
}

/**
 * Analog Vinyl Turntable v2 visual centerpiece:
 * - Machined metallic rim, multi-ring micro-grooves, specular light cone,
 *   centered circular album-art record label, and brass spindle pin.
 * - Animated mechanical tonearm (SVG) mounted top-right: smoothly rotates
 *   onto the vinyl groove (~24deg) when playing and parks back on its rest (0deg)
 *   when paused. Zero Web Audio API / zero external assets.
 */
export const VinylTurntableVisual = memo(function VinylTurntableVisual({
  track,
  isPlaying,
}: VinylTurntableVisualProps) {
  return (
    <div className="relative mx-auto flex h-[288px] w-[300px] max-w-full items-center justify-start select-none">
      {/* Soft brass platter glow */}
      {isPlaying && (
        <div
          className="nox-artwork-halo pointer-events-none absolute left-2 top-5 h-[248px] w-[248px] rounded-full blur-2xl"
          style={{ backgroundColor: 'rgba(229, 169, 82, 0.3)' }}
          aria-hidden="true"
        />
      )}

      {/* Plinth machined ring + spinning vinyl platter (256x256, centered at 140,154) */}
      <div
        className="relative flex h-[256px] w-[256px] shrink-0 translate-x-[12px] translate-y-[10px] items-center justify-center rounded-full border border-[#e5a952]/25 bg-[#0c0b0a] p-[5px]"
        style={{
          boxShadow:
            '0 22px 54px rgba(0, 0, 0, 0.72), inset 0 0 0 1px rgba(255, 245, 225, 0.08)',
        }}
      >
        <div
          className={`nox-vinyl-disc ${isPlaying ? 'is-spinning' : ''} relative flex h-full w-full items-center justify-center rounded-full border border-white/10`}
        >
          {/* Rotating specular groove sheen */}
          <div className="nox-vinyl-sheen pointer-events-none absolute inset-0 rounded-full" />
          {/* Secondary faint machined groove rings */}
          <div className="pointer-events-none absolute inset-[14%] rounded-full border border-white/[0.045]" />
          <div className="pointer-events-none absolute inset-[23%] rounded-full border border-white/[0.04]" />

          {/* Inner brushed brass label bezel + album art */}
          <div className="relative z-10 flex h-[44%] w-[44%] items-center justify-center overflow-hidden rounded-full border-2 border-[#e5a952]/60 bg-[#1c1a17] shadow-inner">
            <ArtworkImage
              artworkId={track.hasArtwork ? track.artworkId : null}
              alt={track.album}
              sizeClass="w-full h-full"
              roundedClass="rounded-full border-0"
              iconSize={34}
            />
          </div>

          {/* Central brass spindle pin */}
          <div
            className="pointer-events-none absolute z-20 h-4 w-4 rounded-full bg-[#11100f] ring-2 ring-[#e5a952]/80 shadow-md"
            aria-hidden="true"
          />
        </div>
      </div>

      {/* Armrest post underneath parked cartridge (stays fixed) */}
      <div
        className="pointer-events-none absolute right-[16px] top-[152px] h-5 w-3.5 rounded-sm border border-white/15 bg-[#201d19] shadow-md"
        aria-hidden="true"
      />

      {/* Animated Mechanical Tonearm SVG (pivot at 76,34 -> container ~272,26) */}
      <svg
        viewBox="0 0 112 224"
        className="pointer-events-none absolute right-[-4px] top-[-8px] z-30 h-[224px] w-[112px] overflow-visible drop-shadow-[0_6px_12px_rgba(0,0,0,0.6)]"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="vinylArmMetal" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#9d9589" />
            <stop offset="45%" stopColor="#e8e2d8" />
            <stop offset="100%" stopColor="#857d72" />
          </linearGradient>
          <radialGradient id="vinylGimbalBase" cx="40%" cy="35%" r="65%">
            <stop offset="0%" stopColor="#3c3730" />
            <stop offset="100%" stopColor="#141210" />
          </radialGradient>
        </defs>

        {/* Fixed Gimbal housing ring */}
        <circle cx="76" cy="34" r="21" fill="url(#vinylGimbalBase)" stroke="#e5a952" strokeOpacity="0.45" strokeWidth="1.5" />
        <circle cx="76" cy="34" r="14" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />

        {/* Rotating Arm Group (pivot fixed at 76, 34) */}
        <g className={`nox-tonearm-pivot ${isPlaying ? 'is-engaged' : ''}`}>
          {/* Counterweight behind pivot */}
          <rect x="66" y="4" width="20" height="16" rx="3" fill="#2c2823" stroke="#e5a952" strokeOpacity="0.45" strokeWidth="1" />
          <line x1="67" y1="10" x2="85" y2="10" stroke="rgba(229,169,82,0.5)" strokeWidth="1" />

          {/* Brushed aluminum S-shaped arm tube */}
          <path
            d="M 76 18 L 76 92 C 76 112 87 122 85 144 L 83 156"
            fill="none"
            stroke="url(#vinylArmMetal)"
            strokeWidth="4.6"
            strokeLinecap="round"
          />

          {/* Gimbal top pivot screw */}
          <circle cx="76" cy="34" r="6" fill="#e5a952" stroke="#11100f" strokeWidth="1.5" />
          <circle cx="76" cy="34" r="2" fill="#11100f" />

          {/* Angled Headshell & Cartridge */}
          <g transform="translate(82 156) rotate(12)">
            <rect x="-7" y="0" width="14" height="22" rx="2.5" fill="#1e1c18" stroke="#e5a952" strokeOpacity="0.65" strokeWidth="1.2" />
            {/* Finger lift lever */}
            <path d="M 7 6 L 14 4" stroke="#e5a952" strokeWidth="1.8" strokeLinecap="round" />
            {/* Cartridge stylus body + glowing brass tip */}
            <rect x="-4" y="16" width="8" height="6" rx="1" fill="#e5a952" opacity="0.85" />
            <circle cx="0" cy="22" r="1.8" fill={isPlaying ? '#fff3cf' : '#e5a952'} />
          </g>
        </g>
      </svg>
    </div>
  );
});

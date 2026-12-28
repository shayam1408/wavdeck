import { memo, useId } from 'react';

/**
 * Exact 7 symmetrical vertical rounded soundwave bar geometries extracted from
 * `public/icons/icon.svg` (translated tightly into a centered 608×608 transparent box).
 */
const STEALTH_W_BARS = [
  { x: 0, y: 48, width: 62, height: 348, rx: 31 },   // Left outer spike
  { x: 91, y: 186, width: 62, height: 314, rx: 31 }, // Left stepped descent
  { x: 182, y: 302, width: 62, height: 258, rx: 31 }, // Left valley bottom
  { x: 273, y: 162, width: 62, height: 278, rx: 31 }, // Center crest
  { x: 364, y: 302, width: 62, height: 258, rx: 31 }, // Right valley bottom
  { x: 455, y: 186, width: 62, height: 314, rx: 31 }, // Right stepped ascent
  { x: 546, y: 48, width: 62, height: 348, rx: 31 },  // Right outer spike
] as const;

export interface WavdeckLogoProps {
  /** Pixel width & height of the square transparent mark. Defaults to 24. */
  size?: number;
  /** Gentle CSS equalizer bar pulse while music plays; snaps back to W when false. */
  animated?: boolean;
  /** Optional tone: titanium white gradient (default) or inherit currentColor. */
  tone?: 'titanium' | 'current';
  className?: string;
  /** Accessible label; omit for decorative use (`aria-hidden="true"`). */
  title?: string;
}

/**
 * Reusable transparent Stealth Waveform "W" brand mark matching `public/icons/icon.svg`.
 * Pure inline SVG + CSS transforms (zero Web Audio API, works seamlessly on all 5 skins).
 */
export const WavdeckLogo = memo(function WavdeckLogo({
  size = 24,
  animated = false,
  tone = 'titanium',
  className = '',
  title,
}: WavdeckLogoProps) {
  const reactId = useId();
  const gradId = `wavdeck-w-grad-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const fill = tone === 'current' ? 'currentColor' : `url(#${gradId})`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 608 608"
      width={size}
      height={size}
      fill="none"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={`shrink-0 ${animated ? 'wavdeck-logo-animated' : ''} ${className}`}
    >
      {tone === 'titanium' && (
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="48%" stopColor="#F2F6FC" />
            <stop offset="100%" stopColor="#DCE6F5" />
          </linearGradient>
        </defs>
      )}
      {STEALTH_W_BARS.map((bar, idx) => (
        <rect
          key={bar.x}
          x={bar.x}
          y={bar.y}
          width={bar.width}
          height={bar.height}
          rx={bar.rx}
          fill={fill}
          className={`wavdeck-logo-bar wavdeck-logo-bar-${idx + 1}`}
        />
      ))}
    </svg>
  );
});

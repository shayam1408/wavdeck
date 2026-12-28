import { memo } from 'react';
import { useArtworkUrl } from '../../hooks/useArtworkUrl';
import { WavdeckLogo } from './WavdeckLogo';

interface ArtworkImageProps {
  artworkId: string | null | undefined;
  alt: string;
  sizeClass?: string;
  roundedClass?: string;
  iconSize?: number;
  className?: string;
}

export const ArtworkImage = memo(function ArtworkImage({
  artworkId,
  alt,
  sizeClass = 'w-11 h-11',
  roundedClass = 'rounded-lg',
  iconSize = 18,
  className = '',
}: ArtworkImageProps) {
  const url = useArtworkUrl(artworkId);

  if (url) {
    return (
      <img
        src={url}
        alt={alt}
        loading="lazy"
        decoding="async"
        className={`${sizeClass} ${roundedClass} object-cover shrink-0 bg-[var(--nox-surface-active)] border border-[var(--nox-border-subtle)] ${className}`}
      />
    );
  }

  return (
    <div
      aria-hidden="true"
      className={`${sizeClass} ${roundedClass} shrink-0 flex items-center justify-center bg-[var(--nox-surface-active)] border border-[var(--nox-border-subtle)] text-[var(--nox-text-muted)] ${className}`}
    >
      <WavdeckLogo
        size={Math.max(14, Math.round(iconSize * 1.15))}
        tone="current"
        className="opacity-70"
      />
    </div>
  );
});

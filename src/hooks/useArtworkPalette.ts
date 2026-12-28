import { useEffect, useState } from 'react';
import type { Track } from '../types/domain';
import {
  extractPaletteFromImageUrl,
  FALLBACK_PALETTE,
  getCachedArtworkPalette,
  type ArtworkPalette,
} from '../core/theme/artworkPalette';
import { useArtworkUrl } from './useArtworkUrl';

/**
 * Dynamically extracts and caches a track's dominant album-art color palette offline.
 */
export function useArtworkPalette(track: Track | null | undefined): ArtworkPalette {
  const artworkId = track?.hasArtwork ? track.artworkId : null;
  const imageUrl = useArtworkUrl(artworkId);
  const [palette, setPalette] = useState<ArtworkPalette>(
    () => getCachedArtworkPalette(artworkId) ?? FALLBACK_PALETTE,
  );

  useEffect(() => {
    if (!artworkId || !imageUrl) {
      setPalette(FALLBACK_PALETTE);
      return;
    }

    const cached = getCachedArtworkPalette(artworkId);
    if (cached) {
      setPalette(cached);
      return;
    }

    let cancelled = false;
    void extractPaletteFromImageUrl(artworkId, imageUrl).then((result) => {
      if (!cancelled) setPalette(result);
    });
    return () => {
      cancelled = true;
    };
  }, [artworkId, imageUrl]);

  return palette;
}

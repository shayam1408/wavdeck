import { useEffect, useState } from 'react';
import { getArtworkRecord } from '../db/tracksRepo';
import { blobUrlManager } from '../core/media/blobUrlManager';

/**
 * Safely resolves an artwork Blob URL using the ref-counted LRU BlobUrlManager.
 * Releases its reference on unmount/change without prematurely revoking URLs
 * still displayed in other components or scrolling rows.
 */
export function useArtworkUrl(artworkId: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(() =>
    artworkId ? blobUrlManager.getCachedArtworkUrl(artworkId) : null,
  );

  useEffect(() => {
    if (!artworkId) {
      setUrl(null);
      return;
    }

    let cancelled = false;
    let acquiredId: string | null = null;

    const cached = blobUrlManager.getCachedArtworkUrl(artworkId);
    if (cached) {
      acquiredId = artworkId;
      setUrl(cached);
    } else {
      setUrl(null);
      void getArtworkRecord(artworkId)
        .then((record) => {
          if (cancelled) return;
          if (!record || !record.blob) {
            setUrl(null);
            return;
          }
          const resolved = blobUrlManager.acquireArtworkUrl(artworkId, record.blob);
          acquiredId = artworkId;
          setUrl(resolved);
        })
        .catch(() => {
          if (!cancelled) setUrl(null);
        });
    }

    return () => {
      cancelled = true;
      if (acquiredId) {
        blobUrlManager.releaseArtworkUrl(acquiredId);
      }
    };
  }, [artworkId]);

  return url;
}

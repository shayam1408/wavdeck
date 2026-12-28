/// <reference lib="webworker" />
import { parseBlob } from 'music-metadata';

export interface MetadataWorkerRequest {
  id: number;
  file: Blob;
}

export interface RawExtractedMetadata {
  title: string | null;
  artist: string | null;
  album: string | null;
  albumArtist: string | null;
  genre: string | null;
  year: number | null;
  trackNumber: number | null;
  duration: number;
  coverData: ArrayBuffer | null;
  coverMimeType: string | null;
}

export interface MetadataWorkerResponse {
  id: number;
  ok: boolean;
  metadata?: RawExtractedMetadata;
  error?: string;
}

/**
 * Extracts audio tags & cover artwork bytes using music-metadata's pure-ESM browser API.
 * Transfers cover bytes back to the main thread via Transferable ArrayBuffer (zero-copy).
 */
async function extractMetadata(file: Blob): Promise<RawExtractedMetadata> {
  const parsed = await parseBlob(file, {
    duration: true,
    skipCovers: false,
  });

  const { common, format } = parsed;
  const picture = common.picture?.[0];

  let coverData: ArrayBuffer | null = null;
  let coverMimeType: string | null = null;
  if (picture && picture.data && picture.data.byteLength > 0) {
    // Copy into an owned standalone ArrayBuffer so transferring never detaches shared buffers
    const copy = new Uint8Array(picture.data.byteLength);
    copy.set(picture.data);
    coverData = copy.buffer;
    coverMimeType = picture.format || 'image/jpeg';
  }

  return {
    title: common.title?.trim() || null,
    artist: common.artist?.trim() || common.artists?.filter(Boolean).join(', ').trim() || null,
    album: common.album?.trim() || null,
    albumArtist: common.albumArtist?.trim() || null,
    genre: common.genres?.filter(Boolean)[0]?.trim() || null,
    year: typeof common.year === 'number' && Number.isFinite(common.year) ? common.year : null,
    trackNumber:
      typeof common.trackNumber === 'number' && Number.isFinite(common.trackNumber)
        ? common.trackNumber
        : null,
    duration:
      typeof format.duration === 'number' && Number.isFinite(format.duration) && format.duration >= 0
        ? format.duration
        : 0,
    coverData,
    coverMimeType,
  };
}

self.onmessage = async (event: MessageEvent<MetadataWorkerRequest>) => {
  const { id, file } = event.data;
  try {
    const metadata = await extractMetadata(file);
    const response: MetadataWorkerResponse = { id, ok: true, metadata };
    if (metadata.coverData) {
      self.postMessage(response, [metadata.coverData]);
    } else {
      self.postMessage(response);
    }
  } catch (err) {
    const response: MetadataWorkerResponse = {
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Metadata parsing failed.',
    };
    self.postMessage(response);
  }
};

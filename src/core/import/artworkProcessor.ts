export interface CompressedArtwork {
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
}

const MAX_ARTWORK_DIMENSION = 512;
const JPEG_QUALITY = 0.82;

function computeTargetSize(
  srcWidth: number,
  srcHeight: number,
  maxDim: number = MAX_ARTWORK_DIMENSION,
): { width: number; height: number } {
  if (srcWidth <= 0 || srcHeight <= 0) {
    return { width: maxDim, height: maxDim };
  }
  if (srcWidth <= maxDim && srcHeight <= maxDim) {
    return { width: Math.round(srcWidth), height: Math.round(srcHeight) };
  }
  const ratio = srcWidth / srcHeight;
  if (ratio >= 1) {
    return { width: maxDim, height: Math.max(1, Math.round(maxDim / ratio)) };
  }
  return { width: Math.max(1, Math.round(maxDim * ratio)), height: maxDim };
}

/**
 * Compresses an embedded cover or user-selected playlist image into a thumbnail Blob
 * (max 512x512 JPEG). Uses createImageBitmap + OffscreenCanvas when available,
 * falling back cleanly to HTMLCanvasElement + Image for maximum Safari/WebKit safety.
 */
export async function compressArtworkBlob(
  source: Blob,
  maxDim: number = MAX_ARTWORK_DIMENSION,
): Promise<CompressedArtwork | null> {
  if (source.size === 0) return null;

  // Prefer createImageBitmap + canvas when available
  if (typeof createImageBitmap === 'function') {
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(source);
      const { width, height } = computeTargetSize(bitmap.width, bitmap.height, maxDim);

      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, width, height);
          const blob = await canvas.convertToBlob({
            type: 'image/jpeg',
            quality: JPEG_QUALITY,
          });
          if (blob.size > 0) {
            return { blob, mimeType: 'image/jpeg', width, height };
          }
        }
      }

      if (typeof document !== 'undefined') {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, width, height);
          const blob = await canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY);
          if (blob && blob.size > 0) {
            return { blob, mimeType: 'image/jpeg', width, height };
          }
        }
      }
    } catch {
      // Fall through to HTMLImageElement fallback
    } finally {
      bitmap?.close();
    }
  }

  // HTMLImageElement fallback (older WebKit / edge-case image formats)
  if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
    const objectUrl = URL.createObjectURL(source);
    try {
      const img = await loadImage(objectUrl);
      const { width, height } = computeTargetSize(img.naturalWidth, img.naturalHeight, maxDim);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        const blob = await canvasToBlob(canvas, 'image/jpeg', JPEG_QUALITY);
        if (blob && blob.size > 0) {
          return { blob, mimeType: 'image/jpeg', width, height };
        }
      }
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  // Last resort: keep original only if already reasonably small (< 300 KB)
  if (source.size <= 300 * 1024 && source.type.startsWith('image/')) {
    return { blob: source, mimeType: source.type, width: maxDim, height: maxDim };
  }
  return null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode artwork image.'));
    img.src = src;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

export interface ArtworkPalette {
  /** Rich saturated dominant color (e.g. for tinting Spotify Mini-Player or glow) */
  dominant: string;
  /** Slightly brighter accent color for halos & active indicators */
  accent: string;
  /** Deep, WCAG-contrast-safe dark tone for vertical gradients under white text */
  darkWash: string;
  /** Mid-dark tint for floating Mini-Player background */
  pillTint: string;
  /** RGB tuple string e.g. "42, 74, 98" for custom alpha composition */
  rgb: string;
}

export const FALLBACK_PALETTE: ArtworkPalette = {
  dominant: '#2a2d34',
  accent: '#525866',
  darkWash: '#14161a',
  pillTint: '#1f2228',
  rgb: '42, 45, 52',
};

const paletteCache = new Map<string, ArtworkPalette>();

function clamp(n: number, min = 0, max = 255): number {
  return n < min ? min : n > max ? max : Math.round(n);
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = clamp(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clamp(hue2rgb(p, q, h + 1 / 3) * 255),
    clamp(hue2rgb(p, q, h) * 255),
    clamp(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

function rgbHex(r: number, g: number, b: number): string {
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function getCachedArtworkPalette(artworkId: string | null | undefined): ArtworkPalette | null {
  if (!artworkId) return null;
  return paletteCache.get(artworkId) ?? null;
}

/**
 * Pure offline palette extractor.
 * Draws an already-local artwork URL onto a tiny 24x24 hidden canvas and derives
 * WCAG-safe dark gradient, pill tint, and accent tones. Cached in memory by artworkId.
 */
export function extractPaletteFromImageUrl(
  artworkId: string,
  imageUrl: string,
): Promise<ArtworkPalette> {
  const cached = paletteCache.get(artworkId);
  if (cached) return Promise.resolve(cached);

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(FALLBACK_PALETTE);
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    const finish = (palette: ArtworkPalette) => {
      paletteCache.set(artworkId, palette);
      resolve(palette);
    };

    img.onload = () => {
      try {
        const size = 24;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return finish(FALLBACK_PALETTE);

        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);

        // Score pixels favoring vibrant mid-tone colors over pure black/white
        let weightedR = 0;
        let weightedG = 0;
        let weightedB = 0;
        let totalWeight = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i] ?? 0;
          const g = data[i + 1] ?? 0;
          const b = data[i + 2] ?? 0;
          const a = data[i + 3] ?? 255;
          if (a < 180) continue;

          const [, s, l] = rgbToHsl(r, g, b);
          if (l < 0.08 || l > 0.92) continue;

          // Higher weight for saturated mid-brightness tones
          const weight = 0.25 + s * 2.4 + (1 - Math.abs(l - 0.45) * 1.5);
          if (weight <= 0) continue;

          weightedR += r * weight;
          weightedG += g * weight;
          weightedB += b * weight;
          totalWeight += weight;
        }

        if (totalWeight <= 0) return finish(FALLBACK_PALETTE);

        const avgR = clamp(weightedR / totalWeight);
        const avgG = clamp(weightedG / totalWeight);
        const avgB = clamp(weightedB / totalWeight);
        const [h, s] = rgbToHsl(avgR, avgG, avgB);

        const safeSat = Math.min(0.68, Math.max(0.22, s * 1.15));
        const dom = hslToRgb(h, safeSat, 0.36);
        const acc = hslToRgb(h, Math.min(0.8, safeSat * 1.2), 0.56);
        const dark = hslToRgb(h, Math.min(0.55, safeSat * 0.95), 0.14);
        const pill = hslToRgb(h, Math.min(0.58, safeSat * 0.95), 0.21);

        finish({
          dominant: rgbHex(...dom),
          accent: rgbHex(...acc),
          darkWash: rgbHex(...dark),
          pillTint: rgbHex(...pill),
          rgb: `${dom[0]}, ${dom[1]}, ${dom[2]}`,
        });
      } catch {
        finish(FALLBACK_PALETTE);
      }
    };

    img.onerror = () => finish(FALLBACK_PALETTE);
    img.src = imageUrl;
  });
}

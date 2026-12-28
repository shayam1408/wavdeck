import type { ThemeId } from '../../types/domain';
import type { ReplayStatsSummary } from './replayStats';

export type ShareCardFormat = 'story' | 'square';

interface CardPalette {
  bgTop: string;
  bgBottom: string;
  surface: string;
  accent: string;
  text: string;
  muted: string;
  badge: string;
}

const PALETTES: Record<ThemeId, CardPalette> = {
  spotify: {
    bgTop: '#163826',
    bgBottom: '#0b0c0c',
    surface: 'rgba(255,255,255,0.08)',
    accent: '#1db954',
    text: '#ffffff',
    muted: '#b3b3b3',
    badge: 'OFFLINE REPLAY',
  },
  apple: {
    bgTop: '#3d1522',
    bgBottom: '#0b0e14',
    surface: 'rgba(255,255,255,0.1)',
    accent: '#fa243c',
    text: '#f8f9fc',
    muted: '#cbd5e1',
    badge: 'OFFLINE REPLAY',
  },
  batman: {
    bgTop: '#0d0f14',
    bgBottom: '#000000',
    surface: 'rgba(255,255,255,0.06)',
    accent: '#e2e8f0',
    text: '#f4f4f5',
    muted: '#94a3b8',
    badge: 'WAYNE TELEMETRY // LOCAL',
  },
  vinyl: {
    bgTop: '#2a2217',
    bgBottom: '#11100f',
    surface: 'rgba(255,245,230,0.07)',
    accent: '#e5a952',
    text: '#f6f1e9',
    muted: '#b9ad9b',
    badge: 'ANALOG SIDE A REPLAY',
  },
  cassette: {
    bgTop: '#26211d',
    bgBottom: '#141517',
    surface: 'rgba(244,242,236,0.07)',
    accent: '#ff5a1f',
    text: '#f4f2ec',
    muted: '#a8a69e',
    badge: 'HI-RES CASSETTE REPLAY',
  },
};

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

/**
 * Generates a crisp 100% offline PNG share card (`1080×1920` Story or `1080×1080` Square)
 * using HTML5 Canvas with zero external fonts or network requests.
 */
export async function generateReplayShareCard(
  stats: ReplayStatsSummary,
  trackCount: number,
  theme: ThemeId,
  format: ShareCardFormat,
): Promise<Blob> {
  const width = 1080;
  const height = format === 'story' ? 1920 : 1080;
  const p = PALETTES[theme] ?? PALETTES.spotify;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');

  // Background gradient
  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, p.bgTop);
  grad.addColorStop(1, p.bgBottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle decorative glow orb
  const orb = ctx.createRadialGradient(width * 0.8, height * 0.16, 20, width * 0.8, height * 0.16, 460);
  orb.addColorStop(0, `${p.accent}33`);
  orb.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = orb;
  ctx.fillRect(0, 0, width, height);

  const pad = format === 'story' ? 84 : 68;
  const contentW = width - pad * 2;
  let y = format === 'story' ? 116 : 74;

  // Exact 7-bar Stealth Waveform "W" brand mark + wordmark
  const logoSize = 48;
  const logoScale = logoSize / 608;
  const logoGrad = ctx.createLinearGradient(pad, y, pad, y + logoSize);
  logoGrad.addColorStop(0, '#FFFFFF');
  logoGrad.addColorStop(0.5, '#F2F6FC');
  logoGrad.addColorStop(1, '#DCE6F5');
  ctx.fillStyle = logoGrad;
  const wBars: [number, number, number, number, number][] = [
    [0, 48, 62, 348, 31],
    [91, 186, 62, 314, 31],
    [182, 302, 62, 258, 31],
    [273, 162, 62, 278, 31],
    [364, 302, 62, 258, 31],
    [455, 186, 62, 314, 31],
    [546, 48, 62, 348, 31],
  ];
  for (const [bx, by, bw, bh, br] of wBars) {
    drawRoundedRect(
      ctx,
      pad + bx * logoScale,
      y + by * logoScale,
      bw * logoScale,
      bh * logoScale,
      br * logoScale,
    );
    ctx.fill();
  }
  ctx.fillStyle = p.text;
  ctx.font = 'bold 34px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  ctx.fillText('WAVDECK', pad + logoSize + 18, y + 36);

  ctx.fillStyle = p.accent;
  ctx.font = '600 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(p.badge, pad, y + (format === 'story' ? 110 : 88));

  ctx.fillStyle = p.text;
  ctx.font = `800 ${format === 'story' ? 82 : 58}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.fillText('My Offline Replay', pad, y + (format === 'story' ? 204 : 156));

  y += format === 'story' ? 270 : 204;

  // 3 Summary metric tiles
  const tileGap = 20;
  const tileW = (contentW - tileGap * 2) / 3;
  const tileH = format === 'story' ? 176 : 132;
  const metrics = [
    { val: String(stats.totalMinutes), label: 'MINUTES' },
    { val: String(stats.totalPlays), label: 'PLAYS' },
    { val: String(trackCount), label: 'TRACKS' },
  ];
  for (let i = 0; i < metrics.length; i++) {
    const x = pad + i * (tileW + tileGap);
    ctx.fillStyle = p.surface;
    drawRoundedRect(ctx, x, y, tileW, tileH, 24);
    ctx.fill();
    ctx.fillStyle = p.accent;
    ctx.font = `800 ${format === 'story' ? 56 : 44}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.fillText(metrics[i]!.val, x + 28, y + (format === 'story' ? 86 : 64));
    ctx.fillStyle = p.muted;
    ctx.font = '600 20px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(metrics[i]!.label, x + 28, y + (format === 'story' ? 132 : 102));
  }

  y += tileH + (format === 'story' ? 68 : 42);

  // Top Artist highlight
  const topArtist = stats.topArtists[0];
  if (topArtist) {
    ctx.fillStyle = p.muted;
    ctx.font = '600 22px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText('TOP ARTIST', pad, y);
    y += format === 'story' ? 54 : 42;
    ctx.fillStyle = p.text;
    ctx.font = `700 ${format === 'story' ? 54 : 40}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.fillText(truncateText(ctx, topArtist.artist, contentW), pad, y);
    y += format === 'story' ? 76 : 52;
  }

  // Top 5 Tracks
  ctx.fillStyle = p.muted;
  ctx.font = '600 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('TOP 5 TRACKS', pad, y);
  y += format === 'story' ? 36 : 24;

  const top5 = stats.topTracks.slice(0, 5);
  const rowH = format === 'story' ? 138 : 80;
  for (let i = 0; i < 5; i++) {
    const t = top5[i];
    ctx.fillStyle = p.surface;
    drawRoundedRect(ctx, pad, y, contentW, rowH - 14, 20);
    ctx.fill();

    ctx.fillStyle = p.accent;
    ctx.font = `700 ${format === 'story' ? 36 : 26}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillText(String(i + 1).padStart(2, '0'), pad + 26, y + (rowH - 14) / 2 + 10);

    if (t) {
      ctx.fillStyle = p.text;
      ctx.font = `700 ${format === 'story' ? 34 : 25}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.fillText(truncateText(ctx, t.title, contentW - 220), pad + 92, y + (format === 'story' ? 54 : 33));
      ctx.fillStyle = p.muted;
      ctx.font = `500 ${format === 'story' ? 24 : 18}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.fillText(truncateText(ctx, t.artist, contentW - 220), pad + 92, y + (format === 'story' ? 92 : 55));

      ctx.fillStyle = p.accent;
      ctx.font = `700 ${format === 'story' ? 26 : 20}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      const playsLabel = `${t.playCount}×`;
      ctx.fillText(playsLabel, pad + contentW - ctx.measureText(playsLabel).width - 28, y + (rowH - 14) / 2 + 8);
    } else {
      ctx.fillStyle = p.muted;
      ctx.font = `500 ${format === 'story' ? 26 : 20}px -apple-system, sans-serif`;
      ctx.fillText('—', pad + 92, y + (rowH - 14) / 2 + 8);
    }
    y += rowH;
  }

  // Footer
  ctx.fillStyle = p.muted;
  ctx.font = '500 22px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText('100% LOCAL · ZERO STREAMING · WAVDECK.PAGES.DEV', pad, height - (format === 'story' ? 84 : 38));

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Could not encode share card image.'));
    }, 'image/png');
  });
}

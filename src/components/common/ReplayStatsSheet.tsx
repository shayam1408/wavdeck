import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Clock, Disc3, Download, Image as ImageIcon, Play, Share2, X } from 'lucide-react';
import { getAudioEngine } from '../../core/audio/audioEngine';
import { computeReplayStats } from '../../core/stats/replayStats';
import {
  generateReplayShareCard,
  type ShareCardFormat,
} from '../../core/stats/shareCardGenerator';
import { useTheme } from '../../hooks/useTheme';
import type { Track } from '../../types/domain';
import { ArtworkImage } from './ArtworkImage';

interface ReplayStatsSheetProps {
  open: boolean;
  onClose: () => void;
  tracks: Track[];
}

export function ReplayStatsSheet({ open, onClose, tracks }: ReplayStatsSheetProps) {
  const engine = getAudioEngine();
  const theme = useTheme();
  const stats = useMemo(() => computeReplayStats(tracks), [tracks]);
  const [format, setFormat] = useState<ShareCardFormat>('story');
  const [cardBlob, setCardBlob] = useState<Blob | null>(null);
  const [cardUrl, setCardUrl] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (cardUrl) URL.revokeObjectURL(cardUrl);
    };
  }, [cardUrl]);

  if (!open) return null;

  const handleGenerate = async () => {
    setGenerating(true);
    setShareNote(null);
    try {
      const blob = await generateReplayShareCard(stats, tracks.length, theme, format);
      setCardUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(blob);
      });
      setCardBlob(blob);
    } catch (err) {
      setShareNote(err instanceof Error ? err.message : 'Failed to generate card.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDownload = () => {
    if (!cardUrl) return;
    const a = document.createElement('a');
    a.href = cardUrl;
    a.download = `wavdeck-replay-${format}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setShareNote('Saved PNG to your device.');
  };

  const handleShare = async () => {
    if (!cardBlob) return;
    try {
      const file = new File([cardBlob], `wavdeck-replay-${format}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] }) && navigator.share) {
        await navigator.share({
          files: [file],
          title: 'My Wavdeck Offline Replay',
        });
        return;
      }
    } catch {
      // Fall back to direct download when user cancels or browser denies share sheet
    }
    handleDownload();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--nox-overlay)] px-3 pt-[calc(env(safe-area-inset-top,0px)+12px)] pb-[calc(env(safe-area-inset-bottom,0px)+12px)] sm:px-5"
      role="dialog"
      aria-modal="true"
      aria-label="Offline Replay Stats"
      onClick={onClose}
    >
      <div
        className="flex max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-24px)] w-full max-w-lg flex-col rounded-2xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] shadow-2xl nox-glass-surface"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--nox-border)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <BarChart3 size={18} className="text-[var(--nox-accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--nox-text-primary)]">
                Offline Replay
              </h2>
              <p className="text-[11px] text-[var(--nox-text-secondary)]">
                Computed locally on this device — zero tracking.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--nox-text-muted)] hover:bg-[var(--nox-surface-hover)]"
            aria-label="Close replay stats"
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Summary cards */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] p-3">
              <Clock size={14} className="text-[var(--nox-accent)]" />
              <p className="mt-1.5 text-xl font-bold tabular-nums text-[var(--nox-text-primary)]">
                {stats.totalMinutes}
              </p>
              <p className="text-[11px] text-[var(--nox-text-muted)]">Minutes</p>
            </div>
            <div className="rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] p-3">
              <Play size={14} className="text-[var(--nox-accent)]" />
              <p className="mt-1.5 text-xl font-bold tabular-nums text-[var(--nox-text-primary)]">
                {stats.totalPlays}
              </p>
              <p className="text-[11px] text-[var(--nox-text-muted)]">Plays</p>
            </div>
            <div className="rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] p-3">
              <Disc3 size={14} className="text-[var(--nox-accent)]" />
              <p className="mt-1.5 text-xl font-bold tabular-nums text-[var(--nox-text-primary)]">
                {tracks.length}
              </p>
              <p className="text-[11px] text-[var(--nox-text-muted)]">Tracks</p>
            </div>
          </div>

          {/* Top Tracks */}
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
              Top Tracks
            </h3>
            {stats.topTracks.length === 0 ? (
              <p className="rounded-xl bg-[var(--nox-surface)] py-6 text-center text-xs text-[var(--nox-text-muted)]">
                Play a few tracks to build your local replay chart.
              </p>
            ) : (
              <ul className="space-y-1">
                {stats.topTracks.map((t, idx) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => {
                        void engine.playQueue(
                          stats.topTracks.map((x) => x.id),
                          idx,
                          { type: 'recent', label: 'Offline Replay' },
                        );
                        onClose();
                      }}
                      className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--nox-surface-hover)]"
                    >
                      <span className="w-5 text-center text-xs font-bold tabular-nums text-[var(--nox-text-muted)]">
                        {idx + 1}
                      </span>
                      <ArtworkImage
                        artworkId={t.hasArtwork ? t.artworkId : null}
                        alt={t.album}
                        sizeClass="w-10 h-10"
                        roundedClass="rounded-lg"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-[var(--nox-text-primary)]">
                          {t.title}
                        </p>
                        <p className="truncate text-xs text-[var(--nox-text-secondary)]">
                          {t.artist}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-semibold tabular-nums text-[var(--nox-accent)]">
                        {t.playCount}×
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Top Artists */}
          {stats.topArtists.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
                Top Artists
              </h3>
              <div className="grid grid-cols-2 gap-2">
                {stats.topArtists.map((a) => (
                  <div
                    key={a.artist}
                    className="flex items-center gap-2.5 rounded-xl bg-[var(--nox-surface)] p-2.5"
                  >
                    <ArtworkImage
                      artworkId={a.artworkId}
                      alt={a.artist}
                      sizeClass="w-9 h-9"
                      roundedClass="rounded-full"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-[var(--nox-text-primary)]">
                        {a.artist}
                      </p>
                      <p className="text-[11px] tabular-nums text-[var(--nox-text-muted)]">
                        {a.plays > 0 ? `${a.plays} plays` : `${a.trackCount} tracks`}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Shareable Offline Replay Card (100% Canvas PNG, Zero External Assets) */}
          <div className="rounded-2xl border border-[var(--nox-border)] bg-[var(--nox-surface)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageIcon size={15} className="text-[var(--nox-accent)]" />
                <div>
                  <h3 className="text-xs font-semibold text-[var(--nox-text-primary)]">
                    Shareable Replay Card
                  </h3>
                  <p className="text-[11px] text-[var(--nox-text-muted)]">
                    Rendered offline in your active skin palette.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1">
                {([
                  ['story', 'Story 9:16'],
                  ['square', 'Square 1:1'],
                ] as const).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => {
                      setFormat(val);
                      setCardBlob(null);
                      setCardUrl((prev) => {
                        if (prev) URL.revokeObjectURL(prev);
                        return null;
                      });
                    }}
                    className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                      format === val
                        ? 'bg-[var(--nox-accent)] text-[var(--nox-text-on-accent)]'
                        : 'bg-[var(--nox-bg-elevated)] text-[var(--nox-text-secondary)]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGenerate()}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--nox-accent)] px-4 text-xs font-semibold text-[var(--nox-text-on-accent)]"
              >
                <ImageIcon size={14} />
                {generating ? 'Rendering…' : 'Generate Share Card'}
              </button>
              {cardBlob && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleShare()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] px-3.5 text-xs font-medium text-[var(--nox-text-primary)]"
                  >
                    <Share2 size={13} />
                    Share
                  </button>
                  <button
                    type="button"
                    onClick={handleDownload}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] px-3.5 text-xs font-medium text-[var(--nox-text-primary)]"
                  >
                    <Download size={13} />
                    Download PNG
                  </button>
                </>
              )}
            </div>

            {shareNote && (
              <p className="mt-2 text-[11px] text-[var(--nox-accent)]">{shareNote}</p>
            )}

            {cardUrl && (
              <div className="mt-3 flex justify-center rounded-xl bg-black/40 p-2">
                <img
                  src={cardUrl}
                  alt={`Wavdeck Replay ${format} card preview`}
                  className={`rounded-lg object-contain shadow-xl ${
                    format === 'story' ? 'max-h-[320px]' : 'max-h-[240px]'
                  }`}
                />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

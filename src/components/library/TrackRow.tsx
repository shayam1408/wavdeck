import { memo, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Disc3,
  Heart,
  ListEnd,
  ListPlus,
  MoreHorizontal,
  Trash2,
  User,
} from 'lucide-react';
import {
  getTrackMoods,
  MOOD_TAGS,
  toggleTrackMood,
} from '../../core/library/trackExtras';
import { useTheme } from '../../hooks/useTheme';
import type { Track } from '../../types/domain';
import { formatDuration } from '../../utils/format';
import { ArtworkImage } from '../common/ArtworkImage';
import { EqualizerBars } from '../common/EqualizerBars';

export interface TrackRowActions {
  onPlay: (track: Track) => void;
  onToggleFavorite: (track: Track) => void;
  onPlayNext: (track: Track) => void;
  onAddToQueue: (track: Track) => void;
  onAddToPlaylist: (track: Track) => void;
  onGoToArtist?: (track: Track) => void;
  onGoToAlbum?: (track: Track) => void;
  onDelete?: (track: Track) => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onRemoveFromPlaylist?: () => void;
}

interface TrackRowProps {
  track: Track;
  index: number;
  isActive: boolean;
  isPlaying: boolean;
  menuOpen: boolean;
  onToggleMenu: (trackKey: string | null) => void;
  rowKey: string;
  actions: TrackRowActions;
  showIndex?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
}

export const TrackRow = memo(function TrackRow({
  track,
  index,
  isActive,
  isPlaying,
  menuOpen,
  onToggleMenu,
  rowKey,
  actions,
  showIndex = false,
  canMoveUp = false,
  canMoveDown = false,
}: TrackRowProps) {
  const theme = useTheme();
  const [, setMoodTick] = useState(0);
  const [flipUp, setFlipUp] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const isIndentedApple = theme === 'apple';
  const showCassetteNum = theme === 'cassette';
  const trackMoods = menuOpen ? getTrackMoods(track.id) : [];

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onToggleMenu(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen, onToggleMenu]);

  return (
    <div
      className={`group relative flex h-full items-center gap-3 px-2.5 transition-colors ${
        isIndentedApple
          ? 'rounded-lg border-b border-white/[0.06] hover:bg-white/[0.05]'
          : `rounded-xl ${isActive ? 'bg-[var(--nox-accent-soft)]' : 'hover:bg-[var(--nox-surface-hover)]'}`
      }`}
    >
      {/* Main tap target to play track */}
      <button
        type="button"
        onClick={() => actions.onPlay(track)}
        className="flex min-w-0 flex-1 items-center gap-3 py-1.5 text-left"
        aria-label={`Play ${track.title} by ${track.artist}`}
      >
        {(showIndex || showCassetteNum) && (
          <span
            className={`${showCassetteNum ? 'block w-8' : 'hidden w-6 sm:block'} nox-meta-mono shrink-0 text-right text-[11px] tabular-nums ${
              isActive ? 'text-[var(--nox-accent)] font-semibold' : 'text-[var(--nox-text-muted)]'
            }`}
          >
            {showCassetteNum ? `A${String(index + 1).padStart(2, '0')}` : index + 1}
          </span>
        )}

        <div className="relative shrink-0">
          <ArtworkImage
            artworkId={track.hasArtwork ? track.artworkId : null}
            alt={track.album}
            sizeClass="w-11 h-11"
            roundedClass="rounded-md"
          />
          {isActive && (
            <div className="absolute inset-0 flex items-center justify-center rounded-md bg-black/55">
              <EqualizerBars playing={isPlaying} size="md" />
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p
            className={`nox-track-title truncate text-sm font-medium ${
              isActive ? 'text-[var(--nox-accent)]' : 'text-[var(--nox-text-primary)]'
            }`}
          >
            {track.title}
          </p>
          <p className="truncate text-xs text-[var(--nox-text-secondary)]">
            {track.artist}
            <span className="hidden sm:inline text-[var(--nox-text-muted)]">
              {' · '}
              {track.album}
            </span>
          </p>
        </div>
      </button>

      {/* Monospace technical spec pill on desktop (featured prominently in Batman OLED) */}
      <span className="nox-meta-mono hidden md:inline-block shrink-0 rounded border border-[var(--nox-border-subtle)] bg-[var(--nox-surface)] px-1.5 py-0.5 text-[10px] font-medium uppercase text-[var(--nox-text-muted)]">
        {track.format}
      </span>

      {/* Favorite quick toggle */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          actions.onToggleFavorite(track);
        }}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
          track.isFavorite === 1
            ? 'text-[var(--nox-accent)]'
            : 'text-[var(--nox-text-muted)] hover:text-[var(--nox-text-primary)] sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100'
        }`}
        aria-label={track.isFavorite === 1 ? 'Remove from favourites' : 'Add to favourites'}
      >
        <Heart
          size={16}
          className={track.isFavorite === 1 ? 'fill-current' : ''}
        />
      </button>

      {/* Duration */}
      <span className="nox-meta-mono hidden sm:block w-11 shrink-0 text-right text-xs text-[var(--nox-text-muted)] tabular-nums">
        {formatDuration(track.duration)}
      </span>

      {/* Context menu trigger */}
      <div className="relative shrink-0">
        <button
          ref={triggerRef}
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (!menuOpen && triggerRef.current && typeof window !== 'undefined') {
              const rect = triggerRef.current.getBoundingClientRect();
              const spaceBelow = window.innerHeight - rect.bottom;
              // Flip upward when near the bottom so "Delete from Device" never hides behind Mini-Player
              setFlipUp(spaceBelow < 410);
            }
            onToggleMenu(menuOpen ? null : rowKey);
          }}
          className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--nox-text-muted)] hover:bg-[var(--nox-surface-active)] hover:text-[var(--nox-text-primary)]"
          aria-label={`More options for ${track.title}`}
          aria-expanded={menuOpen}
        >
          <MoreHorizontal size={18} />
        </button>

        {menuOpen && (
          <>
            <div
              className="fixed inset-0 z-30"
              onClick={() => onToggleMenu(null)}
            />
            <div
              className={`absolute right-0 z-50 w-52 max-h-[65vh] overflow-y-auto rounded-xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] p-1.5 shadow-2xl nox-glass-surface ${
                flipUp ? 'bottom-full mb-1' : 'top-10'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  actions.onPlayNext(track);
                  onToggleMenu(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
              >
                <ListPlus size={15} className="text-[var(--nox-text-secondary)]" />
                Play Next
              </button>
              <button
                type="button"
                onClick={() => {
                  actions.onAddToQueue(track);
                  onToggleMenu(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
              >
                <ListEnd size={15} className="text-[var(--nox-text-secondary)]" />
                Add to Queue
              </button>
              <button
                type="button"
                onClick={() => {
                  actions.onToggleFavorite(track);
                  onToggleMenu(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
              >
                <Heart
                  size={15}
                  className={track.isFavorite === 1 ? 'fill-[var(--nox-accent)] text-[var(--nox-accent)]' : 'text-[var(--nox-text-secondary)]'}
                />
                {track.isFavorite === 1 ? 'Unlike Song' : 'Like Song'}
              </button>
              <button
                type="button"
                onClick={() => {
                  actions.onAddToPlaylist(track);
                  onToggleMenu(null);
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
              >
                <ListPlus size={15} className="text-[var(--nox-text-secondary)]" />
                Add to Playlist…
              </button>

              <div className="my-1 border-t border-[var(--nox-border)] px-2 pt-1.5 pb-1">
                <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
                  Mood Tags
                </p>
                <div className="flex flex-wrap gap-1">
                  {MOOD_TAGS.map((mood) => {
                    const active = trackMoods.includes(mood);
                    return (
                      <button
                        key={mood}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleTrackMood(track.id, mood);
                          setMoodTick((v) => v + 1);
                        }}
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition-colors ${
                          active
                            ? 'bg-[var(--nox-accent)] text-[var(--nox-text-on-accent)] font-semibold'
                            : 'bg-[var(--nox-surface)] text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)]'
                        }`}
                      >
                        {mood}
                      </button>
                    );
                  })}
                </div>
              </div>

              {(actions.onGoToArtist || actions.onGoToAlbum) && (
                <div className="my-1 border-t border-[var(--nox-border)] pt-1">
                  {actions.onGoToArtist && (
                    <button
                      type="button"
                      onClick={() => {
                        actions.onGoToArtist?.(track);
                        onToggleMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                    >
                      <User size={15} className="text-[var(--nox-text-secondary)]" />
                      Go to Artist
                    </button>
                  )}
                  {actions.onGoToAlbum && (
                    <button
                      type="button"
                      onClick={() => {
                        actions.onGoToAlbum?.(track);
                        onToggleMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                    >
                      <Disc3 size={15} className="text-[var(--nox-text-secondary)]" />
                      Go to Album
                    </button>
                  )}
                </div>
              )}

              {(actions.onMoveUp || actions.onMoveDown) && (
                <div className="my-1 border-t border-[var(--nox-border)] pt-1">
                  {actions.onMoveUp && (
                    <button
                      type="button"
                      disabled={!canMoveUp}
                      onClick={() => {
                        actions.onMoveUp?.();
                        onToggleMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                    >
                      <ArrowUp size={15} className="text-[var(--nox-text-secondary)]" />
                      Move Up
                    </button>
                  )}
                  {actions.onMoveDown && (
                    <button
                      type="button"
                      disabled={!canMoveDown}
                      onClick={() => {
                        actions.onMoveDown?.();
                        onToggleMenu(null);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                    >
                      <ArrowDown size={15} className="text-[var(--nox-text-secondary)]" />
                      Move Down
                    </button>
                  )}
                </div>
              )}

              {actions.onRemoveFromPlaylist && (
                <div className="my-1 border-t border-[var(--nox-border)] pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      actions.onRemoveFromPlaylist?.();
                      onToggleMenu(null);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--nox-danger)] hover:bg-[var(--nox-danger-soft)]"
                  >
                    <Trash2 size={15} />
                    Remove from Playlist
                  </button>
                </div>
              )}

              {actions.onDelete && (
                <div className="my-1 border-t border-[var(--nox-border)] pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      actions.onDelete?.(track);
                      onToggleMenu(null);
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium text-[var(--nox-danger)] hover:bg-[var(--nox-danger-soft)]"
                  >
                    <Trash2 size={15} />
                    Delete from Device
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
});

import { useRef, useState } from 'react';
import {
  Heart,
  ListMusic,
  PanelRight,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { getAudioEngine } from '../../core/audio/audioEngine';
import { cycleRepeatMode } from '../../core/queue/queueManager';
import { toggleTrackFavorite } from '../../db/tracksRepo';
import { useArtworkPalette } from '../../hooks/useArtworkPalette';
import { usePlayerSnapshot } from '../../hooks/usePlayer';
import { useTheme } from '../../hooks/useTheme';
import { ArtworkImage } from '../common/ArtworkImage';
import { EqualizerBars } from '../common/EqualizerBars';
import { SeekBar } from '../common/SeekBar';

interface MiniPlayerProps {
  onExpand: () => void;
  onToggleQueue: () => void;
  onToggleRightPane?: () => void;
  onOpenSettings?: () => void;
  queueOpen: boolean;
  rightPaneOpen?: boolean;
  variant?: 'mobile-float' | 'desktop-bottom' | 'desktop-top';
}

export function MiniPlayer({
  onExpand,
  onToggleQueue,
  onToggleRightPane,
  onOpenSettings,
  queueOpen,
  rightPaneOpen = false,
  variant = 'desktop-bottom',
}: MiniPlayerProps) {
  const theme = useTheme();
  const player = usePlayerSnapshot();
  const engine = getAudioEngine();
  const track = player.currentTrack;
  const palette = useArtworkPalette(track);
  const isPlaying = player.status === 'playing' || player.status === 'loading';

  // Horizontal swipe left/right gesture on mobile Mini-Player (Next / Previous)
  const touchStartX = useRef<number | null>(null);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);

  const handleToggleFavorite = async () => {
    if (!track) return;
    const next = await toggleTrackFavorite(track.id);
    if (next !== null) {
      engine.refreshCurrentTrack({ ...track, isFavorite: next });
    }
  };

  const onTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (touchStartX.current === null || !track) return;
    const dx = (e.touches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
    setSwipeOffsetX(Math.max(-56, Math.min(56, dx * 0.65)));
  };
  const onTouchEnd = () => {
    if (touchStartX.current !== null && track) {
      if (swipeOffsetX <= -36) {
        void engine.next();
      } else if (swipeOffsetX >= 36) {
        void engine.previous();
      }
    }
    touchStartX.current = null;
    setSwipeOffsetX(0);
  };

  /* ------------------------------------------------------------------------
   * MOBILE FLOATING MINI-PLAYER (skin-specific)
   * ---------------------------------------------------------------------- */
  if (variant === 'mobile-float') {
    if (!track) return null;

    const pillClass =
      theme === 'apple'
        ? 'liquid-glass rounded-full px-3 h-[54px]'
        : theme === 'batman'
          ? 'wayne-carbon-grid rounded-xl bg-[#070709] border border-white/15 px-2.5 h-[54px] shadow-2xl overflow-hidden'
          : theme === 'vinyl'
            ? 'rounded-xl bg-[#1a1815] border border-[var(--nox-border-strong)] px-2.5 h-[54px] shadow-2xl overflow-hidden'
            : theme === 'cassette'
              ? 'rounded-xl bg-[#1d1f23] border border-white/12 px-2.5 h-[54px] shadow-2xl overflow-hidden'
              : 'rounded-lg px-2.5 h-[54px] shadow-2xl overflow-hidden';

    const spotifyBgStyle =
      theme === 'spotify'
        ? {
            backgroundColor: palette.pillTint,
            backgroundImage: `linear-gradient(90deg, rgba(${palette.rgb}, 0.85) 0%, rgba(18, 18, 18, 0.92) 100%)`,
          }
        : undefined;

    return (
      <div
        className={`relative flex w-full items-center gap-2.5 ${pillClass}`}
        style={{
          ...spotifyBgStyle,
          transform: swipeOffsetX ? `translateX(${swipeOffsetX}px)` : undefined,
          transition: touchStartX.current === null ? 'transform 180ms ease' : 'none',
        }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        <button
          type="button"
          onClick={onExpand}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          aria-label="Open Now Playing view"
        >
          {theme === 'vinyl' ? (
            <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0d0c0b] ring-1 ring-[#e5a952]/35">
              <div
                className={`nox-vinyl-mini-spin ${isPlaying ? 'is-spinning' : ''} flex h-full w-full items-center justify-center rounded-full`}
                style={{
                  background:
                    'repeating-radial-gradient(circle at center, #151412 0px, #151412 2px, #23201c 3px, #11100f 4px)',
                }}
              >
                <ArtworkImage
                  artworkId={track.hasArtwork ? track.artworkId : null}
                  alt={track.album}
                  sizeClass="w-4 h-4"
                  roundedClass="rounded-full border border-[#e5a952]/40"
                  iconSize={9}
                />
              </div>
              <span className="pointer-events-none absolute h-1.5 w-1.5 rounded-full bg-[#11100f]" />
            </div>
          ) : theme === 'cassette' ? (
            <div className="flex h-9 w-12 shrink-0 items-center justify-center gap-1 rounded-[6px] border border-white/15 bg-[#101215] px-1">
              {[0, 1].map((reel) => (
                <span
                  key={reel}
                  className={`nox-reel-spin ${isPlaying ? 'is-spinning' : ''} flex h-4 w-4 items-center justify-center rounded-full border border-[#f4f2ec]/80 bg-[#1c1e22]`}
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-[#ff5a1f]" />
                </span>
              ))}
            </div>
          ) : (
            <ArtworkImage
              artworkId={track.hasArtwork ? track.artworkId : null}
              alt={track.album}
              sizeClass={theme === 'apple' ? 'w-9 h-9' : 'w-10 h-10'}
              roundedClass={theme === 'apple' ? 'rounded-full' : 'rounded-md'}
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <EqualizerBars playing={isPlaying} size="sm" className="shrink-0" />
              <p className="nox-track-title truncate text-[13px] font-semibold text-white">
                {track.title}
              </p>
            </div>
            <p className={`truncate text-[11px] text-white/70 ${theme === 'vinyl' || theme === 'cassette' || theme === 'batman' ? 'nox-meta-mono uppercase text-[10px]' : ''}`}>
              {player.error ? player.error.message : track.artist}
            </p>
          </div>
        </button>

        {theme === 'spotify' && (
          <button
            type="button"
            onClick={() => void handleToggleFavorite()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white"
            aria-label={track.isFavorite === 1 ? 'Unlike song' : 'Like song'}
          >
            <Heart
              size={18}
              className={track.isFavorite === 1 ? 'fill-[#1DB954] text-[#1DB954]' : 'text-white/80'}
            />
          </button>
        )}

        <button
          type="button"
          onClick={() => void engine.togglePlayPause()}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform ${
            theme === 'vinyl'
              ? 'bg-[#e5a952] text-[#141210]'
              : theme === 'cassette'
                ? 'bg-[#ff5a1f] text-[#111214]'
                : 'text-white'
          }`}
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? (
            <Pause size={theme === 'vinyl' || theme === 'cassette' ? 16 : 20} className="fill-current" />
          ) : (
            <Play size={theme === 'vinyl' || theme === 'cassette' ? 16 : 20} className="fill-current ml-0.5" />
          )}
        </button>

        {theme !== 'spotify' && (
          <button
            type="button"
            onClick={() => void engine.next()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white active:scale-90 transition-transform"
            aria-label="Next track"
          >
            <SkipForward size={19} className="fill-current" />
          </button>
        )}

        {/* Razor-thin bottom progress line on Spotify & Batman */}
        {theme !== 'apple' && (
          <div className="pointer-events-none absolute inset-x-2 bottom-0">
            <SeekBar compact />
          </div>
        )}
      </div>
    );
  }

  /* ------------------------------------------------------------------------
   * DESKTOP APPLE MUSIC TOP FROSTED TRANSPORT BAR
   * ---------------------------------------------------------------------- */
  if (variant === 'desktop-top') {
    return (
      <header className="liquid-glass sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-white/10 px-4">
        {/* Left: transport controls */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => engine.toggleShuffle()}
            className={`flex h-8 w-8 items-center justify-center rounded-md ${
              player.shuffleEnabled ? 'text-[var(--nox-accent)]' : 'text-white/60 hover:text-white'
            }`}
            aria-label="Shuffle"
          >
            <Shuffle size={14} />
          </button>
          <button
            type="button"
            disabled={!track}
            onClick={() => void engine.previous()}
            className="flex h-8 w-8 items-center justify-center rounded-md text-white/90 hover:bg-white/10"
            aria-label="Previous"
          >
            <SkipBack size={17} className="fill-current" />
          </button>
          <button
            type="button"
            disabled={!track}
            onClick={() => void engine.togglePlayPause()}
            className="flex h-8 w-8 items-center justify-center rounded-md text-white hover:bg-white/10"
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause size={19} className="fill-current" /> : <Play size={19} className="fill-current ml-0.5" />}
          </button>
          <button
            type="button"
            disabled={!track}
            onClick={() => void engine.next()}
            className="flex h-8 w-8 items-center justify-center rounded-md text-white/90 hover:bg-white/10"
            aria-label="Next"
          >
            <SkipForward size={17} className="fill-current" />
          </button>
          <button
            type="button"
            onClick={() => engine.setRepeatMode(cycleRepeatMode(player.repeatMode))}
            className={`flex h-8 w-8 items-center justify-center rounded-md ${
              player.repeatMode !== 'off' ? 'text-[var(--nox-accent)]' : 'text-white/60 hover:text-white'
            }`}
            aria-label="Repeat"
          >
            {player.repeatMode === 'one' ? <Repeat1 size={14} /> : <Repeat size={14} />}
          </button>
        </div>

        {/* Center: LCD capsule */}
        <div className="flex min-w-0 flex-1 max-w-md items-center gap-2.5 rounded-lg border border-white/10 bg-black/30 px-2.5 py-1">
          <button
            type="button"
            disabled={!track}
            onClick={onExpand}
            className="shrink-0"
            aria-label="Expand Now Playing"
          >
            <ArtworkImage
              artworkId={track?.hasArtwork ? track.artworkId : null}
              alt={track?.album ?? 'Wavdeck'}
              sizeClass="w-8 h-8"
              roundedClass="rounded"
            />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-center gap-1.5">
              {track && <EqualizerBars playing={isPlaying} size="sm" />}
              <p className="truncate text-center text-xs font-medium text-white">
                {track ? `${track.title} — ${track.artist}` : 'Wavdeck'}
              </p>
            </div>
            <SeekBar showTimes={false} />
          </div>
        </div>

        {/* Right: volume + queue */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => engine.setMuted(!player.muted)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-white/70 hover:text-white"
            aria-label="Mute"
          >
            {player.muted || player.volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <div className="relative flex w-20 items-center">
            <div className="pointer-events-none absolute inset-x-0 h-1 rounded-full bg-white/20 overflow-hidden">
              <div className="h-full bg-white" style={{ width: `${(player.muted ? 0 : player.volume) * 100}%` }} />
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={player.muted ? 0 : player.volume}
              aria-label="Volume"
              onChange={(e) => engine.setVolume(Number(e.target.value))}
              className="nox-range relative z-10 w-full h-5"
            />
          </div>
          <button
            type="button"
            onClick={onToggleQueue}
            className={`flex h-8 w-8 items-center justify-center rounded-md ${
              queueOpen ? 'bg-white/20 text-white' : 'text-white/70 hover:text-white'
            }`}
            aria-label="Queue"
          >
            <ListMusic size={16} />
          </button>
        </div>
      </header>
    );
  }

  /* ------------------------------------------------------------------------
   * DESKTOP BOTTOM TRANSPORT BAR (Spotify 1:1 & Batman OLED)
   * ---------------------------------------------------------------------- */
  return (
    <div className="w-full border-t border-[var(--nox-border)] bg-[var(--nox-surface-player)]">
      <div className="grid h-[var(--nox-player-bar-height)] grid-cols-[minmax(220px,1fr)_minmax(340px,1.5fr)_minmax(210px,1fr)] items-center gap-4 px-4">
        {/* Left: Track info */}
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            disabled={!track}
            onClick={onExpand}
            className="flex min-w-0 items-center gap-3 text-left group disabled:opacity-70"
            aria-label="Expand Now Playing"
          >
            <ArtworkImage
              artworkId={track?.hasArtwork ? track.artworkId : null}
              alt={track?.album ?? 'Wavdeck'}
              sizeClass="w-14 h-14"
              roundedClass="rounded-md"
            />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                {track && <EqualizerBars playing={isPlaying} size="sm" className="shrink-0" />}
                <p className="nox-track-title truncate text-sm font-medium text-[var(--nox-text-primary)] group-hover:underline">
                  {track ? track.title : 'Nothing playing'}
                </p>
              </div>
              <p className="truncate text-xs text-[var(--nox-text-secondary)]">
                {track ? track.artist : 'Offline local player'}
              </p>
            </div>
          </button>
          {track && (
            <button
              type="button"
              onClick={() => void handleToggleFavorite()}
              className={`ml-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                track.isFavorite === 1
                  ? 'text-[var(--nox-accent)]'
                  : 'text-[var(--nox-text-muted)] hover:text-[var(--nox-text-primary)]'
              }`}
              aria-label={track.isFavorite === 1 ? 'Unlike song' : 'Like song'}
            >
              <Heart size={16} className={track.isFavorite === 1 ? 'fill-current' : ''} />
            </button>
          )}
        </div>

        {/* Center: Controls + seek bar */}
        <div className="flex flex-col items-center justify-center gap-1">
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={() => engine.toggleShuffle()}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                player.shuffleEnabled
                  ? 'text-[var(--nox-accent)]'
                  : 'text-[var(--nox-text-secondary)] hover:text-[var(--nox-text-primary)]'
              }`}
              aria-label="Shuffle"
            >
              <Shuffle size={15} />
            </button>
            <button
              type="button"
              disabled={!track}
              onClick={() => void engine.previous()}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--nox-text-secondary)] hover:text-[var(--nox-text-primary)]"
              aria-label="Previous track"
            >
              <SkipBack size={18} className="fill-current" />
            </button>
            <button
              type="button"
              disabled={!track}
              onClick={() => void engine.togglePlayPause()}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-black hover:scale-105 active:scale-95 transition-transform"
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause size={17} className="fill-current" /> : <Play size={17} className="fill-current ml-0.5" />}
            </button>
            <button
              type="button"
              disabled={!track}
              onClick={() => void engine.next()}
              className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--nox-text-secondary)] hover:text-[var(--nox-text-primary)]"
              aria-label="Next track"
            >
              <SkipForward size={18} className="fill-current" />
            </button>
            <button
              type="button"
              onClick={() => engine.setRepeatMode(cycleRepeatMode(player.repeatMode))}
              className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
                player.repeatMode !== 'off'
                  ? 'text-[var(--nox-accent)]'
                  : 'text-[var(--nox-text-secondary)] hover:text-[var(--nox-text-primary)]'
              }`}
              aria-label={`Repeat mode: ${player.repeatMode}`}
            >
              {player.repeatMode === 'one' ? <Repeat1 size={15} /> : <Repeat size={15} />}
            </button>
          </div>
          <div className="w-full max-w-lg">
            <SeekBar showTimes={false} />
          </div>
        </div>

        {/* Right: Now Playing pane toggle, Queue, Settings, Volume */}
        <div className="flex items-center justify-end gap-2">
          {theme === 'spotify' && onToggleRightPane && (
            <button
              type="button"
              onClick={onToggleRightPane}
              className={`flex h-8 w-8 items-center justify-center rounded-md ${
                rightPaneOpen ? 'text-[var(--nox-accent)]' : 'text-[var(--nox-text-secondary)] hover:text-[var(--nox-text-primary)]'
              }`}
              aria-label="Toggle Now Playing sidebar"
              title="Now Playing view"
            >
              <PanelRight size={16} />
            </button>
          )}
          <button
            type="button"
            onClick={onToggleQueue}
            className={`flex h-8 items-center gap-1 rounded-md px-1.5 text-xs ${
              queueOpen ? 'text-[var(--nox-accent)]' : 'text-[var(--nox-text-secondary)] hover:text-[var(--nox-text-primary)]'
            }`}
            aria-label="Toggle queue"
          >
            <ListMusic size={16} />
          </button>
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--nox-text-secondary)] hover:text-[var(--nox-text-primary)]"
              aria-label="Open Settings"
            >
              <Settings size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={() => engine.setMuted(!player.muted)}
            className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--nox-text-secondary)] hover:text-[var(--nox-text-primary)]"
            aria-label={player.muted ? 'Unmute' : 'Mute'}
          >
            {player.muted || player.volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
          <div className="relative flex w-24 items-center">
            <div className="pointer-events-none absolute inset-x-0 h-1 rounded-full bg-white/20 overflow-hidden">
              <div
                className="h-full bg-[var(--nox-text-primary)]"
                style={{ width: `${(player.muted ? 0 : player.volume) * 100}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={player.muted ? 0 : player.volume}
              aria-label="Volume"
              onChange={(e) => engine.setVolume(Number(e.target.value))}
              className="nox-range relative z-10 w-full h-5"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

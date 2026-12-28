import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  Clock,
  FileText,
  Flame,
  Heart,
  ListMusic,
  Moon,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sliders,
  Tag,
  Trash2,
  Zap,
} from 'lucide-react';
import { getAudioEngine } from '../../core/audio/audioEngine';
import { audioLab } from '../../core/audio/audioLab';
import {
  getTrackDropBookmark,
  getTrackMoods,
  MOOD_TAGS,
  setTrackDropBookmark,
  subscribeTrackExtras,
  toggleTrackMood,
} from '../../core/library/trackExtras';
import { cycleRepeatMode } from '../../core/queue/queueManager';
import { sleepTimer } from '../../core/sleep/sleepTimer';
import { toggleTrackFavorite } from '../../db/tracksRepo';
import { useArtworkPalette } from '../../hooks/useArtworkPalette';
import { useArtworkUrl } from '../../hooks/useArtworkUrl';
import { usePlayerSnapshot, usePlayerTime } from '../../hooks/usePlayer';
import { useTheme } from '../../hooks/useTheme';
import type { Track } from '../../types/domain';
import { formatDuration } from '../../utils/format';
import { ArtworkImage } from '../common/ArtworkImage';
import { EqualizerBars } from '../common/EqualizerBars';
import { SeekBar } from '../common/SeekBar';
import { CassetteDeckVisual } from '../player/CassetteDeckVisual';
import { LyricsPanel } from '../player/LyricsPanel';
import { SleepTimerModal } from '../player/SleepTimerModal';
import { VinylTurntableVisual } from '../player/VinylTurntableVisual';

interface NowPlayingSheetProps {
  open: boolean;
  onClose: () => void;
  onOpenQueue: () => void;
  onOpenGym?: () => void;
  onOpenStandBy?: () => void;
  onOpenAudioLab?: () => void;
  onRequestDeleteTrack: (track: Track) => void;
  onNotify?: (msg: string) => void;
  tracksById?: Map<string, Track>;
}

export function NowPlayingSheet({
  open,
  onClose,
  onOpenQueue,
  onOpenGym,
  onOpenStandBy,
  onOpenAudioLab,
  onRequestDeleteTrack,
  onNotify,
  tracksById,
}: NowPlayingSheetProps) {
  const theme = useTheme();
  const player = usePlayerSnapshot();
  const { currentTime } = usePlayerTime();
  const engine = getAudioEngine();
  const track = player.currentTrack;
  const ambientArtUrl = useArtworkUrl(track?.hasArtwork ? track.artworkId : null);
  const palette = useArtworkPalette(track);

  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [sleepOpen, setSleepOpen] = useState(false);
  const [moodsOpen, setMoodsOpen] = useState(false);
  const [extrasVersion, setExtrasVersion] = useState(0);
  const [sleepSnap, setSleepSnap] = useState(() => sleepTimer.getSnapshot());
  const [labSnap, setLabSnap] = useState(() => audioLab.getSnapshot());

  useEffect(() => subscribeTrackExtras(() => setExtrasVersion((v) => v + 1)), []);
  useEffect(() => sleepTimer.subscribe(() => setSleepSnap(sleepTimer.getSnapshot())), []);
  useEffect(() => audioLab.subscribe(() => setLabSnap(audioLab.getSnapshot())), []);

  const dropTime = useMemo(() => {
    void extrasVersion;
    return getTrackDropBookmark(track?.id);
  }, [track?.id, extrasVersion]);

  const activeMoods = useMemo(() => {
    void extrasVersion;
    return getTrackMoods(track?.id);
  }, [track?.id, extrasVersion]);

  // Vertical swipe-down-to-dismiss gesture on header/handle
  const touchStartY = useRef<number | null>(null);
  const [dragY, setDragY] = useState(0);

  if (!open || !track) return null;

  const isPlaying = player.status === 'playing' || player.status === 'loading';
  const nextQueueItem = player.queue[player.queueIndex + 1];
  const nextTrack = nextQueueItem ? tracksById?.get(nextQueueItem.trackId) ?? null : null;

  const handleToggleFavorite = async () => {
    const next = await toggleTrackFavorite(track.id);
    if (next !== null) {
      engine.refreshCurrentTrack({ ...track, isFavorite: next });
    }
  };

  const handleDragStart = (e: React.TouchEvent) => {
    touchStartY.current = e.touches[0]?.clientY ?? null;
  };
  const handleDragMove = (e: React.TouchEvent) => {
    if (touchStartY.current === null) return;
    const dy = (e.touches[0]?.clientY ?? touchStartY.current) - touchStartY.current;
    if (dy > 0) setDragY(Math.min(260, dy));
  };
  const handleDragEnd = () => {
    if (dragY > 90) {
      setDragY(0);
      touchStartY.current = null;
      onClose();
      return;
    }
    setDragY(0);
    touchStartY.current = null;
  };

  const sheetBg =
    theme === 'spotify'
      ? {
          backgroundImage: `linear-gradient(180deg, ${palette.dominant} 0%, ${palette.darkWash} 58%, #0a0a0a 100%)`,
        }
      : theme === 'vinyl'
        ? {
            backgroundColor: '#11100f',
            backgroundImage: `radial-gradient(circle at 50% 24%, rgba(229, 169, 82, 0.16) 0%, #11100f 62%)`,
          }
        : theme === 'cassette'
          ? {
              backgroundColor: '#141517',
              backgroundImage: `radial-gradient(circle at 50% 18%, rgba(255, 90, 31, 0.12) 0%, #141517 60%)`,
            }
          : undefined;

  return (
    <div
      className={`fixed inset-0 z-40 flex flex-col overflow-hidden bg-[var(--nox-bg-base)] pt-[calc(var(--nox-safe-top)+4px)] pb-[var(--nox-safe-bottom)] ${
        theme === 'batman' ? 'wayne-carbon-grid' : ''
      }`}
      style={{
        ...sheetBg,
        transform: dragY > 0 ? `translate3d(0, ${dragY}px, 0)` : 'translate3d(0, 0, 0)',
        transition: touchStartY.current === null ? 'transform 220ms cubic-bezier(0.22,1,0.36,1)' : 'none',
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Now Playing"
    >
      {/* Apple Music 1:1 living drifting album-art mesh gradient (GPU-composited) */}
      {theme === 'apple' && ambientArtUrl && (
        <div
          className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#0b0e14]"
          style={{ transform: 'translate3d(0, 0, 0)' }}
        >
          <img
            src={ambientArtUrl}
            alt=""
            aria-hidden="true"
            className="nox-mesh-a absolute -left-1/4 -top-1/4 h-[120%] w-[120%] object-cover blur-[72px] saturate-150 opacity-55"
          />
          <img
            src={ambientArtUrl}
            alt=""
            aria-hidden="true"
            className="nox-mesh-b absolute -bottom-1/4 -right-1/4 h-[115%] w-[115%] object-cover blur-[84px] saturate-150 opacity-45"
          />
          <div className="absolute inset-0 bg-black/42" />
        </div>
      )}

      {/* Header & swipe-down dismiss handle */}
      <header
        className="flex flex-col px-4 pt-2 pb-1 touch-none"
        onTouchStart={handleDragStart}
        onTouchMove={handleDragMove}
        onTouchEnd={handleDragEnd}
      >
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/30" aria-hidden="true" />
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="touch-target flex items-center justify-center rounded-full text-white/80 hover:bg-white/10 hover:text-white"
            aria-label="Close Now Playing"
          >
            <ChevronDown size={25} />
          </button>
          <div className="min-w-0 text-center">
            <p
              className={`inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-white/60 ${
                theme === 'vinyl'
                  ? 'nox-meta-mono text-[#e5a952]/85'
                  : theme === 'cassette'
                    ? 'nox-meta-mono text-[#ff5a1f]'
                    : theme === 'batman'
                      ? 'nox-meta-mono text-[#e2e8f0]/75'
                      : ''
              }`}
            >
              {theme === 'batman' && (
                <span className={`h-1.5 w-1.5 rounded-full ${isPlaying ? 'bg-amber-400 wayne-pulse' : 'bg-white/30'}`} />
              )}
              {theme === 'batman'
                ? 'OFFLINE DECK // SECURE LOCAL'
                : theme === 'vinyl'
                  ? '33⅓ RPM · SIDE A'
                  : theme === 'cassette'
                    ? 'HI-RES CASSETTE · SIDE A'
                    : 'Playing From'}
            </p>
            <p className={`truncate text-xs font-semibold text-white/90 ${theme === 'vinyl' ? 'nox-editorial-serif text-sm font-normal' : ''}`}>
              {player.sourceContext.label || 'Library'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onRequestDeleteTrack(track)}
            className="touch-target flex items-center justify-center rounded-full text-white/65 hover:bg-white/10 hover:text-red-400"
            aria-label="Delete from device"
            title="Delete from device"
          >
            <Trash2 size={18} />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-between px-6 pb-6 pt-2 overflow-y-auto">
        {/* Artwork / Turntable v2 / Cassette Deck / Wayne Reticle */}
        <div className="relative flex flex-1 items-center justify-center p-4 overflow-visible">
          {theme !== 'batman' && theme !== 'vinyl' && theme !== 'cassette' && isPlaying && (
            <div
              className="nox-artwork-halo pointer-events-none absolute h-[74%] w-[74%] rounded-full blur-3xl"
              style={{ backgroundColor: palette.accent }}
              aria-hidden="true"
            />
          )}

          {theme === 'vinyl' ? (
            <VinylTurntableVisual track={track} isPlaying={isPlaying} />
          ) : theme === 'cassette' ? (
            <CassetteDeckVisual track={track} isPlaying={isPlaying} />
          ) : theme === 'batman' ? (
            <div className="wayne-reticle relative z-10 w-full max-w-[300px]">
              <span className="wayne-reticle-bl" aria-hidden="true" />
              <span className="wayne-reticle-br" aria-hidden="true" />
              <ArtworkImage
                artworkId={track.hasArtwork ? track.artworkId : null}
                alt={track.album}
                sizeClass="w-full aspect-square"
                roundedClass="rounded-[4px] border border-white/15 shadow-[0_0_48px_rgba(226,232,240,0.06)]"
                iconSize={64}
              />
              <div className="nox-meta-mono mt-2.5 flex items-center justify-between text-[9px] uppercase text-white/45">
                <span className="inline-flex items-center gap-1.5">
                  <span className={`h-1.5 w-1.5 rounded-full ${isPlaying ? 'bg-sky-300 wayne-pulse' : 'bg-white/25'}`} />
                  {isPlaying ? 'SIGNAL LOCK' : 'STANDBY'}
                </span>
                <span>{track.format} · LOCAL</span>
              </div>
            </div>
          ) : (
            <div
              className="relative z-10 w-full max-w-[320px] transition-transform duration-500 ease-out origin-center"
              style={
                theme === 'apple'
                  ? {
                      transform: isPlaying
                        ? 'scale(1) translate3d(0,0,0)'
                        : 'scale(0.84) translate3d(0,0,0)',
                    }
                  : undefined
              }
            >
              <ArtworkImage
                artworkId={track.hasArtwork ? track.artworkId : null}
                alt={track.album}
                sizeClass="w-full aspect-square"
                roundedClass={
                  theme === 'apple'
                    ? 'rounded-2xl nox-apple-art-shadow border-0'
                    : 'rounded-2xl shadow-2xl border-0'
                }
                iconSize={64}
              />
            </div>
          )}
        </div>

        {/* Metadata, progress, controls */}
        <div>
          {(player.error || player.autoplayBlocked) && (
            <div className="mb-3 flex items-start gap-2 rounded-xl border border-red-500/35 bg-red-500/15 px-3 py-2 text-xs text-white">
              <AlertCircle size={15} className="mt-0.5 shrink-0 text-red-400" />
              <div className="min-w-0 flex-1">
                <p>{player.error?.message ?? 'Tap Play to start audio playback.'}</p>
                {player.error && (
                  <div className="mt-1 flex gap-3">
                    <button
                      type="button"
                      onClick={() => void engine.play()}
                      className="font-semibold text-[var(--nox-accent)]"
                    >
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => void engine.next()}
                      className="text-white/75"
                    >
                      Skip Next
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 min-w-0">
                <h1
                  className={`nox-track-title truncate text-2xl font-bold tracking-tight text-white ${
                    theme === 'vinyl' ? 'nox-editorial-serif text-[26px]' : ''
                  }`}
                >
                  {track.title}
                </h1>
                <EqualizerBars playing={isPlaying} size="sm" className="shrink-0" />
              </div>
              <p className="mt-0.5 truncate text-base text-white/75">
                {track.artist}
              </p>
              {(theme === 'batman' || theme === 'vinyl' || theme === 'cassette') && (
                <p
                  className={`nox-meta-mono mt-1 text-[10px] uppercase ${
                    theme === 'vinyl'
                      ? 'text-[#e5a952]/75'
                      : theme === 'cassette'
                        ? 'text-[#ff9f43]/85'
                        : 'text-white/50'
                  }`}
                >
                  {theme === 'batman' ? 'OFFLINE DECK · ' : ''}
                  {track.format} · {formatDuration(player.duration || track.duration)} · {track.album}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => void handleToggleFavorite()}
              className="touch-target flex items-center justify-center rounded-full text-white hover:bg-white/10 transition-colors"
              aria-label={track.isFavorite === 1 ? 'Unlike song' : 'Like song'}
            >
              <Heart
                size={23}
                className={
                  track.isFavorite === 1
                    ? 'fill-[var(--nox-accent)] text-[var(--nox-accent)]'
                    : 'text-white/75'
                }
              />
            </button>
          </div>

          <div className="mt-5">
            <SeekBar />
          </div>

          {/* Primary transport controls */}
          <div className="mt-4 flex items-center justify-between">
            <button
              type="button"
              onClick={() => engine.toggleShuffle()}
              className={`touch-target flex items-center justify-center rounded-full transition-colors ${
                player.shuffleEnabled ? 'text-[var(--nox-accent)]' : 'text-white/65 hover:text-white'
              }`}
              aria-label={player.shuffleEnabled ? 'Disable shuffle' : 'Enable shuffle'}
            >
              <Shuffle size={20} />
            </button>

            <button
              type="button"
              onClick={() => void engine.previous()}
              className="touch-target flex h-12 w-12 items-center justify-center rounded-full text-white active:scale-90 transition-transform"
              aria-label="Previous track"
            >
              <SkipBack size={28} className="fill-current" />
            </button>

            <button
              type="button"
              onClick={() => void engine.togglePlayPause()}
              className={`flex h-16 w-16 items-center justify-center rounded-full active:scale-95 transition-transform ${
                theme === 'apple'
                  ? 'safari-blur-md bg-white/18 text-white'
                  : theme === 'vinyl'
                    ? 'bg-[#e5a952] text-[#141210] shadow-xl'
                    : theme === 'cassette'
                      ? 'bg-[#ff5a1f] text-[#111214] shadow-xl'
                      : 'bg-white text-black shadow-xl'
              }`}
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? (
                <Pause size={29} className="fill-current" />
              ) : (
                <Play size={29} className="fill-current ml-1" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void engine.next()}
              className="touch-target flex h-12 w-12 items-center justify-center rounded-full text-white active:scale-90 transition-transform"
              aria-label="Next track"
            >
              <SkipForward size={28} className="fill-current" />
            </button>

            <button
              type="button"
              onClick={() => engine.setRepeatMode(cycleRepeatMode(player.repeatMode))}
              className={`touch-target flex items-center justify-center rounded-full transition-colors ${
                player.repeatMode !== 'off' ? 'text-[var(--nox-accent)]' : 'text-white/65 hover:text-white'
              }`}
              aria-label={`Repeat mode: ${player.repeatMode}`}
            >
              {player.repeatMode === 'one' ? <Repeat1 size={20} /> : <Repeat size={20} />}
            </button>
          </div>

          {/* Quick Power Tools Strip: Lyrics, Sleep, PR Drop, Gym, StandBy, Moods */}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
            <button
              type="button"
              onClick={() => setLyricsOpen(true)}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 text-[11px] font-medium text-white/85 hover:bg-white/18"
            >
              <FileText size={13} />
              Lyrics
            </button>
            <button
              type="button"
              onClick={() => setSleepOpen(true)}
              className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium tabular-nums ${
                sleepSnap.mode !== 'off'
                  ? 'bg-[var(--nox-accent)] text-[var(--nox-text-on-accent)] font-semibold'
                  : 'bg-white/10 text-white/85 hover:bg-white/18'
              }`}
            >
              <Moon size={13} />
              {sleepSnap.mode === 'off'
                ? 'Sleep'
                : sleepSnap.mode === 'end_of_track'
                  ? 'End'
                  : formatDuration(sleepSnap.remainingSec ?? 0)}
            </button>
            <button
              type="button"
              onClick={() => {
                if (dropTime !== null) {
                  engine.seek(dropTime);
                  if (!isPlaying) void engine.play();
                } else {
                  const saved = setTrackDropBookmark(track.id, currentTime);
                  onNotify?.(`PR Drop saved at ${formatDuration(saved)}`);
                }
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                const saved = setTrackDropBookmark(track.id, currentTime);
                onNotify?.(`PR Drop updated to ${formatDuration(saved)}`);
              }}
              className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium tabular-nums ${
                dropTime !== null
                  ? 'bg-[var(--nox-accent-soft)] text-[var(--nox-accent)] border border-[var(--nox-accent-border)]'
                  : 'bg-white/10 text-white/85 hover:bg-white/18'
              }`}
              title={dropTime !== null ? 'Tap to jump to PR drop (right-click/hold to reset)' : 'Bookmark PR beat drop'}
            >
              <Zap size={13} />
              {dropTime !== null ? formatDuration(dropTime) : 'Set Drop'}
            </button>
            {dropTime !== null && (
              <button
                type="button"
                onClick={() => {
                  const saved = setTrackDropBookmark(track.id, currentTime);
                  onNotify?.(`PR Drop moved to ${formatDuration(saved)}`);
                }}
                className="inline-flex h-8 shrink-0 items-center rounded-full bg-white/10 px-2 text-[10px] font-medium text-white/70 hover:bg-white/18"
                title="Update PR drop to current timestamp"
              >
                Reset
              </button>
            )}
            <button
              type="button"
              onClick={() => setMoodsOpen((v) => !v)}
              className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium ${
                activeMoods.length > 0
                  ? 'bg-white/20 text-white'
                  : 'bg-white/10 text-white/85 hover:bg-white/18'
              }`}
            >
              <Tag size={12} />
              {activeMoods.length > 0 ? `${activeMoods.length}` : 'Mood'}
            </button>
            {onOpenGym && (
              <button
                type="button"
                onClick={onOpenGym}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 text-[11px] font-medium text-white/85 hover:bg-white/18"
                aria-label="Open Gym Mode"
              >
                <Flame size={13} />
                Gym
              </button>
            )}
            {onOpenStandBy && (
              <button
                type="button"
                onClick={onOpenStandBy}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 text-[11px] font-medium text-white/85 hover:bg-white/18"
                aria-label="Open StandBy Clock Mode"
              >
                <Clock size={13} />
                Desk
              </button>
            )}
            {onOpenAudioLab && (
              <button
                type="button"
                onClick={onOpenAudioLab}
                className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium ${
                  labSnap.enabled || labSnap.activeAmbients.length > 0
                    ? 'bg-[var(--nox-accent-soft)] text-[var(--nox-accent)] border border-[var(--nox-accent-border)] font-semibold'
                    : 'bg-white/10 text-white/85 hover:bg-white/18'
                }`}
                aria-label="Open Audio Lab"
              >
                <Sliders size={13} />
                Audio Lab
              </button>
            )}
          </div>

          {moodsOpen && (
            <div className="mt-2 flex flex-wrap gap-1.5 rounded-xl bg-black/35 p-2">
              {MOOD_TAGS.map((mood) => {
                const selected = activeMoods.includes(mood);
                return (
                  <button
                    key={mood}
                    type="button"
                    onClick={() => toggleTrackMood(track.id, mood)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      selected
                        ? 'bg-[var(--nox-accent)] text-[var(--nox-text-on-accent)] font-semibold'
                        : 'bg-white/10 text-white/75 hover:bg-white/20'
                    }`}
                  >
                    {mood}
                  </button>
                );
              })}
            </div>
          )}

          {/* Bottom Queue preview / pill bar */}
          <button
            type="button"
            onClick={onOpenQueue}
            className={`mt-3 flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors ${
              theme === 'apple'
                ? 'liquid-glass'
                : theme === 'batman'
                  ? 'border border-white/12 bg-[#0a0b0d]'
                  : theme === 'vinyl'
                    ? 'bg-[#1c1a17] hover:bg-[#292520]'
                    : theme === 'cassette'
                      ? 'bg-[#1d1f23] hover:bg-[#262930]'
                      : 'bg-white/10 hover:bg-white/15'
            }`}
          >
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-white/60">
                Up Next
              </p>
              <p className="truncate text-xs font-medium text-white">
                {nextTrack ? `${nextTrack.title} · ${nextTrack.artist}` : `${player.queue.length} track(s) in queue`}
              </p>
            </div>
            <ListMusic size={18} className="shrink-0 text-white/80" />
          </button>
        </div>
      </div>

      <LyricsPanel
        open={lyricsOpen}
        track={track}
        onClose={() => setLyricsOpen(false)}
        onNotify={onNotify}
      />
      <SleepTimerModal
        open={sleepOpen}
        onClose={() => setSleepOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}

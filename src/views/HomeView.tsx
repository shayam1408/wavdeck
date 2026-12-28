import { useMemo, useState } from 'react';
import {
  BarChart3,
  Clock,
  Disc3,
  Flame,
  Heart,
  Pause,
  Play,
  Plus,
  Radio,
  Settings,
  Shuffle,
  Upload,
} from 'lucide-react';
import { getAudioEngine } from '../core/audio/audioEngine';
import { splitPersonalAndDemoTracks } from '../core/library/demoLibrary';
import { buildOfflineStations, getArtistsFromTracks } from '../core/library/smartCollections';
import {
  markOnboardingCompleted,
  shouldShowFirstVisitWelcome,
} from '../core/onboarding/onboardingState';
import type { PlaylistSummary } from '../db/playlistsRepo';
import { useArtworkPalette } from '../hooks/useArtworkPalette';
import { usePlayerSnapshot } from '../hooks/usePlayer';
import { useTheme } from '../hooks/useTheme';
import type { NavSection, Track } from '../types/domain';
import { formatDuration, pluralize } from '../utils/format';
import { ArtworkImage } from '../components/common/ArtworkImage';
import { EqualizerBars } from '../components/common/EqualizerBars';
import { WavdeckLogo } from '../components/common/WavdeckLogo';

type SpotifyFilter = 'all' | 'music' | 'playlists' | 'stations';

interface HomeViewProps {
  tracks: Track[];
  playlists: PlaylistSummary[];
  onNavigate: (section: NavSection) => void;
  onOpenPlaylist: (playlistId: string) => void;
  onGoToArtist: (artistName: string) => void;
  onOpenStats: () => void;
  onOpenGym?: () => void;
  onOpenStandBy?: () => void;
  onOpenRadio?: () => void;
  onTriggerImportFiles: () => void;
  onLoadTestTracks: () => void;
  isImporting: boolean;
}

function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function HomeView({
  tracks,
  playlists,
  onNavigate,
  onOpenPlaylist,
  onGoToArtist,
  onOpenStats,
  onOpenGym,
  onOpenStandBy,
  onOpenRadio,
  onTriggerImportFiles,
  onLoadTestTracks,
  isImporting,
}: HomeViewProps) {
  const theme = useTheme();
  const player = usePlayerSnapshot();
  const engine = getAudioEngine();
  const [filter, setFilter] = useState<SpotifyFilter>('all');

  const leadTrack = player.currentTrack ?? tracks[0] ?? null;
  const palette = useArtworkPalette(leadTrack);

  const recentlyPlayed = useMemo(
    () =>
      [...tracks]
        .filter((t) => t.lastPlayedAt !== null)
        .sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0))
        .slice(0, 8),
    [tracks],
  );

  const recentlyAdded = useMemo(
    () => [...tracks].sort((a, b) => b.importedAt - a.importedAt).slice(0, 10),
    [tracks],
  );

  const favorites = useMemo(() => tracks.filter((t) => t.isFavorite === 1), [tracks]);
  const artists = useMemo(() => getArtistsFromTracks(tracks).slice(0, 10), [tracks]);
  const stations = useMemo(() => buildOfflineStations(tracks), [tracks]);

  const heavyRotation = useMemo(
    () =>
      [...tracks]
        .filter((t) => t.playCount > 0)
        .sort((a, b) => b.playCount - a.playCount)
        .slice(0, 8),
    [tracks],
  );

  const isPlaying = player.status === 'playing' || player.status === 'loading';

  const handleSmartShufflePlay = () => {
    if (tracks.length === 0) return;
    void engine.playSmartShuffle(tracks, { type: 'library', label: 'Shuffle Play' });
  };

  const handlePrimaryPlay = () => {
    if (tracks.length === 0) return;
    if (player.shuffleEnabled) {
      handleSmartShufflePlay();
    } else if (player.queue.length > 0 && player.currentTrackId) {
      void engine.play();
    } else {
      void engine.playQueue(
        tracks.map((t) => t.id),
        0,
        { type: 'library', label: 'Library' },
      );
    }
  };

  // Quick-pick tiles for Spotify 2x3/2x4 compact horizontal grid
  const quickPickItems = useMemo(() => {
    const items: {
      key: string;
      title: string;
      artworkId: string | null;
      active: boolean;
      onClick: () => void;
    }[] = [];

    if (favorites.length > 0) {
      items.push({
        key: 'qp-liked',
        title: 'Liked Songs',
        artworkId: favorites.find((t) => t.hasArtwork)?.artworkId ?? null,
        active: player.sourceContext.type === 'favorites',
        onClick: () =>
          void engine.playQueue(
            favorites.map((t) => t.id),
            0,
            { type: 'favorites', label: 'Liked Songs' },
          ),
      });
    }

    for (const p of playlists.slice(0, 3)) {
      items.push({
        key: `qp-pl-${p.id}`,
        title: p.name,
        artworkId: p.coverArtworkId,
        active: player.sourceContext.type === 'playlist' && player.sourceContext.id === p.id,
        onClick: () => onOpenPlaylist(p.id),
      });
    }

    for (const t of (recentlyPlayed.length > 0 ? recentlyPlayed : recentlyAdded)) {
      if (items.length >= 8) break;
      if (items.some((x) => x.title === t.title)) continue;
      items.push({
        key: `qp-tr-${t.id}`,
        title: t.title,
        artworkId: t.hasArtwork ? t.artworkId : null,
        active: player.currentTrackId === t.id,
        onClick: () => void engine.playTrack(t.id, { type: 'recent', label: 'Quick Picks' }),
      });
    }

    return items.slice(0, 6);
  }, [favorites, playlists, recentlyPlayed, recentlyAdded, player.currentTrackId, player.sourceContext, engine, onOpenPlaylist]);

  // Check genuinely new user vs returning user who deleted their tracks
  const showFirstVisitWelcome = shouldShowFirstVisitWelcome({
    trackCount: tracks.length,
    playlistCount: playlists.length,
    hasActiveOrPreviousSession: Boolean(player.currentTrackId || player.previousSession),
  });
  const { personal: personalTracks, demo: demoTracks } = useMemo(
    () => splitPersonalAndDemoTracks(tracks),
    [tracks],
  );

  // Empty library state (First-Visit Welcome for genuinely new users, concise empty card otherwise)
  if (tracks.length === 0) {
    if (showFirstVisitWelcome) {
      return (
        <div className="mx-auto flex max-w-xl flex-col items-center justify-center px-6 py-16 text-center">
          <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-3xl border border-[var(--nox-border)] bg-[var(--nox-surface)] shadow-xl">
            <WavdeckLogo size={44} />
          </div>
          <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-[var(--nox-accent)]">
            Welcome to Wavdeck
          </p>
          <h1 className="mt-2 text-3xl font-bold tracking-tight text-[var(--nox-text-primary)]">
            Your music, truly offline.
          </h1>
          <p className="mt-2.5 max-w-md text-sm leading-relaxed text-[var(--nox-text-secondary)]">
            A private local-first audio player with 5 bespoke visual decks, workout intervals, synced `.lrc` lyrics, and zero tracking. Audio files stay strictly on this device.
          </p>

          <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-[var(--nox-border)] bg-[var(--nox-surface)] px-3.5 py-1.5 text-xs text-[var(--nox-text-secondary)] tabular-nums">
            <span className="h-2 w-2 rounded-full bg-[var(--nox-accent)]" />
            {personalTracks.length} personal · {demoTracks.length} demo ready offline
          </div>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={isImporting}
              onClick={() => {
                markOnboardingCompleted();
                onLoadTestTracks();
              }}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-full bg-[var(--nox-accent)] px-6 text-sm font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)] transition-colors"
            >
              <Disc3 size={17} />
              Explore Demo Library
            </button>
            <button
              type="button"
              onClick={() => {
                markOnboardingCompleted();
                onTriggerImportFiles();
              }}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-full border border-[var(--nox-border-strong)] bg-[var(--nox-surface)] px-6 text-sm font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)] transition-colors"
            >
              <Upload size={17} />
              Import Your Music
            </button>
          </div>
          <p className="mt-4 max-w-sm text-[11px] text-[var(--nox-text-muted)]">
            Demo tracks are 4 original Wavdeck compositions released under CC0-1.0, kept isolated from your Replay stats, and removable in one tap from Settings.
          </p>
        </div>
      );
    }

    return (
      <div className="mx-auto flex max-w-xl flex-col items-center justify-center px-6 py-20 text-center">
        <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-[var(--nox-border)] bg-[var(--nox-surface)]">
          <WavdeckLogo size={38} />
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--nox-text-primary)]">
          Library empty
        </h1>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-[var(--nox-text-secondary)]">
          0 tracks ready offline. Import MP3, M4A, WAV, or FLAC files anytime, or try the isolated CC0 demo pack.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onTriggerImportFiles}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--nox-accent)] px-6 text-sm font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)] transition-colors"
          >
            <Upload size={17} />
            Import Your Music
          </button>
          <button
            type="button"
            disabled={isImporting}
            onClick={onLoadTestTracks}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[var(--nox-surface-tile)] px-5 text-sm font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)] transition-colors"
          >
            <Disc3 size={16} className="text-[var(--nox-accent)]" />
            Explore Demo Library
          </button>
        </div>
      </div>
    );
  }

  /* ========================================================================
   * SKIN A: SPOTIFY 1:1
   * ====================================================================== */
  if (theme === 'spotify') {
    return (
      <div
        className="min-h-full pb-10"
        style={{
          backgroundImage: `linear-gradient(180deg, rgba(${palette.rgb}, 0.42) 0%, #121212 310px)`,
        }}
      >
        {/* Sticky top header with avatar/settings + filter pills */}
        <div className="safe-top-scrim sticky top-0 z-20 px-4 pt-3 pb-3">
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--nox-surface-tile)] text-white hover:bg-[var(--nox-surface-hover)]"
              aria-label="Open Settings"
              title="Settings"
            >
              <WavdeckLogo size={16} animated={isPlaying} />
            </button>
            {([
              ['all', 'All'],
              ['music', 'Music'],
              ['playlists', 'Playlists'],
              ['stations', 'Stations'],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`h-8 shrink-0 rounded-full px-3.5 text-xs font-medium transition-colors ${
                  filter === key
                    ? 'bg-[#1DB954] text-black font-semibold'
                    : 'bg-white/10 text-white hover:bg-white/18'
                }`}
              >
                {label}
              </button>
            ))}
            {onOpenGym && (
              <button
                type="button"
                onClick={onOpenGym}
                className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/18"
                aria-label="Gym / Cycling Mode"
                title="Gym / Cycling Mode"
              >
                <Flame size={14} />
              </button>
            )}
            {onOpenStandBy && (
              <button
                type="button"
                onClick={onOpenStandBy}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/18"
                aria-label="Desk StandBy Clock"
                title="Desk StandBy Clock"
              >
                <Clock size={14} />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenStats}
              aria-label="Offline Replay"
              className={`${onOpenGym ? '' : 'ml-auto '}flex h-8 shrink-0 items-center gap-1 rounded-full bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/18`}
            >
              <BarChart3 size={13} />
              <span className="hidden sm:inline">Replay</span>
            </button>
          </div>
        </div>

        <div className="space-y-7 px-4 pt-1">
          {/* 1-tap Play / Smart Shuffle Play */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handlePrimaryPlay}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#1DB954] px-5 text-sm font-bold text-black transition-transform hover:brightness-105 active:scale-[0.98]"
            >
              {player.shuffleEnabled ? (
                <>
                  <Shuffle size={16} />
                  Shuffle Play
                </>
              ) : (
                <>
                  <Play size={16} className="fill-current" />
                  Play
                </>
              )}
            </button>
            {player.shuffleEnabled ? (
              <button
                type="button"
                onClick={() => engine.toggleShuffle()}
                aria-pressed="true"
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[#1DB954]/50 bg-[#1DB954]/15 px-4 text-xs font-semibold text-[#1DB954] transition-colors hover:bg-[#1DB954]/25"
              >
                <Shuffle size={14} />
                Shuffle On
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSmartShufflePlay}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-white/10 px-4 text-xs font-semibold text-white transition-colors hover:bg-white/18"
              >
                <Shuffle size={14} />
                Shuffle Play
              </button>
            )}
          </div>

          {/* 2x3 Compact Horizontal Quick-Pick Tile Grid */}
          {(filter === 'all' || filter === 'music') && quickPickItems.length > 0 && (
            <section aria-label="Quick picks">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {quickPickItems.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={item.onClick}
                    className="group flex h-14 items-center gap-2.5 overflow-hidden rounded-[6px] bg-[#282828]/90 pr-2.5 text-left transition-colors hover:bg-[#333333]"
                  >
                    {item.key === 'qp-liked' && !item.artworkId ? (
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center bg-gradient-to-br from-indigo-600 to-fuchsia-400">
                        <Heart size={20} className="fill-white text-white" />
                      </div>
                    ) : (
                      <ArtworkImage
                        artworkId={item.artworkId}
                        alt={item.title}
                        sizeClass="w-14 h-14"
                        roundedClass="rounded-none border-0"
                        iconSize={20}
                      />
                    )}
                    <span className="line-clamp-2 flex-1 text-[12px] font-bold leading-tight text-white">
                      {item.title}
                    </span>
                    {item.active && (
                      <EqualizerBars playing={isPlaying} size="sm" className="shrink-0" />
                    )}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Jump back in */}
          {(filter === 'all' || filter === 'music') && recentlyPlayed.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-bold tracking-tight text-white">
                Jump back in
              </h2>
              <div className="flex gap-3.5 overflow-x-auto pb-1 no-scrollbar">
                {recentlyPlayed.map((t, idx) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      void engine.playQueue(
                        recentlyPlayed.map((x) => x.id),
                        idx,
                        { type: 'recent', label: 'Jump back in' },
                      )
                    }
                    className="group w-[144px] shrink-0 text-left"
                  >
                    <ArtworkImage
                      artworkId={t.hasArtwork ? t.artworkId : null}
                      alt={t.album}
                      sizeClass="w-[144px] h-[144px]"
                      roundedClass="rounded-md border-0 shadow-lg"
                      iconSize={36}
                    />
                    <p className="mt-2 truncate text-[13px] font-semibold text-white group-hover:text-[#1DB954]">
                      {t.title}
                    </p>
                    <p className="truncate text-xs text-[#b3b3b3]">{t.artist}</p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Recently added */}
          {(filter === 'all' || filter === 'music') && (
            <section>
              <h2 className="mb-3 text-lg font-bold tracking-tight text-white">
                Recently added
              </h2>
              <div className="flex gap-3.5 overflow-x-auto pb-1 no-scrollbar">
                {recentlyAdded.map((t, idx) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      void engine.playQueue(
                        recentlyAdded.map((x) => x.id),
                        idx,
                        { type: 'recent', label: 'Recently added' },
                      )
                    }
                    className="group w-[144px] shrink-0 text-left"
                  >
                    <ArtworkImage
                      artworkId={t.hasArtwork ? t.artworkId : null}
                      alt={t.album}
                      sizeClass="w-[144px] h-[144px]"
                      roundedClass="rounded-md border-0 shadow-lg"
                      iconSize={36}
                    />
                    <p className="mt-2 truncate text-[13px] font-semibold text-white group-hover:text-[#1DB954]">
                      {t.title}
                    </p>
                    <p className="truncate text-xs text-[#b3b3b3]">{t.artist}</p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Playlists (smart playlists + custom + Create your first playlist CTA so filter is never blank) */}
          {(filter === 'all' || filter === 'playlists') && (
            <section>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold tracking-tight text-white">
                  Your playlists
                </h2>
                {playlists.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigate('playlists')}
                    className="text-xs font-semibold text-[#b3b3b3] hover:text-white"
                  >
                    See all
                  </button>
                )}
              </div>

              <div className="flex gap-3.5 overflow-x-auto pb-1 no-scrollbar">
                {/* Create your first playlist CTA card when user has no custom playlists */}
                {playlists.length === 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigate('playlists')}
                    className="group flex w-[144px] shrink-0 flex-col text-left transition-transform active:scale-[0.98]"
                  >
                    <div className="flex h-[144px] w-[144px] flex-col items-center justify-center gap-2 rounded-md bg-[#242424] text-white/90 group-hover:bg-[#2e2e2e] transition-colors">
                      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#1DB954] text-black shadow-md">
                        <Plus size={22} strokeWidth={2.5} />
                      </div>
                      <span className="px-3 text-center text-xs font-semibold text-white">
                        Create playlist
                      </span>
                    </div>
                    <p className="mt-2 truncate text-[13px] font-semibold text-white group-hover:text-[#1DB954]">
                      Create your first playlist
                    </p>
                    <p className="truncate text-xs text-[#b3b3b3]">
                      Organize offline songs
                    </p>
                  </button>
                )}

                {/* Custom user playlists */}
                {playlists.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpenPlaylist(p.id)}
                    className="group w-[144px] shrink-0 text-left transition-transform active:scale-[0.98]"
                  >
                    <ArtworkImage
                      artworkId={p.coverArtworkId}
                      alt={p.name}
                      sizeClass="w-[144px] h-[144px]"
                      roundedClass="rounded-md border-0 shadow-lg"
                      iconSize={36}
                    />
                    <p className="mt-2 truncate text-[13px] font-semibold text-white group-hover:text-[#1DB954]">
                      {p.name}
                    </p>
                    <p className="truncate text-xs text-[#b3b3b3]">
                      {pluralize(p.trackCount, 'track')}
                    </p>
                  </button>
                ))}

                {/* Smart local collections shown in Playlists filter so it feels rich immediately */}
                {filter === 'playlists' && (
                  <>
                    {favorites.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          void engine.playQueue(
                            favorites.map((t) => t.id),
                            0,
                            { type: 'favorites', label: 'Liked Songs' },
                          )
                        }
                        className="group w-[144px] shrink-0 text-left transition-transform active:scale-[0.98]"
                      >
                        <div className="flex h-[144px] w-[144px] items-center justify-center rounded-md bg-gradient-to-br from-indigo-600 to-fuchsia-400 shadow-lg">
                          <Heart size={42} className="fill-white text-white" />
                        </div>
                        <p className="mt-2 truncate text-[13px] font-semibold text-white group-hover:text-[#1DB954]">
                          Liked Songs
                        </p>
                        <p className="truncate text-xs text-[#b3b3b3]">
                          Smart · {pluralize(favorites.length, 'track')}
                        </p>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        void engine.playQueue(
                          recentlyAdded.map((t) => t.id),
                          0,
                          { type: 'recent', label: 'Recently Added' },
                        )
                      }
                      className="group w-[144px] shrink-0 text-left transition-transform active:scale-[0.98]"
                    >
                      <div className="flex h-[144px] w-[144px] flex-col justify-between rounded-md bg-gradient-to-br from-[#1DB954]/80 to-[#191414] p-3 shadow-lg">
                        <Disc3 size={24} className="text-white/90" />
                        <span className="text-sm font-bold text-white">Recently Added</span>
                      </div>
                      <p className="mt-2 truncate text-[13px] font-semibold text-white group-hover:text-[#1DB954]">
                        Recently Added
                      </p>
                      <p className="truncate text-xs text-[#b3b3b3]">
                        Smart · {pluralize(recentlyAdded.length, 'track')}
                      </p>
                    </button>

                    {heavyRotation.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          void engine.playQueue(
                            heavyRotation.map((t) => t.id),
                            0,
                            { type: 'recent', label: 'Heavy Rotation' },
                          )
                        }
                        className="group w-[144px] shrink-0 text-left transition-transform active:scale-[0.98]"
                      >
                        <div className="flex h-[144px] w-[144px] flex-col justify-between rounded-md bg-gradient-to-br from-amber-500/80 to-[#191414] p-3 shadow-lg">
                          <BarChart3 size={24} className="text-white/90" />
                          <span className="text-sm font-bold text-white">Heavy Rotation</span>
                        </div>
                        <p className="mt-2 truncate text-[13px] font-semibold text-white group-hover:text-[#1DB954]">
                          Heavy Rotation
                        </p>
                        <p className="truncate text-xs text-[#b3b3b3]">
                          Smart · {pluralize(heavyRotation.length, 'track')}
                        </p>
                      </button>
                    )}
                  </>
                )}
              </div>

              {filter === 'playlists' && playlists.length === 0 && (
                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#1a1a1a] p-4">
                  <div>
                    <p className="text-sm font-bold text-white">
                      Build your own offline mix
                    </p>
                    <p className="mt-0.5 text-xs text-[#b3b3b3]">
                      Custom playlists stay strictly on this device without duplicating audio files.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('playlists')}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-white px-4 text-xs font-bold text-black hover:bg-zinc-200 transition-colors"
                  >
                    <Plus size={14} strokeWidth={2.5} />
                    New Playlist
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Made for you / Offline FM + Live Internet Radio entry */}
          {(filter === 'all' || filter === 'stations') && (stations.length > 0 || onOpenRadio) && (
            <section>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-lg font-bold tracking-tight text-white">
                  Made for you · Offline FM
                </h2>
                {onOpenRadio && (
                  <button
                    type="button"
                    onClick={onOpenRadio}
                    className="inline-flex items-center gap-1.5 rounded-full bg-red-500/20 px-3 py-1 text-[11px] font-semibold text-red-400 hover:bg-red-500/30"
                  >
                    <Radio size={12} />
                    LIVE · Radio
                  </button>
                )}
              </div>
              <div className="flex gap-3.5 overflow-x-auto pb-1 no-scrollbar">
                {stations.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() =>
                      void engine.playQueue(st.trackIds, 0, {
                        type: 'station',
                        id: st.id,
                        label: st.title,
                      })
                    }
                    className="group w-[144px] shrink-0 text-left"
                  >
                    <div
                      className="relative flex h-[144px] w-[144px] flex-col justify-between overflow-hidden rounded-md p-3 shadow-lg"
                      style={{
                        background: `linear-gradient(145deg, ${st.accentHex}cc 0%, #161616 100%)`,
                      }}
                    >
                      <Radio size={20} className="text-white/90" />
                      <p className="text-sm font-bold leading-snug text-white">
                        {st.title}
                      </p>
                    </div>
                    <p className="mt-2 truncate text-xs text-[#b3b3b3]">{st.subtitle}</p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Your artists (circular avatars) */}
          {(filter === 'all' || filter === 'music') && artists.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-bold tracking-tight text-white">
                Your artists
              </h2>
              <div className="flex gap-4 overflow-x-auto pb-1 no-scrollbar">
                {artists.map((a) => (
                  <button
                    key={a.name}
                    type="button"
                    onClick={() => onGoToArtist(a.name)}
                    className="group w-[124px] shrink-0 text-center"
                  >
                    <ArtworkImage
                      artworkId={a.artworkId}
                      alt={a.name}
                      sizeClass="w-[124px] h-[124px]"
                      roundedClass="rounded-full border-0 shadow-lg"
                      iconSize={34}
                    />
                    <p className="mt-2 truncate text-[13px] font-semibold text-white group-hover:text-[#1DB954]">
                      {a.name}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    );
  }

  /* ========================================================================
   * SKIN B: APPLE MUSIC 1:1 (iOS 26 Liquid Glass Editorial)
   * ====================================================================== */
  if (theme === 'apple') {
    return (
      <div className="min-h-full pb-12">
        <div className="safe-top-scrim sticky top-0 z-20 flex items-center justify-between px-5 pb-3 pt-3">
          <h1 className="text-[30px] font-bold tracking-tight text-white">Home</h1>
          <div className="flex items-center gap-2">
            {onOpenGym && (
              <button
                type="button"
                onClick={onOpenGym}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/90 hover:bg-white/20"
                aria-label="Gym / Cycling Mode"
              >
                <Flame size={16} />
              </button>
            )}
            {onOpenStandBy && (
              <button
                type="button"
                onClick={onOpenStandBy}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/90 hover:bg-white/20"
                aria-label="Desk StandBy Clock"
              >
                <Clock size={16} />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenStats}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/90 hover:bg-white/20"
              aria-label="Offline Replay"
            >
              <BarChart3 size={16} />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/90 hover:bg-white/20"
              aria-label="Settings"
            >
              <Settings size={16} />
            </button>
          </div>
        </div>

        <div className="space-y-9 px-5 pt-2">
          {/* 1-tap Play / Smart Shuffle Play */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handlePrimaryPlay}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[var(--nox-accent)] px-5 text-sm font-semibold text-[var(--nox-text-on-accent)] transition-transform hover:bg-[var(--nox-accent-hover)] active:scale-[0.98]"
            >
              {player.shuffleEnabled ? (
                <>
                  <Shuffle size={16} />
                  Shuffle Play
                </>
              ) : (
                <>
                  <Play size={16} className="fill-current" />
                  Play
                </>
              )}
            </button>
            {player.shuffleEnabled ? (
              <button
                type="button"
                onClick={() => engine.toggleShuffle()}
                aria-pressed="true"
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)] px-4 text-xs font-semibold text-[var(--nox-accent)] transition-colors hover:bg-white/15"
              >
                <Shuffle size={14} />
                Shuffle On
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSmartShufflePlay}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-white/10 px-4 text-xs font-semibold text-white transition-colors hover:bg-white/18"
              >
                <Shuffle size={14} />
                Shuffle Play
              </button>
            )}
          </div>

          {/* Top Picks — large borderless editorial cards */}
          <section>
            <div className="mb-3.5 flex items-center justify-between gap-2">
              <h2 className="text-xl font-bold tracking-tight text-white">
                Top Picks
              </h2>
              {onOpenRadio && (
                <button
                  type="button"
                  onClick={onOpenRadio}
                  className="inline-flex items-center gap-1.5 rounded-full bg-red-500/20 px-3 py-1 text-[11px] font-semibold text-red-400 hover:bg-red-500/30"
                >
                  <Radio size={12} />
                  LIVE · Radio
                </button>
              )}
            </div>
            <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
              {stations.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() =>
                    void engine.playQueue(st.trackIds, 0, {
                      type: 'station',
                      id: st.id,
                      label: st.title,
                    })
                  }
                  className="w-[230px] shrink-0 text-left transition-transform active:scale-[0.98]"
                >
                  <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-white/55">
                    Offline Station
                  </p>
                  <p className="truncate text-sm font-medium text-white">
                    {st.title}
                  </p>
                  <div
                    className="nox-apple-art-shadow mt-2 flex h-[230px] w-[230px] flex-col justify-end overflow-hidden rounded-[18px] p-4"
                    style={{
                      background: `linear-gradient(155deg, ${st.accentHex}cc 0%, #111520 100%)`,
                    }}
                  >
                    <Radio size={24} className="mb-auto text-white/85" />
                    <p className="text-lg font-bold text-white">{st.title}</p>
                    <p className="text-xs text-white/75">{st.subtitle}</p>
                  </div>
                </button>
              ))}
            </div>
          </section>

          {/* Recently Added */}
          <section>
            <h2 className="mb-3.5 text-xl font-bold tracking-tight text-white">
              Recently Added
            </h2>
            <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
              {recentlyAdded.map((t, idx) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() =>
                    void engine.playQueue(
                      recentlyAdded.map((x) => x.id),
                      idx,
                      { type: 'recent', label: 'Recently Added' },
                    )
                  }
                  className="w-[162px] shrink-0 text-left transition-transform active:scale-[0.98]"
                >
                  <ArtworkImage
                    artworkId={t.hasArtwork ? t.artworkId : null}
                    alt={t.album}
                    sizeClass="w-[162px] h-[162px]"
                    roundedClass="rounded-[14px] border-0 nox-apple-art-shadow"
                    iconSize={40}
                  />
                  <p className="mt-2.5 truncate text-[13px] font-semibold text-white">
                    {t.title}
                  </p>
                  <p className="truncate text-xs text-white/60">{t.artist}</p>
                </button>
              ))}
            </div>
          </section>

          {/* Offline Replay / Heavy Rotation */}
          {(heavyRotation.length > 0 || recentlyPlayed.length > 0) && (
            <section>
              <div className="mb-3.5 flex items-center justify-between">
                <h2 className="text-xl font-bold tracking-tight text-white">
                  Offline Replay
                </h2>
                <button
                  type="button"
                  onClick={onOpenStats}
                  className="text-xs font-semibold text-[var(--nox-accent)]"
                >
                  Stats
                </button>
              </div>
              <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
                {(heavyRotation.length > 0 ? heavyRotation : recentlyPlayed).map((t, idx, arr) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      void engine.playQueue(
                        arr.map((x) => x.id),
                        idx,
                        { type: 'recent', label: 'Offline Replay' },
                      )
                    }
                    className="w-[152px] shrink-0 text-left"
                  >
                    <ArtworkImage
                      artworkId={t.hasArtwork ? t.artworkId : null}
                      alt={t.album}
                      sizeClass="w-[152px] h-[152px]"
                      roundedClass="rounded-[14px] border-0 nox-apple-art-shadow"
                      iconSize={36}
                    />
                    <p className="mt-2 truncate text-[13px] font-semibold text-white">
                      {t.title}
                    </p>
                    <p className="truncate text-xs text-white/60">{t.artist}</p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Artists */}
          {artists.length > 0 && (
            <section>
              <h2 className="mb-3.5 text-xl font-bold tracking-tight text-white">
                Artists
              </h2>
              <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
                {artists.map((a) => (
                  <button
                    key={a.name}
                    type="button"
                    onClick={() => onGoToArtist(a.name)}
                    className="w-[120px] shrink-0 text-center"
                  >
                    <ArtworkImage
                      artworkId={a.artworkId}
                      alt={a.name}
                      sizeClass="w-[120px] h-[120px]"
                      roundedClass="rounded-full border-0 nox-apple-art-shadow"
                      iconSize={32}
                    />
                    <p className="mt-2 truncate text-xs font-semibold text-white">
                      {a.name}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    );
  }

  /* ========================================================================
   * SKIN C: ANALOG VINYL DECK (Warm Matte Charcoal + Brushed Brass)
   * ====================================================================== */
  if (theme === 'vinyl') {
    return (
      <div
        className="min-h-full bg-[#11100f] pb-12"
        style={{
          backgroundImage: `radial-gradient(circle at 20% 0%, rgba(229, 169, 82, 0.12) 0%, transparent 48%)`,
        }}
      >
        <div className="safe-top-scrim sticky top-0 z-20 flex items-center justify-between border-b border-[var(--nox-border-subtle)] px-5 py-3.5">
          <div>
            <p className="nox-meta-mono text-[10px] uppercase tracking-[0.18em] text-[#b9ad9b]">
              {getGreeting()} · Side A
            </p>
            <h1 className="nox-editorial-serif text-[28px] leading-tight text-[#f6f1e9]">
              Wavdeck
            </h1>
          </div>
          <div className="flex items-center gap-2">
            {onOpenGym && (
              <button
                type="button"
                onClick={onOpenGym}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--nox-border)] bg-[#1c1a17] text-[#e5a952] hover:bg-[#292520] transition-colors"
                aria-label="Gym / Cycling Mode"
              >
                <Flame size={15} />
              </button>
            )}
            {onOpenStandBy && (
              <button
                type="button"
                onClick={onOpenStandBy}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--nox-border)] bg-[#1c1a17] text-[#f6f1e9] hover:bg-[#292520] transition-colors"
                aria-label="Desk StandBy Clock"
              >
                <Clock size={15} />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenStats}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--nox-border)] bg-[#1c1a17] text-[#e5a952] hover:bg-[#292520] transition-colors"
              aria-label="Replay stats"
            >
              <BarChart3 size={16} />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--nox-border)] bg-[#1c1a17] text-[#f6f1e9] hover:bg-[#292520] transition-colors"
              aria-label="Settings"
            >
              <Settings size={16} />
            </button>
          </div>
        </div>

        <div className="space-y-8 px-5 pt-4">
          {/* 1-tap Play / Smart Shuffle Play */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handlePrimaryPlay}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#e5a952] px-5 text-sm font-semibold text-[#141210] transition-transform hover:bg-[#f0ba69] active:scale-[0.98]"
            >
              {player.shuffleEnabled ? (
                <>
                  <Shuffle size={15} />
                  Shuffle Play
                </>
              ) : (
                <>
                  <Play size={15} className="fill-current" />
                  Play Deck
                </>
              )}
            </button>
            {player.shuffleEnabled ? (
              <button
                type="button"
                onClick={() => engine.toggleShuffle()}
                aria-pressed="true"
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[#e5a952]/50 bg-[#e5a952]/15 px-4 text-xs font-semibold text-[#e5a952] transition-colors"
              >
                <Shuffle size={14} />
                Shuffle On
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSmartShufflePlay}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-[var(--nox-border-strong)] bg-[#1c1a17] px-4 text-xs font-semibold text-[#f6f1e9] hover:bg-[#292520] transition-colors"
              >
                <Shuffle size={14} className="text-[#e5a952]" />
                Shuffle Play
              </button>
            )}
          </div>

          {/* Currently Spinning Platter Card */}
          {player.currentTrack && (
            <div className="flex items-center gap-4 rounded-2xl border border-[var(--nox-border)] bg-[#1c1a17] p-4 shadow-xl">
              <div className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[#0d0c0b] ring-1 ring-[#e5a952]/30">
                <div
                  className={`nox-vinyl-mini-spin ${isPlaying ? 'is-spinning' : ''} flex h-full w-full items-center justify-center rounded-full`}
                  style={{
                    background:
                      'repeating-radial-gradient(circle at center, #151412 0px, #151412 2px, #211f1b 3px, #11100f 4px)',
                  }}
                >
                  <ArtworkImage
                    artworkId={player.currentTrack.hasArtwork ? player.currentTrack.artworkId : null}
                    alt={player.currentTrack.album}
                    sizeClass="w-8 h-8"
                    roundedClass="rounded-full border border-[#e5a952]/40"
                    iconSize={12}
                  />
                </div>
                <span className="pointer-events-none absolute h-2 w-2 rounded-full bg-[#11100f] ring-1 ring-[#e5a952]/50" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="nox-meta-mono text-[10px] uppercase tracking-[0.14em] text-[#e5a952]">
                  {isPlaying ? 'Now Spinning' : 'Cued on Deck'}
                </p>
                <p className="nox-editorial-serif truncate text-lg text-[#f6f1e9]">
                  {player.currentTrack.title}
                </p>
                <p className="nox-meta-mono truncate text-[11px] uppercase text-[#b9ad9b]">
                  {player.currentTrack.artist} · {player.currentTrack.format}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void engine.togglePlayPause()}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#e5a952] text-[#141210] active:scale-95 transition-transform"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={18} className="fill-current" /> : <Play size={18} className="fill-current ml-0.5" />}
              </button>
            </div>
          )}

          {/* Crate carousel */}
          <section>
            <h2 className="nox-editorial-serif mb-3.5 text-2xl text-[#f6f1e9]">
              In the Crate
            </h2>
            <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
              {recentlyAdded.map((t, idx) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() =>
                    void engine.playQueue(
                      recentlyAdded.map((x) => x.id),
                      idx,
                      { type: 'recent', label: 'In the Crate' },
                    )
                  }
                  className="group w-[154px] shrink-0 text-left transition-transform active:scale-[0.98]"
                >
                  <div className="relative overflow-hidden rounded-xl border border-[var(--nox-border)] bg-[#1c1a17] p-1 shadow-lg">
                    <ArtworkImage
                      artworkId={t.hasArtwork ? t.artworkId : null}
                      alt={t.album}
                      sizeClass="w-full aspect-square"
                      roundedClass="rounded-lg border-0"
                      iconSize={36}
                    />
                  </div>
                  <p className="nox-editorial-serif mt-2.5 truncate text-base text-[#f6f1e9] group-hover:text-[#e5a952] transition-colors">
                    {t.title}
                  </p>
                  <p className="nox-meta-mono truncate text-[10px] uppercase text-[#b9ad9b]">
                    {t.artist} · {t.format}
                  </p>
                </button>
              ))}
            </div>
          </section>

          {/* Offline Sessions / Stations */}
          {(stations.length > 0 || onOpenRadio) && (
            <section>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="nox-editorial-serif text-2xl text-[#f6f1e9]">
                  Analog Mixes
                </h2>
                {onOpenRadio && (
                  <button
                    type="button"
                    onClick={onOpenRadio}
                    className="nox-meta-mono inline-flex items-center gap-1.5 rounded-full border border-red-500/40 bg-red-500/15 px-3 py-1 text-[10px] font-semibold uppercase text-red-400 hover:bg-red-500/25"
                  >
                    <Radio size={12} />
                    Live Radio
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {stations.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() =>
                      void engine.playQueue(st.trackIds, 0, {
                        type: 'station',
                        id: st.id,
                        label: st.title,
                      })
                    }
                    className="flex items-center justify-between rounded-xl border border-[var(--nox-border)] bg-[#1c1a17] px-3.5 py-3 text-left hover:bg-[#292520] transition-colors active:scale-[0.98]"
                  >
                    <div className="min-w-0">
                      <p className="nox-editorial-serif truncate text-sm text-[#f6f1e9]">
                        {st.title}
                      </p>
                      <p className="nox-meta-mono text-[10px] uppercase text-[#b9ad9b]">
                        {st.trackIds.length} sides
                      </p>
                    </div>
                    <Radio size={15} className="shrink-0 text-[#e5a952]" />
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    );
  }

  /* ========================================================================
   * SKIN D: HI-RES CASSETTE DECK (Anodized Gunmetal + Signal Orange)
   * ====================================================================== */
  if (theme === 'cassette') {
    return (
      <div
        className="min-h-full bg-[#141517] pb-8"
        style={{
          backgroundImage: `radial-gradient(circle at 80% 0%, rgba(255, 90, 31, 0.1) 0%, transparent 45%)`,
        }}
      >
        <div className="safe-top-scrim sticky top-0 z-20 flex items-center justify-between border-b border-white/[0.06] px-5 py-3">
          <div>
            <p className="nox-meta-mono inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.18em] text-[#ff5a1f]">
              <span className={`h-1.5 w-1.5 rounded-full ${isPlaying ? 'bg-[#ff5a1f] wayne-pulse' : 'bg-[#ff5a1f]/40'}`} />
              Hi-Res Deck · {tracks.length} Tapes
            </p>
            <h1 className="nox-meta-mono text-[22px] font-bold uppercase tracking-[0.12em] text-[#f4f2ec]">
              Wavdeck
            </h1>
          </div>
          <div className="flex items-center gap-2">
            {onOpenGym && (
              <button
                type="button"
                onClick={onOpenGym}
                className="flex h-9 w-9 items-center justify-center rounded-md bg-[#1d1f23] text-[#ff5a1f] hover:bg-[#2a2e35]"
                aria-label="Gym / Cycling Mode"
              >
                <Flame size={15} />
              </button>
            )}
            {onOpenStandBy && (
              <button
                type="button"
                onClick={onOpenStandBy}
                className="flex h-9 w-9 items-center justify-center rounded-md bg-[#1d1f23] text-[#f4f2ec] hover:bg-[#2a2e35]"
                aria-label="Desk StandBy Clock"
              >
                <Clock size={15} />
              </button>
            )}
            <button
              type="button"
              onClick={onOpenStats}
              className="flex h-9 w-9 items-center justify-center rounded-md bg-[#1d1f23] text-[#f4f2ec] hover:bg-[#2a2e35]"
              aria-label="Replay stats"
            >
              <BarChart3 size={16} />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="flex h-9 w-9 items-center justify-center rounded-md bg-[#1d1f23] text-[#f4f2ec] hover:bg-[#2a2e35]"
              aria-label="Settings"
            >
              <Settings size={16} />
            </button>
          </div>
        </div>

        <div className="space-y-7 px-5 pt-4">
          {/* Tactile industrial rectangular switches */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handlePrimaryPlay}
              className="nox-meta-mono inline-flex min-h-[40px] items-center gap-2 rounded-[6px] bg-[#ff5a1f] px-5 text-xs font-bold uppercase tracking-[0.12em] text-[#111214] hover:bg-[#ff7340]"
            >
              {player.shuffleEnabled ? (
                <>
                  <Shuffle size={14} />
                  Shuffle
                </>
              ) : (
                <>
                  <Play size={14} className="fill-current" />
                  Play
                </>
              )}
            </button>
            {player.shuffleEnabled ? (
              <button
                type="button"
                onClick={() => engine.toggleShuffle()}
                aria-pressed="true"
                className="nox-meta-mono inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] bg-[#ff5a1f]/16 px-4 text-xs font-semibold uppercase tracking-[0.1em] text-[#ff5a1f]"
              >
                <Shuffle size={13} />
                Shfl: On
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSmartShufflePlay}
                className="nox-meta-mono inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] bg-[#1d1f23] px-4 text-xs font-semibold uppercase tracking-[0.1em] text-[#f4f2ec] hover:bg-[#2a2e35]"
              >
                <Shuffle size={13} className="text-[#ff5a1f]" />
                Shuffle
              </button>
            )}
          </div>

          {/* Industrial twin-reel active tape card */}
          {player.currentTrack && (
            <div className="flex items-center gap-3.5 rounded-xl bg-[#1d1f23] p-3.5 shadow-lg">
              <div className="flex h-12 w-16 shrink-0 items-center justify-center gap-1.5 rounded-md bg-[#101215] px-1.5">
                {[0, 1].map((reel) => (
                  <span
                    key={reel}
                    className={`nox-reel-spin ${isPlaying ? 'is-spinning' : ''} flex h-5 w-5 items-center justify-center rounded-full border border-[#f4f2ec]/80 bg-[#1d1f23]`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-[#ff5a1f]" />
                  </span>
                ))}
              </div>
              <div className="min-w-0 flex-1">
                <p className="nox-meta-mono text-[9px] uppercase tracking-[0.16em] text-[#ff5a1f]">
                  {isPlaying ? 'PLAYING · SIDE A' : 'LOADED · PAUSED'}
                </p>
                <p className="truncate text-sm font-bold text-[#f4f2ec]">
                  {player.currentTrack.title}
                </p>
                <p className="nox-meta-mono truncate text-[10px] uppercase text-[#a8a69e]">
                  {player.currentTrack.artist} · {formatDuration(player.duration || player.currentTrack.duration)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void engine.togglePlayPause()}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-[#ff5a1f] text-[#111214]"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={17} className="fill-current" /> : <Play size={17} className="fill-current ml-0.5" />}
              </button>
            </div>
          )}

          {/* Tape index list (`A01`, `A02`, `A03`) */}
          <section>
            <h2 className="nox-meta-mono mb-3 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#a8a69e]">
              Track Index // Side A
            </h2>
            <div className="divide-y divide-white/[0.06] rounded-xl bg-[#1d1f23]">
              {recentlyAdded.slice(0, 8).map((t, idx) => {
                const active = t.id === player.currentTrackId;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() =>
                      void engine.playQueue(
                        recentlyAdded.map((x) => x.id),
                        idx,
                        { type: 'recent', label: 'Side A' },
                      )
                    }
                    className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-white/[0.04]"
                  >
                    <span className={`nox-meta-mono w-7 shrink-0 text-[11px] tabular-nums ${active ? 'text-[#ff5a1f] font-bold' : 'text-[#6f7072]'}`}>
                      A{String(idx + 1).padStart(2, '0')}
                    </span>
                    <ArtworkImage
                      artworkId={t.hasArtwork ? t.artworkId : null}
                      alt={t.album}
                      sizeClass="w-10 h-10"
                      roundedClass="rounded-[4px]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-sm font-semibold ${active ? 'text-[#ff5a1f]' : 'text-[#f4f2ec]'}`}>
                        {t.title}
                      </p>
                      <p className="truncate text-xs text-[#a8a69e]">{t.artist}</p>
                    </div>
                    {active ? (
                      <EqualizerBars playing={isPlaying} size="sm" />
                    ) : (
                      <span className="nox-meta-mono text-[10px] tabular-nums text-[#6f7072]">
                        {formatDuration(t.duration)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {(stations.length > 0 || onOpenRadio) && (
            <section>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="nox-meta-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#a8a69e]">
                  Mix Tapes
                </h2>
                {onOpenRadio && (
                  <button
                    type="button"
                    onClick={onOpenRadio}
                    className="nox-meta-mono inline-flex items-center gap-1.5 rounded-[5px] bg-red-500/20 px-2.5 py-1 text-[10px] font-bold uppercase text-red-400"
                  >
                    <Radio size={11} />
                    Live Radio
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {stations.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() =>
                      void engine.playQueue(st.trackIds, 0, {
                        type: 'station',
                        id: st.id,
                        label: st.title,
                      })
                    }
                    className="flex flex-col justify-between rounded-xl bg-[#1d1f23] p-3 text-left hover:bg-[#2a2e35]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="h-1.5 w-6 rounded-full bg-[#ff5a1f]" />
                      <Radio size={13} className="text-[#a8a69e]" />
                    </div>
                    <p className="mt-3 truncate text-xs font-bold text-[#f4f2ec]">{st.title}</p>
                    <p className="nox-meta-mono text-[10px] text-[#6f7072] tabular-nums">
                      {st.trackIds.length} TRK
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    );
  }

  /* ========================================================================
   * SKIN E: WAYNE TACTICAL HUD (Pure OLED Carbon Grid + Reticles + Telemetry)
   * ====================================================================== */
  return (
    <div className="wayne-carbon-grid min-h-full bg-black pb-8">
      <div className="safe-top-scrim sticky top-0 z-20 flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
        <div>
          <p className="nox-meta-mono inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.2em] text-zinc-400">
            <span className={`h-1.5 w-1.5 rounded-full ${isPlaying ? 'bg-amber-400 wayne-pulse' : 'bg-white/25'}`} />
            {getGreeting()} · Offline Deck
          </p>
          <h1 className="nox-meta-mono text-xl font-semibold tracking-[0.14em] uppercase text-white">
            Wavdeck
          </h1>
        </div>
        <div className="flex items-center gap-1.5">
          {onOpenGym && (
            <button
              type="button"
              onClick={onOpenGym}
              className="flex h-9 w-9 items-center justify-center rounded-md bg-[#0b0b0d] text-zinc-300 ring-1 ring-white/10 hover:text-white"
              aria-label="Gym / Cycling Mode"
            >
              <Flame size={15} />
            </button>
          )}
          {onOpenStandBy && (
            <button
              type="button"
              onClick={onOpenStandBy}
              className="flex h-9 w-9 items-center justify-center rounded-md bg-[#0b0b0d] text-zinc-300 ring-1 ring-white/10 hover:text-white"
              aria-label="Desk StandBy Clock"
            >
              <Clock size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenStats}
            className="flex h-9 w-9 items-center justify-center rounded-md bg-[#0b0b0d] text-zinc-300 ring-1 ring-white/10 hover:text-white"
            aria-label="Replay stats"
          >
            <BarChart3 size={16} />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="flex h-9 w-9 items-center justify-center rounded-md bg-[#0b0b0d] text-zinc-300 ring-1 ring-white/10 hover:text-white"
            aria-label="Settings"
          >
            <Settings size={16} />
          </button>
        </div>
      </div>

      <div className="space-y-6 px-4 pt-4">
        {/* Telemetry ribbon */}
        <div className="nox-meta-mono flex items-center justify-between rounded-md bg-[#08080a] px-3 py-1.5 text-[10px] uppercase text-zinc-400 ring-1 ring-white/[0.08]">
          <span>SECURE LOCAL // {tracks.length} FILES</span>
          <span className={isPlaying ? 'text-sky-300' : 'text-zinc-500'}>
            {isPlaying ? 'ACTIVE' : 'STANDBY'}
          </span>
        </div>

        {/* 1-tap Play / Smart Shuffle Play */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handlePrimaryPlay}
            className="nox-meta-mono inline-flex min-h-[40px] items-center gap-2 rounded-[6px] bg-white px-4 text-xs font-semibold uppercase tracking-wider text-black hover:bg-zinc-200"
          >
            {player.shuffleEnabled ? (
              <>
                <Shuffle size={14} />
                Shuffle Play
              </>
            ) : (
              <>
                <Play size={14} className="fill-current" />
                Play
              </>
            )}
          </button>
          {player.shuffleEnabled ? (
            <button
              type="button"
              onClick={() => engine.toggleShuffle()}
              aria-pressed="true"
              className="nox-meta-mono inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] bg-white/12 px-3.5 text-xs font-medium uppercase tracking-wider text-white ring-1 ring-white/25"
            >
              <Shuffle size={13} />
              Shuffle On
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSmartShufflePlay}
              className="nox-meta-mono inline-flex min-h-[40px] items-center gap-1.5 rounded-[6px] bg-[#0b0b0d] px-3.5 text-xs font-medium uppercase tracking-wider text-zinc-200 ring-1 ring-white/12 hover:text-white"
            >
              <Shuffle size={13} />
              Shuffle Play
            </button>
          )}
        </div>

        {/* Reticle-framed Featured Continue Card */}
        {player.currentTrack && (
          <div className="wayne-reticle rounded-lg bg-[#09090b] p-3 ring-1 ring-white/[0.08]">
            <span className="wayne-reticle-bl" aria-hidden="true" />
            <span className="wayne-reticle-br" aria-hidden="true" />
            <div className="flex items-center gap-3">
              <ArtworkImage
                artworkId={player.currentTrack.hasArtwork ? player.currentTrack.artworkId : null}
                alt={player.currentTrack.album}
                sizeClass="w-12 h-12"
                roundedClass="rounded-[3px]"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-white">
                  {player.currentTrack.title}
                </p>
                <p className="nox-meta-mono truncate text-[10px] uppercase text-zinc-400">
                  {player.currentTrack.artist} · {player.currentTrack.format} · {formatDuration(player.duration || player.currentTrack.duration)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void engine.togglePlayPause()}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-white text-black"
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={17} className="fill-current" /> : <Play size={17} className="fill-current ml-0.5" />}
              </button>
            </div>
          </div>
        )}

        {/* Stealth Offline Channels */}
        {(stations.length > 0 || onOpenRadio) && (
          <section>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h2 className="nox-meta-mono text-[11px] uppercase tracking-[0.16em] text-zinc-500">
                Offline Channels
              </h2>
              {onOpenRadio && (
                <button
                  type="button"
                  onClick={onOpenRadio}
                  className="nox-meta-mono inline-flex items-center gap-1 rounded-[5px] border border-red-500/35 bg-red-500/15 px-2.5 py-0.5 text-[10px] uppercase text-red-400"
                >
                  <Radio size={11} />
                  Live Radio
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {stations.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() =>
                    void engine.playQueue(st.trackIds, 0, {
                      type: 'station',
                      id: st.id,
                      label: st.title,
                    })
                  }
                  className="flex items-center justify-between rounded-lg bg-[#0b0b0d] px-3 py-2.5 text-left hover:bg-[#141418]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-white">{st.title}</p>
                    <p className="nox-meta-mono text-[10px] text-zinc-500 tabular-nums">
                      {st.trackIds.length} TRK
                    </p>
                  </div>
                  <Radio size={14} className="shrink-0 text-zinc-500" />
                </button>
              ))}
            </div>
          </section>
        )}

        {/* Razor-sharp recent tracks */}
        <section>
          <h2 className="nox-meta-mono mb-2.5 text-[11px] uppercase tracking-[0.16em] text-zinc-500">
            Recent Library
          </h2>
          <div className="divide-y divide-white/[0.06] rounded-lg bg-[#0b0b0d]">
            {recentlyAdded.slice(0, 8).map((t, idx) => {
              const active = t.id === player.currentTrackId;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() =>
                    void engine.playQueue(
                      recentlyAdded.map((x) => x.id),
                      idx,
                      { type: 'recent', label: 'Recent Library' },
                    )
                  }
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-white/[0.04]"
                >
                  <ArtworkImage
                    artworkId={t.hasArtwork ? t.artworkId : null}
                    alt={t.album}
                    sizeClass="w-10 h-10"
                    roundedClass="rounded-[3px]"
                  />
                  <div className="min-w-0 flex-1">
                    <p className={`truncate text-sm font-medium ${active ? 'text-white' : 'text-zinc-200'}`}>
                      {t.title}
                    </p>
                    <p className="truncate text-xs text-zinc-500">{t.artist}</p>
                  </div>
                  {active ? (
                    <EqualizerBars playing={isPlaying} size="sm" />
                  ) : (
                    <span className="nox-meta-mono text-[10px] uppercase text-zinc-500 tabular-nums">
                      {t.format} · {formatDuration(t.duration)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}

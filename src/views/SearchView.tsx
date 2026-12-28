import { useMemo, useState } from 'react';
import { Clock, Disc3, Play, Radio, Search, User, X } from 'lucide-react';
import { getAudioEngine } from '../core/audio/audioEngine';
import { buildOfflineStations, getArtistsFromTracks } from '../core/library/smartCollections';
import { toggleTrackFavorite } from '../db/tracksRepo';
import type { PlaylistSummary } from '../db/playlistsRepo';
import { usePlayerSnapshot } from '../hooks/usePlayer';
import { useTheme } from '../hooks/useTheme';
import type { Track } from '../types/domain';
import { ArtworkImage } from '../components/common/ArtworkImage';
import { TrackRow } from '../components/library/TrackRow';

const RECENT_SEARCH_KEY = 'wavdeck.recentSearches';

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

function saveRecentSearch(q: string): string[] {
  const trimmed = q.trim();
  if (!trimmed) return loadRecentSearches();
  const next = [trimmed, ...loadRecentSearches().filter((x) => x.toLowerCase() !== trimmed.toLowerCase())].slice(0, 6);
  try {
    localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

interface SearchViewProps {
  tracks: Track[];
  playlists: PlaylistSummary[];
  onOpenPlaylist: (playlistId: string) => void;
  onOpenRadio?: () => void;
  onGoToArtist: (artistName: string) => void;
  onGoToAlbum: (albumKey: string) => void;
  onAddToPlaylist: (track: Track) => void;
  onRequestDeleteTrack: (track: Track) => void;
  onNotify: (msg: string) => void;
}

export function SearchView({
  tracks,
  playlists,
  onOpenPlaylist,
  onOpenRadio,
  onGoToArtist,
  onGoToAlbum,
  onAddToPlaylist,
  onRequestDeleteTrack,
  onNotify,
}: SearchViewProps) {
  const theme = useTheme();
  const player = usePlayerSnapshot();
  const engine = getAudioEngine();
  const [query, setQuery] = useState('');
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  const stations = useMemo(() => buildOfflineStations(tracks), [tracks]);
  const allArtists = useMemo(() => getArtistsFromTracks(tracks), [tracks]);

  const trimmed = query.trim().toLowerCase();

  const matchingTracks = useMemo(() => {
    if (!trimmed) return [];
    return tracks
      .filter(
        (t) =>
          t.title.toLowerCase().includes(trimmed) ||
          t.artist.toLowerCase().includes(trimmed) ||
          t.album.toLowerCase().includes(trimmed) ||
          t.genre.toLowerCase().includes(trimmed),
      )
      .slice(0, 40);
  }, [tracks, trimmed]);

  const matchingArtists = useMemo(() => {
    if (!trimmed) return [];
    return allArtists.filter((a) => a.name.toLowerCase().includes(trimmed)).slice(0, 6);
  }, [allArtists, trimmed]);

  const matchingPlaylists = useMemo(() => {
    if (!trimmed) return [];
    return playlists.filter((p) => p.name.toLowerCase().includes(trimmed)).slice(0, 6);
  }, [playlists, trimmed]);

  const isPlaying = player.status === 'playing' || player.status === 'loading';

  const commitSearch = (q: string) => {
    setQuery(q);
    if (q.trim().length >= 2) {
      setRecentSearches(saveRecentSearch(q));
    }
  };

  return (
    <div className="mx-auto max-w-5xl px-4 pb-10 pt-2 sm:px-6">
      <div className="safe-top-scrim sticky top-0 z-20 -mx-4 px-4 pb-3 pt-2 sm:-mx-6 sm:px-6">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h1 className="nox-editorial-serif text-[28px] font-bold leading-tight tracking-tight text-[var(--nox-text-primary)]">
            Search
          </h1>
          {onOpenRadio && (
            <button
              type="button"
              onClick={onOpenRadio}
              className="inline-flex items-center gap-1.5 rounded-full bg-red-500/20 px-3 py-1.5 text-[11px] font-semibold text-red-400 hover:bg-red-500/30"
            >
              <Radio size={13} />
              LIVE · Radio
            </button>
          )}
        </div>
        <div className="relative">
          <Search
            size={17}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--nox-text-muted)]"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitSearch(query);
            }}
            placeholder="Songs, artists, albums, playlists"
            aria-label="Search offline library"
            className={`min-h-[44px] w-full pl-10 pr-10 text-sm text-[var(--nox-text-primary)] placeholder:text-[var(--nox-text-muted)] focus:outline-none ${
              theme === 'spotify'
                ? 'rounded-md bg-white/10 focus:bg-white/15'
                : theme === 'apple'
                  ? 'safari-blur-xl rounded-xl bg-white/10 border border-white/10 focus:border-white/25'
                  : 'rounded-lg bg-[var(--nox-surface)] border border-[var(--nox-border)] focus:border-[var(--nox-accent)]'
            }`}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full text-[var(--nox-text-muted)] hover:text-[var(--nox-text-primary)]"
              aria-label="Clear search"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Empty search state: recent searches + offline stations */}
      {!trimmed && (
        <div className="mt-4 space-y-6">
          {recentSearches.length > 0 && (
            <section>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
                  Recent Searches
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setRecentSearches([]);
                    try {
                      localStorage.removeItem(RECENT_SEARCH_KEY);
                    } catch {
                      // Ignore
                    }
                  }}
                  className="text-xs text-[var(--nox-text-muted)] hover:text-[var(--nox-text-primary)]"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {recentSearches.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => setQuery(term)}
                    className="inline-flex items-center gap-1.5 rounded-full bg-[var(--nox-surface-tile)] px-3 py-1.5 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                  >
                    <Clock size={12} className="text-[var(--nox-text-muted)]" />
                    {term}
                  </button>
                ))}
              </div>
            </section>
          )}

          {stations.length > 0 && (
            <section>
              <h2 className="mb-3 text-base font-bold text-[var(--nox-text-primary)]">
                Browse Offline FM
              </h2>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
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
                    className={`group relative flex h-24 flex-col justify-between overflow-hidden rounded-xl p-3 text-left transition-transform active:scale-[0.98] ${
                      theme === 'batman'
                        ? 'border border-[var(--nox-border)] bg-[var(--nox-surface)]'
                        : ''
                    }`}
                    style={
                      theme === 'batman'
                        ? undefined
                        : {
                            background: `linear-gradient(135deg, ${st.accentHex}cc 0%, #14161a 100%)`,
                          }
                    }
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-bold leading-tight text-white">
                        {st.title}
                      </p>
                      <Radio size={15} className="shrink-0 text-white/75" />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-white/75">
                      <span>{st.trackIds.length} tracks</span>
                      <Play size={13} className="fill-white text-white opacity-80 group-hover:opacity-100" />
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Results */}
      {trimmed && (
        <div className="mt-3 space-y-6">
          {matchingTracks.length === 0 &&
            matchingArtists.length === 0 &&
            matchingPlaylists.length === 0 && (
              <div className="py-16 text-center">
                <Disc3 size={34} className="mx-auto text-[var(--nox-text-muted)]" />
                <p className="mt-3 text-sm font-medium text-[var(--nox-text-primary)]">
                  No matches for &ldquo;{query}&rdquo;
                </p>
                <p className="mt-1 text-xs text-[var(--nox-text-muted)]">
                  Search runs 100% offline across your device library.
                </p>
              </div>
            )}

          {matchingArtists.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
                Artists
              </h2>
              <div className="flex gap-3 overflow-x-auto pb-1 no-scrollbar">
                {matchingArtists.map((a) => (
                  <button
                    key={a.name}
                    type="button"
                    onClick={() => {
                      setRecentSearches(saveRecentSearch(query));
                      onGoToArtist(a.name);
                    }}
                    className="flex w-24 shrink-0 flex-col items-center text-center"
                  >
                    {a.artworkId ? (
                      <ArtworkImage
                        artworkId={a.artworkId}
                        alt={a.name}
                        sizeClass="w-20 h-20"
                        roundedClass="rounded-full"
                      />
                    ) : (
                      <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[var(--nox-surface-tile)] text-[var(--nox-text-muted)]">
                        <User size={24} />
                      </div>
                    )}
                    <p className="mt-2 w-full truncate text-xs font-semibold text-[var(--nox-text-primary)]">
                      {a.name}
                    </p>
                  </button>
                ))}
              </div>
            </section>
          )}

          {matchingPlaylists.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
                Playlists
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {matchingPlaylists.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpenPlaylist(p.id)}
                    className="flex items-center gap-3 rounded-xl bg-[var(--nox-surface)] p-2.5 text-left hover:bg-[var(--nox-surface-hover)]"
                  >
                    <ArtworkImage
                      artworkId={p.coverArtworkId}
                      alt={p.name}
                      sizeClass="w-11 h-11"
                      roundedClass="rounded-lg"
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--nox-text-primary)]">
                        {p.name}
                      </p>
                      <p className="text-xs text-[var(--nox-text-muted)]">
                        Playlist · {p.trackCount} tracks
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {matchingTracks.length > 0 && (
            <section>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
                Songs
              </h2>
              <div className="space-y-0.5">
                {matchingTracks.map((track, idx) => {
                  const rowKey = `search-${track.id}-${idx}`;
                  return (
                    <div key={rowKey} className="h-[64px]">
                      <TrackRow
                        track={track}
                        index={idx}
                        rowKey={rowKey}
                        isActive={track.id === player.currentTrackId}
                        isPlaying={isPlaying}
                        menuOpen={openMenuKey === rowKey}
                        onToggleMenu={setOpenMenuKey}
                        actions={{
                          onPlay: (t) => {
                            setRecentSearches(saveRecentSearch(query));
                            const start = matchingTracks.findIndex((x) => x.id === t.id);
                            void engine.playQueue(
                              matchingTracks.map((x) => x.id),
                              Math.max(0, start),
                              { type: 'library', label: `Search: ${query}` },
                            );
                          },
                          onToggleFavorite: (t) => {
                            void toggleTrackFavorite(t.id).then((next) => {
                              if (next !== null) engine.refreshCurrentTrack({ ...t, isFavorite: next });
                            });
                          },
                          onPlayNext: (t) => {
                            engine.enqueueNext(t.id);
                            onNotify(`Queued "${t.title}" to play next`);
                          },
                          onAddToQueue: (t) => {
                            engine.enqueueEnd(t.id);
                            onNotify(`Added "${t.title}" to queue`);
                          },
                          onAddToPlaylist,
                          onGoToArtist: (t) => onGoToArtist(t.artist),
                          onGoToAlbum: (t) => onGoToAlbum(`${t.album}::${t.albumArtist || t.artist}`),
                          onDelete: onRequestDeleteTrack,
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

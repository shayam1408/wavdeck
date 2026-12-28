import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Disc3,
  FolderPlus,
  Play,
  Search,
  Shuffle,
  Upload,
  User,
  X,
} from 'lucide-react';
import { getAudioEngine } from '../core/audio/audioEngine';
import { isFolderPickerSupported } from '../core/import/fileValidation';
import {
  filterTracksByMood,
  MOOD_TAGS,
  subscribeTrackExtras,
  type MoodTag,
} from '../core/library/trackExtras';
import { toggleTrackFavorite } from '../db/tracksRepo';
import { usePlayerSnapshot } from '../hooks/usePlayer';
import type {
  LibrarySubTab,
  SortDirection,
  Track,
  TrackSortField,
} from '../types/domain';
import { pluralize } from '../utils/format';
import { ArtworkImage } from '../components/common/ArtworkImage';
import { VirtualTrackList } from '../components/library/VirtualTrackList';
import type { TrackRowActions } from '../components/library/TrackRow';

interface LibraryViewProps {
  tracks: Track[];
  committedTrackCount: number;
  initialGroup?: { type: 'album' | 'artist'; key: string } | null;
  onClearInitialGroup?: () => void;
  onTriggerImportFiles: () => void;
  onTriggerImportFolder: () => void;
  onAddToPlaylist: (track: Track) => void;
  onRequestDeleteTrack: (track: Track) => void;
  onNotify: (msg: string) => void;
}

interface GroupedCollection {
  key: string;
  title: string;
  subtitle: string;
  artworkId: string | null;
  tracks: Track[];
}

export function LibraryView({
  tracks,
  committedTrackCount,
  initialGroup,
  onClearInitialGroup,
  onTriggerImportFiles,
  onTriggerImportFolder,
  onAddToPlaylist,
  onRequestDeleteTrack,
  onNotify,
}: LibraryViewProps) {
  const player = usePlayerSnapshot();
  const engine = getAudioEngine();

  const [subTab, setSubTab] = useState<LibrarySubTab>('songs');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<TrackSortField>('title');
  const [sortOrder, setSortOrder] = useState<SortDirection>('asc');
  const [selectedMood, setSelectedMood] = useState<MoodTag | null>(null);
  const [extrasVersion, setExtrasVersion] = useState(0);
  const [selectedGroup, setSelectedGroup] = useState<{ type: 'album' | 'artist'; key: string } | null>(null);

  useEffect(() => subscribeTrackExtras(() => setExtrasVersion((v) => v + 1)), []);

  useEffect(() => {
    if (initialGroup) {
      setSubTab(initialGroup.type === 'artist' ? 'artists' : 'albums');
      setSelectedGroup(initialGroup);
      onClearInitialGroup?.();
    }
  }, [initialGroup, onClearInitialGroup]);

  const folderSupported = useMemo(() => isFolderPickerSupported(), []);

  const filteredTracks = useMemo(() => {
    void extrasVersion;
    const moodFiltered = filterTracksByMood(tracks, selectedMood);
    const q = searchQuery.trim().toLowerCase();
    const matched = q
      ? moodFiltered.filter(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            t.artist.toLowerCase().includes(q) ||
            t.album.toLowerCase().includes(q) ||
            t.albumArtist.toLowerCase().includes(q) ||
            t.genre.toLowerCase().includes(q),
        )
      : moodFiltered;

    const sorted = [...matched].sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case 'title':
          cmp = a.title.localeCompare(b.title);
          break;
        case 'artist':
          cmp = a.artist.localeCompare(b.artist) || a.title.localeCompare(b.title);
          break;
        case 'album':
          cmp =
            a.album.localeCompare(b.album) ||
            (a.trackNumber ?? 9999) - (b.trackNumber ?? 9999) ||
            a.title.localeCompare(b.title);
          break;
        case 'importedAt':
          cmp = a.importedAt - b.importedAt;
          break;
        case 'lastPlayedAt':
          cmp = (a.lastPlayedAt ?? 0) - (b.lastPlayedAt ?? 0);
          break;
        case 'playCount':
          cmp = a.playCount - b.playCount;
          break;
        case 'duration':
          cmp = a.duration - b.duration;
          break;
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });

    return sorted;
  }, [tracks, searchQuery, sortBy, sortOrder, selectedMood, extrasVersion]);

  const albums = useMemo<GroupedCollection[]>(() => {
    const map = new Map<string, Track[]>();
    for (const t of filteredTracks) {
      const key = `${t.album}::${t.albumArtist || t.artist}`;
      const list = map.get(key) ?? [];
      list.push(t);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .map(([key, list]) => {
        list.sort(
          (a, b) =>
            (a.trackNumber ?? 9999) - (b.trackNumber ?? 9999) ||
            a.title.localeCompare(b.title),
        );
        const first = list[0]!;
        const art = list.find((t) => t.hasArtwork && t.artworkId)?.artworkId ?? null;
        return {
          key,
          title: first.album,
          subtitle: `${first.albumArtist || first.artist} · ${pluralize(list.length, 'track')}`,
          artworkId: art,
          tracks: list,
        };
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [filteredTracks]);

  const artists = useMemo<GroupedCollection[]>(() => {
    const map = new Map<string, Track[]>();
    for (const t of filteredTracks) {
      const key = t.artist || 'Unknown Artist';
      const list = map.get(key) ?? [];
      list.push(t);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .map(([key, list]) => {
        list.sort((a, b) => a.album.localeCompare(b.album) || a.title.localeCompare(b.title));
        const albumCount = new Set(list.map((t) => t.album)).size;
        const art = list.find((t) => t.hasArtwork && t.artworkId)?.artworkId ?? null;
        return {
          key,
          title: key,
          subtitle: `${pluralize(albumCount, 'album')} · ${pluralize(list.length, 'track')}`,
          artworkId: art,
          tracks: list,
        };
      })
      .sort((a, b) => a.title.localeCompare(b.title));
  }, [filteredTracks]);

  const activeGroup = useMemo(() => {
    if (!selectedGroup) return null;
    return selectedGroup.type === 'album'
      ? albums.find((a) => a.key === selectedGroup.key) ?? null
      : artists.find((a) => a.key === selectedGroup.key) ?? null;
  }, [selectedGroup, albums, artists]);

  const makeTrackActions = (list: Track[], label: string): TrackRowActions => ({
    onPlay: (track) => {
      const idx = list.findIndex((t) => t.id === track.id);
      void engine.playQueue(
        list.map((t) => t.id),
        Math.max(0, idx),
        {
          type: selectedGroup?.type ?? 'library',
          label,
        },
      );
    },
    onToggleFavorite: (track) => {
      void toggleTrackFavorite(track.id).then((next) => {
        if (next !== null) {
          engine.refreshCurrentTrack({ ...track, isFavorite: next });
        }
      });
    },
    onPlayNext: (track) => {
      engine.enqueueNext(track.id);
      onNotify(`Queued "${track.title}" to play next`);
    },
    onAddToQueue: (track) => {
      engine.enqueueEnd(track.id);
      onNotify(`Added "${track.title}" to queue`);
    },
    onAddToPlaylist,
    onGoToArtist: (track) => {
      setSubTab('artists');
      setSelectedGroup({ type: 'artist', key: track.artist || 'Unknown Artist' });
    },
    onGoToAlbum: (track) => {
      setSubTab('albums');
      setSelectedGroup({
        type: 'album',
        key: `${track.album}::${track.albumArtist || track.artist}`,
      });
    },
    onDelete: onRequestDeleteTrack,
  });

  const handleShuffleList = (list: Track[], label: string) => {
    if (list.length === 0) return;
    void engine.playSmartShuffle(list, { type: selectedGroup?.type ?? 'library', label });
  };

  const handleLibraryPrimaryPlay = () => {
    if (filteredTracks.length === 0) return;
    if (player.shuffleEnabled) {
      handleShuffleList(filteredTracks, 'Library');
    } else {
      void engine.playQueue(
        filteredTracks.map((t) => t.id),
        0,
        { type: 'library', label: 'Library' },
      );
    }
  };

  const isPlaying = player.status === 'playing' || player.status === 'loading';

  // Album / Artist detail drilldown
  if (activeGroup && selectedGroup) {
    return (
      <div className="flex h-full flex-col px-4 pt-3 sm:px-6">
        <button
          type="button"
          onClick={() => setSelectedGroup(null)}
          className="mb-3 inline-flex w-fit shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface)] hover:text-[var(--nox-text-primary)]"
        >
          <ArrowLeft size={15} />
          Back to {selectedGroup.type === 'album' ? 'Albums' : 'Artists'}
        </button>

        <div className="mb-4 flex shrink-0 flex-col gap-4 sm:flex-row sm:items-end">
          <ArtworkImage
            artworkId={activeGroup.artworkId}
            alt={activeGroup.title}
            sizeClass="w-24 h-24 sm:w-28 sm:h-28"
            roundedClass={selectedGroup.type === 'artist' ? 'rounded-full' : 'rounded-2xl'}
            iconSize={36}
          />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--nox-accent)]">
              {selectedGroup.type}
            </p>
            <h1 className="truncate text-2xl font-bold text-[var(--nox-text-primary)]">
              {activeGroup.title}
            </h1>
            <p className="mt-0.5 text-xs text-[var(--nox-text-secondary)]">
              {activeGroup.subtitle}
            </p>
            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void engine.playQueue(
                    activeGroup.tracks.map((t) => t.id),
                    0,
                    { type: selectedGroup.type, label: activeGroup.title },
                  )
                }
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--nox-accent)] px-4 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
              >
                <Play size={14} className="fill-current" />
                Play
              </button>
              <button
                type="button"
                onClick={() => handleShuffleList(activeGroup.tracks, activeGroup.title)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--nox-border-strong)] bg-[var(--nox-surface)] px-3.5 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
              >
                <Shuffle size={14} />
                Shuffle
              </button>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1">
          <VirtualTrackList
            tracks={activeGroup.tracks}
            activeTrackId={player.currentTrackId}
            isPlaying={isPlaying}
            showIndex={selectedGroup.type === 'album'}
            actions={makeTrackActions(activeGroup.tracks, activeGroup.title)}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col px-4 pt-3 sm:px-6">
      {/* Header & import actions (shrink-0 prevents Apple/mobile flex compression overlap) */}
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 pt-1">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="nox-editorial-serif text-[28px] font-bold leading-tight tracking-tight text-[var(--nox-text-primary)]">
            Library
          </h1>
          <p className="text-xs leading-normal text-[var(--nox-text-secondary)] tabular-nums">
            {pluralize(committedTrackCount, 'track')} stored on device
            {searchQuery.trim() && ` · ${filteredTracks.length} matching`}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2 pt-0.5">
          {folderSupported && (
            <button
              type="button"
              onClick={onTriggerImportFolder}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--nox-border)] bg-[var(--nox-surface)] px-3 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
            >
              <FolderPlus size={15} />
              <span className="hidden sm:inline">Import Folder</span>
            </button>
          )}
          <button
            type="button"
            onClick={onTriggerImportFiles}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--nox-accent)] px-3.5 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
          >
            <Upload size={15} />
            Import Files
          </button>
        </div>
      </div>

      {/* 1-tap Play / Smart Shuffle Play */}
      {tracks.length > 0 && (
        <div className="mt-3.5 flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={filteredTracks.length === 0}
            onClick={handleLibraryPrimaryPlay}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-[var(--nox-accent)] px-5 text-xs font-semibold text-[var(--nox-text-on-accent)] transition-colors hover:bg-[var(--nox-accent-hover)] disabled:opacity-40"
          >
            {player.shuffleEnabled ? (
              <>
                <Shuffle size={15} />
                Shuffle Play
              </>
            ) : (
              <>
                <Play size={15} className="fill-current" />
                Play
              </>
            )}
          </button>
          {player.shuffleEnabled ? (
            <button
              type="button"
              onClick={() => engine.toggleShuffle()}
              aria-pressed="true"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)] px-4 text-xs font-semibold text-[var(--nox-accent)] hover:bg-[var(--nox-surface-hover)]"
            >
              <Shuffle size={14} />
              Shuffle On
            </button>
          ) : (
            <button
              type="button"
              disabled={filteredTracks.length === 0}
              onClick={() => handleShuffleList(filteredTracks, 'Library')}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[var(--nox-border-strong)] bg-[var(--nox-surface)] px-4 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)] disabled:opacity-40"
            >
              <Shuffle size={14} />
              Shuffle Play
            </button>
          )}
        </div>
      )}

      {/* Search + Sort bar */}
      <div className="mt-3.5 flex shrink-0 flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--nox-text-muted)]"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search title, artist, album, or genre…"
            aria-label="Search library"
            className="min-h-[40px] w-full rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] pl-9 pr-9 text-sm text-[var(--nox-text-primary)] placeholder:text-[var(--nox-text-muted)] focus:border-[var(--nox-accent)] focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-md text-[var(--nox-text-muted)] hover:text-[var(--nox-text-primary)]"
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as TrackSortField)}
            aria-label="Sort tracks by"
            className="h-[40px] rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] px-3 text-xs font-medium leading-[38px] text-[var(--nox-text-primary)] focus:border-[var(--nox-accent)] focus:outline-none"
          >
            <option value="title">Title</option>
            <option value="artist">Artist</option>
            <option value="album">Album</option>
            <option value="importedAt">Recently Added</option>
            <option value="lastPlayedAt">Recently Played</option>
            <option value="playCount">Most Played</option>
            <option value="duration">Duration</option>
          </select>
          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)] hover:text-[var(--nox-text-primary)]"
            aria-label={`Sort direction: ${sortOrder === 'asc' ? 'ascending' : 'descending'}`}
            title={sortOrder === 'asc' ? 'Ascending' : 'Descending'}
          >
            <ArrowUpDown size={15} />
          </button>
        </div>
      </div>

      {/* 1-Tap Mood Filter Pills + Shuffle Mood */}
      {tracks.length > 0 && (
        <div className="mt-2.5 flex shrink-0 items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          <button
            type="button"
            onClick={() => setSelectedMood(null)}
            className={`min-h-[30px] shrink-0 rounded-full px-3 text-[11px] font-medium transition-colors ${
              selectedMood === null
                ? 'bg-[var(--nox-accent)] text-[var(--nox-text-on-accent)] font-semibold'
                : 'bg-[var(--nox-surface)] text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)]'
            }`}
          >
            All Moods
          </button>
          {MOOD_TAGS.map((mood) => {
            const active = selectedMood === mood;
            return (
              <button
                key={mood}
                type="button"
                onClick={() => setSelectedMood(active ? null : mood)}
                className={`min-h-[30px] shrink-0 rounded-full px-3 text-[11px] font-medium transition-colors ${
                  active
                    ? 'bg-[var(--nox-accent)] text-[var(--nox-text-on-accent)] font-semibold'
                    : 'bg-[var(--nox-surface)] text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)]'
                }`}
              >
                {mood}
              </button>
            );
          })}
          {selectedMood && filteredTracks.length > 0 && (
            <button
              type="button"
              onClick={() => handleShuffleList(filteredTracks, `${selectedMood} Mix`)}
              className="ml-auto inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-full border border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)] px-3 text-[11px] font-semibold text-[var(--nox-accent)]"
            >
              <Shuffle size={12} />
              Shuffle {selectedMood}
            </button>
          )}
        </div>
      )}

      {/* Sub-tabs + quick shuffle */}
      <div className="mt-3 flex shrink-0 items-center justify-between gap-2 border-b border-[var(--nox-border)] pb-2.5">
        <div className="flex items-center gap-1.5" role="tablist" aria-label="Library sections">
          {([
            ['songs', 'All Songs'],
            ['albums', 'Albums'],
            ['artists', 'Artists'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={subTab === key}
              onClick={() => {
                setSubTab(key);
                setSelectedGroup(null);
              }}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-medium transition-colors ${
                subTab === key
                  ? 'bg-[var(--nox-accent-soft)] text-[var(--nox-accent)] border border-[var(--nox-accent-border)]'
                  : 'text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface)] hover:text-[var(--nox-text-primary)] border border-transparent'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {subTab === 'songs' && filteredTracks.length > 0 && (
          <button
            type="button"
            onClick={() => handleShuffleList(filteredTracks, 'Library')}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface)] hover:text-[var(--nox-accent)]"
          >
            <Shuffle size={14} />
            Shuffle
          </button>
        )}
      </div>

      {/* Content */}
      <div className="mt-2 min-h-0 flex-1">
        {subTab === 'songs' && (
          <VirtualTrackList
            tracks={filteredTracks}
            activeTrackId={player.currentTrackId}
            isPlaying={isPlaying}
            actions={makeTrackActions(filteredTracks, 'Library')}
            emptyState={
              <div className="flex h-full flex-col items-center justify-center px-6 py-12 text-center">
                <Disc3 size={36} className="text-[var(--nox-text-muted)]" />
                <p className="mt-3 text-sm font-medium text-[var(--nox-text-primary)]">
                  {tracks.length === 0 ? 'Your library is empty' : 'No matching tracks'}
                </p>
                <p className="mt-1 max-w-xs text-xs text-[var(--nox-text-secondary)]">
                  {tracks.length === 0
                    ? 'Import MP3, M4A, WAV, or FLAC files to start listening offline.'
                    : 'Try clearing your search filter.'}
                </p>
                {tracks.length === 0 && (
                  <button
                    type="button"
                    onClick={onTriggerImportFiles}
                    className="mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[var(--nox-accent)] px-4 text-xs font-semibold text-[var(--nox-text-on-accent)]"
                  >
                    <Upload size={15} />
                    Import Files
                  </button>
                )}
              </div>
            }
          />
        )}

        {subTab === 'albums' && (
          <div className="h-full overflow-y-auto pb-4 md:pb-8">
            {albums.length === 0 ? (
              <p className="py-12 text-center text-sm text-[var(--nox-text-muted)]">
                No albums found.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3 pt-1 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {albums.map((album) => (
                  <button
                    key={album.key}
                    type="button"
                    onClick={() => setSelectedGroup({ type: 'album', key: album.key })}
                    className="nox-card group p-3 text-left hover:bg-[var(--nox-surface-hover)] transition-colors"
                  >
                    <ArtworkImage
                      artworkId={album.artworkId}
                      alt={album.title}
                      sizeClass="w-full aspect-square"
                      roundedClass="rounded-lg"
                      iconSize={30}
                    />
                    <p className="mt-2.5 truncate text-sm font-medium text-[var(--nox-text-primary)] group-hover:text-[var(--nox-accent)] transition-colors">
                      {album.title}
                    </p>
                    <p className="truncate text-xs text-[var(--nox-text-secondary)]">
                      {album.subtitle}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {subTab === 'artists' && (
          <div className="h-full overflow-y-auto pb-4 md:pb-8">
            {artists.length === 0 ? (
              <p className="py-12 text-center text-sm text-[var(--nox-text-muted)]">
                No artists found.
              </p>
            ) : (
              <div className="grid gap-2 pt-1 sm:grid-cols-2 lg:grid-cols-3">
                {artists.map((artist) => (
                  <button
                    key={artist.key}
                    type="button"
                    onClick={() => setSelectedGroup({ type: 'artist', key: artist.key })}
                    className="nox-card flex items-center gap-3 p-3 text-left hover:bg-[var(--nox-surface-hover)] transition-colors"
                  >
                    {artist.artworkId ? (
                      <ArtworkImage
                        artworkId={artist.artworkId}
                        alt={artist.title}
                        sizeClass="w-12 h-12"
                        roundedClass="rounded-full"
                      />
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--nox-surface-active)] text-[var(--nox-text-muted)]">
                        <User size={20} />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-[var(--nox-text-primary)]">
                        {artist.title}
                      </p>
                      <p className="truncate text-xs text-[var(--nox-text-secondary)]">
                        {artist.subtitle}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

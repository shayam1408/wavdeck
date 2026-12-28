import { useRef, useState } from 'react';
import {
  ArrowLeft,
  ImagePlus,
  ListMusic,
  Pencil,
  Play,
  Plus,
  Shuffle,
  Trash2,
} from 'lucide-react';
import { getAudioEngine } from '../core/audio/audioEngine';
import {
  createPlaylist,
  deletePlaylist,
  removeTrackFromPlaylist,
  renamePlaylist,
  reorderPlaylistTracks,
  resetPlaylistCover,
  updatePlaylistCoverFromFile,
} from '../core/playlists/playlistManager';
import { getPlaylistTracks, type PlaylistSummary } from '../db/playlistsRepo';
import { toggleTrackFavorite } from '../db/tracksRepo';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { usePlayerSnapshot } from '../hooks/usePlayer';
import type { Track } from '../types/domain';
import { formatDuration, pluralize } from '../utils/format';
import { ArtworkImage } from '../components/common/ArtworkImage';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { TrackRow } from '../components/library/TrackRow';

interface PlaylistsViewProps {
  playlists: PlaylistSummary[];
  selectedPlaylistId: string | null;
  onSelectPlaylist: (id: string | null) => void;
  onAddToPlaylist: (track: Track) => void;
  onRequestDeleteTrack: (track: Track) => void;
  onNotify: (msg: string) => void;
}

export function PlaylistsView({
  playlists,
  selectedPlaylistId,
  onSelectPlaylist,
  onAddToPlaylist,
  onRequestDeleteTrack,
  onNotify,
}: PlaylistsViewProps) {
  const player = usePlayerSnapshot();
  const engine = getAudioEngine();
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PlaylistSummary | null>(null);
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  const activePlaylist = playlists.find((p) => p.id === selectedPlaylistId) ?? null;

  const playlistTracks = useLiveQuery(
    () => (activePlaylist ? getPlaylistTracks(activePlaylist.id) : Promise.resolve([])),
    [activePlaylist?.id],
    [],
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const created = await createPlaylist(newName);
      setNewName('');
      setCreating(false);
      onNotify(`Created playlist "${created.name}"`);
      onSelectPlaylist(created.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create playlist.');
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingId || !renameDraft.trim()) return;
    try {
      await renamePlaylist(renamingId, renameDraft);
      setRenamingId(null);
      setRenameDraft('');
      onNotify('Playlist renamed');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to rename playlist.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const name = deleteTarget.name;
    const id = deleteTarget.id;
    setDeleteTarget(null);
    await deletePlaylist(id);
    if (selectedPlaylistId === id) {
      onSelectPlaylist(null);
    }
    onNotify(`Deleted playlist "${name}"`);
  };

  const handleCoverSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activePlaylist) return;
    try {
      await updatePlaylistCoverFromFile(activePlaylist.id, file);
      onNotify('Playlist cover updated');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update cover.');
    }
  };

  const isPlaying = player.status === 'playing' || player.status === 'loading';

  // Detail view
  if (activePlaylist) {
    return (
      <div className="mx-auto flex h-full max-w-5xl flex-col px-4 pt-4 sm:px-6">
        <input
          ref={coverInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleCoverSelected}
        />

        <button
          type="button"
          onClick={() => onSelectPlaylist(null)}
          className="mb-3 inline-flex w-fit shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface)] hover:text-[var(--nox-text-primary)]"
        >
          <ArrowLeft size={15} />
          All Playlists
        </button>

        <div className="mb-5 flex shrink-0 flex-col gap-4 sm:flex-row sm:items-end">
          <div className="relative w-fit">
            <ArtworkImage
              artworkId={activePlaylist.coverArtworkId}
              alt={activePlaylist.name}
              sizeClass="w-28 h-28"
              roundedClass="rounded-2xl"
              iconSize={36}
            />
            <button
              type="button"
              onClick={() => coverInputRef.current?.click()}
              className="absolute -bottom-2 -right-2 flex h-9 w-9 items-center justify-center rounded-full border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] text-[var(--nox-text-primary)] shadow-lg hover:bg-[var(--nox-surface-hover)]"
              aria-label="Change playlist cover"
              title="Set custom cover"
            >
              <ImagePlus size={15} />
            </button>
          </div>

          <div className="min-w-0 flex-1">
            {renamingId === activePlaylist.id ? (
              <form onSubmit={handleRenameSubmit} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  autoFocus
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  className="min-h-[40px] flex-1 rounded-lg border border-[var(--nox-accent)] bg-[var(--nox-surface)] px-3 text-base font-semibold text-[var(--nox-text-primary)] focus:outline-none"
                />
                <button
                  type="submit"
                  className="min-h-[40px] rounded-lg bg-[var(--nox-accent)] px-3.5 text-xs font-semibold text-[var(--nox-text-on-accent)]"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setRenamingId(null)}
                  className="min-h-[40px] rounded-lg border border-[var(--nox-border)] px-3 text-xs text-[var(--nox-text-secondary)]"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <h1 className="truncate text-2xl font-bold text-[var(--nox-text-primary)]">
                {activePlaylist.name}
              </h1>
            )}
            <p className="mt-0.5 text-xs text-[var(--nox-text-secondary)] tabular-nums">
              {pluralize(playlistTracks.length, 'track')} available
              {activePlaylist.missingTracks && activePlaylist.missingTracks.length > 0 && (
                <span className="ml-1.5 text-[var(--nox-accent)]">
                  · {activePlaylist.missingTracks.length} missing offline
                </span>
              )}
              {' · '}
              {formatDuration(playlistTracks.reduce((sum, t) => sum + t.duration, 0))}
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={playlistTracks.length === 0}
                onClick={() =>
                  void engine.playQueue(
                    playlistTracks.map((t) => t.id),
                    0,
                    { type: 'playlist', id: activePlaylist.id, label: activePlaylist.name },
                  )
                }
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--nox-accent)] px-4 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
              >
                <Play size={14} className="fill-current" />
                Play
              </button>
              <button
                type="button"
                disabled={playlistTracks.length === 0}
                onClick={() => {
                  if (!player.shuffleEnabled) engine.toggleShuffle();
                  const start = Math.floor(Math.random() * playlistTracks.length);
                  void engine.playQueue(
                    playlistTracks.map((t) => t.id),
                    start,
                    { type: 'playlist', id: activePlaylist.id, label: activePlaylist.name },
                  );
                }}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--nox-border-strong)] bg-[var(--nox-surface)] px-3.5 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
              >
                <Shuffle size={14} />
                Shuffle
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenamingId(activePlaylist.id);
                  setRenameDraft(activePlaylist.name);
                }}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--nox-border)] bg-[var(--nox-surface)] px-3 text-xs font-medium text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)] hover:text-[var(--nox-text-primary)]"
              >
                <Pencil size={13} />
                Rename
              </button>
              {activePlaylist.coverArtworkId && (
                <button
                  type="button"
                  onClick={() => void resetPlaylistCover(activePlaylist.id)}
                  className="inline-flex min-h-[38px] items-center rounded-lg border border-[var(--nox-border)] px-3 text-xs text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)]"
                >
                  Reset Cover
                </button>
              )}
              <button
                type="button"
                onClick={() => setDeleteTarget(activePlaylist)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--nox-border)] px-3 text-xs font-medium text-[var(--nox-danger)] hover:bg-[var(--nox-danger-soft)]"
              >
                <Trash2 size={13} />
                Delete
              </button>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-4 md:pb-8">
          {playlistTracks.length === 0 &&
          (!activePlaylist.missingTracks || activePlaylist.missingTracks.length === 0) ? (
            <div className="nox-card py-12 text-center">
              <p className="text-sm font-medium text-[var(--nox-text-secondary)]">
                This playlist has no tracks yet.
              </p>
              <p className="mt-1 text-xs text-[var(--nox-text-muted)]">
                Open the Library and tap “More options → Add to Playlist…” on any song.
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              {(() => {
                // Interleave playable tracks with preserved missing-audio metadata entries
                // in original positions. Missing rows are disabled & strictly excluded from playback/shuffle.
                const missingSorted = [...(activePlaylist.missingTracks ?? [])].sort(
                  (a, b) => a.position - b.position,
                );
                const rows: Array<
                  | { kind: 'playable'; track: Track; playIdx: number; orderPos: number }
                  | { kind: 'missing'; missing: (typeof missingSorted)[number]; orderPos: number }
                > = [];

                let mPtr = 0;
                for (let idx = 0; idx < playlistTracks.length; idx++) {
                  while (mPtr < missingSorted.length && missingSorted[mPtr]!.position <= idx) {
                    const m = missingSorted[mPtr++]!;
                    rows.push({ kind: 'missing', missing: m, orderPos: m.position });
                  }
                  rows.push({
                    kind: 'playable',
                    track: playlistTracks[idx]!,
                    playIdx: idx,
                    orderPos: idx,
                  });
                }
                while (mPtr < missingSorted.length) {
                  const m = missingSorted[mPtr++]!;
                  rows.push({ kind: 'missing', missing: m, orderPos: m.position });
                }

                return rows.map((row, renderIdx) => {
                  if (row.kind === 'missing') {
                    return (
                      <div
                        key={`missing-${row.missing.originalTrackId}-${renderIdx}`}
                        aria-disabled="true"
                        className="flex h-[64px] items-center gap-3 rounded-xl border border-dashed border-[var(--nox-border)] bg-[var(--nox-surface)]/45 px-3 opacity-65"
                      >
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-black/40 text-[10px] font-mono text-[var(--nox-text-muted)]">
                          OFF
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-[var(--nox-text-secondary)]">
                            {row.missing.title}
                          </p>
                          <p className="truncate text-xs text-[var(--nox-text-muted)]">
                            {row.missing.artist} · Missing offline file
                          </p>
                        </div>
                        <span className="shrink-0 rounded-full border border-[var(--nox-border)] px-2 py-0.5 text-[10px] font-medium text-[var(--nox-text-muted)]">
                          Missing offline file
                        </span>
                      </div>
                    );
                  }

                  const { track, playIdx } = row;
                  const rowKey = `${activePlaylist.id}-${track.id}-${playIdx}`;
                  return (
                    <div key={rowKey} className="h-[64px]">
                      <TrackRow
                        track={track}
                        index={playIdx}
                        rowKey={rowKey}
                        isActive={track.id === player.currentTrackId}
                        isPlaying={isPlaying}
                        showIndex
                        menuOpen={openMenuKey === rowKey}
                        onToggleMenu={setOpenMenuKey}
                        canMoveUp={playIdx > 0}
                        canMoveDown={playIdx < playlistTracks.length - 1}
                        actions={{
                          onPlay: () =>
                            void engine.playQueue(
                              playlistTracks.map((t) => t.id),
                              playIdx,
                              {
                                type: 'playlist',
                                id: activePlaylist.id,
                                label: activePlaylist.name,
                              },
                            ),
                          onToggleFavorite: (t) => {
                            void toggleTrackFavorite(t.id).then((next) => {
                              if (next !== null) {
                                engine.refreshCurrentTrack({ ...t, isFavorite: next });
                              }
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
                          onMoveUp: () =>
                            void reorderPlaylistTracks(activePlaylist.id, playIdx, playIdx - 1),
                          onMoveDown: () =>
                            void reorderPlaylistTracks(activePlaylist.id, playIdx, playIdx + 1),
                          onRemoveFromPlaylist: () =>
                            void removeTrackFromPlaylist(activePlaylist.id, track.id).then(() =>
                              onNotify(`Removed "${track.title}" from ${activePlaylist.name}`),
                            ),
                          onDelete: onRequestDeleteTrack,
                        }}
                      />
                    </div>
                  );
                });
              })()}
            </div>
          )}
        </div>

        <ConfirmDialog
          open={deleteTarget !== null}
          title="Delete playlist?"
          message={`"${deleteTarget?.name ?? ''}" will be removed. Your audio files in the library will NOT be deleted.`}
          confirmLabel="Delete Playlist"
          destructive
          onConfirm={() => void handleConfirmDelete()}
          onCancel={() => setDeleteTarget(null)}
        />
      </div>
    );
  }

  // Playlist grid view
  return (
    <div className="mx-auto max-w-5xl px-4 py-5 pb-10 sm:px-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="nox-editorial-serif text-[28px] font-bold leading-tight tracking-tight text-[var(--nox-text-primary)]">
            Playlists
          </h1>
          <p className="mt-0.5 text-xs text-[var(--nox-text-secondary)]">
            {pluralize(playlists.length, 'playlist')} stored locally
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--nox-accent)] px-3.5 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
        >
          <Plus size={15} />
          New Playlist
        </button>
      </div>

      {creating && (
        <form onSubmit={handleCreate} className="nox-card mt-4 flex flex-col gap-2.5 p-4 sm:flex-row">
          <input
            type="text"
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Playlist name (e.g., Late Night Drive)"
            className="min-h-[42px] flex-1 rounded-lg border border-[var(--nox-border)] bg-[var(--nox-bg-base)] px-3 text-sm text-[var(--nox-text-primary)] placeholder:text-[var(--nox-text-muted)] focus:border-[var(--nox-accent)] focus:outline-none"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={!newName.trim()}
              className="min-h-[42px] rounded-lg bg-[var(--nox-accent)] px-4 text-xs font-semibold text-[var(--nox-text-on-accent)]"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => {
                setCreating(false);
                setNewName('');
              }}
              className="min-h-[42px] rounded-lg border border-[var(--nox-border)] px-3 text-xs text-[var(--nox-text-secondary)]"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {playlists.length === 0 ? (
        <div className="nox-card mt-6 flex flex-col items-center justify-center py-14 text-center">
          <ListMusic size={34} className="text-[var(--nox-text-muted)]" />
          <p className="mt-3 text-sm font-medium text-[var(--nox-text-primary)]">
            No playlists yet
          </p>
          <p className="mt-1 max-w-xs text-xs text-[var(--nox-text-secondary)]">
            Create playlists to organize your imported library. Playlists never duplicate your audio files.
          </p>
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {playlists.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelectPlaylist(p.id)}
              className="nox-card group p-3 text-left hover:bg-[var(--nox-surface-hover)] transition-colors"
            >
              <ArtworkImage
                artworkId={p.coverArtworkId}
                alt={p.name}
                sizeClass="w-full aspect-square"
                roundedClass="rounded-lg"
                iconSize={30}
              />
              <p className="mt-2.5 truncate text-sm font-semibold text-[var(--nox-text-primary)] group-hover:text-[var(--nox-accent)] transition-colors">
                {p.name}
              </p>
              <p className="text-xs text-[var(--nox-text-secondary)] tabular-nums">
                {pluralize(p.trackCount, 'track')}
                {p.missingTracks && p.missingTracks.length > 0
                  ? ` · ${p.missingTracks.length} missing`
                  : ''}
                {p.totalDuration > 0 ? ` · ${formatDuration(p.totalDuration)}` : ''}
              </p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

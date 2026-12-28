import { useState } from 'react';
import { ListPlus, Plus, X } from 'lucide-react';
import {
  addTracksToPlaylist,
  createPlaylist,
} from '../../core/playlists/playlistManager';
import { getAllPlaylistSummaries } from '../../db/playlistsRepo';
import { useLiveQuery } from '../../hooks/useLiveQuery';
import type { Track } from '../../types/domain';
import { ArtworkImage } from '../common/ArtworkImage';

interface AddToPlaylistModalProps {
  track: Track | null;
  onClose: () => void;
  onNotify: (message: string) => void;
}

export function AddToPlaylistModal({
  track,
  onClose,
  onNotify,
}: AddToPlaylistModalProps) {
  const playlists = useLiveQuery(() => getAllPlaylistSummaries(), [], []);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  if (!track) return null;

  const handleAdd = async (playlistId: string, playlistName: string) => {
    setBusy(true);
    try {
      const added = await addTracksToPlaylist(playlistId, [track.id]);
      onNotify(
        added > 0
          ? `Added "${track.title}" to ${playlistName}`
          : `"${track.title}" is already in ${playlistName}`,
      );
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add track.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAndAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      const created = await createPlaylist(newName);
      await addTracksToPlaylist(created.id, [track.id]);
      setNewName('');
      onNotify(`Created "${created.name}" and added "${track.title}"`);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create playlist.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--nox-overlay)] p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Add to Playlist"
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[var(--nox-text-primary)]">
              Add to Playlist
            </h2>
            <p className="truncate text-xs text-[var(--nox-text-secondary)]">
              {track.title} · {track.artist}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--nox-text-muted)] hover:bg-[var(--nox-surface-hover)]"
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleCreateAndAdd} className="mt-4 flex gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="New playlist name…"
            className="min-h-[40px] flex-1 rounded-lg border border-[var(--nox-border)] bg-[var(--nox-surface)] px-3 text-sm text-[var(--nox-text-primary)] placeholder:text-[var(--nox-text-muted)] focus:border-[var(--nox-accent)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !newName.trim()}
            className="flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[var(--nox-accent)] px-3 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
          >
            <Plus size={15} />
            Create
          </button>
        </form>

        <div className="mt-4 max-h-60 space-y-1 overflow-y-auto">
          {playlists.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--nox-text-muted)]">
              No playlists yet. Create one above.
            </p>
          ) : (
            playlists.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                onClick={() => void handleAdd(p.id, p.name)}
                className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-[var(--nox-surface-hover)]"
              >
                <ArtworkImage
                  artworkId={p.coverArtworkId}
                  alt={p.name}
                  sizeClass="w-10 h-10"
                  roundedClass="rounded-lg"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-[var(--nox-text-primary)]">
                    {p.name}
                  </p>
                  <p className="text-xs text-[var(--nox-text-muted)] tabular-nums">
                    {p.trackCount} {p.trackCount === 1 ? 'track' : 'tracks'}
                  </p>
                </div>
                <ListPlus size={16} className="text-[var(--nox-text-muted)]" />
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

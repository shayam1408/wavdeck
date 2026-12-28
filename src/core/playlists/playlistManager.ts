import { compressArtworkBlob } from '../import/artworkProcessor';
import { blobUrlManager } from '../media/blobUrlManager';
import { playlistArtworkKey } from '../../utils/ids';
import {
  addTracksToPlaylist,
  clearPlaylistCover,
  createPlaylist,
  deletePlaylist,
  removeTrackFromPlaylist,
  renamePlaylist,
  reorderPlaylistTracks,
  setPlaylistCover,
} from '../../db/playlistsRepo';

export {
  addTracksToPlaylist,
  createPlaylist,
  deletePlaylist,
  removeTrackFromPlaylist,
  renamePlaylist,
  reorderPlaylistTracks,
};

export async function updatePlaylistCoverFromFile(
  playlistId: string,
  file: File,
): Promise<boolean> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPEG, PNG, or WebP).');
  }
  const compressed = await compressArtworkBlob(file, 512);
  if (!compressed) {
    throw new Error('Could not process the selected cover image.');
  }
  await setPlaylistCover(playlistId, compressed);
  blobUrlManager.invalidateArtworkUrl(playlistArtworkKey(playlistId));
  return true;
}

export async function resetPlaylistCover(playlistId: string): Promise<void> {
  await clearPlaylistCover(playlistId);
  blobUrlManager.invalidateArtworkUrl(playlistArtworkKey(playlistId));
}

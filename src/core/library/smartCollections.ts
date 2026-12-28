import type { Track } from '../../types/domain';

export interface OfflineStation {
  id: string;
  title: string;
  subtitle: string;
  artworkId: string | null;
  trackIds: string[];
  accentHex: string;
}

export interface ArtistSummary {
  name: string;
  trackCount: number;
  albumCount: number;
  artworkId: string | null;
  tracks: Track[];
}

export function getArtistsFromTracks(tracks: Track[]): ArtistSummary[] {
  const map = new Map<string, Track[]>();
  for (const t of tracks) {
    const name = t.artist?.trim() || 'Unknown Artist';
    const list = map.get(name) ?? [];
    list.push(t);
    map.set(name, list);
  }
  return Array.from(map.entries())
    .map(([name, list]) => ({
      name,
      trackCount: list.length,
      albumCount: new Set(list.map((t) => t.album)).size,
      artworkId: list.find((t) => t.hasArtwork && t.artworkId)?.artworkId ?? null,
      tracks: list,
    }))
    .sort((a, b) => b.trackCount - a.trackCount || a.name.localeCompare(b.name));
}

export function buildOfflineStations(tracks: Track[]): OfflineStation[] {
  if (tracks.length === 0) return [];

  const shuffled = (list: Track[]) => {
    const arr = [...list];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i]!;
      arr[i] = arr[j]!;
      arr[j] = tmp;
    }
    return arr.map((t) => t.id);
  };

  const stations: OfflineStation[] = [
    {
      id: 'station-full-radio',
      title: 'Full Library Radio',
      subtitle: 'Offline FM · Everything on device',
      artworkId: tracks.find((t) => t.hasArtwork && t.artworkId)?.artworkId ?? null,
      trackIds: shuffled(tracks),
      accentHex: '#1DB954',
    },
    {
      id: 'station-late-night',
      title: 'Late Night Shuffle',
      subtitle: 'Offline FM · Unpredictable mix',
      artworkId: [...tracks].reverse().find((t) => t.hasArtwork && t.artworkId)?.artworkId ?? null,
      trackIds: shuffled([...tracks].sort((a, b) => b.duration - a.duration)),
      accentHex: '#4F46E5',
    },
  ];

  const liked = tracks.filter((t) => t.isFavorite === 1);
  if (liked.length > 0) {
    stations.push({
      id: 'station-liked',
      title: 'Liked Songs',
      subtitle: `${liked.length} offline favourite${liked.length === 1 ? '' : 's'}`,
      artworkId: liked.find((t) => t.hasArtwork && t.artworkId)?.artworkId ?? null,
      trackIds: liked.map((t) => t.id),
      accentHex: '#D946EF',
    });
  }

  const heavyRotation = [...tracks]
    .filter((t) => t.playCount > 0)
    .sort((a, b) => b.playCount - a.playCount)
    .slice(0, 20);
  if (heavyRotation.length > 0) {
    stations.push({
      id: 'station-heavy-rotation',
      title: 'Heavy Rotation',
      subtitle: 'Offline FM · Most played',
      artworkId: heavyRotation.find((t) => t.hasArtwork && t.artworkId)?.artworkId ?? null,
      trackIds: heavyRotation.map((t) => t.id),
      accentHex: '#D99B52',
    });
  }

  const topArtist = getArtistsFromTracks(tracks)[0];
  if (topArtist && topArtist.trackCount >= 2) {
    stations.push({
      id: `station-artist-${topArtist.name}`,
      title: `${topArtist.name} Radio`,
      subtitle: `Offline FM · ${topArtist.trackCount} tracks`,
      artworkId: topArtist.artworkId,
      trackIds: shuffled(topArtist.tracks),
      accentHex: '#0EA5E9',
    });
  }

  return stations;
}

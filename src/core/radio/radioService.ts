import { getAudioEngine } from '../audio/audioEngine';

/**
 * Live Internet Radio Service (100% separate from offline Dexie library & queue).
 * Uses free, public, CORS-enabled Radio Browser API with automatic server fallback.
 * Filters strictly for HTTPS streams (`url_resolved` starting with `https://`).
 */

export const RADIO_ENDPOINTS = [
  'https://de1.api.radio-browser.info/json/stations/search',
  'https://fi1.api.radio-browser.info/json/stations/search',
] as const;

export const RADIO_FAVORITES_KEY = 'wavdeck.radioFavorites';

export interface RadioVibe {
  id: string;
  label: string;
  tag: string;
  fallbackName?: string;
}

export const RADIO_VIBES: RadioVibe[] = [
  { id: 'lofi', label: 'Lo-Fi Study', tag: 'lofi' },
  { id: 'bollywood', label: 'Bollywood & Hindi', tag: 'bollywood', fallbackName: 'hindi' },
  { id: 'hiphop', label: 'Hip-Hop & Gym', tag: 'hiphop' },
  { id: 'synthwave', label: 'Synthwave / Drive', tag: 'synthwave' },
  { id: 'jazz', label: 'Jazz & Chill', tag: 'jazz' },
];

export interface RadioStation {
  stationuuid: string;
  name: string;
  url_resolved: string;
  favicon: string;
  country: string;
  tags: string;
  bitrate: number;
}

export interface RadioSearchResult {
  offline: boolean;
  stations: RadioStation[];
  error: string | null;
}

export interface RadioPlayerSnapshot {
  status: 'idle' | 'loading' | 'playing' | 'error';
  station: RadioStation | null;
  error: string | null;
  favorites: RadioStation[];
}

export function filterPlayableHttpsStations(raw: unknown): RadioStation[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: RadioStation[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const url = typeof rec.url_resolved === 'string' ? rec.url_resolved.trim() : '';
    if (!url.startsWith('https://')) continue;
    if (seen.has(url)) continue;
    const name = typeof rec.name === 'string' ? rec.name.trim() : '';
    if (!name) continue;
    seen.add(url);
    out.push({
      stationuuid: typeof rec.stationuuid === 'string' ? rec.stationuuid : url,
      name,
      url_resolved: url,
      favicon:
        typeof rec.favicon === 'string' && rec.favicon.startsWith('https://')
          ? rec.favicon
          : '',
      country: typeof rec.country === 'string' ? rec.country.trim() : '',
      tags: typeof rec.tags === 'string' ? rec.tags.trim() : '',
      bitrate: typeof rec.bitrate === 'number' && Number.isFinite(rec.bitrate) ? rec.bitrate : 0,
    });
  }
  return out;
}

export async function searchRadioStations(
  params: { tag?: string; name?: string; limit?: number },
  fetchImpl: typeof fetch = fetch,
): Promise<RadioSearchResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { offline: true, stations: [], error: null };
  }

  const query = new URLSearchParams({
    lastcheckok: '1',
    hidebroken: 'true',
    order: 'clickcount',
    reverse: 'true',
    limit: String(params.limit ?? 24),
  });
  if (params.tag) query.set('tag', params.tag);
  if (params.name) query.set('name', params.name);

  let lastErr: string | null = null;
  for (const base of RADIO_ENDPOINTS) {
    try {
      const res = await fetchImpl(`${base}?${query.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        lastErr = `Radio directory returned HTTP ${res.status}.`;
        continue;
      }
      const data = (await res.json()) as unknown;
      const stations = filterPlayableHttpsStations(data);
      return { offline: false, stations, error: null };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'Unable to reach Radio Browser API.';
    }
  }

  return {
    offline: false,
    stations: [],
    error: lastErr ?? 'Unable to load live radio stations right now.',
  };
}

function loadFavorites(): RadioStation[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(RADIO_FAVORITES_KEY);
    if (!raw) return [];
    return filterPlayableHttpsStations(JSON.parse(raw));
  } catch {
    return [];
  }
}

function saveFavorites(list: RadioStation[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(RADIO_FAVORITES_KEY, JSON.stringify(list));
    }
  } catch {
    // Ignore
  }
}

class RadioPlayerController {
  private audio: HTMLAudioElement | null = null;
  private unsubOffline: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private snapshot: RadioPlayerSnapshot = {
    status: 'idle',
    station: null,
    error: null,
    favorites: loadFavorites(),
  };

  getSnapshot = (): RadioPlayerSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private emit(patch: Partial<RadioPlayerSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // Ignore
      }
    }
  }

  private ensureAudio(): HTMLAudioElement {
    if (this.audio) return this.audio;
    const el = document.createElement('audio');
    el.preload = 'none';
    el.setAttribute('playsinline', 'true');
    el.addEventListener('playing', () => {
      if (this.snapshot.station) {
        this.emit({ status: 'playing', error: null });
      }
    });
    el.addEventListener('error', () => {
      if (this.snapshot.station) {
        this.emit({ status: 'error', error: 'Stream unavailable. Try another station.' });
      }
    });
    this.audio = el;
    return el;
  }

  private watchOfflinePlayer(): void {
    if (this.unsubOffline) return;
    try {
      const engine = getAudioEngine();
      this.unsubOffline = engine.subscribe(() => {
        const s = engine.getSnapshot().status;
        if ((s === 'playing' || s === 'loading') && this.snapshot.status !== 'idle') {
          this.stop();
        }
      });
    } catch {
      // Ignore in isolated tests
    }
  }

  async playStation(station: RadioStation): Promise<void> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.emit({
        status: 'error',
        station,
        error: "You're offline — Live Radio needs Wi-Fi. Your offline library is ready!",
      });
      return;
    }

    // Pause offline music cleanly without disturbing offline queue/history
    try {
      getAudioEngine().pause();
    } catch {
      // Ignore
    }

    this.watchOfflinePlayer();
    const audio = this.ensureAudio();
    this.emit({ status: 'loading', station, error: null });

    try {
      audio.src = station.url_resolved;
      await audio.play();
      this.emit({ status: 'playing', station, error: null });
    } catch (err) {
      this.emit({
        status: 'error',
        station,
        error:
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Tap Play again to start the live stream.'
            : 'Stream could not start. Try another station.',
      });
    }
  }

  stop(): void {
    if (this.audio) {
      try {
        this.audio.pause();
        this.audio.removeAttribute('src');
        this.audio.load();
      } catch {
        // Ignore
      }
    }
    this.emit({ status: 'idle', station: null, error: null });
  }

  toggleFavorite(station: RadioStation): void {
    const exists = this.snapshot.favorites.some((f) => f.stationuuid === station.stationuuid);
    const next = exists
      ? this.snapshot.favorites.filter((f) => f.stationuuid !== station.stationuuid)
      : [station, ...this.snapshot.favorites];
    saveFavorites(next);
    this.emit({ favorites: next });
  }

  isFavorite(stationuuid: string): boolean {
    return this.snapshot.favorites.some((f) => f.stationuuid === stationuuid);
  }
}

export const radioPlayer = new RadioPlayerController();

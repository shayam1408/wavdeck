import { useCallback, useEffect, useState } from 'react';
import {
  Heart,
  Loader2,
  Radio,
  Search,
  Square,
  WifiOff,
  X,
} from 'lucide-react';
import {
  RADIO_VIBES,
  radioPlayer,
  searchRadioStations,
  type RadioPlayerSnapshot,
  type RadioStation,
} from '../../core/radio/radioService';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';

interface RadioModalProps {
  open: boolean;
  onClose: () => void;
}

export function RadioModal({ open, onClose }: RadioModalProps) {
  const isOnline = useNetworkStatus();
  const [player, setPlayer] = useState<RadioPlayerSnapshot>(() => radioPlayer.getSnapshot());
  const [activeVibe, setActiveVibe] = useState<string>('lofi');
  const [tab, setTab] = useState<'browse' | 'favorites'>('browse');
  const [query, setQuery] = useState('');
  const [stations, setStations] = useState<RadioStation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offlineFlag, setOfflineFlag] = useState(false);

  useEffect(() => radioPlayer.subscribe(() => setPlayer(radioPlayer.getSnapshot())), []);

  const loadStations = useCallback(async (params: { tag?: string; name?: string }) => {
    setLoading(true);
    setError(null);
    setOfflineFlag(false);
    const result = await searchRadioStations(params);
    setLoading(false);
    if (result.offline) {
      setOfflineFlag(true);
      setStations([]);
      return;
    }
    setError(result.error);
    setStations(result.stations);
  }, []);

  useEffect(() => {
    if (!open || tab !== 'browse') return;
    if (!isOnline) {
      setOfflineFlag(true);
      setStations([]);
      return;
    }
    const vibe = RADIO_VIBES.find((v) => v.id === activeVibe) ?? RADIO_VIBES[0]!;
    void loadStations({ tag: vibe.tag }).then(async () => {
      // Nothing else needed; if user searches Bollywood and gets 0, fallback handled cleanly below
    });
  }, [open, tab, activeVibe, isOnline, loadStations]);

  if (!open) return null;

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      const vibe = RADIO_VIBES.find((v) => v.id === activeVibe) ?? RADIO_VIBES[0]!;
      void loadStations({ tag: vibe.tag });
      return;
    }
    setTab('browse');
    void loadStations({ name: trimmed });
  };

  const displayedStations = tab === 'favorites' ? player.favorites : stations;
  const showOfflineCard = tab === 'browse' && (!isOnline || offlineFlag);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-2 sm:items-center sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Live Internet Radio"
      onClick={onClose}
    >
      <div
        className="flex max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-18px)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] text-[var(--nox-text-primary)] shadow-2xl nox-glass-surface"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-[var(--nox-border)] px-5 py-3.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Radio size={17} className="text-[var(--nox-accent)]" />
              <h2 className="text-sm font-bold">Live Internet Radio</h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-red-500/20 px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-red-400">
                <span className="h-1.5 w-1.5 rounded-full bg-red-400 wayne-pulse" />
                LIVE · INTERNET · 0 MB STORAGE
              </span>
            </div>
            <p className="mt-1 text-[11px] text-[var(--nox-text-secondary)]">
              Separate from your offline library. Streams require Wi-Fi or mobile data.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--nox-text-muted)] hover:bg-[var(--nox-surface-hover)]"
            aria-label="Close Live Radio"
          >
            <X size={17} />
          </button>
        </div>

        {/* Active live station bar */}
        {player.station && (
          <div className="flex items-center justify-between gap-3 border-b border-[var(--nox-border)] bg-[var(--nox-accent-soft)] px-5 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="rounded bg-red-500 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-white">
                  {player.status === 'loading' ? 'Buffering' : player.status === 'error' ? 'Error' : 'LIVE'}
                </span>
                <p className="truncate text-xs font-bold text-[var(--nox-text-primary)]">
                  {player.station.name}
                </p>
              </div>
              {player.error && (
                <p className="mt-0.5 break-words text-[11px] text-[var(--nox-danger)]">
                  {player.error}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => radioPlayer.stop()}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-black/50 px-3 text-xs font-semibold text-white hover:bg-black/75"
            >
              <Square size={11} className="fill-current" />
              Stop
            </button>
          </div>
        )}

        {/* Controls */}
        <div className="space-y-2.5 border-b border-[var(--nox-border)] px-5 py-3">
          <form onSubmit={handleSearch} className="flex gap-2">
            <div className="relative flex-1">
              <Search
                size={14}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--nox-text-muted)]"
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search live HTTPS stations…"
                aria-label="Search live radio stations"
                className="min-h-[38px] w-full rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] pl-8 pr-3 text-xs text-[var(--nox-text-primary)] placeholder:text-[var(--nox-text-muted)] focus:border-[var(--nox-accent)] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="min-h-[38px] rounded-xl bg-[var(--nox-accent)] px-3.5 text-xs font-semibold text-[var(--nox-text-on-accent)]"
            >
              Find
            </button>
          </form>

          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setTab('browse')}
              className={`min-h-[28px] shrink-0 rounded-full px-3 text-[11px] font-semibold ${
                tab === 'browse'
                  ? 'bg-white text-black'
                  : 'bg-[var(--nox-surface)] text-[var(--nox-text-secondary)]'
              }`}
            >
              Explore
            </button>
            <button
              type="button"
              onClick={() => setTab('favorites')}
              className={`min-h-[28px] shrink-0 rounded-full px-3 text-[11px] font-semibold ${
                tab === 'favorites'
                  ? 'bg-white text-black'
                  : 'bg-[var(--nox-surface)] text-[var(--nox-text-secondary)]'
              }`}
            >
              Favorites ({player.favorites.length})
            </button>
            <span className="mx-1 h-4 w-px shrink-0 bg-[var(--nox-border)]" aria-hidden="true" />
            {RADIO_VIBES.map((v) => {
              const active = tab === 'browse' && activeVibe === v.id && !query.trim();
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setTab('browse');
                    setQuery('');
                    setActiveVibe(v.id);
                  }}
                  className={`min-h-[28px] shrink-0 rounded-full px-3 text-[11px] font-medium ${
                    active
                      ? 'bg-[var(--nox-accent)] text-[var(--nox-text-on-accent)] font-semibold'
                      : 'bg-[var(--nox-surface)] text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)]'
                  }`}
                >
                  {v.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Station List */}
        <div className="flex-1 overflow-y-auto px-4 py-3 pb-[calc(env(safe-area-inset-bottom,0px)+16px)]">
          {showOfflineCard ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--nox-border)] bg-[var(--nox-surface)] px-6 py-10 text-center">
              <WifiOff size={32} className="text-[var(--nox-accent)]" />
              <p className="mt-3 text-sm font-bold text-[var(--nox-text-primary)]">
                You&apos;re offline — Live Radio needs Wi-Fi.
              </p>
              <p className="mt-1 max-w-xs text-xs text-[var(--nox-text-secondary)]">
                Your offline library is ready! Switch back to Home or Library to play saved tracks with zero data.
              </p>
            </div>
          ) : loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[var(--nox-text-secondary)]">
              <Loader2 size={16} className="animate-spin text-[var(--nox-accent)]" />
              Finding live HTTPS stations…
            </div>
          ) : error ? (
            <div className="rounded-xl border border-[var(--nox-danger)]/30 bg-[var(--nox-danger-soft)] p-4 text-center text-xs text-[var(--nox-danger)]">
              {error}
            </div>
          ) : displayedStations.length === 0 ? (
            <p className="py-10 text-center text-xs text-[var(--nox-text-muted)]">
              {tab === 'favorites'
                ? 'Tap the heart next to any station to save it here.'
                : 'No HTTPS stations matched your search.'}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {displayedStations.map((st) => {
                const isCurrent = player.station?.stationuuid === st.stationuuid;
                const fav = player.favorites.some((f) => f.stationuuid === st.stationuuid);
                return (
                  <li
                    key={st.stationuuid}
                    className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 transition-colors ${
                      isCurrent
                        ? 'border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)]'
                        : 'border-transparent bg-[var(--nox-surface)] hover:bg-[var(--nox-surface-hover)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (isCurrent && player.status === 'playing') {
                          radioPlayer.stop();
                        } else {
                          void radioPlayer.playStation(st);
                        }
                      }}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-black/40 text-[var(--nox-accent)]">
                        {st.favicon ? (
                          <img
                            src={st.favicon}
                            alt=""
                            className="h-10 w-10 rounded-lg object-cover"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                            }}
                          />
                        ) : (
                          <Radio size={18} />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-semibold text-[var(--nox-text-primary)]">
                          {st.name}
                        </p>
                        <p className="truncate text-[10px] text-[var(--nox-text-muted)]">
                          {[st.country, st.bitrate > 0 ? `${st.bitrate} kbps` : null, 'HTTPS']
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => radioPlayer.toggleFavorite(st)}
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full hover:bg-white/10 ${
                        fav ? 'text-[var(--nox-accent)]' : 'text-[var(--nox-text-muted)]'
                      }`}
                      aria-label={fav ? `Remove ${st.name} from favorites` : `Save ${st.name} to favorites`}
                    >
                      <Heart size={15} className={fav ? 'fill-current' : ''} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

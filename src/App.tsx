import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Home,
  Library,
  ListMusic,
  Radio,
  Search,
  Settings,
  Square,
  Upload,
} from 'lucide-react';
import { getAudioEngine } from './core/audio/audioEngine';
import { radioPlayer, type RadioPlayerSnapshot } from './core/radio/radioService';
import { FILE_INPUT_ACCEPT, isLikelyIOSDevice } from './core/import/fileValidation';
import { loadBundledDemoLibrary } from './core/library/demoLibrary';
import { markOnboardingCompleted } from './core/onboarding/onboardingState';
import { importController } from './core/import/importEngine';
import { attachDatabaseSafetyListeners } from './db/database';
import { getAllPlaylistSummaries } from './db/playlistsRepo';
import {
  clearEntireLibrary,
  deleteDemoTracks,
  deleteTrack,
  getAllTracks,
  getCommittedLibraryStats,
} from './db/tracksRepo';
import { useImportStatus } from './hooks/useImportStatus';
import { useLiveQuery } from './hooks/useLiveQuery';
import { usePlayerSnapshot } from './hooks/usePlayer';
import { usePwaUpdate } from './hooks/usePwaUpdate';
import { useTheme } from './hooks/useTheme';
import type { NavSection, Track } from './types/domain';
import { ArtworkImage } from './components/common/ArtworkImage';
import { ConfirmDialog } from './components/common/ConfirmDialog';
import { ReplayStatsSheet } from './components/common/ReplayStatsSheet';
import { WavdeckLogo } from './components/common/WavdeckLogo';
import { AudioLabModal } from './components/player/AudioLabModal';
import { GymModeOverlay } from './components/player/GymModeOverlay';
import { RadioModal } from './components/player/RadioModal';
import { StandByOverlay } from './components/player/StandByOverlay';
import { ImportDropzone } from './components/import/ImportDropzone';
import { ImportModal } from './components/import/ImportModal';
import { MiniPlayer } from './components/layout/MiniPlayer';
import { NowPlayingSheet } from './components/layout/NowPlayingSheet';
import { QueuePanel } from './components/layout/QueuePanel';
import { UpdateBanner } from './components/layout/UpdateBanner';
import { AddToPlaylistModal } from './components/playlists/AddToPlaylistModal';
import { HomeView } from './views/HomeView';
import { LibraryView } from './views/LibraryView';
import { PlaylistsView } from './views/PlaylistsView';
import { SearchView } from './views/SearchView';
import { SettingsView } from './views/SettingsView';

const DESKTOP_NAV: { id: NavSection; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'library', label: 'Your Library', icon: Library },
  { id: 'playlists', label: 'Playlists', icon: ListMusic },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function App() {
  const theme = useTheme();
  const engine = getAudioEngine();
  const player = usePlayerSnapshot();
  const importStatus = useImportStatus();
  const pwa = usePwaUpdate();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const [section, setSection] = useState<NavSection>(() => {
    const hash = window.location.hash.replace('#', '') as NavSection;
    return ['home', 'search', 'library', 'playlists', 'settings'].includes(hash) ? hash : 'home';
  });
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [libraryInitialGroup, setLibraryInitialGroup] = useState<{ type: 'album' | 'artist'; key: string } | null>(null);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [rightPaneOpen, setRightPaneOpen] = useState(true);
  const [statsOpen, setStatsOpen] = useState(false);
  const [gymOpen, setGymOpen] = useState(false);
  const [standByOpen, setStandByOpen] = useState(false);
  const [audioLabOpen, setAudioLabOpen] = useState(false);
  const [radioOpen, setRadioOpen] = useState(false);
  const [radioSnap, setRadioSnap] = useState<RadioPlayerSnapshot>(() => radioPlayer.getSnapshot());
  const [playlistModalTrack, setPlaylistModalTrack] = useState<Track | null>(null);
  const [deleteTrackTarget, setDeleteTrackTarget] = useState<Track | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const tracks = useLiveQuery(() => getAllTracks(), [], []);
  const playlists = useLiveQuery(() => getAllPlaylistSummaries(), [], []);
  const committedStats = useLiveQuery(
    () => getCommittedLibraryStats(),
    [],
    { committedTrackCount: 0, committedAudioBytes: 0 },
  );

  const tracksById = useMemo(() => {
    const map = new Map<string, Track>();
    for (const t of tracks) map.set(t.id, t);
    return map;
  }, [tracks]);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    void engine.init();
    const unsubRadio = radioPlayer.subscribe(() => setRadioSnap(radioPlayer.getSnapshot()));
    const detachDb = attachDatabaseSafetyListeners(undefined, () => {
      notify('Database updated in another tab. Please reload when convenient.');
    });
    return () => {
      unsubRadio();
      detachDb();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [engine, notify]);

  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash.replace('#', '') as NavSection;
      if (['home', 'search', 'library', 'playlists', 'settings'].includes(hash)) {
        setSection(hash);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((next: NavSection) => {
    setSection(next);
    if (window.location.hash !== `#${next}`) {
      window.history.replaceState(null, '', `#${next}`);
    }
  }, []);

  const goToArtist = useCallback(
    (artistName: string) => {
      setLibraryInitialGroup({ type: 'artist', key: artistName });
      navigate('library');
    },
    [navigate],
  );

  const goToAlbum = useCallback(
    (albumKey: string) => {
      setLibraryInitialGroup({ type: 'album', key: albumKey });
      navigate('library');
    },
    [navigate],
  );

  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    el.setAttribute('webkitdirectory', '');
    el.setAttribute('directory', '');
  }, []);

  const triggerImportFiles = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const triggerImportFolder = useCallback(() => {
    if (isLikelyIOSDevice()) {
      notify('Tip: On iPhone, select multiple files from the Files app if folder picking is unavailable.');
    }
    folderInputRef.current?.click();
  }, [notify]);

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;
    markOnboardingCompleted();
    void importController.start(files);
  };

  const handleLoadTestTracks = useCallback(async () => {
    if (importController.getSnapshot().isRunning) {
      notify('An import is already in progress.');
      return;
    }
    markOnboardingCompleted();
    notify('Loading offline CC0 demo library…');
    try {
      const res = await loadBundledDemoLibrary();
      if (res.importedCount > 0) {
        notify(`Loaded ${res.importedCount} demo track${res.importedCount === 1 ? '' : 's'} (CC0-1.0).`);
      } else {
        notify('Demo library is already loaded on this device.');
      }
    } catch {
      notify('Could not load demo tracks right now.');
    }
  }, [notify]);

  const handleConfirmDeleteTrack = async () => {
    if (!deleteTrackTarget) return;
    const target = deleteTrackTarget;
    setDeleteTrackTarget(null);
    await deleteTrack(target.id);
    engine.handleTrackDeleted(target.id);
    notify(`Deleted "${target.title}" from device`);
  };

  const handleRemoveTestTracks = useCallback(async () => {
    const removedIds = await deleteDemoTracks();
    if (removedIds.length > 0) {
      engine.handleTracksDeleted(removedIds);
      notify(`Cleared ${removedIds.length} demo ${removedIds.length === 1 ? 'track' : 'tracks'}`);
    } else {
      notify('No demo tracks found on this device');
    }
  }, [engine, notify]);

  const handleClearEntireLibrary = useCallback(async () => {
    await clearEntireLibrary();
    engine.clearQueue();
    setSelectedPlaylistId(null);
    setNowPlayingOpen(false);
    setQueueOpen(false);
    notify('Cleared entire offline library from this device');
  }, [engine, notify]);

  const isPlaying = player.status === 'playing' || player.status === 'loading';
  const nextQueueItem = player.queue[player.queueIndex + 1];
  const nextTrack = nextQueueItem ? tracksById.get(nextQueueItem.trackId) ?? null : null;

  const mainViewContent = (
    <>
      {section === 'home' && (
        <HomeView
          tracks={tracks}
          playlists={playlists}
          onNavigate={navigate}
          onOpenPlaylist={(id) => {
            setSelectedPlaylistId(id);
            navigate('playlists');
          }}
          onGoToArtist={goToArtist}
          onOpenStats={() => setStatsOpen(true)}
          onOpenGym={() => setGymOpen(true)}
          onOpenStandBy={() => setStandByOpen(true)}
          onOpenRadio={() => setRadioOpen(true)}
          onTriggerImportFiles={triggerImportFiles}
          onLoadTestTracks={() => void handleLoadTestTracks()}
          isImporting={importStatus.isRunning}
        />
      )}
      {section === 'search' && (
        <SearchView
          tracks={tracks}
          playlists={playlists}
          onOpenPlaylist={(id) => {
            setSelectedPlaylistId(id);
            navigate('playlists');
          }}
          onOpenRadio={() => setRadioOpen(true)}
          onGoToArtist={goToArtist}
          onGoToAlbum={goToAlbum}
          onAddToPlaylist={setPlaylistModalTrack}
          onRequestDeleteTrack={setDeleteTrackTarget}
          onNotify={notify}
        />
      )}
      {section === 'library' && (
        <LibraryView
          tracks={tracks}
          committedTrackCount={committedStats.committedTrackCount}
          initialGroup={libraryInitialGroup}
          onClearInitialGroup={() => setLibraryInitialGroup(null)}
          onTriggerImportFiles={triggerImportFiles}
          onTriggerImportFolder={triggerImportFolder}
          onAddToPlaylist={setPlaylistModalTrack}
          onRequestDeleteTrack={setDeleteTrackTarget}
          onNotify={notify}
        />
      )}
      {section === 'playlists' && (
        <PlaylistsView
          playlists={playlists}
          selectedPlaylistId={selectedPlaylistId}
          onSelectPlaylist={setSelectedPlaylistId}
          onAddToPlaylist={setPlaylistModalTrack}
          onRequestDeleteTrack={setDeleteTrackTarget}
          onNotify={notify}
        />
      )}
      {section === 'settings' && (
        <SettingsView
          pwa={pwa}
          tracks={tracks}
          isImporting={importStatus.isRunning}
          onTriggerImportFiles={triggerImportFiles}
          onLoadTestTracks={() => void handleLoadTestTracks()}
          onOpenStats={() => setStatsOpen(true)}
          onOpenGym={() => setGymOpen(true)}
          onOpenStandBy={() => setStandByOpen(true)}
          onOpenAudioLab={() => setAudioLabOpen(true)}
          onOpenRadio={() => setRadioOpen(true)}
          onRequestDeleteTrack={setDeleteTrackTarget}
          onRemoveTestTracks={handleRemoveTestTracks}
          onClearEntireLibrary={handleClearEntireLibrary}
          onNotify={notify}
        />
      )}
    </>
  );

  return (
    <div className="wavdeck-app-shell flex h-dvh w-full flex-col overflow-hidden bg-[var(--nox-bg-base)] text-[var(--nox-text-primary)]">
      {/* Global safe-area top shield: prevents scrolled content from colliding behind iOS clock/notch */}
      <div
        aria-hidden="true"
        className="safe-top-shield pointer-events-none fixed inset-x-0 top-0 z-30 h-[var(--nox-safe-top)]"
      />

      {/* Hidden file pickers */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={FILE_INPUT_ACCEPT}
        className="hidden"
        onChange={handleFilesSelected}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        accept={FILE_INPUT_ACCEPT}
        className="hidden"
        onChange={handleFilesSelected}
      />

      <UpdateBanner pwa={pwa} isPlaying={isPlaying} isImporting={importStatus.isRunning} />
      <ImportDropzone onStarted={() => notify('Starting import…')} />

      {/* ====================================================================
       * MAIN WORKSPACE SHELL (3 distinct desktop shells)
       * ================================================================== */}
      <div
        className={`flex min-h-0 flex-1 overflow-hidden ${
          theme === 'spotify' ? 'lg:gap-2 lg:bg-black lg:p-2 lg:pb-0' : ''
        }`}
      >
        {/* Desktop Left Sidebar */}
        <aside
          className={`hidden md:flex shrink-0 flex-col p-3.5 ${
            theme === 'spotify'
              ? 'w-[var(--nox-sidebar-width)] rounded-xl bg-[#121212]'
              : theme === 'apple'
                ? 'liquid-glass w-[228px] border-r border-white/10'
                : theme === 'vinyl'
                  ? 'w-[232px] border-r border-[var(--nox-border)] bg-[#141210]'
                  : theme === 'cassette'
                    ? 'w-[232px] border-r border-[var(--nox-border)] bg-[#17191c]'
                    : 'wayne-carbon-grid w-[228px] border-r border-white/[0.08] bg-[#040405]'
          }`}
        >
          <div className="flex items-center gap-2.5 px-2 pb-5 pt-1">
            <WavdeckLogo size={26} animated={isPlaying} />
            <p
              className={`text-sm font-bold tracking-widest uppercase text-[var(--nox-text-primary)] ${
                theme === 'vinyl'
                  ? 'nox-editorial-serif tracking-normal normal-case text-base'
                  : theme === 'cassette' || theme === 'batman'
                    ? 'nox-meta-mono tracking-[0.18em]'
                    : ''
              }`}
            >
              Wavdeck
            </p>
          </div>

          <nav className="flex flex-col gap-1" aria-label="Primary navigation">
            {DESKTOP_NAV.map(({ id, label, icon: Icon }) => {
              const active = section === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => navigate(id)}
                  className={`flex min-h-[40px] items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                    active
                      ? theme === 'apple'
                        ? 'bg-white/15 text-[var(--nox-accent)]'
                        : 'bg-[var(--nox-surface-active)] text-white'
                      : 'text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)] hover:text-white'
                  }`}
                >
                  <Icon size={17} />
                  {label}
                </button>
              );
            })}
          </nav>

          {/* Compact saved playlists peek in desktop sidebar */}
          {playlists.length > 0 && (
            <div className="mt-5 flex min-h-0 flex-1 flex-col border-t border-[var(--nox-border)] pt-4">
              <p className="px-2 pb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
                Playlists
              </p>
              <div className="flex-1 space-y-0.5 overflow-y-auto">
                {playlists.slice(0, 12).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedPlaylistId(p.id);
                      navigate('playlists');
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)] hover:text-white"
                  >
                    <ArtworkImage
                      artworkId={p.coverArtworkId}
                      alt={p.name}
                      sizeClass="w-7 h-7"
                      roundedClass="rounded"
                    />
                    <span className="truncate">{p.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mt-auto pt-3">
            <button
              type="button"
              onClick={triggerImportFiles}
              className="flex min-h-[38px] w-full items-center justify-center gap-2 rounded-lg bg-[var(--nox-accent)] px-3 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)] transition-colors"
            >
              <Upload size={14} />
              Import Music
            </button>
          </div>
        </aside>

        {/* Center Pane (with Apple Music floating TOP transport bar on desktop) */}
        <div
          className={`flex min-w-0 flex-1 flex-col overflow-hidden ${
            theme === 'spotify' ? 'lg:rounded-xl lg:bg-[#121212]' : ''
          }`}
        >
          {theme === 'apple' && (
            <div className="hidden md:block">
              <MiniPlayer
                variant="desktop-top"
                onExpand={() => setNowPlayingOpen(true)}
                onToggleQueue={() => setQueueOpen((v) => !v)}
                queueOpen={queueOpen}
              />
            </div>
          )}

          <main
            className="min-w-0 flex-1 overflow-y-auto pt-[var(--nox-safe-top)] pb-[calc(var(--nox-safe-bottom)+126px)] md:pb-6"
          >
            {mainViewContent}
          </main>
        </div>

        {/* Spotify Desktop 3rd Pane: Toggleable Now Playing Sidebar */}
        {theme === 'spotify' && rightPaneOpen && player.currentTrack && (
          <aside className="hidden xl:flex w-[var(--nox-right-pane-width)] shrink-0 flex-col gap-4 overflow-y-auto rounded-xl bg-[#121212] p-4">
            <p className="text-xs font-bold text-white">
              {player.sourceContext.label || 'Now Playing'}
            </p>
            <ArtworkImage
              artworkId={player.currentTrack.hasArtwork ? player.currentTrack.artworkId : null}
              alt={player.currentTrack.album}
              sizeClass="w-full aspect-square"
              roundedClass="rounded-lg border-0 shadow-xl"
              iconSize={48}
            />
            <div>
              <p className="truncate text-lg font-bold text-white">
                {player.currentTrack.title}
              </p>
              <p className="truncate text-sm text-[#b3b3b3]">
                {player.currentTrack.artist}
              </p>
            </div>

            {nextTrack && (
              <div className="rounded-xl bg-[#1f1f1f] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-bold text-white">Next in queue</span>
                  <button
                    type="button"
                    onClick={() => setQueueOpen(true)}
                    className="text-[11px] font-semibold text-[#b3b3b3] hover:text-white"
                  >
                    Open queue
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void engine.next()}
                  className="flex w-full items-center gap-2.5 text-left"
                >
                  <ArtworkImage
                    artworkId={nextTrack.hasArtwork ? nextTrack.artworkId : null}
                    alt={nextTrack.album}
                    sizeClass="w-11 h-11"
                    roundedClass="rounded"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-white">
                      {nextTrack.title}
                    </p>
                    <p className="truncate text-xs text-[#b3b3b3]">
                      {nextTrack.artist}
                    </p>
                  </div>
                </button>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Desktop Bottom Transport Bar (Spotify & Batman OLED) */}
      {theme !== 'apple' && (
        <div className="hidden md:block">
          <MiniPlayer
            variant="desktop-bottom"
            onExpand={() => setNowPlayingOpen(true)}
            onToggleQueue={() => setQueueOpen((v) => !v)}
            onToggleRightPane={() => setRightPaneOpen((v) => !v)}
            onOpenSettings={() => navigate('settings')}
            queueOpen={queueOpen}
            rightPaneOpen={rightPaneOpen}
          />
        </div>
      )}

      {/* ====================================================================
       * MOBILE BOTTOM CHROME (anchored tightly above iOS home indicator)
       * ================================================================== */}
      {theme === 'apple' ? (
        /* Apple Music iOS 26 Liquid Glass: detached capsule bar + circular Search button */
        <div className="mobile-dock-float pointer-events-none fixed inset-x-0 z-30 flex flex-col gap-2 px-3 md:hidden">
          <div className="pointer-events-auto">
            <MiniPlayer
              variant="mobile-float"
              onExpand={() => setNowPlayingOpen(true)}
              onToggleQueue={() => setQueueOpen((v) => !v)}
              queueOpen={queueOpen}
            />
          </div>
          <div className="pointer-events-auto flex items-center gap-2">
            <nav
              key={`mobile-nav-apple-${theme}`}
              className="liquid-glass flex h-[52px] flex-1 items-center justify-around rounded-full px-1.5"
              aria-label="Mobile navigation"
            >
              {([
                { id: 'home', label: 'Home', icon: Home },
                { id: 'library', label: 'Library', icon: Library },
                { id: 'playlists', label: 'Playlists', icon: ListMusic },
                { id: 'settings', label: 'Settings', icon: Settings },
              ] as const).map(({ id, label, icon: Icon }) => {
                const active = section === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => navigate(id)}
                    className={`flex h-10 flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] font-semibold transition-colors ${
                      active ? 'bg-white/14 text-[var(--nox-accent)]' : 'text-white/75'
                    }`}
                  >
                    <Icon size={17} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </nav>
            <button
              type="button"
              onClick={() => navigate('search')}
              aria-label="Search"
              className={`liquid-glass flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full transition-colors ${
                section === 'search' ? 'text-[var(--nox-accent)]' : 'text-white'
              }`}
            >
              <Search size={20} />
            </button>
          </div>
        </div>
      ) : (
        /* Spotify 1:1 (flush gradient bar with solid #000 bleed apron), Wayne HUD, Analog Vinyl & Hi-Res Cassette */
        <div
          className={`pointer-events-none fixed inset-x-0 z-30 flex flex-col gap-2 px-2.5 md:hidden ${
            theme === 'spotify'
              ? 'mobile-dock-flush spotify-nav-bleed bg-gradient-to-t from-black from-65% via-black/96 to-transparent pt-4'
              : theme === 'vinyl'
                ? 'mobile-dock-flush bg-gradient-to-t from-[#11100f] from-65% via-[#11100f]/96 to-transparent pt-3'
                : theme === 'cassette'
                  ? 'mobile-dock-flush bg-gradient-to-t from-[#141517] from-65% via-[#141517]/96 to-transparent pt-3'
                  : 'mobile-dock-flush bg-gradient-to-t from-black from-65% via-black/96 to-transparent pt-3'
          }`}
        >
          <div className="pointer-events-auto">
            <MiniPlayer
              variant="mobile-float"
              onExpand={() => setNowPlayingOpen(true)}
              onToggleQueue={() => setQueueOpen((v) => !v)}
              queueOpen={queueOpen}
            />
          </div>
          <nav
            key={`mobile-nav-${theme}`}
            className={`pointer-events-auto flex h-[50px] items-stretch justify-around ${
              theme === 'vinyl' || theme === 'cassette'
                ? 'border-t border-[var(--nox-border-subtle)]'
                : ''
            }`}
            aria-label="Mobile navigation"
          >
            {([
              { id: 'home' as NavSection, label: 'Home', icon: Home },
              { id: 'search' as NavSection, label: 'Search', icon: Search },
              { id: 'library' as NavSection, label: 'Library', icon: Library },
              ...(theme === 'batman'
                ? [{ id: 'settings' as NavSection, label: 'Settings', icon: Settings }]
                : [{ id: 'playlists' as NavSection, label: 'Playlists', icon: ListMusic }]),
            ]).map(({ id, label, icon: Icon }) => {
              const active = section === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => navigate(id)}
                  className={`flex flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                    active
                      ? theme === 'vinyl' || theme === 'cassette'
                        ? 'text-[var(--nox-accent)]'
                        : 'text-white'
                      : 'text-[var(--nox-text-muted)]'
                  }`}
                >
                  <Icon size={20} strokeWidth={active ? 2.3 : 1.75} />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      )}

      {/* Overlays & Modals */}
      <NowPlayingSheet
        open={nowPlayingOpen}
        onClose={() => setNowPlayingOpen(false)}
        onOpenQueue={() => setQueueOpen(true)}
        onOpenGym={() => {
          setGymOpen(true);
        }}
        onOpenStandBy={() => {
          setStandByOpen(true);
        }}
        onOpenAudioLab={() => {
          setAudioLabOpen(true);
        }}
        onRequestDeleteTrack={setDeleteTrackTarget}
        onNotify={notify}
        tracksById={tracksById}
      />
      <GymModeOverlay
        open={gymOpen}
        onClose={() => setGymOpen(false)}
        onNotify={notify}
      />
      <StandByOverlay
        open={standByOpen}
        onClose={() => setStandByOpen(false)}
      />
      <AudioLabModal
        open={audioLabOpen}
        onClose={() => setAudioLabOpen(false)}
        onNotify={notify}
      />
      <RadioModal
        open={radioOpen}
        onClose={() => setRadioOpen(false)}
      />

      {/* Compact live radio status indicator when streaming (kept separate from offline queue) */}
      {radioSnap.station && !radioOpen && (
        <div className="fixed right-3 top-[calc(var(--nox-safe-top)+10px)] z-40 flex items-center gap-2 rounded-full border border-red-500/40 bg-black/88 px-3 py-1.5 text-xs text-white shadow-xl backdrop-blur-md">
          <button
            type="button"
            onClick={() => setRadioOpen(true)}
            className="flex items-center gap-1.5 min-w-0 max-w-[165px]"
          >
            <Radio size={13} className="shrink-0 text-red-400" />
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-400 wayne-pulse" />
            <span className="truncate font-semibold">{radioSnap.station.name}</span>
          </button>
          <button
            type="button"
            onClick={() => radioPlayer.stop()}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/15 hover:bg-white/25"
            aria-label="Stop live radio"
          >
            <Square size={9} className="fill-current" />
          </button>
        </div>
      )}
      <QueuePanel
        open={queueOpen}
        onClose={() => setQueueOpen(false)}
        tracksById={tracksById}
      />
      <ReplayStatsSheet
        open={statsOpen}
        onClose={() => setStatsOpen(false)}
        tracks={tracks}
      />
      <ImportModal />
      <AddToPlaylistModal
        track={playlistModalTrack}
        onClose={() => setPlaylistModalTrack(null)}
        onNotify={notify}
      />
      <ConfirmDialog
        open={deleteTrackTarget !== null}
        title="Delete track from device?"
        message={`"${deleteTrackTarget?.title ?? ''}" and its local audio file will be removed from Wavdeck's offline storage on this device. Original files stored outside the browser are unaffected.`}
        confirmLabel="Delete from Device"
        destructive
        onConfirm={() => void handleConfirmDeleteTrack()}
        onCancel={() => setDeleteTrackTarget(null)}
      />

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`pointer-events-none fixed left-1/2 z-50 -translate-x-1/2 rounded-full border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--nox-text-primary)] shadow-2xl nox-glass-surface ${
            theme === 'apple'
              ? 'top-[calc(var(--nox-safe-top)+58px)] md:top-[68px]'
              : 'top-[calc(var(--nox-safe-top)+58px)] md:top-[18px]'
          }`}
        >
          {toast}
        </div>
      )}
    </div>
  );
}

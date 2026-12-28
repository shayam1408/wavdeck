import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Disc3,
  FileJson,
  Flame,
  HardDrive,
  Info,
  Laptop,
  Palette,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react';
import {
  clearAudioEventLog,
  formatAudioEventLog,
  getAudioEventLog,
  getAudioSessionType,
  isAudioSessionSupported,
  subscribeAudioEventLog,
  type AudioDiagnosticEntry,
} from '../core/audio/audioDiagnostics';
import {
  getAudioFormatSupport,
  isMediaSessionSupported,
} from '../core/audio/formatSupport';
import {
  getStorageDiagnostics,
  requestPersistentStorage,
} from '../core/storage/storageManager';
import {
  applyTheme,
  loadSavedTheme,
  THEMES,
} from '../core/theme/themeManager';
import { splitPersonalAndDemoTracks } from '../core/library/demoLibrary';
import { WAVDECK_VERSION } from '../core/version';
import { getRecentImportJobs } from '../db/stateRepo';
import {
  verifyLibraryIntegrity,
  verifyOfflineAudioIntegrity,
  type OfflineAudioIntegrityReport,
} from '../db/tracksRepo';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { usePlayerSnapshot } from '../hooks/usePlayer';
import type { PwaUpdateState } from '../hooks/usePwaUpdate';
import type {
  LibraryIntegrityReport,
  StorageDiagnostics,
  ThemeId,
  Track,
} from '../types/domain';
import { formatBytes, formatRelativeTime, pluralize } from '../utils/format';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { WavdeckLogo } from '../components/common/WavdeckLogo';
import { BackupRestoreModal } from '../components/settings/BackupRestoreModal';
import { SyncModal } from '../components/sync/SyncModal';

interface SettingsViewProps {
  pwa: PwaUpdateState;
  tracks: Track[];
  isImporting: boolean;
  onTriggerImportFiles: () => void;
  onLoadTestTracks: () => void;
  onOpenStats: () => void;
  onOpenGym?: () => void;
  onOpenStandBy?: () => void;
  onOpenAudioLab?: () => void;
  onOpenRadio?: () => void;
  onRequestDeleteTrack: (track: Track) => void;
  onRemoveTestTracks: () => Promise<void>;
  onClearEntireLibrary: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function SettingsView({
  pwa,
  tracks,
  isImporting,
  onTriggerImportFiles,
  onLoadTestTracks,
  onOpenStats,
  onOpenGym,
  onOpenStandBy,
  onOpenAudioLab,
  onOpenRadio,
  onRequestDeleteTrack,
  onRemoveTestTracks,
  onClearEntireLibrary,
  onNotify,
}: SettingsViewProps) {
  const isOnline = useNetworkStatus();
  const player = usePlayerSnapshot();
  const recentJobs = useLiveQuery(() => getRecentImportJobs(6), [], []);

  const [storage, setStorage] = useState<StorageDiagnostics | null>(null);
  const [requestingPersist, setRequestingPersist] = useState(false);
  const [integrityReport, setIntegrityReport] = useState<LibraryIntegrityReport | null>(null);
  const [checkingIntegrity, setCheckingIntegrity] = useState(false);
  const [confirmRemoveTest, setConfirmRemoveTest] = useState(false);
  const [confirmClearLibrary, setConfirmClearLibrary] = useState(false);
  const [showAllStorageTracks, setShowAllStorageTracks] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [pcSyncOpen, setPcSyncOpen] = useState(false);
  const [activeTheme, setActiveTheme] = useState<ThemeId>(() => loadSavedTheme());

  // Collapsed accordions (Advanced & Diagnostics stays tucked cleanly at bottom)
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [swActive, setSwActive] = useState<boolean | null>(null);
  const [audioLog, setAudioLog] = useState<AudioDiagnosticEntry[]>(() => getAudioEventLog());
  const [offlineAudit, setOfflineAudit] = useState<OfflineAudioIntegrityReport | null>(null);
  const [runningOfflineAudit, setRunningOfflineAudit] = useState(false);

  const audioSessionSupported = useMemo(() => isAudioSessionSupported(), []);
  const audioSessionType = useMemo(() => getAudioSessionType(), [advancedOpen, diagOpen, player.status]);

  useEffect(() => {
    const unsubscribe = subscribeAudioEventLog(() => {
      setAudioLog(getAudioEventLog());
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      setSwActive(false);
      return;
    }
    let mounted = true;
    void navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (mounted) setSwActive(Boolean(reg?.active));
      })
      .catch(() => {
        if (mounted) setSwActive(false);
      });
    return () => {
      mounted = false;
    };
  }, [advancedOpen, diagOpen]);

  const handleRunOfflineAudit = async () => {
    setRunningOfflineAudit(true);
    try {
      const report = await verifyOfflineAudioIntegrity();
      setOfflineAudit(report);
      const issues = report.missingBlobIds.length + report.zeroByteBlobIds.length;
      onNotify(
        issues === 0
          ? `Offline audit passed (${report.verifiedTracks}/${report.totalTracks} tracks OK).`
          : `Offline audit found ${issues} issue(s).`,
      );
    } finally {
      setRunningOfflineAudit(false);
    }
  };

  const handleCopyDiagLog = async () => {
    const header = [
      'Wavdeck Offline Audio Diagnostics',
      `onLine=${isOnline} swActive=${swActive} audioSession=${audioSessionSupported ? audioSessionType ?? 'yes' : 'no'} stored=${tracks.length}`,
      offlineAudit
        ? `audit: ${offlineAudit.verifiedTracks}/${offlineAudit.totalTracks} ok, missing=${offlineAudit.missingBlobIds.length}, zeroByte=${offlineAudit.zeroByteBlobIds.length}, mimes=${JSON.stringify(offlineAudit.mimeSummary)}`
        : 'audit: not run',
      '--- last 25 audio events ---',
    ].join('\n');
    const text = `${header}\n${formatAudioEventLog(audioLog)}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        onNotify('Diagnostic log copied to clipboard.');
        return;
      }
    } catch {
      // Fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      onNotify('Diagnostic log copied.');
    } catch {
      onNotify('Could not copy log automatically.');
    }
  };

  const handleSelectTheme = (themeId: ThemeId, name: string) => {
    setActiveTheme(themeId);
    applyTheme(themeId);
    onNotify(`Theme switched to ${name}`);
  };

  const largestTracks = useMemo(
    () => [...tracks].sort((a, b) => b.fileSize - a.fileSize),
    [tracks],
  );
  const displayedStorageTracks = showAllStorageTracks
    ? largestTracks
    : largestTracks.slice(0, 6);
  const { personal: personalTracks, demo: demoTracks } = useMemo(
    () => splitPersonalAndDemoTracks(tracks),
    [tracks],
  );
  const testTrackCount = demoTracks.length;

  const formatSupport = useMemo(() => getAudioFormatSupport(), []);
  const mediaSessionSupported = useMemo(() => isMediaSessionSupported(), []);
  const workerSupported = typeof Worker !== 'undefined';

  const refreshStorage = useCallback(async () => {
    const diag = await getStorageDiagnostics();
    setStorage(diag);
  }, []);

  useEffect(() => {
    void refreshStorage();
  }, [refreshStorage, tracks.length]);

  const handleRequestPersist = async () => {
    setRequestingPersist(true);
    try {
      const result = await requestPersistentStorage();
      await refreshStorage();
      if (!result.supported) {
        onNotify('Persistent storage API is not supported in this browser.');
      } else if (result.granted) {
        onNotify('Persistent storage granted by browser.');
      } else {
        onNotify('Browser did not grant persistent storage at this time.');
      }
    } finally {
      setRequestingPersist(false);
    }
  };

  const handleVerifyIntegrity = async () => {
    setCheckingIntegrity(true);
    try {
      const report = await verifyLibraryIntegrity();
      setIntegrityReport(report);
      onNotify(
        report.missingAudioTrackIds.length === 0
          ? `Integrity check passed (${report.verifiedTracks} tracks verified).`
          : `${report.missingAudioTrackIds.length} track(s) missing audio Blobs.`,
      );
    } finally {
      setCheckingIntegrity(false);
    }
  };

  const isBusy = player.status === 'playing' || isImporting;

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 pb-12 pt-3 sm:px-6">
      <div className="safe-top-scrim sticky top-0 z-20 -mx-4 px-4 pb-2.5 pt-2 sm:-mx-6 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="nox-editorial-serif text-[28px] font-bold leading-tight tracking-tight text-[var(--nox-text-primary)]">
              Settings
            </h1>
            <p className="mt-0.5 inline-flex items-center gap-1.5 text-xs text-[var(--nox-text-secondary)]">
              <WavdeckLogo size={14} animated={player.status === 'playing' || player.status === 'loading'} />
              <span className="font-semibold text-[var(--nox-text-primary)]">Wavdeck</span>
              <span className="font-mono text-[10px] text-[var(--nox-text-muted)]">v{WAVDECK_VERSION}</span>
              <span aria-hidden="true">·</span>
              <span>Offline-first audio player</span>
            </p>
          </div>
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              isOnline
                ? 'border-[var(--nox-border)] bg-[var(--nox-surface)] text-[var(--nox-success)]'
                : 'border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)] text-[var(--nox-accent)]'
            }`}
          >
            {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
            {isOnline ? 'Online' : 'Offline'}
          </span>
        </div>
      </div>

      {/* 1. Appearance / App Skin (Consumer-first #1) */}
      <section className="nox-card p-5">
        <div className="flex items-center gap-2.5">
          <Palette size={17} className="text-[var(--nox-accent)]" />
          <div>
            <h2 className="text-sm font-semibold text-[var(--nox-text-primary)]">
              Appearance / App Skin
            </h2>
            <p className="text-xs text-[var(--nox-text-secondary)]">
              Switch full layouts instantaneously — saved locally on this device.
            </p>
          </div>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {THEMES.map((theme) => {
            const isSelected = activeTheme === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => handleSelectTheme(theme.id, theme.name)}
                aria-pressed={isSelected}
                className={`rounded-xl border p-3.5 text-left transition-all active:scale-[0.985] ${
                  isSelected
                    ? 'border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)]'
                    : 'border-[var(--nox-border)] bg-[var(--nox-bg-elevated)] hover:bg-[var(--nox-surface-hover)]'
                }`}
              >
                {/* Faithful mini-mockup preview per structural skin */}
                <div
                  className="mb-3 flex h-24 flex-col justify-between overflow-hidden rounded-xl border border-white/10 p-2.5"
                  style={{ backgroundColor: theme.swatchBg }}
                >
                  {theme.id === 'spotify' && (
                    <>
                      <div className="flex gap-1">
                        <span className="h-2 w-5 rounded-full bg-[#1DB954]" />
                        <span className="h-2 w-6 rounded-full bg-white/15" />
                        <span className="h-2 w-6 rounded-full bg-white/15" />
                      </div>
                      <div className="grid grid-cols-2 gap-1">
                        <div className="h-3.5 rounded-[3px] bg-[#282828]" />
                        <div className="h-3.5 rounded-[3px] bg-[#282828]" />
                        <div className="h-3.5 rounded-[3px] bg-[#282828]" />
                        <div className="h-3.5 rounded-[3px] bg-[#282828]" />
                      </div>
                      <div className="flex h-3.5 items-center justify-between rounded bg-[#1f3b2c] px-1.5">
                        <span className="h-1.5 w-10 rounded-full bg-white/80" />
                        <span className="h-1.5 w-1.5 rounded-full bg-[#1DB954]" />
                      </div>
                    </>
                  )}
                  {theme.id === 'apple' && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="h-2.5 w-10 rounded-full bg-white/85" />
                        <span className="h-2.5 w-2.5 rounded-full bg-white/20" />
                      </div>
                      <div className="flex gap-1.5">
                        <div className="h-8 flex-1 rounded-md bg-gradient-to-br from-[#fa2d48]/75 to-[#1f2937]" />
                        <div className="h-8 flex-1 rounded-md bg-gradient-to-br from-indigo-500/75 to-[#1f2937]" />
                      </div>
                      <div className="flex items-center gap-1">
                        <div className="h-3.5 flex-1 rounded-full border border-white/20 bg-white/15" />
                        <div className="h-3.5 w-3.5 rounded-full border border-white/25 bg-white/20" />
                      </div>
                    </>
                  )}
                  {theme.id === 'batman' && (
                    <div className="wayne-carbon-grid flex h-full flex-col justify-between rounded-lg p-1">
                      <div className="flex items-center justify-between border-b border-white/10 pb-1">
                        <span className="inline-flex items-center gap-1">
                          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                          <span className="h-1.5 w-10 rounded-sm bg-white/80" />
                        </span>
                        <span className="h-1.5 w-4 rounded-sm bg-sky-300/60" />
                      </div>
                      <div className="relative mx-auto my-0.5 flex h-9 w-9 items-center justify-center border border-white/10 bg-[#0b0b0d]">
                        <span className="absolute -left-1 -top-1 h-2 w-2 border-l border-t border-white/50" />
                        <span className="absolute -right-1 -top-1 h-2 w-2 border-r border-t border-white/50" />
                        <span className="absolute -bottom-1 -left-1 h-2 w-2 border-b border-l border-white/50" />
                        <span className="absolute -bottom-1 -right-1 h-2 w-2 border-b border-r border-white/50" />
                        <span className="h-4 w-4 rounded-[2px] bg-white/15" />
                      </div>
                      <div className="flex h-2 items-center gap-0.5 px-1">
                        {Array.from({ length: 12 }).map((_, i) => (
                          <span key={i} className={`h-1 flex-1 ${i < 7 ? 'bg-[#e2e8f0]' : 'bg-white/15'}`} />
                        ))}
                      </div>
                    </div>
                  )}
                  {theme.id === 'vinyl' && (
                    <div className="flex h-full items-center gap-2.5">
                      <div className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-[#e5a952]/30"
                        style={{
                          background:
                            'repeating-radial-gradient(circle at center, #151412 0px, #151412 2px, #25221d 3px, #11100f 4px)',
                        }}
                      >
                        <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[#e5a952]/85">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#11100f]" />
                        </div>
                        {/* Mini tonearm preview */}
                        <span className="absolute -right-1 top-1 h-9 w-[2px] origin-top rotate-[22deg] rounded-full bg-[#e8e2d8]" />
                        <span className="absolute -right-1.5 top-0.5 h-2.5 w-2.5 rounded-full bg-[#e5a952]" />
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                        <span className="h-2 w-12 rounded-full bg-[#f6f1e9]/85" />
                        <span className="h-1.5 w-9 rounded-full bg-[#b9ad9b]/55" />
                        <div className="mt-1 flex items-center gap-1">
                          <span className="h-3 w-8 rounded-full bg-[#e5a952]" />
                          <span className="h-3 w-5 rounded-full bg-[#24211d]" />
                        </div>
                      </div>
                    </div>
                  )}
                  {theme.id === 'cassette' && (
                    <div className="flex h-full flex-col justify-between rounded-lg bg-[#1c1e22] p-1.5 shadow-inner">
                      <div className="relative overflow-hidden rounded-[4px] bg-[#ece7da] px-1.5 pt-1.5 pb-1">
                        <span className="absolute inset-x-0 top-0 h-[3px] bg-[#ff5a1f]" />
                        <div className="mb-1 flex items-center justify-between">
                          <span className="h-1.5 w-10 rounded-full bg-[#141517]/75" />
                          <span className="h-1.5 w-4 rounded-full bg-[#ff5a1f]" />
                        </div>
                        <div className="flex h-8 items-center justify-around rounded-[4px] bg-[#101215]">
                          <span className="flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#f4f2ec] bg-[#1c1e22]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#ff5a1f]" />
                          </span>
                          <span className="h-1 w-6 rounded-full bg-[#3b261d]" />
                          <span className="flex h-5 w-5 items-center justify-center rounded-full border-2 border-[#f4f2ec] bg-[#1c1e22]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#ff5a1f]" />
                          </span>
                        </div>
                      </div>
                      <div className="mt-1 flex items-center justify-between px-1">
                        <span className="h-1.5 w-8 rounded-sm bg-[#ff5a1f]" />
                        <span className="h-1.5 w-8 rounded-sm bg-[#ffaa33]/65" />
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-semibold text-[var(--nox-text-primary)]">
                      {theme.name}
                    </span>
                    <p className="text-[10px] font-medium uppercase tracking-wider text-[var(--nox-text-muted)]">
                      {theme.subtitle}
                    </p>
                  </div>
                  {isSelected && (
                    <span className="shrink-0 rounded-full bg-[var(--nox-accent)] px-2 py-0.5 text-[10px] font-semibold text-[var(--nox-text-on-accent)]">
                      Active
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] leading-snug text-[var(--nox-text-secondary)]">
                  {theme.tagline}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Import Music, Demo Pack & Metadata Backup (public-friendly, zero server jargon) */}
      <section className="nox-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--nox-text-primary)]">
              Library, Demo Pack &amp; Backup
            </h2>
            <p className="mt-0.5 text-xs text-[var(--nox-text-secondary)]">
              Import MP3, M4A, WAV, or FLAC files locally, try the CC0 demo pack, or export a privacy-first metadata backup.
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={onTriggerImportFiles}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--nox-accent)] px-4 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)] transition-colors active:scale-[0.98]"
          >
            <Upload size={15} />
            Import Audio Files
          </button>
          <button
            type="button"
            onClick={() => setBackupModalOpen(true)}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] px-4 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)] transition-colors active:scale-[0.98]"
          >
            <FileJson size={15} className="text-[var(--nox-accent)]" />
            Backup &amp; Restore (JSON)
          </button>
          <button
            type="button"
            disabled={isImporting}
            onClick={onLoadTestTracks}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--nox-border)] bg-[var(--nox-bg-elevated)] px-4 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)] transition-colors"
          >
            <Disc3 size={15} className="text-[var(--nox-accent)]" />
            Explore Demo Library
          </button>
          {testTrackCount > 0 && (
            <button
              type="button"
              disabled={isImporting}
              onClick={() => setConfirmRemoveTest(true)}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--nox-border)] bg-[var(--nox-bg-elevated)] px-3.5 text-xs font-medium text-[var(--nox-danger)] hover:bg-[var(--nox-danger-soft)] transition-colors"
            >
              <Trash2 size={14} />
              Clear Demo Tracks ({testTrackCount})
            </button>
          )}
        </div>
        <p className="mt-2.5 text-[11px] text-[var(--nox-text-muted)]">
          Clearing demo tracks removes them from your IndexedDB library, playlists, and extras only (never touches personal tracks). Static bundled CC0 demo assets may remain in the app&apos;s service-worker cache for offline access.
        </p>
      </section>

      {/* 3. Offline Replay Stats & Clean Storage Summary */}
      <section className="nox-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <HardDrive size={17} className="text-[var(--nox-accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--nox-text-primary)]">
                Offline Library &amp; Replay
              </h2>
              <p className="text-xs text-[var(--nox-text-secondary)] tabular-nums">
                {`${pluralize(personalTracks.length, 'personal track')} · ${testTrackCount} demo`}
                {storage ? ` · ${formatBytes(storage.committedAudioBytes)}` : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenStats}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--nox-border)] bg-[var(--nox-bg-elevated)] px-3.5 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)] transition-colors"
          >
            <BarChart3 size={14} className="text-[var(--nox-accent)]" />
            Open Replay Stats
          </button>
        </div>

        {(onOpenGym || onOpenStandBy || onOpenAudioLab || onOpenRadio) && (
          <div className="mt-3 flex flex-wrap gap-2 border-t border-[var(--nox-border-subtle)] pt-3">
            {onOpenAudioLab && (
              <button
                type="button"
                onClick={onOpenAudioLab}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--nox-border)] bg-[var(--nox-bg-elevated)] px-3.5 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)] transition-colors"
              >
                <Sliders size={14} className="text-[var(--nox-accent)]" />
                Audio Lab (EQ / Reverb / Ambient)
              </button>
            )}
            {onOpenRadio && (
              <button
                type="button"
                onClick={onOpenRadio}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-red-500/35 bg-red-500/15 px-3.5 text-xs font-semibold text-red-400 hover:bg-red-500/25 transition-colors"
              >
                <Radio size={14} />
                Live Internet Radio
              </button>
            )}
            {onOpenGym && (
              <button
                type="button"
                onClick={onOpenGym}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--nox-border)] bg-[var(--nox-bg-elevated)] px-3.5 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)] transition-colors"
              >
                <Flame size={14} className="text-[var(--nox-accent)]" />
                Gym / Cycling Mode
              </button>
            )}
            {onOpenStandBy && (
              <button
                type="button"
                onClick={onOpenStandBy}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--nox-border)] bg-[var(--nox-bg-elevated)] px-3.5 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)] transition-colors"
              >
                <Clock size={14} className="text-[var(--nox-accent)]" />
                Desk StandBy Clock
              </button>
            )}
          </div>
        )}

        {storage && storage.usagePercent !== null && (
          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--nox-text-secondary)] tabular-nums">
              <span>
                {formatBytes(storage.usageBytes)} used of {formatBytes(storage.quotaBytes)}
              </span>
              <span>{formatBytes(storage.remainingBytes)} remaining</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--nox-surface-active)]">
              <div
                className={`h-full transition-[width] duration-300 ${
                  storage.warningLevel === 'critical'
                    ? 'bg-[var(--nox-danger)]'
                    : storage.warningLevel === 'low'
                      ? 'bg-[var(--nox-accent)]'
                      : 'bg-[var(--nox-success)]'
                }`}
                style={{ width: `${Math.max(1.5, storage.usagePercent)}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* 4. Advanced / Local PC Sync (optional Windows + Tailscale companion tucked cleanly away) */}
      <section className="nox-card overflow-hidden">
        <button
          type="button"
          onClick={() => setPcSyncOpen((v) => !v)}
          aria-expanded={pcSyncOpen}
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-[var(--nox-surface-hover)] transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <Laptop size={16} className="text-[var(--nox-text-muted)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--nox-text-primary)]">
                Advanced / Local PC Sync
              </h2>
              <p className="text-[11px] text-[var(--nox-text-muted)]">
                Optional personal Windows / Tailscale companion &amp; Exportify CSV Auto-Pilot
              </p>
            </div>
          </div>
          {pcSyncOpen ? (
            <ChevronUp size={17} className="text-[var(--nox-text-muted)]" />
          ) : (
            <ChevronDown size={17} className="text-[var(--nox-text-muted)]" />
          )}
        </button>

        {pcSyncOpen && (
          <div className="space-y-3 border-t border-[var(--nox-border)] px-5 py-4">
            <p className="text-xs leading-relaxed text-[var(--nox-text-secondary)]">
              Not required for normal use. If you self-host Wavdeck&apos;s optional Python companion (`wavdeck_server.py`) on your Windows PC over Tailscale HTTPS, open the sync bridge below to transfer personal files or run Auto-Pilot CSV batches. Sync URLs and tokens are never included in metadata backups.
            </p>
            <button
              type="button"
              onClick={() => setSyncModalOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[var(--nox-accent)] px-4 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)] transition-colors"
            >
              <Laptop size={15} />
              Open Sync from Laptop Bridge
            </button>
          </div>
        )}
      </section>

      {/* 5. Advanced & Diagnostics (collapsed consumer-clean accordion at bottom) */}
      <section className="nox-card overflow-hidden">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          aria-expanded={advancedOpen}
          className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-[var(--nox-surface-hover)] transition-colors"
        >
          <div className="flex items-center gap-2.5">
            <Wrench size={16} className="text-[var(--nox-text-muted)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--nox-text-primary)]">
                Advanced & Diagnostics
              </h2>
              <p className="text-[11px] text-[var(--nox-text-muted)]">
                Storage protection, format support, test tracks, updates & audio log
              </p>
            </div>
          </div>
          {advancedOpen ? (
            <ChevronUp size={17} className="text-[var(--nox-text-muted)]" />
          ) : (
            <ChevronDown size={17} className="text-[var(--nox-text-muted)]" />
          )}
        </button>

        {advancedOpen && (
          <div className="space-y-6 border-t border-[var(--nox-border)] p-5">
            {/* Storage Protection & Cleanup */}
            <div>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold text-[var(--nox-text-primary)]">
                    Storage Protection
                  </h3>
                  <p className="text-[11px] text-[var(--nox-text-secondary)]">
                    IndexedDB retention status and cleanup tools.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void refreshStorage()}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--nox-border)] bg-[var(--nox-bg-elevated)] px-2.5 text-xs font-medium text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)]"
                  >
                    <RefreshCw size={12} />
                    Refresh
                  </button>
                  <button
                    type="button"
                    disabled={requestingPersist || !storage?.persistApiSupported || storage?.persisted === true}
                    onClick={() => void handleRequestPersist()}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[var(--nox-accent)] px-3 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
                  >
                    {storage?.persisted ? (
                      <>
                        <ShieldCheck size={13} />
                        Persistent Granted
                      </>
                    ) : (
                      'Request Persistent Storage'
                    )}
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] p-2.5">
                  <p className="text-[10px] text-[var(--nox-text-muted)]">Persistence</p>
                  <p
                    className={`mt-1 flex items-center gap-1 text-xs font-semibold ${
                      storage?.persisted === true
                        ? 'text-[var(--nox-success)]'
                        : storage?.persisted === false
                          ? 'text-[var(--nox-accent)]'
                          : 'text-[var(--nox-text-secondary)]'
                    }`}
                  >
                    {storage?.persisted === true ? (
                      <>
                        <ShieldCheck size={13} /> Granted
                      </>
                    ) : storage?.persisted === false ? (
                      <>
                        <ShieldAlert size={13} /> Not granted
                      </>
                    ) : (
                      'Unsupported'
                    )}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] p-2.5">
                  <p className="text-[10px] text-[var(--nox-text-muted)]">Usage</p>
                  <p className="mt-1 text-xs font-semibold tabular-nums text-[var(--nox-text-primary)]">
                    {storage ? formatBytes(storage.usageBytes) : '—'}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] p-2.5">
                  <p className="text-[10px] text-[var(--nox-text-muted)]">Quota</p>
                  <p className="mt-1 text-xs font-semibold tabular-nums text-[var(--nox-text-primary)]">
                    {storage ? formatBytes(storage.quotaBytes) : '—'}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] p-2.5">
                  <p className="text-[10px] text-[var(--nox-text-muted)]">Remaining</p>
                  <p className="mt-1 text-xs font-semibold tabular-nums text-[var(--nox-text-primary)]">
                    {storage ? formatBytes(storage.remainingBytes) : '—'}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] px-3 py-2 text-xs">
                <span className="text-[var(--nox-text-secondary)]">
                  Integrity check:{' '}
                  <strong className="text-[var(--nox-text-primary)] tabular-nums">
                    {storage ? `${storage.committedTrackCount} tracks` : '—'}
                  </strong>
                </span>
                <button
                  type="button"
                  disabled={checkingIntegrity}
                  onClick={() => void handleVerifyIntegrity()}
                  className="font-medium text-[var(--nox-accent)] hover:underline"
                >
                  {checkingIntegrity ? 'Checking…' : 'Verify Library Integrity'}
                </button>
              </div>

              {integrityReport && (
                <div className="mt-2 flex items-center gap-2 rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] px-3 py-2 text-xs text-[var(--nox-text-secondary)]">
                  <CheckCircle2
                    size={14}
                    className={
                      integrityReport.missingAudioTrackIds.length === 0
                        ? 'text-[var(--nox-success)]'
                        : 'text-[var(--nox-danger)]'
                    }
                  />
                  <span>
                    Verified <strong>{integrityReport.verifiedTracks}</strong> /{' '}
                    {integrityReport.totalMetadataTracks}. Missing: {integrityReport.missingAudioTrackIds.length}. Orphan: {integrityReport.orphanAudioTrackIds.length}.
                  </span>
                </div>
              )}

              <div className="mt-3 flex items-start gap-2 rounded-xl border border-[var(--nox-accent-border)] bg-[var(--nox-warning-soft)] p-3 text-[11px] leading-relaxed text-[var(--nox-text-secondary)]">
                <Info size={14} className="mt-0.5 shrink-0 text-[var(--nox-accent)]" />
                <p>
                  Persistent storage lowers automatic eviction risk but does{' '}
                  <strong className="text-[var(--nox-text-primary)]">not guarantee permanent retention</strong>. Clearing site data or extreme OS pressure can still remove local audio. Keep backups of original files.
                </p>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={onLoadTestTracks}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--nox-border)] bg-[var(--nox-bg-elevated)] px-3 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                >
                  <Disc3 size={13} className="text-[var(--nox-accent)]" />
                  Explore Demo Library
                </button>
                <button
                  type="button"
                  disabled={testTrackCount === 0 || isImporting}
                  onClick={() => setConfirmRemoveTest(true)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--nox-border)] bg-[var(--nox-bg-elevated)] px-3 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                >
                  <Trash2 size={13} className="text-[var(--nox-accent)]" />
                  Clear Demo Tracks{testTrackCount > 0 ? ` (${testTrackCount})` : ''}
                </button>
                <button
                  type="button"
                  disabled={tracks.length === 0 || isImporting}
                  onClick={() => setConfirmClearLibrary(true)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--nox-danger)]/35 bg-[var(--nox-danger-soft)] px-3 text-xs font-medium text-[var(--nox-danger)] hover:opacity-90"
                >
                  <Trash2 size={13} />
                  Clear Entire Library
                </button>
              </div>

              {largestTracks.length > 0 && (
                <div className="mt-3 rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)]">
                  <div className="flex items-center justify-between border-b border-[var(--nox-border-subtle)] px-3 py-2 text-[11px] font-medium text-[var(--nox-text-muted)]">
                    <span>Largest Tracks on Device</span>
                    <span>Size</span>
                  </div>
                  <ul className="divide-y divide-[var(--nox-border-subtle)]">
                    {displayedStorageTracks.map((t) => (
                      <li
                        key={t.id}
                        className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-[var(--nox-text-primary)]">
                            {t.title}
                          </p>
                          <p className="truncate text-[11px] text-[var(--nox-text-secondary)]">
                            {t.artist} · <span className="uppercase">{t.format}</span>
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="tabular-nums text-[11px] text-[var(--nox-text-muted)]">
                            {formatBytes(t.fileSize)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onRequestDeleteTrack(t)}
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--nox-text-muted)] hover:bg-[var(--nox-danger-soft)] hover:text-[var(--nox-danger)] transition-colors"
                            aria-label={`Delete ${t.title} from device`}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {largestTracks.length > 6 && (
                    <button
                      type="button"
                      onClick={() => setShowAllStorageTracks((v) => !v)}
                      className="w-full border-t border-[var(--nox-border-subtle)] py-2 text-center text-[11px] font-medium text-[var(--nox-accent)] hover:bg-[var(--nox-surface-hover)]"
                    >
                      {showAllStorageTracks ? 'Show top 6' : `Show all ${largestTracks.length} tracks`}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Browser Capabilities & App Updates */}
            <div className="border-t border-[var(--nox-border-subtle)] pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[var(--nox-text-primary)]">
                  Browser Capabilities & Updates
                </h3>
                <button
                  type="button"
                  disabled={pwa.isChecking}
                  onClick={() => void pwa.checkForUpdates()}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-[var(--nox-border)] bg-[var(--nox-bg-elevated)] px-2.5 text-[11px] font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                >
                  <RefreshCw size={12} className={pwa.isChecking ? 'animate-spin' : ''} />
                  Check for Update
                </button>
              </div>

              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <div className="flex items-center justify-between rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] px-3 py-2 text-xs">
                  <span className="text-[var(--nox-text-secondary)]">Media Session API</span>
                  <span className="font-semibold text-[var(--nox-text-primary)]">
                    {mediaSessionSupported ? 'Supported' : 'Not available'}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] px-3 py-2 text-xs">
                  <span className="text-[var(--nox-text-secondary)]">Metadata Web Worker</span>
                  <span className="font-semibold text-[var(--nox-text-primary)]">
                    {workerSupported ? 'Supported' : 'Main-thread fallback'}
                  </span>
                </div>
              </div>

              <div className="mt-2.5 rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] p-3">
                <p className="text-[11px] font-medium text-[var(--nox-text-muted)]">
                  Browser Native Format Support (`HTMLAudioElement.canPlayType`)
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {formatSupport.map((f) => (
                    <span
                      key={f.format}
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                        f.support === 'probably'
                          ? 'border-[rgba(78,173,122,0.3)] bg-[var(--nox-success-soft)] text-[var(--nox-success)]'
                          : f.support === 'maybe'
                            ? 'border-[var(--nox-accent-border)] bg-[var(--nox-warning-soft)] text-[var(--nox-accent)]'
                            : 'border-[var(--nox-border)] bg-[var(--nox-surface)] text-[var(--nox-text-muted)]'
                      }`}
                    >
                      {f.label}: {f.support || 'no'}
                    </span>
                  ))}
                </div>
              </div>

              {pwa.updateAvailableMessage && (
                <p className="mt-2 text-xs text-[var(--nox-text-secondary)]">
                  {pwa.updateAvailableMessage}
                  {pwa.needRefresh && isBusy && ' (Reload deferred while active playback or import is running.)'}
                </p>
              )}
            </div>

            {/* Offline Audio Diagnostics Drawer */}
            <div className="overflow-hidden rounded-xl border border-[var(--nox-border)] bg-[var(--nox-bg-elevated)]">
              <button
                type="button"
                onClick={() => setDiagOpen((v) => !v)}
                aria-expanded={diagOpen}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
              >
                <span>Offline Audio Diagnostics</span>
                {diagOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              </button>

              {diagOpen && (
                <div className="space-y-3 border-t border-[var(--nox-border-subtle)] px-3.5 py-3 text-xs">
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="rounded-lg bg-[var(--nox-surface)] px-2.5 py-2">
                      <span className="text-[var(--nox-text-muted)]">onLine</span>
                      <p className="font-semibold text-[var(--nox-text-primary)]">{String(isOnline)}</p>
                    </div>
                    <div className="rounded-lg bg-[var(--nox-surface)] px-2.5 py-2">
                      <span className="text-[var(--nox-text-muted)]">Service Worker</span>
                      <p className="font-semibold text-[var(--nox-text-primary)]">
                        {swActive === null ? 'Checking…' : swActive ? 'Active' : 'Inactive'}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[var(--nox-surface)] px-2.5 py-2">
                      <span className="text-[var(--nox-text-muted)]">audioSession API</span>
                      <p className="font-semibold text-[var(--nox-text-primary)]">
                        {audioSessionSupported ? `Yes (${audioSessionType ?? 'default'})` : 'Not supported'}
                      </p>
                    </div>
                    <div className="rounded-lg bg-[var(--nox-surface)] px-2.5 py-2">
                      <span className="text-[var(--nox-text-muted)]">Stored Tracks</span>
                      <p className="font-semibold tabular-nums text-[var(--nox-text-primary)]">{tracks.length}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={runningOfflineAudit}
                      onClick={() => void handleRunOfflineAudit()}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[var(--nox-accent)] px-3 text-[11px] font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
                    >
                      <ShieldCheck size={13} />
                      {runningOfflineAudit ? 'Verifying…' : 'Verify Offline Integrity'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopyDiagLog()}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--nox-border)] bg-[var(--nox-surface)] px-3 text-[11px] font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                    >
                      <Copy size={12} />
                      Copy Log
                    </button>
                    {audioLog.length > 0 && (
                      <button
                        type="button"
                        onClick={() => clearAudioEventLog()}
                        className="min-h-[34px] rounded-lg px-2.5 text-[11px] text-[var(--nox-text-muted)] hover:text-[var(--nox-text-primary)]"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  {offlineAudit && (
                    <div className="space-y-1 rounded-lg border border-[var(--nox-border-subtle)] bg-[var(--nox-surface)] p-2.5 text-[11px] text-[var(--nox-text-secondary)]">
                      <p>
                        <strong className="text-[var(--nox-text-primary)]">
                          {offlineAudit.verifiedTracks}/{offlineAudit.totalTracks}
                        </strong>{' '}
                        tracks verified · Missing: {offlineAudit.missingBlobIds.length} · 0-byte:{' '}
                        {offlineAudit.zeroByteBlobIds.length}
                      </p>
                      <p className="break-all font-mono text-[10px] text-[var(--nox-text-muted)]">
                        MIME:{' '}
                        {Object.entries(offlineAudit.mimeSummary)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join(', ') || 'none'}
                      </p>
                    </div>
                  )}

                  <div>
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--nox-text-muted)]">
                      Recent Audio Events ({audioLog.length}/25)
                    </p>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-[var(--nox-border-subtle)] bg-black/40 p-2.5 font-mono text-[10px] leading-relaxed text-[var(--nox-text-secondary)]">
                      {formatAudioEventLog(audioLog)}
                    </pre>
                  </div>
                </div>
              )}
            </div>

            {/* Recent Import History */}
            {recentJobs.length > 0 && (
              <div className="border-t border-[var(--nox-border-subtle)] pt-5">
                <h3 className="text-xs font-semibold text-[var(--nox-text-primary)]">
                  Recent Import History
                </h3>
                <ul className="mt-2.5 space-y-2">
                  {recentJobs.map((job) => (
                    <li
                      key={job.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] px-3 py-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold capitalize text-[var(--nox-text-primary)]">
                          {job.status}
                        </span>
                        <span className="ml-2 text-[var(--nox-text-muted)]">
                          {formatRelativeTime(job.startedAt)}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-3 tabular-nums text-[var(--nox-text-secondary)]">
                        <span className="text-[var(--nox-success)]">{job.importedCount} imported</span>
                        {job.skippedDuplicatesCount > 0 && (
                          <span>{job.skippedDuplicatesCount} dupes</span>
                        )}
                        {job.failedCount > 0 && (
                          <span className="text-[var(--nox-danger)]">{job.failedCount} failed</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmRemoveTest}
        title="Clear demo tracks?"
        message={`This removes ${testTrackCount} isolated CC0 demo ${testTrackCount === 1 ? 'track' : 'tracks'} from your IndexedDB library, playlist references, artwork, and track extras. Your personal imported music will NOT be touched. (Static demo assets may remain in the app's service-worker cache.)`}
        confirmLabel="Clear Demo Tracks"
        destructive
        onConfirm={() => {
          setConfirmRemoveTest(false);
          void onRemoveTestTracks();
        }}
        onCancel={() => setConfirmRemoveTest(false)}
      />

      <BackupRestoreModal
        open={backupModalOpen}
        onClose={() => {
          setBackupModalOpen(false);
          void refreshStorage();
        }}
        onNotify={onNotify}
      />

      <SyncModal
        open={syncModalOpen}
        onClose={() => {
          setSyncModalOpen(false);
          void refreshStorage();
        }}
        onNotify={onNotify}
      />

      <ConfirmDialog
        open={confirmClearLibrary}
        title="Clear entire offline library?"
        message="This removes all locally stored songs, audio Blobs, artwork, playlists, and saved queue state from Wavdeck on this device. Original files stored outside the browser are unaffected."
        confirmLabel="Clear Library"
        destructive
        onConfirm={() => {
          setConfirmClearLibrary(false);
          void onClearEntireLibrary();
        }}
        onCancel={() => setConfirmClearLibrary(false)}
      />
    </div>
  );
}

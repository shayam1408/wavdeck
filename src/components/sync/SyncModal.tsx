import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  HardDrive,
  Laptop,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  backfillMatchingSizeHashes,
  cancelAutoSyncJob,
  classifyRemoteTracks,
  cleanSpotifyUrl,
  deleteSavedPlaylist,
  fetchCsvPlaylistStatus,
  fetchCurrentAutoSyncJob,
  fetchLaptopDiskUsage,
  fetchSavedPlaylists,
  fetchSyncManifest,
  loadSyncConfig,
  reclaimLaptopSpace,
  runAutoTempSyncLoop,
  runSyncDownloads,
  savePlaylistLink,
  saveSyncConfig,
  startAutoPilotJob,
  uploadExportifyCsv,
  type AutoSyncJob,
  type CsvPlaylistStatus,
  type LaptopDiskUsage,
  type MaxTracksOption,
  type SavedPlaylist,
  type SyncBitrate,
  type SyncItemProgress,
  type SyncRunResult,
} from '../../core/sync/syncEngine';
import { estimateStorageQuota } from '../../core/storage/storageManager';
import { getAllTracks } from '../../db/tracksRepo';
import type { ClassifiedSyncTrack } from '../../types/domain';
import { formatBytes, formatDuration, formatRelativeTime } from '../../utils/format';

interface SyncModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const BATCH_OPTIONS: { value: MaxTracksOption; label: string }[] = [
  { value: 25, label: '25 Songs' },
  { value: 50, label: '50 Songs' },
  { value: 0, label: 'All New' },
];

export function SyncModal({ open, onClose, onNotify }: SyncModalProps) {
  const [tab, setTab] = useState<'auto' | 'manual'>('auto');
  const [serverUrl, setServerUrl] = useState('');
  const [token, setToken] = useState('');
  const [connOpen, setConnOpen] = useState(true);
  const [checking, setChecking] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [classified, setClassified] = useState<ClassifiedSyncTrack[] | null>(null);
  const [selectedShas, setSelectedShas] = useState<Set<string>>(new Set());
  const [freeBytes, setFreeBytes] = useState<number | null>(null);
  const [progress, setProgress] = useState<SyncItemProgress[]>([]);
  const [runResult, setRunResult] = useState<SyncRunResult | null>(null);

  // Auto-Pilot Zero-Space state
  const [playlistUrl, setPlaylistUrl] = useState('');
  const [playlistName, setPlaylistName] = useState('');
  const [savedPlaylists, setSavedPlaylists] = useState<SavedPlaylist[]>([]);
  const [savingLink, setSavingLink] = useState(false);
  const [bitrate, setBitrate] = useState<SyncBitrate>(96);
  const [maxTracks, setMaxTracks] = useState<MaxTracksOption>(25);
  const [autoJob, setAutoJob] = useState<AutoSyncJob | null>(null);
  const [autoStatusText, setAutoStatusText] = useState<string | null>(null);
  const [autoChecking, setAutoChecking] = useState(false);

  // Laptop Space Reclaimer state
  const [diskUsage, setDiskUsage] = useState<LaptopDiskUsage | null>(null);
  const [confirmReclaim, setConfirmReclaim] = useState(false);
  const [reclaiming, setReclaiming] = useState(false);

  // Exportify CSV state
  const [csvStatus, setCsvStatus] = useState<CsvPlaylistStatus | null>(null);
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const refreshAutoPilotMeta = useCallback(async (url: string, tok: string) => {
    if (!url.trim() || !tok.trim()) return;
    const [jobRes, plRes, diskRes, csvRes] = await Promise.allSettled([
      fetchCurrentAutoSyncJob(url, tok),
      fetchSavedPlaylists(url, tok),
      fetchLaptopDiskUsage(url, tok),
      fetchCsvPlaylistStatus(url, tok),
    ]);
    if (jobRes.status === 'fulfilled') setAutoJob(jobRes.value);
    if (plRes.status === 'fulfilled') setSavedPlaylists(plRes.value);
    if (diskRes.status === 'fulfilled') setDiskUsage(diskRes.value);
    if (csvRes.status === 'fulfilled') setCsvStatus(csvRes.value);
  }, []);

  useEffect(() => {
    if (!open) return;
    const saved = loadSyncConfig();
    setServerUrl(saved.serverUrl);
    setToken(saved.token);
    setConnOpen(!(saved.serverUrl.trim() && saved.token.trim()));
    setError(null);
    setConfirmReclaim(false);
    void estimateStorageQuota().then((est) => setFreeBytes(est.remainingBytes));
    if (saved.serverUrl && saved.token) {
      void refreshAutoPilotMeta(saved.serverUrl, saved.token);
    }
  }, [open, refreshAutoPilotMeta]);

  const counts = useMemo(() => {
    const c = { saved: 0, possible: 0, new: 0 };
    for (const item of classified ?? []) {
      c[item.classification]++;
    }
    return c;
  }, [classified]);

  const selectedTracks = useMemo(
    () =>
      (classified ?? [])
        .filter((item) => item.classification !== 'saved' && selectedShas.has(item.remote.sha256.toLowerCase()))
        .map((item) => item.remote),
    [classified, selectedShas],
  );

  const totalSelectedBytes = useMemo(
    () => selectedTracks.reduce((sum, t) => sum + t.size, 0),
    [selectedTracks],
  );

  if (!open) return null;

  const persistConnection = () => saveSyncConfig({ serverUrl, token });

  const handleSavePlaylist = async () => {
    setError(null);
    const cleaned = cleanSpotifyUrl(playlistUrl);
    if (!cleaned) {
      setError('Paste a Spotify playlist or song link first.');
      return;
    }
    persistConnection();
    setSavingLink(true);
    try {
      const res = await savePlaylistLink(serverUrl, token, cleaned, playlistName);
      setSavedPlaylists(res.playlists);
      setPlaylistUrl('');
      setPlaylistName('');
      setConnOpen(false);
      onNotify(`Saved "${res.added.name}" for 1-tap sync.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save playlist link.');
    } finally {
      setSavingLink(false);
    }
  };

  const handleDeleteSavedPlaylist = async (pl: SavedPlaylist) => {
    setError(null);
    try {
      const next = await deleteSavedPlaylist(serverUrl, token, pl.id);
      setSavedPlaylists(next);
      onNotify(`Removed "${pl.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove playlist.');
    }
  };

  const handleCsvSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    persistConnection();
    setUploadingCsv(true);
    try {
      const content = await file.text();
      const status = await uploadExportifyCsv(serverUrl, token, content, file.name);
      setCsvStatus(status);
      setConnOpen(false);
      onNotify(`Loaded ${status.totalTracks} songs from CSV (${status.remainingTracks} remaining).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload CSV file.');
    } finally {
      setUploadingCsv(false);
    }
  };

  const runAutoPilot = async (mode: 'link_or_saved' | 'all_saved' | 'csv' | 'resume', resumeJob?: AutoSyncJob) => {
    if (syncing) return;
    setError(null);
    setAutoStatusText(null);
    persistConnection();

    let activeJob: AutoSyncJob | null = resumeJob ?? null;
    if (mode !== 'resume' || !activeJob) {
      setAutoChecking(true);
      try {
        const localTracks = await getAllTracks();
        const knownHashes = localTracks
          .map((t) => t.sha256?.toLowerCase())
          .filter((h): h is string => Boolean(h && h.length === 64));

        if (mode === 'csv') {
          activeJob = await startAutoPilotJob(serverUrl, token, {
            source: 'csv',
            bitrate,
            maxTracks,
            knownHashes,
          });
        } else {
          const cleanedInput = cleanSpotifyUrl(playlistUrl);
          const targetUrls: string[] | 'all_saved' =
            mode === 'all_saved'
              ? 'all_saved'
              : cleanedInput
                ? [cleanedInput]
                : savedPlaylists.length > 0
                  ? 'all_saved'
                  : [];

          if (targetUrls !== 'all_saved' && targetUrls.length === 0) {
            setError('Paste a Spotify/YouTube link, save one, or upload an Exportify CSV first.');
            setAutoChecking(false);
            return;
          }

          activeJob = await startAutoPilotJob(serverUrl, token, {
            source: 'url',
            urls: targetUrls,
            bitrate,
            maxTracks,
            knownHashes,
          });
        }
        setAutoJob(activeJob);
        setConnOpen(false);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to start Auto-Pilot Sync.');
        setAutoChecking(false);
        return;
      } finally {
        setAutoChecking(false);
      }
    }

    setSyncing(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await runAutoTempSyncLoop({
        serverUrl,
        token,
        initialJob: activeJob,
        signal: controller.signal,
        onJobUpdate: (job) => setAutoJob(job),
        onTrackStatus: (msg) => setAutoStatusText(msg),
      });
      setAutoJob(result.lastJob);

      if (result.status === 'paused_background') {
        setAutoStatusText('Paused when app moved to background. Tap Resume to continue safely.');
        onNotify('Auto-Pilot Sync paused. Tap Resume to continue.');
      } else if (result.status === 'cancelled') {
        setAutoStatusText('Paused locally. Tap Resume to continue or Cancel Job to clean laptop temp files.');
      } else if (result.status === 'failed') {
        setError(result.errorMessage || 'Auto-Pilot Sync stopped due to an error.');
      } else {
        const skippedExisting = result.lastJob.skippedExistingCount ?? 0;
        setAutoStatusText(
          `Done! ${result.savedCount} new saved${skippedExisting > 0 ? ` · ${skippedExisting} already synced` : ''}${result.failedCount > 0 ? ` · ${result.failedCount} failed` : ''}.`,
        );
        onNotify(`Auto-Pilot Sync done: ${result.savedCount} new song(s) saved.`);
      }

      const [est] = await Promise.all([
        estimateStorageQuota(),
        refreshAutoPilotMeta(serverUrl, token),
      ]);
      setFreeBytes(est.remainingBytes);
    } finally {
      abortRef.current = null;
      setSyncing(false);
    }
  };

  const handleCancelServerAutoJob = async () => {
    abortRef.current?.abort();
    setError(null);
    setAutoChecking(true);
    try {
      const cancelled = await cancelAutoSyncJob(serverUrl, token);
      setAutoJob(cancelled);
      setAutoStatusText('Job stopped and laptop temp files cleaned.');
      void refreshAutoPilotMeta(serverUrl, token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to stop laptop job.');
    } finally {
      setAutoChecking(false);
    }
  };

  const handleReclaimSpace = async () => {
    setError(null);
    setReclaiming(true);
    try {
      const res = await reclaimLaptopSpace(serverUrl, token);
      setDiskUsage(res.disk);
      setConfirmReclaim(false);
      onNotify(`Freed ${formatBytes(res.freedBytes)} on laptop. Sync history preserved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not free laptop space.');
    } finally {
      setReclaiming(false);
    }
  };

  const handleCheckAndPreview = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setRunResult(null);
    setProgress([]);
    setChecking(true);
    persistConnection();

    try {
      const manifest = await fetchSyncManifest(serverUrl, token);
      const localTracks = await getAllTracks();
      const hydratedLocal = await backfillMatchingSizeHashes(manifest.tracks, localTracks);
      const items = classifyRemoteTracks(manifest.tracks, hydratedLocal);
      setClassified(items);
      const initial = new Set<string>();
      for (const item of items) {
        if (item.classification === 'new') initial.add(item.remote.sha256.toLowerCase());
      }
      setSelectedShas(initial);
      setConnOpen(false);
      const est = await estimateStorageQuota();
      setFreeBytes(est.remainingBytes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect to sync server.');
      setClassified(null);
    } finally {
      setChecking(false);
    }
  };

  const toggleTrack = (sha256: string) => {
    const key = sha256.toLowerCase();
    setSelectedShas((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleStartManualDownload = async () => {
    if (selectedTracks.length === 0 || syncing) return;
    setError(null);
    setRunResult(null);
    setSyncing(true);
    persistConnection();

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await runSyncDownloads({
        serverUrl,
        token,
        tracks: selectedTracks,
        signal: controller.signal,
        onProgress: (items) => setProgress(items),
      });
      setRunResult(result);
      onNotify(
        result.status === 'paused_background'
          ? 'Sync paused in background. Tap Sync again to resume.'
          : result.status === 'cancelled'
            ? 'Sync cancelled. Saved songs remain safely stored.'
            : `Sync complete: ${result.savedCount} saved${result.failedCount > 0 ? `, ${result.failedCount} failed` : ''}.`,
      );
      try {
        const manifest = await fetchSyncManifest(serverUrl, token);
        const localTracks = await getAllTracks();
        const items = classifyRemoteTracks(manifest.tracks, localTracks);
        setClassified(items);
        const nextSel = new Set<string>();
        for (const item of items) {
          if (item.classification === 'new') nextSel.add(item.remote.sha256.toLowerCase());
        }
        setSelectedShas(nextSel);
      } catch {
        // Keep last preview
      }
      const est = await estimateStorageQuota();
      setFreeBytes(est.remainingBytes);
    } finally {
      abortRef.current = null;
      setSyncing(false);
    }
  };

  const progressBySha = new Map(progress.map((p) => [p.sha256, p]));
  const hasResumableAutoJob =
    autoJob !== null &&
    autoJob.jobId !== null &&
    (autoJob.status === 'resolving' || autoJob.status === 'running' || autoJob.stagedTracks.length > 0);

  const laptopTotalMb = diskUsage ? formatBytes(diskUsage.totalBytes) : null;
  const hasConnection = Boolean(serverUrl.trim() && token.trim());

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--nox-overlay)] px-3 pt-[calc(env(safe-area-inset-top,0px)+12px)] pb-[calc(env(safe-area-inset-bottom,0px)+12px)] sm:px-5"
      role="dialog"
      aria-modal="true"
      aria-label="Sync from laptop"
      onClick={() => {
        if (!syncing) onClose();
      }}
    >
      <div
        className="flex max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-24px)] w-full max-w-xl flex-col rounded-2xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--nox-border)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Laptop size={18} className="text-[var(--nox-accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--nox-text-primary)]">
                Sync from Laptop
              </h2>
              <p className="text-[11px] text-[var(--nox-text-secondary)]">
                Zero-space Auto-Pilot sync — skips duplicates automatically.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={syncing}
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--nox-text-muted)] hover:bg-[var(--nox-surface-hover)]"
            aria-label="Close sync modal"
          >
            <X size={16} />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex shrink-0 gap-1.5 border-b border-[var(--nox-border)] px-5 py-2.5">
          <button
            type="button"
            disabled={syncing}
            onClick={() => {
              setTab('auto');
              setError(null);
              if (hasConnection) void refreshAutoPilotMeta(serverUrl, token);
            }}
            className={`min-h-[34px] rounded-lg px-3 text-xs font-medium transition-colors ${
              tab === 'auto'
                ? 'border border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)] text-[var(--nox-accent)]'
                : 'border border-transparent text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface)]'
            }`}
          >
            Auto-Pilot Sync
          </button>
          <button
            type="button"
            disabled={syncing}
            onClick={() => {
              setTab('manual');
              setError(null);
            }}
            className={`min-h-[34px] rounded-lg px-3 text-xs font-medium transition-colors ${
              tab === 'manual'
                ? 'border border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)] text-[var(--nox-accent)]'
                : 'border border-transparent text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface)]'
            }`}
          >
            Manual Library
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-5 py-4">
          {/* Collapsible Laptop Connection Settings */}
          <div className="overflow-hidden rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)]">
            <button
              type="button"
              disabled={syncing}
              onClick={() => setConnOpen((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs"
            >
              <span className="font-medium text-[var(--nox-text-primary)] truncate">
                {hasConnection ? `Laptop: ${serverUrl.replace(/^https?:\/\//, '')}` : 'Connect your laptop'}
              </span>
              <span className="flex shrink-0 items-center gap-1 text-[11px] text-[var(--nox-text-muted)]">
                {connOpen ? 'Hide' : 'Edit'}
                {connOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </span>
            </button>

            {connOpen && (
              <div className="space-y-2.5 border-t border-[var(--nox-border-subtle)] px-3.5 py-3">
                <input
                  type="url"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                  placeholder="https://wavdeck-pc.tail9d7218.ts.net"
                  disabled={syncing}
                  aria-label="Tailscale Server URL"
                  className="min-h-[38px] w-full rounded-lg border border-[var(--nox-border)] bg-[var(--nox-bg-base)] px-3 text-xs text-[var(--nox-text-primary)] placeholder:text-[var(--nox-text-muted)] focus:border-[var(--nox-accent)] focus:outline-none"
                />
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Sync token (from sync-token.txt)"
                  disabled={syncing}
                  autoComplete="off"
                  aria-label="Sync token"
                  className="min-h-[38px] w-full rounded-lg border border-[var(--nox-border)] bg-[var(--nox-bg-base)] px-3 text-xs text-[var(--nox-text-primary)] placeholder:text-[var(--nox-text-muted)] focus:border-[var(--nox-accent)] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => {
                    persistConnection();
                    setConnOpen(false);
                    void refreshAutoPilotMeta(serverUrl, token);
                  }}
                  className="min-h-[34px] rounded-lg bg-[var(--nox-accent)] px-3 text-xs font-semibold text-[var(--nox-text-on-accent)]"
                >
                  Save Connection
                </button>
              </div>
            )}
          </div>

          {tab === 'auto' && (
            <div className="space-y-3.5 min-w-0">
              {/* Hidden Exportify CSV picker */}
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => void handleCsvSelected(e)}
              />

              {/* Exportify CSV Card (Best for 100+ songs — bypasses Spotify 429 completely) */}
              <div className="space-y-2.5 rounded-xl border border-[var(--nox-accent-border)] bg-[var(--nox-surface)] p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-start gap-2">
                    <FileSpreadsheet size={16} className="mt-0.5 shrink-0 text-[var(--nox-accent)]" />
                    <div className="min-w-0">
                      <h3 className="text-xs font-semibold text-[var(--nox-text-primary)]">
                        Import Spotify CSV (Best for 100+ Songs)
                      </h3>
                      <p className="mt-0.5 text-[11px] leading-snug text-[var(--nox-text-secondary)]">
                        Export free at exportify.net → upload once → sync 25 or 50 songs anytime
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={syncing || uploadingCsv}
                    onClick={() => csvInputRef.current?.click()}
                    className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] px-3 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                  >
                    {uploadingCsv ? 'Uploading…' : csvStatus?.loaded ? 'Replace CSV' : 'Upload CSV'}
                  </button>
                </div>

                {csvStatus?.loaded && (
                  <div className="space-y-2 rounded-lg border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] p-3">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[var(--nox-text-primary)] tabular-nums">
                        {csvStatus.totalTracks} songs loaded · {csvStatus.remainingTracks} remaining
                      </p>
                      <p className="truncate text-[10px] text-[var(--nox-text-muted)]">
                        {csvStatus.filename} · {csvStatus.alreadySynced} already synced
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={syncing || autoChecking || csvStatus.remainingTracks === 0}
                      onClick={() => void runAutoPilot('csv')}
                      className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--nox-accent)] px-3 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
                    >
                      <Download size={14} />
                      {csvStatus.remainingTracks === 0
                        ? 'All CSV Songs Synced'
                        : `Sync Next Batch from CSV (${maxTracks === 0 ? 'All New' : `${maxTracks} Songs`})`}
                    </button>
                  </div>
                )}
              </div>

              {/* 1. Saved Playlists & Add Link */}
              <div className="space-y-2.5 rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[var(--nox-text-primary)]">
                    1. Saved Playlists & Add Link
                  </h3>
                  <span className="text-[10px] text-[var(--nox-text-muted)] tabular-nums">
                    iPhone free: {formatBytes(freeBytes)}
                  </span>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="url"
                    value={playlistUrl}
                    onChange={(e) => setPlaylistUrl(e.target.value)}
                    placeholder="Paste Spotify or YouTube playlist link…"
                    disabled={syncing}
                    className="min-h-[40px] flex-1 rounded-lg border border-[var(--nox-border)] bg-[var(--nox-bg-base)] px-3 text-xs text-[var(--nox-text-primary)] placeholder:text-[var(--nox-text-muted)] focus:border-[var(--nox-accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={syncing || savingLink || !playlistUrl.trim()}
                    onClick={() => void handleSavePlaylist()}
                    className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] px-3 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                  >
                    <BookmarkPlus size={14} />
                    {savingLink ? 'Saving…' : 'Save'}
                  </button>
                </div>

                {playlistUrl.trim() && (
                  <input
                    type="text"
                    value={playlistName}
                    onChange={(e) => setPlaylistName(e.target.value)}
                    placeholder="Optional label (e.g., Gym Mix)"
                    disabled={syncing}
                    className="min-h-[36px] w-full rounded-lg border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-base)] px-3 text-xs text-[var(--nox-text-primary)] placeholder:text-[var(--nox-text-muted)] focus:border-[var(--nox-accent)] focus:outline-none"
                  />
                )}

                {savedPlaylists.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {savedPlaylists.map((pl) => (
                      <div
                        key={pl.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-[var(--nox-text-primary)]">{pl.name}</p>
                          <p className="truncate text-[10px] text-[var(--nox-text-muted)]">
                            {pl.lastSyncedAt ? `Synced ${formatRelativeTime(Date.parse(pl.lastSyncedAt))}` : 'Ready to sync'}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={syncing}
                          onClick={() => void handleDeleteSavedPlaylist(pl)}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--nox-text-muted)] hover:bg-[var(--nox-danger-soft)] hover:text-[var(--nox-danger)]"
                          aria-label={`Remove ${pl.name}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      disabled={syncing || autoChecking}
                      onClick={() => void runAutoPilot('all_saved')}
                      className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)] px-3 text-xs font-semibold text-[var(--nox-accent)] hover:opacity-95"
                    >
                      <RefreshCw size={13} />
                      Sync New Updates ({savedPlaylists.length} saved)
                    </button>
                  </div>
                )}
              </div>

              {/* 2. Quick Batch Controls & Start Auto-Pilot */}
              <div className="space-y-3 rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] p-4">
                <h3 className="text-xs font-semibold text-[var(--nox-text-primary)]">
                  2. Quick Batch & Start
                </h3>

                <div className="flex flex-wrap gap-1.5">
                  {BATCH_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={syncing}
                      onClick={() => setMaxTracks(opt.value)}
                      className={`min-h-[34px] rounded-full px-3 text-xs font-medium transition-colors ${
                        maxTracks === opt.value
                          ? 'bg-[var(--nox-accent)] text-[var(--nox-text-on-accent)]'
                          : 'border border-[var(--nox-border)] bg-[var(--nox-bg-base)] text-[var(--nox-text-secondary)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {([96, 128] as const).map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      disabled={syncing}
                      onClick={() => setBitrate(rate)}
                      className={`min-h-[34px] rounded-full px-3 text-xs font-medium transition-colors ${
                        bitrate === rate
                          ? 'border border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)] text-[var(--nox-accent)]'
                          : 'border border-[var(--nox-border)] bg-[var(--nox-bg-base)] text-[var(--nox-text-secondary)]'
                      }`}
                    >
                      {rate === 96 ? '96 kbps (Saves Space)' : '128 kbps'}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {!syncing ? (
                    <>
                      <button
                        type="button"
                        disabled={autoChecking}
                        onClick={() => void runAutoPilot('link_or_saved')}
                        className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--nox-accent)] px-4 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
                      >
                        <Download size={15} />
                        Start Auto-Pilot Sync
                      </button>
                      {hasResumableAutoJob && autoJob && (
                        <button
                          type="button"
                          disabled={autoChecking}
                          onClick={() => void runAutoPilot('resume', autoJob)}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)] px-3.5 text-xs font-semibold text-[var(--nox-accent)]"
                        >
                          Resume ({autoJob.completedCount}/{autoJob.totalCount || '?'})
                        </button>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="inline-flex min-h-[42px] flex-1 items-center justify-center rounded-xl border border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)] px-4 text-xs font-semibold text-[var(--nox-accent)]"
                    >
                      Pause Sync
                    </button>
                  )}

                  {hasResumableAutoJob && (
                    <button
                      type="button"
                      disabled={autoChecking}
                      onClick={() => void handleCancelServerAutoJob()}
                      className="inline-flex min-h-[42px] items-center rounded-xl border border-[var(--nox-danger)]/40 bg-[var(--nox-danger-soft)] px-3 text-xs font-medium text-[var(--nox-danger)]"
                    >
                      Stop Job
                    </button>
                  )}
                </div>

                {/* Live track-by-track progress */}
                {autoJob && autoJob.jobId && (
                  <div className="space-y-2 rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-bg-elevated)] p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--nox-text-primary)] tabular-nums">
                        {autoJob.completedCount} / {autoJob.totalCount || '?'} saved
                      </span>
                      <span className="text-[11px] text-[var(--nox-text-secondary)]">
                        {autoJob.skippedExistingCount ? `${autoJob.skippedExistingCount} skipped · ` : ''}
                        {autoJob.bitrate} kbps
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--nox-surface-active)]">
                      <div
                        className="h-full bg-[var(--nox-accent)] transition-[width] duration-200"
                        style={{
                          width: `${
                            autoJob.totalCount > 0
                              ? Math.min(100, (autoJob.completedCount / autoJob.totalCount) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                    <p className="flex items-start gap-1.5 text-[11px] text-[var(--nox-text-primary)] min-w-0">
                      {syncing && <Loader2 size={12} className="mt-0.5 shrink-0 animate-spin text-[var(--nox-accent)]" />}
                      <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{autoStatusText || autoJob.message}</span>
                    </p>
                    {(autoJob.recentLogs?.length ?? 0) > 1 && (
                      <ul className="max-h-24 space-y-0.5 overflow-x-hidden overflow-y-auto border-t border-[var(--nox-border-subtle)] pt-1.5 text-[10px] text-[var(--nox-text-muted)]">
                        {autoJob.recentLogs?.slice(-5).map((line, i) => (
                          <li key={i} className="break-words [overflow-wrap:anywhere]">{line}</li>
                        ))}
                      </ul>
                    )}
                    {autoJob.errors.length > 0 && (
                      <ul className="max-h-28 space-y-1 overflow-x-hidden overflow-y-auto border-t border-[var(--nox-border-subtle)] pt-2 text-[11px] text-[var(--nox-danger)]">
                        {autoJob.errors.map((err, i) => (
                          <li key={`${err.trackId}-${i}`} className="break-words [overflow-wrap:anywhere]">
                            <strong>{err.title}:</strong> {err.error}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {/* 3. Laptop Space Card */}
              <div className="space-y-2.5 rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <HardDrive size={15} className="text-[var(--nox-accent)]" />
                    <div>
                      <p className="text-xs font-semibold text-[var(--nox-text-primary)] tabular-nums">
                        Laptop storage used: {laptopTotalMb ?? '—'}
                      </p>
                      <p className="text-[10px] text-[var(--nox-text-muted)] tabular-nums">
                        {diskUsage
                          ? `${diskUsage.libraryFiles} library · ${diskUsage.stagingFiles} temp · ${diskUsage.historyCount} remembered`
                          : 'Tap refresh to check laptop space'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={syncing || reclaiming || !hasConnection}
                      onClick={() => void refreshAutoPilotMeta(serverUrl, token)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--nox-border)] text-[var(--nox-text-muted)] hover:text-[var(--nox-text-primary)]"
                      aria-label="Refresh laptop storage"
                    >
                      <RefreshCw size={12} />
                    </button>
                    <button
                      type="button"
                      disabled={syncing || reclaiming || !diskUsage || diskUsage.totalBytes === 0}
                      onClick={() => setConfirmReclaim(true)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] px-3 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                    >
                      <Trash2 size={12} />
                      Free Laptop Space
                    </button>
                  </div>
                </div>

                {confirmReclaim && (
                  <div className="space-y-2 rounded-lg border border-[var(--nox-accent-border)] bg-[var(--nox-warning-soft)] p-3 text-[11px] text-[var(--nox-text-primary)]">
                    <p>
                      Only tap after songs are on your iPhone — keeps history so they won&apos;t re-download.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={reclaiming}
                        onClick={() => void handleReclaimSpace()}
                        className="min-h-[34px] rounded-lg bg-[var(--nox-accent)] px-3 text-xs font-semibold text-[var(--nox-text-on-accent)]"
                      >
                        {reclaiming ? 'Freeing…' : 'Confirm & Free Space'}
                      </button>
                      <button
                        type="button"
                        disabled={reclaiming}
                        onClick={() => setConfirmReclaim(false)}
                        className="min-h-[34px] rounded-lg border border-[var(--nox-border)] px-3 text-xs text-[var(--nox-text-secondary)]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Secondary Manual Library Sync Tab */}
          {tab === 'manual' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={checking || syncing}
                  onClick={() => void handleCheckAndPreview()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--nox-border-strong)] bg-[var(--nox-surface)] px-3.5 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
                >
                  <RefreshCw size={13} className={checking ? 'animate-spin' : ''} />
                  {checking ? 'Checking…' : 'Check Connection & Preview'}
                </button>
                <span className="text-[11px] text-[var(--nox-text-muted)] tabular-nums">
                  iPhone free: {formatBytes(freeBytes)}
                </span>
              </div>

              {runResult && (
                <div className="flex items-start gap-2 rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] p-3 text-xs text-[var(--nox-text-secondary)]">
                  <CheckCircle2
                    size={15}
                    className={`mt-0.5 shrink-0 ${
                      runResult.status === 'completed' && runResult.failedCount === 0
                        ? 'text-[var(--nox-success)]'
                        : 'text-[var(--nox-accent)]'
                    }`}
                  />
                  <div>
                    <p className="font-medium text-[var(--nox-text-primary)]">
                      {runResult.status === 'paused_background'
                        ? 'Sync paused when app went to background'
                        : runResult.status === 'cancelled'
                          ? 'Sync cancelled'
                          : 'Sync finished'}
                    </p>
                    <p className="mt-0.5 tabular-nums">
                      {runResult.savedCount} saved · {runResult.skippedCount} skipped · {runResult.failedCount} failed
                    </p>
                  </div>
                </div>
              )}

              {classified && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
                    <span className="rounded-full border border-[var(--nox-accent-border)] bg-[var(--nox-accent-soft)] px-2.5 py-0.5 text-[var(--nox-accent)] tabular-nums">
                      {counts.new} New
                    </span>
                    <span className="rounded-full border border-[var(--nox-border)] bg-[var(--nox-surface)] px-2.5 py-0.5 text-[var(--nox-text-secondary)] tabular-nums">
                      {counts.possible} Possibly saved
                    </span>
                    <span className="rounded-full border border-[rgba(78,173,122,0.3)] bg-[var(--nox-success-soft)] px-2.5 py-0.5 text-[var(--nox-success)] tabular-nums">
                      {counts.saved} Saved
                    </span>
                  </div>

                  {classified.length === 0 ? (
                    <p className="rounded-xl border border-[var(--nox-border-subtle)] bg-[var(--nox-surface)] py-8 text-center text-xs text-[var(--nox-text-muted)]">
                      Laptop library is empty (history is still preserved).
                    </p>
                  ) : (
                    <ul className="max-h-64 divide-y divide-[var(--nox-border-subtle)] overflow-y-auto rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)]">
                      {classified.map((item) => {
                        const sha = item.remote.sha256.toLowerCase();
                        const checked = item.classification !== 'saved' && selectedShas.has(sha);
                        const p = progressBySha.get(sha);
                        return (
                          <li key={sha} className="flex items-start gap-3 px-3.5 py-2.5 text-xs">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={item.classification === 'saved' || syncing}
                              onChange={() => toggleTrack(sha)}
                              className="mt-1 h-4 w-4 accent-[var(--nox-accent)]"
                              aria-label={`Select ${item.remote.title}`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-2">
                                <p className="truncate font-medium text-[var(--nox-text-primary)]">{item.remote.title}</p>
                                <span className="shrink-0 text-[11px] text-[var(--nox-text-muted)] tabular-nums">{formatBytes(item.remote.size)}</span>
                              </div>
                              <p className="truncate text-[11px] text-[var(--nox-text-secondary)]">
                                {item.remote.artist} · {formatDuration(item.remote.duration)} ·{' '}
                                <span className="uppercase">{item.remote.ext.replace('.', '')}</span>
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px]">
                                {item.classification === 'saved' && (
                                  <span className="font-semibold text-[var(--nox-success)]">Saved on device</span>
                                )}
                                {item.classification === 'possible' && (
                                  <span className="text-[var(--nox-accent)]">
                                    Possibly saved (matches &ldquo;{item.matchedLocalTitle}&rdquo;)
                                  </span>
                                )}
                                {p?.status === 'saved' && (
                                  <span className="font-semibold text-[var(--nox-success)]">Verified &amp; saved</span>
                                )}
                                {p?.status === 'failed' && (
                                  <span className="text-[var(--nox-danger)]">{p.error}</span>
                                )}
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="flex min-w-0 items-start gap-2 rounded-xl border border-[var(--nox-danger)]/35 bg-[var(--nox-danger-soft)] p-3 text-xs text-[var(--nox-text-primary)] overflow-hidden">
              <AlertTriangle size={15} className="mt-0.5 shrink-0 text-[var(--nox-danger)]" />
              <p className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">{error}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--nox-border)] px-5 py-3.5">
          <p className="text-[11px] text-[var(--nox-text-muted)]">
            {syncing ? 'Keep Wavdeck open while syncing.' : tab === 'auto' ? 'Tracks delete from laptop only after verified save.' : 'Preview never downloads audio automatically.'}
          </p>
          {tab === 'manual' && (
            <div className="flex items-center gap-2">
              {syncing ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="min-h-[38px] rounded-lg border border-[var(--nox-danger)]/40 bg-[var(--nox-danger-soft)] px-4 text-xs font-semibold text-[var(--nox-danger)]"
                >
                  Cancel
                </button>
              ) : (
                <button
                  type="button"
                  disabled={selectedTracks.length === 0 || checking}
                  onClick={() => void handleStartManualDownload()}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[var(--nox-accent)] px-4 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
                >
                  <Download size={14} />
                  Download {selectedTracks.length} {selectedTracks.length === 1 ? 'song' : 'songs'} ({formatBytes(totalSelectedBytes)})
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

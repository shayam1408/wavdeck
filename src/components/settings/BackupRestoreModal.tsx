import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileJson,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  applyMetadataRestore,
  buildMetadataBackup,
  buildRestorePreview,
  parseAndValidateBackup,
  type RestoreApplyResult,
  type RestorePreviewSummary,
  type WavdeckMetadataBackup,
} from '../../core/backup/metadataBackup';
import { formatDuration } from '../../utils/format';

interface BackupRestoreModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export function BackupRestoreModal({
  open,
  onClose,
  onNotify,
}: BackupRestoreModalProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsedBackup, setParsedBackup] = useState<WavdeckMetadataBackup | null>(null);
  const [preview, setPreview] = useState<RestorePreviewSummary | null>(null);
  const [confirmedCandidates, setConfirmedCandidates] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const [result, setResult] = useState<RestoreApplyResult | null>(null);

  if (!open) return null;

  const resetRestoreState = () => {
    setError(null);
    setParsedBackup(null);
    setPreview(null);
    setConfirmedCandidates(new Set());
    setResult(null);
  };

  const handleExport = async () => {
    setExporting(true);
    setError(null);
    try {
      const backup = await buildMetadataBackup();
      const json = JSON.stringify(backup, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wavdeck-metadata-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onNotify(`Exported metadata backup (${backup.tracks.length} personal tracks).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export backup.');
    } finally {
      setExporting(false);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    resetRestoreState();
    try {
      const raw = await file.text();
      const parsed = parseAndValidateBackup(raw);
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      const nextPreview = await buildRestorePreview(parsed.backup);
      setParsedBackup(parsed.backup);
      setPreview(nextPreview);
      // Manual candidates remain UNCHECKED by default (never silently auto-attached)
      setConfirmedCandidates(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to read backup file.');
    }
  };

  const toggleCandidate = (backupTrackId: string) => {
    setConfirmedCandidates((prev) => {
      const next = new Set(prev);
      if (next.has(backupTrackId)) next.delete(backupTrackId);
      else next.add(backupTrackId);
      return next;
    });
  };

  const handleApplyRestore = async () => {
    if (!parsedBackup || !preview) return;
    setApplying(true);
    setError(null);
    try {
      const res = await applyMetadataRestore(
        parsedBackup,
        preview,
        confirmedCandidates,
      );
      setResult(res);
      onNotify(
        `Restored ${res.playlistsRestored} playlist(s) and updated ${res.matchedTracksUpdated} track(s).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-2 sm:items-center sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Metadata Backup and Restore"
      onClick={onClose}
    >
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => void handleFileSelected(e)}
      />

      <div
        className="flex max-h-[calc(100dvh-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px)-18px)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] text-[var(--nox-text-primary)] shadow-2xl nox-glass-surface"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 border-b border-[var(--nox-border)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--nox-accent-soft)] text-[var(--nox-accent)]">
              <FileJson size={16} />
            </span>
            <div>
              <h2 className="text-sm font-bold">Metadata &amp; Library State Backup</h2>
              <p className="text-[11px] text-[var(--nox-text-secondary)]">
                Schema v1 · Audio Blobs stay local · Zero sync URLs or tokens exported
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--nox-text-muted)] hover:bg-[var(--nox-surface-hover)]"
            aria-label="Close backup dialog"
          >
            <X size={17} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 pb-[calc(env(safe-area-inset-bottom,0px)+18px)]">
          {/* Privacy note */}
          <div className="flex items-start gap-2.5 rounded-xl border border-[var(--nox-border)] bg-[var(--nox-surface)] p-3 text-[11px] leading-relaxed text-[var(--nox-text-secondary)]">
            <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[var(--nox-accent)]" />
            <p>
              Exports <strong className="text-[var(--nox-text-primary)]">metadata only</strong>: track manifest (UUIDs &amp; SHA-256), playlists, mood tags, `.lrc` lyrics, PR Beat-Drop bookmarks, Replay stats, and safe UI preferences. Private server URLs, Tailscale IPs, tokens, and demo tracks are{' '}
              <strong className="text-[var(--nox-text-primary)]">never</strong> included.
            </p>
          </div>

          {/* Primary actions */}
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExport()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--nox-accent)] px-4 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
            >
              <Download size={15} />
              {exporting ? 'Exporting…' : 'Export JSON Backup'}
            </button>
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--nox-border-strong)] bg-[var(--nox-surface)] px-4 text-xs font-medium text-[var(--nox-text-primary)] hover:bg-[var(--nox-surface-hover)]"
            >
              <Upload size={15} />
              Preview Backup File…
            </button>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-[var(--nox-danger)]/35 bg-[var(--nox-danger-soft)] p-3 text-xs text-[var(--nox-danger)] break-words">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <p>{error}</p>
            </div>
          )}

          {result && (
            <div className="flex items-start gap-2 rounded-xl border border-[rgba(78,173,122,0.35)] bg-[var(--nox-success-soft)] p-3 text-xs text-[var(--nox-success)]">
              <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
              <div>
                <p className="font-semibold">Restore complete (idempotent, zero audio wiped).</p>
                <p className="mt-0.5 text-[11px] text-[var(--nox-text-primary)]">
                  Updated {result.matchedTracksUpdated} track(s) ({result.remappedTrackCount} ID-remapped), restored {result.playlistsRestored} playlist(s), preserved {result.missingPlaylistEntriesPreserved} missing-audio playlist item(s).
                </p>
              </div>
            </div>
          )}

          {/* Restore Preview */}
          {preview && parsedBackup && !result && (
            <div className="space-y-3 rounded-2xl border border-[var(--nox-border)] bg-[var(--nox-surface)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--nox-text-primary)]">
                    Restore Preview
                  </h3>
                  <p className="text-[11px] text-[var(--nox-text-muted)]">
                    Backup v{parsedBackup.appVersion} · {parsedBackup.exportedAt.slice(0, 10)} · {preview.playlistCount} playlist(s), {preview.lyricsCount} lyric(s), {preview.moodCount} mood-tagged, {preview.bookmarkCount} bookmark(s)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={resetRestoreState}
                  className="text-[11px] text-[var(--nox-text-muted)] hover:text-[var(--nox-text-primary)]"
                >
                  Clear
                </button>
              </div>

              {/* Counts summary */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-[11px]">
                <div className="rounded-xl bg-[var(--nox-bg-elevated)] p-2.5">
                  <p className="text-[var(--nox-text-muted)]">SHA-256 Match</p>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-[var(--nox-success)]">
                    {preview.exactShaMatches.length}
                  </p>
                </div>
                <div className="rounded-xl bg-[var(--nox-bg-elevated)] p-2.5">
                  <p className="text-[var(--nox-text-muted)]">UUID Match</p>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-[var(--nox-text-primary)]">
                    {preview.uuidMatches.length}
                  </p>
                </div>
                <div className="rounded-xl bg-[var(--nox-bg-elevated)] p-2.5">
                  <p className="text-[var(--nox-text-muted)]">Manual Check</p>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-[var(--nox-accent)]">
                    {preview.manualCandidates.length}
                  </p>
                </div>
                <div className="rounded-xl bg-[var(--nox-bg-elevated)] p-2.5">
                  <p className="text-[var(--nox-text-muted)]">Missing Audio</p>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-[var(--nox-danger)]">
                    {preview.missingAudio.length}
                  </p>
                </div>
              </div>

              {/* Manual confirmation candidates (UNCHECKED by default) */}
              {preview.manualCandidates.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[var(--nox-accent)]">
                    Title + Artist matches (unchecked by default — confirm manually):
                  </p>
                  <ul className="max-h-36 space-y-1 overflow-y-auto">
                    {preview.manualCandidates.map((item) => {
                      const checked = confirmedCandidates.has(item.backupTrack.id);
                      return (
                        <li key={item.backupTrack.id}>
                          <label className="flex cursor-pointer items-center gap-2.5 rounded-lg bg-[var(--nox-bg-elevated)] px-2.5 py-2 text-xs">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleCandidate(item.backupTrack.id)}
                              className="h-4 w-4 accent-[var(--nox-accent)]"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium">
                                {item.backupTrack.title} — {item.backupTrack.artist}
                              </p>
                              <p className="truncate text-[10px] text-[var(--nox-text-muted)]">
                                Local: {item.matchedLocalTrack?.originalFilename} ({formatDuration(item.matchedLocalTrack?.duration ?? 0)})
                              </p>
                            </div>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {/* Missing audio preview */}
              {preview.missingAudio.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold text-[var(--nox-text-secondary)]">
                    Missing offline audio (preserved safely as disabled playlist entries — no ghost tracks created):
                  </p>
                  <ul className="max-h-28 space-y-1 overflow-y-auto text-[11px] text-[var(--nox-text-muted)]">
                    {preview.missingAudio.slice(0, 12).map((m) => (
                      <li key={m.backupTrack.id} className="truncate rounded-md bg-[var(--nox-bg-elevated)] px-2.5 py-1">
                        {m.backupTrack.title} — {m.backupTrack.artist}
                      </li>
                    ))}
                    {preview.missingAudio.length > 12 && (
                      <li className="px-2.5 text-[10px]">
                        +{preview.missingAudio.length - 12} more missing track(s)
                      </li>
                    )}
                  </ul>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={resetRestoreState}
                  className="min-h-[38px] rounded-xl border border-[var(--nox-border)] px-3.5 text-xs text-[var(--nox-text-secondary)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={applying}
                  onClick={() => void handleApplyRestore()}
                  className="min-h-[38px] rounded-xl bg-[var(--nox-accent)] px-4 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)]"
                >
                  {applying ? 'Applying…' : 'Apply Safe Restore'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

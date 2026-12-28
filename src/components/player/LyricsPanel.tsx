import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Pencil, Trash2, Upload, X } from 'lucide-react';
import { getAudioEngine } from '../../core/audio/audioEngine';
import {
  clearTrackLyrics,
  getTrackLyrics,
  setTrackLyrics,
  subscribeTrackExtras,
} from '../../core/library/trackExtras';
import { findActiveLyricIndex, parseLyrics } from '../../core/lyrics/lrcParser';
import { usePlayerTime } from '../../hooks/usePlayer';
import type { Track } from '../../types/domain';
import { formatDuration } from '../../utils/format';

interface LyricsPanelProps {
  open: boolean;
  track: Track;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

/**
 * Synced offline `.lrc` / plain lyrics drawer for Now Playing.
 * Auto-scrolls the active line synced to `usePlayerTime()` with tap-a-line-to-seek.
 * 100% offline — stored locally in `wavdeck.trackExtras`.
 */
export function LyricsPanel({ open, track, onClose, onNotify }: LyricsPanelProps) {
  const engine = getAudioEngine();
  const { currentTime } = usePlayerTime();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);

  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  useEffect(() => subscribeTrackExtras(() => setVersion((v) => v + 1)), []);

  const rawLyrics = useMemo(() => {
    void version;
    return getTrackLyrics(track.id);
  }, [track.id, version]);

  const parsed = useMemo(() => parseLyrics(rawLyrics), [rawLyrics]);
  const activeIdx = useMemo(
    () => (parsed.synced ? findActiveLyricIndex(parsed.lines, currentTime) : -1),
    [parsed.synced, parsed.lines, currentTime],
  );

  useEffect(() => {
    if (!open || editing || activeIdx < 0) return;
    activeLineRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [open, editing, activeIdx]);

  useEffect(() => {
    if (open) {
      setDraft(rawLyrics);
      setEditing(false);
    }
  }, [open, track.id, rawLyrics]);

  if (!open) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setTrackLyrics(track.id, text);
      setEditing(false);
      onNotify?.(`Attached lyrics from ${file.name}`);
    } catch {
      onNotify?.('Could not read lyrics file.');
    }
  };

  const handleSaveDraft = () => {
    setTrackLyrics(track.id, draft);
    setEditing(false);
    onNotify?.('Saved lyrics offline for this track.');
  };

  const handleClear = () => {
    clearTrackLyrics(track.id);
    setDraft('');
    setEditing(false);
    onNotify?.('Removed saved lyrics.');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/92 backdrop-blur-2xl pt-[calc(env(safe-area-inset-top,0px)+12px)] pb-[calc(env(safe-area-inset-bottom,0px)+16px)] px-5 text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Synced Offline Lyrics"
    >
      <input
        ref={fileRef}
        type="file"
        accept=".lrc,.txt,text/plain"
        className="hidden"
        onChange={(e) => void handleFileChange(e)}
      />

      {/* Header */}
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[var(--nox-accent)]">
            {parsed.synced ? 'Synced .LRC Lyrics' : 'Offline Lyrics'}
          </p>
          <p className="truncate text-sm font-bold text-white">{track.title}</p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="inline-flex h-9 items-center gap-1 rounded-full bg-white/10 px-3 text-xs font-medium text-white hover:bg-white/20"
            title="Attach .lrc or .txt file"
          >
            <Upload size={13} />
            .LRC
          </button>
          <button
            type="button"
            onClick={() => {
              setDraft(rawLyrics);
              setEditing((v) => !v);
            }}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
            aria-label={editing ? 'Close editor' : 'Edit or paste lyrics'}
          >
            <Pencil size={14} />
          </button>
          {rawLyrics && (
            <button
              type="button"
              onClick={handleClear}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white/70 hover:bg-red-500/20 hover:text-red-400"
              aria-label="Clear lyrics"
            >
              <Trash2 size={14} />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            aria-label="Close lyrics"
          >
            <X size={17} />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col overflow-y-auto py-5">
        {editing ? (
          <div className="flex flex-1 flex-col gap-3">
            <p className="text-xs text-white/60">
              Paste timestamped <code className="text-[var(--nox-accent)]">[00:12.50]</code> `.lrc` lyrics or plain text. Saved strictly on this device.
            </p>
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={'[00:00.00] First line\n[00:04.20] Second line...'}
              className="min-h-[260px] flex-1 resize-none rounded-2xl border border-white/15 bg-white/5 p-4 font-mono text-xs leading-relaxed text-white placeholder:text-white/30 focus:border-[var(--nox-accent)] focus:outline-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="min-h-[40px] rounded-full bg-white/10 px-4 text-xs font-semibold text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveDraft}
                className="min-h-[40px] rounded-full bg-[var(--nox-accent)] px-5 text-xs font-bold text-[var(--nox-text-on-accent)]"
              >
                Save Lyrics
              </button>
            </div>
          </div>
        ) : parsed.lines.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center text-center px-6">
            <FileText size={38} className="text-white/30" />
            <p className="mt-3 text-base font-bold text-white">No offline lyrics attached</p>
            <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-white/55">
              Attach a timestamped <code className="text-white/80">.lrc</code> file for Apple-Music-style auto-scroll and tap-to-seek, or paste lyrics manually.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-[var(--nox-accent)] px-5 text-xs font-bold text-[var(--nox-text-on-accent)]"
              >
                <Upload size={14} />
                Attach .LRC File
              </button>
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-white/12 px-5 text-xs font-semibold text-white"
              >
                <Pencil size={14} />
                Paste Lyrics
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 py-8">
            {parsed.lines.map((line, i) => {
              const isActive = parsed.synced && i === activeIdx;
              const isPast = parsed.synced && activeIdx >= 0 && i < activeIdx;
              return (
                <button
                  key={`${i}-${line.timeSec ?? 'p'}`}
                  ref={isActive ? activeLineRef : undefined}
                  type="button"
                  disabled={!parsed.synced || line.timeSec === null}
                  onClick={() => {
                    if (line.timeSec !== null) engine.seek(line.timeSec);
                  }}
                  className={`block w-full text-left transition-all duration-300 disabled:cursor-default disabled:opacity-100 ${
                    isActive
                      ? 'text-[26px] font-extrabold leading-tight text-white scale-[1.01] origin-left'
                      : isPast
                        ? 'text-xl font-bold leading-snug text-white/38 hover:text-white/75'
                        : 'text-xl font-bold leading-snug text-white/55 hover:text-white/85'
                  }`}
                >
                  {parsed.synced && line.timeSec !== null && isActive && (
                    <span className="mb-0.5 block font-mono text-[10px] font-medium tabular-nums text-[var(--nox-accent)]">
                      {formatDuration(line.timeSec)}
                    </span>
                  )}
                  {line.text}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

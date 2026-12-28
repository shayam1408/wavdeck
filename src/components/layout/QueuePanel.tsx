import { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, GripVertical, Trash2, X } from 'lucide-react';
import { getAudioEngine } from '../../core/audio/audioEngine';
import { usePlayerSnapshot } from '../../hooks/usePlayer';
import type { Track } from '../../types/domain';
import { formatDuration } from '../../utils/format';
import { ArtworkImage } from '../common/ArtworkImage';

interface QueuePanelProps {
  open: boolean;
  onClose: () => void;
  tracksById: Map<string, Track>;
}

export function QueuePanel({ open, onClose, tracksById }: QueuePanelProps) {
  const player = usePlayerSnapshot();
  const engine = getAudioEngine();
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dropIdx, setDropIdx] = useState<number | null>(null);
  const pointerActiveRef = useRef<number | null>(null);
  const rowRefs = useRef<Map<number, HTMLLIElement>>(new Map());

  const findIndexAtClientY = (clientY: number): number | null => {
    for (const [idx, el] of rowRefs.current.entries()) {
      const rect = el.getBoundingClientRect();
      if (clientY >= rect.top && clientY <= rect.bottom) return idx;
    }
    return null;
  };

  const queueEntries = useMemo(
    () =>
      player.queue.map((item, idx) => ({
        ...item,
        index: idx,
        track: tracksById.get(item.trackId) ?? null,
      })),
    [player.queue, tracksById],
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[var(--nox-overlay)] lg:bg-transparent lg:pointer-events-none"
      onClick={onClose}
    >
      <aside
        className="pointer-events-auto flex h-full w-full max-w-sm flex-col border-l border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] shadow-2xl pt-[var(--nox-safe-top)] pb-[var(--nox-safe-bottom)] lg:pb-[var(--nox-player-bar-height)]"
        onClick={(e) => e.stopPropagation()}
        aria-label="Up Next Queue"
      >
        <div className="flex items-center justify-between border-b border-[var(--nox-border)] px-4 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-[var(--nox-text-primary)]">
              Up Next
            </h2>
            <p className="text-[11px] text-[var(--nox-text-secondary)]">
              {player.sourceContext.label
                ? `From ${player.sourceContext.label}`
                : 'Playback Queue'}
              {' · '}
              {queueEntries.length} {queueEntries.length === 1 ? 'track' : 'tracks'}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {queueEntries.length > 0 && (
              <button
                type="button"
                onClick={() => engine.clearQueue()}
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--nox-danger)] hover:bg-[var(--nox-danger-soft)]"
              >
                Clear
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="touch-target flex items-center justify-center rounded-lg text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)]"
              aria-label="Close queue"
            >
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-2 py-2">
          {queueEntries.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-6 text-center">
              <p className="text-sm font-medium text-[var(--nox-text-secondary)]">
                Your queue is empty
              </p>
              <p className="mt-1 text-xs text-[var(--nox-text-muted)]">
                Play any track, album, or playlist, or use “Add to Queue”.
              </p>
            </div>
          ) : (
            <ul className="space-y-1">
              {queueEntries.map((entry) => {
                const isCurrent = entry.index === player.queueIndex;
                const isDropTarget = dropIdx === entry.index && dragIdx !== entry.index;

                return (
                  <li
                    key={entry.queueItemId}
                    ref={(el) => {
                      if (el) rowRefs.current.set(entry.index, el);
                      else rowRefs.current.delete(entry.index);
                    }}
                    draggable
                    onDragStart={() => setDragIdx(entry.index)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDropIdx(entry.index);
                    }}
                    onDragLeave={() => {
                      if (dropIdx === entry.index) setDropIdx(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragIdx !== null && dragIdx !== entry.index) {
                        engine.moveQueueItem(dragIdx, entry.index);
                      }
                      setDragIdx(null);
                      setDropIdx(null);
                    }}
                    onDragEnd={() => {
                      setDragIdx(null);
                      setDropIdx(null);
                    }}
                    className={`flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors ${
                      isCurrent
                        ? 'bg-[var(--nox-accent-soft)] border border-[var(--nox-accent-border)]'
                        : 'border border-transparent hover:bg-[var(--nox-surface-hover)]'
                    } ${isDropTarget ? 'border-t-2 border-t-[var(--nox-accent)]' : ''} ${
                      dragIdx === entry.index ? 'opacity-60' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onPointerDown={(e) => {
                        pointerActiveRef.current = entry.index;
                        setDragIdx(entry.index);
                        setDropIdx(entry.index);
                        try {
                          e.currentTarget.setPointerCapture(e.pointerId);
                        } catch {
                          // Fallback safely if unsupported
                        }
                      }}
                      onPointerMove={(e) => {
                        if (pointerActiveRef.current === null) return;
                        const hovered = findIndexAtClientY(e.clientY);
                        if (hovered !== null) setDropIdx(hovered);
                      }}
                      onPointerUp={() => {
                        const from = pointerActiveRef.current;
                        const to = dropIdx;
                        pointerActiveRef.current = null;
                        if (from !== null && to !== null && from !== to) {
                          engine.moveQueueItem(from, to);
                        }
                        setDragIdx(null);
                        setDropIdx(null);
                      }}
                      onPointerCancel={() => {
                        pointerActiveRef.current = null;
                        setDragIdx(null);
                        setDropIdx(null);
                      }}
                      className="flex h-8 w-6 shrink-0 touch-none cursor-grab items-center justify-center text-[var(--nox-text-muted)] active:cursor-grabbing"
                      aria-label={`Drag to reorder ${entry.track?.title ?? 'item'}`}
                    >
                      <GripVertical size={15} />
                    </button>

                    <button
                      type="button"
                      onClick={() => void engine.playQueueIndex(entry.index)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <ArtworkImage
                        artworkId={entry.track?.hasArtwork ? entry.track.artworkId : null}
                        alt={entry.track?.album ?? ''}
                        sizeClass="w-9 h-9"
                        roundedClass="rounded-md"
                        iconSize={15}
                      />
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-xs font-medium ${
                            isCurrent ? 'text-[var(--nox-accent)]' : 'text-[var(--nox-text-primary)]'
                          }`}
                        >
                          {entry.track?.title ?? 'Missing track'}
                        </p>
                        <p className="truncate text-[11px] text-[var(--nox-text-secondary)]">
                          {entry.track?.artist ?? 'Unknown'}
                          {entry.track ? ` · ${formatDuration(entry.track.duration)}` : ''}
                        </p>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        disabled={entry.index === 0}
                        onClick={() => engine.moveQueueItem(entry.index, entry.index - 1)}
                        className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--nox-text-muted)] hover:bg-[var(--nox-surface-active)] hover:text-[var(--nox-text-primary)]"
                        aria-label={`Move ${entry.track?.title ?? 'item'} up`}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={entry.index === queueEntries.length - 1}
                        onClick={() => engine.moveQueueItem(entry.index, entry.index + 1)}
                        className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--nox-text-muted)] hover:bg-[var(--nox-surface-active)] hover:text-[var(--nox-text-primary)]"
                        aria-label={`Move ${entry.track?.title ?? 'item'} down`}
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => engine.removeFromQueue(entry.queueItemId)}
                        className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--nox-text-muted)] hover:bg-[var(--nox-danger-soft)] hover:text-[var(--nox-danger)]"
                        aria-label={`Remove ${entry.track?.title ?? 'item'} from queue`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}

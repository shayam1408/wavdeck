import { useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Track } from '../../types/domain';
import { TrackRow, type TrackRowActions } from './TrackRow';

interface VirtualTrackListProps {
  tracks: Track[];
  activeTrackId: string | null;
  isPlaying: boolean;
  actions: TrackRowActions;
  showIndex?: boolean;
  scrollParentRef?: React.RefObject<HTMLDivElement | null>;
  emptyState?: React.ReactNode;
  heightClass?: string;
}

const ROW_HEIGHT = 64;

/**
 * Virtualized track list built on @tanstack/react-virtual.
 * Keeps DOM size minimal even with 1,000–5,000+ songs on mobile Safari.
 */
export function VirtualTrackList({
  tracks,
  activeTrackId,
  isPlaying,
  actions,
  showIndex = false,
  emptyState,
  heightClass = 'h-full',
}: VirtualTrackListProps) {
  const internalRef = useRef<HTMLDivElement | null>(null);
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  const virtualizer = useVirtualizer({
    count: tracks.length,
    getScrollElement: () => internalRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  if (tracks.length === 0) {
    return <>{emptyState ?? null}</>;
  }

  return (
    <div
      ref={internalRef}
      className={`w-full overflow-y-auto overscroll-contain ${heightClass}`}
    >
      <div
        className="relative w-full"
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualizer.getVirtualItems().map((virtualItem) => {
          const track = tracks[virtualItem.index];
          if (!track) return null;
          const rowKey = `${track.id}-${virtualItem.index}`;
          return (
            <div
              key={rowKey}
              className="absolute left-0 top-0 w-full px-1 py-0.5"
              style={{
                height: `${virtualItem.size}px`,
                transform: `translateY(${virtualItem.start}px)`,
                zIndex: openMenuKey === rowKey ? 40 : 1,
              }}
            >
              <TrackRow
                track={track}
                index={virtualItem.index}
                rowKey={rowKey}
                isActive={track.id === activeTrackId}
                isPlaying={isPlaying}
                menuOpen={openMenuKey === rowKey}
                onToggleMenu={setOpenMenuKey}
                actions={actions}
                showIndex={showIndex}
              />
            </div>
          );
        })}
      </div>
      {/* Small inner breathing room; <main> already owns the single safe-area + dock offset */}
      <div className="h-3 md:h-6" aria-hidden="true" />
    </div>
  );
}

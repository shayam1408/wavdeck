import { HardDrive, Wifi, WifiOff } from 'lucide-react';
import { useNetworkStatus } from '../../hooks/useNetworkStatus';

interface StatusBadgeProps {
  committedTrackCount: number;
  compact?: boolean;
}

/**
 * Displays TWO strictly separate concepts:
 * 1. Network connectivity (Online / Offline).
 * 2. Tracks actually committed to IndexedDB on this device.
 */
export function StatusBadges({ committedTrackCount, compact = false }: StatusBadgeProps) {
  const isOnline = useNetworkStatus();

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
          isOnline
            ? 'bg-[var(--nox-success-soft)] border-[rgba(78,173,122,0.28)] text-[var(--nox-success)]'
            : 'bg-[var(--nox-warning-soft)] border-[var(--nox-accent-border)] text-[var(--nox-accent)]'
        }`}
        title="Browser network connection state"
      >
        {isOnline ? <Wifi size={12} /> : <WifiOff size={12} />}
        {compact ? (isOnline ? 'Online' : 'Offline') : isOnline ? 'Network: Online' : 'Network: Offline'}
      </span>

      <span
        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--nox-border)] bg-[var(--nox-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--nox-text-secondary)] tabular-nums"
        title="Tracks with committed audio Blobs stored locally in IndexedDB"
      >
        <HardDrive size={12} className="text-[var(--nox-accent)]" />
        {compact
          ? `${committedTrackCount.toLocaleString()} stored`
          : `${committedTrackCount.toLocaleString()} ${committedTrackCount === 1 ? 'track' : 'tracks'} on device`}
      </span>
    </div>
  );
}

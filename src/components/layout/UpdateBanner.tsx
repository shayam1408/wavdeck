import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import type { PwaUpdateState } from '../../hooks/usePwaUpdate';

interface UpdateBannerProps {
  pwa: PwaUpdateState;
  isPlaying: boolean;
  isImporting: boolean;
}

/**
 * User-controlled Service Worker update prompt.
 * Explicitly warns and defers reloading when playback or import is active.
 */
export function UpdateBanner({ pwa, isPlaying, isImporting }: UpdateBannerProps) {
  if (!pwa.needRefresh) return null;

  const isBusy = isPlaying || isImporting;

  return (
    <div
      className="fixed top-[calc(var(--nox-safe-top)+12px)] left-3 right-3 z-50 mx-auto max-w-lg rounded-xl border border-[var(--nox-accent-border)] bg-[var(--nox-bg-elevated)] px-3.5 py-3 shadow-2xl"
      role="alert"
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 shrink-0 text-[var(--nox-accent)]">
          {isBusy ? <AlertTriangle size={18} /> : <RefreshCw size={18} />}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-[var(--nox-text-primary)]">
            Wavdeck update ready
          </p>
          <p className="mt-0.5 text-xs text-[var(--nox-text-secondary)]">
            {isImporting
              ? 'An import is in progress. Finish or cancel it before updating so no files are interrupted.'
              : isPlaying
                ? 'Audio is currently playing. Reloading will pause playback — update whenever you are ready.'
                : 'Reload to apply the latest version. Your offline music library will remain untouched.'}
          </p>
          <div className="mt-2.5 flex items-center gap-2">
            <button
              type="button"
              disabled={isImporting}
              onClick={() => void pwa.applyUpdate()}
              className="min-h-[34px] rounded-lg bg-[var(--nox-accent)] px-3 text-xs font-semibold text-[var(--nox-text-on-accent)] hover:bg-[var(--nox-accent-hover)] transition-colors"
            >
              {isPlaying ? 'Pause & Update' : 'Update Now'}
            </button>
            <button
              type="button"
              onClick={pwa.dismissUpdate}
              className="min-h-[34px] rounded-lg border border-[var(--nox-border)] px-3 text-xs font-medium text-[var(--nox-text-secondary)] hover:bg-[var(--nox-surface-hover)]"
            >
              Later
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={pwa.dismissUpdate}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--nox-text-muted)] hover:bg-[var(--nox-surface-hover)]"
          aria-label="Dismiss update notification"
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
}

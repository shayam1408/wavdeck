import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  X,
} from 'lucide-react';
import { importController } from '../../core/import/importEngine';
import { useImportStatus } from '../../hooks/useImportStatus';
import { formatBytes } from '../../utils/format';

export function ImportModal() {
  const { activeJob, isRunning, isPaused } = useImportStatus();
  const [showDetails, setShowDetails] = useState(false);

  if (!activeJob) return null;

  const progressPct =
    activeJob.totalFiles > 0
      ? Math.round((activeJob.processedCount / activeJob.totalFiles) * 100)
      : 0;

  const issueItems = activeJob.items.filter(
    (item) =>
      item.status === 'failed' ||
      item.status === 'skipped_unsupported' ||
      item.status === 'cancelled',
  );

  const isDone = !isRunning;

  return (
    <div
      className="fixed bottom-[calc(var(--nox-mini-player-height)+var(--nox-mobile-tab-height)+var(--nox-safe-bottom)+12px)] right-3 left-3 z-40 mx-auto max-w-md rounded-2xl border border-[var(--nox-border-strong)] bg-[var(--nox-bg-elevated)] p-4 shadow-2xl lg:left-auto lg:right-5 lg:bottom-[calc(var(--nox-player-bar-height)+16px)] lg:w-[390px]"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {isDone && activeJob.failedCount === 0 && !activeJob.errorMessage ? (
              <CheckCircle2 size={16} className="shrink-0 text-[var(--nox-success)]" />
            ) : isDone && (activeJob.failedCount > 0 || activeJob.errorMessage) ? (
              <AlertTriangle size={16} className="shrink-0 text-[var(--nox-accent)]" />
            ) : null}
            <h3 className="text-sm font-semibold text-[var(--nox-text-primary)] truncate">
              {isRunning
                ? isPaused
                  ? 'Import paused'
                  : 'Importing music...'
                : activeJob.status === 'cancelled'
                  ? 'Import cancelled'
                  : activeJob.status === 'failed'
                    ? 'Import stopped'
                    : 'Import complete'}
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-[var(--nox-text-secondary)] truncate tabular-nums">
            {isRunning && activeJob.currentFilename
              ? activeJob.currentFilename
              : `${activeJob.processedCount} of ${activeJob.totalFiles} processed`}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isRunning && (
            <>
              <button
                type="button"
                onClick={() => (isPaused ? importController.resume() : importController.pause())}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--nox-surface-hover)] text-[var(--nox-text-secondary)]"
                aria-label={isPaused ? 'Resume import' : 'Pause import'}
                title={isPaused ? 'Resume' : 'Pause'}
              >
                {isPaused ? <Play size={15} /> : <Pause size={15} />}
              </button>
              <button
                type="button"
                onClick={() => importController.cancel()}
                className="flex h-8 px-2 items-center justify-center rounded-lg hover:bg-[var(--nox-danger-soft)] text-xs font-medium text-[var(--nox-danger)]"
              >
                Cancel
              </button>
            </>
          )}
          {isDone && (
            <button
              type="button"
              onClick={() => importController.dismissJob()}
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--nox-surface-hover)] text-[var(--nox-text-secondary)]"
              aria-label="Close import summary"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Progress bar */}
      <div className="mt-3 h-1.5 w-full rounded-full bg-[var(--nox-surface-active)] overflow-hidden">
        <div
          className={`h-full transition-[width] duration-200 ${
            activeJob.status === 'failed'
              ? 'bg-[var(--nox-danger)]'
              : activeJob.status === 'completed'
                ? 'bg-[var(--nox-success)]'
                : 'bg-[var(--nox-accent)]'
          }`}
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Counters */}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--nox-text-secondary)] tabular-nums">
        <span className="text-[var(--nox-success)]">
          {activeJob.importedCount} imported
        </span>
        {activeJob.skippedDuplicatesCount > 0 && (
          <span>{activeJob.skippedDuplicatesCount} duplicates skipped</span>
        )}
        {activeJob.failedCount > 0 && (
          <span className="text-[var(--nox-danger)]">
            {activeJob.failedCount} failed
          </span>
        )}
      </div>

      {activeJob.errorMessage && (
        <p className="mt-2 rounded-lg bg-[var(--nox-danger-soft)] px-2.5 py-1.5 text-xs text-[var(--nox-danger)]">
          {activeJob.errorMessage}
        </p>
      )}

      {issueItems.length > 0 && (
        <div className="mt-2.5 border-t border-[var(--nox-border)] pt-2">
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            className="flex w-full items-center justify-between text-xs font-medium text-[var(--nox-text-secondary)] hover:text-[var(--nox-text-primary)]"
          >
            <span>View {issueItems.length} issue{issueItems.length === 1 ? '' : 's'}</span>
            {showDetails ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {showDetails && (
            <ul className="mt-2 max-h-40 space-y-1.5 overflow-y-auto pr-1 text-[11px]">
              {issueItems.map((item, idx) => (
                <li
                  key={`${item.fileKey}-${idx}`}
                  className="rounded-lg bg-[var(--nox-surface)] px-2.5 py-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[var(--nox-text-primary)]">
                    <span className="truncate font-medium">{item.filename}</span>
                    <span className="shrink-0 text-[var(--nox-text-muted)] tabular-nums">
                      {formatBytes(item.fileSize)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[var(--nox-danger)]">
                    {item.reason || item.status}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

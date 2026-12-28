import { useEffect, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import {
  extractFilesFromDataTransfer,
  importController,
} from '../../core/import/importEngine';

/**
 * Full-window drag-and-drop import overlay for desktop browsers.
 * Supports individual files and recursive folder drops via webkitGetAsEntry.
 */
export function ImportDropzone({ onStarted }: { onStarted?: () => void }) {
  const [dragging, setDragging] = useState(false);
  const dragDepthRef = useRef(0);

  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes('Files');

    const handleDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current++;
      setDragging(true);
    };

    const handleDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };

    const handleDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setDragging(false);
      }
    };

    const handleDrop = async (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setDragging(false);
      if (!e.dataTransfer) return;
      const files = await extractFilesFromDataTransfer(e.dataTransfer);
      if (files.length > 0) {
        onStarted?.();
        void importController.start(files);
      }
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleDrop);
    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', handleDrop);
    };
  }, [onStarted]);

  if (!dragging) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--nox-overlay)] p-6 pointer-events-none">
      <div className="w-full max-w-md rounded-2xl border-2 border-dashed border-[var(--nox-accent)] bg-[var(--nox-bg-elevated)] px-8 py-12 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--nox-accent-soft)] text-[var(--nox-accent)]">
          <Upload size={28} />
        </div>
        <h2 className="text-lg font-semibold text-[var(--nox-text-primary)]">
          Drop music to import into Wavdeck
        </h2>
        <p className="mt-1.5 text-sm text-[var(--nox-text-secondary)]">
          Supports MP3, M4A, WAV, and FLAC files or folders. Stored locally on this device.
        </p>
      </div>
    </div>
  );
}

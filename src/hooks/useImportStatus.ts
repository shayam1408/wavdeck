import { useSyncExternalStore } from 'react';
import { importController, type ImportProgressSnapshot } from '../core/import/importEngine';

export function useImportStatus(): ImportProgressSnapshot {
  return useSyncExternalStore(
    importController.subscribe,
    importController.getSnapshot,
    importController.getSnapshot,
  );
}

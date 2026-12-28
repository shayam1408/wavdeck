import { useCallback, useEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

export interface PwaUpdateState {
  offlineReady: boolean;
  needRefresh: boolean;
  isChecking: boolean;
  updateAvailableMessage: string | null;
  lastCheckedAt: number | null;
  applyUpdate: () => Promise<void>;
  dismissUpdate: () => void;
  checkForUpdates: () => Promise<void>;
}

/**
 * User-controlled Service Worker update hook.
 * NEVER reloads automatically while audio is playing or an import is active.
 */
export function usePwaUpdate(): PwaUpdateState {
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      registrationRef.current = registration ?? null;
    },
    onRegisterError(error) {
      console.error('[Wavdeck SW] Registration error:', error);
    },
  });

  useEffect(() => {
    if (needRefresh) {
      setStatusMessage('A new version of Wavdeck is ready to install.');
    } else if (offlineReady) {
      setStatusMessage('App shell cached for offline use.');
    }
  }, [needRefresh, offlineReady]);

  const applyUpdate = useCallback(async () => {
    await updateServiceWorker(true);
  }, [updateServiceWorker]);

  const dismissUpdate = useCallback(() => {
    setNeedRefresh(false);
    setOfflineReady(false);
    setStatusMessage(null);
  }, [setNeedRefresh, setOfflineReady]);

  const checkForUpdates = useCallback(async () => {
    setIsChecking(true);
    try {
      const reg = registrationRef.current ?? (await navigator.serviceWorker?.getRegistration());
      if (!reg) {
        setStatusMessage('Service worker is not active (requires production HTTPS build).');
        return;
      }
      await reg.update();
      setLastCheckedAt(Date.now());
      if (!reg.waiting) {
        setStatusMessage('You are running the latest version of Wavdeck.');
      }
    } catch {
      setStatusMessage('Unable to check for updates right now (device may be offline).');
    } finally {
      setIsChecking(false);
    }
  }, []);

  return {
    offlineReady,
    needRefresh,
    isChecking,
    updateAvailableMessage: statusMessage,
    lastCheckedAt,
    applyUpdate,
    dismissUpdate,
    checkForUpdates,
  };
}

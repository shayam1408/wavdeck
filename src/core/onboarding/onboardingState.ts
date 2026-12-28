export const ONBOARDING_STORAGE_KEY = 'wavdeck.onboardingCompleted';

export function isOnboardingCompleted(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(ONBOARDING_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingCompleted(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    }
  } catch {
    // Ignore storage errors in private browsing
  }
}

/**
 * First-visit Welcome appears ONLY for genuinely new users:
 * - Never shown after onboarding has been completed (even if user deletes all tracks).
 * - Never shown when existing tracks, playlists, or a saved session already exist
 *   (and auto-marks onboarding complete so returning users stay undisturbed).
 */
export function shouldShowFirstVisitWelcome(state: {
  trackCount: number;
  playlistCount: number;
  hasActiveOrPreviousSession: boolean;
}): boolean {
  if (state.trackCount > 0 || state.playlistCount > 0 || state.hasActiveOrPreviousSession) {
    if (!isOnboardingCompleted()) {
      markOnboardingCompleted();
    }
    return false;
  }
  return !isOnboardingCompleted();
}

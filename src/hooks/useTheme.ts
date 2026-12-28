import { useSyncExternalStore } from 'react';
import { getActiveTheme, subscribeTheme } from '../core/theme/themeManager';
import type { ThemeId } from '../types/domain';

export function useTheme(): ThemeId {
  return useSyncExternalStore(subscribeTheme, getActiveTheme, () => 'spotify');
}

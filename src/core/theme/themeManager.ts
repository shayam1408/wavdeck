import type { ThemeId } from '../../types/domain';

export const THEME_STORAGE_KEY = 'wavdeck.theme';

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  subtitle: string;
  tagline: string;
  swatchBg: string;
  swatchSurface: string;
  swatchAccent: string;
  themeColor: string;
}

export const THEMES: ThemeDefinition[] = [
  {
    id: 'spotify',
    name: 'Spotify 1:1',
    subtitle: 'Dynamic Wash',
    tagline: '2×3 quick picks, palette-tinted pill player, 3-pane desktop shell.',
    swatchBg: '#121212',
    swatchSurface: '#282828',
    swatchAccent: '#1DB954',
    themeColor: '#121212',
  },
  {
    id: 'apple',
    name: 'Apple Music 1:1',
    subtitle: 'Liquid Glass',
    tagline: 'Floating glass capsule bar, drifting mesh backdrop, pop-scale artwork.',
    swatchBg: '#0b0e14',
    swatchSurface: 'rgba(255,255,255,0.16)',
    swatchAccent: '#fa243c',
    themeColor: '#0b0e14',
  },
  {
    id: 'batman',
    name: 'Wayne Tactical HUD',
    subtitle: 'Pure OLED',
    tagline: 'True #000000 carbon grid, corner reticles, telemetry & segmented rail.',
    swatchBg: '#000000',
    swatchSurface: '#0b0b0d',
    swatchAccent: '#e2e8f0',
    themeColor: '#000000',
  },
  {
    id: 'vinyl',
    name: 'Analog Vinyl',
    subtitle: 'Turntable Deck',
    tagline: 'Warm espresso charcoal, brushed brass, spinning platter & animated tonearm.',
    swatchBg: '#11100f',
    swatchSurface: '#1c1a17',
    swatchAccent: '#e5a952',
    themeColor: '#11100f',
  },
  {
    id: 'cassette',
    name: 'Hi-Res Cassette',
    subtitle: 'Portable Deck',
    tagline: 'Anodized gunmetal, signal orange, transparent shell & dual spinning reels.',
    swatchBg: '#141517',
    swatchSurface: '#1d1f23',
    swatchAccent: '#ff5a1f',
    themeColor: '#141517',
  },
];

const VALID_THEME_IDS = new Set<ThemeId>(['spotify', 'apple', 'batman', 'vinyl', 'cassette']);

/**
 * Safely migrates legacy theme IDs from earlier drops without breaking saved preferences.
 */
export function normalizeThemeId(value: string | null | undefined): ThemeId {
  if (!value) return 'spotify';
  if (VALID_THEME_IDS.has(value as ThemeId)) return value as ThemeId;
  if (value === 'glass') return 'apple';
  if (value === 'oled') return 'batman';
  if (value === 'amber') return 'vinyl';
  return 'spotify';
}

const themeListeners = new Set<() => void>();
let currentTheme: ThemeId | null = null;

export function loadSavedTheme(): ThemeId {
  try {
    return normalizeThemeId(localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'spotify';
  }
}

export function getActiveTheme(): ThemeId {
  if (currentTheme === null) {
    currentTheme = loadSavedTheme();
  }
  return currentTheme;
}

export function subscribeTheme(listener: () => void): () => void {
  themeListeners.add(listener);
  return () => themeListeners.delete(listener);
}

export function applyTheme(themeId: ThemeId): void {
  const safeTheme = normalizeThemeId(themeId);
  currentTheme = safeTheme;
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', safeTheme);
    const meta = document.querySelector('meta[name="theme-color"]');
    const def = THEMES.find((t) => t.id === safeTheme);
    if (meta && def) {
      meta.setAttribute('content', def.themeColor);
    }
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, safeTheme);
  } catch {
    // Ignore localStorage failures
  }
  for (const listener of themeListeners) {
    listener();
  }
}

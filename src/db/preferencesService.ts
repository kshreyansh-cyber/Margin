import { db } from './database';
import type {
  EpubReadingTheme,
  EpubReadingWidth,
  SyncablePreferences,
  ThemeMode,
} from '../types';
import {
  emitLocalDataChange,
  getPreferenceTimestamps,
  setPreferenceTimestamp,
} from './syncMetaService';

const THEME_KEY = 'theme';
const THEME_HINT_STORAGE_KEY = 'margin-theme-hint';
const EPUB_FONT_SIZE_KEY = 'margin-epub-font-size';
const EPUB_THEME_KEY = 'margin-epub-theme';
const EPUB_WIDTH_KEY = 'margin-epub-width';

export function getInitialThemeHint(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(THEME_HINT_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') {
      return saved;
    }
    if (
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    ) {
      return 'dark';
    }
  } catch {
    // Ignore storage access restrictions.
  }
  return 'light';
}

export function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.style.colorScheme = theme;
  try {
    window.localStorage.setItem(THEME_HINT_STORAGE_KEY, theme);
  } catch {
    // Ignore storage access restrictions.
  }
}

export async function loadThemePreference(): Promise<ThemeMode | null> {
  const record = await db.preferences.get(THEME_KEY);
  if (record && (record.value === 'light' || record.value === 'dark')) {
    return record.value;
  }
  return null;
}

export async function saveThemePreference(theme: ThemeMode): Promise<void> {
  const now = new Date().toISOString();
  await db.preferences.put({
    key: THEME_KEY,
    value: theme,
    updatedAt: now,
  });
  setPreferenceTimestamp('appTheme', now);
  applyThemeToDocument(theme);
  emitLocalDataChange();
}

export interface EpubReaderPreferences {
  fontSizePercent: number;
  readingTheme: EpubReadingTheme;
  readingWidth: EpubReadingWidth;
}

export const DEFAULT_EPUB_FONT_SIZE = 105;
export const MIN_EPUB_FONT_SIZE = 80;
export const MAX_EPUB_FONT_SIZE = 175;
export const EPUB_FONT_STEP = 10;

export function clampEpubFontSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_EPUB_FONT_SIZE;
  return Math.min(MAX_EPUB_FONT_SIZE, Math.max(MIN_EPUB_FONT_SIZE, Math.round(value)));
}

export function loadEpubReaderPreferences(fallbackAppTheme: ThemeMode): EpubReaderPreferences {
  if (typeof window === 'undefined') {
    return {
      fontSizePercent: DEFAULT_EPUB_FONT_SIZE,
      readingTheme: fallbackAppTheme,
      readingWidth: 'comfortable',
    };
  }
  try {
    const rawFont = window.localStorage.getItem(EPUB_FONT_SIZE_KEY);
    const parsedFont = rawFont ? Number.parseInt(rawFont, 10) : DEFAULT_EPUB_FONT_SIZE;
    const rawTheme = window.localStorage.getItem(EPUB_THEME_KEY);
    const readingTheme: EpubReadingTheme =
      rawTheme === 'light' || rawTheme === 'dark' || rawTheme === 'sepia'
        ? rawTheme
        : fallbackAppTheme;
    const rawWidth = window.localStorage.getItem(EPUB_WIDTH_KEY);
    const readingWidth: EpubReadingWidth =
      rawWidth === 'narrow' || rawWidth === 'comfortable' || rawWidth === 'wide'
        ? rawWidth
        : 'comfortable';

    return {
      fontSizePercent: clampEpubFontSize(parsedFont),
      readingTheme,
      readingWidth,
    };
  } catch {
    return {
      fontSizePercent: DEFAULT_EPUB_FONT_SIZE,
      readingTheme: fallbackAppTheme,
      readingWidth: 'comfortable',
    };
  }
}

export function saveEpubReaderPreferences(prefs: Partial<EpubReaderPreferences>): void {
  if (typeof window === 'undefined') return;
  const now = new Date().toISOString();
  let changed = false;
  try {
    if (typeof prefs.fontSizePercent === 'number') {
      window.localStorage.setItem(
        EPUB_FONT_SIZE_KEY,
        String(clampEpubFontSize(prefs.fontSizePercent)),
      );
      setPreferenceTimestamp('epubFontSize', now);
      changed = true;
    }
    if (prefs.readingTheme) {
      window.localStorage.setItem(EPUB_THEME_KEY, prefs.readingTheme);
      setPreferenceTimestamp('epubTheme', now);
      changed = true;
    }
    if (prefs.readingWidth) {
      window.localStorage.setItem(EPUB_WIDTH_KEY, prefs.readingWidth);
      setPreferenceTimestamp('epubWidth', now);
      changed = true;
    }
  } catch {
    // Ignore storage access restrictions.
  }
  if (changed) {
    emitLocalDataChange();
  }
}

export async function getLocalSyncablePreferences(): Promise<SyncablePreferences> {
  const timestamps = getPreferenceTimestamps();
  const appThemeRecord = await db.preferences.get(THEME_KEY);
  const appThemeValue: ThemeMode =
    appThemeRecord?.value === 'dark' || appThemeRecord?.value === 'light'
      ? appThemeRecord.value
      : getInitialThemeHint();
  const appThemeUpdatedAt =
    timestamps.appTheme ?? appThemeRecord?.updatedAt ?? new Date(0).toISOString();

  const prefs: SyncablePreferences = {
    appTheme: {
      value: appThemeValue,
      updatedAt: appThemeUpdatedAt,
    },
  };

  if (typeof window !== 'undefined') {
    try {
      const rawTheme = window.localStorage.getItem(EPUB_THEME_KEY);
      if (rawTheme === 'light' || rawTheme === 'dark' || rawTheme === 'sepia') {
        prefs.epubTheme = {
          value: rawTheme,
          updatedAt: timestamps.epubTheme ?? new Date(0).toISOString(),
        };
      }
      const rawFont = window.localStorage.getItem(EPUB_FONT_SIZE_KEY);
      if (rawFont) {
        const parsed = Number.parseInt(rawFont, 10);
        if (Number.isFinite(parsed)) {
          prefs.epubFontSize = {
            value: clampEpubFontSize(parsed),
            updatedAt: timestamps.epubFontSize ?? new Date(0).toISOString(),
          };
        }
      }
      const rawWidth = window.localStorage.getItem(EPUB_WIDTH_KEY);
      if (
        rawWidth === 'narrow' ||
        rawWidth === 'comfortable' ||
        rawWidth === 'wide'
      ) {
        prefs.epubWidth = {
          value: rawWidth,
          updatedAt: timestamps.epubWidth ?? new Date(0).toISOString(),
        };
      }
    } catch {
      // Ignore storage access restrictions.
    }
  }

  return prefs;
}

/**
 * Applies merged remote preferences without emitting a local change event
 * (so sync writes never trigger an immediate re-sync loop).
 */
export async function applySyncedPreferences(
  prefs: SyncablePreferences,
): Promise<{ appThemeChanged: ThemeMode | null }> {
  let appThemeChanged: ThemeMode | null = null;
  const localTimestamps = getPreferenceTimestamps();

  if (prefs.appTheme) {
    const localTime = localTimestamps.appTheme
      ? Date.parse(localTimestamps.appTheme)
      : 0;
    const incomingTime = Date.parse(prefs.appTheme.updatedAt) || 0;
    if (incomingTime > localTime) {
      await db.preferences.put({
        key: THEME_KEY,
        value: prefs.appTheme.value,
        updatedAt: prefs.appTheme.updatedAt,
      });
      setPreferenceTimestamp('appTheme', prefs.appTheme.updatedAt);
      applyThemeToDocument(prefs.appTheme.value);
      appThemeChanged = prefs.appTheme.value;
    }
  }

  if (typeof window !== 'undefined') {
    try {
      if (prefs.epubTheme) {
        const localTime = localTimestamps.epubTheme
          ? Date.parse(localTimestamps.epubTheme)
          : 0;
        const incomingTime = Date.parse(prefs.epubTheme.updatedAt) || 0;
        if (incomingTime > localTime) {
          window.localStorage.setItem(EPUB_THEME_KEY, prefs.epubTheme.value);
          setPreferenceTimestamp('epubTheme', prefs.epubTheme.updatedAt);
        }
      }
      if (prefs.epubFontSize) {
        const localTime = localTimestamps.epubFontSize
          ? Date.parse(localTimestamps.epubFontSize)
          : 0;
        const incomingTime = Date.parse(prefs.epubFontSize.updatedAt) || 0;
        if (incomingTime > localTime) {
          window.localStorage.setItem(
            EPUB_FONT_SIZE_KEY,
            String(clampEpubFontSize(prefs.epubFontSize.value)),
          );
          setPreferenceTimestamp('epubFontSize', prefs.epubFontSize.updatedAt);
        }
      }
      if (prefs.epubWidth) {
        const localTime = localTimestamps.epubWidth
          ? Date.parse(localTimestamps.epubWidth)
          : 0;
        const incomingTime = Date.parse(prefs.epubWidth.updatedAt) || 0;
        if (incomingTime > localTime) {
          window.localStorage.setItem(EPUB_WIDTH_KEY, prefs.epubWidth.value);
          setPreferenceTimestamp('epubWidth', prefs.epubWidth.updatedAt);
        }
      }
    } catch {
      // Ignore storage access restrictions.
    }
  }

  return { appThemeChanged };
}

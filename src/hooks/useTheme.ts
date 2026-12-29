import { useCallback, useEffect, useState } from 'react';
import type { ThemeMode } from '../types';
import {
  applyThemeToDocument,
  getInitialThemeHint,
  loadThemePreference,
  saveThemePreference,
} from '../db/preferencesService';

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeMode>(() => getInitialThemeHint());
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    applyThemeToDocument(theme);

    loadThemePreference()
      .then((persisted) => {
        if (!active) return;
        if (persisted) {
          setThemeState(persisted);
          applyThemeToDocument(persisted);
        }
      })
      .catch(() => {
        // Keep hint value if IndexedDB is temporarily unavailable.
      })
      .finally(() => {
        if (active) setIsLoaded(true);
      });

    return () => {
      active = false;
    };
    // Run once on mount to hydrate from Dexie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setTheme = useCallback(async (nextTheme: ThemeMode) => {
    setThemeState(nextTheme);
    applyThemeToDocument(nextTheme);
    try {
      await saveThemePreference(nextTheme);
    } catch {
      // UI theme remains applied even if persistence fails.
    }
  }, []);

  const setThemeLocal = useCallback((nextTheme: ThemeMode) => {
    setThemeState(nextTheme);
    applyThemeToDocument(nextTheme);
  }, []);

  const toggleTheme = useCallback(() => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    void setTheme(next);
  }, [theme, setTheme]);

  return {
    theme,
    setTheme,
    setThemeLocal,
    toggleTheme,
    isThemeLoaded: isLoaded,
  };
}

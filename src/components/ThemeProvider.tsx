import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type WorkspaceTheme = 'light' | 'dark';

interface ThemeContextValue {
  theme: WorkspaceTheme;
  setTheme: (theme: WorkspaceTheme) => void;
  toggleTheme: () => void;
  reducedMotion: boolean;
  systemReducedMotion: boolean;
  setReducedMotion: (enabled: boolean) => void;
}

const THEME_STORAGE_KEY = 'datamind_ui_theme';
const REDUCED_MOTION_STORAGE_KEY = 'datamind_reduced_motion';

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readInitialTheme(): WorkspaceTheme {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark') return 'dark';
    if (stored === 'light' || stored === 'comic' || stored === 'minimalist') return 'light';
  } catch {
    // Ignore storage access errors
  }
  return 'light';
}

function readInitialReducedMotion(): boolean {
  try {
    const stored = window.localStorage.getItem(REDUCED_MOTION_STORAGE_KEY);
    if (stored === 'true') return true;
    if (stored === 'false') return false;
  } catch {
    // Ignore storage access errors.
  }
  return false;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<WorkspaceTheme>(readInitialTheme);
  const [manualReducedMotion, setReducedMotionState] = useState<boolean>(readInitialReducedMotion);
  const [systemReducedMotion, setSystemReducedMotion] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
  const reducedMotion = systemReducedMotion || manualReducedMotion;

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const change = () => setSystemReducedMotion(query?.matches ?? false);
    query?.addEventListener('change', change);
    return () => query?.removeEventListener('change', change);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage access errors
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.reducedMotion = String(reducedMotion);
    try {
      window.localStorage.setItem(REDUCED_MOTION_STORAGE_KEY, String(manualReducedMotion));
    } catch {
      // Ignore storage access errors.
    }
  }, [reducedMotion, manualReducedMotion]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      setTheme: (next) => setThemeState(next),
      toggleTheme: () =>
        setThemeState((prev) => (prev === 'light' ? 'dark' : 'light')),
      reducedMotion,
      systemReducedMotion,
      setReducedMotion: (enabled) => setReducedMotionState(enabled),
    }),
    [theme, reducedMotion, systemReducedMotion]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}

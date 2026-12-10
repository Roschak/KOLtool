import { useCallback, useEffect, useState } from "react";
import type { TabId } from "../App";

export type ThemeMode = "light" | "dark" | "system";
export type TextScaleMode = "normal" | "large";
export type DensityMode = "comfortable" | "compact";
export type DefaultScraperPlatform = "both" | "tiktok" | "instagram";

export interface UserPreferences {
  theme: ThemeMode;
  brightnessPct: number; // 60..120
  textScale: TextScaleMode;
  density: DensityMode;
  defaultTab: Extract<TabId, "overview" | "scraper" | "content" | "kols">;
  defaultScraperPlatform: DefaultScraperPlatform;
  defaultScraperMaxItems: 3 | 5 | 10;
  realtimeSyncSec: 4 | 10 | 0; // 0 = jeda / manual
}

const PREFS_STORAGE_KEY = "kol_pulse_prefs_v1";

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  theme: "light",
  brightnessPct: 100,
  textScale: "normal",
  density: "comfortable",
  defaultTab: "overview",
  defaultScraperPlatform: "both",
  defaultScraperMaxItems: 5,
  realtimeSyncSec: 4,
};

export function loadUserPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_USER_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    const brightness = Number(parsed.brightnessPct);
    return {
      theme:
        parsed.theme === "dark" || parsed.theme === "light" || parsed.theme === "system"
          ? parsed.theme
          : DEFAULT_USER_PREFERENCES.theme,
      brightnessPct:
        Number.isFinite(brightness) && brightness >= 60 && brightness <= 120
          ? Math.round(brightness)
          : DEFAULT_USER_PREFERENCES.brightnessPct,
      textScale: parsed.textScale === "large" ? "large" : "normal",
      density: parsed.density === "compact" ? "compact" : "comfortable",
      defaultTab:
        parsed.defaultTab === "scraper" ||
        parsed.defaultTab === "content" ||
        parsed.defaultTab === "kols" ||
        parsed.defaultTab === "overview"
          ? parsed.defaultTab
          : "overview",
      defaultScraperPlatform:
        parsed.defaultScraperPlatform === "tiktok" ||
        parsed.defaultScraperPlatform === "instagram" ||
        parsed.defaultScraperPlatform === "both"
          ? parsed.defaultScraperPlatform
          : "both",
      defaultScraperMaxItems:
        parsed.defaultScraperMaxItems === 3 ||
        parsed.defaultScraperMaxItems === 5 ||
        parsed.defaultScraperMaxItems === 10
          ? parsed.defaultScraperMaxItems
          : 5,
      realtimeSyncSec:
        parsed.realtimeSyncSec === 0 ||
        parsed.realtimeSyncSec === 10 ||
        parsed.realtimeSyncSec === 4
          ? parsed.realtimeSyncSec
          : 4,
    };
  } catch {
    return DEFAULT_USER_PREFERENCES;
  }
}

export function saveUserPreferences(prefs: UserPreferences): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function resolveEffectiveDark(theme: ThemeMode): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  return false;
}

export function applyPreferencesToDocument(prefs: UserPreferences): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const isDark = resolveEffectiveDark(prefs.theme);
  root.setAttribute("data-theme", isDark ? "dark" : "light");
  root.setAttribute("data-text-scale", prefs.textScale);
  root.setAttribute("data-density", prefs.density);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", isDark ? "#0b1120" : "#0F172A");
  }
}

export function useUserPreferences() {
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadUserPreferences());

  useEffect(() => {
    applyPreferencesToDocument(prefs);
    saveUserPreferences(prefs);
  }, [prefs]);

  useEffect(() => {
    if (prefs.theme !== "system" || typeof window === "undefined" || !window.matchMedia) {
      return;
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => applyPreferencesToDocument(prefs);
    mq.addEventListener("change", listener);
    return () => mq.removeEventListener("change", listener);
  }, [prefs]);

  const updatePrefs = useCallback((patch: Partial<UserPreferences>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetPrefs = useCallback(() => {
    setPrefs(DEFAULT_USER_PREFERENCES);
  }, []);

  const toggleDarkLight = useCallback(() => {
    setPrefs((prev) => {
      const currentlyDark = resolveEffectiveDark(prev.theme);
      return { ...prev, theme: currentlyDark ? "light" : "dark" };
    });
  }, []);

  return { prefs, updatePrefs, resetPrefs, toggleDarkLight };
}

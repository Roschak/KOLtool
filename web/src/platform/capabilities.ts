export type RuntimePlatform = "web" | "ios-pwa" | "ios-native" | "android-native" | "windows-desktop";

interface NavigatorWithStandalone extends Navigator {
  standalone?: boolean;
}

interface WindowWithBridge extends Window {
  Capacitor?: {
    getPlatform?: () => string;
    isNativePlatform?: () => boolean;
  };
  __TAURI_INTERNALS__?: unknown;
}

/**
 * Detects the active runtime environment so UI & file exports adapt cleanly
 * across Web, iOS Safari/PWA, future Capacitor iOS/Android, and Windows desktop wrappers.
 */
export function detectRuntimePlatform(): RuntimePlatform {
  if (typeof window === "undefined") {
    return "web";
  }

  const win = window as WindowWithBridge;
  if (win.Capacitor?.isNativePlatform?.()) {
    const capPlatform = win.Capacitor.getPlatform?.();
    if (capPlatform === "ios") return "ios-native";
    if (capPlatform === "android") return "android-native";
  }

  if (win.__TAURI_INTERNALS__) {
    return "windows-desktop";
  }

  const nav = navigator as NavigatorWithStandalone;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isStandalone = nav.standalone === true || window.matchMedia("(display-mode: standalone)").matches;

  if (isIOS && isStandalone) {
    return "ios-pwa";
  }

  return "web";
}

/**
 * Triggers a fast client-side file download across desktop browsers and iOS Safari.
 */
export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

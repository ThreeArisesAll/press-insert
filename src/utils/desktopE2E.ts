export const DESKTOP_E2E_STORAGE_KEY = "press-insert-desktop-e2e";

export function isDesktopE2EMode(): boolean {
  return localStorage.getItem(DESKTOP_E2E_STORAGE_KEY) === "true";
}

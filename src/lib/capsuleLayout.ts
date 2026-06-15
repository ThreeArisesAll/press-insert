import type { OS } from "../components/WindowChrome";

export type CapsuleMessageKind = "default" | "processing" | "error";

export interface CapsulePillMetrics {
  width: number;
  height: number;
  textWidth: number;
  boxSizing: "border-box" | "content-box";
}

export interface CapsuleHostMetrics {
  width: number;
  height: number;
  horizontalInset: number;
  bottomInset: number;
  badgeGap: number;
  boxSizing: "border-box" | "content-box";
}

export interface CapsuleMessageLayout {
  allowWrap: boolean;
  lineClamp: number;
}

export function getCapsulePillMetrics(os: OS): CapsulePillMetrics {
  if (os === "win") {
    // Windows metrics must stay consistent with the window life-size defined in src-tauri/src/lib.rs.
    return { width: 196, height: 52, textWidth: 104, boxSizing: "border-box" };
  }

  return { width: 176, height: 42, textWidth: 84, boxSizing: "border-box" };
}

// macOS uses 1.2.11 calc layout without relying on host metrics; Windows needs a larger host
// to accommodate shadow inset, still uses this same file.
export function getCapsuleHostMetrics(os: OS, translationActive: boolean): CapsuleHostMetrics {
  if (os === "win") {
    const horizontalInset = 12;
    const pill = getCapsulePillMetrics(os);
    return {
      width: pill.width + horizontalInset * 2,
      height: translationActive ? 118 : 84,
      horizontalInset,
      bottomInset: 12,
      badgeGap: 8,
      boxSizing: "border-box",
    };
  }
  return { width: 176, height: 42, horizontalInset: 0, bottomInset: 0, badgeGap: 8, boxSizing: "border-box" };
}

export function getCapsuleMessageLayout(os: OS, kind: CapsuleMessageKind): CapsuleMessageLayout {
  if (os === "win" && (kind === "error" || kind === "processing")) {
    return { allowWrap: true, lineClamp: 2 };
  }

  return { allowWrap: false, lineClamp: 1 };
}

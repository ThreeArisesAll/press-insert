import { invokeOrMock, isTauri } from "./_invoke";

export interface VideoProbeWarning {
  code: string;
  message: string;
}

export interface VideoProbeWarnings {
  warnings: VideoProbeWarning[];
}

/** Open an external URL in the system's default browser. */
export async function openExternal(url: string): Promise<void> {
  if (!isTauri) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  const { open } = await import("@tauri-apps/plugin-shell");
  await open(url);
}

/** Open a file path in the OS-default handler. */
export function openInSystem(filePath: string): Promise<void> {
  if (!isTauri) {
    window.open(`file://${filePath}`, "_blank");
    return Promise.resolve();
  }
  return invokeOrMock<void>("open_in_system", { input: { file_path: filePath } }, () => undefined);
}

/** Probe a video file for codec warnings. */
export function probeVideoCodec(filePath: string): Promise<VideoProbeWarnings> {
  if (!isTauri) return Promise.resolve({ warnings: [] });
  return invokeOrMock<VideoProbeWarnings>("probe_video_codec", { input: { file_path: filePath } }, () => ({
    warnings: [],
  }));
}

/** Generate and persist a thumbnail for a video file, returning its path. */
export function generateVideoThumbnail(videoPath: string): Promise<string> {
  if (!isTauri) return Promise.resolve("");
  return invokeOrMock<string>("generate_video_thumbnail", { input: { video_path: videoPath } }, () => "");
}

/** Whether launch-at-login is currently enabled (autostart plugin). */
export function isAutostartEnabled(): Promise<boolean> {
  return invokeOrMock<boolean>("plugin:autostart|is_enabled", undefined, () => false);
}

/** Enable or disable launch-at-login (autostart plugin). */
export function setAutostartEnabled(next: boolean): Promise<void> {
  return invokeOrMock<void>(next ? "plugin:autostart|enable" : "plugin:autostart|disable", undefined, () => undefined);
}

/**
 * Check the App Store entitlement that grants Pro features (macOS only).
 * Returns `true` when the user has an entitled purchase.
 */
export function checkStorekitEntitlement(): Promise<boolean> {
  return invokeOrMock<boolean>("check_storekit_entitlement_command", undefined, () => false);
}

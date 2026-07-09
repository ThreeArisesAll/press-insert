/**
 * Video extension sets — populated from the backend (`get_video_extension_config`)
 * at startup via `initVideoExtensions`. The backend is the single source of truth;
 * these Sets start empty and are filled before any component reads them
 * (useDataLoader runs during the loading phase, before AppShell renders).
 */
export const VIDEO_EXTENSIONS = new Set<string>();
const PLAYABLE_EXTENSIONS = new Set<string>();

export function initVideoExtensions(config: { canonical: string[]; playable: string[] }): void {
  // ponytail: defensive — IPC payload is a trust boundary; skip on malformed input.
  if (!config?.canonical || !config?.playable) return;
  VIDEO_EXTENSIONS.clear();
  for (const ext of config.canonical) VIDEO_EXTENSIONS.add(ext.toLowerCase());
  PLAYABLE_EXTENSIONS.clear();
  for (const ext of config.playable) PLAYABLE_EXTENSIONS.add(ext.toLowerCase());
}

export function platformSupportedVideoExtensions(): string[] {
  return [...PLAYABLE_EXTENSIONS];
}

export function isPlatformPlayableVideo(extension: string): boolean {
  return PLAYABLE_EXTENSIONS.has(extension.toLowerCase());
}

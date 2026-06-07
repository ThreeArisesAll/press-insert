/**
 * Tauri event type definitions.
 */

export type TauriEvent =
  | "clipboard://new"
  | "clipboard://text"
  | "clipboard://image"
  | "library://created"
  | "library://updated"
  | "library://deleted"
  | "content://created"
  | "content://updated"
  | "content://deleted"
  | "license://activated"
  | "license://deactivated"
  | "data-transfer://progress"
  | "data-transfer://completed"
  | "data-transfer://failed"
  | "pi://lookup_failed"
  | "pi://template_values_requested"
  | "pi://insert_success"
  | "theme://changed"
  | "shortcut://triggered"
  | "insert_key_pressed"
  | "ai://stream"
  | "ai://completed"
  | "ai://failed";

export type EventListener<T = unknown> = (payload: T) => void;

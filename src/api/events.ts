/**
 * Tauri event type definitions.
 *
 * Each member must correspond to a constant in `src-tauri/src/events.rs`
 * and have at least one backend `emit()` call site.
 */

export type TauriEvent =
  | "clipboard://new"
  | "data-transfer://progress"
  | "data-transfer://completed"
  | "data-transfer://failed"
  | "pi://lookup_failed"
  | "pi://template_values_requested"
  | "pi://insert_success"
  | "insert_key_pressed"
  | "ai://stream"
  | "ai://completed"
  | "ai://failed";

export type EventListener<T = unknown> = (payload: T) => void;

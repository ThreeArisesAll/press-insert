/**
 * Dev-only hook that subscribes to structured insert timing events
 * emitted by the Rust backend and logs them to the console.
 *
 * In production builds this hook is a no-op.
 */
import { isTauriEnvironment } from "../utils/tauriEnvironment";
import { useTauriEventListener } from "./useTauriEventListener";
import { EVENT_PERFORMANCE_INSERT_TIMING } from "../constants/tauriEvents";

interface InsertTimingEvent {
  flow_kind: "single" | "combo";
  is_file_content: boolean;
  outcome: "success" | "manual_paste" | "failed";
  total_ms: number;
  window_action_ms: number | null;
  clipboard_write_ms: number | null;
  clipboard_ready_wait_ms: number | null;
  focus_restore_ms: number | null;
  focus_stability_wait_ms: number | null;
  paste_dispatch_ms: number | null;
  post_paste_restore_wait_ms: number | null;
}

export function useInsertTimingLog() {
  useTauriEventListener<InsertTimingEvent>(
    EVENT_PERFORMANCE_INSERT_TIMING,
    (event) => {
      const t = event.payload;
      const stages: string[] = [];
      if (t.window_action_ms != null) stages.push(`window=${t.window_action_ms}ms`);
      if (t.clipboard_write_ms != null) stages.push(`clip_write=${t.clipboard_write_ms}ms`);
      if (t.clipboard_ready_wait_ms != null) stages.push(`clip_ready=${t.clipboard_ready_wait_ms}ms`);
      if (t.focus_restore_ms != null) stages.push(`focus=${t.focus_restore_ms}ms`);
      if (t.focus_stability_wait_ms != null) stages.push(`focus_stable=${t.focus_stability_wait_ms}ms`);
      if (t.paste_dispatch_ms != null) stages.push(`paste=${t.paste_dispatch_ms}ms`);
      if (t.post_paste_restore_wait_ms != null) stages.push(`restore=${t.post_paste_restore_wait_ms}ms`);

      console.log(
        `[perf] ${t.flow_kind} ${t.is_file_content ? "file" : "text"} ` +
          `${t.outcome} total=${t.total_ms}ms | ${stages.join(" → ")}`,
      );
    },
    {
      enabled: import.meta.env.DEV && isTauriEnvironment(),
      onError: () => {
        // Event system may not be available in test environments
      },
    },
  );
}

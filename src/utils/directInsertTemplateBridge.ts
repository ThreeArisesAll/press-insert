import { resolveDirectInsertTemplateValues, type DirectInsertTemplateValuesRequest } from "../api";
import { useTemplateVariablesStore } from "../store";
import {
  EVENT_PI_DIRECT_INSERT_BRIDGE_DISCONNECTED,
  type DirectInsertBridgeDisconnectedDetail,
} from "../constants/tauriEvents";

/**
 * Set of request IDs currently being processed.
 *
 * Prevents double-processing when both the event listener
 * (`pi://template_values_requested`) and the mount-time recovery check
 * (`checkPendingTemplateRequests`) deliver the same request. The entry is
 * removed in a `finally` block so the set does not grow unboundedly.
 */
const inFlightRequestIds = new Set<string>();

/**
 * Handle a direct-insert template values request from the Tauri backend.
 * Collects variable values from the template variables store, then resolves
 * the request by sending the values (or an error message) back to the backend.
 * Silently returns if the request ID is missing, empty, or already being
 * processed (deduplication guard for the event-listener / mount-check overlap).
 *
 * @param payload - The request payload containing the request ID and variable definitions.
 * @returns A promise that resolves when the backend has been notified.
 */
export async function handleDirectInsertTemplateValuesRequest(
  payload: DirectInsertTemplateValuesRequest,
): Promise<void> {
  const requestId = payload.requestId?.trim();
  if (!requestId) {
    return;
  }

  // Deduplication: if this request ID is already being processed (e.g. the
  // event listener and the mount-time recovery check both delivered it),
  // skip the duplicate to avoid opening two dialogs for the same request.
  if (inFlightRequestIds.has(requestId)) {
    return;
  }
  inFlightRequestIds.add(requestId);

  try {
    const values = await useTemplateVariablesStore.getState().requestVariables(payload.variables, "detached");
    await resolveDirectInsertTemplateValues(requestId, values);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // H4 fix: if the error-report fallback also fails, the backend's pending
    // job is orphaned (IPC truly unavailable). Per ADR-0004, dispatch a new
    // termination event so app-level listeners can surface a recovery prompt
    // (e.g. "restart the app"). This is not a timer-based cleanup — it is an
    // event-driven signal fired at the moment the orphan is detected.
    try {
      await resolveDirectInsertTemplateValues(requestId, null, message);
    } catch (resolveError) {
      console.error(
        "[directInsertTemplateBridge] Both resolve and error-report IPC calls failed; pending job is orphaned:",
        { requestId, originalError: message, resolveError },
      );
      window.dispatchEvent(
        new CustomEvent<DirectInsertBridgeDisconnectedDetail>(EVENT_PI_DIRECT_INSERT_BRIDGE_DISCONNECTED, {
          detail: { requestId, lastError: message },
        }),
      );
    }
  } finally {
    inFlightRequestIds.delete(requestId);
  }
}

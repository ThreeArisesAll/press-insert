import { resolveDirectInsertTemplateValues, type DirectInsertTemplateValuesRequest } from "../api";
import { useTemplateVariablesStore } from "../store";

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
    // If reporting the error also fails (e.g. IPC down), swallow it here so
    // the caller's `void` does not produce an unhandled rejection. The
    // pending job will remain in the store until the user retries or the
    // app restarts; the frontend stays stable.
    await resolveDirectInsertTemplateValues(requestId, null, message).catch((resolveError) => {
      console.error("[directInsertTemplateBridge] Failed to report template values error to backend:", resolveError);
    });
  } finally {
    inFlightRequestIds.delete(requestId);
  }
}

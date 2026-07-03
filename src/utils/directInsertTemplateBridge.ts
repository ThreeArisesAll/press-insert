import { resolveDirectInsertTemplateValues, type DirectInsertTemplateValuesRequest } from "../api";
import { useTemplateVariablesStore } from "../store";

/**
 * Handle a direct-insert template values request from the Tauri backend.
 * Collects variable values from the template variables store, then resolves
 * the request by sending the values (or an error message) back to the backend.
 * Silently returns if the request ID is missing or empty.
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
  }
}

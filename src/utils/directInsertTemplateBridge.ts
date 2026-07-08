import { resolveDirectInsertTemplateValues, type DirectInsertTemplateValuesRequest } from "../api";
import { useTemplateVariablesStore } from "../store";
import {
  EVENT_PI_DIRECT_INSERT_BRIDGE_DISCONNECTED,
  type DirectInsertBridgeDisconnectedDetail,
} from "../constants/tauriEvents";

const inFlightRequestIds = new Set<string>();

export async function handleDirectInsertTemplateValuesRequest(
  payload: DirectInsertTemplateValuesRequest,
): Promise<void> {
  const requestId = payload.requestId?.trim();
  if (!requestId) {
    return;
  }

  if (inFlightRequestIds.has(requestId)) {
    return;
  }
  inFlightRequestIds.add(requestId);

  try {
    const values = await useTemplateVariablesStore.getState().requestVariables(payload.variables, "detached");
    await resolveDirectInsertTemplateValues(requestId, values);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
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

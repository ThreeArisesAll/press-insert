import { resolveDirectInsertTemplateValues, type DirectInsertTemplateValuesRequest } from "../api";
import { useTemplateVariablesStore } from "../store";
import { errorMessage } from "../utils/errors";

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
    const message = errorMessage(error);
    try {
      await resolveDirectInsertTemplateValues(requestId, null, message);
    } catch (resolveError) {
      // ponytail: both IPC calls failed — backend IPC is dead. The orphaned
      // pending job self-heals on the next trigger (PendingTemplateJobStore
      // eviction by new-trigger/lookup-failed). Logged only; no recovery
      // prompt was ever wired. Re-add an event + listener together if one is
      // needed.
      console.error(
        "[directInsertTemplateBridge] Both resolve and error-report IPC calls failed; pending job is orphaned:",
        { requestId, originalError: message, resolveError },
      );
    }
  } finally {
    inFlightRequestIds.delete(requestId);
  }
}

import {
  resolveDirectInsertTemplateValues,
  type DirectInsertTemplateValuesRequest,
} from "../api/tauri";
import { useTemplateVariablesStore } from "../store";

export async function handleDirectInsertTemplateValuesRequest(
  payload: DirectInsertTemplateValuesRequest
): Promise<void> {
  const requestId = payload.requestId?.trim();
  if (!requestId) {
    return;
  }

  try {
    const values = await useTemplateVariablesStore.getState().requestVariables(payload.variables);
    await resolveDirectInsertTemplateValues(requestId, values);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await resolveDirectInsertTemplateValues(requestId, null, message);
  }
}

import { listen } from "@tauri-apps/api/event";
import {
  checkPendingTemplateRequests,
  resolveDirectInsertTemplateValues,
  type DirectInsertTemplateValuesRequest,
  type TemplateValues,
} from "../api";
import {
  EVENT_PI_LOOKUP_FAILED,
  EVENT_PI_TEMPLATE_REQUEST_EXPIRED,
  EVENT_PI_TEMPLATE_VALUES_REQUESTED,
} from "../constants/tauriEvents";
import { useNotificationStore, useTemplateVariablesStore } from "../store";
import { errorMessage } from "./errors";
import { playSound } from "./sound";
import { closeExistingDialogWindow, TemplateVariablesWindowCloseError } from "./templateVariablesDetachedDialog";

interface ActiveRequest {
  requestId: string;
  controller: AbortController;
  dialogResult: Promise<TemplateValues | null>;
}

/** Owns a Direct Insert template request from backend notification to resolution. */
export async function startDirectInsertTemplateRequests(): Promise<() => void> {
  let stopped = false;
  let active: ActiveRequest | null = null;
  const resolving = new Map<string, AbortController>();
  let lastEndedRequestId: string | null = null;
  let generation = 0;
  let refreshRequested = false;
  let refreshing = false;
  let ready = false;
  let reconciledInitialSnapshot = false;
  let transition: Promise<void> = Promise.resolve();

  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const next = transition.then(task, task);
    transition = next.catch((error) => {
      console.error("[directInsertTemplateBridge] Request transition failed:", error);
    });
    return next;
  };

  const resolve = async (
    requestId: string,
    values: TemplateValues | null,
    signal: AbortSignal,
    error?: string,
  ): Promise<void> => {
    try {
      await resolveDirectInsertTemplateValues(requestId, values, error);
    } catch (resolveError) {
      if (signal.aborted) {
        return;
      }
      if (error !== undefined) {
        console.error("[directInsertTemplateBridge] Failed to report template request error:", resolveError);
        return;
      }
      try {
        await resolveDirectInsertTemplateValues(requestId, null, errorMessage(resolveError));
      } catch (reportError) {
        console.error("[directInsertTemplateBridge] Both resolve and error-report IPC calls failed:", {
          requestId,
          resolveError,
          reportError,
        });
      }
    }
  };

  const complete = async (request: ActiveRequest, values: TemplateValues | null, error?: unknown): Promise<void> => {
    if (stopped || active !== request || request.controller.signal.aborted) {
      return;
    }
    lastEndedRequestId = request.requestId;
    active = null;
    resolving.set(request.requestId, request.controller);
    const report =
      error !== undefined ?
        resolve(request.requestId, null, request.controller.signal, errorMessage(error))
      : resolve(request.requestId, values, request.controller.signal);
    const clearResolving = () => {
      if (resolving.get(request.requestId) === request.controller) {
        resolving.delete(request.requestId);
      }
    };
    void report.then(clearResolving, (reportError) => {
      clearResolving();
      console.error("[directInsertTemplateBridge] Template resolution failed:", reportError);
    });
  };

  const applyPending = async (request: DirectInsertTemplateValuesRequest | null, version: number): Promise<void> => {
    if (stopped || version !== generation) {
      return;
    }
    if (!reconciledInitialSnapshot) {
      reconciledInitialSnapshot = true;
      if (!request) {
        await closeExistingDialogWindow();
        return;
      }
    }
    if (active?.requestId === request?.requestId) {
      return;
    }
    if (active) {
      const previous = active;
      previous.controller.abort();
      try {
        await previous.dialogResult;
      } catch (error) {
        if (error instanceof TemplateVariablesWindowCloseError) {
          console.error("[directInsertTemplateBridge] Previous template window failed to close:", error);
        }
      }
      lastEndedRequestId = previous.requestId;
      if (active === previous) {
        active = null;
      }
    }
    if (stopped || version !== generation || !request || request.requestId === lastEndedRequestId) {
      return;
    }

    const controller = new AbortController();
    const current: ActiveRequest = { requestId: request.requestId, controller, dialogResult: Promise.resolve(null) };
    active = current;
    current.dialogResult = useTemplateVariablesStore
      .getState()
      .requestVariables(request.variables, { requestId: request.requestId, signal: controller.signal });
    void current.dialogResult.then(
      (values) => {
        void enqueue(() => complete(current, values));
      },
      (error) => {
        void enqueue(() => complete(current, null, error));
      },
    );
  };

  const refresh = (): void => {
    generation += 1;
    refreshRequested = true;
    if (!ready || refreshing) {
      return;
    }
    refreshing = true;
    void (async () => {
      try {
        while (refreshRequested && !stopped) {
          refreshRequested = false;
          const version = generation;
          try {
            const pending = await checkPendingTemplateRequests();
            if (version !== generation) {
              refreshRequested = true;
              continue;
            }
            await enqueue(() => applyPending(pending[0] ?? null, version));
          } catch (error) {
            console.error("[directInsertTemplateBridge] Failed to check pending template requests:", error);
          }
        }
      } finally {
        refreshing = false;
      }
    })();
  };

  const unlistenExpired = await listen<{ requestId: string }>(EVENT_PI_TEMPLATE_REQUEST_EXPIRED, (event) => {
    const requestId = event.payload?.requestId;
    if (!requestId) {
      return;
    }
    useNotificationStore
      .getState()
      .enqueue({ message: "Direct Insert template request expired after five minutes.", type: "error" });
    playSound("/sounds/cancel-2.mp3");
    if (active?.requestId === requestId && !active.controller.signal.aborted) {
      active.controller.abort();
      lastEndedRequestId = requestId;
    }
    resolving.get(requestId)?.abort();
    resolving.delete(requestId);
    refresh();
  });
  let unlistenRequested: (() => void) | null = null;
  let unlistenLookupFailed: (() => void) | null = null;
  try {
    unlistenRequested = await listen<DirectInsertTemplateValuesRequest>(EVENT_PI_TEMPLATE_VALUES_REQUESTED, () => {
      refresh();
    });
    // A failed replacement can evict the previous backend request without
    // emitting a new request. Requery rather than closing any window by label.
    unlistenLookupFailed = await listen(EVENT_PI_LOOKUP_FAILED, () => {
      refresh();
    });
  } catch (error) {
    unlistenRequested?.();
    unlistenExpired();
    throw error;
  }

  ready = true;
  refresh();
  return () => {
    stopped = true;
    generation += 1;
    unlistenRequested?.();
    unlistenExpired();
    unlistenLookupFailed?.();
    active?.controller.abort();
    resolving.forEach((controller) => controller.abort());
    resolving.clear();
  };
}

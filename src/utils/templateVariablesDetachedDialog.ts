import { listen, TauriEvent } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { WindowOptions } from "@tauri-apps/api/window";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
import { getInsertTargetFocusAnchorContext, type FocusAnchorContext } from "../api";
import type { TemplateValues } from "../store/useTemplateVariablesStore";

const TEMPLATE_VARIABLES_WINDOW_LABEL = "template-variables-dialog";
const closingWindows = new Map<string, Promise<void>>();
const DIALOG_CLOSE_TIMEOUT_MS = 3000;
export class TemplateVariablesWindowCloseError extends Error {
  constructor(cause?: unknown) {
    super("Template variables window did not close.", { cause });
  }
}
export const TEMPLATE_VARIABLES_RESOLVED_EVENT = "template-variables://resolved";
export const TEMPLATE_VARIABLES_CANCELLED_EVENT = "template-variables://cancelled";

const DIALOG_WIDTH = 400;
const DIALOG_MIN_HEIGHT = 216;
const DIALOG_BASE_HEIGHT = 216;
const DIALOG_ROW_HEIGHT = 72;
const DIALOG_MAX_HEIGHT_RATIO = 0.9;

export interface TemplateVariablesResolvedPayload {
  requestId: string;
  values: TemplateValues;
}

export interface TemplateVariablesCancelledPayload {
  requestId: string;
}

const calculateDialogHeight = (variablesCount: number, maxDialogHeight: number): number => {
  const normalizedMaxHeight = Math.max(1, maxDialogHeight);
  const minDialogHeight = Math.min(DIALOG_MIN_HEIGHT, normalizedMaxHeight);
  const estimatedHeight = DIALOG_BASE_HEIGHT + variablesCount * DIALOG_ROW_HEIGHT;
  return Math.max(minDialogHeight, Math.min(normalizedMaxHeight, estimatedHeight));
};

const getMaxDialogHeight = (anchorContext: FocusAnchorContext | null): number => {
  const monitorHeight = anchorContext?.monitor_work_area.height;
  if (typeof monitorHeight === "number" && monitorHeight > 0) {
    return Math.max(1, Math.floor(monitorHeight * DIALOG_MAX_HEIGHT_RATIO));
  }

  const fallbackHeight = window.screen?.availHeight || window.innerHeight || 720;
  return Math.max(1, Math.floor(fallbackHeight * DIALOG_MAX_HEIGHT_RATIO));
};

const buildDialogUrl = (
  requestId: string,
  variables: string[],
  maxHeight: number,
  initialValues: TemplateValues,
): string => {
  const encodedVariables = encodeURIComponent(JSON.stringify(variables));
  const encodedInitialValues = encodeURIComponent(JSON.stringify(initialValues));
  return `/?view=template-variables&requestId=${encodeURIComponent(
    requestId,
  )}&variables=${encodedVariables}&maxHeight=${encodeURIComponent(
    String(maxHeight),
  )}&initialValues=${encodedInitialValues}`;
};

const closeWindowAndConfirm = async (dialogWindow: WebviewWindow, destroyed?: Promise<void>): Promise<void> => {
  let timeout: ReturnType<typeof setTimeout>;
  let unlisten: (() => void) | undefined;
  let finished = false;
  let confirmClosed!: () => void;
  const confirmed = new Promise<void>((resolve) => {
    confirmClosed = resolve;
  });
  if (destroyed) {
    void destroyed.then(confirmClosed);
  }
  try {
    await Promise.race([
      (async () => {
        if (!destroyed) {
          unlisten = await dialogWindow.once(TauriEvent.WINDOW_DESTROYED, () => confirmClosed());
        }
        if (finished) {
          unlisten?.();
          return;
        }
        void dialogWindow.close().then(
          async () => {
            try {
              if (!(await WebviewWindow.getByLabel(TEMPLATE_VARIABLES_WINDOW_LABEL))) {
                confirmClosed();
              }
            } catch {
              // The destruction event can still confirm closure.
            }
          },
          () => {},
        );
        await confirmed;
      })(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new TemplateVariablesWindowCloseError()), DIALOG_CLOSE_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    if (error instanceof TemplateVariablesWindowCloseError) {
      throw error;
    }
    throw new TemplateVariablesWindowCloseError(error);
  } finally {
    finished = true;
    unlisten?.();
    clearTimeout(timeout!);
  }
};

export const closeExistingDialogWindow = async (): Promise<void> => {
  let existing: WebviewWindow | null;
  let timeout: ReturnType<typeof setTimeout>;
  try {
    existing = await Promise.race([
      WebviewWindow.getByLabel(TEMPLATE_VARIABLES_WINDOW_LABEL),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new TemplateVariablesWindowCloseError()), DIALOG_CLOSE_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    if (error instanceof TemplateVariablesWindowCloseError) {
      throw error;
    }
    throw new TemplateVariablesWindowCloseError(error);
  } finally {
    clearTimeout(timeout!);
  }
  if (existing) {
    await closeWindowAndConfirm(existing);
  }
};

export const waitForDetachedWindowClose = async (requestId: string): Promise<void> => {
  const closing = closingWindows.get(requestId);
  try {
    await closing;
  } finally {
    if (closingWindows.get(requestId) === closing) {
      closingWindows.delete(requestId);
    }
  }
};

interface DetachedTemplateRequest {
  requestId: string;
  variables: string[];
  initialValues: TemplateValues;
  signal: AbortSignal;
}

const requestEndedError = (): Error => Object.assign(new Error("Template request ended."), { name: "AbortError" });

export async function requestTemplateVariablesDetached({
  requestId,
  variables,
  initialValues,
  signal,
}: DetachedTemplateRequest): Promise<TemplateValues | null> {
  if (variables.length === 0) {
    return {};
  }
  if (signal.aborted) {
    throw requestEndedError();
  }

  // A main-window reload can leave its old detached window alive. The fixed
  // label must be free before this request creates another one.
  await closeExistingDialogWindow();
  if (signal.aborted) {
    throw requestEndedError();
  }

  const anchorContext = await getInsertTargetFocusAnchorContext().catch(() => null);
  if (signal.aborted) {
    throw requestEndedError();
  }
  const maxDialogHeight = getMaxDialogHeight(anchorContext);
  const dialogHeight = calculateDialogHeight(variables.length, maxDialogHeight);

  const windowOptions: WindowOptions & { url: string } = {
    url: buildDialogUrl(requestId, variables, maxDialogHeight, initialValues),
    title: "Fill Template Variables",
    width: DIALOG_WIDTH,
    height: dialogHeight,
    minWidth: DIALOG_WIDTH,
    minHeight: Math.min(DIALOG_MIN_HEIGHT, dialogHeight),
    maxHeight: maxDialogHeight,
    maxWidth: DIALOG_WIDTH,
    resizable: false,
    decorations: false,
    transparent: true,
    shadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focus: true,
    center: !anchorContext,
    visible: !anchorContext,
  };

  let resolvePromise: (value: TemplateValues | null) => void;
  let rejectPromise: (reason?: unknown) => void;

  const resultPromise = new Promise<TemplateValues | null>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });

  const lifecycleUnlistens: (() => void)[] = [];
  let dialogWindow: WebviewWindow | null = null;
  let settled = false;
  let closing = false;
  let closePromise: Promise<void> | null = null;
  let confirmDestroyed!: () => void;
  const destroyed = new Promise<void>((resolve) => {
    confirmDestroyed = resolve;
  });
  const cleanup = (): void => {
    signal.removeEventListener("abort", onAbort);
    lifecycleUnlistens.forEach((unlisten) => unlisten());
    lifecycleUnlistens.length = 0;
  };
  const settle = (value: TemplateValues | null, error?: unknown): void => {
    if (settled) {
      return;
    }
    settled = true;
    cleanup();

    if (error) {
      rejectPromise(error);
      return;
    }
    resolvePromise(value);
  };

  const beginClose = (): Promise<void> => {
    if (closePromise) {
      return closePromise;
    }
    closing = true;
    closePromise = dialogWindow ? closeWindowAndConfirm(dialogWindow, destroyed) : Promise.resolve();
    closingWindows.set(requestId, closePromise);
    return closePromise;
  };
  const closeAndSettle = (value: TemplateValues | null, error?: unknown): void => {
    if (closing || settled) {
      return;
    }
    void beginClose().then(
      () => settle(value, error),
      (closeError) => settle(null, error ?? closeError),
    );
  };
  const onAbort = (): void => {
    if (dialogWindow) {
      void beginClose().catch(() => {});
      settle(null, requestEndedError());
    }
  };
  signal.addEventListener("abort", onAbort, { once: true });

  try {
    lifecycleUnlistens.push(
      await listen<TemplateVariablesResolvedPayload>(TEMPLATE_VARIABLES_RESOLVED_EVENT, (event) => {
        if (event.payload?.requestId === requestId) {
          closeAndSettle(event.payload.values);
        }
      }),
    );
    if (signal.aborted) {
      throw requestEndedError();
    }

    lifecycleUnlistens.push(
      await listen<TemplateVariablesCancelledPayload>(TEMPLATE_VARIABLES_CANCELLED_EVENT, (event) => {
        if (event.payload?.requestId === requestId) {
          closeAndSettle(null);
        }
      }),
    );
    if (signal.aborted) {
      throw requestEndedError();
    }

    lifecycleUnlistens.push(
      await listen(
        TauriEvent.WINDOW_DESTROYED,
        () => {
          confirmDestroyed();
          if (!closing) {
            settle(null, new Error("Template variables window closed unexpectedly."));
          }
        },
        { target: { kind: "WebviewWindow", label: TEMPLATE_VARIABLES_WINDOW_LABEL } },
      ),
    );
    if (signal.aborted) {
      throw requestEndedError();
    }

    dialogWindow = new WebviewWindow(TEMPLATE_VARIABLES_WINDOW_LABEL, windowOptions);
    dialogWindow.once(TauriEvent.WINDOW_CREATED, async () => {
      if (!anchorContext || signal.aborted) {
        return;
      }
      const repositioned = await centerDialogOnMonitor(dialogWindow!, anchorContext);
      if (signal.aborted) {
        return;
      }
      await dialogWindow!.show();
      if (repositioned) {
        await dialogWindow!.setFocus();
      }
    });
    dialogWindow.once("tauri://error", (event) => {
      const message = typeof event.payload === "string" ? event.payload : "Failed to create template variables window.";
      settle(null, new Error(message));
    });
    if (signal.aborted) {
      onAbort();
    }
  } catch (error) {
    cleanup();
    throw error;
  }

  return resultPromise;
}

const centerDialogOnMonitor = async (dialogWindow: WebviewWindow, context: FocusAnchorContext): Promise<boolean> => {
  try {
    const windowSize = await dialogWindow.outerSize();
    const monitor = context.monitor_work_area;
    const targetX = monitor.x + Math.max(0, Math.floor((monitor.width - windowSize.width) / 2));
    const targetY = monitor.y + Math.max(0, Math.floor((monitor.height - windowSize.height) / 2));

    await dialogWindow.setPosition(new PhysicalPosition(targetX, targetY));
    return true;
  } catch (error) {
    console.error("[TemplateVariablesDetachedDialog] Failed to center detached window on monitor:", error);
    return false;
  }
};

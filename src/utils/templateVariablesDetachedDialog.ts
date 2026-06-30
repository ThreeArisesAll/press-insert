import { listen, TauriEvent } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { WindowOptions } from "@tauri-apps/api/window";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
import { getPreviousFocusAnchorContext, type FocusAnchorContext } from "../api";
import type { TemplateValues } from "../store/useTemplateVariablesStore";

const TEMPLATE_VARIABLES_WINDOW_LABEL = "template-variables-dialog";
export const TEMPLATE_VARIABLES_RESOLVED_EVENT = "template-variables://resolved";

const DIALOG_WIDTH = 400;
const DIALOG_MIN_HEIGHT = 216;
const DIALOG_BASE_HEIGHT = 216;
const DIALOG_ROW_HEIGHT = 72;
const DIALOG_MAX_HEIGHT_RATIO = 0.9;

export interface TemplateVariablesResolvedPayload {
  requestId: string;
  values: TemplateValues | null;
}

const createRequestId = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `template-vars-${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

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

export const closeExistingDialogWindow = async (): Promise<void> => {
  const existing = await WebviewWindow.getByLabel(TEMPLATE_VARIABLES_WINDOW_LABEL);
  if (existing) {
    await existing.close();
  }
};

export async function requestTemplateVariablesDetached(
  variables: string[],
  initialValues: TemplateValues = {},
): Promise<TemplateValues | null> {
  if (variables.length === 0) {
    return {};
  }

  await closeExistingDialogWindow();

  const anchorContext = await getPreviousFocusAnchorContext().catch(() => null);
  const requestId = createRequestId();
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

  let settled = false;
  let unlistenResult: (() => void) | null = null;
  const settle = (value: TemplateValues | null, error?: unknown): void => {
    if (settled) {
      return;
    }
    settled = true;
    unlistenResult?.();
    unlistenResult = null;

    if (error) {
      rejectPromise(error);
      return;
    }
    resolvePromise(value);
  };

  unlistenResult = await listen<TemplateVariablesResolvedPayload>(TEMPLATE_VARIABLES_RESOLVED_EVENT, (event) => {
    if (!event.payload || event.payload.requestId !== requestId) {
      return;
    }
    settle(event.payload.values ?? null);
  });

  const dialogWindow = new WebviewWindow(TEMPLATE_VARIABLES_WINDOW_LABEL, windowOptions);
  dialogWindow.once(TauriEvent.WINDOW_CREATED, async () => {
    if (!anchorContext) {
      return;
    }

    const repositioned = await centerDialogOnMonitor(dialogWindow, anchorContext);
    if (repositioned) {
      await dialogWindow.show();
      await dialogWindow.setFocus();
      return;
    }

    await dialogWindow.show();
  });
  dialogWindow.once(TauriEvent.WINDOW_DESTROYED, () => {
    settle(null);
  });
  dialogWindow.once("tauri://error", (event) => {
    const errorMessage =
      typeof event.payload === "string" ? event.payload : "Failed to create template variables window.";
    settle(null, new Error(errorMessage));
  });

  return resultPromise;
}

// Known limitation: despite the focus-anchor context being available, this
// centers the dialog on the monitor work area rather than positioning it near
// the cursor anchor. TemplateVariablesWindow.resizeWindowToContent also
// re-centers after mount, so anchor-based placement would need coordination
// across both call sites; left as a future improvement.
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

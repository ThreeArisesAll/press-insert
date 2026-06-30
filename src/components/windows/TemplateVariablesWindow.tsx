import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { LogicalSize, PhysicalPosition } from "@tauri-apps/api/dpi";
import { useI18n } from "../../i18n";
import { useGlobalKeydown } from "../../hooks/useGlobalKeydown";
import type { TemplateValues } from "../../store/useTemplateVariablesStore";
import { trimTemplateValues } from "../../utils/templateVariableValues";
import { X } from "../Icon";
import { MODAL_CLOSE_BUTTON_CLASS, MODAL_FOOTER_BUTTON_CLASS } from "../modals/common/modalStyles";
import { ModalActions, ModalButton } from "../modals/common/ModalTemplate";
import { resolveDirectInsertTemplateValues } from "../../api";
import {
  TEMPLATE_VARIABLES_CANCELLED_EVENT,
  TEMPLATE_VARIABLES_FAILED_EVENT,
  TEMPLATE_VARIABLES_RESOLVED_EVENT,
  type TemplateVariablesCancelledPayload,
  type TemplateVariablesFailedPayload,
  type TemplateVariablesResolvedPayload,
} from "../../utils/templateVariablesDetachedDialog";

interface TemplateVariablesWindowQuery {
  requestId: string;
  variables: string[];
  maxHeight: number | null;
  initialValues: TemplateValues;
}

const parseVariables = (rawValue: string | null): string[] => {
  if (!rawValue) {
    return [];
  }

  try {
    const parsed = JSON.parse(rawValue);
    if (!Array.isArray(parsed)) {
      return [];
    }

    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== "string") continue;
      const trimmed = item.trim();
      if (trimmed.length > 0 && !seen.has(trimmed)) {
        seen.add(trimmed);
        result.push(trimmed);
      }
    }
    return result;
  } catch {
    return [];
  }
};

const parseInitialValues = (rawValue: string | null, variables: string[]): TemplateValues => {
  if (!rawValue) {
    return {};
  }

  try {
    const parsed = JSON.parse(rawValue);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }

    return variables.reduce<TemplateValues>((result, variable) => {
      const value = parsed[variable];
      result[variable] = typeof value === "string" ? value : "";
      return result;
    }, {});
  } catch {
    return {};
  }
};

const parseWindowQuery = (): TemplateVariablesWindowQuery => {
  const params = new URLSearchParams(window.location.search);
  const rawMaxHeight = params.get("maxHeight");
  const parsedMaxHeight = Number(rawMaxHeight);
  const maxHeight = Number.isFinite(parsedMaxHeight) && parsedMaxHeight > 0 ? parsedMaxHeight : null;
  const variables = parseVariables(params.get("variables"));

  return {
    requestId: params.get("requestId") ?? "",
    variables,
    maxHeight,
    initialValues: parseInitialValues(params.get("initialValues"), variables),
  };
};

const closeCurrentWindow = async (): Promise<void> => {
  try {
    await getCurrentWindow().close();
  } catch {}
};

// Dialog-registration exemption (AGENTS.md "Modal 快捷键管理"): this component
// runs in a separate OS window with its own WebView/JS context, so it cannot
// call the main window's useModalStore.registerExternalDialog (different JS
// realm). Registration from the main-window side is unnecessary here because
// direct-insert runs with the main window hidden (no main-window shortcuts can
// fire without focus) and the backend InsertSessionGuard serializes insert
// operations. Escape is handled locally via useGlobalKeydown below.
export const TemplateVariablesWindow: React.FC = () => {
  const { t } = useI18n();
  const { requestId, variables, maxHeight, initialValues } = useMemo(() => parseWindowQuery(), []);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [values, setValues] = useState<TemplateValues>(() => {
    return variables.reduce<TemplateValues>((result, variable) => {
      result[variable] = initialValues[variable] ?? "";
      return result;
    }, {});
  });
  const [error, setError] = useState<string | null>(null);
  const [isWindowFocused, setIsWindowFocused] = useState(() => document.hasFocus());
  const firstInputRef = useRef<HTMLInputElement | null>(null);
  // Guards against duplicate emit when confirm/cancel/Escape fire in quick
  // succession (e.g. user clicks Insert then presses Escape before the
  // window finishes closing). The store-side settle also deduplicates, but
  // skipping the second emit avoids a wasted IPC round-trip.
  const settledRef = useRef(false);

  const canSubmit = useMemo(() => {
    if (!requestId || variables.length === 0) {
      return false;
    }
    return variables.every((variable) => variable in values);
  }, [requestId, values, variables]);

  const reportFailureToBackend = useCallback(
    async (errorMessage: string): Promise<void> => {
      if (!requestId) {
        return;
      }
      try {
        await resolveDirectInsertTemplateValues(requestId, null, errorMessage);
      } catch {
        // Backend will time out; window closure is the only other signal we can give.
      }
    },
    [requestId],
  );

  const resolveAndClose = useCallback(
    async (resolvedValues: TemplateValues | null) => {
      if (settledRef.current) {
        return;
      }
      settledRef.current = true;

      if (!requestId) {
        await closeCurrentWindow();
        return;
      }

      if (resolvedValues === null) {
        const payload: TemplateVariablesCancelledPayload = { requestId };
        try {
          await emit(TEMPLATE_VARIABLES_CANCELLED_EVENT, payload);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await reportFailureToBackend(`Template variables window cancelled event failed: ${message}`);
        } finally {
          await closeCurrentWindow();
        }
        return;
      }

      const payload: TemplateVariablesResolvedPayload = { requestId, values: resolvedValues };
      try {
        await emit(TEMPLATE_VARIABLES_RESOLVED_EVENT, payload);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[TemplateVariablesWindow] Failed to emit resolved values:", error);
        await reportFailureToBackend(`Template variables window resolved event failed: ${message}`);
      } finally {
        await closeCurrentWindow();
      }
    },
    [requestId, reportFailureToBackend],
  );

  useEffect(() => {
    if (!requestId || variables.length === 0) {
      void resolveAndClose(null);
      return;
    }

    if (firstInputRef.current) {
      firstInputRef.current.focus();
      firstInputRef.current.select();
    }
  }, [requestId, resolveAndClose, variables.length]);

  const handleCancel = useCallback(() => {
    void resolveAndClose(null);
  }, [resolveAndClose]);

  useGlobalKeydown(
    (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        handleCancel();
      }
    },
    { enabled: true },
  );

  useEffect(() => {
    const previousHtmlBackground = document.documentElement.style.backgroundColor;
    const previousBodyBackground = document.body.style.backgroundColor;

    document.documentElement.style.backgroundColor = "transparent";
    document.body.style.backgroundColor = "transparent";

    return () => {
      document.documentElement.style.backgroundColor = previousHtmlBackground;
      document.body.style.backgroundColor = previousBodyBackground;
    };
  }, []);

  useEffect(() => {
    const handleFocus = () => setIsWindowFocused(true);
    const handleBlur = () => setIsWindowFocused(false);

    window.addEventListener("focus", handleFocus);
    window.addEventListener("blur", handleBlur);

    return () => {
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("blur", handleBlur);
    };
  }, []);

  const resizeWindowToContent = useCallback(async () => {
    const root = rootRef.current;
    if (!root) {
      return;
    }

    try {
      const currentWindow = getCurrentWindow();
      const maxHeightLogical = Math.min(
        800,
        Math.max(1, Math.floor(maxHeight ?? window.screen?.availHeight ?? window.innerHeight)),
      );
      const contentHeightLogical = Math.max(1, Math.ceil(root.scrollHeight));
      const targetHeightLogical = Math.min(maxHeightLogical, contentHeightLogical);

      const scaleFactor = await currentWindow.scaleFactor();
      const outerSize = await currentWindow.outerSize();
      const widthLogical = Math.max(1, Math.round(outerSize.width / scaleFactor));

      await currentWindow.setSize(new LogicalSize(widthLogical, targetHeightLogical));

      const monitor = await currentMonitor();
      if (monitor) {
        const windowSize = await currentWindow.outerSize();
        const targetX =
          monitor.workArea.position.x + Math.max(0, Math.floor((monitor.workArea.size.width - windowSize.width) / 2));
        const targetY =
          monitor.workArea.position.y + Math.max(0, Math.floor((monitor.workArea.size.height - windowSize.height) / 2));
        await currentWindow.setPosition(new PhysicalPosition(targetX, targetY));
      }
    } catch {}
  }, [maxHeight]);

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
      if (!cancelled) {
        await resizeWindowToContent();
      }
    };
    void run();

    return () => {
      cancelled = true;
    };
  }, [resizeWindowToContent, variables.length, error]);

  const handleConfirm = useCallback(async () => {
    await resolveAndClose(trimTemplateValues(values));
  }, [resolveAndClose, values]);

  return (
    <div
      ref={rootRef}
      className={`relative w-full max-h-[800px] overflow-hidden bg-background text-foreground perfect-flat p-4 rounded-2xl border-0 flex flex-col transition-opacity duration-200 ${isWindowFocused ? "opacity-100" : "opacity-80"}`}
    >
      <button
        type="button"
        className={MODAL_CLOSE_BUTTON_CLASS}
        aria-label={t("modalTemplate.close")}
        onClick={handleCancel}
      >
        <X className="w-5 h-5" />
      </button>

      <div className="mb-4 shrink-0">
        <div
          data-tauri-drag-region
          className="cursor-move select-none"
          onMouseDown={(event) => {
            if (event.button !== 0) {
              return;
            }
            void getCurrentWindow()
              .startDragging()
              .catch(() => {});
          }}
        >
          <p className="flex items-center justify-center gap-2 font-semibold uppercase text-foreground">
            <span className="grid grid-cols-2 gap-1" aria-hidden="true">
              {Array.from({ length: 6 }, (_, i) => (
                <span key={i} className="w-0.5 h-0.5 rounded-full bg-foreground-variant" />
              ))}
            </span>
            <span>{t("templateVariablesWindow.title")}</span>
            <span className="grid grid-cols-2 gap-1" aria-hidden="true">
              {Array.from({ length: 6 }, (_, i) => (
                <span key={i} className="w-0.5 h-0.5 rounded-full bg-foreground-variant" />
              ))}
            </span>
          </p>
        </div>
      </div>

      <div className="flex-1 min-h-0 bg-surface rounded-xl p-4 perfect-flat overflow-y-auto scrollbar-hide">
        <div className="space-y-4">
          {variables.map((variable, index) => (
            <div key={variable} className="space-y-2">
              <label htmlFor={`template-var-window-${variable}`} className="text-sm text-foreground">
                {variable}
              </label>
              <input
                ref={index === 0 ? firstInputRef : null}
                id={`template-var-window-${variable}`}
                type="text"
                value={values[variable] ?? ""}
                onChange={(event) => {
                  setValues((currentValues) => ({ ...currentValues, [variable]: event.target.value }));
                  if (error) {
                    setError(null);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") {
                    return;
                  }
                  event.preventDefault();
                  void handleConfirm();
                }}
                placeholder={t("templateVariablesWindow.valuePlaceholder", { variable })}
                className="w-full p-3 bg-background rounded-lg !text-foreground text-sm placeholder:text-foreground-variant perfect-flat"
                autoComplete="off"
              />
            </div>
          ))}
        </div>
      </div>

      {error && (
        <p className="text-xs text-destructive bg-destructive/20 rounded-xl p-4 mt-4 shrink-0" role="alert">
          {error}
        </p>
      )}

      <ModalActions className="mt-4 shrink-0">
        <ModalButton variant="surface" className={MODAL_FOOTER_BUTTON_CLASS} onClick={handleCancel} type="button">
          {t("templateVariablesWindow.cancel")}
        </ModalButton>
        <ModalButton
          variant="secondary"
          className={MODAL_FOOTER_BUTTON_CLASS}
          onClick={handleConfirm}
          disabled={!canSubmit}
          type="button"
        >
          {t("templateVariablesWindow.insert")}
        </ModalButton>
      </ModalActions>
    </div>
  );
};

export default TemplateVariablesWindow;

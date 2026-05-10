import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { LogicalSize, PhysicalPosition } from "@tauri-apps/api/dpi";
import { useI18n } from "../../i18n";
import { useGlobalKeydown } from "../../hooks/useGlobalKeydown";
import type { TemplateValues } from "../../store/useTemplateVariablesStore";
import { validateTemplateValues } from "../../utils/templateVariableValues";
import {
  TEMPLATE_VARIABLES_RESOLVED_EVENT,
  type TemplateVariablesResolvedPayload,
} from "../../utils/templateVariablesDetachedDialog";

const MIN_LIST_HEIGHT = 120;
const WINDOW_CHROME_OFFSET = 190;
const FALLBACK_HEIGHT_RATIO = 0.9;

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
  const maxHeight =
    Number.isFinite(parsedMaxHeight) && parsedMaxHeight > 0 ? parsedMaxHeight : null;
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
  } catch {
    // noop
  }
};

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
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  // Empty values are now allowed - users can leave variables blank and they'll be replaced with empty strings
  const canSubmit = useMemo(() => {
    if (!requestId || variables.length === 0) {
      return false;
    }
    // Allow submission even with empty values - empty means empty string replacement
    return variables.every((variable) => variable in values);
  }, [requestId, values, variables]);

  const resolveAndClose = useCallback(
    async (resolvedValues: TemplateValues | null) => {
      if (!requestId) {
        await closeCurrentWindow();
        return;
      }

      const payload: TemplateVariablesResolvedPayload = {
        requestId,
        values: resolvedValues,
      };
      await emit(TEMPLATE_VARIABLES_RESOLVED_EVENT, payload);
      await closeCurrentWindow();
    },
    [requestId],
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

  const listMaxHeight = useMemo(() => {
    if (!maxHeight) {
      return undefined;
    }
    // Header + paddings + action buttons occupy fixed vertical space.
    return Math.max(MIN_LIST_HEIGHT, Math.floor(maxHeight - WINDOW_CHROME_OFFSET));
  }, [maxHeight]);

  const resizeWindowToContent = useCallback(async () => {
    const root = rootRef.current;
    if (!root) {
      return;
    }

    try {
      const currentWindow = getCurrentWindow();
      const fallbackMaxHeight = Math.floor(
        (window.screen?.availHeight || window.innerHeight || root.scrollHeight) *
          FALLBACK_HEIGHT_RATIO,
      );
      const maxHeightLogical = Math.max(1, Math.floor(maxHeight ?? fallbackMaxHeight));

      const scaleFactor = await currentWindow.scaleFactor();
      const outerSize = await currentWindow.outerSize();
      const widthLogical = Math.max(1, Math.round(outerSize.width / scaleFactor));

      for (let pass = 0; pass < 2; pass += 1) {
        const currentHeightLogical = outerSize.height / scaleFactor;
        const contentHeightLogical = Math.max(1, Math.ceil(root.scrollHeight));
        const targetHeightLogical = Math.min(maxHeightLogical, contentHeightLogical);

        if (Math.abs(currentHeightLogical - targetHeightLogical) <= 1) {
          break;
        }

        await currentWindow.setSize(new LogicalSize(widthLogical, targetHeightLogical));
        await new Promise<void>((resolve) => {
          window.requestAnimationFrame(() => resolve());
        });
      }

      const monitor = await currentMonitor();
      if (monitor) {
        const windowSize = await currentWindow.outerSize();
        const targetX =
          monitor.workArea.position.x +
          Math.max(0, Math.floor((monitor.workArea.size.width - windowSize.width) / 2));
        const targetY =
          monitor.workArea.position.y +
          Math.max(0, Math.floor((monitor.workArea.size.height - windowSize.height) / 2));
        await currentWindow.setPosition(new PhysicalPosition(targetX, targetY));
      }
    } catch {
      // noop
    }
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
    const { errorMessage, trimmedValues } = validateTemplateValues(variables, values);
    if (errorMessage) {
      setError(errorMessage);
      return;
    }

    await resolveAndClose(trimmedValues);
  }, [resolveAndClose, values, variables]);

  return (
    <div
      ref={rootRef}
      className="w-full overflow-hidden bg-background/80 text-foreground p-6 rounded-2xl border-0 flex flex-col"
    >
      <div
        data-tauri-drag-region
        className="mb-2 cursor-move select-none"
        onMouseDown={(event) => {
          if (event.button !== 0) {
            return;
          }
          void getCurrentWindow()
            .startDragging()
            .catch(() => {
              // noop
            });
        }}
      >
        <h1 className="text-lg font-bold uppercase text-foreground">
          {t("templateVariablesWindow.title")}
        </h1>
      </div>

      <div className="min-h-0">
        <div
          className="space-y-2 overflow-auto scrollbar-hide"
          style={listMaxHeight ? { maxHeight: `${listMaxHeight}px` } : undefined}
        >
          {variables.map((variable, index) => (
            <div key={variable} className="space-y-2">
              <label
                htmlFor={`template-var-window-${variable}`}
                className="text-sm text-foreground-variant"
              >
                {variable}
              </label>
              <input
                ref={index === 0 ? firstInputRef : null}
                id={`template-var-window-${variable}`}
                type="text"
                value={values[variable] ?? ""}
                onChange={(event) => {
                  setValues((currentValues) => ({
                    ...currentValues,
                    [variable]: event.target.value,
                  }));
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
                className="w-full p-3 bg-background-variant rounded-xl !text-background text-sm placeholder:text-foreground-variant perfect-flat"
                style={{ color: "hsl(var(--background))" }}
                autoComplete="off"
              />
            </div>
          ))}
        </div>
      </div>

      {error && (
        <p className="text-sm font-semibold text-destructive mt-2 shrink-0" role="alert">
          {error}
        </p>
      )}

      <div className="flex gap-2 mt-4 shrink-0">
        <button
          type="button"
          onClick={handleCancel}
          className="inline-flex flex-1 items-center justify-center gap-2 p-4 text-foreground uppercase rounded-xl transition-colors duration-200 perfect-flat cursor-pointer bg-surface hover:bg-surface-variant"
        >
          {t("templateVariablesWindow.cancel")}
        </button>
        <button
          type="button"
          onClick={handleConfirm}
          disabled={!canSubmit}
          className="inline-flex flex-1 items-center justify-center gap-2 p-4 text-foreground uppercase rounded-xl transition-colors duration-200 perfect-flat cursor-pointer bg-primary hover:bg-secondary disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {t("templateVariablesWindow.insert")}
        </button>
      </div>
    </div>
  );
};

export default TemplateVariablesWindow;

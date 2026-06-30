import { create } from "zustand";
import { requestTemplateVariablesDetached } from "../utils/templateVariablesDetachedDialog";
import { EMPTY_TEMPLATE_VALUES } from "../utils/templateInsert";
import { validateTemplateValues } from "../utils/templateVariableValues";

export type TemplateValues = Record<string, string>;
export type TemplateVariablesMode = "inline" | "detached";

// Routing decision: direct-insert (main window hidden) uses the detached
// always-on-top popup so the prompt is visible at the cursor; UI and AI
// template insertion (main window visible) uses the inline modal. Callers
// pass the mode explicitly to requestVariables; there is no global mode flag.

const DIALOG_STATE_RESET = {
  activeDialogMode: null,
  isOpen: false,
  variables: [],
  values: {},
  error: null,
  resolver: null,
} as const satisfies Partial<TemplateVariablesStore>;

interface TemplateVariablesStore {
  activeDialogMode: "inline" | null;
  isOpen: boolean;
  variables: string[];
  values: TemplateValues;
  recentValues: TemplateValues;
  error: string | null;
  resolver: ((value: TemplateValues | null) => void) | null;

  requestVariables: (variables: string[], mode?: TemplateVariablesMode) => Promise<TemplateValues | null>;
  setVariableValue: (variable: string, value: string) => void;
  confirm: () => void;
  cancel: () => void;
}

const uniqueVariables = (variables: string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const variable of variables) {
    const trimmed = variable.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }

  return result;
};

/**
 * Get smart default value for common variable names.
 * Returns null if no smart default applies.
 */
const getSmartDefaultValue = (variable: string): string | null => {
  const lowerVar = variable.toLowerCase();
  const now = new Date();

  if (lowerVar === "date") {
    return now.toLocaleDateString();
  }
  if (lowerVar === "time") {
    return now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  if (lowerVar === "datetime" || lowerVar === "timestamp") {
    return now.toLocaleString();
  }
  if (lowerVar === "year") {
    return String(now.getFullYear());
  }
  if (lowerVar === "month") {
    return String(now.getMonth() + 1).padStart(2, "0");
  }
  if (lowerVar === "day") {
    return String(now.getDate()).padStart(2, "0");
  }

  return null;
};

const createDialogValues = (
  variables: string[],
  sourceValues: TemplateValues = EMPTY_TEMPLATE_VALUES,
): TemplateValues => {
  return Object.fromEntries(
    variables.map((variable) => {
      // Prefer source value (e.g., recentValues), fall back to smart default
      if (variable in sourceValues) {
        return [variable, sourceValues[variable]];
      }
      const smartDefault = getSmartDefaultValue(variable);
      return [variable, smartDefault ?? ""];
    }),
  );
};

const openInlineDialog = (
  variables: string[],
  initialValues: TemplateValues,
  set: (partial: Partial<TemplateVariablesStore>) => void,
): Promise<TemplateValues | null> => {
  return new Promise<TemplateValues | null>((resolve) => {
    set({
      activeDialogMode: "inline",
      isOpen: true,
      variables,
      values: createDialogValues(variables, initialValues),
      error: null,
      resolver: resolve,
    });
  });
};

export const useTemplateVariablesStore = create<TemplateVariablesStore>((set, get) => ({
  activeDialogMode: null,
  isOpen: false,
  variables: [],
  values: {},
  recentValues: {},
  error: null,
  resolver: null,

  requestVariables: async (rawVariables, mode = "inline") => {
    const variables = uniqueVariables(rawVariables);
    if (variables.length === 0) {
      return EMPTY_TEMPLATE_VALUES;
    }

    const previousResolver = get().resolver;
    if (previousResolver) {
      previousResolver(null);
      set(DIALOG_STATE_RESET);
    }

    const initialValues = createDialogValues(variables, get().recentValues);

    if (mode === "detached") {
      try {
        const resolvedValues = await requestTemplateVariablesDetached(variables, initialValues);
        if (!resolvedValues) {
          return null;
        }

        const { errorMessage, trimmedValues } = validateTemplateValues(
          variables,
          createDialogValues(variables, resolvedValues),
        );
        if (errorMessage) {
          console.error(
            "[TemplateVariablesStore] Detached template variables window returned unresolved values, fallback to inline modal:",
            errorMessage,
          );
          return openInlineDialog(variables, trimmedValues, set);
        }

        set((state) => ({ recentValues: { ...state.recentValues, ...trimmedValues } }));
        return trimmedValues;
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error(
          "[TemplateVariablesStore] Detached template variables window failed, fallback to inline modal:",
          errorMessage,
        );
      }
    }

    return openInlineDialog(variables, initialValues, set);
  },

  setVariableValue: (variable, value) =>
    set((state) => {
      const values = { ...state.values, [variable]: value };
      return state.error ? { values, error: null } : { values };
    }),

  confirm: () => {
    const { variables, values, resolver } = get();
    if (!resolver) {
      return;
    }

    const { errorMessage, trimmedValues } = validateTemplateValues(variables, values);
    if (errorMessage) {
      set({ error: errorMessage });
      return;
    }

    resolver(trimmedValues);
    set((state) => ({ ...DIALOG_STATE_RESET, recentValues: { ...state.recentValues, ...trimmedValues } }));
  },

  cancel: () => {
    const { resolver } = get();
    if (resolver) {
      resolver(null);
    }
    set(DIALOG_STATE_RESET);
  },
}));

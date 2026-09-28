import { create } from "zustand";
import { requestTemplateVariablesDetached, waitForDetachedWindowClose } from "../utils/templateVariablesDetachedDialog";
import { EMPTY_TEMPLATE_VALUES, type TemplateValues } from "../utils/templateInsert";
import { errorMessage } from "../utils/errors";

export type { TemplateValues };

// Direct Insert supplies its request identity to use the detached window.
// UI and AI template insertion use the inline modal in the main window.

interface DetachedTemplateRequestContext {
  requestId: string;
  signal: AbortSignal;
}

const DIALOG_STATE_RESET = {
  isOpen: false,
  variables: [],
  values: {},
  resolver: null,
} as const satisfies Partial<TemplateVariablesStore>;

interface TemplateVariablesStore {
  isOpen: boolean;
  variables: string[];
  values: TemplateValues;
  recentValues: TemplateValues;
  resolver: ((value: TemplateValues | null) => void) | null;
  requestVariables: (variables: string[], detached?: DetachedTemplateRequestContext) => Promise<TemplateValues | null>;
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
    set({ isOpen: true, variables, values: createDialogValues(variables, initialValues), resolver: resolve });
  });
};

export const useTemplateVariablesStore = create<TemplateVariablesStore>((set, get) => ({
  isOpen: false,
  variables: [],
  values: {},
  recentValues: {},
  resolver: null,
  requestVariables: async (rawVariables, detached) => {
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

    if (detached) {
      // Direct-insert runs with the main window hidden; the inline modal
      // would be invisible. So detached failures must propagate to the
      // bridge (which reports them to the backend) rather than fall back
      // to an inline modal nobody can see.
      try {
        const resolvedValues = await requestTemplateVariablesDetached({
          requestId: detached.requestId,
          variables,
          initialValues,
          signal: detached.signal,
        });
        if (!resolvedValues) {
          return null;
        }

        // ponytail: no validation — createDialogValues guarantees every variable present.
        const confirmedValues = createDialogValues(variables, resolvedValues);
        set((state) => ({ recentValues: { ...state.recentValues, ...confirmedValues } }));
        return confirmedValues;
      } catch (error) {
        if (!detached.signal.aborted) {
          console.error("[TemplateVariablesStore] Detached template variables window failed:", errorMessage(error));
        }
        throw error;
      } finally {
        await waitForDetachedWindowClose(detached.requestId);
      }
    }

    return openInlineDialog(variables, initialValues, set);
  },

  setVariableValue: (variable, value) => set((state) => ({ values: { ...state.values, [variable]: value } })),

  confirm: () => {
    const { values, resolver } = get();
    if (!resolver) {
      return;
    }

    // ponytail: no completeness check — createDialogValues pre-populates every
    // variable at open and setVariableValue never removes keys, so `values` is
    // always complete (same guarantee the detached path relies on).
    resolver(values);
    set((state) => ({ ...DIALOG_STATE_RESET, recentValues: { ...state.recentValues, ...values } }));
  },

  cancel: () => {
    const { resolver } = get();
    if (resolver) {
      resolver(null);
    }
    set(DIALOG_STATE_RESET);
  },
}));

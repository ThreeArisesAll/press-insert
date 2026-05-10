/**
 * Test utility — wraps @testing-library/react render in <I18nProvider>
 * so tests don't crash when components use useI18n().
 *
 * Usage:
 *   // Before:
 *   import { render, screen } from "@testing-library/react";
 *   // After:
 *   import { render, screen } from "./testUtils";
 *
 * Everything from @testing-library/react is re-exported.
 * `render()` is automatically wrapped in <I18nProvider>.
 */

import React from "react";
import { render as rtlRender, type RenderOptions, type RenderResult } from "@testing-library/react";
import { I18nProvider } from "../i18n/I18nProvider";

export function render(
  ui: React.ReactElement,
  options?: Omit<RenderOptions, "wrapper">,
): RenderResult {
  return rtlRender(ui, { ...options, wrapper: I18nProvider });
}

export {
  screen,
  fireEvent,
  act,
  waitFor,
  within,
  cleanup,
  renderHook,
  type RenderOptions,
  type RenderResult,
} from "@testing-library/react";

/**
 * Regression tests for the memo fix on TagsInput and RapidAliasInput.
 *
 * Root cause: TagsInput and RapidAliasInput were NOT wrapped in React.memo.
 * Every keystroke in the text textarea caused the parent modal to re-render,
 * cascading to all sibling input components even though their props hadn't
 * changed.  This produced 3 unnecessary <input> DOM diffs per keystroke plus
 * a validateRapidAlias regex call per keystroke.
 *
 * Fix: wrap both components in React.memo (same pattern as
 * TextareaWithExpandButton).  These tests pin that down — if someone removes
 * memo, the "does not re-render" tests fail because the render-count spy
 * will show extra calls.
 *
 * Test strategy: a parent harness holds unrelated state and calls
 * `renderChild()` on every render, producing a NEW React element (different
 * reference) with the SAME props each time.  Without memo, React re-renders
 * the child; with memo, the shallow prop comparison skips it.
 */
import React, { useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

// ── Mocks ───────────────────────────────────────────────────────────
// TagsInput calls useI18n() on every render.  By wrapping it in a vi.fn
// we can count how many times the component body actually executed.
const i18nValue = {
  t: (key: string) => key,
  locale: "en" as const,
  setLocale: vi.fn(),
  messages: {} as Record<string, unknown>,
};
const useI18nMock = vi.fn(() => i18nValue);

vi.mock("../i18n", () => ({
  useI18n: () => useI18nMock(),
  I18nProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  SUPPORTED_LOCALES: ["en"] as const,
}));

// RapidAliasInput calls validateRapidAlias(value) on every render.
const validateRapidAliasMock = vi.fn((value: string) => ({ isValid: true, error: null }));

vi.mock("../utils/rapidAliasValidation", () => ({
  validateRapidAlias: (...args: unknown[]) => validateRapidAliasMock(...(args as [string])),
}));

// ── Components under test (imports run after vi.mock hoisting) ──────
import { TagsInput } from "../components/modals/shared/TagsInput";
import { RapidAliasInput } from "../components/modals/shared/RapidAliasInput";

// ── Test harness ────────────────────────────────────────────────────
/** Parent that re-renders on button click.  `renderChild` is called on every
 * render to produce a NEW React element (different reference, same props).
 * This is what forces React's reconciliation to actually visit the child —
 * passing the same element reference would short-circuit regardless of memo. */
function ParentWithRerender({ renderChild }: { renderChild: () => React.ReactElement }) {
  const [, setTick] = useState(0);
  return (
    <div>
      {renderChild()}
      <button data-testid="rerender" onClick={() => setTick((t) => t + 1)}>
        rerender
      </button>
    </div>
  );
}

// ── TagsInput ────────────────────────────────────────────────────────

describe("TagsInput memo", () => {
  beforeEach(() => useI18nMock.mockClear());
  afterEach(() => cleanup());

  it("does not re-render when parent re-renders with same props", () => {
    const onChange = vi.fn();
    render(
      <ParentWithRerender
        renderChild={() => <TagsInput value="hello" onChange={onChange} label="Tags" placeholder="Add..." />}
      />,
    );

    // Initial render: useI18n called once.
    expect(useI18nMock).toHaveBeenCalledTimes(1);

    // Trigger parent re-render — props haven't changed.
    fireEvent.click(screen.getByTestId("rerender"));

    // memo should have prevented the re-render.
    expect(useI18nMock).toHaveBeenCalledTimes(1);
  });

  it("re-renders when value prop changes", () => {
    const onChange = vi.fn();
    let value = "hello";
    const { rerender } = render(
      <ParentWithRerender
        renderChild={() => <TagsInput value={value} onChange={onChange} label="Tags" placeholder="Add..." />}
      />,
    );

    expect(useI18nMock).toHaveBeenCalledTimes(1);

    value = "world";
    rerender(
      <ParentWithRerender
        renderChild={() => <TagsInput value={value} onChange={onChange} label="Tags" placeholder="Add..." />}
      />,
    );

    // value changed → memo allows re-render.
    expect(useI18nMock).toHaveBeenCalledTimes(2);
  });

  it("re-renders when onChange prop reference changes", () => {
    const onChange1 = vi.fn();
    const { rerender } = render(
      <ParentWithRerender
        renderChild={() => <TagsInput value="hello" onChange={onChange1} label="Tags" placeholder="Add..." />}
      />,
    );

    expect(useI18nMock).toHaveBeenCalledTimes(1);

    const onChange2 = vi.fn();
    rerender(
      <ParentWithRerender
        renderChild={() => <TagsInput value="hello" onChange={onChange2} label="Tags" placeholder="Add..." />}
      />,
    );

    // onChange is a new function reference → memo sees a prop change.
    expect(useI18nMock).toHaveBeenCalledTimes(2);
  });
});

// ── RapidAliasInput ──────────────────────────────────────────────────

describe("RapidAliasInput memo", () => {
  beforeEach(() => validateRapidAliasMock.mockClear());
  afterEach(() => cleanup());

  it("does not re-render when parent re-renders with same props", () => {
    const onChange = vi.fn();
    render(
      <ParentWithRerender
        renderChild={() => <RapidAliasInput value="abc" onChange={onChange} label="Alias" placeholder="Enter..." />}
      />,
    );

    expect(validateRapidAliasMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("rerender"));

    // memo should have prevented re-render → validateRapidAlias not called again.
    expect(validateRapidAliasMock).toHaveBeenCalledTimes(1);
  });

  it("re-renders when value prop changes", () => {
    const onChange = vi.fn();
    let value = "abc";
    const { rerender } = render(
      <ParentWithRerender
        renderChild={() => <RapidAliasInput value={value} onChange={onChange} label="Alias" placeholder="Enter..." />}
      />,
    );

    expect(validateRapidAliasMock).toHaveBeenCalledTimes(1);

    value = "xyz";
    rerender(
      <ParentWithRerender
        renderChild={() => <RapidAliasInput value={value} onChange={onChange} label="Alias" placeholder="Enter..." />}
      />,
    );

    expect(validateRapidAliasMock).toHaveBeenCalledTimes(2);
  });
});

import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { InputIndicator } from "../components/InputIndicator";
import type { LocateResult } from "../hooks/useQuickInsert";
import type { Content } from "../types";

const buildLocateResult = (
  overrides: Partial<LocateResult & { cancel?: () => void }> = {}
): LocateResult & { cancel?: () => void } => ({
  state: "inputting",
  inputBuffer: "12",
  matchedContent: null,
  isInvalid: false,
  ...overrides,
});

describe("InputIndicator", () => {
  it("closes when clicking blank backdrop area", () => {
    const cancel = vi.fn();

    render(<InputIndicator locateResult={buildLocateResult({ cancel })} contents={[]} />);

    fireEvent.click(screen.getByTestId("input-indicator-backdrop"));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("does not close when clicking indicator card content", () => {
    const cancel = vi.fn();

    render(<InputIndicator locateResult={buildLocateResult({ cancel })} contents={[]} />);

    fireEvent.click(screen.getByText("Quick Insert"));
    expect(cancel).not.toHaveBeenCalled();
  });

  it("shows Backspace delete hint with other quick insert shortcuts", () => {
    render(<InputIndicator locateResult={buildLocateResult()} contents={[]} />);

    expect(screen.getByText("Backspace")).toBeInTheDocument();
    expect(screen.getByText("DELETE")).toBeInTheDocument();
    expect(screen.getByText("Esc")).toBeInTheDocument();
    expect(screen.getByText("Enter")).toBeInTheDocument();
  });

  it("renders content preview with the same titled surface layout as combo preview", () => {
    const matchedContent: Content = {
      id: 1,
      display_id: 12,
      library_id: 1,
      content_type: "text",
      text_value: "Alpha preview text",
      image_path: null,
      video_path: null,
      audio_path: null,
      note_text: null,
      note_image_path: null,
      tags: [],
      is_starred: false,
      position: 0,
      created_at: 0,
      updated_at: 0,
    };

    render(
      <InputIndicator
        locateResult={buildLocateResult({ matchedContent })}
        contents={[matchedContent]}
      />
    );

    expect(screen.getByText("Content Preview")).toBeInTheDocument();
    expect(screen.getByText("Alpha preview text")).toBeInTheDocument();
  });
});

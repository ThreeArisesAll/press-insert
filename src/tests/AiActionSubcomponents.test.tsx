import { asContentId, asLibraryId, Content } from "../types";
import React from "react";
import { cleanup, fireEvent, render, screen } from "./testUtils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AiActionTrigger } from "../components/AiActions/AiActionTrigger";
import { AiActionMenu } from "../components/AiActions/AiActionMenu";
import { AiResultPanel } from "../components/AiActions/AiResultPanel";
import type { AiMenuOption, MenuLayout } from "../components/AiActions/types";
import { Sparkles } from "../components/Icon";

// --- AiActionTrigger ---

describe("AiActionTrigger", () => {
  it("renders a button with sparkle icon and aria attributes", () => {
    render(
      <AiActionTrigger rootButtonClassName="custom-btn" ariaLabel="AI Actions" isMenuOpen={false} onClick={vi.fn()} />,
    );

    const button = screen.getByRole("button", { name: "AI Actions" });
    expect(button).toBeInTheDocument();
    expect(button.className).toContain("custom-btn");
    expect(button.getAttribute("aria-haspopup")).toBe("menu");
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("sets aria-expanded=true when menu is open", () => {
    render(<AiActionTrigger rootButtonClassName="btn" ariaLabel="AI Actions" isMenuOpen={true} onClick={vi.fn()} />);

    expect(screen.getByRole("button", { name: "AI Actions" }).getAttribute("aria-expanded")).toBe("true");
  });

  it("calls onClick with stopPropagation on the event", () => {
    const handleClick = vi.fn();

    render(
      <AiActionTrigger rootButtonClassName="btn" ariaLabel="AI Actions" isMenuOpen={false} onClick={handleClick} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "AI Actions" }));
    expect(handleClick).toHaveBeenCalledTimes(1);
  });
});

// --- AiActionMenu ---

describe("AiActionMenu", () => {
  const baseOptions: AiMenuOption[] = [
    {
      id: "builtin:translation",
      kind: "builtin",
      functionType: "translation",
      label: "Translate",
      icon: Sparkles,
      iconTestId: "content-item-ai-menu-icon-translation",
    },
    {
      id: "builtin:writing_improve",
      kind: "builtin",
      functionType: "writing_improve",
      label: "Improve Writing",
      icon: Sparkles,
      iconTestId: "content-item-ai-menu-icon-writing-improve",
    },
  ];

  const defaultLayout: MenuLayout = { top: 16, left: 16, maxHeight: 136 };

  it("renders menu options as buttons", () => {
    render(
      <AiActionMenu
        menuRef={() => {}}
        menuContainerClassName="fixed z-[1200] w-40"
        menuContainerStyle={{ top: "16px", left: "16px", maxHeight: "136px" }}
        scrollContainerRef={() => {}}
        activeMenuScrollContainer={null}
        menuLayout={defaultLayout}
        menuOptions={baseOptions}
        activeMenuOptionId={null}
        onSelectOption={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Translate" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Improve Writing" })).toBeInTheDocument();
  });

  it("applies active styles to the active option", () => {
    render(
      <AiActionMenu
        menuRef={() => {}}
        menuContainerClassName="fixed z-[1200] w-40"
        menuContainerStyle={{ top: "16px", left: "16px", maxHeight: "136px" }}
        scrollContainerRef={() => {}}
        activeMenuScrollContainer={null}
        menuLayout={defaultLayout}
        menuOptions={baseOptions}
        activeMenuOptionId="builtin:translation"
        onSelectOption={vi.fn()}
      />,
    );

    const activeButton = screen.getByRole("button", { name: "Translate" });
    expect(activeButton.className).toContain("bg-secondary");
    expect(activeButton.className).toContain("font-bold");

    const inactiveButton = screen.getByRole("button", { name: "Improve Writing" });
    expect(inactiveButton.className).toContain("hover:bg-primary");
  });

  it("calls onSelectOption with the clicked option", () => {
    const handleSelect = vi.fn();

    render(
      <AiActionMenu
        menuRef={() => {}}
        menuContainerClassName="fixed z-[1200] w-40"
        menuContainerStyle={{ top: "16px", left: "16px", maxHeight: "136px" }}
        scrollContainerRef={() => {}}
        activeMenuScrollContainer={null}
        menuLayout={defaultLayout}
        menuOptions={baseOptions}
        activeMenuOptionId={null}
        onSelectOption={handleSelect}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Translate" }));
    expect(handleSelect).toHaveBeenCalledTimes(1);
    expect(handleSelect).toHaveBeenCalledWith(baseOptions[0]);
  });

  it("renders menu in a portal attached to document.body", () => {
    render(
      <AiActionMenu
        menuRef={() => {}}
        menuContainerClassName="fixed z-[1200] w-40"
        menuContainerStyle={{ top: "16px", left: "16px", maxHeight: "136px" }}
        scrollContainerRef={() => {}}
        activeMenuScrollContainer={null}
        menuLayout={defaultLayout}
        menuOptions={baseOptions}
        activeMenuOptionId={null}
        onSelectOption={vi.fn()}
      />,
    );

    const menu = screen.getByTestId("content-item-ai-menu");
    expect(menu.parentElement).toBe(document.body);
  });
});

// --- AiResultPanel ---

describe("AiResultPanel", () => {
  const defaultProps = {
    panelRef: React.createRef<HTMLDivElement>(),
    panelContainerClassName: "fixed z-[1200] w-[28rem]",
    panelContainerStyle: { top: "16px", left: "16px", maxHeight: "420px" } as React.CSSProperties,
    activeFunctionLabel: "Improve Writing",
    sourceText: "Hello world",
    streamResult: "",
    errorState: null as { code: string; message: string } | null,
    isStreaming: false,
    activeTaskId: null as string | null,
    pendingResultAction: null as "apply" | "save" | null,
    showLibrarySelector: false,
    libraries: [] as Array<{ id: number; name: string; library_type?: string }>,
    selectedSaveLibraryId: null as number | null,
    isSelectedLibraryValid: false,
    onClose: vi.fn(),
    onRetry: vi.fn(),
    onApplyResult: vi.fn(),
    onSaveAsNewContent: vi.fn(),
    onLibrarySelect: vi.fn(),
    onCancelLibrarySelector: vi.fn(),
  };

  beforeEach(() => {
    cleanup();
  });

  it("renders function label and source text", () => {
    render(<AiResultPanel {...defaultProps} />);

    expect(screen.getByText("Improve Writing")).toBeInTheDocument();
    expect(screen.getByText("Hello world")).toBeInTheDocument();
  });

  it("shows processing indicator when streaming without result", () => {
    render(<AiResultPanel {...defaultProps} isStreaming={true} />);

    expect(screen.getByText("Processing...")).toBeInTheDocument();
  });

  it("shows cancel button when streaming with active task id", () => {
    render(<AiResultPanel {...defaultProps} isStreaming={true} activeTaskId="task-1" />);

    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
  });

  it("does not render cancel button when not streaming", () => {
    render(<AiResultPanel {...defaultProps} />);

    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });

  it("shows error message with retry button for config/input errors", () => {
    render(
      <AiResultPanel {...defaultProps} errorState={{ code: "invalid_config", message: "Provider not configured" }} />,
    );

    expect(screen.getByText("Provider not configured")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("does not show retry button for result_action_error", () => {
    render(<AiResultPanel {...defaultProps} errorState={{ code: "result_action_error", message: "Save failed" }} />);

    expect(screen.getByText("Save failed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("calls onRetry when retry button is clicked", () => {
    const handleRetry = vi.fn();
    render(
      <AiResultPanel
        {...defaultProps}
        errorState={{ code: "request_error", message: "Network error" }}
        onRetry={handleRetry}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(handleRetry).toHaveBeenCalledTimes(1);
  });

  it("shows Save as New Content and Apply buttons when library selector is hidden", () => {
    render(<AiResultPanel {...defaultProps} />);

    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save as New Content" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeInTheDocument();
  });

  it("disables Save and Apply buttons when streamResult is empty", () => {
    render(<AiResultPanel {...defaultProps} />);

    expect(screen.getByRole("button", { name: "Save as New Content" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("enables Save and Apply buttons when streamResult is non-empty", () => {
    render(<AiResultPanel {...defaultProps} streamResult="Generated text" />);

    expect(screen.getByRole("button", { name: "Save as New Content" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
  });

  it("shows Saving... button during save pending action", () => {
    render(<AiResultPanel {...defaultProps} streamResult="Generated text" pendingResultAction="save" />);

    expect(screen.getByRole("button", { name: "Saving..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });

  it("shows Applying... button during apply pending action", () => {
    render(<AiResultPanel {...defaultProps} streamResult="Generated text" pendingResultAction="apply" />);

    expect(screen.getByRole("button", { name: "Applying..." })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save as New Content" })).toBeDisabled();
  });

  it("shows library selector when showLibrarySelector is true", () => {
    const libraries = [
      { id: asContentId(1), name: "Library 1" },
      { id: asContentId(2), name: "Library 2" },
    ];

    render(
      <AiResultPanel
        {...defaultProps}
        showLibrarySelector={true}
        libraries={libraries}
        selectedSaveLibraryId={1}
        isSelectedLibraryValid={true}
      />,
    );

    expect(screen.getByRole("combobox")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm Save" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save as New Content" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply" })).not.toBeInTheDocument();
  });

  it("calls onLibrarySelect when library selection changes", () => {
    const handleLibrarySelect = vi.fn();
    const libraries = [{ id: asContentId(5), name: "Test Library" }];

    render(
      <AiResultPanel
        {...defaultProps}
        showLibrarySelector={true}
        libraries={libraries}
        selectedSaveLibraryId={null}
        isSelectedLibraryValid={false}
        onLibrarySelect={handleLibrarySelect}
      />,
    );

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "5" } });
    expect(handleLibrarySelect).toHaveBeenCalledWith(5);
  });

  it("calls onClose when close button is clicked", () => {
    const handleClose = vi.fn();
    render(<AiResultPanel {...defaultProps} onClose={handleClose} />);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it("calls onApplyResult when Apply button is clicked", () => {
    const handleApply = vi.fn();
    render(<AiResultPanel {...defaultProps} streamResult="Generated text" onApplyResult={handleApply} />);

    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(handleApply).toHaveBeenCalledTimes(1);
  });

  it("calls onSaveAsNewContent when Save as New Content button is clicked", () => {
    const handleSave = vi.fn();
    render(<AiResultPanel {...defaultProps} streamResult="Generated text" onSaveAsNewContent={handleSave} />);

    fireEvent.click(screen.getByRole("button", { name: "Save as New Content" }));
    expect(handleSave).toHaveBeenCalledTimes(1);
  });

  it("calls onCancelLibrarySelector when Cancel button is clicked in library selector mode", () => {
    const handleCancelSelector = vi.fn();
    render(
      <AiResultPanel
        {...defaultProps}
        showLibrarySelector={true}
        libraries={[{ id: asContentId(1), name: "Lib" }]}
        selectedSaveLibraryId={1}
        isSelectedLibraryValid={true}
        onCancelLibrarySelector={handleCancelSelector}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(handleCancelSelector).toHaveBeenCalledTimes(1);
  });

  it("disables Confirm Save when selected library is invalid", () => {
    render(
      <AiResultPanel
        {...defaultProps}
        showLibrarySelector={true}
        libraries={[{ id: asContentId(1), name: "Lib" }]}
        selectedSaveLibraryId={2}
        isSelectedLibraryValid={false}
      />,
    );

    expect(screen.getByRole("button", { name: "Confirm Save" })).toBeDisabled();
  });

  it("renders in a portal attached to document.body", () => {
    render(<AiResultPanel {...defaultProps} />);

    const panel = screen.getByTestId("content-item-ai-panel");
    expect(panel.parentElement).toBe(document.body);
  });
});

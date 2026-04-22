import React from "react";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { FullTextEditorModal } from "../components/modals/FullTextEditorModal";
import { useModalStore } from "../store/useModalStore";

describe("FullTextEditorModal", () => {
  beforeEach(() => {
    act(() => {
      useModalStore.getState().closeAllModals();
      useModalStore.setState({
        isFullTextEditorModalOpen: true,
        longTextEditValue: "Sample text",
        longTextEditSource: "create",
      });
    });
  });

  it("renders textarea as a block-level element to avoid extra baseline spacing before footer", () => {
    render(<FullTextEditorModal />);

    const textarea = screen.getByPlaceholderText("Enter text content...");
    expect(textarea).toHaveClass("block");
  });
});

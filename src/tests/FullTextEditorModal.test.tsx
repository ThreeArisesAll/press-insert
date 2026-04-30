import React from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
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

  it("uses the placeholder passed by expanded media note inputs", () => {
    act(() => {
      useModalStore.setState({
        longTextEditPlaceholder: "Enter text note...",
      });
    });

    render(<FullTextEditorModal />);
    expect(screen.getByPlaceholderText("Enter text note...")).toBeInTheDocument();
  });

  it("renders footer action buttons with split outer corners", () => {
    render(<FullTextEditorModal />);

    const cancelButton = screen.getByRole("button", { name: "Cancel" });
    const saveButton = screen.getByRole("button", { name: "Save" });

    expect(cancelButton.className).toContain("rounded-l-xl");
    expect(cancelButton.className).toContain("rounded-r-none");
    expect(saveButton.className).toContain("rounded-r-xl");
    expect(saveButton.className).toContain("rounded-l-none");
  });

  it("autofocuses the textarea when the modal opens", async () => {
    render(<FullTextEditorModal />);

    await waitFor(() => {
      const textarea = screen.getByPlaceholderText("Enter text content...") as HTMLTextAreaElement;
      expect(textarea).toHaveFocus();
      expect(textarea.selectionStart).toBe(textarea.value.length);
      expect(textarea.selectionEnd).toBe(textarea.value.length);
    });
  });

  it("restores textarea focus when the modal is reopened", async () => {
    act(() => {
      useModalStore.setState({
        isFullTextEditorModalOpen: false,
      });
    });

    render(<FullTextEditorModal />);

    act(() => {
      useModalStore.setState({
        isFullTextEditorModalOpen: true,
      });
    });

    await waitFor(() => {
      const textarea = screen.getByPlaceholderText("Enter text content...") as HTMLTextAreaElement;
      expect(textarea).toHaveFocus();
      expect(textarea.selectionStart).toBe(textarea.value.length);
      expect(textarea.selectionEnd).toBe(textarea.value.length);
    });
  });
});

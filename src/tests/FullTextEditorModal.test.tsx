import React from "react";
import { act, render, screen, waitFor } from "./testUtils";
import { beforeEach, describe, expect, it } from "vitest";
import { FullTextEditorModal } from "../components/modals/FullTextEditorModal";
import { useModalStore } from "../store/useModalStore";
import type { ModalId } from "../constants/modalRegistry";

function openFullTextEditor(value = "Sample text", source: "create" | "edit" = "create", placeholder?: string) {
  useModalStore.getState().openModal("fullTextEditor", {
    value,
    source,
    placeholder: placeholder ?? "Enter text content...",
  });
}

describe("FullTextEditorModal", () => {
  beforeEach(() => {
    act(() => {
      useModalStore.getState().closeAllModals();
      openFullTextEditor();
    });
  });

  it("renders textarea as a block-level element to avoid extra baseline spacing before footer", () => {
    render(<FullTextEditorModal />);

    const textarea = screen.getByPlaceholderText("Enter text content...");
    expect(textarea).toHaveClass("block");
  });

  it("uses the placeholder passed by expanded media note inputs", () => {
    act(() => {
      useModalStore.getState().closeAllModals();
      openFullTextEditor("Sample text", "create", "Enter text note...");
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
      useModalStore.getState().closeModal("fullTextEditor");
    });

    render(<FullTextEditorModal />);

    act(() => {
      openFullTextEditor();
    });

    await waitFor(() => {
      const textarea = screen.getByPlaceholderText("Enter text content...") as HTMLTextAreaElement;
      expect(textarea).toHaveFocus();
      expect(textarea.selectionStart).toBe(textarea.value.length);
      expect(textarea.selectionEnd).toBe(textarea.value.length);
    });
  });
});

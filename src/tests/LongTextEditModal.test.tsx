import React from "react";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { LongTextEditModal } from "../components/modals/LongTextEditModal";
import { useModalStore } from "../store/useModalStore";

describe("LongTextEditModal", () => {
  beforeEach(() => {
    act(() => {
      useModalStore.getState().closeAllModals();
      useModalStore.setState({
        isLongTextEditModalOpen: true,
        longTextEditValue: "Sample text",
        longTextEditSource: "create",
      });
    });
  });

  it("renders textarea as a block-level element to avoid extra baseline spacing before footer", () => {
    render(<LongTextEditModal />);

    const textarea = screen.getByPlaceholderText("Enter text content...");
    expect(textarea).toHaveClass("block");
  });
});

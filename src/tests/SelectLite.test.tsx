import React, { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import * as Dialog from "@radix-ui/react-dialog";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { SelectLite } from "../components/ui/SelectLite";

const OPTIONS = [
  { value: "a", label: "Option A" },
  { value: "b", label: "Option B" },
  { value: "c", label: "Option C" },
];

function SelectLiteHarness({ onChange }: { onChange?: (value: string) => void }) {
  const [value, setValue] = useState("a");
  return (
    <SelectLite
      value={value}
      options={OPTIONS}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
      ariaLabel="Test select"
    />
  );
}

describe("SelectLite", () => {
  it("selects an option by clicking", async () => {
    render(<SelectLiteHarness />);

    const combobox = screen.getByRole("combobox");
    expect(combobox).toHaveTextContent("Option A");

    fireEvent.click(combobox);
    fireEvent.mouseDown(screen.getByRole("option", { name: "Option C" }));

    await waitFor(() => {
      expect(combobox).toHaveTextContent("Option C");
    });
  });

  it("does not close a wrapping Radix Dialog when selecting an option", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const onSelectChange = vi.fn();

    render(
      <Dialog.Root open onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <Dialog.Content data-testid="dialog-content">
            <Dialog.Title data-testid="dialog-title">Settings</Dialog.Title>
            <Dialog.Description data-testid="dialog-description">Settings dialog</Dialog.Description>
            <SelectLiteHarness onChange={onSelectChange} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>,
    );

    const combobox = screen.getByRole("combobox");
    await user.click(combobox);

    const option = await screen.findByRole("option", { name: "Option B" });
    await user.click(option);

    await waitFor(() => {
      expect(onSelectChange).toHaveBeenCalledWith("b");
    });

    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("selects an option inside a scroll-guard wrapper like LocalAsr", async () => {
    const user = userEvent.setup();
    const onSelectChange = vi.fn();

    function ScrollGuardWrapper() {
      const activateScrollGuard = () => {
        // mimics LocalAsr.tsx behavior: capture-phase mousedown on the wrapper
      };
      return (
        <Dialog.Root open>
          <Dialog.Portal>
            <Dialog.Content data-testid="dialog-content">
              <Dialog.Title>Settings</Dialog.Title>
              <Dialog.Description>Settings dialog</Dialog.Description>
              <div className="pi-thinscroll overflow-y-auto h-40 p-4">
                <div onMouseDownCapture={activateScrollGuard} className="flex flex-col gap-3.5">
                  <label className="flex flex-col gap-1 text-xs">
                    Model
                    <SelectLiteHarness onChange={onSelectChange} />
                  </label>
                </div>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      );
    }

    render(<ScrollGuardWrapper />);

    const combobox = screen.getByRole("combobox");
    await user.click(combobox);

    const option = await screen.findByRole("option", { name: "Option B" });
    await user.click(option);

    await waitFor(() => {
      expect(onSelectChange).toHaveBeenCalledWith("b");
    });
  });

  it("selects an option when the trigger is wrapped in a label", async () => {
    const user = userEvent.setup();
    const onSelectChange = vi.fn();

    render(
      <label className="flex flex-col gap-1 text-xs">
        Model
        <SelectLiteHarness onChange={onSelectChange} />
      </label>,
    );

    const combobox = screen.getByRole("combobox");
    await user.click(combobox);

    const option = await screen.findByRole("option", { name: "Option B" });
    await user.click(option);

    await waitFor(() => {
      expect(onSelectChange).toHaveBeenCalledWith("b");
    });
  });
});

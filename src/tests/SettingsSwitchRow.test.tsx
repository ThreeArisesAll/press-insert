import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "./testUtils";
import { SettingsSwitchRow } from "../components/modals/settings/components/SettingsSwitchRow";

describe("SettingsSwitchRow", () => {
  it("renders title and description", () => {
    render(
      <SettingsSwitchRow
        title="Sound Effects"
        description="Play sounds on actions"
        checked={false}
        onToggle={vi.fn()}
      />,
    );

    expect(screen.getByText("Sound Effects")).toBeInTheDocument();
    expect(screen.getByText("Play sounds on actions")).toBeInTheDocument();
  });

  it("renders a switch with correct aria-checked state", () => {
    render(<SettingsSwitchRow title="Sound Effects" description="desc" checked={true} onToggle={vi.fn()} />);

    const switchEl = screen.getByRole("switch", { name: "Sound Effects" });
    expect(switchEl).toHaveAttribute("aria-checked", "true");
  });

  it("renders unchecked state", () => {
    render(<SettingsSwitchRow title="Sound Effects" description="desc" checked={false} onToggle={vi.fn()} />);

    const switchEl = screen.getByRole("switch", { name: "Sound Effects" });
    expect(switchEl).toHaveAttribute("aria-checked", "false");
  });

  it("calls onToggle when switch is clicked", () => {
    const onToggle = vi.fn();
    render(<SettingsSwitchRow title="Sound Effects" description="desc" checked={false} onToggle={onToggle} />);

    fireEvent.click(screen.getByRole("switch", { name: "Sound Effects" }));

    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("disables the switch when disabled prop is true", () => {
    render(
      <SettingsSwitchRow title="Sound Effects" description="desc" checked={false} onToggle={vi.fn()} disabled={true} />,
    );

    const switchEl = screen.getByRole("switch", { name: "Sound Effects" });
    expect(switchEl).toBeDisabled();
  });
});

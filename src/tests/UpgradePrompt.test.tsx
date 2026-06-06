import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "./testUtils";
import { UpgradePrompt, LibraryLimitPrompt, FeatureLockedPrompt } from "../components/UpgradePrompt";

const { mockPlaySound, mockGetLastPlayedSoundPath } = vi.hoisted(() => ({
  mockPlaySound: vi.fn(),
  mockGetLastPlayedSoundPath: vi.fn().mockReturnValue(null),
}));

vi.mock("../utils/sound", () => ({ playSound: mockPlaySound, getLastPlayedSoundPath: mockGetLastPlayedSoundPath }));

describe("UpgradePrompt", () => {
  it("renders the upgrade prompt dialog", () => {
    render(<UpgradePrompt />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("renders premium features list", () => {
    render(<UpgradePrompt />);

    // The component renders 4 premium feature items with CheckIcon
    const featureItems = screen.getByRole("dialog").querySelectorAll(".bg-secondary\\/10");
    expect(featureItems.length).toBe(4);
  });

  it("renders skip button when onClose is provided", () => {
    const onClose = vi.fn();
    render(<UpgradePrompt onClose={onClose} />);

    expect(screen.getByRole("button", { name: /maybe later/i })).toBeInTheDocument();
  });

  it("does not render close button when onClose is omitted", () => {
    render(<UpgradePrompt />);

    // ModalTemplate shows close button only when showCloseButton is true
    expect(screen.queryByRole("button", { name: /close/i })).not.toBeInTheDocument();
  });

  it("renders feature-specific description when feature prop is provided", () => {
    render(<UpgradePrompt feature="Custom Libraries" />);

    // When feature is provided, a free-limit section is rendered
    const dialog = screen.getByRole("dialog");
    const freeLimitSection = dialog.querySelector(".bg-surface-variant\\/50");
    expect(freeLimitSection).toBeInTheDocument();
  });
});

describe("LibraryLimitPrompt", () => {
  it("renders with currentCount and limit", () => {
    render(<LibraryLimitPrompt currentCount={5} limit={3} />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("passes feature string containing count and limit to UpgradePrompt", () => {
    render(<LibraryLimitPrompt currentCount={5} limit={3} />);

    // The feature prop becomes "Custom library limit reached (5/3)"
    // This triggers the free-limit section in UpgradePrompt
    const dialog = screen.getByRole("dialog");
    const freeLimitSection = dialog.querySelector(".bg-surface-variant\\/50");
    expect(freeLimitSection).toBeInTheDocument();
  });
});

describe("FeatureLockedPrompt", () => {
  it("renders with featureName", () => {
    render(<FeatureLockedPrompt featureName="AI Writing" />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows feature-specific content", () => {
    render(<FeatureLockedPrompt featureName="AI Writing" />);

    // feature prop triggers the free-limit section
    const dialog = screen.getByRole("dialog");
    const freeLimitSection = dialog.querySelector(".bg-surface-variant\\/50");
    expect(freeLimitSection).toBeInTheDocument();
  });
});

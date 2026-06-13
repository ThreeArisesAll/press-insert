import { describe, it, expect } from "vitest";
import { getCapsuleHostMetrics, getCapsuleMessageLayout, getCapsulePillMetrics } from "../lib/capsuleLayout.ts";

describe("capsuleLayout", () => {
  describe("getCapsulePillMetrics", () => {
    it("returns correct metrics for Windows", () => {
      const winMetrics = getCapsulePillMetrics("win");
      expect(winMetrics.width).toBe(196);
      expect(winMetrics.height).toBe(52);
      expect(winMetrics.textWidth).toBe(104);
      expect(winMetrics.boxSizing).toBe("border-box");
    });

    it("returns correct metrics for macOS", () => {
      const macMetrics = getCapsulePillMetrics("mac");
      expect(macMetrics.width).toBe(176);
      expect(macMetrics.height).toBe(42);
      expect(macMetrics.textWidth).toBe(84);
      expect(macMetrics.boxSizing).toBe("border-box");
    });
  });

  describe("getCapsuleHostMetrics", () => {
    it("returns correct host metrics for Windows", () => {
      const winHost = getCapsuleHostMetrics("win", false);
      expect(winHost.width).toBe(220);
      expect(winHost.height).toBe(84);
      expect(winHost.horizontalInset).toBe(12);
      expect(winHost.boxSizing).toBe("border-box");

      const winMetrics = getCapsulePillMetrics("win");
      expect(winHost.width).toBe(winMetrics.width + winHost.horizontalInset * 2);
      expect(winHost.width - winHost.horizontalInset * 2).toBe(winMetrics.width);
    });

    it("returns correct translation-mode host metrics for Windows", () => {
      const winHostWithTranslation = getCapsuleHostMetrics("win", true);
      expect(winHostWithTranslation.width).toBe(220);
      expect(winHostWithTranslation.height).toBe(118);
      expect(winHostWithTranslation.horizontalInset).toBe(12);
      expect(winHostWithTranslation.boxSizing).toBe("border-box");
    });

    it("returns correct host metrics for macOS", () => {
      const macHost = getCapsuleHostMetrics("mac", false);
      expect(macHost.boxSizing).toBe("border-box");
    });
  });

  describe("getCapsuleMessageLayout", () => {
    it("returns wrapping layout for Windows error messages", () => {
      const winErrorLayout = getCapsuleMessageLayout("win", "error");
      expect(winErrorLayout.lineClamp).toBe(2);
      expect(winErrorLayout.allowWrap).toBe(true);
    });

    it("returns wrapping layout for Windows processing messages", () => {
      const winProcessingLayout = getCapsuleMessageLayout("win", "processing");
      expect(winProcessingLayout.lineClamp).toBe(2);
      expect(winProcessingLayout.allowWrap).toBe(true);
    });

    it("returns single-line layout for macOS error messages", () => {
      const macErrorLayout = getCapsuleMessageLayout("mac", "error");
      expect(macErrorLayout.lineClamp).toBe(1);
      expect(macErrorLayout.allowWrap).toBe(false);
    });
  });
});

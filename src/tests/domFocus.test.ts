import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { focusDataItem } from "../utils/domFocus";

describe("domFocus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("focusDataItem", () => {
    it("calls requestAnimationFrame", () => {
      const rafSpy = vi.spyOn(window, "requestAnimationFrame");
      focusDataItem("test-attr", "test-value");
      expect(rafSpy).toHaveBeenCalledTimes(1);
      rafSpy.mockRestore();
    });

    it("selects and focuses element when element exists", () => {
      const mockElement = {
        focus: vi.fn(),
      } as unknown as HTMLElement;
      const querySelectorSpy = vi.spyOn(document, "querySelector").mockReturnValue(mockElement);

      focusDataItem("test-attr", "test-value");
      vi.advanceTimersToNextTimer();

      expect(querySelectorSpy).toHaveBeenCalledWith('[test-attr="test-value"]');
      expect(mockElement.focus).toHaveBeenCalledTimes(1);

      querySelectorSpy.mockRestore();
    });

    it("does nothing when element not found", () => {
      const querySelectorSpy = vi.spyOn(document, "querySelector").mockReturnValue(null);

      focusDataItem("non-existent-attr", "non-existent-value");
      vi.advanceTimersToNextTimer();

      expect(querySelectorSpy).toHaveBeenCalledWith('[non-existent-attr="non-existent-value"]');

      querySelectorSpy.mockRestore();
    });

    it("works with numeric values", () => {
      const mockElement = {
        focus: vi.fn(),
      } as unknown as HTMLElement;
      const querySelectorSpy = vi.spyOn(document, "querySelector").mockReturnValue(mockElement);

      focusDataItem("test-attr", 123);
      vi.advanceTimersToNextTimer();

      expect(querySelectorSpy).toHaveBeenCalledWith('[test-attr="123"]');
      expect(mockElement.focus).toHaveBeenCalledTimes(1);

      querySelectorSpy.mockRestore();
    });
  });
});

import { describe, expect, it, vi } from "vitest";
import { focusDataItem } from "../utils/domFocus";

describe("domFocus", () => {
  describe("focusDataItem", () => {
    it("calls requestAnimationFrame", () => {
      const rafSpy = vi.spyOn(window, "requestAnimationFrame");
      focusDataItem("test-attr", "test-value");
      expect(rafSpy).toHaveBeenCalledTimes(1);
      rafSpy.mockRestore();
    });

    it("selects and focuses element when element exists", () => {
      const mockElement = { focus: vi.fn() } as unknown as HTMLElement;
      const querySelectorSpy = vi.spyOn(document, "querySelector").mockReturnValue(mockElement);

      let rafCallback: FrameRequestCallback | null = null;
      const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
        rafCallback = cb;
        return 1;
      });

      focusDataItem("test-attr", "test-value");
      expect(rafSpy).toHaveBeenCalledTimes(1);
      rafCallback!(0);

      expect(querySelectorSpy).toHaveBeenCalledWith('[test-attr="test-value"]');
      expect(mockElement.focus).toHaveBeenCalledTimes(1);

      rafSpy.mockRestore();
      querySelectorSpy.mockRestore();
    });

    it("does nothing when element not found", () => {
      const querySelectorSpy = vi.spyOn(document, "querySelector").mockReturnValue(null);

      let rafCallback: FrameRequestCallback | null = null;
      const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
        rafCallback = cb;
        return 1;
      });

      focusDataItem("non-existent-attr", "non-existent-value");
      rafCallback!(0);

      expect(querySelectorSpy).toHaveBeenCalledWith('[non-existent-attr="non-existent-value"]');

      rafSpy.mockRestore();
      querySelectorSpy.mockRestore();
    });

    it("works with numeric values", () => {
      const mockElement = { focus: vi.fn() } as unknown as HTMLElement;
      const querySelectorSpy = vi.spyOn(document, "querySelector").mockReturnValue(mockElement);

      let rafCallback: FrameRequestCallback | null = null;
      const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
        rafCallback = cb;
        return 1;
      });

      focusDataItem("test-attr", 123);
      rafCallback!(0);

      expect(querySelectorSpy).toHaveBeenCalledWith('[test-attr="123"]');
      expect(mockElement.focus).toHaveBeenCalledTimes(1);

      rafSpy.mockRestore();
      querySelectorSpy.mockRestore();
    });
  });
});

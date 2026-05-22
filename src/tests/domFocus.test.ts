import { describe, expect, it, vi } from "vitest";
import { blurAllFocusableElements, focusDataItem } from "../utils/domFocus";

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

  describe("blurAllFocusableElements", () => {
    it("blurs all focusable elements within a container when they are focused", () => {
      const button1 = { blur: vi.fn(), tagName: "BUTTON" } as unknown as HTMLButtonElement;
      const button2 = { blur: vi.fn(), tagName: "BUTTON" } as unknown as HTMLButtonElement;
      const container = { querySelectorAll: vi.fn(() => [button1, button2]) } as unknown as HTMLElement;

      Object.defineProperty(document, "activeElement", { value: button1, writable: true, configurable: true });

      blurAllFocusableElements(container);

      expect(container.querySelectorAll).toHaveBeenCalled();
      expect(button1.blur).toHaveBeenCalledTimes(1);
      expect(button2.blur).not.toHaveBeenCalled();
    });

    it("does not blur elements that are not currently focused", () => {
      const button1 = { blur: vi.fn(), tagName: "BUTTON" } as unknown as HTMLButtonElement;
      const button2 = { blur: vi.fn(), tagName: "BUTTON" } as unknown as HTMLButtonElement;
      const container = { querySelectorAll: vi.fn(() => [button1, button2]) } as unknown as HTMLElement;

      Object.defineProperty(document, "activeElement", { value: document.body, writable: true, configurable: true });

      blurAllFocusableElements(container);

      expect(button1.blur).not.toHaveBeenCalled();
      expect(button2.blur).not.toHaveBeenCalled();
    });

    it("handles empty container with no focusable elements", () => {
      const container = { querySelectorAll: vi.fn(() => []) } as unknown as HTMLElement;

      Object.defineProperty(document, "activeElement", { value: document.body, writable: true, configurable: true });

      expect(() => blurAllFocusableElements(container)).not.toThrow();
      expect(container.querySelectorAll).toHaveBeenCalled();
    });

    it("only blurs elements matching focusable selector", () => {
      const button = { blur: vi.fn(), tagName: "BUTTON" } as unknown as HTMLButtonElement;
      const nonFocusable = { blur: vi.fn(), tagName: "DIV" } as unknown as HTMLDivElement;
      const container = { querySelectorAll: vi.fn(() => [button, nonFocusable]) } as unknown as HTMLElement;

      Object.defineProperty(document, "activeElement", { value: button, writable: true, configurable: true });

      blurAllFocusableElements(container);

      expect(button.blur).toHaveBeenCalledTimes(1);
    });

    it("handles nested focusable elements", () => {
      const innerButton = { blur: vi.fn(), tagName: "BUTTON" } as unknown as HTMLButtonElement;
      const outerDiv = { blur: vi.fn(), tagName: "DIV" } as unknown as HTMLDivElement;
      const container = { querySelectorAll: vi.fn(() => [outerDiv, innerButton]) } as unknown as HTMLElement;

      Object.defineProperty(document, "activeElement", { value: innerButton, writable: true, configurable: true });

      blurAllFocusableElements(container);

      expect(innerButton.blur).toHaveBeenCalledTimes(1);
      expect(outerDiv.blur).not.toHaveBeenCalled();
    });

    it("blurs input elements when focused", () => {
      const input = { blur: vi.fn(), tagName: "INPUT" } as unknown as HTMLInputElement;
      const container = { querySelectorAll: vi.fn(() => [input]) } as unknown as HTMLElement;

      Object.defineProperty(document, "activeElement", { value: input, writable: true, configurable: true });

      blurAllFocusableElements(container);

      expect(input.blur).toHaveBeenCalledTimes(1);
    });

    it("blurs anchor elements when focused", () => {
      const anchor = { blur: vi.fn(), tagName: "A" } as unknown as HTMLAnchorElement;
      const container = { querySelectorAll: vi.fn(() => [anchor]) } as unknown as HTMLElement;

      Object.defineProperty(document, "activeElement", { value: anchor, writable: true, configurable: true });

      blurAllFocusableElements(container);

      expect(anchor.blur).toHaveBeenCalledTimes(1);
    });

    it("does not blur disabled elements in the selector results", () => {
      const enabledButton = { blur: vi.fn(), tagName: "BUTTON" } as unknown as HTMLButtonElement;
      const disabledButton = { blur: vi.fn(), tagName: "BUTTON", disabled: true } as unknown as HTMLButtonElement;
      const container = { querySelectorAll: vi.fn(() => [enabledButton, disabledButton]) } as unknown as HTMLElement;

      Object.defineProperty(document, "activeElement", { value: enabledButton, writable: true, configurable: true });

      blurAllFocusableElements(container);

      expect(enabledButton.blur).toHaveBeenCalledTimes(1);
    });
  });
});

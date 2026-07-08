import { describe, expect, it } from "vitest";
import { blurAllFocusableElements } from "../utils/domFocus";

describe("domFocus", () => {
  describe("blurAllFocusableElements", () => {
    it("blurs the active element when it is inside the container", () => {
      const container = document.createElement("div");
      const button = document.createElement("button");
      container.appendChild(button);
      document.body.appendChild(container);
      button.focus();
      expect(document.activeElement).toBe(button);

      blurAllFocusableElements(container);

      expect(document.activeElement).not.toBe(button);
      document.body.removeChild(container);
    });

    it("does nothing when focus is outside the container", () => {
      const container = document.createElement("div");
      const outside = document.createElement("button");
      document.body.appendChild(container);
      document.body.appendChild(outside);
      outside.focus();

      blurAllFocusableElements(container);

      expect(document.activeElement).toBe(outside);
      document.body.removeChild(container);
      document.body.removeChild(outside);
    });
  });
});

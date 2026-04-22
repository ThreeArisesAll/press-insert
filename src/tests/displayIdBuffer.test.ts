import { describe, expect, it } from "vitest";
import {
  appendRapidIdDigit,
  createRapidIdBufferController,
  parseRapidIdBuffer,
} from "../utils/rapidIdBuffer";

describe("rapidIdBuffer", () => {
  it("appends digits until the configured max length", () => {
    expect(appendRapidIdDigit("", "1", 3)).toBe("1");
    expect(appendRapidIdDigit("12", "3", 3)).toBe("123");
    expect(appendRapidIdDigit("123", "4", 3)).toBeNull();
  });

  it("replaces the current buffer when requested", () => {
    expect(appendRapidIdDigit("99", "1", 6, { replace: true })).toBe("1");
  });

  it("parses numeric buffers and rejects empty buffers", () => {
    expect(parseRapidIdBuffer("123")).toBe(123);
    expect(parseRapidIdBuffer("")).toBeNull();
  });

  it("keeps buffer access logic in one reusable controller", () => {
    let currentValue = "12";
    const controller = createRapidIdBufferController(
      {
        getValue: () => currentValue,
        setValue: (nextValue) => {
          currentValue = nextValue;
        },
      },
      4
    );

    expect(controller.getValue()).toBe("12");
    expect(controller.backspace()).toBe("1");
    expect(currentValue).toBe("1");
    expect(controller.appendDigit("5")).toBe("15");
    expect(controller.parseRapidId()).toBe(15);

    controller.clear();
    expect(controller.hasValue()).toBe(false);
    expect(currentValue).toBe("");
  });
});

import { describe, expect, it } from "vitest";
import { appendRapidIdDigit, createRapidIdBufferController, parseRapidIdBuffer } from "../utils/rapidIdBuffer";

describe("rapidIdBuffer", () => {
  it("appends digits without a max length limit", () => {
    expect(appendRapidIdDigit("", "1")).toBe("1");
    expect(appendRapidIdDigit("12", "3")).toBe("123");
    expect(appendRapidIdDigit("123456", "7")).toBe("1234567");
  });

  it("replaces the current buffer when requested", () => {
    expect(appendRapidIdDigit("99", "1", { replace: true })).toBe("1");
  });

  it("parses numeric buffers and rejects empty buffers", () => {
    expect(parseRapidIdBuffer("123")).toBe(123);
    expect(parseRapidIdBuffer("")).toBeNull();
  });

  it("keeps buffer access logic in one reusable controller", () => {
    let currentValue = "12";
    const controller = createRapidIdBufferController({
      getValue: () => currentValue,
      setValue: (nextValue) => {
        currentValue = nextValue;
      },
    });

    expect(controller.getValue()).toBe("12");
    expect(controller.backspace()).toBe("1");
    expect(currentValue).toBe("1");
    expect(controller.appendDigit("5")).toBe("15");
    expect(controller.parseRapidId()).toBe(15);

    controller.clear();
    expect(controller.hasValue()).toBe(false);
    expect(currentValue).toBe("");
  });

  it("respects maxLength and blocks digits beyond limit", () => {
    let currentValue = "1234567890123456";
    const controller = createRapidIdBufferController(
      {
        getValue: () => currentValue,
        setValue: (nextValue) => {
          currentValue = nextValue;
        },
      },
      16,
    );

    expect(controller.appendDigit("7")).toBe("1234567890123456");
    expect(currentValue).toBe("1234567890123456");

    controller.clear();
    expect(currentValue).toBe("");

    controller.appendDigit("1");
    expect(currentValue).toBe("1");
  });

  it("allows replace even when at maxLength", () => {
    let currentValue = "1234567890123456";
    const controller = createRapidIdBufferController(
      {
        getValue: () => currentValue,
        setValue: (nextValue) => {
          currentValue = nextValue;
        },
      },
      16,
    );

    expect(controller.appendDigit("9", { replace: true })).toBe("9");
    expect(currentValue).toBe("9");
  });

  it("returns null from parseRapidIdBuffer for non-numeric strings", () => {
    expect(parseRapidIdBuffer("abc")).toBeNull();
  });

  it("returns empty string from backspace on empty buffer", () => {
    let currentValue = "";
    const controller = createRapidIdBufferController({
      getValue: () => currentValue,
      setValue: (nextValue) => {
        currentValue = nextValue;
      },
    });

    expect(controller.backspace()).toBe("");
    expect(currentValue).toBe("");
  });

  it("sets value directly via setValue", () => {
    let currentValue = "12";
    const controller = createRapidIdBufferController({
      getValue: () => currentValue,
      setValue: (nextValue) => {
        currentValue = nextValue;
      },
    });

    controller.setValue("99");
    expect(controller.getValue()).toBe("99");
    expect(currentValue).toBe("99");
  });

  it("defaults maxLength to 16 when not specified", () => {
    let currentValue = "1234567890123456";
    const controller = createRapidIdBufferController({
      getValue: () => currentValue,
      setValue: (nextValue) => {
        currentValue = nextValue;
      },
    });

    expect(controller.appendDigit("7")).toBe("1234567890123456");
    expect(currentValue).toBe("1234567890123456");
  });

  it("blocks appendDigit when buffer is exactly at maxLength", () => {
    let currentValue = "123";
    const controller = createRapidIdBufferController(
      {
        getValue: () => currentValue,
        setValue: (nextValue) => {
          currentValue = nextValue;
        },
      },
      3,
    );

    expect(controller.appendDigit("4")).toBe("123");
    expect(currentValue).toBe("123");
  });
});

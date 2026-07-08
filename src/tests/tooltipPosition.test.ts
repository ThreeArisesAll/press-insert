import { describe, it, expect } from "vitest";
import { positionTooltip } from "../components/Tooltip";

const rect = (overrides: Partial<DOMRect> = {}): DOMRect =>
  ({
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    width: 0,
    height: 0,
    x: 0,
    y: 0,
    toJSON: () => {},
    ...overrides,
  }) as DOMRect;

describe("positionTooltip", () => {
  it("keeps preferred placement when its ideal position fits", () => {
    const trigger = rect({ top: 10, bottom: 40, left: 100, width: 40, height: 30 });
    const res = positionTooltip("bottom", trigger, { width: 80, height: 20 }, { width: 1000, height: 800 });
    expect(res.placement).toBe("bottom");
    expect(res.top).toBe(40 + 8);
  });

  it("flips to opposite when preferred overflows the viewport", () => {
    const trigger = rect({ top: 5, bottom: 35, left: 100, width: 40, height: 30 });
    const res = positionTooltip("top", trigger, { width: 80, height: 60 }, { width: 1000, height: 800 });
    expect(res.placement).toBe("bottom");
  });

  it("stays on preferred (clamped) when opposite would overflow more", () => {
    const trigger = rect({ top: 60, bottom: 90, left: 100, width: 40, height: 30 });
    const res = positionTooltip("top", trigger, { width: 80, height: 80 }, { width: 1000, height: 100 });
    expect(res.placement).toBe("top");
  });
});

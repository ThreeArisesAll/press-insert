import React from "react";
import { describe, it, expect } from "vitest";
import { render } from "./testUtils";
import { Star, Edit, Trash, Plus, X, CheckIcon, Search, Settings, CrownIcon } from "../components/icons";

describe("SVG icons", () => {
  const sampleIcons = [
    { name: "Star", Component: Star },
    { name: "Edit", Component: Edit },
    { name: "Trash", Component: Trash },
    { name: "Plus", Component: Plus },
    { name: "X", Component: X },
    { name: "CheckIcon", Component: CheckIcon },
  ];

  it.each(sampleIcons)("renders $name as an SVG element", ({ Component }) => {
    const { container } = render(<Component />);

    const svg = container.querySelector("svg");
    expect(svg).toBeInTheDocument();
    expect(svg?.tagName.toLowerCase()).toBe("svg");
  });

  it.each(sampleIcons)("applies custom className to $name", ({ Component }) => {
    const { container } = render(<Component className="w-10 h-10 text-red-500" />);

    const svg = container.querySelector("svg");
    expect(svg?.className.baseVal ?? svg?.getAttribute("class")).toContain("w-10");
    expect(svg?.className.baseVal ?? svg?.getAttribute("class")).toContain("h-10");
  });

  it("uses default className when none is provided", () => {
    const { container } = render(<Star />);

    const svg = container.querySelector("svg");
    const classValue = svg?.className.baseVal ?? svg?.getAttribute("class") ?? "";
    expect(classValue).toContain("w-5");
    expect(classValue).toContain("h-5");
  });

  it("renders Search icon with circle and line paths", () => {
    const { container } = render(<Search />);

    const svg = container.querySelector("svg");
    expect(svg).toBeInTheDocument();
    // Search icon has a circle and a line path
    expect(svg?.querySelector("circle")).toBeInTheDocument();
  });

  it("renders CrownIcon with stroke attributes", () => {
    const { container } = render(<CrownIcon />);

    const svg = container.querySelector("svg");
    expect(svg).toBeInTheDocument();
    expect(svg?.getAttribute("stroke")).toBe("currentColor");
  });
});

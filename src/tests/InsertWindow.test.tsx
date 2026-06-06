import { describe, it, expect, vi } from "vitest";
import { render, screen } from "./testUtils";
import { InsertWindow } from "../components/InsertWindow";

// Mock the useQuickInsertWindow hook since it depends on Tauri APIs
vi.mock("../hooks/useQuickInsertWindow", () => ({
  useQuickInsertWindow: () => ({ state: "hidden", show: vi.fn(), hide: vi.fn(), toggle: vi.fn() }),
}));

describe("InsertWindow", () => {
  it("renders children inside the container", () => {
    render(
      <InsertWindow>
        <div data-testid="child">Hello</div>
      </InsertWindow>,
    );
    expect(screen.getByTestId("child")).toBeInTheDocument();
    expect(screen.getByText("Hello")).toBeInTheDocument();
  });

  it("renders the insert-window container div", () => {
    const { container } = render(
      <InsertWindow>
        <span>content</span>
      </InsertWindow>,
    );
    const wrapper = container.querySelector(".insert-window");
    expect(wrapper).toBeInTheDocument();
  });

  it("renders without crashing when callbacks are omitted", () => {
    render(
      <InsertWindow>
        <div>No callbacks</div>
      </InsertWindow>,
    );
    expect(screen.getByText("No callbacks")).toBeInTheDocument();
  });

  it("renders multiple children", () => {
    render(
      <InsertWindow>
        <div data-testid="child-a">A</div>
        <div data-testid="child-b">B</div>
      </InsertWindow>,
    );
    expect(screen.getByTestId("child-a")).toBeInTheDocument();
    expect(screen.getByTestId("child-b")).toBeInTheDocument();
  });
});

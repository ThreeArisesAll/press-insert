import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, act } from "./testUtils";
import { ContentItemTooltip, ActionButtonTooltip } from "../components/ContentList/TooltipComponents";

// Helper: a simple trigger element for tooltip tests
const Trigger = () => <button type="button">Hover me</button>;

describe("ContentItemTooltip", () => {
  it("renders children directly when enabled is false", () => {
    render(
      <ContentItemTooltip enabled={false} content="tooltip text">
        <Trigger />
      </ContentItemTooltip>,
    );
    expect(screen.getByRole("button")).toBeInTheDocument();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("wraps children in Tooltip when enabled is true and content is a non-empty string", async () => {
    render(
      <ContentItemTooltip enabled={true} content="Hello tooltip" delay={0}>
        <Trigger />
      </ContentItemTooltip>,
    );

    const button = screen.getByRole("button");
    const wrapper = button.parentElement;

    if (wrapper) {
      await act(async () => {
        fireEvent.mouseEnter(wrapper);
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    }

    expect(screen.getByText("Hello tooltip")).toBeInTheDocument();
  });

  it("renders children directly when content is an empty/whitespace string", () => {
    render(
      <ContentItemTooltip enabled={true} content="   ">
        <Trigger />
      </ContentItemTooltip>,
    );
    expect(screen.getByRole("button")).toBeInTheDocument();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("passes ReactNode content to Tooltip when enabled", async () => {
    const nodeContent = <span data-testid="node-content">Node content</span>;
    render(
      <ContentItemTooltip enabled={true} content={nodeContent} delay={0}>
        <Trigger />
      </ContentItemTooltip>,
    );

    const button = screen.getByRole("button");
    const wrapper = button.parentElement;

    if (wrapper) {
      await act(async () => {
        fireEvent.mouseEnter(wrapper);
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    }

    expect(screen.getByTestId("node-content")).toBeInTheDocument();
  });
});

describe("ActionButtonTooltip", () => {
  it("renders children wrapped in Tooltip with content", async () => {
    render(
      <ActionButtonTooltip content="Action tip" delay={0}>
        <Trigger />
      </ActionButtonTooltip>,
    );

    const button = screen.getByRole("button");
    const wrapper = button.parentElement;

    if (wrapper) {
      await act(async () => {
        fireEvent.mouseEnter(wrapper);
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    }

    expect(screen.getByText("Action tip")).toBeInTheDocument();
  });

  it("renders the trigger button", () => {
    render(
      <ActionButtonTooltip content="Tip">
        <Trigger />
      </ActionButtonTooltip>,
    );
    expect(screen.getByRole("button")).toBeInTheDocument();
  });
});

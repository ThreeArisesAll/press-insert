/**
 * ErrorBoundary tests.
 *
 * These tests verify that:
 * 1. The ErrorBoundary catches render-phase errors and shows a fallback UI
 * 2. The retry button resets the error state and re-renders children
 * 3. Normal children render through without interference
 * 4. Custom fallbacks work correctly
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ErrorBoundary } from "../components/ErrorBoundary";

// ---------------------------------------------------------------------------
// Helper: a component that throws during render
// ---------------------------------------------------------------------------

function Bomb({ shouldThrow = false }: { shouldThrow?: boolean }): React.ReactNode {
  if (shouldThrow) {
    throw new Error("💥 intentional crash");
  }
  return <div data-testid="safe-component">All good</div>;
}

function BrokenComponent(): React.ReactNode {
  throw new Error("💥 broken component");
}

/** A component that throws inside the fallback render */
function FallbackThatThrows(): React.ReactNode {
  throw new Error("💥 fallback crash");
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("ErrorBoundary", () => {
  beforeEach(() => {
    // Suppress console.error for expected error boundary catches — the
    // framework logs them as uncaught even though we catch them.
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("renders children when there is no error", () => {
    render(
      <ErrorBoundary>
        <div data-testid="child">Hello</div>
      </ErrorBoundary>,
    );

    expect(screen.getByTestId("child")).toHaveTextContent("Hello");
  });

  it("renders fallback UI when a child component throws", () => {
    render(
      <ErrorBoundary>
        <BrokenComponent />
      </ErrorBoundary>,
    );

    // The default fallback shows "Something went wrong" and the error message
    expect(screen.getByText("Something went wrong...")).toBeInTheDocument();
    expect(screen.getByText("💥 broken component")).toBeInTheDocument();
    expect(screen.getByText("Retry")).toBeInTheDocument();
  });

  it("shows a generic message when the error has no message", () => {
    function ThrowsEmpty(): React.ReactNode {
      throw new Error();
    }

    render(
      <ErrorBoundary>
        <ThrowsEmpty />
      </ErrorBoundary>,
    );

    expect(screen.getByText("An unexpected error occurred")).toBeInTheDocument();
  });

  it("retry button clears the error and re-renders children", async () => {
    const user = userEvent.setup();

    const { rerender } = render(
      <ErrorBoundary>
        <Bomb shouldThrow={true} />
      </ErrorBoundary>,
    );

    // Fallback should be visible
    expect(screen.getByText("Something went wrong...")).toBeInTheDocument();

    // Click retry — the error state is cleared and children re-render.
    // This time the child won't throw.
    rerender(
      <ErrorBoundary>
        <Bomb shouldThrow={false} />
      </ErrorBoundary>,
    );

    await user.click(screen.getByText("Retry"));

    expect(screen.getByTestId("safe-component")).toHaveTextContent("All good");
  });

  it("accepts a custom ReactNode fallback", () => {
    render(
      <ErrorBoundary fallback={<div data-testid="custom-fallback">Custom error UI</div>}>
        <BrokenComponent />
      </ErrorBoundary>,
    );

    expect(screen.getByTestId("custom-fallback")).toHaveTextContent("Custom error UI");
  });

  it("calls onError when an error is caught", () => {
    const onError = vi.fn();

    render(
      <ErrorBoundary onError={onError}>
        <BrokenComponent />
      </ErrorBoundary>,
    );

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: "💥 broken component" }),
      expect.anything(),
    );
  });

  it("automatically resets when resetKey changes", () => {
    const { rerender } = render(
      <ErrorBoundary resetKey="a">
        <BrokenComponent />
      </ErrorBoundary>,
    );

    // Should be in error state
    expect(screen.getByText("Something went wrong...")).toBeInTheDocument();

    // Change resetKey — should reset and try re-rendering children
    rerender(
      <ErrorBoundary resetKey="b">
        <div data-testid="new-child">Recovered</div>
      </ErrorBoundary>,
    );

    expect(screen.getByTestId("new-child")).toHaveTextContent("Recovered");
  });

  it("survives multiple sequential error-retry cycles", async () => {
    const user = userEvent.setup();
    let retryCount = 0;
    const ThrowsOnRetry = (): React.ReactNode => {
      // Track retries via the ErrorBoundary's own retry mechanism
      retryCount++;
      throw new Error(`💥 error ${retryCount}`);
    };

    render(
      <ErrorBoundary>
        <ThrowsOnRetry />
      </ErrorBoundary>,
    );

    // Error boundary renders the fallback with error message
    expect(screen.getByText(/Something went wrong/)).toBeInTheDocument();

    // Retry → error again
    await user.click(screen.getByText("Retry"));
    expect(screen.getByText(/Something went wrong/)).toBeInTheDocument();

    // Second retry → error a third time
    await user.click(screen.getByText("Retry"));
    expect(screen.getByText(/Something went wrong/)).toBeInTheDocument();
  });

  it("lets a fallback error propagate to the parent error boundary", () => {
    // Suppress the expected error logs from both the inner and outer boundaries
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <ErrorBoundary fallback={<FallbackThatThrows />}>
          <BrokenComponent />
        </ErrorBoundary>
      </ErrorBoundary>,
    );

    // The inner ErrorBoundary's fallback threw, so that error propagates to
    // the outer boundary, which shows its own default fallback.
    expect(screen.getByText(/Something went wrong/)).toBeInTheDocument();
    spy.mockRestore();
  });

  it("nested error boundary catches inner error independently of outer boundary", () => {
    render(
      <ErrorBoundary>
        <div data-testid="outer-sibling">Outer sibling</div>
        <ErrorBoundary>
          <BrokenComponent />
        </ErrorBoundary>
      </ErrorBoundary>,
    );

    // The inner boundary shows the error fallback
    expect(screen.getByText("Something went wrong...")).toBeInTheDocument();
    expect(screen.getByText("💥 broken component")).toBeInTheDocument();

    // The outer boundary's sibling content is still visible
    expect(screen.getByTestId("outer-sibling")).toHaveTextContent("Outer sibling");
  });

  it("renders default fallback when error has null message", () => {
    function ThrowsNullMsg(): React.ReactNode {
      throw new Error(); // Error with no message property
    }

    render(
      <ErrorBoundary>
        <ThrowsNullMsg />
      </ErrorBoundary>,
    );

    expect(screen.getByText("An unexpected error occurred")).toBeInTheDocument();
  });

  it("allows multiple retry calls via a function fallback", async () => {
    const user = userEvent.setup();
    let shouldThrow = true;
    const ConditionalBomb = (): React.ReactNode => {
      if (shouldThrow) {
        throw new Error("💥 conditional crash");
      }
      return <div data-testid="recovered">Recovered!</div>;
    };

    const customFallback = vi.fn(({ error, retry }: { error: Error; retry: () => void }) => (
      <div>
        <p data-testid="func-fallback-msg">{error.message}</p>
        <button
          data-testid="retry-btn"
          onClick={() => {
            shouldThrow = false;
            retry();
          }}
        >
          Retry
        </button>
      </div>
    ));

    const { rerender } = render(
      <ErrorBoundary fallback={customFallback}>
        <ConditionalBomb />
      </ErrorBoundary>,
    );

    expect(screen.getByTestId("func-fallback-msg")).toHaveTextContent("💥 conditional crash");

    await user.click(screen.getByTestId("retry-btn"));
    expect(screen.getByTestId("recovered")).toHaveTextContent("Recovered!");

    // Make it throw again and verify recovery cycle works
    shouldThrow = true;
    rerender(
      <ErrorBoundary fallback={customFallback}>
        <ConditionalBomb />
      </ErrorBoundary>,
    );

    expect(screen.getByTestId("func-fallback-msg")).toHaveTextContent("💥 conditional crash");

    // Recover again
    shouldThrow = false;
    await user.click(screen.getByTestId("retry-btn"));
    expect(screen.getByTestId("recovered")).toHaveTextContent("Recovered!");
  });

  it("renders a function fallback with error and retry helpers", async () => {
    const user = userEvent.setup();
    let shouldThrow = true;
    const ConditionalBomb = (): React.ReactNode => {
      if (shouldThrow) {
        throw new Error("💥 conditional crash");
      }
      return <div data-testid="recovered">Recovered!</div>;
    };
    const customFallback = vi.fn(({ error, retry }: { error: Error; retry: () => void }) => (
      <div>
        <p data-testid="func-fallback-msg">{error.message}</p>
        <button
          data-testid="func-fallback-retry"
          onClick={() => {
            shouldThrow = false;
            retry();
          }}
        >
          Custom Retry
        </button>
      </div>
    ));

    render(
      <ErrorBoundary fallback={customFallback}>
        <ConditionalBomb />
      </ErrorBoundary>,
    );

    expect(screen.getByTestId("func-fallback-msg")).toHaveTextContent("💥 conditional crash");

    // Click retry — this calls retry() which clears the error state
    await user.click(screen.getByTestId("func-fallback-retry"));

    // After retry the child re-renders.  Since shouldThrow is now false the
    // bomb doesn't explode.  Because the ErrorBoundary was reset the custom
    // fallback should be gone.
    expect(screen.getByTestId("recovered")).toHaveTextContent("Recovered!");
  });
});

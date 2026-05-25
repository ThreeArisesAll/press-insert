import { Component, type ErrorInfo, type ReactNode } from "react";
import { Settings, Folder } from "./icons";

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Custom fallback to render instead of the default. When it's a
   *  ReactNode it is rendered as-is. When it's a function it receives
   *  { error, retry } so you can build custom recovery UI. */
  fallback?: ReactNode | ((props: { error: Error; retry: () => void }) => ReactNode);
  /** Called with the caught error so host code can log / report it. */
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  /** Optional key that triggers a reset when it changes — useful to
   *  re-mount children without an explicit retry call. */
  resetKey?: string;
  /** Callback to navigate to home/reset application state */
  onGoHome?: () => void;
  /** Callback to open settings panel */
  onOpenSettings?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * General-purpose React error boundary. Catches render-phase errors and
 * displays a fallback UI instead of letting the entire tree unmount.
 *
 * Usage:
 *   <ErrorBoundary>
 *     <MyComponent />
 *   </ErrorBoundary>
 *
 * With custom fallback:
 *   <ErrorBoundary fallback={<p>Something went wrong</p>}>
 *     <MyComponent />
 *   </ErrorBoundary>
 *
 * With reset key:
 *   <ErrorBoundary resetKey={someValue}>
 *     <MyComponent />
 *   </ErrorBoundary>
 *
 * With navigation options:
 *   <ErrorBoundary onGoHome={handleGoHome} onOpenSettings={handleOpenSettings}>
 *     <MyComponent />
 *   </ErrorBoundary>
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    this.props.onError?.(error, errorInfo);
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && this.props.resetKey !== prevProps.resetKey) {
      this.setState({ error: null });
    }
  }

  render(): ReactNode {
    if (this.state.error) {
      if (this.props.fallback !== undefined) {
        if (typeof this.props.fallback === "function") {
          return this.props.fallback({ error: this.state.error, retry: this.handleRetry });
        }
        return this.props.fallback;
      }

      const { onGoHome, onOpenSettings } = this.props;

      return (
        <div className="flex flex-col items-center justify-center p-12 text-center min-h-[400px]">
          <div className="relative mb-8">
            <div className="w-28 h-28 rounded-full bg-destructive/10 flex items-center justify-center animate-[shake_1s_ease-in-out_infinite]">
              <svg
                className="w-14 h-14 text-destructive"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <path
                  d="M12 9v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <div className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-destructive/20 animate-pulse" />
          </div>

          <h2 className="text-2xl font-bold text-foreground mb-3">Something went wrong...</h2>

          <p className="text-foreground-variant mb-8 max-w-md leading-relaxed">
            {this.state.error.message || "An unexpected error occurred"}
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={this.handleRetry}
              className="flex items-center gap-2 px-5 py-3 bg-secondary text-foreground rounded-xl hover:bg-tertiary transition-all duration-200 perfect-flat font-semibold shadow-sm hover:shadow-md"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="23 4 23 10 17 10" />
                <polyline points="1 20 1 14 7 14" />
                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
              </svg>
              Retry
            </button>

            {onGoHome && (
              <button
                onClick={onGoHome}
                className="flex items-center gap-2 px-5 py-3 bg-secondary text-foreground rounded-xl hover:bg-tertiary transition-all duration-200 perfect-flat font-semibold shadow-sm hover:shadow-md"
              >
                <Folder className="w-4 h-4" />
                Go Home
              </button>
            )}

            {onOpenSettings && (
              <button
                onClick={onOpenSettings}
                className="flex items-center gap-2 px-5 py-3 bg-secondary text-foreground rounded-xl hover:bg-tertiary transition-all duration-200 perfect-flat font-semibold shadow-sm hover:shadow-md"
              >
                <Settings className="w-4 h-4" />
                Settings
              </button>
            )}
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;

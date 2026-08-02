import { Component, type ErrorInfo, type ReactNode } from "react";
import { Refresh, Settings, Warning } from "./Icon";

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode | ((props: { error: Error; retry: () => void }) => ReactNode);
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  resetKey?: string;
  onGoHome?: () => void;
  onOpenSettings?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    this.props.onError?.(error, errorInfo);
  }

  private handleRetry = (): void => {
    window.location.reload();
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
        <div className="flex flex-col items-center justify-center h-full w-full p-4 text-center">
          <div className="relative mb-4">
            <div className="w-24 h-24 rounded-full bg-secondary flex items-center justify-center">
              <Warning className="h-14 w-14 text-foreground" />
            </div>
          </div>

          <p className="text-xl font-semibold text-foreground mb-2">Something went wrong...</p>

          <p className="text-foreground-variant mb-8 max-w-sm">
            {this.state.error.message || "An unexpected error occurred!"}
          </p>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              onClick={this.handleRetry}
              className="flex items-center gap-1.5 p-4 bg-secondary text-lg uppercase text-foreground rounded-xl hover:bg-primary transition-colors duration-200 perfect-flat"
            >
              <Refresh className="h-4 w-4" />
              Hard Refresh
            </button>

            {onOpenSettings && (
              <button
                onClick={onOpenSettings}
                className="flex items-center gap-1.5 p-4 bg-secondary text-lg uppercase text-foreground rounded-xl hover:bg-primary transition-colors duration-200 perfect-flat"
              >
                <Settings className="w-4 h-4" />
                Change Settings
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

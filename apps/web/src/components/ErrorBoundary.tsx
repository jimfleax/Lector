import { Home, RefreshCw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { ErrorPageLayout } from "../errors/ErrorPageLayout.js";
import { Button } from "./ui/button.js";

export interface ErrorBoundaryProps {
  readonly children: ReactNode;
  readonly resetKey?: string | number | null;
  readonly variant?: "standalone" | "embedded";
  readonly title?: string;
  readonly description?: string;
  readonly onGoHome?: () => void;
  readonly onRetry?: () => void;
}

interface ErrorBoundaryState {
  readonly hasError: boolean;
}

/**
 * Reusable React error boundary isolating render failures so a single broken route
 * or heavy widget (Reader, charts) cannot white-screen the entire application.
 * Automatically resets when `resetKey` changes (e.g. route navigation).
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error details are intentionally suppressed from user-facing DOM.
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private readonly handleRetry = () => {
    this.setState({ hasError: false });
    this.props.onRetry?.();
  };

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const variant = this.props.variant ?? "embedded";
    const title = this.props.title ?? "Something went awry";
    const description =
      this.props.description ??
      "This view ran into an unexpected error. Nothing in your library was lost — try again or return home.";

    return (
      <ErrorPageLayout
        variant={variant}
        displayCode="500"
        heading={title}
        description={description}
        tone="destructive"
        role="alert"
        {...(variant === "standalone" && this.props.onGoHome
          ? { onBack: this.props.onGoHome }
          : {})}
        actions={
          <>
            <Button size={variant === "standalone" ? "lg" : "sm"} onClick={this.handleRetry}>
              <RefreshCw aria-hidden="true" />
              Try again
            </Button>
            {this.props.onGoHome && (
              <Button
                variant="secondary"
                size={variant === "standalone" ? "lg" : "sm"}
                onClick={() => {
                  this.setState({ hasError: false });
                  this.props.onGoHome?.();
                }}
              >
                <Home aria-hidden="true" />
                Go home
              </Button>
            )}
          </>
        }
      />
    );
  }
}

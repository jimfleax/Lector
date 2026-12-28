import { Button } from "../components/ui/button.js";
import type { AiStructuredError } from "./api.js";

export interface AiUnavailableBannerProps {
  readonly error?: AiStructuredError | null;
  readonly message?: string;
  readonly onRetry?: () => void;
  readonly onDismiss?: () => void;
}

export function AiUnavailableBanner(props: AiUnavailableBannerProps) {
  const { error, message, onRetry, onDismiss } = props;
  const displayMessage =
    message ??
    error?.message ??
    "AI assistance is currently unavailable. You can continue reading.";
  const isRateLimitedOrTransient =
    error === null ||
    error === undefined ||
    error.status === 429 ||
    error.status === 503 ||
    error.code === "RATE_LIMITED";

  return (
    <div
      role="status"
      className={
        isRateLimitedOrTransient
          ? "flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[var(--warning-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--warning)]"
          : "flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
      }
    >
      <div className="flex flex-col gap-0.5">
        <p className="m-0 font-medium text-[var(--foreground)]">{displayMessage}</p>
        {error?.retryAfterSeconds !== undefined && error.retryAfterSeconds > 0 && (
          <p className="m-0 text-[0.8125rem] tabular-nums opacity-90">
            Try again in {error.retryAfterSeconds} seconds.
          </p>
        )}
      </div>
      {(onRetry || onDismiss) && (
        <div className="flex items-center gap-1.5">
          {onRetry && (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Retry
            </Button>
          )}
          {onDismiss && (
            <Button variant="ghost" size="sm" onClick={onDismiss}>
              Dismiss
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

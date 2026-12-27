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

  return (
    <div role="status">
      <p>{displayMessage}</p>
      {error?.retryAfterSeconds !== undefined && error.retryAfterSeconds > 0 && (
        <p>Try again in {error.retryAfterSeconds} seconds.</p>
      )}
      {(onRetry || onDismiss) && (
        <div>
          {onRetry && (
            <button type="button" onClick={onRetry}>
              Retry
            </button>
          )}
          {onDismiss && (
            <button type="button" onClick={onDismiss}>
              Dismiss
            </button>
          )}
        </div>
      )}
    </div>
  );
}

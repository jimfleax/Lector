export type AlertSeverity = "info" | "warning" | "critical";

export interface AlertEvent {
  severity: AlertSeverity;
  component: string;
  code: string;
  summary: string;
  occurredAt: string;
  runbookRef?: string;
}

export interface AlertSendResult {
  ok: true;
  transport: "dry-run" | "resend" | "webhook";
  status?: number;
}

export interface AlertTransport {
  send(event: AlertEvent): Promise<AlertSendResult>;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const RESEND_ENDPOINT = "https://api.resend.com/emails";

export function createDryRunAlertTransport(
  sink: (line: string) => void = (line) => console.log(line),
): AlertTransport {
  return {
    async send(event: AlertEvent): Promise<AlertSendResult> {
      sink(JSON.stringify({ transport: "dry-run", event }));
      return { ok: true, transport: "dry-run" };
    },
  };
}

export interface ResendAlertTransportOptions {
  apiKey: string;
  from: string;
  to: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createResendAlertTransport(options: ResendAlertTransportOptions): AlertTransport {
  const apiKey = options.apiKey.trim();
  const from = options.from.trim();
  const to = options.to.trim();
  if (!apiKey || !from || !to) {
    throw new Error("Resend alert transport requires non-empty apiKey, from, and to");
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async send(event: AlertEvent): Promise<AlertSendResult> {
      const subject = `[${event.severity.toUpperCase()}] ${event.component}: ${event.code}`;
      const lines = [
        `Component: ${event.component}`,
        `Code: ${event.code}`,
        `Severity: ${event.severity}`,
        `Occurred At: ${event.occurredAt}`,
        `Summary: ${event.summary}`,
      ];
      if (event.runbookRef) {
        lines.push(`Runbook: ${event.runbookRef}`);
      }

      const response = await fetchImpl(RESEND_ENDPOINT, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject,
          text: lines.join("\n"),
        }),
      });

      if (!response.ok) {
        throw new Error(`Resend alert delivery failed with HTTP status ${response.status}`);
      }
      return { ok: true, transport: "resend", status: response.status };
    },
  };
}

export interface WebhookAlertTransportOptions {
  url: string;
  bearerToken?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createWebhookAlertTransport(options: WebhookAlertTransportOptions): AlertTransport {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(options.url);
  } catch {
    throw new Error("Webhook alert transport requires a valid HTTPS URL");
  }
  if (parsedUrl.protocol !== "https:") {
    throw new Error("Webhook alert transport requires an HTTPS URL");
  }

  const bearerToken = options.bearerToken?.trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    async send(event: AlertEvent): Promise<AlertSendResult> {
      const headers: Record<string, string> = {
        "content-type": "application/json",
      };
      if (bearerToken) {
        headers.authorization = `Bearer ${bearerToken}`;
      }

      const response = await fetchImpl(parsedUrl.toString(), {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers,
        body: JSON.stringify(event),
      });

      if (!response.ok) {
        throw new Error(`Webhook alert delivery failed with HTTP status ${response.status}`);
      }
      return { ok: true, transport: "webhook", status: response.status };
    },
  };
}

export interface AlertTransportEnvOptions {
  fetchImpl?: typeof fetch;
  sink?: (line: string) => void;
  timeoutMs?: number;
}

/**
 * Selects the alert transport in priority order:
 * 1. Resend (RESEND_API_KEY + ALERT_EMAIL_FROM + ALERT_EMAIL_TO)
 * 2. Webhook (ALERT_WEBHOOK_URL, optional ALERT_WEBHOOK_BEARER_TOKEN)
 * 3. Safe dry-run fallback (zero network)
 */
export function createAlertTransportFromEnv(
  env: Record<string, string | undefined>,
  options: AlertTransportEnvOptions = {},
): AlertTransport {
  const resendKey = env.RESEND_API_KEY?.trim();
  const emailFrom = env.ALERT_EMAIL_FROM?.trim();
  const emailTo = env.ALERT_EMAIL_TO?.trim();

  if (resendKey && emailFrom && emailTo) {
    return createResendAlertTransport({
      apiKey: resendKey,
      from: emailFrom,
      to: emailTo,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    });
  }

  const webhookUrl = env.ALERT_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    return createWebhookAlertTransport({
      url: webhookUrl,
      bearerToken: env.ALERT_WEBHOOK_BEARER_TOKEN,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    });
  }

  return createDryRunAlertTransport(options.sink);
}

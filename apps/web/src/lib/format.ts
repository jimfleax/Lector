/**
 * Canonical formatting helpers for byte sizes and en-US dates.
 */

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

export function formatBytes(bytes: number | null | undefined, fallback = "Unknown"): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) {
    return fallback;
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < BYTE_UNITS.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(1)} ${BYTE_UNITS[unitIndex]}`;
}

const DEFAULT_DATE_FORMAT_OPTIONS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "short",
  day: "numeric",
};

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getEnUsDateFormatter(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = JSON.stringify(
    Object.keys(options)
      .sort()
      .map((k) => [k, options[k as keyof Intl.DateTimeFormatOptions]]),
  );
  let formatter = dateFormatterCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", options);
    dateFormatterCache.set(key, formatter);
  }
  return formatter;
}

export function formatDateEnUs(
  input: string | number | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = DEFAULT_DATE_FORMAT_OPTIONS,
  fallback = "",
): string {
  if (input === null || input === undefined || input === "") {
    return fallback;
  }
  const date = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(date.getTime())) {
    return typeof input === "string" ? input : fallback;
  }
  try {
    return getEnUsDateFormatter(options).format(date);
  } catch {
    return typeof input === "string" ? input : fallback;
  }
}

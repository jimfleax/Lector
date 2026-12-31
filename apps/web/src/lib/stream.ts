/**
 * Binary chunk concatenation and bounded `ReadableStream` reading helpers.
 */

export class StreamLimitError extends Error {
  readonly maxBytes: number;

  constructor(maxBytes: number, message?: string) {
    super(message ?? `Stream exceeded maximum allowed size of ${maxBytes} bytes.`);
    this.name = "StreamLimitError";
    this.maxBytes = maxBytes;
  }
}

export function concatUint8Arrays(chunks: readonly Uint8Array[], totalLength?: number): Uint8Array {
  const resolvedLength = totalLength ?? chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const out = new Uint8Array(resolvedLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function createAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }
  if (typeof DOMException === "function") {
    return new DOMException("The operation was aborted.", "AbortError");
  }
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return err;
}

export async function readStreamWithLimit(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  signal?: AbortSignal,
  onProgress?: (loadedBytes: number) => void,
): Promise<Uint8Array> {
  if (signal?.aborted) {
    throw createAbortError(signal);
  }

  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let loadedBytes = 0;

  try {
    for (;;) {
      if (signal?.aborted) {
        await reader.cancel(signal.reason).catch(() => {});
        throw createAbortError(signal);
      }
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      loadedBytes += value.byteLength;
      if (loadedBytes > maxBytes) {
        await reader.cancel("Stream exceeded max allowed bytes").catch(() => {});
        throw new StreamLimitError(maxBytes);
      }
      chunks.push(value);
      onProgress?.(loadedBytes);
    }
  } finally {
    reader.releaseLock();
  }

  return concatUint8Arrays(chunks, loadedBytes);
}

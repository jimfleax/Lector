import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ErrorEnvelopeSchema,
  HealthDataSchema,
  HealthEnvelopeSchema,
  HealthResponseSchema,
  PublicIdSchema,
  ResponseMetaSchema,
  createDataEnvelopeSchema,
  createPaginatedEnvelopeSchema,
} from "./index.js";

const VALID_UUID = "550e8400-e293-41d4-a716-446655440000";
const VALID_TIMESTAMP = "2026-12-27T08:00:00.000Z";

describe("PublicIdSchema", () => {
  it("accepts a valid UUID", () => {
    expect(PublicIdSchema.safeParse(VALID_UUID).success).toBe(true);
  });

  it("rejects non-UUID strings", () => {
    expect(PublicIdSchema.safeParse("not-a-uuid").success).toBe(false);
    expect(PublicIdSchema.safeParse("507f1f77bcf86cd799439011").success).toBe(false);
  });
});

describe("ResponseMetaSchema", () => {
  it("accepts requestId only", () => {
    const result = ResponseMetaSchema.safeParse({ requestId: VALID_UUID });
    expect(result.success).toBe(true);
  });

  it("accepts requestId with string or null nextCursor", () => {
    expect(
      ResponseMetaSchema.safeParse({ requestId: VALID_UUID, nextCursor: "cursor_abc" }).success,
    ).toBe(true);
    expect(ResponseMetaSchema.safeParse({ requestId: VALID_UUID, nextCursor: null }).success).toBe(
      true,
    );
  });

  it("rejects invalid UUID requestId", () => {
    const result = ResponseMetaSchema.safeParse({ requestId: "bad-id" });
    expect(result.success).toBe(false);
  });
});

describe("createDataEnvelopeSchema", () => {
  const ItemEnvelopeSchema = createDataEnvelopeSchema(
    z.object({ id: z.string(), title: z.string() }),
  );

  it("accepts { data } without meta", () => {
    const result = ItemEnvelopeSchema.safeParse({
      data: { id: "1", title: "Dune" },
    });
    expect(result.success).toBe(true);
  });

  it("accepts { data, meta } with valid requestId", () => {
    const result = ItemEnvelopeSchema.safeParse({
      data: { id: "1", title: "Dune" },
      meta: { requestId: VALID_UUID },
    });
    expect(result.success).toBe(true);
  });

  it("rejects unwrapped payload", () => {
    const result = ItemEnvelopeSchema.safeParse({ id: "1", title: "Dune" });
    expect(result.success).toBe(false);
  });

  it("rejects invalid meta.requestId", () => {
    const result = ItemEnvelopeSchema.safeParse({
      data: { id: "1", title: "Dune" },
      meta: { requestId: "not-a-uuid" },
    });
    expect(result.success).toBe(false);
  });
});

describe("createPaginatedEnvelopeSchema", () => {
  const BookListEnvelopeSchema = createPaginatedEnvelopeSchema(z.object({ id: PublicIdSchema }));

  it("accepts list envelope with meta and nextCursor", () => {
    const result = BookListEnvelopeSchema.safeParse({
      data: [{ id: VALID_UUID }],
      meta: { requestId: VALID_UUID, nextCursor: null },
    });
    expect(result.success).toBe(true);
  });

  it("accepts list envelope with opaque string cursor", () => {
    const result = BookListEnvelopeSchema.safeParse({
      data: [],
      meta: { requestId: VALID_UUID, nextCursor: "opaque-cursor-1" },
    });
    expect(result.success).toBe(true);
  });

  it("rejects missing meta on paginated envelope", () => {
    const result = BookListEnvelopeSchema.safeParse({
      data: [{ id: VALID_UUID }],
    });
    expect(result.success).toBe(false);
  });

  it("rejects unwrapped array payload", () => {
    const result = BookListEnvelopeSchema.safeParse([{ id: VALID_UUID }]);
    expect(result.success).toBe(false);
  });
});

describe("ErrorEnvelopeSchema", () => {
  it("accepts valid error envelope with optional details", () => {
    expect(
      ErrorEnvelopeSchema.safeParse({
        error: {
          code: "VALIDATION_ERROR",
          message: "The request could not be processed.",
          requestId: VALID_UUID,
        },
      }).success,
    ).toBe(true);

    expect(
      ErrorEnvelopeSchema.safeParse({
        error: {
          code: "VALIDATION_ERROR",
          message: "The request could not be processed.",
          requestId: VALID_UUID,
          details: [{ path: "title", code: "too_small" }],
        },
      }).success,
    ).toBe(true);
  });

  it("rejects missing code, message, or requestId", () => {
    expect(
      ErrorEnvelopeSchema.safeParse({
        error: { message: "Oops", requestId: VALID_UUID },
      }).success,
    ).toBe(false);

    expect(
      ErrorEnvelopeSchema.safeParse({
        error: { code: "INTERNAL_ERROR", requestId: VALID_UUID },
      }).success,
    ).toBe(false);

    expect(
      ErrorEnvelopeSchema.safeParse({
        error: { code: "INTERNAL_ERROR", message: "Oops" },
      }).success,
    ).toBe(false);
  });

  it("rejects invalid UUID requestId", () => {
    expect(
      ErrorEnvelopeSchema.safeParse({
        error: { code: "INTERNAL_ERROR", message: "Oops", requestId: "invalid" },
      }).success,
    ).toBe(false);
  });
});

describe("HealthDataSchema and HealthEnvelopeSchema", () => {
  it("accepts ok and degraded health payloads with optional checks", () => {
    const okPayload = {
      status: "ok" as const,
      service: "lector-api" as const,
      version: "0.1.0",
      timestamp: VALID_TIMESTAMP,
    };
    expect(HealthDataSchema.safeParse(okPayload).success).toBe(true);
    expect(
      HealthDataSchema.safeParse({
        ...okPayload,
        status: "degraded",
        checks: { database: "ok" },
      }).success,
    ).toBe(true);
  });

  it("accepts valid HealthEnvelopeSchema", () => {
    const result = HealthEnvelopeSchema.safeParse({
      data: {
        status: "ok",
        service: "lector-api",
        version: "0.1.0",
        timestamp: VALID_TIMESTAMP,
        checks: {},
      },
      meta: { requestId: VALID_UUID },
    });
    expect(result.success).toBe(true);
  });

  it("rejects unwrapped health payload and invalid status/service/timestamp", () => {
    const raw = {
      status: "ok",
      service: "lector-api",
      version: "0.1.0",
      timestamp: VALID_TIMESTAMP,
    };
    expect(HealthEnvelopeSchema.safeParse(raw).success).toBe(false);
    expect(HealthDataSchema.safeParse({ ...raw, status: "down" }).success).toBe(false);
    expect(HealthDataSchema.safeParse({ ...raw, service: "other-api" }).success).toBe(false);
    expect(HealthDataSchema.safeParse({ ...raw, timestamp: "not-iso" }).success).toBe(false);
  });
});

describe("deprecated HealthResponseSchema", () => {
  it("remains exported for backwards compatibility with apps/api", () => {
    expect(
      HealthResponseSchema.safeParse({
        status: "ok",
        service: "lector-api",
        version: "0.1.0",
        timestamp: VALID_TIMESTAMP,
      }).success,
    ).toBe(true);
  });
});

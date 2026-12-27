import { z } from "zod";
import { createDataEnvelopeSchema } from "./envelope.js";

export const HealthCheckStatusSchema = z.enum(["ok", "degraded", "unconfigured", "unavailable"]);

export type HealthCheckStatus = z.infer<typeof HealthCheckStatusSchema>;

export const HealthDataSchema = z.object({
  status: z.enum(["ok", "degraded"]),
  service: z.literal("lector-api"),
  version: z.string(),
  timestamp: z.string().datetime(),
  checks: z.record(z.string(), HealthCheckStatusSchema).optional(),
});

export type HealthData = z.infer<typeof HealthDataSchema>;

export const HealthEnvelopeSchema = createDataEnvelopeSchema(HealthDataSchema);

export type HealthEnvelope = z.infer<typeof HealthEnvelopeSchema>;

/**
 * @deprecated Use {@link HealthEnvelopeSchema} with A2 `{ data, meta }` envelope instead.
 * Kept temporarily until `apps/api` migrates in Wave 2 (`T0.6`).
 */
export const HealthResponseSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("lector-api"),
  version: z.string(),
  timestamp: z.string().datetime(),
});

/**
 * @deprecated Use {@link HealthEnvelope} instead.
 */
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

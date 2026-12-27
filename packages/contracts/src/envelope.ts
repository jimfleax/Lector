import { z } from "zod";

export const PublicIdSchema = z.string().uuid();

export const ResponseMetaSchema = z.object({
  requestId: PublicIdSchema,
  nextCursor: z.string().nullable().optional(),
});

export type ResponseMeta = z.infer<typeof ResponseMetaSchema>;

export function createDataEnvelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    data: dataSchema,
    meta: ResponseMetaSchema.optional(),
  });
}

export function createPaginatedEnvelopeSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.object({
    data: z.array(itemSchema),
    meta: ResponseMetaSchema,
  });
}

export const ErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: PublicIdSchema,
    details: z.array(z.unknown()).optional(),
  }),
});

export type ErrorEnvelope = z.infer<typeof ErrorEnvelopeSchema>;

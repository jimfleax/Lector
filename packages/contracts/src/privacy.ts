import { z } from "zod";
import { createDataEnvelopeSchema } from "./envelope.js";

export const PrivacySettingsSchema = z
  .object({
    personalizedHome: z.boolean(),
    includeAiHistoryInExport: z.boolean(),
    minimalDiagnosticsOnly: z.boolean(),
    shareAnonymousCrashReports: z.boolean(),
  })
  .strict();

export type PrivacySettings = z.infer<typeof PrivacySettingsSchema>;

export const PrivacySettingsEnvelopeSchema = createDataEnvelopeSchema(PrivacySettingsSchema);
export type PrivacySettingsEnvelope = z.infer<typeof PrivacySettingsEnvelopeSchema>;

export const UpdatePrivacySettingsRequestSchema = z
  .object({
    personalizedHome: z.boolean().optional(),
    includeAiHistoryInExport: z.boolean().optional(),
    minimalDiagnosticsOnly: z.boolean().optional(),
    shareAnonymousCrashReports: z.boolean().optional(),
  })
  .strict();

export type UpdatePrivacySettingsRequest = z.infer<typeof UpdatePrivacySettingsRequestSchema>;

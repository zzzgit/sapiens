import { z } from "zod";
import { PROVIDER_NAMES } from "./types";

export const modelPricingSchema = z
  .object({
    inputPer1M: z.number().nonnegative(),
    outputPer1M: z.number().nonnegative(),
    cachedInputPer1M: z.number().nonnegative().optional(),
  })
  .strict();

export const modelInfoSchema = z
  .object({
    id: z.string().min(1),
    provider: z.enum(PROVIDER_NAMES),
    model: z.string().min(1),
    contextWindow: z.number().int().positive(),
    maxOutputTokens: z.number().int().positive().optional(),
    supportsTools: z.boolean(),
    supportsVision: z.boolean(),
    supportsReasoning: z.boolean().optional(),
    pricing: modelPricingSchema.optional(),
    default: z.boolean().optional(),
  })
  .strict();

export const modelRegistryFileSchema = z
  .object({
    version: z.literal(1),
    models: z.array(modelInfoSchema).min(1),
  })
  .strict();

export type ModelRegistryFile = z.infer<typeof modelRegistryFileSchema>;

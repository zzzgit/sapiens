import { z } from "zod";

export const PERMISSION_EFFECTS = ["allow", "ask", "deny"] as const;

export const POLICY_EFFECTS = ["allow", "deny"] as const;

export type PermissionAction = string;
export type PermissionEffect = (typeof PERMISSION_EFFECTS)[number];
export type PolicyEffect = (typeof POLICY_EFFECTS)[number];

export const REASONING_EFFORTS = [
  "provider-default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export const reasoningTagSchema = z.union([
  z.string().min(1),
  z
    .object({
      opening: z.string().min(1),
      closing: z.string().min(1),
    })
    .strict(),
]);

export const permissionRuleSchema = z
  .object({
    action: z
      .string()
      .min(1)
      .describe("Action name or wildcard pattern. Supports `*` (any) and `?` (one char)."),
    resource: z.string().min(1),
    effect: z.enum(PERMISSION_EFFECTS),
  })
  .strict();

export const policyStatementSchema = z
  .object({
    action: z
      .string()
      .min(1)
      .describe("Policy action name or wildcard pattern. Supports `*` (any) and `?` (one char)."),
    resource: z.string().min(1),
    effect: z.enum(POLICY_EFFECTS),
  })
  .strict();

export const providerEntrySchema = z
  .object({
    apiKey: z.string().min(1).optional(),
    baseURL: z.string().url().optional(),
    headers: z.record(z.string(), z.string()).optional(),
    reasoningTag: reasoningTagSchema.optional(),
  })
  .strict();

export const limitsSchema = z
  .object({
    maxSteps: z.number().int().positive().optional(),
    maxTokens: z.number().int().positive().optional(),
  })
  .strict();

export const rawConfigSchema = z
  .object({
    model: z.string().min(1).optional(),
    reasoning: z.enum(REASONING_EFFORTS).optional(),
    provider: z.record(z.string(), providerEntrySchema).optional(),
    permissions: z.array(permissionRuleSchema).optional(),
    policies: z.array(policyStatementSchema).optional(),
    limits: limitsSchema.optional(),
    tools: z.record(z.string(), z.boolean()).optional(),
    instructions: z.boolean().optional(),
  })
  .strict();

export type PermissionRule = z.infer<typeof permissionRuleSchema>;
export type PolicyStatement = z.infer<typeof policyStatementSchema>;
export type ProviderEntry = z.infer<typeof providerEntrySchema>;
export type RawLimits = z.infer<typeof limitsSchema>;
export type RawConfig = z.infer<typeof rawConfigSchema>;

export interface ResolvedLimits {
  maxSteps: number;
  maxTokens?: number;
}

export interface SapiensConfig {
  model?: string;
  reasoning?: ReasoningEffort;
  provider: Record<string, ProviderEntry>;
  permissions: PermissionRule[];
  policies: PolicyStatement[];
  limits: ResolvedLimits;
  tools: Record<string, boolean>;
  instructions?: boolean;
}

export const DEFAULT_MAX_STEPS = 25;

export const DEFAULT_PERMISSIONS: readonly PermissionRule[] = Object.freeze([
  { action: "*", resource: "*", effect: "allow" },
  { action: "external_directory", resource: "*", effect: "ask" },
  { action: "read", resource: "*.env", effect: "ask" },
  { action: "read", resource: "*.env.*", effect: "ask" },
  { action: "read", resource: "*.env.example", effect: "allow" },
]);

export function defaultRawConfig(): RawConfig {
  return {
    provider: {},
    permissions: DEFAULT_PERMISSIONS.map((rule) => ({ ...rule })),
    policies: [],
    limits: { maxSteps: DEFAULT_MAX_STEPS },
    tools: {},
    instructions: true,
  };
}

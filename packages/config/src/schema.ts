import { z } from "zod";

export const PERMISSION_ACTIONS = [
  "read",
  "edit",
  "bash",
  "glob",
  "grep",
  "webfetch",
  "todo",
  "external_directory",
] as const;

export const PERMISSION_EFFECTS = ["allow", "ask", "deny"] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];
export type PermissionEffect = (typeof PERMISSION_EFFECTS)[number];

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
    action: z.enum(PERMISSION_ACTIONS),
    resource: z.string().min(1),
    effect: z.enum(PERMISSION_EFFECTS),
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

export const SANDBOX_MODES = ["auto", "off", "required"] as const;

export type SandboxMode = (typeof SANDBOX_MODES)[number];

export const sandboxSchema = z
  .object({
    mode: z.enum(SANDBOX_MODES).optional(),
    network: z.boolean().optional(),
  })
  .strict();

export const rawConfigSchema = z
  .object({
    model: z.string().min(1).optional(),
    reasoning: z.enum(REASONING_EFFORTS).optional(),
    provider: z.record(z.string(), providerEntrySchema).optional(),
    permissions: z.array(permissionRuleSchema).optional(),
    limits: limitsSchema.optional(),
    tools: z.record(z.string(), z.boolean()).optional(),
    sandbox: sandboxSchema.optional(),
  })
  .strict();

export type PermissionRule = z.infer<typeof permissionRuleSchema>;
export type ProviderEntry = z.infer<typeof providerEntrySchema>;
export type RawLimits = z.infer<typeof limitsSchema>;
export type RawSandbox = z.infer<typeof sandboxSchema>;
export type RawConfig = z.infer<typeof rawConfigSchema>;

export interface ResolvedLimits {
  maxSteps: number;
  maxTokens?: number;
}

export interface ResolvedSandbox {
  mode: SandboxMode;
  network: boolean;
}

export interface SapiensConfig {
  model?: string;
  reasoning?: ReasoningEffort;
  provider: Record<string, ProviderEntry>;
  permissions: PermissionRule[];
  limits: ResolvedLimits;
  tools: Record<string, boolean>;
  sandbox: ResolvedSandbox;
}

export const DEFAULT_MAX_STEPS = 25;

export const DEFAULT_SANDBOX: ResolvedSandbox = Object.freeze({
  mode: "auto",
  network: true,
});

export const DEFAULT_PERMISSIONS: readonly PermissionRule[] = Object.freeze([
  { action: "read", resource: "*", effect: "allow" },
  { action: "glob", resource: "*", effect: "allow" },
  { action: "grep", resource: "*", effect: "allow" },
  { action: "edit", resource: "*", effect: "allow" },
  { action: "bash", resource: "*", effect: "allow" },
  { action: "todo", resource: "*", effect: "allow" },
  { action: "external_directory", resource: "*", effect: "ask" },
  { action: "webfetch", resource: "*", effect: "ask" },
]);

export function defaultRawConfig(): RawConfig {
  return {
    provider: {},
    permissions: DEFAULT_PERMISSIONS.map((rule) => ({ ...rule })),
    limits: { maxSteps: DEFAULT_MAX_STEPS },
    tools: {},
    sandbox: { ...DEFAULT_SANDBOX },
  };
}

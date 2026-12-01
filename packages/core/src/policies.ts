import type { PolicyStatement } from "@sapiens/config";

export type PolicyDecision = "deny" | undefined;

export interface PolicyEngine {
  evaluate(action: string, resource: string): PolicyDecision;
}

export const NOOP_POLICY_ENGINE: PolicyEngine = {
  evaluate: () => undefined,
};

export function createNoopPolicyEngine(
  _policies: readonly PolicyStatement[] = [],
): PolicyEngine {
  return NOOP_POLICY_ENGINE;
}

import type { ModelPricing, NormalizedUsage } from "@sapiens/providers";

export function usageCost(
  usage: NormalizedUsage,
  pricing: ModelPricing | undefined,
): number | undefined {
  if (pricing === undefined) {
    return undefined;
  }
  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const uncached = Math.max(0, usage.inputTokens - cached);
  const cachedPrice = pricing.cachedInputPer1M ?? pricing.inputPer1M;
  return (
    (uncached * pricing.inputPer1M +
      cached * cachedPrice +
      usage.outputTokens * pricing.outputPer1M) /
    1_000_000
  );
}

export function formatCost(
  usage: NormalizedUsage,
  pricing: ModelPricing | undefined,
): string | undefined {
  const cost = usageCost(usage, pricing);
  if (cost === undefined || cost <= 0) {
    return undefined;
  }
  if (cost < 0.0001) {
    return "<$0.0001";
  }
  return `$${cost.toFixed(4)}`;
}

export function formatTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) {
    return "0";
  }
  if (tokens < 1000) {
    return String(Math.round(tokens));
  }
  const trim = (value: string): string => value.replace(/\.0$/, "");
  if (tokens < 1_000_000) {
    return `${trim((tokens / 1000).toFixed(1))}k`;
  }
  return `${trim((tokens / 1_000_000).toFixed(1))}M`;
}

export function formatUsageMeter(
  usage: NormalizedUsage,
  pricing: ModelPricing | undefined,
): string {
  const tokens = `${formatTokens(usage.totalTokens)} tokens`;
  const detail = `${usage.inputTokens} in · ${usage.outputTokens} out`;
  const cost = formatCost(usage, pricing);
  return `${tokens} (${detail})${cost !== undefined ? ` · ${cost}` : ""}`;
}

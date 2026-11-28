export interface NormalizedUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nestedNumber(record: Record<string, unknown>, key: string, nestedKey: string): number | undefined {
  const direct = numberOrUndefined(record[key]);
  if (direct !== undefined) {
    return direct;
  }
  return numberOrUndefined(asRecord(record[key])[nestedKey]);
}

export function normalizeUsage(usage: unknown): NormalizedUsage {
  const record = asRecord(usage);
  const inputTokens =
    numberOrUndefined(record.inputTokens) ??
    numberOrUndefined(record.promptTokens) ??
    0;
  const outputTokens =
    numberOrUndefined(record.outputTokens) ??
    numberOrUndefined(record.completionTokens) ??
    0;
  const cachedInputTokens =
    numberOrUndefined(record.cachedInputTokens) ??
    nestedNumber(record, "inputTokenDetails", "cacheReadTokens") ??
    0;
  const reasoningTokens =
    numberOrUndefined(record.reasoningTokens) ??
    nestedNumber(record, "outputTokenDetails", "reasoningTokens") ??
    0;
  const totalTokens = numberOrUndefined(record.totalTokens) ?? inputTokens + outputTokens;

  return { inputTokens, outputTokens, totalTokens, cachedInputTokens, reasoningTokens };
}

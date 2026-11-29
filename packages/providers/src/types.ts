export const PROVIDER_NAMES = ["anthropic", "openai", "google", "openai-compatible"] as const;

export type ProviderName = (typeof PROVIDER_NAMES)[number];

export interface ModelPricing {
  inputPer1M: number;
  outputPer1M: number;
  cachedInputPer1M?: number;
}

export interface ModelInfo {
  id: string;
  provider: ProviderName;
  model: string;
  contextWindow: number;
  maxOutputTokens?: number;
  supportsTools: boolean;
  supportsVision: boolean;
  supportsReasoning?: boolean;
  pricing?: ModelPricing;
  default?: boolean;
}

export interface ModelRegistry {
  models: readonly ModelInfo[];
  byId: ReadonlyMap<string, ModelInfo>;
  defaultModelId: string;
}

export type ModelSelection =
  | { kind: "model"; model: ModelInfo }
  | { kind: "choice"; candidates: ModelInfo[] };

export interface ProviderContext {
  config: {
    provider: Record<
      string,
      {
        apiKey?: string;
        baseURL?: string;
        headers?: Record<string, string>;
        reasoningTag?: string | { opening: string; closing: string };
      }
    >;
  };
  env?: Record<string, string | undefined>;
}

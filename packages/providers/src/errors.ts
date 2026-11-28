export class ModelRegistryError extends Error {
  readonly path: string | undefined;

  constructor(message: string, options: { path?: string; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = "ModelRegistryError";
    this.path = options.path;
  }
}

export class UnknownModelError extends Error {
  readonly ref: string;

  constructor(ref: string) {
    super(
      `Unknown model "${ref}". Add it to ~/.config/sapiens/models.json or use a model id from the bundled registry.`,
    );
    this.name = "UnknownModelError";
    this.ref = ref;
  }
}

export class NoProviderConfiguredError extends Error {
  constructor() {
    super(
      "No provider is configured. Set an API key (ANTHROPIC_API_KEY, OPENAI_API_KEY, or GOOGLE_GENERATIVE_AI_API_KEY) or add a provider entry to your config.",
    );
    this.name = "NoProviderConfiguredError";
  }
}

export class ProviderConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderConfigError";
  }
}

export type ProviderErrorKind =
  | "auth"
  | "rate-limit"
  | "context-overflow"
  | "network"
  | "invalid-request"
  | "unknown";

export interface ProviderErrorInfo {
  kind: ProviderErrorKind;
  message: string;
  retryable: boolean;
  statusCode?: number;
  cause?: unknown;
}

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly retryable: boolean;
  readonly statusCode: number | undefined;

  constructor(info: ProviderErrorInfo) {
    super(info.message, { cause: info.cause });
    this.name = "ProviderError";
    this.kind = info.kind;
    this.retryable = info.retryable;
    this.statusCode = info.statusCode;
  }
}

function readProperty(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  return (value as Record<string, unknown>)[key];
}

function extractStatusCode(error: unknown): number | undefined {
  const candidates = [
    readProperty(error, "statusCode"),
    readProperty(error, "status"),
    readProperty(readProperty(error, "response"), "status"),
    readProperty(readProperty(error, "cause"), "statusCode"),
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "number" && Number.isInteger(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function extractMessage(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === "string") {
    return error;
  }
  const message = readProperty(error, "message");
  return typeof message === "string" ? message : String(error);
}

export function classifyProviderError(error: unknown): ProviderErrorInfo {
  const statusCode = extractStatusCode(error);
  const message = extractMessage(error);

  let kind: ProviderErrorKind = "unknown";
  if (statusCode === 401 || statusCode === 403) {
    kind = "auth";
  } else if (statusCode === 429) {
    kind = "rate-limit";
  } else if (statusCode === 413 || /context (length|window)|too many tokens|token limit/i.test(message)) {
    kind = "context-overflow";
  } else if (/unauthorized|invalid api key|authentication|api key/i.test(message)) {
    kind = "auth";
  } else if (/rate limit|too many requests/i.test(message)) {
    kind = "rate-limit";
  } else if (
    /ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|network|socket hang up|timeout/i.test(
      message,
    )
  ) {
    kind = "network";
  } else if (statusCode === 400 || /bad request|invalid request/i.test(message)) {
    kind = "invalid-request";
  }

  return {
    kind,
    message,
    retryable: kind === "rate-limit" || kind === "network",
    ...(statusCode !== undefined ? { statusCode } : {}),
    cause: error,
  };
}

export function asProviderError(error: unknown): ProviderError {
  if (error instanceof ProviderError) {
    return error;
  }
  return new ProviderError(classifyProviderError(error));
}

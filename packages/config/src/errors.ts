export interface ConfigErrorOptions {
  path?: string;
  cause?: unknown;
}

export class ConfigError extends Error {
  readonly path: string | undefined;

  constructor(message: string, options: ConfigErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = "ConfigError";
    this.path = options.path;
  }
}

import { parseArgs } from "node:util";
import { resolve } from "node:path";

export const CLI_VERSION = "0.1.0";

export const HELP_TEXT = `sapiens — a terminal coding agent

Usage:
  sapiens run "<prompt>" [options]
  sapiens --help
  sapiens --version

Read-only agent options:
  --model <id>        Model id from the registry (for example anthropic/claude-sonnet-4)
  --provider <name>   anthropic | openai | google | openai-compatible
  --cwd <dir>         Working directory for config discovery and tools
  --debug             Print config sources, model info, and usage to stderr
  -h, --help          Show this help
  -v, --version       Print the version

Not in this milestone yet:
  --json (M4), --session/--continue (M3), interactive TUI (M2)
`;

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export interface CliOptions {
  command: "run" | "help" | "version";
  prompt?: string;
  model?: string;
  provider?: string;
  cwd: string;
  debug: boolean;
  yes: boolean;
  noTui: boolean;
  json: boolean;
  session?: string;
  continueSession: boolean;
}

export function parseCliArgs(argv: readonly string[], baseCwd: string = process.cwd()): CliOptions {
  const parsed = (() => {
    try {
      return parseArgs({
        args: [...argv],
        allowPositionals: true,
        strict: true,
        options: {
          help: { type: "boolean", short: "h", default: false },
          version: { type: "boolean", short: "v", default: false },
          model: { type: "string" },
          provider: { type: "string" },
          cwd: { type: "string" },
          debug: { type: "boolean", default: false },
          yes: { type: "boolean", default: false },
          json: { type: "boolean", default: false },
          session: { type: "string" },
          continue: { type: "boolean", default: false },
          "no-tui": { type: "boolean", default: false },
        },
      });
    } catch (error) {
      throw new CliUsageError(error instanceof Error ? error.message : String(error));
    }
  })();

  const values = parsed.values;
  if (values.help === true) {
    return {
      command: "help",
      cwd: resolve(baseCwd),
      debug: false,
      yes: false,
      noTui: false,
      json: false,
      continueSession: false,
    };
  }
  if (values.version === true) {
    return {
      command: "version",
      cwd: resolve(baseCwd),
      debug: false,
      yes: false,
      noTui: false,
      json: false,
      continueSession: false,
    };
  }

  const positionals = parsed.positionals;
  if (positionals.length === 0) {
    return {
      command: "help",
      cwd: resolve(baseCwd),
      debug: false,
      yes: false,
      noTui: false,
      json: false,
      continueSession: false,
    };
  }

  const command = positionals[0];
  if (command !== "run") {
    throw new CliUsageError(`Unknown command "${command}". Use "sapiens run <prompt>".`);
  }

  const prompt = positionals.slice(1).join(" ").trim();
  if (prompt.length === 0) {
    throw new CliUsageError("A prompt is required: sapiens run \"<prompt>\".");
  }

  const options: CliOptions = {
    command: "run",
    prompt,
    cwd: resolve(baseCwd, values.cwd ?? "."),
    debug: values.debug === true,
    yes: values.yes === true,
    noTui: values["no-tui"] === true,
    json: values.json === true,
    continueSession: values.continue === true,
  };
  if (values.model !== undefined) {
    options.model = values.model;
  }
  if (values.provider !== undefined) {
    options.provider = values.provider;
  }
  if (values.session !== undefined) {
    options.session = values.session;
  }
  return options;
}

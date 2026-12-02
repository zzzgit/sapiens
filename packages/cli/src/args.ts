import { parseArgs } from "node:util";
import { resolve } from "node:path";
import pkg from "../package.json" with { type: "json" };

export const CLI_VERSION = pkg.version;

export const HELP_TEXT = `sapiens — a terminal coding agent

Usage:
  sapiens                     Launch the interactive TUI (requires a TTY)
  sapiens tui                 Launch the interactive TUI
  sapiens run "<prompt>"      Run one prompt headlessly
  sapiens --help
  sapiens --version

Options:
  --model <id>        Model id from the registry (for example anthropic/claude-sonnet-4)
  --provider <name>   anthropic | openai | google | openai-compatible
  --cwd <dir>         Working directory for config discovery and tools
  --yes               Auto-approve permission prompts; deny rules still apply
  --session <id>      Resume a saved session by id
  --continue          Resume the most recent session
  --json              Emit NDJSON agent events to stdout (run only)
  --debug             Print config sources, model info, session id, and usage to stderr
  -h, --help          Show this help
  -v, --version       Print the version

The interactive TUI asks before approvals. Headless runs without --yes fail closed.
`;

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export interface CliOptions {
  command: "run" | "tui" | "help" | "version";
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
  const common: CliOptions = {
    command: "tui",
    cwd: resolve(baseCwd, values.cwd ?? "."),
    debug: values.debug === true,
    yes: values.yes === true,
    noTui: values["no-tui"] === true,
    json: values.json === true,
    continueSession: values.continue === true,
  };
  if (values.model !== undefined) {
    common.model = values.model;
  }
  if (values.provider !== undefined) {
    common.provider = values.provider;
  }
  if (values.session !== undefined) {
    common.session = values.session;
  }

  if (positionals.length === 0) {
    if (values["no-tui"] === true) {
      return {
        ...common,
        command: "help",
        cwd: resolve(baseCwd, values.cwd ?? "."),
        noTui: false,
      };
    }
    return common;
  }

  const command = positionals[0];
  if (command === "tui") {
    if (positionals.length > 1) {
      throw new CliUsageError('The tui command takes no prompt. Use "sapiens run <prompt>".');
    }
    if (values["no-tui"] === true) {
      throw new CliUsageError("--no-tui cannot be combined with the tui command.");
    }
    return common;
  }
  if (command !== "run") {
    throw new CliUsageError(`Unknown command "${command}". Use "sapiens run <prompt>".`);
  }

  const prompt = positionals.slice(1).join(" ").trim();
  if (prompt.length === 0) {
    throw new CliUsageError("A prompt is required: sapiens run \"<prompt>\".");
  }

  return {
    ...common,
    command: "run",
    prompt,
    noTui: values["no-tui"] === true,
  };
}

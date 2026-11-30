import {
  loadConfig,
  type ConfigSource,
  type RawConfig,
  type SapiensConfig,
} from "@sapiens/config";
import {
  createLanguageModel,
  loadModelRegistry,
  PROVIDER_NAMES,
  selectModel,
  type ModelInfo,
  type ModelRegistry,
  type ProviderName,
} from "@sapiens/providers";
import { createSandbox, createToolRegistry, describeSandbox, selectTools } from "@sapiens/tools";
import {
  EventBus,
  FileSessionStore,
  PermissionEngine,
  latestSessionId,
  readSessionMessages,
  runAgent,
  type AgentEvents,
  type AgentMessage,
} from "@sapiens/core";
import type { TuiOptions } from "@sapiens/tui";
import { CLI_VERSION, CliUsageError, HELP_TEXT, parseCliArgs, type CliOptions } from "./args";
import { attachJsonRenderer } from "./json";
import { attachPlainRenderer, type RenderStreams } from "./render";
import { InteractiveSession } from "./session";

export interface CliIO extends RenderStreams {
  env: Record<string, string | undefined>;
  cwd: string;
  signal?: AbortSignal;
  stdin?: { isTTY?: boolean };
  chooseModel?: (candidates: readonly ModelInfo[]) => Promise<ModelInfo | undefined>;
  onModelChosen?: (modelId: string) => void;
  launchTui?: (options: TuiOptions) => Promise<void>;
}

class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliError";
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function describeSource(source: ConfigSource): string {
  switch (source.kind) {
    case "defaults":
      return "defaults";
    case "global":
      return `global(${source.path})`;
    case "project":
      return `project(${source.path})`;
    case "env":
      return `env(${source.keys.join(",")})`;
    case "flags":
      return "flags";
  }
}

function pickProviderModel(registry: ModelRegistry, provider: ProviderName): ModelInfo {
  const models = registry.models.filter((model) => model.provider === provider);
  if (models.length === 0) {
    throw new CliError(
      `No models are registered for provider "${provider}". Add one to ~/.config/sapiens/models.json.`,
    );
  }
  return models.find((model) => model.default === true) ?? models[0]!;
}

function validateProvider(provider: string): ProviderName {
  if (!PROVIDER_NAMES.includes(provider as ProviderName)) {
    throw new CliError(
      `Unknown provider "${provider}". Choose one of: ${PROVIDER_NAMES.join(", ")}.`,
    );
  }
  return provider as ProviderName;
}

interface ResolvedModel {
  config: SapiensConfig;
  sources: ConfigSource[];
  modelInfo: ModelInfo;
}

async function resolveModel(options: CliOptions, io: CliIO): Promise<ResolvedModel> {
  const flags: RawConfig = {};
  if (options.model !== undefined) {
    flags.model = options.model;
  }
  const { config, sources } = loadConfig({ cwd: options.cwd, env: io.env, flags });
  const registry = loadModelRegistry({ env: io.env });

  let selection = selectModel(registry, { config, env: io.env });
  if (options.provider !== undefined) {
    const provider = validateProvider(options.provider);
    if (options.model !== undefined) {
      if (selection.kind === "model" && selection.model.provider !== provider) {
        throw new CliError(
          `--model ${selection.model.id} belongs to "${selection.model.provider}", but --provider ${provider} was requested.`,
        );
      }
    } else {
      selection = { kind: "model", model: pickProviderModel(registry, provider) };
    }
  }

  let modelInfo: ModelInfo;
  if (selection.kind === "model") {
    modelInfo = selection.model;
  } else {
    if (io.chooseModel === undefined) {
      throw new CliError(
        `Multiple providers are configured. Pass --provider or --model. Candidates: ${selection.candidates
          .map((model) => model.id)
          .join(", ")}.`,
      );
    }
    const chosen = await io.chooseModel(selection.candidates);
    if (chosen === undefined) {
      throw new CliError("No model selected.");
    }
    modelInfo = chosen;
    io.onModelChosen?.(chosen.id);
  }

  return { config, sources, modelInfo };
}

function resolveSessionId(options: CliOptions, io: CliIO): string | undefined {
  if (options.session !== undefined) {
    return options.session;
  }
  if (options.continueSession) {
    return latestSessionId({ env: io.env });
  }
  return undefined;
}

function createSessionSandbox(config: SapiensConfig, cwd: string) {
  return createSandbox({
    workspace: cwd,
    mode: config.sandbox.mode,
    network: config.sandbox.network,
  });
}

function openSession(options: CliOptions, io: CliIO, modelInfo: ModelInfo): FileSessionStore {
  const id = resolveSessionId(options, io);
  return new FileSessionStore({
    ...(id !== undefined ? { id } : {}),
    env: io.env,
    cwd: options.cwd,
    model: modelInfo.id,
    provider: modelInfo.provider,
    version: CLI_VERSION,
  });
}

function loadHistory(io: CliIO, sessionId: string): AgentMessage[] {
  return readSessionMessages(sessionId, { env: io.env });
}

function logDebug(io: CliIO, sources: readonly ConfigSource[], modelInfo: ModelInfo): void {
  io.stderr.write(`[debug] config: ${sources.map(describeSource).join(" -> ")}\n`);
  io.stderr.write(
    `[debug] model: ${modelInfo.id} (${modelInfo.provider}, ${modelInfo.contextWindow} tokens)\n`,
  );
}

async function executeRun(options: CliOptions, io: CliIO): Promise<number> {
  const prompt = options.prompt;
  if (prompt === undefined) {
    throw new CliUsageError('A prompt is required: sapiens run "<prompt>".');
  }

  const { config, sources, modelInfo } = await resolveModel(options, io);
  if (options.debug === true) {
    logDebug(io, sources, modelInfo);
  }

  const model = createLanguageModel(modelInfo, { config, env: io.env });
  const tools = createToolRegistry(selectTools(config.tools));
  const sandbox = createSessionSandbox(config, options.cwd);
  const session = openSession(options, io, modelInfo);
  const history = loadHistory(io, session.id);
  const permissions = new PermissionEngine({
    rules: config.permissions,
    cwd: options.cwd,
    autoApprove: options.yes,
    onAudit: (audit) => session.appendAudit(audit),
  });
  const events = new EventBus<AgentEvents>();
  const jsonRenderer =
    options.json === true ? attachJsonRenderer(events, io.stdout) : undefined;
  const renderer =
    jsonRenderer === undefined
      ? attachPlainRenderer(events, io, {
          debug: options.debug,
          ...(modelInfo.pricing !== undefined ? { pricing: modelInfo.pricing } : {}),
        })
      : undefined;

  const user: AgentMessage = { role: "user", content: prompt };
  session.appendMessage(user);

  const result = await runAgent({
    messages: [...history, user],
    model,
    modelInfo,
    config,
    tools,
    cwd: options.cwd,
    signal: io.signal,
    events,
    permissions,
    sandbox,
  });

  if (result.context !== undefined) {
    session.appendContext(result.context);
  } else if (result.messages !== undefined && result.messages.length > 0) {
    session.appendMessages(result.messages);
  } else if (result.text.length > 0) {
    session.appendMessage({ role: "assistant", content: result.text });
  }
  session.appendTurn({
    stopReason: result.stopReason,
    steps: result.steps,
    usage: result.usage,
  });

  renderer?.finish(result);
  jsonRenderer?.close();
  if (options.debug === true) {
    io.stderr.write(`[debug] sandbox: ${describeSandbox(sandbox)}\n`);
    io.stderr.write(`[debug] session: ${session.id} (${session.filePath})\n`);
    io.stderr.write(
      `[debug] usage: ${result.usage.inputTokens} in / ${result.usage.outputTokens} out / ${result.usage.totalTokens} total\n`,
    );
  }

  return result.stopReason === "model" ? 0 : 1;
}

async function defaultLaunchTui(options: TuiOptions): Promise<void> {
  const { runTui } = await import("@sapiens/tui");
  await runTui(options);
}

async function executeTui(options: CliOptions, io: CliIO): Promise<number> {
  if (options.json === true) {
    throw new CliError("--json is only available with sapiens run.");
  }
  if (io.stdin?.isTTY !== true && io.launchTui === undefined) {
    throw new CliError(
      'The interactive TUI requires a TTY. Use sapiens run "<prompt>" for headless mode.',
    );
  }

  const { config, sources, modelInfo } = await resolveModel(options, io);
  if (options.debug === true) {
    logDebug(io, sources, modelInfo);
  }

  const sessionId = resolveSessionId(options, io);
  const history = sessionId !== undefined ? loadHistory(io, sessionId) : [];
  const sandbox = createSessionSandbox(config, options.cwd);
  if (options.debug === true) {
    io.stderr.write(`[debug] sandbox: ${describeSandbox(sandbox)}\n`);
  }
  const session = new InteractiveSession({
    config,
    modelInfo,
    cwd: options.cwd,
    env: io.env,
    version: CLI_VERSION,
    ...(sessionId !== undefined ? { sessionId } : {}),
    messages: history,
    sandbox,
  });
  const launch = io.launchTui ?? defaultLaunchTui;
  try {
    await launch({ controller: session, version: CLI_VERSION, env: io.env });
  } finally {
    await session.shutdown();
  }
  return 0;
}

export async function runCli(argv: readonly string[], io: CliIO): Promise<number> {
  let options: CliOptions;
  try {
    options = parseCliArgs(argv, io.cwd);
  } catch (error) {
    io.stderr.write(`sapiens: ${errorMessage(error)}\n\n${HELP_TEXT}`);
    return 1;
  }

  if (options.command === "help") {
    io.stdout.write(HELP_TEXT);
    return 0;
  }
  if (options.command === "version") {
    io.stdout.write(`sapiens ${CLI_VERSION}\n`);
    return 0;
  }

  try {
    if (options.command === "tui") {
      return await executeTui(options, io);
    }
    return await executeRun(options, io);
  } catch (error) {
    io.stderr.write(`sapiens: ${errorMessage(error)}\n`);
    return 1;
  }
}

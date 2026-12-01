import type { ModelPricing } from "@sapiens/providers";
import {
  formatUsageMeter,
  type AgentResult,
  type EventBus,
  type AgentEvents,
} from "@sapiens/core";

export interface RenderStreams {
  stdout: { write(chunk: string): unknown; isTTY?: boolean };
  stderr: { write(chunk: string): unknown; isTTY?: boolean };
}

export interface PlainRenderer {
  finish(result: AgentResult): void;
}

function summarizeInput(input: unknown): string {
  const text = JSON.stringify(input);
  if (text === undefined) {
    return "";
  }
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function ensureNewline(stream: RenderStreams["stderr"], atLineStart: boolean): void {
  if (!atLineStart) {
    stream.write("\n");
  }
}

export function attachPlainRenderer(
  events: EventBus<AgentEvents>,
  streams: RenderStreams,
  options: { debug?: boolean; pricing?: ModelPricing } = {},
): PlainRenderer {
  let atLineStart = true;
  let sawText = false;

  events.on("text.delta", ({ text }) => {
    streams.stderr.write(text);
    sawText = true;
    atLineStart = text.endsWith("\n");
  });

  events.on("reasoning.delta", ({ text }) => {
    if (options.debug === true) {
      ensureNewline(streams.stderr, atLineStart);
      streams.stderr.write(`[reasoning] ${text.trimEnd()}\n`);
      atLineStart = true;
    }
  });

  events.on("tool.start", ({ name, input }) => {
    ensureNewline(streams.stderr, atLineStart);
    streams.stderr.write(`[tool] ${name} ${summarizeInput(input)}\n`);
    atLineStart = true;
  });

  events.on("tool.end", ({ name, durationMs, isError }) => {
    streams.stderr.write(`[tool] ${name} ${isError ? "failed" : "ok"} ${durationMs}ms\n`);
    atLineStart = true;
  });

  events.on("permission.request", ({ tool, action, resources }) => {
    ensureNewline(streams.stderr, atLineStart);
    streams.stderr.write(`[permission] ${tool} ${action} ${resources.join(" ")}\n`);
    atLineStart = true;
  });

  events.on("permission.result", ({ tool, action, resources, approval, approved }) => {
    ensureNewline(streams.stderr, atLineStart);
    streams.stderr.write(
      `[permission] ${tool} ${action} ${approved ? "allowed" : "denied"} (${approval}) ${resources.join(" ")}\n`,
    );
    atLineStart = true;
  });

  events.on("error", ({ message }) => {
    ensureNewline(streams.stderr, atLineStart);
    streams.stderr.write(`error: ${message}\n`);
    atLineStart = true;
  });

  events.on("compaction", (event) => {
    ensureNewline(streams.stderr, atLineStart);
    if (event.error !== undefined) {
      streams.stderr.write(`[context] compaction failed: ${event.error}\n`);
    } else if (event.compacted) {
      streams.stderr.write(
        `[context] compacted ${event.summarizedMessages} earlier messages (${event.beforeTokens} → ${event.afterTokens} tokens)\n`,
      );
    } else if (event.prunedToolResults > 0) {
      streams.stderr.write(`[context] pruned ${event.prunedToolResults} large tool outputs\n`);
    }
    atLineStart = true;
  });

  return {
    finish(result) {
      ensureNewline(streams.stderr, atLineStart);
      if (result.usage.totalTokens > 0) {
        streams.stderr.write(`[usage] ${formatUsageMeter(result.usage, options.pricing)}\n`);
        atLineStart = true;
      }
      if (result.stopReason === "step-limit") {
        streams.stderr.write(
          `[stopped after ${result.steps} steps at the step limit; rerun to continue]\n`,
        );
      } else if (result.stopReason === "doom-loop") {
        streams.stderr.write("[stopped: repeated tool call detected]\n");
      } else if (result.stopReason === "aborted") {
        streams.stderr.write("[aborted]\n");
      }

      const streamedToTerminal = sawText && streams.stdout.isTTY === true;
      if (!streamedToTerminal && result.text.length > 0) {
        streams.stdout.write(result.text.endsWith("\n") ? result.text : `${result.text}\n`);
      }
    },
  };
}

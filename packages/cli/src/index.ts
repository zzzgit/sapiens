#!/usr/bin/env bun
import { createInterface } from "node:readline/promises";
import { persistModelChoice } from "@sapiens/config";
import type { ModelInfo } from "@sapiens/providers";
import { runCli, type CliIO } from "./main";

export { parseCliArgs, type CliOptions } from "./args";
export { runCli, type CliIO } from "./main";

async function chooseModel(candidates: readonly ModelInfo[]): Promise<ModelInfo | undefined> {
  const readline = createInterface({ input: process.stdin, output: process.stderr });
  try {
    process.stderr.write("Multiple providers are configured. Choose a model:\n");
    candidates.forEach((candidate, index) => {
      process.stderr.write(`  ${index + 1}. ${candidate.id}\n`);
    });
    const answer = await readline.question(`Model [1-${candidates.length}]: `);
    const index = Number(answer.trim()) - 1;
    if (Number.isInteger(index) && index >= 0 && index < candidates.length) {
      return candidates[index];
    }
    return undefined;
  } finally {
    readline.close();
  }
}

function createIo(signal: AbortSignal): CliIO {
  return {
    stdout: process.stdout,
    stderr: process.stderr,
    stdin: process.stdin,
    env: process.env,
    cwd: process.cwd(),
    signal,
    chooseModel: process.stdin.isTTY ? chooseModel : undefined,
    onModelChosen: (modelId) => {
      try {
        persistModelChoice(modelId, { env: process.env });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        process.stderr.write(`sapiens: warning: could not save the model choice: ${message}\n`);
      }
    },
  };
}

if (import.meta.main) {
  const controller = new AbortController();
  let interrupts = 0;
  const onSigint = (): void => {
    interrupts += 1;
    if (interrupts > 1) {
      process.exit(130);
    }
    controller.abort();
  };

  process.on("SIGINT", onSigint);
  try {
    process.exitCode = await runCli(process.argv.slice(2), createIo(controller.signal));
  } finally {
    process.off("SIGINT", onSigint);
  }
}

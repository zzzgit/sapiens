import { spawnSync } from "node:child_process";
import type { CliRenderer } from "@opentui/core";

export type ClipboardStatus = "terminal" | "host" | "failed";

export interface ClipboardRenderer {
  copyToClipboardOSC52(text: string): boolean;
  isOsc52Supported(): boolean;
}

export interface Clipboard {
  readonly feedback: boolean;
  write(text: string): ClipboardStatus;
}

export interface ClipboardOptions {
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  writePbcopy?: (text: string) => boolean;
}

export function isHerdr(env: Record<string, string | undefined>): boolean {
  return env.HERDR_ENV !== undefined;
}

function pbcopy(text: string): boolean {
  try {
    return spawnSync("pbcopy", { input: text }).status === 0;
  } catch {
    return false;
  }
}

export function createClipboard(
  renderer: ClipboardRenderer | CliRenderer,
  options: ClipboardOptions = {},
): Clipboard {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const writePbcopy = options.writePbcopy ?? pbcopy;
  const herdr = isHerdr(env);

  return {
    feedback: !herdr,
    write(text: string): ClipboardStatus {
      if (text.length === 0) {
        return "failed";
      }
      if (herdr) {
        return renderer.copyToClipboardOSC52(text) ? "terminal" : "failed";
      }
      if (renderer.isOsc52Supported() && renderer.copyToClipboardOSC52(text)) {
        return "terminal";
      }
      if (platform === "darwin" && writePbcopy(text)) {
        return "host";
      }
      return "failed";
    },
  };
}

import { spawnSync } from "node:child_process";
import { createHostClipboard, type CliRenderer, type HostClipboardService } from "@opentui/core";
import type { TuiImageAttachment } from "./types";

export type ClipboardStatus = "terminal" | "host" | "failed";

export interface ClipboardRenderer {
  copyToClipboardOSC52(text: string): boolean;
  isOsc52Supported(): boolean;
}

export type ClipboardRead =
  | { kind: "image"; image: TuiImageAttachment }
  | { kind: "text"; text: string };

export interface Clipboard {
  readonly feedback: boolean;
  write(text: string): ClipboardStatus;
  /** Reads an image (preferred) or text from the host clipboard. */
  read(): Promise<ClipboardRead | undefined>;
}

export interface ClipboardOptions {
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  writePbcopy?: (text: string) => boolean;
  readClipboard?: () => Promise<ClipboardRead | undefined>;
}

const IMAGE_TYPES: readonly [string, ...string[]] = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];
const MAX_CLIPBOARD_BYTES = 25_000_000;

let hostClipboard: HostClipboardService | undefined;

async function readHostClipboard(): Promise<ClipboardRead | undefined> {
  try {
    hostClipboard ??= createHostClipboard({ maxReadBytes: MAX_CLIPBOARD_BYTES });
    const image = await hostClipboard.read({ preferredTypes: IMAGE_TYPES });
    if (image.status === "read") {
      const { mimeType, bytes } = image.representation;
      if (mimeType.startsWith("image/")) {
        return {
          kind: "image",
          image: {
            mimeType,
            data: Buffer.from(bytes).toString("base64"),
            bytes: bytes.byteLength,
          },
        };
      }
    }
    const text = await hostClipboard.read({ preferredTypes: ["text/plain"] });
    if (text.status === "read") {
      return { kind: "text", text: new TextDecoder().decode(text.representation.bytes) };
    }
    return undefined;
  } catch {
    return undefined;
  }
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
  const readClipboard = options.readClipboard ?? readHostClipboard;
  const herdr = isHerdr(env);

  return {
    feedback: !herdr,
    read: readClipboard,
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

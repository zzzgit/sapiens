import { homedir } from "node:os";
import { basename, resolve, sep } from "node:path";

export function resolveToolPath(cwd: string, inputPath: string): string {
  if (inputPath === "~") {
    return homedir();
  }
  if (inputPath.startsWith(`~${sep}`) || inputPath.startsWith("~/")) {
    return resolve(homedir(), inputPath.slice(2));
  }
  return resolve(cwd, inputPath);
}

export function isSensitivePath(absolutePath: string): boolean {
  const lowerBase = basename(absolutePath).toLowerCase();
  if (lowerBase === ".env" || lowerBase.startsWith(".env.")) {
    return true;
  }
  if (lowerBase.endsWith(".pem")) {
    return true;
  }
  if (lowerBase.startsWith("id_")) {
    return true;
  }
  if (lowerBase === ".npmrc" || lowerBase === ".netrc") {
    return true;
  }

  const segments = absolutePath.toLowerCase().split(sep).filter(Boolean);
  if (segments.includes(".ssh")) {
    return true;
  }
  for (let index = 0; index < segments.length - 1; index += 1) {
    if (segments[index] === ".aws" && segments[index + 1] === "credentials") {
      return true;
    }
  }
  return false;
}

export function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new Error("Operation aborted");
  }
}

export function relativeDisplayPath(cwd: string, filePath: string): string {
  if (!filePath.startsWith(cwd)) {
    return filePath;
  }
  const relative = filePath.slice(cwd.length).replace(/^[/\\]/, "");
  return relative.length > 0 ? relative : ".";
}

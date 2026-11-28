export const COMMON_IGNORED_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "out",
  "coverage",
  ".cache",
  ".next",
]);

export const VCS_METADATA_DIRECTORIES = new Set([".git"]);

function hasDirectorySegment(relativePath: string, directories: ReadonlySet<string>): boolean {
  return relativePath
    .split(/[/\\]/)
    .some((segment) => directories.has(segment));
}

export function isCommonIgnored(relativePath: string): boolean {
  return hasDirectorySegment(relativePath, COMMON_IGNORED_DIRECTORIES);
}

export function isVcsMetadata(relativePath: string): boolean {
  return hasDirectorySegment(relativePath, VCS_METADATA_DIRECTORIES);
}

export async function listGitVisibleFiles(
  dir: string,
  signal?: AbortSignal,
  includeIgnored = false,
): Promise<string[] | null> {
  if (Bun.which("git") === null) {
    return null;
  }

  const cmd = ["git", "ls-files", "-z", "--cached", "--others"];
  if (!includeIgnored) {
    cmd.push("--exclude-standard");
  }

  let child: Bun.Subprocess<"ignore", "pipe", "pipe">;
  try {
    child = Bun.spawn({
      cmd,
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
      signal,
    });
  } catch {
    return null;
  }

  const [stdout, , exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  if (exitCode !== 0) {
    return null;
  }

  return stdout.split("\0").filter((entry) => entry.length > 0);
}

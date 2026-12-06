# Read Before Write

This document records how upstream opencode enforces "read a file before
overwriting it" and how Sapiens compares. It is a design note only: Sapiens does
**not** implement this behavior yet.

- Sapiens: `packages/tools/src/read.ts`, `write.ts`, `edit.ts`
- opencode (historical): `packages/opencode/src/file/time.ts`
- opencode (current): `packages/core/src/file-write.ts`

## 1. Summary

Sapiens has no read-before-write guard. `write` overwrites any path, and `edit`
only checks that `oldString` occurs the expected number of times. The
`You must read file ... before overwriting it` error from the screenshot comes
from an older opencode (or a fork of it), not from this repository.

Older opencode implemented the guard with an in-memory, per-session registry
called `FileTime`. It recorded a timestamp when the Read tool touched a file and
verified that timestamp before `write`/`edit` modified it.

## 2. The mechanism (opencode v0.x through v1.4.x)

```ts
// packages/opencode/src/file/time.ts
export namespace FileTime {
  export const state = App.state("tool.filetimes", () => {
    const read: { [sessionID: string]: { [path: string]: Date | undefined } } = {}
    return { read }
  })

  export function read(sessionID: string, file: string) {
    const { read } = state()
    read[sessionID] = read[sessionID] || {}
    read[sessionID][file] = new Date()
  }

  export function get(sessionID: string, file: string) {
    return state().read[sessionID]?.[file]
  }

  export async function assert(sessionID: string, filepath: string) {
    const time = get(sessionID, filepath)
    if (!time) throw new Error(`You must read the file ${filepath} before overwriting it. Use the Read tool first`)
    const stats = await Bun.file(filepath).stat()
    if (stats.mtime.getTime() > time.getTime()) {
      throw new Error(
        `File ${filepath} has been modified since it was last read.\n` +
          `Last modification: ${stats.mtime.toISOString()}\n` +
          `Last read: ${time.toISOString()}\n\n` +
          `Please read the file again before modifying it.`,
      )
    }
  }
}
```

The registry is keyed by `sessionID`, then by absolute file path, and stores the
wall-clock `Date` of the last successful read.

## 3. Lifecycle

1. `read` succeeds and calls `FileTime.read(sessionID, filepath)`.
2. `write` calls `await FileTime.assert(...)` **only when the file already
   exists**, so creating a new file is never blocked.
3. `edit` calls `await FileTime.assert(...)` before the real replacement branch
   (the `oldString === ""` branch skips it).
4. After a successful `write` or `edit`, the tool calls `FileTime.read(...)`
   again, so later edits in the same session do not require another read.
5. If the file's `mtime` is newer than the recorded read time, `assert` also
   fails with "modified since it was last read", catching external edits.

## 4. What it does and does not guarantee

It is an advisory guardrail, not an airtight lock:

- It is per-process and per-session. A different session, process, or machine
  has a separate map.
- It cannot see changes made by `bash`, `mv`, or tools that do not call
  `FileTime.read`.
- Detection of external changes depends on `mtime` resolution and the local
  clock, so it can miss edits that land within the same timestamp tick or when
  the clock moves backward.
- It does not prevent concurrent writes by itself; it only ensures the model
  observed the file first.

## 5. Current opencode

The check was removed during the v1.x series: `file/time.ts` is present through
v1.4.2 and absent by v1.10.0, and the current `dev` branch has no such module.
`WriteTool` now delegates to `FileWrite.write`, which resolves the target,
requests `edit` permission with a diff preview, and writes directly
(`packages/core/src/file-write.ts`). Safety comes from the permission prompt and
diff preview rather than from read tracking.

## 6. Sapiens today

| Tool | Current behavior | Read check |
| --- | --- | --- |
| `read` | Reads and pages a file (`read.ts:40-76`) | Records nothing |
| `write` | Lock, `mkdir`, `writeFile` (`write.ts:28-40`) | None |
| `edit` | Reads the file, counts `oldString`, writes (`edit.ts:42-73`) | None |

Because nothing records reads, the screenshot's error cannot be reproduced in
Sapiens as written.

## 7. If we port it later (not implemented)

A minimal design that fits the existing Sapiens tools:

1. Add session-scoped state, e.g. `packages/tools/src/file-time.ts`, mapping
   `sessionID -> absolute path -> last read marker`. The marker can be a
   timestamp (like opencode) or a content hash.
2. Have `readTool.execute` record the path on success.
3. Have `writeTool.execute` call `assert` only when the target exists, and
   `editTool.execute` call it unconditionally, before writing.
4. Refresh the marker after a successful write/edit.
5. Return the same two error cases: never read, and changed since last read.

Open questions before implementing:

- Where session state should live in Sapiens (tool context vs a shared module).
- Whether to use `mtime` (cheap, matches opencode) or a content hash (robust to
  clock/resolution issues, costs an extra read).
- Whether `bash` writes should invalidate recorded paths.
- How to surface the error so the model reliably retries with `read`.

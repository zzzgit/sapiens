# Edit Tool

This document compares the Sapiens `edit` tool with the upstream opencode
implementation. Sapiens' version is a deliberately minimal port; the tool
contract (name, arguments, intent) is the same, but the behavior under the hood
is much simpler.

- Sapiens: `packages/tools/src/edit.ts`
- opencode: `packages/core/src/tool/plugin/edit.ts`

## 1. Summary

Both tools replace exact text in an existing file and support `replaceAll`. The
differences are in matching, line endings, error handling, and the write
pipeline.

| Area | Sapiens | opencode |
| --- | --- | --- |
| Matching | Exact `indexOf` only | Exact, then Unicode-normalized, then per-line trailing-whitespace match |
| Line endings | Raw string replace | LF "view" matching, offsets mapped back, per-region endings preserved |
| Not found | Plain error string | Typed `ToolFailure` plus nearest-line / already-applied hint |
| Multiple matches | Error when `replaceAll` is false | Same, with a different message |
| Identity guard | None | Rejects `oldString === newString` and empty `oldString` |
| Binary detection | Null-byte check | `readEditableText` rejects invalid UTF-8 / wrong kind |
| Diff preview | None | `fileDiff` preview passed into authorization |
| Permissions | Single `needsPermission` flag | `external_directory` then `edit` layers |
| Write path | Direct `writeFile` | `FileWrite.commit` with formatting hooks |
| Concurrency | Per-path async mutex | Per-path `FileMutation` lock |
| Return value | Human-readable string | `{ output, metadata }` with file diffs |

## 2. Matching

Sapiens performs one exact substring search and counts occurrences
(`edit.ts:23-31`). If `oldString` is absent it returns an error; if it appears
more than once and `replaceAll` is false it asks the caller for more context
(`edit.ts:53-59`).

opencode tries progressively looser tiers:

1. Exact match on the LF view.
2. Match after normalizing typographic quotes, dashes, and spaces.
3. Line-by-line match that ignores trailing whitespace.

Only when all tiers miss does the edit fail, and the failure includes a hint
(either "newString is already in the file, so this edit may already be applied"
or the numbered lines closest to `oldString`).

## 3. Line endings

Sapiens edits the raw file text and writes it back unchanged elsewhere
(`edit.ts:47-67`). CRLF files are not specially handled; a `\r` mismatch
prevents a match.

opencode matches against the LF view the Read tool shows the model, maps match
offsets back into the source, and re-applies each region's original line
endings. It also supports a deliberate "endings-only" edit where `oldString` and
`newString` differ only in `\r`.

## 4. Guards and errors

Sapiens only checks for binary content via a null byte (`edit.ts:48`). It does
not reject `oldString === newString`, so a no-op edit silently rewrites the
file.

opencode rejects identical and empty `oldString`, reports "file not found" and
"path is a directory" distinctly, and detects edits that leave the file
unchanged (including line-ending no-ops).

## 5. Write pipeline

Sapiens authorizes once (`needsPermission: true`), then writes directly with
`writeFile` (`edit.ts:68-69`). Reads and writes are wrapped in a per-path async
mutex (`file-lock.ts`) shared with the `write` tool, so concurrent edits and
writes to the same file are serialized instead of clobbering each other.

opencode:

- builds a `fileDiff` preview and passes it to `fileWrite.authorize`,
- runs `external_directory` approval before `edit` approval for external paths,
- commits through `FileWrite` (which can format the result),
- serializes concurrent edits with a per-path `FileMutation` lock.

Its implementation also carries TODO seams for watcher/file-edit events,
snapshots/undo, and LSP diagnostics that Sapiens does not model.

## 6. Performance

Both tools perform a full read followed by a full-file overwrite, so the actual
disk write is effectively equivalent. The performance gap is in the surrounding
pipeline, where opencode does more work per edit:

| Cost | Sapiens | opencode |
| --- | --- | --- |
| Read | One `readFile` | `readEditableText` |
| Match prep | One null-byte scan + `indexOf` | LF view copy, `\r\n` offset array, regex normalization tiers |
| Diff | None | `fileDiff` computed before write |
| Write | Direct `writeFile` | `FileWrite.commit` (may spawn a formatter) |
| Post-write | None | Re-read to build metadata when no formatter ran |
| Concurrency | Per-path async mutex | Per-path `FileMutation` lock |

Concrete costs in opencode that Sapiens avoids:

- **Diff preview**: `fileDiff` is computed for the permission prompt, adding CPU
  proportional to the file and diff size.
- **Normalization copies**: `matchView` builds an LF copy, a `\r\n` offset list,
  and (on fallback tiers) full-string regex normalizations of the source.
- **Formatter spawn**: `FileWrite.commit` may run an external formatter, which
  can add significant wall-clock latency.
- **Extra read**: when no formatter ran, the file is read again after commit to
  build metadata, doubling read I/O for that edit.

For a large file, the dominant avoidable cost is the combination of the diff
computation and the post-commit re-read. Sapiens is faster in raw throughput
because it skips all of this; opencode trades throughput for CRLF correctness,
diff previews, formatting, and concurrency safety.

## 7. Follow-ups

Porting any of the following would close most of the gap, in rough priority:

1. CRLF/LF-aware matching and preservation.
2. `oldString === newString` and empty-string guards.
3. Not-found miss hints.
4. Diff preview in the permission prompt.

# Repository notes

## Commands

- `bun test` for the full suite; `bun run typecheck` for types.
- A running `sapiens` TUI does not hot-reload TUI source changes: restart the process after editing `packages/tui/src` before judging UI behavior in a real terminal.
- Test a commit in isolation with `git worktree add --detach /tmp/wt-<sha> <sha>` and `bun install --frozen-lockfile` inside it (fast, resolves from the global cache). Never symlink `packages/*/node_modules` into that worktree: the workspace links inside (`@sapiens/tools` → `../../../tools`) resolve against the real directory, so `bun test`/`tsc` silently run against the main checkout's source instead of the worktree's.

## History rewriting

- Anchor every replay on explicit SHAs, never branch names: an aborted `git rebase --onto … <branch>` can leave the branch ref moved.
- Fold a later commit into an earlier one: `cherry-pick -n` it onto the target, `commit --amend`, then `git rebase --onto <new-target> <old-parent> <next>` and replay the rest from the folded commit's *original* SHA. Replaying from the folded commit itself lets it re-apply against shifted context and silently duplicate its appended lines with no conflict. Check the replayed tip's tree equals the folded commit's old tree, then that the final `HEAD^{tree}` equals the pre-rewrite tree.
- Squashing two *adjacent* commits needs no cherry-pick: the child's tree is already the union, so `git reset --soft <grandparent>` in a worktree at the child, `git commit -F <combined message>`, then replay the rest — same trees, no conflict surface.
- To split a buried commit: `git branch backup/pre-split`, branch at its parent, build the pieces there (cherry-pick only the separable files/hunks by hand), then `git rebase --onto <split-tip> <original-sha> main`. Verify the split tip's tree already equals the original commit's tree, and `HEAD^{tree}` matches `backup/pre-split^{tree}` afterwards; every replayed commit then keeps the same tree and only the hashes move.
- Verify per-commit trees, not just the tip: `git rev-list --reverse <parent>..<tip>` on both chains, compare `git rev-parse <sha>^{tree}`. If the rewrite adds a commit and removes none, align `old[i]` with `new[i+1]` or every compare reports a mismatch. `git commit-tree <tree> -p <parent>` builds a tree-only piece with a chosen `GIT_AUTHOR_DATE` and message (`-F`) without touching the index.

## Replay traps

- `git rebase --continue` after a conflict opens `$EDITOR`; with no TTY `hx` panics ("reader source not set") and the commit is lost. Use `GIT_EDITOR=true git rebase --continue`, or `git commit -C <original-sha>` on the staged state and continue.
- A commit whose tests are *appended at end of file* is the main conflict hazard: cherry-picking it across an intervening commit pulls that commit's appended lines onto the "theirs" side, so "take theirs" silently imports unrelated tests. Resolve to the target's file plus only the picked commit's own hunk — extract it with `git diff <picked>^ <picked>` (or `git diff <intervening> <picked>`), never `git diff <target> <picked>`, which spans the intervening commits.
- When the result should reproduce a later commit's tree (a swapped or folded pair), resolve conflicts to `git show <that-commit>:<path>`; then `git diff <that-commit> --stat` must be empty — that is the seam check.
- A fold can be ordering-inverted even when it applies textually: if it deletes a file a later commit creates, the delete hunk has nothing to delete at the target. Check `git log --diff-filter=A -- <path>` first.
- Hunks guarded on symbols added in between cannot be folded at all — a `clear()` call inside a function an intermediate commit introduces, or edits to a signature that commit introduces (which `cherry-pick` turns into a wholesale insertion of the new function). Resolve them out of the folded patch, then re-add them as edits while replaying the commit that introduces the symbol. Skipping this still typechecks and passes tests; it only surfaces as a final-tree mismatch.
- A fold's CHANGELOG hunk can be structurally impossible at the target (a `## Unreleased` heading that only an intermediate commit adds). Drop it at the target, insert it at the last commit before the candidate that touches CHANGELOG, `--amend`; later changelog commits then already match context and the tip's tree equals the candidate's.
- When a feature's tests need a harness that a later commit introduces, add a minimal version of that harness at the fold target so the tests land in their final text; the commit introducing the real harness upgrades it. Otherwise the remainder rewrites tests the fold just added, and each replayed layout commit has to re-bump assertions those tests pin.
- Intermediate commits must compile and pass their own tests, but need not be green overall: relax assertions that depend on a later piece to the intermediate layout, and let that piece restore them. Compare failure *sets* before and after rather than expecting zero failures.

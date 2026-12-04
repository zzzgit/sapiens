# Repository notes

- `bun test` for the full suite; `bun run typecheck` for types.
- A running `sapiens` TUI does not hot-reload TUI source changes. Restart the process after editing `packages/tui/src` before judging UI behavior in a real terminal.
- To fold a later commit into an earlier one: `cherry-pick -n` it onto the target and `commit --amend`, replay the commits between the two with `git rebase --onto <new-target> <old-parent> <next>`, then replay the rest from the folded commit's *original* SHA. Check the replayed tip's tree matches the folded commit's old tree before replaying the remainder, and the final `HEAD^{tree}` matches the pre-rewrite tree.

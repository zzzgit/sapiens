import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  type Accessor,
  type JSX,
} from "solid-js";
import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { formatRelativeTime } from "./format";
import type { Theme } from "./theme";
import type { TuiSessionSummary } from "./types";

/** OpenCode's "large" dialog width, with room for both side insets. */
const MIN_PANEL_WIDTH = 60;
const MAX_PANEL_WIDTH = 88;
const MAX_VISIBLE = 14;

export interface SessionPickerProps {
  sessions: readonly TuiSessionSummary[];
  currentId?: string;
  theme: Theme;
  onSelect: (id: string) => void;
  onClose: () => void;
  onDelete?: (id: string) => void;
  onRename?: (id: string, title: string) => void;
}

/**
 * The name to show for a session. opencode labels an untitled session after the
 * project root it ran in and its creation time, so two sessions that never
 * earned a title (a rewound fork, an aborted first turn) stay distinguishable
 * instead of collapsing into one "Untitled session" row.
 */
function sessionTitle(session: TuiSessionSummary): string {
  if (session.title !== undefined && session.title.length > 0) {
    return session.title;
  }
  const root = session.cwd.split("/").filter((segment) => segment.length > 0).at(-1);
  const created = Date.parse(session.createdAt);
  const clock = Number.isNaN(created)
    ? undefined
    : new Date(created).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return [root ?? "session", clock].filter((part) => part !== undefined).join(" · ");
}

function matchesQuery(session: TuiSessionSummary, query: string): boolean {
  if (query.length === 0) {
    return true;
  }
  const haystack = `${sessionTitle(session)} ${session.id}`.toLowerCase();
  return haystack.includes(query);
}

/** A searchable session list, overlaying the transcript like opencode's picker. */
export function SessionPicker(props: SessionPickerProps): JSX.Element {
  const theme = props.theme;
  const dimensions = useTerminalDimensions();
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal(0);
  const [renaming, setRenaming] = createSignal<{ id: string; value: string }>();
  const [pendingDelete, setPendingDelete] = createSignal<string>();
  const [now] = createSignal(Date.now());

  const results = createMemo(() => {
    const needle = query().trim().toLowerCase();
    return props.sessions.filter((session) => matchesQuery(session, needle));
  });
  const visibleRows = createMemo(() =>
    Math.max(1, Math.min(MAX_VISIBLE, Math.floor(dimensions().height / 2) - 6)),
  );
  const start = createMemo(() => {
    const index = selected();
    const limit = visibleRows();
    return index < limit ? 0 : index - limit + 1;
  });
  const visible = createMemo(() => results().slice(start(), start() + visibleRows()));
  // Keep the dialog from shrinking as the query filters rows out.
  const reservedRows = createMemo(() => Math.max(1, Math.min(props.sessions.length, visibleRows())));
  const panelWidth = createMemo(() =>
    Math.min(
      MAX_PANEL_WIDTH,
      Math.max(MIN_PANEL_WIDTH, dimensions().width - 4),
      Math.max(1, dimensions().width - 2),
    ),
  );
  // Below this width the full shortcut line no longer fits in the panel.
  const compactFooter = createMemo(() => dimensions().width < 68);

  // Deleting a row (or filtering it out) can leave the cursor past the end.
  createEffect(() => {
    const total = results().length;
    if (total === 0) {
      if (selected() !== 0) {
        setSelected(0);
      }
      return;
    }
    if (selected() >= total) {
      setSelected(total - 1);
    }
  });

  const move = (delta: number): void => {
    const total = results().length;
    if (total === 0) {
      return;
    }
    setPendingDelete(undefined);
    setSelected((index) => (index + delta + total) % total);
  };

  const resetQuery = (next: string): void => {
    setPendingDelete(undefined);
    setQuery(next);
    setSelected(0);
  };

  const chooseCurrent = (): void => {
    const session = results()[selected()];
    if (session !== undefined) {
      props.onSelect(session.id);
    }
  };

  const startRename = (): void => {
    const session = results()[selected()];
    if (session === undefined || props.onRename === undefined) {
      return;
    }
    setPendingDelete(undefined);
    setRenaming({ id: session.id, value: session.title ?? "" });
  };

  const commitRename = (): void => {
    const draft = renaming();
    if (draft === undefined || props.onRename === undefined) {
      return;
    }
    const title = draft.value.trim();
    if (title.length > 0) {
      props.onRename(draft.id, title);
    }
    setRenaming(undefined);
  };

  const confirmDelete = (): void => {
    const id = pendingDelete();
    if (id === undefined || props.onDelete === undefined) {
      return;
    }
    setPendingDelete(undefined);
    props.onDelete(id);
  };

  const requestDelete = (): void => {
    const session = results()[selected()];
    if (session === undefined || props.onDelete === undefined) {
      return;
    }
    if (pendingDelete() === session.id) {
      confirmDelete();
      return;
    }
    setRenaming(undefined);
    setPendingDelete(session.id);
  };

  // Ctrl-D is the documented chord, but some terminals intercept it. Ctrl-X is
  // an equivalent alias so deletion never becomes unreachable.
  const isDeleteChord = (key: { ctrl: boolean; name: string }): boolean =>
    key.ctrl && (key.name === "d" || key.name === "x" || key.name === "eot");

  useKeyboard((key) => {
    if (key.eventType === "release") {
      return;
    }
    key.preventDefault();
    // Keep picker chords from reaching the app's global Ctrl-D quit handler.
    key.stopPropagation();
    if (key.ctrl && key.name === "c") {
      props.onClose();
      return;
    }
    if (key.name === "escape") {
      if (renaming() !== undefined) {
        setRenaming(undefined);
        return;
      }
      if (pendingDelete() !== undefined) {
        setPendingDelete(undefined);
        return;
      }
      props.onClose();
      return;
    }

    const sequence = key.sequence;
    const typed =
      !key.ctrl &&
      !key.meta &&
      !key.option &&
      sequence.length > 0 &&
      [...sequence].length === 1 &&
      sequence >= " ";

    if (renaming() !== undefined) {
      if (key.name === "return" || key.name === "kpenter" || key.name === "enter") {
        commitRename();
        return;
      }
      if (key.name === "backspace" || key.name === "delete") {
        const draft = renaming();
        if (draft !== undefined) {
          setRenaming({ id: draft.id, value: draft.value.slice(0, -1) });
        }
        return;
      }
      if (typed) {
        const draft = renaming();
        if (draft !== undefined) {
          setRenaming({ id: draft.id, value: `${draft.value}${sequence}` });
        }
      }
      return;
    }

    if (key.ctrl && key.name === "r") {
      startRename();
      return;
    }
    if (
      pendingDelete() !== undefined &&
      (isDeleteChord(key) ||
        key.name === "return" ||
        key.name === "kpenter" ||
        key.name === "enter")
    ) {
      confirmDelete();
      return;
    }
    if (isDeleteChord(key)) {
      requestDelete();
      return;
    }
    if (key.name === "return" || key.name === "kpenter" || key.name === "enter") {
      chooseCurrent();
      return;
    }
    if (key.name === "up" || (key.ctrl && key.name === "p")) {
      move(-1);
      return;
    }
    if (key.name === "down" || (key.ctrl && key.name === "n")) {
      move(1);
      return;
    }
    if (key.name === "backspace" || key.name === "delete") {
      resetQuery(query().slice(0, -1));
      return;
    }
    if (typed) {
      resetQuery(`${query()}${sequence}`);
    }
  });

  return (
    <box
      position="absolute"
      top={0}
      bottom={0}
      left={0}
      right={0}
      zIndex={20}
      backgroundColor={theme.bg}
      flexDirection="column"
      alignItems="center"
      justifyContent="center"
    >
      <box
        width={panelWidth()}
        flexDirection="column"
        flexShrink={0}
        backgroundColor={theme.element}
        border
        borderColor={theme.border}
        paddingLeft={3}
        paddingRight={3}
        paddingTop={1}
        paddingBottom={1}
      >
        <box
          flexDirection="row"
          width="100%"
          justifyContent="space-between"
          gap={1}
          flexShrink={0}
        >
          <box flexDirection="row" gap={1}>
            <text fg={theme.fg}>
              <b>Sessions</b>
            </text>
          </box>
          <text fg={theme.fg} wrapMode="none">
            Esc
          </text>
        </box>

        <box flexDirection="row" flexShrink={0} paddingTop={1} overflow="hidden">
          <text fg={theme.accent}>› </text>
          <text
            fg={query().length > 0 ? theme.fg : theme.muted}
            wrapMode="none"
            flexShrink={1}
          >
            {query().length > 0 ? query() : `Search from ${results().length} sessions…`}
          </text>
        </box>

        <Show when={renaming()}>
          {(draft: Accessor<{ id: string; value: string }>) => (
            <box flexDirection="row" flexShrink={0} gap={1} paddingTop={1}>
              <text fg={theme.accent}>rename</text>
              <text fg={theme.fg} wrapMode="none">
                {draft().value}
              </text>
              <text fg={theme.accent}>▏</text>
            </box>
          )}
        </Show>

        <box flexDirection="column" flexShrink={0} paddingTop={1}>
          <box flexDirection="column" flexShrink={0} height={reservedRows()}>
            <Show
              when={results().length > 0}
              fallback={() => <text fg={theme.muted}>No matching sessions</text>}
            >
            <For each={visible()}>
              {(session, index) => {
                const absolute = (): number => start() + index();
                const active = (): boolean => absolute() === selected();
                const current = (): boolean => session.id === props.currentId;
                const deleting = (): boolean => pendingDelete() === session.id;
                return (
                  <box
                    flexDirection="row"
                    justifyContent="space-between"
                    gap={1}
                    paddingLeft={1}
                    paddingRight={1}
                    backgroundColor={active() ? theme.primary : theme.element}
                  >
                    <box flexDirection="row" gap={1} flexShrink={1}>
                      <text fg={active() ? theme.bg : theme.muted}>
                        {active() ? "›" : " "}
                      </text>
                      <text
                        fg={active() ? theme.bg : deleting() ? theme.error : theme.muted}
                        attributes={active() ? TextAttributes.BOLD : undefined}
                        wrapMode="none"
                      >
                        {deleting() ? "Press ctrl-d again to delete" : sessionTitle(session)}
                      </text>
                      <Show when={current() && !deleting()}>
                        <text fg={active() ? theme.bg : theme.success}>current</text>
                      </Show>
                    </box>
                    <Show when={!deleting()}>
                      <text fg={active() ? theme.bg : theme.muted}>
                        {formatRelativeTime(session.updatedAt, now())}
                      </text>
                    </Show>
                  </box>
                );
              }}
              </For>
            </Show>
          </box>
        </box>

        <Show when={pendingDelete() !== undefined}>
          <box flexDirection="row" flexShrink={0} paddingTop={1}>
            <text fg={theme.muted}>enter or ctrl-d confirms · esc cancels</text>
          </box>
        </Show>

        <box flexDirection="row" flexShrink={0} gap={2} paddingTop={1}>
          <text fg={theme.fg} wrapMode="none">
            ↑↓
            <Show when={!compactFooter()}>
              <span style={{ fg: theme.muted }}> select</span>
            </Show>
          </text>
          <text fg={theme.fg} wrapMode="none">
            enter
            <Show when={!compactFooter()}>
              <span style={{ fg: theme.muted }}> switch</span>
            </Show>
          </text>
          <Show when={props.onRename !== undefined}>
            <text fg={theme.fg} wrapMode="none">
              ctrl-r
              <Show when={!compactFooter()}>
                <span style={{ fg: theme.muted }}> rename</span>
              </Show>
            </text>
          </Show>
          <Show when={props.onDelete !== undefined}>
            <text fg={theme.fg} wrapMode="none">
              ctrl-d/x
              <Show when={!compactFooter()}>
                <span style={{ fg: theme.muted }}> delete</span>
              </Show>
            </text>
          </Show>
        </box>
      </box>
    </box>
  );
}

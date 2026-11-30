import { For, Show, createMemo, createSignal, type JSX } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { formatRelativeTime } from "./format";
import type { Theme } from "./theme";
import type { TuiSessionSummary } from "./types";

const MAX_VISIBLE = 10;
const MIN_PANEL_WIDTH = 48;
const MAX_PANEL_WIDTH = 72;

export interface SessionPickerProps {
  sessions: readonly TuiSessionSummary[];
  currentId?: string;
  theme: Theme;
  onSelect: (id: string) => void;
  onClose: () => void;
}

function sessionTitle(session: TuiSessionSummary): string {
  return session.title !== undefined && session.title.length > 0
    ? session.title
    : "Untitled session";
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
  const [now] = createSignal(Date.now());

  const results = createMemo(() => {
    const needle = query().trim().toLowerCase();
    return props.sessions.filter((session) => matchesQuery(session, needle));
  });
  const start = createMemo(() => {
    const index = selected();
    return index < MAX_VISIBLE ? 0 : index - MAX_VISIBLE + 1;
  });
  const visible = createMemo(() => results().slice(start(), start() + MAX_VISIBLE));
  const panelWidth = createMemo(() =>
    Math.max(MIN_PANEL_WIDTH, Math.min(MAX_PANEL_WIDTH, dimensions().width - 4)),
  );

  const move = (delta: number): void => {
    const total = results().length;
    if (total === 0) {
      return;
    }
    setSelected((index) => (index + delta + total) % total);
  };

  const resetQuery = (next: string): void => {
    setQuery(next);
    setSelected(0);
  };

  const chooseCurrent = (): void => {
    const session = results()[selected()];
    if (session !== undefined) {
      props.onSelect(session.id);
    }
  };

  useKeyboard((key) => {
    if (key.eventType === "release") {
      return;
    }
    key.preventDefault();
    if ((key.ctrl && key.name === "c") || key.name === "escape") {
      props.onClose();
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
    const sequence = key.sequence;
    if (
      !key.ctrl &&
      !key.meta &&
      !key.option &&
      sequence.length > 0 &&
      [...sequence].length === 1 &&
      sequence >= " "
    ) {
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
        paddingLeft={2}
        paddingRight={2}
        paddingTop={1}
        paddingBottom={1}
      >
        <box flexDirection="row" justifyContent="space-between" flexShrink={0}>
          <text fg={theme.fg}>
            <b>Sessions</b>
          </text>
          <text fg={theme.muted}>{results().length}</text>
        </box>

        <box flexDirection="row" flexShrink={0} paddingTop={1}>
          <text fg={theme.accent}>› </text>
          <text fg={query().length > 0 ? theme.fg : theme.muted}>
            {query().length > 0 ? query() : "Search sessions…"}
          </text>
        </box>

        <box flexDirection="column" flexShrink={0} paddingTop={1}>
          <Show
            when={results().length > 0}
            fallback={() => <text fg={theme.muted}>No matching sessions</text>}
          >
            <For each={visible()}>
              {(session, index) => {
                const absolute = (): number => start() + index();
                const active = (): boolean => absolute() === selected();
                const current = (): boolean => session.id === props.currentId;
                return (
                  <box
                    flexDirection="row"
                    justifyContent="space-between"
                    gap={1}
                    paddingLeft={1}
                    paddingRight={1}
                    backgroundColor={active() ? theme.panel : theme.element}
                  >
                    <box flexDirection="row" gap={1} flexShrink={1}>
                      <text fg={active() ? theme.accent : theme.muted}>
                        {active() ? "›" : " "}
                      </text>
                      <text fg={active() ? theme.fg : theme.muted} wrapMode="none">
                        {sessionTitle(session)}
                      </text>
                      <Show when={current()}>
                        <text fg={theme.success}>current</text>
                      </Show>
                    </box>
                    <text fg={theme.muted}>{formatRelativeTime(session.updatedAt, now())}</text>
                  </box>
                );
              }}
            </For>
          </Show>
        </box>

        <box flexDirection="row" flexShrink={0} gap={2} paddingTop={1}>
          <text fg={theme.fg}>
            ↑↓ <span style={{ fg: theme.muted }}>select</span>
          </text>
          <text fg={theme.fg}>
            enter <span style={{ fg: theme.muted }}>switch</span>
          </text>
          <text fg={theme.fg}>
            esc <span style={{ fg: theme.muted }}>cancel</span>
          </text>
        </box>
      </box>
    </box>
  );
}

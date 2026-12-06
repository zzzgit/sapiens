import { For, Show, createMemo, createSignal, type JSX } from "solid-js";
import { TextAttributes } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import type { Theme } from "./theme";
import type { TuiForkTurn } from "./types";

/** Matches the session picker's dialog width so both overlays line up. */
const MIN_PANEL_WIDTH = 60;
const MAX_PANEL_WIDTH = 88;
const MAX_VISIBLE = 14;

export interface ForkPickerProps {
  turns: readonly TuiForkTurn[];
  theme: Theme;
  onSelect: (turn: TuiForkTurn) => void;
  onClose: () => void;
}

function turnPreview(turn: TuiForkTurn): string {
  return turn.preview.length > 0 ? turn.preview : "(attachment only)";
}

/**
 * An overlay listing the conversation's turns, oldest first, so `/fork` can
 * restart from one of them. Choosing a turn keeps the history through it and
 * discards what followed.
 */
export function ForkPicker(props: ForkPickerProps): JSX.Element {
  const theme = props.theme;
  const dimensions = useTerminalDimensions();
  const [selected, setSelected] = createSignal(0);

  const visibleRows = createMemo(() =>
    Math.max(1, Math.min(MAX_VISIBLE, Math.floor(dimensions().height / 2) - 6)),
  );
  const start = createMemo(() => {
    const index = selected();
    const limit = visibleRows();
    return index < limit ? 0 : index - limit + 1;
  });
  const visible = createMemo(() => props.turns.slice(start(), start() + visibleRows()));
  const reservedRows = createMemo(() =>
    Math.max(1, Math.min(props.turns.length, visibleRows())),
  );
  const panelWidth = createMemo(() =>
    Math.min(
      MAX_PANEL_WIDTH,
      Math.max(MIN_PANEL_WIDTH, dimensions().width - 4),
      Math.max(1, dimensions().width - 2),
    ),
  );
  // Below this width the full shortcut line no longer fits in the panel.
  const compactFooter = createMemo(() => dimensions().width < 68);

  const move = (delta: number): void => {
    const total = props.turns.length;
    if (total === 0) {
      return;
    }
    setSelected((index) => (index + delta + total) % total);
  };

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
      props.onClose();
      return;
    }
    if (key.name === "return" || key.name === "kpenter" || key.name === "enter") {
      const turn = props.turns[selected()];
      if (turn !== undefined) {
        props.onSelect(turn);
      }
      return;
    }
    if (key.name === "up" || (key.ctrl && key.name === "p")) {
      move(-1);
      return;
    }
    if (key.name === "down" || (key.ctrl && key.name === "n")) {
      move(1);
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
          <text fg={theme.fg}>
            <b>Fork at a turn</b>
          </text>
          <text fg={theme.fg} wrapMode="none">
            Esc
          </text>
        </box>

        <box flexShrink={0} paddingTop={1}>
          <text fg={theme.muted} wrapMode="word">
            Keeps the conversation through the chosen turn. Later turns and the
            original session are discarded.
          </text>
        </box>

        <box flexDirection="column" flexShrink={0} paddingTop={1}>
          <box flexDirection="column" flexShrink={0} height={reservedRows()}>
            <For each={visible()}>
              {(turn, index) => {
                const absolute = (): number => start() + index();
                const active = (): boolean => absolute() === selected();
                const later = (): number => props.turns.length - turn.index;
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
                      <text fg={active() ? theme.bg : theme.accent}>{`#${turn.index}`}</text>
                      <text
                        fg={active() ? theme.bg : theme.fg}
                        attributes={active() ? TextAttributes.BOLD : undefined}
                        wrapMode="none"
                      >
                        {turnPreview(turn)}
                      </text>
                    </box>
                    <text fg={active() ? theme.bg : theme.muted} wrapMode="none">
                      {later() > 0 ? `drops ${later()}` : "latest"}
                    </text>
                  </box>
                );
              }}
            </For>
          </box>
        </box>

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
              <span style={{ fg: theme.muted }}> fork</span>
            </Show>
          </text>
          <text fg={theme.fg} wrapMode="none">
            esc
            <Show when={!compactFooter()}>
              <span style={{ fg: theme.muted }}> cancel</span>
            </Show>
          </text>
        </box>
      </box>
    </box>
  );
}

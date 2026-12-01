import { For, Show, createMemo, createSignal, type JSX } from "solid-js";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { displayPath } from "./format";
import type { Theme } from "./theme";
import type { TuiPermissionChoice, TuiPermissionRequest } from "./types";

const SIDEBAR_WIDTH = 42;
const SIDEBAR_BREAKPOINT = 120;

const PERMISSION_BORDER_CHARS = {
  topLeft: "",
  topRight: "",
  bottomLeft: "",
  bottomRight: "",
  horizontal: " ",
  vertical: "┃",
  topT: "",
  bottomT: "",
  leftT: "",
  rightT: "",
  cross: "",
};

export interface PermissionPresentation {
  icon: string;
  title: string;
  lines: string[];
  patterns?: string[];
}

export function permissionPresentation(request: TuiPermissionRequest): PermissionPresentation {
  const resource = request.resources[0] ?? "";
  switch (request.action) {
    case "external_directory": {
      const pattern = request.save?.[0] ?? resource;
      const directory = pattern.replace(/[/\\]\*+$/, "");
      return {
        icon: "←",
        title:
          directory.length > 0
            ? `Access external directory ${displayPath(directory)}`
            : "Access external directory",
        lines: [],
        patterns: [...(request.save?.length ? request.save : request.resources)],
      };
    }
    case "shell": {
      const command = request.resources.join(" ");
      return {
        icon: "#",
        title: "Shell command",
        lines: command.length > 0 ? [`$ ${command}`] : [],
      };
    }
    case "webfetch":
      return {
        icon: "%",
        title: resource.length > 0 ? `WebFetch ${resource}` : "WebFetch",
        lines: resource.length > 0 ? [`URL: ${resource}`] : [],
      };
    case "websearch":
      return {
        icon: "◈",
        title: resource.length > 0 ? `Web search "${resource}"` : "Web search",
        lines: resource.length > 0 ? [`Query: ${resource}`] : [],
      };
    case "edit":
      return {
        icon: "→",
        title: resource.length > 0 ? `Edit ${displayPath(resource)}` : "Edit file",
        lines: resource.length > 0 ? [`Path: ${displayPath(resource)}`] : [],
      };
    case "read":
      return {
        icon: "→",
        title: resource.length > 0 ? `Read ${displayPath(resource)}` : "Read file",
        lines: resource.length > 0 ? [`Path: ${displayPath(resource)}`] : [],
      };
    case "glob":
      return {
        icon: "✱",
        title: resource.length > 0 ? `Glob "${resource}"` : "Glob",
        lines: resource.length > 0 ? [`Pattern: ${resource}`] : [],
      };
    case "grep":
      return {
        icon: "✱",
        title: resource.length > 0 ? `Grep "${resource}"` : "Grep",
        lines: resource.length > 0 ? [`Pattern: ${resource}`] : [],
      };
    default:
      return {
        icon: "⚙",
        title: `Call tool ${request.tool}`,
        lines: [`Tool: ${request.tool}`],
      };
  }
}

export function permissionAlwaysLines(request: TuiPermissionRequest): string[] {
  const save = request.save ?? [];
  if (save.length === 1 && save[0] === "*") {
    return [`This will always allow ${request.action} for this project.`];
  }
  return [
    "This will always allow the following patterns for this project.",
    ...save.map((item) => `- ${item}`),
  ];
}

interface PermissionOption {
  choice: TuiPermissionChoice;
  label: string;
}

export interface PermissionPromptProps {
  request: TuiPermissionRequest;
  theme: Theme;
  onSelect: (choice: TuiPermissionChoice) => void;
  onAbort: () => void;
}

export function PermissionPrompt(props: PermissionPromptProps): JSX.Element {
  const theme = props.theme;
  const dimensions = useTerminalDimensions();
  const availableWidth = createMemo(() =>
    dimensions().width > SIDEBAR_BREAKPOINT
      ? dimensions().width - SIDEBAR_WIDTH
      : dimensions().width,
  );
  const narrow = createMemo(() => availableWidth() < 90);
  const [selected, setSelected] = createSignal(0);
  const [expanded, setExpanded] = createSignal(false);

  const presentation = createMemo(() => permissionPresentation(props.request));
  const options = createMemo<PermissionOption[]>(() => {
    const list: PermissionOption[] = [{ choice: "once", label: "Allow once" }];
    if ((props.request.save?.length ?? 0) > 0) {
      list.push({ choice: "always", label: "Allow always" });
    }
    list.push({ choice: "reject", label: "Reject" });
    return list;
  });
  const currentOption = createMemo(() => options()[selected()] ?? options()[0]!);

  const choose = (choice: TuiPermissionChoice | undefined): void => {
    if (choice !== undefined) {
      props.onSelect(choice);
    }
  };

  useKeyboard((key) => {
    if (key.eventType === "release") {
      return;
    }
    key.preventDefault();
    if (key.ctrl && key.name === "c") {
      props.onAbort();
      return;
    }
    if (key.ctrl && key.name === "f") {
      setExpanded((value) => !value);
      return;
    }
    const entries = options();
    if (key.name === "left" || key.name === "h") {
      setSelected((index) => (index - 1 + entries.length) % entries.length);
      return;
    }
    if (key.name === "right" || key.name === "l") {
      setSelected((index) => (index + 1) % entries.length);
      return;
    }
    if (key.name === "return" || key.name === "kpenter" || key.name === "enter") {
      choose(currentOption().choice);
      return;
    }
    if (key.name === "escape" || key.name === "n") {
      choose("reject");
    }
  });

  const body = (): JSX.Element => {
    const view = presentation();
    if (currentOption().choice === "always" && (props.request.save?.length ?? 0) > 0) {
      return (
        <box flexDirection="column" paddingLeft={1} gap={1}>
          <For each={permissionAlwaysLines(props.request)}>
            {(line, index) => (
              <text fg={index() === 0 ? theme.muted : theme.fg} wrapMode="word">
                {line}
              </text>
            )}
          </For>
        </box>
      );
    }
    if (view.patterns !== undefined) {
      return (
        <box flexDirection="column" paddingLeft={1} gap={1}>
          <text fg={theme.muted}>Patterns</text>
          <box flexDirection="column">
            <For each={view.patterns}>
              {(pattern) => (
                <text fg={theme.fg} wrapMode="word">
                  {`- ${pattern}`}
                </text>
              )}
            </For>
          </box>
        </box>
      );
    }
    const fg = props.request.action === "shell" ? theme.fg : theme.muted;
    return (
      <box flexDirection="column" paddingLeft={1}>
        <For each={view.lines}>
          {(line) => (
            <text fg={fg} wrapMode="word">
              {line}
            </text>
          )}
        </For>
      </box>
    );
  };

  const content = (): JSX.Element => (
    <box
      flexDirection="column"
      backgroundColor={theme.element}
      border={["left"]}
      borderColor={theme.warn}
      customBorderChars={PERMISSION_BORDER_CHARS}
      {...(expanded()
        ? { position: "absolute" as const, top: 0, bottom: 0, left: 0, right: 0, zIndex: 10 }
        : { width: "100%" as const, flexShrink: 0, marginBottom: 1 })}
    >
      <box
        flexDirection="column"
        gap={1}
        paddingLeft={1}
        paddingRight={3}
        paddingTop={1}
        paddingBottom={expanded() ? 1 : 0}
        flexGrow={expanded() ? 1 : 0}
      >
        <box flexDirection="column">
          <box flexDirection="row" gap={1} paddingLeft={1} flexShrink={0}>
            <text fg={theme.warn}>△</text>
            <text fg={theme.fg}>Permission required</text>
          </box>
          <box flexDirection="row" gap={1} paddingLeft={2} flexShrink={0}>
            <text fg={theme.muted}>{presentation().icon}</text>
            <text fg={theme.fg} wrapMode="word">
              {presentation().title}
            </text>
          </box>
        </box>
        {body()}
      </box>
      <box
        flexDirection={narrow() ? "column" : "row"}
        flexShrink={0}
        gap={1}
        paddingTop={1}
        paddingLeft={2}
        paddingRight={3}
        paddingBottom={1}
        backgroundColor={theme.panel}
        justifyContent={narrow() ? "flex-start" : "space-between"}
        alignItems={narrow() ? "flex-start" : "center"}
      >
        <box flexDirection="row" gap={1} flexShrink={0}>
          <For each={options()}>
            {(option, index) => {
              const active = createMemo(() => index() === selected());
              return (
                <box
                  paddingLeft={1}
                  paddingRight={1}
                  backgroundColor={active() ? theme.warn : theme.panel}
                >
                  <text fg={active() ? theme.bg : theme.muted}>{option.label}</text>
                </box>
              );
            }}
          </For>
        </box>
        <box flexDirection="row" gap={2} flexShrink={0}>
          <text fg={theme.fg}>
            ctrl+f <span style={{ fg: theme.muted }}>{expanded() ? "minimize" : "fullscreen"}</span>
          </text>
          <Show when={options().length > 1}>
            <text fg={theme.fg}>
              ⇆ <span style={{ fg: theme.muted }}>select</span>
            </text>
          </Show>
          <text fg={theme.fg}>
            enter <span style={{ fg: theme.muted }}>confirm</span>
          </text>
        </box>
      </box>
    </box>
  );

  return content();
}

import type { CliRenderer, TreeSitterClient } from "@opentui/core";
import { createCliRenderer, getTreeSitterClient } from "@opentui/core";
import { render } from "@opentui/solid";
import { App } from "./app";
import { resolveTheme } from "./theme";
import type { TuiOptions } from "./types";

/** Last path segment, used as the status-record title until a session title exists. */
function directoryLabel(cwd: string): string | undefined {
  const segments = cwd.split(/[\\/]+/).filter((segment) => segment.length > 0);
  return segments.at(-1);
}

export async function runTui(options: TuiOptions): Promise<void> {
  const env = options.env ?? process.env;
  const theme = resolveTheme(options.theme, env);
  let treeSitterClient: TreeSitterClient | undefined;
  try {
    treeSitterClient = getTreeSitterClient();
  } catch {
    treeSitterClient = undefined;
  }
  const renderer: CliRenderer = await createCliRenderer({
    screenMode: "alternate-screen",
    exitOnCtrlC: false,
    useMouse: true,
    autoFocus: true,
  });

  // OSC 7501 status record: the pane shows up as a sapiens agent in Herdr and
  // similar terminals, starting idle at the prompt.
  const title = options.controller.title ?? directoryLabel(options.controller.cwd);
  renderer.setProgramStatus({
    state: "idle",
    app: "sapiens",
    ...(title !== undefined ? { title } : {}),
    message: "Ready",
  });

  let destroyed = false;
  const stop = (): void => {
    if (!destroyed) {
      destroyed = true;
      renderer.setProgramStatus({ state: "clear" });
      renderer.destroy();
    }
  };

  let finish!: () => void;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const onDestroy = (): void => {
    destroyed = true;
    finish();
  };
  renderer.once("destroy", onDestroy);

  try {
    await render(
      () => (
        <App
          controller={options.controller}
          theme={theme}
          version={options.version ?? "0.1.0"}
          onQuit={stop}
          env={env}
          {...(treeSitterClient !== undefined ? { treeSitterClient } : {})}
        />
      ),
      renderer,
    );
    await done;
  } finally {
    renderer.off("destroy", onDestroy);
    stop();
    await renderer.closed;
  }
}

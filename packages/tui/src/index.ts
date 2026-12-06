import type { TuiOptions } from "./types";

export type {
  TuiController,
  TuiForkRequest,
  TuiForkTurn,
  TuiModelSummary,
  TuiOptions,
  TuiPermissionChoice,
  TuiPermissionRequest,
  TuiPricing,
  TuiSessionSnapshot,
  TuiSessionSummary,
  TuiSteerRequest,
  TuiSteerResult,
  TuiThemeChoice,
  TuiTurnRequest,
  TuiTurnResult,
  TuiUsage,
} from "./types";

export async function runTui(options: TuiOptions): Promise<void> {
  const { ensureSolidTransformPlugin } = await import("@opentui/solid/bun-plugin");
  ensureSolidTransformPlugin();
  const { runTui: start } = await import("./run");
  await start(options);
}

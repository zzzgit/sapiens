import type { TuiThemeChoice } from "./types";

export type ThemeName = "light" | "dark";

export interface Theme {
  name: ThemeName;
  colors: boolean;
  fg?: string;
  muted?: string;
  accent?: string;
  primary?: string;
  secondary?: string;
  info?: string;
  border?: string;
  borderActive?: string;
  borderSubtle?: string;
  success?: string;
  warn?: string;
  error?: string;
  bg?: string;
  panel?: string;
  element?: string;
  yellow?: string;
  diffAdded?: string;
  diffRemoved?: string;
  diffContext?: string;
}

const DARK: Omit<Theme, "name" | "colors"> = {
  fg: "#eeeeee",
  muted: "#808080",
  accent: "#9d7cd8",
  primary: "#fab283",
  secondary: "#5c9cf5",
  info: "#56b6c2",
  border: "#484848",
  borderActive: "#606060",
  borderSubtle: "#3c3c3c",
  success: "#7fd88f",
  warn: "#f5a742",
  error: "#e06c75",
  bg: "#0a0a0a",
  panel: "#141414",
  element: "#1e1e1e",
  yellow: "#e5c07b",
  diffAdded: "#4fd6be",
  diffRemoved: "#c53b53",
  diffContext: "#828bb8",
};

const LIGHT: Omit<Theme, "name" | "colors"> = {
  fg: "#1a1a1a",
  muted: "#8a8a8a",
  accent: "#d68c27",
  primary: "#3b7dd8",
  secondary: "#7b5bb6",
  info: "#318795",
  border: "#b8b8b8",
  borderActive: "#a0a0a0",
  borderSubtle: "#d4d4d4",
  success: "#3d9a57",
  warn: "#d68c27",
  error: "#d1383d",
  bg: "#ffffff",
  panel: "#fafafa",
  element: "#f5f5f5",
  yellow: "#b0851f",
  diffAdded: "#1e725c",
  diffRemoved: "#c53b53",
  diffContext: "#7086b5",
};

function parseBackgroundIndex(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parts = value.split(";");
  const last = parts[parts.length - 1];
  if (last === undefined) {
    return undefined;
  }
  const index = Number.parseInt(last, 10);
  return Number.isInteger(index) ? index : undefined;
}

export function detectThemeName(env: Record<string, string | undefined> = {}): ThemeName {
  const background = parseBackgroundIndex(env.COLORFGBG);
  if (background !== undefined) {
    if (background === 7 || (background >= 9 && background <= 15)) {
      return "light";
    }
    if (background <= 8) {
      return "dark";
    }
  }
  return "dark";
}

function envChoice(env: Record<string, string | undefined>): ThemeName | undefined {
  const value = env.SAPIENS_THEME?.trim().toLowerCase();
  return value === "light" || value === "dark" ? value : undefined;
}

export function colorsEnabled(env: Record<string, string | undefined> = {}): boolean {
  if (env.NO_COLOR !== undefined) {
    return false;
  }
  return env.TERM?.toLowerCase() !== "dumb";
}

export function resolveTheme(
  choice: TuiThemeChoice | undefined,
  env: Record<string, string | undefined> = {},
): Theme {
  const name =
    choice === "light" || choice === "dark"
      ? choice
      : (envChoice(env) ?? detectThemeName(env));
  const palette = name === "light" ? LIGHT : DARK;
  const colors = colorsEnabled(env);
  if (!colors) {
    return { name, colors: false };
  }
  return { name, colors: true, ...palette };
}

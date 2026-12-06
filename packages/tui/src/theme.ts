import type { StyleDefinitionInput } from "@opentui/core";
import type { TuiThemeChoice } from "./types";

export type ThemeName = "light" | "dark";

export interface Theme {
  name: ThemeName;
  colors: boolean;
  fg?: string;
  muted?: string;
  faint?: string;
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
  faint: "#3c3c3c",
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
  faint: "#d4d4d4",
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

export function buildSyntaxStyles(theme: Theme): Record<string, StyleDefinitionInput> {
  if (!theme.colors) {
    return {};
  }

  const text = theme.fg;
  const muted = theme.muted;
  const accent = theme.accent;
  const primary = theme.primary;
  const secondary = theme.secondary;
  const info = theme.info;
  const success = theme.success;
  const warn = theme.warn;
  const error = theme.error;
  const bg = theme.bg;
  const type = theme.yellow ?? warn;

  return {
    default: { fg: text },
    prompt: { fg: accent },
    "extmark.file": { fg: warn, bold: true },
    "extmark.agent": { fg: secondary, bold: true },
    "extmark.paste": { fg: bg, bg: warn, bold: true },
    comment: { fg: muted, italic: true },
    "comment.documentation": { fg: muted, italic: true },
    "comment.error": { fg: error, italic: true, bold: true },
    "comment.warning": { fg: warn, italic: true, bold: true },
    "comment.todo": { fg: info, italic: true, bold: true },
    "comment.note": { fg: info, italic: true, bold: true },
    string: { fg: success },
    symbol: { fg: success },
    "string.special": { fg: primary, underline: true },
    "string.special.url": { fg: primary, underline: true },
    "string.escape": { fg: accent },
    "string.regexp": { fg: accent },
    character: { fg: success },
    "character.special": { fg: success },
    number: { fg: warn },
    float: { fg: warn },
    boolean: { fg: warn },
    constant: { fg: warn },
    "constant.builtin": { fg: error },
    keyword: { fg: accent, italic: true },
    "keyword.return": { fg: accent, italic: true },
    "keyword.conditional": { fg: accent, italic: true },
    "keyword.repeat": { fg: accent, italic: true },
    "keyword.coroutine": { fg: accent, italic: true },
    "keyword.import": { fg: accent },
    "keyword.export": { fg: accent },
    "keyword.directive": { fg: accent, italic: true },
    "keyword.modifier": { fg: accent, italic: true },
    "keyword.exception": { fg: accent, italic: true },
    "keyword.type": { fg: type, bold: true, italic: true },
    "keyword.function": { fg: primary },
    "function.method": { fg: primary },
    "function.method.call": { fg: error },
    "function.call": { fg: error },
    "function.builtin": { fg: error },
    function: { fg: primary },
    constructor: { fg: primary },
    variable: { fg: error },
    "variable.parameter": { fg: error },
    "variable.member": { fg: primary },
    "variable.builtin": { fg: error },
    "variable.super": { fg: error },
    parameter: { fg: error },
    property: { fg: error },
    field: { fg: error },
    operator: { fg: info },
    "keyword.operator": { fg: info },
    "keyword.conditional.ternary": { fg: info },
    "punctuation.special": { fg: info },
    "punctuation.delimiter": { fg: info },
    punctuation: { fg: text },
    "punctuation.bracket": { fg: text },
    type: { fg: type },
    "type.builtin": { fg: error },
    "type.definition": { fg: type, bold: true },
    module: { fg: type },
    "module.builtin": { fg: error },
    class: { fg: type },
    namespace: { fg: type },
    tag: { fg: error },
    "tag.attribute": { fg: accent },
    "tag.delimiter": { fg: info },
    attribute: { fg: warn },
    annotation: { fg: warn },
    label: { fg: info },
    conceal: { fg: muted },
    "markup.heading": { fg: accent, bold: true },
    "markup.heading.1": { fg: accent, bold: true },
    "markup.heading.2": { fg: accent, bold: true },
    "markup.heading.3": { fg: accent, bold: true },
    "markup.heading.4": { fg: accent, bold: true },
    "markup.heading.5": { fg: accent, bold: true },
    "markup.heading.6": { fg: accent, bold: true },
    "markup.bold": { fg: warn, bold: true },
    "markup.strong": { fg: warn, bold: true },
    "markup.italic": { fg: warn, italic: true },
    "markup.list": { fg: primary },
    "markup.list.checked": { fg: success },
    "markup.list.unchecked": { fg: muted },
    "markup.quote": { fg: warn, italic: true },
    "markup.raw": { fg: success },
    "markup.raw.block": { fg: success },
    "markup.raw.inline": { fg: success, bg },
    "markup.link": { fg: primary, underline: true },
    "markup.link.label": { fg: info, underline: true },
    "markup.link.url": { fg: primary, underline: true },
    "markup.strikethrough": { fg: muted },
    "markup.underline": { fg: text, underline: true },
    "diff.plus": { fg: theme.diffAdded },
    "diff.minus": { fg: theme.diffRemoved },
    "diff.delta": { fg: theme.diffContext },
    error: { fg: error },
  };
}

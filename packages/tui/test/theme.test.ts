import { describe, expect, test } from "bun:test";
import { detectThemeName, resolveTheme } from "../src/theme";

describe("detectThemeName", () => {
  test("reads the background colour from COLORFGBG", () => {
    expect(detectThemeName({ COLORFGBG: "15;0" })).toBe("dark");
    expect(detectThemeName({ COLORFGBG: "0;15" })).toBe("light");
  });

  test("falls back to dark", () => {
    expect(detectThemeName({})).toBe("dark");
    expect(detectThemeName({ COLORFGBG: "nonsense" })).toBe("dark");
  });
});

describe("resolveTheme", () => {
  test("honours an explicit choice and the env preference", () => {
    expect(resolveTheme("light", { COLORFGBG: "15;0" }).name).toBe("light");
    expect(resolveTheme("dark", { COLORFGBG: "0;15" }).name).toBe("dark");
    expect(resolveTheme(undefined, { SAPIENS_THEME: "light" }).name).toBe("light");
  });

  test("disables colour for NO_COLOR and dumb terminals", () => {
    expect(resolveTheme(undefined, { NO_COLOR: "" }).colors).toBe(false);
    expect(resolveTheme(undefined, { TERM: "dumb" }).colors).toBe(false);
  });

  test("provides semantic colours when colour is enabled", () => {
    const theme = resolveTheme("dark", {});
    expect(theme.colors).toBe(true);
    expect(theme.fg).toBeDefined();
    expect(theme.accent).toBeDefined();
    expect(theme.error).toBeDefined();
  });
});

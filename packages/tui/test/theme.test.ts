import { describe, expect, test } from "bun:test";
import { buildSyntaxStyles, detectThemeName, resolveTheme } from "../src/theme";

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

describe("buildSyntaxStyles", () => {
  test("maps markdown and code scopes to the active palette", () => {
    const theme = resolveTheme("dark", {});
    const styles = buildSyntaxStyles(theme);

    expect(styles["markup.heading"]?.fg).toBe(theme.accent);
    expect(styles["markup.link"]?.underline).toBe(true);
    expect(styles.keyword?.fg).toBe(theme.accent);
    expect(styles.string?.fg).toBe(theme.success);
    expect(styles.comment?.italic).toBe(true);
    expect(styles.default?.fg).toBe(theme.fg);

    const light = buildSyntaxStyles(resolveTheme("light", {}));
    expect(light.keyword?.fg).toBe(resolveTheme("light", {}).accent);
  });

  test("registers no colours when colour is disabled", () => {
    expect(buildSyntaxStyles(resolveTheme(undefined, { NO_COLOR: "" }))).toEqual({});
  });
});

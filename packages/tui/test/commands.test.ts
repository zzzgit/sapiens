import { describe, expect, test } from "bun:test";
import {
  SLASH_COMMANDS,
  commandToken,
  matchSlashCommands,
  type SlashCommand,
} from "../src/commands";

function names(commands: readonly SlashCommand[]): string[] {
  return commands.map((command) => command.name);
}

describe("commandToken", () => {
  test("extracts the token after a bare slash command", () => {
    expect(commandToken("/ses")).toBe("ses");
    expect(commandToken("/")).toBe("");
    expect(commandToken("/help")).toBe("help");
  });

  test("ignores trailing whitespace but not arguments", () => {
    expect(commandToken("/ses ")).toBe("ses");
    expect(commandToken("/help\n")).toBe("help");
    expect(commandToken("/ses now")).toBeUndefined();
  });

  test("only treats a leading slash as a command", () => {
    expect(commandToken("hello")).toBeUndefined();
    expect(commandToken(" /ses")).toBeUndefined();
    expect(commandToken("")).toBeUndefined();
  });
});

describe("matchSlashCommands", () => {
  test("returns every command for an empty token", () => {
    expect(matchSlashCommands("")).toEqual(SLASH_COMMANDS);
  });

  test("matches prefixes and is case-insensitive", () => {
    expect(names(matchSlashCommands("ses"))).toEqual(["sessions"]);
    expect(names(matchSlashCommands("SES"))).toEqual(["sessions"]);
    expect(names(matchSlashCommands("n"))).toEqual(["new"]);
    expect(names(matchSlashCommands("q"))).toEqual(["quit"]);
  });

  test("prefers prefix matches over fuzzy ones", () => {
    expect(names(matchSlashCommands("s"))).toEqual(["sessions"]);
    expect(names(matchSlashCommands("c"))).toEqual(["clear"]);
  });

  test("falls back to subsequence matches only when no prefix matches", () => {
    expect(names(matchSlashCommands("l"))).toEqual(["help", "clear"]);
    expect(names(matchSlashCommands("ss"))).toEqual(["sessions"]);
  });

  test("returns no matches for unrelated tokens", () => {
    expect(matchSlashCommands("zzz")).toEqual([]);
  });
});

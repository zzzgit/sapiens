import { describe, expect, test } from "bun:test";
import {
  ZERO_USAGE,
  addUsage,
  displayPath,
  formatCost,
  formatDuration,
  formatTokens,
  summarizeToolInput,
  truncateOutput,
  usageCost,
} from "../src/format";

describe("formatTokens", () => {
  test("scales and trims", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(999)).toBe("999");
    expect(formatTokens(1500)).toBe("1.5k");
    expect(formatTokens(2000)).toBe("2k");
    expect(formatTokens(1_250_000)).toBe("1.3M");
  });
});

describe("addUsage", () => {
  test("adds each field", () => {
    const left = { ...ZERO_USAGE, inputTokens: 1, outputTokens: 2, totalTokens: 3 };
    const right = {
      ...ZERO_USAGE,
      inputTokens: 10,
      outputTokens: 20,
      totalTokens: 30,
      cachedInputTokens: 4,
      reasoningTokens: 5,
    };
    expect(addUsage(left, right)).toEqual({
      inputTokens: 11,
      outputTokens: 22,
      totalTokens: 33,
      cachedInputTokens: 4,
      reasoningTokens: 5,
    });
  });
});

describe("cost", () => {
  const pricing = { inputPer1M: 3, outputPer1M: 15, cachedInputPer1M: 0.3 };

  test("prices cached and uncached input plus output", () => {
    const usage = { ...ZERO_USAGE, inputTokens: 1000, outputTokens: 500, totalTokens: 1500 };
    expect(usageCost(usage, pricing)).toBeCloseTo(0.0105, 10);
    expect(formatCost(usage, pricing)).toBe("$0.0105");
  });

  test("uses the cached input price", () => {
    const usage = {
      ...ZERO_USAGE,
      inputTokens: 1000,
      cachedInputTokens: 400,
      totalTokens: 1000,
    };
    expect(usageCost(usage, pricing)).toBeCloseTo(0.00192, 10);
  });

  test("returns undefined without pricing or usage", () => {
    expect(formatCost(ZERO_USAGE, pricing)).toBeUndefined();
    expect(formatCost({ ...ZERO_USAGE, totalTokens: 10 }, undefined)).toBeUndefined();
    expect(
      formatCost({ ...ZERO_USAGE, inputTokens: 1, totalTokens: 1 }, { inputPer1M: 1, outputPer1M: 1 }),
    ).toBe("<$0.0001");
  });
});

describe("displayPath", () => {
  test("shortens the home directory", () => {
    expect(displayPath("/Users/me/project", "/Users/me")).toBe("~/project");
    expect(displayPath("/Users/me", "/Users/me")).toBe("~");
    expect(displayPath("/tmp/project", "/Users/me")).toBe("/tmp/project");
  });
});

describe("summarizeToolInput", () => {
  test("prefers known argument names", () => {
    expect(summarizeToolInput({ path: "src/index.ts" })).toBe("src/index.ts");
    expect(summarizeToolInput({ path: "src", pattern: "TODO" })).toBe("src TODO");
  });

  test("falls back to JSON and caps the text", () => {
    expect(summarizeToolInput({ alpha: 1, beta: 2 })).toBe('{"alpha":1,"beta":2}');
    expect(summarizeToolInput("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`);
  });
});

describe("truncateOutput", () => {
  test("caps lines and reports what is hidden", () => {
    const result = truncateOutput("a\nb\nc\nd\ne", { maxLines: 3 });
    expect(result.text).toBe("a\nb\nc");
    expect(result.truncated).toBe(true);
    expect(result.hiddenLines).toBe(2);
    expect(result.totalLines).toBe(5);
  });

  test("caps characters", () => {
    const result = truncateOutput("abcdefghij", { maxChars: 5 });
    expect(result.text.endsWith("…")).toBe(true);
    expect(result.truncated).toBe(true);
  });
});

describe("formatDuration", () => {
  test("uses milliseconds below a second", () => {
    expect(formatDuration(120)).toBe("120ms");
    expect(formatDuration(1500)).toBe("1.5s");
  });
});

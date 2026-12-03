import { describe, expect, test } from "bun:test";
import { createClipboard, isHerdr, type ClipboardRenderer } from "../src/clipboard";

interface FakeRenderer extends ClipboardRenderer {
  readonly writes: string[];
  supported: boolean;
  result: boolean;
}

function fakeRenderer(options: { supported?: boolean; result?: boolean } = {}): FakeRenderer {
  const writes: string[] = [];
  return {
    writes,
    supported: options.supported ?? true,
    result: options.result ?? true,
    copyToClipboardOSC52(text: string) {
      writes.push(text);
      return this.result;
    },
    isOsc52Supported() {
      return this.supported;
    },
  };
}

describe("isHerdr", () => {
  test("detects a set HERDR_ENV", () => {
    expect(isHerdr({})).toBe(false);
    expect(isHerdr({ HERDR_ENV: "" })).toBe(true);
    expect(isHerdr({ HERDR_ENV: "1" })).toBe(true);
  });
});

describe("createClipboard", () => {
  test("writes OSC 52 when the terminal supports it", () => {
    const renderer = fakeRenderer();
    let pbcopy = 0;
    const clipboard = createClipboard(renderer, {
      env: {},
      platform: "darwin",
      writePbcopy: () => {
        pbcopy += 1;
        return true;
      },
    });
    expect(clipboard.write("hello")).toBe("terminal");
    expect(renderer.writes).toEqual(["hello"]);
    expect(pbcopy).toBe(0);
    expect(clipboard.feedback).toBe(true);
  });

  test("falls back to pbcopy on darwin when OSC 52 is unsupported", () => {
    const renderer = fakeRenderer({ supported: false });
    const written: string[] = [];
    const clipboard = createClipboard(renderer, {
      env: {},
      platform: "darwin",
      writePbcopy: (text) => {
        written.push(text);
        return true;
      },
    });
    expect(clipboard.write("hello")).toBe("host");
    expect(renderer.writes).toEqual([]);
    expect(written).toEqual(["hello"]);
  });

  test("reports failure off darwin when OSC 52 is unsupported", () => {
    const renderer = fakeRenderer({ supported: false });
    let pbcopy = 0;
    const clipboard = createClipboard(renderer, {
      env: {},
      platform: "linux",
      writePbcopy: () => {
        pbcopy += 1;
        return true;
      },
    });
    expect(clipboard.write("hello")).toBe("failed");
    expect(pbcopy).toBe(0);
  });

  test("reports failure when pbcopy fails", () => {
    const renderer = fakeRenderer({ supported: false });
    const clipboard = createClipboard(renderer, {
      env: {},
      platform: "darwin",
      writePbcopy: () => false,
    });
    expect(clipboard.write("hello")).toBe("failed");
  });

  test("does not write empty text", () => {
    const renderer = fakeRenderer();
    let pbcopy = 0;
    const clipboard = createClipboard(renderer, {
      env: {},
      platform: "darwin",
      writePbcopy: () => {
        pbcopy += 1;
        return true;
      },
    });
    expect(clipboard.write("")).toBe("failed");
    expect(renderer.writes).toEqual([]);
    expect(pbcopy).toBe(0);
  });

  test("under Herdr uses OSC 52 regardless of support and skips pbcopy", () => {
    const renderer = fakeRenderer({ supported: false });
    let pbcopy = 0;
    const clipboard = createClipboard(renderer, {
      env: { HERDR_ENV: "1" },
      platform: "darwin",
      writePbcopy: () => {
        pbcopy += 1;
        return true;
      },
    });
    expect(clipboard.feedback).toBe(false);
    expect(clipboard.write("hello")).toBe("terminal");
    expect(renderer.writes).toEqual(["hello"]);
    expect(pbcopy).toBe(0);
  });

  test("under Herdr never falls back to pbcopy", () => {
    const renderer = fakeRenderer({ supported: false, result: false });
    let pbcopy = 0;
    const clipboard = createClipboard(renderer, {
      env: { HERDR_ENV: "1" },
      platform: "darwin",
      writePbcopy: () => {
        pbcopy += 1;
        return true;
      },
    });
    expect(clipboard.write("hello")).toBe("failed");
    expect(pbcopy).toBe(0);
  });

  test("reads an image from the injected clipboard reader", async () => {
    const image = { mimeType: "image/png", data: "AAAA", bytes: 4 };
    const clipboard = createClipboard(fakeRenderer(), {
      env: {},
      readClipboard: async () => ({ kind: "image", image }),
    });

    await expect(clipboard.read()).resolves.toEqual({ kind: "image", image });
  });

  test("reads plain text from the injected clipboard reader", async () => {
    const clipboard = createClipboard(fakeRenderer(), {
      env: {},
      readClipboard: async () => ({ kind: "text", text: "hello" }),
    });

    await expect(clipboard.read()).resolves.toEqual({ kind: "text", text: "hello" });
  });
});

import { describe, expect, test } from "bun:test";
import type { Clipboard } from "../src/clipboard";
import { copySelection, type SelectionSource } from "../src/selection";

function fakeSelection(text: string | null): SelectionSource {
  return {
    getSelection() {
      return text === null ? null : { getSelectedText: () => text };
    },
  };
}

function fakeClipboard(): Clipboard & { writes: string[] } {
  const writes: string[] = [];
  return {
    writes,
    feedback: true,
    read() {
      return Promise.resolve(undefined);
    },
    write(text: string) {
      writes.push(text);
      return "terminal";
    },
  };
}

describe("copySelection", () => {
  test("copies the renderer selection text", () => {
    const clipboard = fakeClipboard();
    const result = copySelection(fakeSelection("hello"), clipboard);
    expect(result).toEqual({ chars: 5, status: "terminal" });
    expect(clipboard.writes).toEqual(["hello"]);
  });

  test("does nothing without a selection", () => {
    const clipboard = fakeClipboard();
    expect(copySelection(fakeSelection(null), clipboard)).toBeUndefined();
    expect(clipboard.writes).toEqual([]);
  });

  test("does nothing for an empty selection", () => {
    const clipboard = fakeClipboard();
    expect(copySelection(fakeSelection(""), clipboard)).toBeUndefined();
    expect(clipboard.writes).toEqual([]);
  });

  test("returns the written status", () => {
    const clipboard = fakeClipboard();
    clipboard.write = () => "host";
    expect(copySelection(fakeSelection("abc"), clipboard)?.status).toBe("host");
  });
});

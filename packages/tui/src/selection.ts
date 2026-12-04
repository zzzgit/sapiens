import type { Clipboard, ClipboardStatus } from "./clipboard";

export interface SelectionSource {
  getSelection(): { getSelectedText(): string } | null;
}

export interface CopyResult {
  chars: number;
  status: ClipboardStatus;
}

export function copySelection(
  renderer: SelectionSource,
  clipboard: Clipboard,
): CopyResult | undefined {
  const text = renderer.getSelection()?.getSelectedText() ?? "";
  if (text.length === 0) {
    return undefined;
  }
  return { chars: text.length, status: clipboard.write(text) };
}

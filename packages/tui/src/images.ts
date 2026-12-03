import type { TuiImageAttachment } from "./types";

function imageBytes(image: TuiImageAttachment): number {
  if (image.bytes !== undefined) {
    return image.bytes;
  }
  return Math.floor((image.data.length * 3) / 4);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function imageKind(mimeType: string): string {
  const subtype = mimeType.startsWith("image/") ? mimeType.slice("image/".length) : mimeType;
  switch (subtype) {
    case "jpeg":
      return "JPG";
    case "svg+xml":
      return "SVG";
    default:
      return subtype.toUpperCase();
  }
}

/** One-line label for an attachment: `PNG image · 1.2 MB`. */
export function describeImage(image: TuiImageAttachment): string {
  return `${imageKind(image.mimeType)} image · ${formatBytes(imageBytes(image))}`;
}

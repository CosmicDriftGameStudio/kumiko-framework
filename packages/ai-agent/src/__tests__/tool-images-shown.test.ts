import { describe, expect, test } from "bun:test";
import {
  MAX_IMAGE_SET_BASE64_CHARS,
  MAX_IMAGES_PER_TOOL_SET,
  MAX_TOOL_IMAGE_BASE64_CHARS,
  shownToolImageFlags,
  splitToolImages,
  TOOL_RESULT_IMAGES_KEY,
} from "../tool-images.ts";

const PNG_HEAD = "iVBORw0KGgoAAAAA";
const png = (chars: number) => ({
  mimeType: "image/png",
  data: PNG_HEAD + "A".repeat(chars - PNG_HEAD.length),
});

describe("shownToolImageFlags", () => {
  test("large pages use up the set budget and push the logo out", () => {
    const page = png(MAX_IMAGE_SET_BASE64_CHARS / 2 - 1024);
    const entries = [page, page, png(4096)];

    const flags = shownToolImageFlags(entries);

    expect(flags).toEqual([true, true, false]);
    const split = splitToolImages({ [TOOL_RESULT_IMAGES_KEY]: entries });
    expect(split?.images).toHaveLength(flags.filter(Boolean).length);
  });

  test("an image above the per-image limit and an unsupported entry are not shown", () => {
    const flags = shownToolImageFlags([
      png(MAX_TOOL_IMAGE_BASE64_CHARS + 4),
      { mimeType: "image/bmp", data: "AAAA" },
      png(16),
    ]);

    expect(flags).toEqual([false, false, true]);
  });

  test("entries beyond the count limit are not shown", () => {
    const flags = shownToolImageFlags(
      Array.from({ length: MAX_IMAGES_PER_TOOL_SET + 2 }, () => png(16)),
    );

    expect(flags.filter(Boolean)).toHaveLength(MAX_IMAGES_PER_TOOL_SET);
  });
});

import { afterEach, describe, expect, mock, test } from "bun:test";
import { resizeImageBeforeUpload } from "../resize-image.ts";

const fileOf = (name: string, type: string, content = "x") => new File([content], name, { type });
// Sized well above the 1-byte re-encoded blob so the resize wins the size guard.
const largeFile = (name: string, type: string) => fileOf(name, type, "x".repeat(2000));

const jpegBlob = async () => new Blob(["x"], { type: "image/jpeg" });

/** Installs the browser-only canvas APIs that happy-dom lacks. */
function stubImageApis({
  getContext = () => ({ drawImage: mock(() => {}) }) as object | null,
  convertToBlob = jpegBlob as (opts: { type: string }) => Promise<Blob>,
  size = { height: 100, width: 100 },
  decode = undefined as (() => Promise<never>) | undefined,
} = {}) {
  const bitmap = { close: mock(() => {}), ...size };
  const canvasSizes: Array<[number, number]> = [];
  class FakeOffscreenCanvas {
    constructor(width: number, height: number) {
      canvasSizes.push([width, height]);
    }
    getContext = getContext;
    convertToBlob = convertToBlob;
  }
  // @ts-expect-error test stub for a browser-only API missing in jsdom
  globalThis.OffscreenCanvas = FakeOffscreenCanvas;
  globalThis.createImageBitmap = mock(decode ?? (async () => bitmap));
  return { bitmap, canvasSizes };
}

describe("resizeImageBeforeUpload", () => {
  const originalOffscreenCanvas = globalThis.OffscreenCanvas;
  const originalCreateImageBitmap = globalThis.createImageBitmap;

  afterEach(() => {
    globalThis.OffscreenCanvas = originalOffscreenCanvas;
    globalThis.createImageBitmap = originalCreateImageBitmap;
  });

  test.each<[string, string, string]>([
    ["non-images", "report.pdf", "application/pdf"],
    ["SVGs (the vector would be destroyed during re-encoding)", "logo.svg", "image/svg+xml"],
    ["GIFs (the animation would collapse to a single frame)", "anim.gif", "image/gif"],
  ])("leaves %s unchanged", async (_name, fileName, type) => {
    stubImageApis();
    const file = largeFile(fileName, type);
    expect(await resizeImageBeforeUpload(file)).toBe(file);
  });

  test("leaves the image unchanged when OffscreenCanvas is unavailable", async () => {
    // @ts-expect-error simulate a browser without OffscreenCanvas support
    globalThis.OffscreenCanvas = undefined;
    const file = fileOf("photo.jpg", "image/jpeg");
    expect(await resizeImageBeforeUpload(file)).toBe(file);
  });

  test("scales down to maxEdge and preserves the aspect ratio", async () => {
    const { canvasSizes } = stubImageApis({ size: { height: 2000, width: 4000 } });
    const result = await resizeImageBeforeUpload(largeFile("photo.jpg", "image/jpeg"), 2560);
    expect(canvasSizes.at(-1)).toEqual([2560, 1280]);
    expect(result.name).toBe("photo.jpg");
    expect(result.type).toBe("image/jpeg");
  });

  test("converts non-preservable formats to jpeg and adjusts the extension", async () => {
    stubImageApis({ convertToBlob: async (opts) => new Blob(["x"], { type: opts.type }) });
    const result = await resizeImageBeforeUpload(largeFile("photo.heic", "image/heic"));
    expect(result.name).toBe("photo.jpg");
    expect(result.type).toBe("image/jpeg");
  });

  test("releases the bitmap when no 2d context is available and returns the original", async () => {
    const { bitmap } = stubImageApis({ getContext: () => null });
    const file = largeFile("photo.jpg", "image/jpeg");
    expect(await resizeImageBeforeUpload(file)).toBe(file);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
  });

  // A browser without webp encoding silently falls back to png (spec behavior of convertToBlob):
  // naming must follow the blob, or a ".webp" file ends up holding png bytes.
  test("names after the actually generated Blob type, not the requested one", async () => {
    stubImageApis({ convertToBlob: async () => new Blob(["x"], { type: "image/png" }) });
    const result = await resizeImageBeforeUpload(largeFile("photo.webp", "image/webp"));
    expect(result.name).toBe("photo.png");
    expect(result.type).toBe("image/png");
  });

  // A small palette-optimized PNG can come back from a canvas as a bigger full-RGBA blob.
  test("leaves an already optimized image unchanged if re-encoding would make it larger", async () => {
    const larger = new Blob(["x".repeat(2000)], { type: "image/png" });
    stubImageApis({ convertToBlob: async () => larger });
    const file = fileOf("photo.png", "image/png");
    const result = await resizeImageBeforeUpload(file);
    expect(result).toBe(file);
    expect(result.size).toBeLessThanOrEqual(file.size);
  });

  test("falls back to the original file on decode errors", async () => {
    stubImageApis({
      decode: async () => {
        throw new Error("unsupported format");
      },
    });
    const file = fileOf("photo.heic", "image/heic");
    expect(await resizeImageBeforeUpload(file)).toBe(file);
  });
});

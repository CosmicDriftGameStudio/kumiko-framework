// Real sharp roundtrips — no mocked pipeline. Fixtures are built with
// `sharp({ create: {...} })` so every case decodes real bytes end-to-end.

import { describe, expect, test } from "bun:test";
import type {
  ResolvedOverlayLayer,
  VariantSpec,
} from "@cosmicdrift/kumiko-types/derivatives-types";
import jsQR from "jsqr";
import sharp from "sharp";
import { imageMetadata, renderImage } from "../render.ts";

async function jpegFixture(
  width: number,
  height: number,
  color = { r: 200, g: 40, b: 40 },
): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } })
    .jpeg()
    .toBuffer();
}

async function orientedJpegFixture(width: number, height: number, orientation: number) {
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 40 } } })
    .jpeg()
    .withMetadata({ orientation })
    .toBuffer();
}

async function pngFixture(
  width: number,
  height: number,
  color = { r: 40, g: 120, b: 200 },
): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer();
}

// Minimal well-formed SVG, valid input for sharp/librsvg — used to prove the
// renderer rejects it by sniffing bytes, not by trusting a declared mimeType.
const SVG_BYTES = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>',
);

// Real bytes just need to decode — the test is about the declared
// "image/bmp" mimeType having no entry in the source-format encoder map, not
// about the actual pixel format.
async function unmappedFormatFixture(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 100, g: 100, b: 100 } },
  })
    .tiff()
    .toBuffer();
}

// Two flat-colour halves straddled by the blur test's region, so blurring
// mixes visibly detectable pixels at the boundary without needing synthetic
// noise texture inside an otherwise-flat fixture.
async function twoColorPngFixture(width: number, height: number): Promise<Buffer> {
  const left = { r: 220, g: 20, b: 20 };
  const right = { r: 20, g: 20, b: 220 };
  const rightHalf = await sharp({
    create: { width: width / 2, height, channels: 3, background: right },
  })
    .png()
    .toBuffer();
  return sharp({ create: { width, height, channels: 3, background: left } })
    .composite([{ input: rightHalf, left: width / 2, top: 0 }])
    .png()
    .toBuffer();
}

// composite() promotes the output to include an alpha channel even when
// every input was opaque RGB — read the channel count back instead of
// assuming it, or the byte offsets below silently point at the wrong pixel.
async function rawPixel(buffer: Uint8Array, x: number, y: number) {
  const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
  const offset = (y * info.width + x) * info.channels;
  return Array.from(data.subarray(offset, offset + info.channels));
}

const metaOf = (buffer: Uint8Array) => sharp(buffer).metadata();
const renderedMeta = async (input: Uint8Array, spec: VariantSpec, mimeType = "image/jpeg") =>
  metaOf(await renderImage(input, spec, mimeType));

describe("renderImage — resize/fit", () => {
  test.each<[string, VariantSpec, number, number]>([
    ["maxEdge + cover produces an exact square", { maxEdge: 160, fit: "cover" }, 160, 160],
    ["size + inside keeps ratio", { size: { width: 200, height: 200 }, fit: "inside" }, 200, 100],
    ["contain pads to the box", { size: { width: 100, height: 100 }, fit: "contain" }, 100, 100],
    ["inside with a larger maxEdge never enlarges", { maxEdge: 4000, fit: "inside" }, 400, 200],
  ])("%s", async (_name, spec, width, height) => {
    const meta = await renderedMeta(await jpegFixture(400, 200), spec);
    expect(meta.width).toBe(width);
    expect(meta.height).toBe(height);
  });
});

describe("renderImage — format contract", () => {
  test.each<[string, VariantSpec, string, "jpeg" | "webp"]>([
    ["without spec.format the source format stays", { maxEdge: 100 }, "image/jpeg", "jpeg"],
    ["spec.format switches format", { maxEdge: 100, format: "webp" }, "image/jpeg", "webp"],
    ["the image/jpg upload alias is accepted", { maxEdge: 100 }, "image/jpg", "jpeg"],
  ])("%s", async (_name, spec, mimeType, format) => {
    const meta = await renderedMeta(await jpegFixture(400, 200), spec, mimeType);
    expect(meta.format).toBe(format);
  });
});

describe("renderImage — EXIF", () => {
  test("all EXIF is stripped from the output", async () => {
    const input = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 10, g: 10, b: 10 } },
    })
      .jpeg()
      .withExif({ IFD0: { Copyright: "kumiko-test" } })
      .toBuffer();

    expect((await renderedMeta(input, { maxEdge: 100 })).exif).toBeUndefined();
  });

  test("EXIF orientation is applied (dimensions swap) then normalized away", async () => {
    const meta = await renderedMeta(await orientedJpegFixture(400, 200, 6), {});
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(400);
  });
});

async function expectChanged(actual: Uint8Array, baseline: Uint8Array, x: number, y: number) {
  expect(await rawPixel(actual, x, y)).not.toEqual(await rawPixel(baseline, x, y));
}

async function expectUnchanged(actual: Uint8Array, baseline: Uint8Array, x: number, y: number) {
  expect(await rawPixel(actual, x, y)).toEqual(await rawPixel(baseline, x, y));
}

describe("renderImage — blurRegions", () => {
  test("burns blur into the region, leaves the rest byte-identical", async () => {
    const input = await twoColorPngFixture(200, 200);
    const baseline = await renderImage(input, {}, "image/png");
    const spec: VariantSpec = { blurRegions: [{ x: 0.35, y: 0.25, width: 0.3, height: 0.5 }] };
    const blurred = await renderImage(input, spec, "image/png");

    // Region centre sits on the red/blue boundary, so blur mixes the two colours there.
    await expectChanged(blurred, baseline, 100, 100);
    // Far outside the region: composite never touched these pixels.
    await expectUnchanged(blurred, baseline, 10, 10);
  });

  test("two disjoint regions are blurred at their own offset, the gap stays untouched", async () => {
    const input = await twoColorPngFixture(200, 200);
    const baseline = await renderImage(input, {}, "image/png");
    const blurRegions = [
      { x: 0.35, y: 0.05, width: 0.3, height: 0.3 },
      { x: 0.35, y: 0.65, width: 0.3, height: 0.3 },
    ];
    const blurred = await renderImage(input, { blurRegions }, "image/png");

    await expectChanged(blurred, baseline, 100, 45);
    await expectChanged(blurred, baseline, 100, 155);
    await expectUnchanged(blurred, baseline, 100, 100);
    await expectUnchanged(blurred, baseline, 10, 10);
  });

  test("a JPEG source with blurRegions stays JPEG at the source size", async () => {
    const meta = await renderedMeta(await jpegFixture(120, 80), {
      blurRegions: [{ x: 0.1, y: 0.1, width: 0.5, height: 0.5 }],
    });
    expect(meta.format).toBe("jpeg");
    expect(meta.width).toBe(120);
    expect(meta.height).toBe(80);
  });

  test("alpha outside a blurred region survives the raw intermediate", async () => {
    const background = { r: 10, g: 200, b: 10, alpha: 0.5 };
    const input = await sharp({ create: { width: 100, height: 100, channels: 4, background } })
      .png()
      .toBuffer();
    const baseline = await renderImage(input, {}, "image/png");
    const blurred = await renderImage(
      input,
      { blurRegions: [{ x: 0.5, y: 0.5, width: 0.4, height: 0.4 }] },
      "image/png",
    );
    expect((await metaOf(blurred)).hasAlpha).toBe(true);
    await expectUnchanged(blurred, baseline, 5, 5);
  });
});

describe("renderImage — validation", () => {
  const sixtyFiveRegions = Array.from({ length: 65 }, () => ({
    x: 0.1,
    y: 0.1,
    width: 0.1,
    height: 0.1,
  }));

  test.each<[string, VariantSpec, RegExp]>([
    ["blur sigma below sharp's range", { blur: 0.1 }, /blur sigma/],
    ["quality out of range", { quality: 0 }, /quality/],
    ["blurRegions beyond the cap", { blurRegions: sixtyFiveRegions }, /blurRegions/],
    ["size beyond MAX_OUTPUT_EDGE", { size: { width: 50000, height: 50000 } }, /size\.width/],
    ["maxEdge beyond MAX_OUTPUT_EDGE", { maxEdge: 50000 }, /maxEdge/],
    // 0 must not be silently ignored by the resize branch's truthiness check
    ["maxEdge: 0", { maxEdge: 0 }, /maxEdge/],
    ["a non-integer size.width", { size: { width: 100.5, height: 100 } }, /size\.width/],
  ])("%s throws", async (_name, spec, message) => {
    const input = await jpegFixture(50, 50);
    await expect(renderImage(input, spec, "image/jpeg")).rejects.toThrow(message);
  });

  test("real SVG bytes are rejected even with a spoofed sourceMimeType", async () => {
    await expect(renderImage(SVG_BYTES, {}, "image/jpeg")).rejects.toThrow(/svg/i);
  });

  test("real PNG bytes with a spoofed sourceMimeType encode as the declared type", async () => {
    const meta = await renderedMeta(await pngFixture(50, 50), {});
    expect(meta.format).toBe("jpeg");
  });

  test("a mimeType with no encoder mapping throws unless spec.format is set", async () => {
    const input = await unmappedFormatFixture(50, 50);
    await expect(renderImage(input, {}, "image/bmp")).rejects.toThrow(/no output encoder/);
    expect((await renderedMeta(input, { format: "webp" }, "image/bmp")).format).toBe("webp");
  });

  test("an inherited Object.prototype key as mimeType throws, is no encoder", async () => {
    // Without an Object.hasOwn guard, "constructor" would resolve to Object.
    const input = await unmappedFormatFixture(50, 50);
    await expect(renderImage(input, {}, "constructor")).rejects.toThrow(/no output encoder/);
  });

  test("64 blurRegions (at the cap) is accepted", async () => {
    const input = await jpegFixture(200, 200);
    const blurRegions = Array.from({ length: 64 }, (_, i) => ({
      x: 0.01 * i,
      y: 0.01 * i,
      width: 0.01,
      height: 0.01,
    }));
    await expect(renderImage(input, { blurRegions }, "image/jpeg")).resolves.toBeTruthy();
  });

  test("image/png ignores spec.quality instead of lossy palette quantization", async () => {
    const input = await pngFixture(50, 50);
    const withQuality = await renderImage(input, { quality: 10 }, "image/png");
    const withoutQuality = await renderImage(input, {}, "image/png");
    expect((await metaOf(withQuality)).format).toBe("png");
    expect(Buffer.compare(withQuality, withoutQuality)).toBe(0);
  });
});

// jsQR proves the QR survives resize + a lossy re-encode, not just that it was placed.
async function decodeQr(buffer: Uint8Array): Promise<string | null> {
  const { data, info } = await sharp(buffer)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const result = jsQR(new Uint8ClampedArray(data), info.width, info.height);
  return result?.data ?? null;
}

async function tinyImageOverlayBase64(
  width: number,
  height: number,
  color: { r: number; g: number; b: number },
): Promise<string> {
  const buffer = await sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer();
  return buffer.toString("base64");
}

const OVERLAY_COLOR = { r: 10, g: 200, b: 10 };
const TINY_IMAGE = await tinyImageOverlayBase64(10, 10, { r: 1, g: 1, b: 1 });
const QR_URL = "https://example.com/v/abc123";

type ImageLayer = Extract<ResolvedOverlayLayer, { kind: "image" }>;

const imageLayer = (
  widthPct: number,
  overrides: Partial<ImageLayer> = {},
): ResolvedOverlayLayer => ({
  kind: "image",
  imageBase64: TINY_IMAGE,
  widthPct,
  gravity: "center",
  ...overrides,
});
const qrLayer = (widthPct: number, data = QR_URL): ResolvedOverlayLayer => ({
  kind: "qr",
  data,
  widthPct,
  gravity: "center",
});

async function rawImage(buffer: Uint8Array) {
  const { data, info } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
  const isOverlayAt = (x: number, y: number) => {
    const offset = (y * info.width + x) * info.channels;
    return (
      data[offset] === OVERLAY_COLOR.r &&
      data[offset + 1] === OVERLAY_COLOR.g &&
      data[offset + 2] === OVERLAY_COLOR.b
    );
  };
  return { info, isOverlayAt };
}

describe("renderImage — overlays", () => {
  test("a qr overlay is actually scannable after resize + a lossy re-encode", async () => {
    const output = await renderImage(
      await jpegFixture(800, 800),
      {
        maxEdge: 400,
        format: "webp",
        resolvedOverlays: [{ ...qrLayer(0.4), gravity: "south-east" }],
      },
      "image/jpeg",
    );
    expect(await decodeQr(output)).toBe(QR_URL);
  });

  test("an unresolved `overlays` field is inert, only `resolvedOverlays` composites", async () => {
    const input = await jpegFixture(400, 400);
    const spec: VariantSpec = {
      overlays: [{ kind: "qr", dataToken: "vehicle-1", widthPct: 0.4, gravity: "center" }],
    };
    const output = await renderImage(input, spec, "image/jpeg");
    const baseline = await renderImage(input, {}, "image/jpeg");
    expect(Buffer.compare(output, baseline)).toBe(0);
  });

  test("the overlay width is the same fraction of the output at two aspect ratios", async () => {
    // PNG in and out: the fraction assertion needs exact pixel equality.
    const input = await pngFixture(800, 800, { r: 250, g: 250, b: 250 });
    const imageBase64 = await tinyImageOverlayBase64(40, 40, OVERLAY_COLOR);
    const layer = imageLayer(0.25, { imageBase64, gravity: "south-east" });

    async function overlayPixelWidth(width: number, height: number): Promise<number> {
      const output = await renderImage(
        input,
        { size: { width, height }, fit: "cover", resolvedOverlays: [layer] },
        "image/png",
      );
      const { isOverlayAt } = await rawImage(output);
      for (let x = 0; x < width; x++) {
        if (isOverlayAt(x, height - 1)) return width - x;
      }
      throw new Error("overlay color not found in bottom row");
    }

    expect(await overlayPixelWidth(640, 360)).toBe(Math.round(640 * 0.25));
    expect(await overlayPixelWidth(400, 400)).toBe(Math.round(400 * 0.25));
  });

  test("a square overlay on a wide output is clamped to the output height", async () => {
    // widthPct alone asks for 800x800 on 1600x400, which sharp's composite() rejects.
    const outputWidth = 1600;
    const outputHeight = 400;
    const input = await pngFixture(outputWidth, outputHeight, { r: 250, g: 250, b: 250 });
    const imageBase64 = await tinyImageOverlayBase64(100, 100, OVERLAY_COLOR);
    const layer = imageLayer(0.5, { imageBase64 });

    const output = await renderImage(input, { resolvedOverlays: [layer] }, "image/png");
    const { info, isOverlayAt } = await rawImage(output);

    const centerX = Math.floor(info.width / 2);
    let minY = info.height;
    let maxY = -1;
    for (let y = 0; y < info.height; y++) {
      if (isOverlayAt(centerX, y)) {
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }

    expect(maxY).toBeGreaterThan(-1);
    expect(maxY - minY + 1).toBeLessThanOrEqual(outputHeight);
  });

  const svgLayer = imageLayer(0.3, {
    imageBase64: Buffer.from(SVG_BYTES).toString("base64"),
  });
  const nineLayers = Array.from({ length: 9 }, () => imageLayer(0.1, { imageBase64: "" }));
  const oversized = Buffer.alloc(513 * 1024, 1).toString("base64");
  const northWest = { gravity: "north-west" } as const;

  test.each<[string, ResolvedOverlayLayer[], RegExp]>([
    ["an SVG overlay layer (like a source SVG)", [svgLayer], /svg/i],
    ["more than MAX_OVERLAY_LAYERS", nineLayers, /overlays has 9 entries/],
    ["widthPct outside (0, 1]", [imageLayer(1.5)], /widthPct/],
    [
      "marginPct outside [0, 0.5)",
      [imageLayer(0.2, { marginPct: 0.5, ...northWest })],
      /marginPct/,
    ],
    [
      "a non-finite marginPct",
      [imageLayer(0.2, { marginPct: Number.NaN, ...northWest })],
      /marginPct/,
    ],
    [
      "qr data beyond MAX_QR_DATA_LENGTH",
      [qrLayer(0.3, "x".repeat(1025))],
      /qr overlay data length/,
    ],
    ["empty qr data", [qrLayer(0.3, "")], /qr overlay data length/],
    [
      "an image beyond MAX_OVERLAY_IMAGE_BYTES",
      [imageLayer(0.3, { imageBase64: oversized })],
      /overlay image is/,
    ],
  ])("%s throws", async (_name, resolvedOverlays, message) => {
    const input = await jpegFixture(200, 200);
    await expect(renderImage(input, { resolvedOverlays }, "image/jpeg")).rejects.toThrow(message);
  });

  test("a qr overlay on a flat output is checked against the output height too", async () => {
    const input = await pngFixture(1600, 120);
    await expect(
      renderImage(input, { resolvedOverlays: [qrLayer(0.5)] }, "image/png"),
    ).rejects.toThrow(/below the 160px minimum/);
  });

  test("a qr overlay below MIN_QR_PIXEL_WIDTH throws, not an unscannable image", async () => {
    const input = await jpegFixture(200, 200);
    await expect(
      renderImage(input, { maxEdge: 200, resolvedOverlays: [qrLayer(0.05)] }, "image/jpeg"),
    ).rejects.toThrow(/below the 160px minimum/);
  });

  test("an overlay does not add a lossy generation outside the overlay area", async () => {
    // Deterministic pseudo-noise: a flat image would hide recompression loss.
    const raw = Buffer.alloc(400 * 400 * 3);
    let seed = 12345;
    for (let i = 0; i < raw.length; i++) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      raw[i] = (seed >> 16) & 0xff;
    }
    const noisy = await sharp(raw, { raw: { width: 400, height: 400, channels: 3 } })
      .jpeg({ quality: 90 })
      .toBuffer();
    const layer = imageLayer(0.1, {
      imageBase64: await tinyImageOverlayBase64(40, 40, { r: 0, g: 0, b: 0 }),
      gravity: "south-east",
    });

    const plain = await renderImage(noisy, { quality: 100 }, "image/jpeg");
    const overlaid = await renderImage(
      noisy,
      { quality: 100, resolvedOverlays: [layer] },
      "image/jpeg",
    );

    // Top-left is far from the south-east overlay: the pixels must match the plain render.
    const crop = (buf: Uint8Array) =>
      sharp(buf).extract({ left: 0, top: 0, width: 200, height: 200 }).raw().toBuffer();
    const [a, b] = [await crop(plain), await crop(overlaid)];
    let maxDiff = 0;
    for (let i = 0; i < a.length; i++)
      maxDiff = Math.max(maxDiff, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
    expect(maxDiff).toBeLessThanOrEqual(2);
  });
});

describe("imageMetadata", () => {
  test("returns width/height/format", async () => {
    const meta = await imageMetadata(await jpegFixture(320, 240));
    expect(meta).toEqual({ width: 320, height: 240, format: "jpeg" });
  });

  test("returns auto-oriented dimensions for EXIF orientation 6", async () => {
    const meta = await imageMetadata(await orientedJpegFixture(400, 200, 6));
    expect(meta.width).toBe(200);
    expect(meta.height).toBe(400);
  });
});

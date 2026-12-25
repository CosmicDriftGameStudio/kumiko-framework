import { describe, expect, test } from "bun:test";
import { downscaleImageFile, fitWithin, photoFileName } from "../downscale-image.ts";

describe("fitWithin", () => {
  test("leaves images within the limit untouched", () => {
    expect(fitWithin(1600, 1200, 2048)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(2048, 2048, 2048)).toEqual({ width: 2048, height: 2048 });
  });

  test("scales a wide image by its longer edge and keeps the aspect ratio", () => {
    expect(fitWithin(4096, 3072, 2048)).toEqual({ width: 2048, height: 1536 });
  });

  test("scales a tall image by its height", () => {
    expect(fitWithin(3000, 6000, 2048)).toEqual({ width: 1024, height: 2048 });
  });

  test("rounds and never collapses a dimension to zero", () => {
    expect(fitWithin(10000, 3, 2048)).toEqual({ width: 2048, height: 1 });
    expect(fitWithin(3001, 4001, 2048)).toEqual({ width: 1536, height: 2048 });
  });
});

describe("photoFileName", () => {
  test("uses a filename-safe ISO timestamp", () => {
    expect(photoFileName(Temporal.Instant.from("2026-09-30T12:34:56.789Z"))).toBe(
      "photo-2026-09-30T12-34-56-789Z.jpg",
    );
  });
});

describe("downscaleImageFile", () => {
  test("paints a white backdrop before the image and keeps the file's name stem", async () => {
    const drawn: string[] = [];
    const context = {
      fillStyle: "",
      fillRect: () => drawn.push(`fill ${context.fillStyle}`),
      drawImage: () => drawn.push("image"),
    };
    const stubs = {
      createImageBitmap: async () => ({ width: 4096, height: 2048, close: () => {} }),
      document: {
        createElement: () => ({
          getContext: () => context,
          toBlob: (done: (blob: Blob) => void) => done(new Blob(["jpeg"])),
        }),
      },
    };
    const originals = Object.keys(stubs).map(
      (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
    );
    for (const [name, value] of Object.entries(stubs)) {
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    }
    try {
      const result = await downscaleImageFile(
        new File(["png"], "invoice-may.png", { type: "image/png" }),
      );
      expect(result.name).toBe("invoice-may.jpg");
      expect(result.type).toBe("image/jpeg");
      expect(drawn).toEqual(["fill #fff", "image"]);
    } finally {
      for (const [name, descriptor] of originals) {
        if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
        else Object.defineProperty(globalThis, name, descriptor);
      }
    }
  });
});

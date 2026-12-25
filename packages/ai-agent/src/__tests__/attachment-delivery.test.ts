import { describe, expect, test } from "bun:test";
import { effectiveAttachmentTypes, resolveAttachmentDelivery } from "../attachments.ts";

const PDF = "application/pdf";
const NONE: ReadonlySet<string> = new Set();
const PDF_SET: ReadonlySet<string> = new Set([PDF]);

describe("resolveAttachmentDelivery", () => {
  test("native beats tool", () => {
    expect(
      resolveAttachmentDelivery({
        mimeType: PDF,
        providerInputMimeTypes: [PDF],
        ingestibleMimeTypes: NONE,
        toolReadableMimeTypes: PDF_SET,
      }),
    ).toBe("native");
  });

  test("ingest beats tool", () => {
    expect(
      resolveAttachmentDelivery({
        mimeType: PDF,
        providerInputMimeTypes: ["image/png"],
        ingestibleMimeTypes: PDF_SET,
        toolReadableMimeTypes: PDF_SET,
      }),
    ).toBe("ingest");
  });

  test("tool when neither the provider nor ingest reads it", () => {
    expect(
      resolveAttachmentDelivery({
        mimeType: PDF,
        providerInputMimeTypes: ["image/png"],
        ingestibleMimeTypes: NONE,
        toolReadableMimeTypes: PDF_SET,
      }),
    ).toBe("tool");
  });

  test("undefined without a tool set", () => {
    expect(
      resolveAttachmentDelivery({
        mimeType: PDF,
        providerInputMimeTypes: ["image/png"],
        ingestibleMimeTypes: NONE,
        toolReadableMimeTypes: NONE,
      }),
    ).toBeUndefined();
  });
});

describe("effectiveAttachmentTypes", () => {
  test("tags a tool-readable PDF as tool for an image-only provider", () => {
    const types = effectiveAttachmentTypes(["image/png"], NONE, PDF_SET);
    expect(types.find((type) => type.extension === "pdf")?.delivery).toBe("tool");
    expect(types.find((type) => type.extension === "png")?.delivery).toBe("native");
  });

  test("drops the PDF without a tool set", () => {
    const types = effectiveAttachmentTypes(["image/png"]);
    expect(types.some((type) => type.extension === "pdf")).toBe(false);
  });
});

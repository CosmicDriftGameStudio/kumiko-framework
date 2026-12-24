import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";

export const PRINTED = Buffer.from("%PDF-1.4 rendered statement");

// Stands in for renderer-puppeteer-client and records what the mail asked to print.
export const printed: { slug: string; locale: string; variables: unknown }[] = [];
export const recordingPrinter = defineFeature("recording-printer", (r) => {
  r.requires({ features: ["renderer-foundation"] });
  r.applyExtension({
    name: "renderer",
    entity: "recording-printer",
    kinds: ["document-pdf"] as const,
    render: async (request) => {
      if (request.kind !== "document-pdf") throw new Error(`unexpected kind ${request.kind}`);
      const { slug, locale, variables } = request.payload;
      printed.push({ slug, locale, variables });
      return {
        kind: "document-pdf",
        pdfBytes: PRINTED,
        pageCount: 1,
        sizeBytes: PRINTED.length,
        fileName: `${slug}.pdf`,
      };
    },
  });
});

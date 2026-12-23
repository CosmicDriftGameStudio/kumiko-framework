import { describe, expect, test } from "bun:test";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { extractText, getDocumentProxy } from "unpdf";
import {
  collectRendererPlugins,
  createRendererFoundationFeature,
  selectRendererPlugin,
} from "../../renderer-foundation/index.ts";
import { createTemplateResolverFeature } from "../../template-resolver/feature.ts";
import { createRendererPdfFeature } from "../feature.ts";

const TENANT = "11111111-1111-4111-8111-111111111111" as TenantId;

const stack = setupTestStackForSuite(() => ({
  features: [
    createTemplateResolverFeature(),
    createRendererFoundationFeature(),
    createRendererPdfFeature(),
  ],
}));

describe("renderer-pdf :: mounted next to renderer-foundation", () => {
  test("the plugin serves document-pdf and renders through the real registry", async () => {
    const renderer = selectRendererPlugin(collectRendererPlugins(stack.registry), "document-pdf");

    const response = await renderer.render(
      {
        kind: "document-pdf",
        payload: {
          slug: "table",
          locale: "de",
          variables: {
            title: "Stack-Test",
            columns: [{ header: "Name" }],
            rows: [["Müller"]],
          },
        },
      },
      { db: stack.db, registry: stack.registry, tenantId: TENANT },
    );

    expect(renderer.name).toBe("pdf");
    if (response.kind !== "document-pdf") throw new Error("expected document-pdf response");
    const proxy = await getDocumentProxy(new Uint8Array(response.pdfBytes));
    const { text } = await extractText(proxy, { mergePages: true });
    expect(text).toContain("Stack-Test");
    expect(text).toContain("Müller");
  });
});

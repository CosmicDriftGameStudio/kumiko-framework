import { describe, expect, test } from "bun:test";
import { TEMPLATE_IMPORT_INVALID_REQUEST_KEY } from "../../template-import/constants.ts";
import { handleImportTemplateAction } from "../template-import-request.ts";

describe("import-template client action", () => {
  test.each([
    ["an empty payload", {}],
    ["a missing title", { slug: "invoice", locale: "de" }],
    ["a blank slug", { slug: " ", locale: "de", title: "Invoice" }],
    ["a non-string locale", { slug: "invoice", locale: 5, title: "Invoice" }],
  ])("rejects %s with the i18n key", async (_name, payload) => {
    expect(await handleImportTemplateAction(payload)).toEqual({
      ok: false,
      message: TEMPLATE_IMPORT_INVALID_REQUEST_KEY,
    });
  });
});

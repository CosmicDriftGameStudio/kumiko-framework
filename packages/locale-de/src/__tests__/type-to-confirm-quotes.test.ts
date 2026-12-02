import { describe, expect, test } from "bun:test";
import { localeDeBundle } from "../strings";
import { rendererEnCatalog } from "./en-catalog-renderer.ts";

describe("typeToConfirm text", () => {
  test("German quotes the value in German quotation marks", () => {
    expect(localeDeBundle["kumiko.dialog.typeToConfirm"]).toBe("Zum Bestätigen „{value}“ eingeben");
  });

  test("English quotes the value in curly quotation marks", () => {
    expect(rendererEnCatalog["kumiko.dialog.typeToConfirm"]).toBe("Type “{value}” to confirm");
  });
});

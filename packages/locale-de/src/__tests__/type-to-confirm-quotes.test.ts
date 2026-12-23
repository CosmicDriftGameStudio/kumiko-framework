import { describe, expect, test } from "bun:test";
import { localeDeBundle } from "../strings";

describe("typeToConfirm text", () => {
  test("German quotes the value in German quotation marks", () => {
    expect(localeDeBundle["kumiko.dialog.typeToConfirm"]).toBe("Zum Bestätigen „{value}“ eingeben");
  });
});

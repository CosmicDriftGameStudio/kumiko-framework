import { describe, expect, test } from "bun:test";
import { createRegistry } from "@cosmicdrift/kumiko-framework/engine";
import { createTemplateContextResolver } from "../template-context.ts";

describe("createTemplateContextResolver defaultLocale", () => {
  test.each(["de_DE ", "german", ""])("rejects the invalid locale tag %p at boot", (tag) => {
    expect(() => createTemplateContextResolver(createRegistry([]), tag)).toThrow(
      /not a valid locale tag/,
    );
  });

  test("accepts a valid tag and an absent default", () => {
    expect(
      createTemplateContextResolver(createRegistry([]), "pt-BR").withoutLookup(undefined).locale,
    ).toBe("pt-BR");
    expect(
      createTemplateContextResolver(createRegistry([]), undefined).withoutLookup(undefined).locale,
    ).toBe("en");
  });
});

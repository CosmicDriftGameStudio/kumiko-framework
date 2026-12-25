import { describe, expect, test } from "bun:test";
import {
  firstImageOf,
  imageAtOf,
  importResultOf,
  templateDraftOf,
} from "../template-import-result.ts";

describe("importResultOf", () => {
  test("reads a valid result", () => {
    const data = {
      attachmentId: "att-1",
      templateId: "tpl-1",
      keptAsFixedText: ["a"],
      notReproducible: [],
    };
    expect(importResultOf(data)).toEqual(data);
  });

  test.each([
    ["no object", "x"],
    ["missing templateId", { attachmentId: "a", keptAsFixedText: [], notReproducible: [] }],
    [
      "list with a non-string",
      { attachmentId: "a", templateId: "t", keptAsFixedText: [1], notReproducible: [] },
    ],
    ["missing lists", { attachmentId: "a", templateId: "t" }],
  ])("rejects %s", (_name, data) => {
    expect(importResultOf(data)).toBeNull();
  });
});

describe("firstImageOf", () => {
  test("returns the first image", () => {
    expect(
      firstImageOf({
        agentImages: [
          { mimeType: "image/png", data: "AAA" },
          { mimeType: "x", data: "B" },
        ],
      }),
    ).toEqual({ mimeType: "image/png", data: "AAA" });
  });

  test.each([
    ["empty list", { agentImages: [] }],
    ["no list", {}],
    ["broken entry", { agentImages: [{ mimeType: "image/png" }] }],
    ["no object", null],
  ])("is undefined for %s", (_name, data) => {
    expect(firstImageOf(data)).toBeUndefined();
  });
});

describe("imageAtOf", () => {
  const data = {
    agentImages: [
      { mimeType: "image/png", data: "AAA" },
      { mimeType: "image/png", data: "BBB" },
    ],
  };

  test("returns the image at the index", () => {
    expect(imageAtOf(data, 1)).toEqual({ mimeType: "image/png", data: "BBB" });
  });

  test("is undefined past the end", () => {
    expect(imageAtOf(data, 2)).toBeUndefined();
  });
});

describe("templateDraftOf", () => {
  test("reads a draft and defaults the variable schema", () => {
    expect(templateDraftOf({ slug: "s", locale: "de", content: "{}", meta: { a: 1 } })).toEqual({
      slug: "s",
      locale: "de",
      content: "{}",
      meta: { a: 1 },
      variableSchema: {},
    });
  });

  test("leaves meta out when it is null", () => {
    const draft = templateDraftOf({ slug: "s", locale: "de", content: "{}", meta: null });
    expect(draft).not.toBeNull();
    expect(draft && "meta" in draft).toBe(false);
  });

  test("parses meta and variable schema stored as JSON text", () => {
    const draft = templateDraftOf({
      slug: "s",
      locale: "de",
      content: "{}",
      meta: '{"paper":"a4"}',
      variableSchema: '{"name":{"type":"string"}}',
    });
    expect(draft?.meta).toEqual({ paper: "a4" });
    expect(draft?.variableSchema).toEqual({ name: { type: "string" } });
  });

  test("rejects a draft without content", () => {
    expect(templateDraftOf({ slug: "s", locale: "de" })).toBeNull();
  });
});

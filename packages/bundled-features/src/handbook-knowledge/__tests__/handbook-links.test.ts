import { describe, expect, test } from "bun:test";
import { handbookHrefRewriter } from "../handbook-links.ts";
import { parseHandbookHref } from "../web/handbook-links.ts";

describe("handbookHrefRewriter", () => {
  const fromProcess = handbookHrefRewriter("process");
  const fromScreen = handbookHrefRewriter("screen");

  test("screen links point at the screen page id", () => {
    expect(fromProcess("../masken/lease-detail.md")).toBe("#handbook:lease-detail");
    expect(fromScreen("../masken/contact-detail.md")).toBe("#handbook:contact-detail");
  });

  test("process links point at prozess-<slug>", () => {
    expect(fromScreen("../prozesse/mieter.md")).toBe("#handbook:prozess-mieter");
    expect(fromProcess("../prozesse/mieter.md")).toBe("#handbook:prozess-mieter");
  });

  test("a bare <slug>.md resolves inside the folder of the page that carries it", () => {
    expect(fromProcess("mieter.md")).toBe("#handbook:prozess-mieter");
    expect(fromProcess("./mieter.md")).toBe("#handbook:prozess-mieter");
    expect(fromScreen("lease-list.md")).toBe("#handbook:lease-list");
  });

  test("the anchor survives behind the page id", () => {
    expect(fromProcess("../masken/lease-detail.md#kopf")).toBe("#handbook:lease-detail/kopf");
    expect(fromProcess("mieter.md#schritte")).toBe("#handbook:prozess-mieter/schritte");
  });

  test("pure anchors, external links and unknown paths stay as they are", () => {
    expect(fromProcess("#schritte")).toBe("#schritte");
    expect(fromProcess("https://example.com/a.md")).toBe("https://example.com/a.md");
    expect(fromProcess("mailto:a@example.com")).toBe("mailto:a@example.com");
    expect(fromProcess("//cdn.example.com/x.md")).toBe("//cdn.example.com/x.md");
    expect(fromProcess("bild.png")).toBe("bild.png");
  });
});

describe("parseHandbookHref", () => {
  test("splits page id and anchor", () => {
    expect(parseHandbookHref("#handbook:lease-detail")).toEqual({ pageId: "lease-detail" });
    expect(parseHandbookHref("#handbook:lease-detail/kopf")).toEqual({
      pageId: "lease-detail",
      anchor: "kopf",
    });
  });

  test("anything else is not a handbook link", () => {
    expect(parseHandbookHref("#kopf")).toBeUndefined();
    expect(parseHandbookHref("#handbook:")).toBeUndefined();
    expect(parseHandbookHref("https://example.com")).toBeUndefined();
  });
});

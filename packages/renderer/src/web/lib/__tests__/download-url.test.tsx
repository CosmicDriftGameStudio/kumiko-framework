// DOM test: bunfig.dom.toml picks up *.test.tsx.
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { downloadUrlAsFile } from "../download-url.ts";

describe("downloadUrlAsFile", () => {
  let clicked: { href: string; target: string; download: string; rel: string }[] = [];
  let clickSpy: ReturnType<typeof spyOn> | undefined;

  beforeEach(() => {
    clicked = [];
    clickSpy = spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({
        href: this.href,
        target: this.target,
        download: this.download,
        rel: this.rel,
      });
    });
  });
  afterEach(() => clickSpy?.mockRestore());

  test("a same-origin path downloads in place", () => {
    downloadUrlAsFile("a.pdf", "/api/files/link/abc");
    expect(clicked).toHaveLength(1);
    expect(clicked[0]?.target).toBe("");
    expect(clicked[0]?.download).toBe("a.pdf");
  });

  test("a foreign origin opens in a new tab so the app page stays", () => {
    downloadUrlAsFile("a.pdf", "https://cdn.example.com/a.pdf");
    expect(clicked[0]?.target).toBe("_blank");
    expect(clicked[0]?.rel).toBe("noopener noreferrer");
    expect(clicked[0]?.href).toBe("https://cdn.example.com/a.pdf");
  });
});

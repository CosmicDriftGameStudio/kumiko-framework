import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { writeStaticHtmlPages } from "../static-html-pages.ts";
import { tempDirForEachTest } from "./captured-io.ts";

describe("writeStaticHtmlPages", () => {
  const outDir = tempDirForEachTest();

  test("writes index.html per page, root and nested", async () => {
    await writeStaticHtmlPages(outDir.path(), [
      { path: "", html: "<h1>root</h1>" },
      { path: "de/features", html: "<h1>Funktionen äöü</h1>" },
    ]);
    expect(await readFile(outDir.path("index.html"), "utf-8")).toBe("<h1>root</h1>");
    expect(await readFile(outDir.path("de/features/index.html"), "utf-8")).toBe(
      "<h1>Funktionen äöü</h1>",
    );
  });

  test.each(["../x", "a/../../x", "/abs", "a\\b"])("rejects %p and writes nothing", async (bad) => {
    await expect(
      writeStaticHtmlPages(outDir.path(), [
        { path: "ok", html: "fine" },
        { path: bad, html: "evil" },
      ]),
    ).rejects.toThrow(/writeStaticHtmlPages/);
    expect(await readdir(outDir.path())).toEqual([]);
  });
});

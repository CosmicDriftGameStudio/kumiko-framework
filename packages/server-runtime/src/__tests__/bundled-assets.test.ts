import { beforeEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { buildProdBundle } from "../build-prod-bundle.ts";
import { readBundledAsset, resolveBundledAsset } from "../bundled-assets.ts";
import { tempDirForEachTest } from "./captured-io.ts";

const BYTES = new Uint8Array([0, 1, 2, 254, 255]);

const declaring = (name: string, source: string): string =>
  JSON.stringify({ name: "assets-app", kumiko: { assets: [{ name, source }] } });

describe("readBundledAsset / resolveBundledAsset", () => {
  const app = tempDirForEachTest();
  const readAsset = (name: string) => readBundledAsset(name, { cwd: app.path() });

  beforeEach(() => {
    app.write({
      "public/index.html": "<!doctype html>",
      "fonts/inter-bold.ttf": BYTES,
      "package.json": declaring("inter-bold.ttf", "fonts/inter-bold.ttf"),
    });
  });

  test("dev (declared source) and a built dist return the same bytes", async () => {
    const fromDev = await readAsset("inter-bold.ttf");
    expect(resolveBundledAsset("inter-bold.ttf", { cwd: app.path() })).toBe(
      app.path("fonts/inter-bold.ttf"),
    );

    await buildProdBundle({ cwd: app.path(), stylesheet: false });
    // Prod ships without the source tree: the dist copy alone must serve the read.
    rmSync(app.path("fonts"), { recursive: true });
    const fromDist = await readAsset("inter-bold.ttf");

    expect(resolveBundledAsset("inter-bold.ttf", { cwd: app.path() })).toContain("dist");
    expect([...fromDev]).toEqual([...BYTES]);
    expect([...fromDist]).toEqual([...fromDev]);
  });

  test.each([["a/inter-bold.ttf"], ["../package.json"], [".."], [""], ["a..b.ttf"], [".env"]])(
    "rejects the asset name '%s'",
    async (name) => {
      await expect(readAsset(name)).rejects.toThrow(/invalid asset name/);
    },
  );

  test("rejects an undeclared name", async () => {
    await expect(readAsset("undeclared.ttf")).rejects.toThrow(/not declared/);
  });

  test("a dev source escaping the package dir is rejected", async () => {
    app.write({ "package.json": declaring("x.ttf", "../outside-asset.ttf") });
    await expect(readAsset("x.ttf")).rejects.toThrow(/escapes the package dir/);
  });

  test("a declared asset whose source file is gone throws", async () => {
    rmSync(app.path("fonts"), { recursive: true });
    await expect(readAsset("inter-bold.ttf")).rejects.toThrow(
      /source of "inter-bold\.ttf" not found/,
    );
  });
});

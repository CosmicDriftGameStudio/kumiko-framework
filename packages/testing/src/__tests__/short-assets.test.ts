// Lives outside src/e2e/ on purpose: bunfig.toml excludes **/e2e/** from bun test.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  downloadShortAssets,
  moveShortSubtitlesToTop,
  shortAssetsDirOf,
} from "../e2e/video/short-assets";
import {
  SHORT_BENEFIT_PANEL_ASSET,
  SHORT_MUSIC_ASSET,
  shortProblemPanelAsset,
} from "../e2e/video/short-definition";

let shortsDir: string;

beforeEach(() => {
  shortsDir = mkdtempSync(join(tmpdir(), "short-assets-"));
});

afterEach(() => {
  rmSync(shortsDir, { recursive: true, force: true });
});

const CUE_SETTINGS = "line:1 position:3% align:start size:68%";

describe("moveShortSubtitlesToTop", () => {
  function writeVtt(content: string): string {
    const outDir = join(shortsDir, "demo", "out");
    mkdirSync(outDir, { recursive: true });
    const path = join(outDir, "demo.de.vtt");
    writeFileSync(path, content);
    return path;
  }

  test("adds settings to cue timing lines only and leaves text lines alone", () => {
    const path = writeVtt(
      "WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.500\nA --> B in the text\n\n2\n00:00:02.500 --> 00:00:05.000\nSecond\n",
    );
    moveShortSubtitlesToTop(shortsDir);
    expect(readFileSync(path, "utf8")).toBe(
      `WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.500 ${CUE_SETTINGS}\nA --> B in the text\n\n2\n00:00:02.500 --> 00:00:05.000 ${CUE_SETTINGS}\nSecond\n`,
    );
  });

  test("a second run changes nothing", () => {
    const path = writeVtt("WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.500\nHello\n");
    moveShortSubtitlesToTop(shortsDir);
    const once = readFileSync(path, "utf8");
    moveShortSubtitlesToTop(shortsDir);
    expect(readFileSync(path, "utf8")).toBe(once);
  });

  test("skips short folders without an out directory", () => {
    mkdirSync(join(shortsDir, "empty"));
    expect(() => moveShortSubtitlesToTop(shortsDir)).not.toThrow();
  });
});

describe("downloadShortAssets", () => {
  test("keeps existing files and does not fetch them again", async () => {
    const assetsDir = shortAssetsDirOf(shortsDir);
    const assets = [SHORT_MUSIC_ASSET, SHORT_BENEFIT_PANEL_ASSET, shortProblemPanelAsset("demo")];
    for (const asset of assets) {
      const target = join(assetsDir, asset);
      mkdirSync(join(target, ".."), { recursive: true });
      writeFileSync(target, `local ${asset}`);
    }
    // With every target present a fetch would hit the public bucket; resolving proves none happened.
    await downloadShortAssets(shortsDir, ["demo"]);
    for (const asset of assets) {
      expect(readFileSync(join(assetsDir, asset), "utf8")).toBe(`local ${asset}`);
    }
    expect(readdirSync(join(assetsDir, "demo"))).toEqual(["p-problem.jpg"]);
  });
});

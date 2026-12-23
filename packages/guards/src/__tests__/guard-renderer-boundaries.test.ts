import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { check } from "../guard-renderer-boundaries";
import { fixtureRoot } from "./parent-workspace-fixture";
import { useTempDirs, writeFiles } from "./source-fixtures";

const tempDir = useTempDirs();
const SRC = "packages/renderer/src";

const frameworkRoot = (dir: string) =>
  fixtureRoot("kumiko-framework", dir, {
    kind: "framework",
    sourceRoots: ["packages/*/src"],
    testGlobs: ["packages/*/src/**/*.test.ts"],
  });

// Runs the check over a framework checkout holding `files` under packages/renderer/src.
function run(files: Record<string, string>) {
  const dir = tempDir("renderer-boundaries-guard-");
  writeFiles(join(dir, SRC), files);
  return check.run([frameworkRoot(dir)]);
}

const lines = (...source: string[]) => source.map((line) => `${line}\n`).join("");

describe("check.run — RepoCheck seam", () => {
  test("notApplicable when the framework root has no packages/renderer/src", async () => {
    const outcome = await run({});
    expect(outcome.notApplicable).toBe(true);
    expect(outcome.violations).toEqual([]);
  });

  test("a `window.` usage in packages/renderer/src is a violation", async () => {
    const outcome = await run({ "mount.ts": "export function mount() { window.alert('x'); }\n" });
    expect(outcome.notApplicable).toBe(false);
    expect(outcome.violations).toHaveLength(1);
    expect(outcome.violations[0]?.file).toBe(`${SRC}/mount.ts`);
    expect(outcome.violations[0]?.message).toContain("forbidden-symbol");
  });

  test("a non-framework root never contributes a scan dir", async () => {
    const root = fixtureRoot("solon", tempDir("renderer-boundaries-guard-"), {
      kind: "app",
      sourceRoots: ["src"],
      testGlobs: ["src/**/*.test.ts"],
    });
    expect((await check.run([root])).notApplicable).toBe(true);
  });

  test("flags a bare fetch call but not a qualified .fetch call", async () => {
    const outcome = await run({
      "load.ts": lines(
        'export const a = () => fetch("/api/x");',
        'export const b = (c: Client) => c.fetch("/ok");',
      ),
    });
    expect(outcome.violations.map((v) => v.line)).toEqual([1]);
  });

  test("reports every JSX tag on a line, not only the first", async () => {
    const outcome = await run({
      "view.tsx": "export const v = () => <div><span>x</span></div>;\n",
    });
    expect(outcome.violations.map((v) => v.message)).toEqual([
      expect.stringContaining("<div>"),
      expect.stringContaining("<span>"),
    ]);
  });

  test("ignores tag-like placeholders inside double-quoted strings", async () => {
    const outcome = await run({
      "table.ts": 'export const missing = ["Input <kind> onFilesPicked", "a \\"<b>\\" c"];\n',
    });
    expect(outcome.violations).toEqual([]);
  });

  test("flags a lowercase JSX tag whose opening ends the line", async () => {
    const outcome = await run({
      "view.tsx": lines(
        "export const v = () => {",
        "  return (",
        "    <div",
        '      className="x"',
        "    >",
        "      y",
        "    </div>",
        "  );",
        "};",
      ),
    });
    expect(outcome.violations.map((v) => `${v.line}:${v.message}`)).toEqual([
      expect.stringContaining("forbidden-jsx-tag (<div>)"),
    ]);
    expect(outcome.violations[0]?.line).toBe(3);
  });

  test("flags an arbitrary selector variant in app/", async () => {
    const outcome = await run({ "app/body.ts": 'export const cls = "[&>*]:pb-0";\n' });
    expect(outcome.violations).toHaveLength(1);
    expect(outcome.violations[0]?.file).toBe(`${SRC}/app/body.ts`);
    expect(outcome.violations[0]?.message).toContain("arbitrary-selector-variant");
  });

  test("allows the selector variant under web/ and inside a comment", async () => {
    const outcome = await run({
      "web/style.ts": 'export const cls = "[&>*]:pb-0";\n',
      "app/note.ts": "// [&>*] stays a web concern\nexport const a = 1;\n",
    });
    expect(outcome.violations).toEqual([]);
  });

  test("headless and live subtrees only get the import rules", async () => {
    const outcome = await run({
      "headless/page.ts": lines(
        'export const html = `<div class="x"></div>`;',
        "export const a = () => document.title;",
      ),
      "live/client.ts": 'export const a = () => fetch("/api/x");\n',
      "headless/bad.ts": lines(
        'import { createRoot } from "react-dom/client";',
        'import { x } from "@cosmicdrift/kumiko-renderer-web";',
      ),
    });
    expect(outcome.violations.map((v) => `${v.file}:${v.line}`).sort()).toEqual([
      `${SRC}/headless/bad.ts:1`,
      `${SRC}/headless/bad.ts:2`,
    ]);
    expect(outcome.violations.every((v) => v.message.includes("forbidden-import"))).toBe(true);
  });

  test("web subtree is not scanned, but shared root and headless must not import it", async () => {
    const outcome = await run({
      "web/root.tsx": lines(
        'import { createRoot } from "react-dom/client";',
        "export const App = () => <div onClick={() => window.alert(1)} />;",
      ),
      "app/leak.ts": 'import { createApp } from "../web/index.ts";\n',
      "headless/leak.ts": 'import { a } from "@cosmicdrift/kumiko-renderer/web";\n',
    });
    expect(outcome.violations.map((v) => v.file).sort()).toEqual([
      `${SRC}/app/leak.ts`,
      `${SRC}/headless/leak.ts`,
    ]);
    expect(outcome.violations.every((v) => v.message.includes("forbidden-import"))).toBe(true);
  });
});

describe("check.run — subtree import rules", () => {
  const violationsFor = async (files: Record<string, string>) =>
    (await run(files)).violations.map((v) => v.file).sort();

  test("headless may not leave its folder or import react or the renderer root", async () => {
    expect(
      await violationsFor({
        "headless/a.ts": 'import { x } from "../index.ts";\n',
        "headless/b.ts": 'import { y } from "../app/y.ts";\n',
        "headless/c.ts": 'import { useState } from "react";\n',
        "headless/d.ts": 'import { z } from "@cosmicdrift/kumiko-renderer";\n',
        "headless/e.ts": 'import { z } from "@cosmicdrift/kumiko-renderer/live";\n',
      }),
    ).toEqual([
      "packages/renderer/src/headless/a.ts",
      "packages/renderer/src/headless/b.ts",
      "packages/renderer/src/headless/c.ts",
      "packages/renderer/src/headless/d.ts",
      "packages/renderer/src/headless/e.ts",
    ]);
  });

  test("ES2023 array methods are flagged in the shared and native layers, not in web", async () => {
    expect(
      await violationsFor({
        "app/a.ts": "export const a = (xs: number[]) => xs.toSorted();\n",
        "native/b.ts": "export const b = (xs: number[]) => xs.findLast((x) => x > 1);\n",
        "native-ios/c.ts": "export const c = (xs: number[]) => xs.toReversed();\n",
        "app/ok.ts": "export const ok = (xs: number[]) => [...xs].sort();\n",
        "web/d.ts": "export const d = (xs: number[]) => xs.toReversed();\n",
      }),
    ).toEqual([
      "packages/renderer/src/app/a.ts",
      "packages/renderer/src/native-ios/c.ts",
      "packages/renderer/src/native/b.ts",
    ]);
  });

  test("headless may import itself, third-party packages and its own subpath", async () => {
    expect(
      await violationsFor({
        "headless/a.ts":
          'import { x } from "./sub/x.ts";\nimport { z } from "zod";\nimport { w } from "../dev-console.ts";\n',
        "headless/sub/x.ts":
          'import { y } from "../a.ts";\nimport { h } from "@cosmicdrift/kumiko-renderer/headless";\n',
      }),
    ).toEqual([]);
  });

  test("the shared layer may not import live, but live may import itself", async () => {
    expect(
      await violationsFor({
        "app/x.ts": 'import { c } from "../live/index.ts";\n',
        "hooks/y.ts": 'import { c } from "@cosmicdrift/kumiko-renderer/live";\n',
        "live/a.ts": 'import { b } from "./b.ts";\n',
        "app/ok.ts": 'import { b } from "../hooks/y.ts";\n',
      }),
    ).toEqual(["packages/renderer/src/app/x.ts", "packages/renderer/src/hooks/y.ts"]);
  });

  test("native may not import Expo, DOM libraries or src/web (type imports included)", async () => {
    expect(
      await violationsFor({
        "native/a.ts": 'import { x } from "expo";\n',
        "native/b.ts": 'import { x } from "expo-constants";\n',
        "native/c.ts": 'import { x } from "@expo/vector-icons";\n',
        "native/d.ts": 'import { x } from "react-dom";\n',
        "native/e.ts": 'import { x } from "lucide-react";\n',
        "native/f.ts": 'import { x } from "radix-ui";\n',
        "native/g.ts": 'import type { X } from "../web/widgets/step-list.tsx";\n',
        "native/h.ts": 'import { x } from "@cosmicdrift/kumiko-renderer/web";\n',
      }),
    ).toEqual(
      ["a", "b", "c", "d", "e", "f", "g", "h"].map((n) => `packages/renderer/src/native/${n}.ts`),
    );
  });

  test("native may import live and react-native, but still gets the symbol rules", async () => {
    expect(
      await violationsFor({
        "native/ok.ts":
          'import { c } from "../live/index.ts";\nimport { View } from "react-native";\nimport { z } from "./z.ts";\n',
        "native/dom.ts": "export const a = () => window.alert(1);\n",
        "native/tag.tsx": "export const v = () => <div />;\n",
      }),
    ).toEqual(["packages/renderer/src/native/dom.ts", "packages/renderer/src/native/tag.tsx"]);
  });

  test("native-ios follows the native import rules; native may not import it", async () => {
    expect(
      await violationsFor({
        "native-ios/a.ts": 'import { x } from "expo-symbols";\n',
        "native-ios/b.ts": 'import type { X } from "../web/index.ts";\n',
        "native-ios/ok.ts":
          'import { View } from "react-native";\nimport type { C } from "../native/system-controls.ts";\n',
        "native/c.ts": 'import { x } from "../native-ios/index.ts";\n',
        "native/d.ts": 'import { x } from "@cosmicdrift/kumiko-renderer/native-ios";\n',
      }),
    ).toEqual([
      "packages/renderer/src/native-ios/a.ts",
      "packages/renderer/src/native-ios/b.ts",
      "packages/renderer/src/native/c.ts",
      "packages/renderer/src/native/d.ts",
    ]);
  });

  test("native-android follows the native import rules; native may not import it", async () => {
    expect(
      await violationsFor({
        "native-android/a.ts": 'import { x } from "expo-symbols";\n',
        "native-android/b.ts": 'import type { X } from "../web/index.ts";\n',
        "native-android/c.ts": "export const c = (xs: number[]) => xs.toReversed();\n",
        "native-android/ok.ts":
          'import { View } from "react-native";\nimport type { C } from "../native/system-controls.ts";\n',
        "native/d.ts": 'import { x } from "../native-android/index.ts";\n',
        "native/e.ts": 'import { x } from "@cosmicdrift/kumiko-renderer/native-android";\n',
      }),
    ).toEqual([
      "packages/renderer/src/native-android/a.ts",
      "packages/renderer/src/native-android/b.ts",
      "packages/renderer/src/native-android/c.ts",
      "packages/renderer/src/native/d.ts",
      "packages/renderer/src/native/e.ts",
    ]);
  });

  test("Expo imports outside native are not this rule's business", async () => {
    expect(await violationsFor({ "app/x.ts": 'import { x } from "expo-constants";\n' })).toEqual(
      [],
    );
  });
});

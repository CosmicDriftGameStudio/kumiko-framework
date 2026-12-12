import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check } from "../guard-renderer-boundaries";
import { fixtureRoot } from "./parent-workspace-fixture";

describe("check.run — RepoCheck seam", () => {
  test("notApplicable when the framework root has no packages/renderer/src", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      const root = fixtureRoot("kumiko-framework", dir, {
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      });
      const outcome = await check.run([root]);
      expect(outcome.notApplicable).toBe(true);
      expect(outcome.violations).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a `window.` usage in packages/renderer/src is a violation", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      const rendererSrc = join(dir, "packages/renderer/src");
      mkdirSync(rendererSrc, { recursive: true });
      writeFileSync(
        join(rendererSrc, "mount.ts"),
        "export function mount() { window.alert('x'); }\n",
      );
      const root = fixtureRoot("kumiko-framework", dir, {
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      });
      const outcome = await check.run([root]);
      expect(outcome.notApplicable).toBe(false);
      expect(outcome.violations).toHaveLength(1);
      expect(outcome.violations[0]?.file).toBe("packages/renderer/src/mount.ts");
      expect(outcome.violations[0]?.message).toContain("forbidden-symbol");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a non-framework root never contributes a scan dir", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      const root = fixtureRoot("solon", dir, {
        kind: "app",
        sourceRoots: ["src"],
        testGlobs: ["src/**/*.test.ts"],
      });
      const outcome = await check.run([root]);
      expect(outcome.notApplicable).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("flags a bare fetch call but not a qualified .fetch call", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      const rendererSrc = join(dir, "packages/renderer/src");
      mkdirSync(rendererSrc, { recursive: true });
      writeFileSync(
        join(rendererSrc, "load.ts"),
        'export const a = () => fetch("/api/x");\nexport const b = (c: Client) => c.fetch("/ok");\n',
      );
      const root = fixtureRoot("kumiko-framework", dir, {
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      });
      const outcome = await check.run([root]);
      expect(outcome.violations.map((v) => v.line)).toEqual([1]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("reports every JSX tag on a line, not only the first", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      const rendererSrc = join(dir, "packages/renderer/src");
      mkdirSync(rendererSrc, { recursive: true });
      writeFileSync(
        join(rendererSrc, "view.tsx"),
        "export const v = () => <div><span>x</span></div>;\n",
      );
      const root = fixtureRoot("kumiko-framework", dir, {
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      });
      const outcome = await check.run([root]);
      expect(outcome.violations.map((v) => v.message)).toEqual([
        expect.stringContaining("<div>"),
        expect.stringContaining("<span>"),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("ignores tag-like placeholders inside double-quoted strings", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      const rendererSrc = join(dir, "packages/renderer/src");
      mkdirSync(rendererSrc, { recursive: true });
      writeFileSync(
        join(rendererSrc, "table.ts"),
        'export const missing = ["Input <kind> onFilesPicked", "a \\"<b>\\" c"];\n',
      );
      const root = fixtureRoot("kumiko-framework", dir, {
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      });
      const outcome = await check.run([root]);
      expect(outcome.violations).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("flags a lowercase JSX tag whose opening ends the line", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      const rendererSrc = join(dir, "packages/renderer/src");
      mkdirSync(rendererSrc, { recursive: true });
      writeFileSync(
        join(rendererSrc, "view.tsx"),
        'export const v = () => {\n  return (\n    <div\n      className="x"\n    >\n      y\n    </div>\n  );\n};\n',
      );
      const root = fixtureRoot("kumiko-framework", dir, {
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      });
      const outcome = await check.run([root]);
      expect(outcome.violations.map((v) => `${v.line}:${v.message}`)).toEqual([
        expect.stringContaining("forbidden-jsx-tag (<div>)"),
      ]);
      expect(outcome.violations[0]?.line).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("flags an arbitrary selector variant in app/", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      const appDir = join(dir, "packages/renderer/src/app");
      mkdirSync(appDir, { recursive: true });
      writeFileSync(join(appDir, "body.ts"), 'export const cls = "[&>*]:pb-0";\n');
      const root = fixtureRoot("kumiko-framework", dir, {
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      });
      const outcome = await check.run([root]);
      expect(outcome.violations).toHaveLength(1);
      expect(outcome.violations[0]?.file).toBe("packages/renderer/src/app/body.ts");
      expect(outcome.violations[0]?.message).toContain("arbitrary-selector-variant");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("allows the selector variant under web/ and inside a comment", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      const webDir = join(dir, "packages/renderer/src/web");
      const appDir = join(dir, "packages/renderer/src/app");
      mkdirSync(webDir, { recursive: true });
      mkdirSync(appDir, { recursive: true });
      writeFileSync(join(webDir, "style.ts"), 'export const cls = "[&>*]:pb-0";\n');
      writeFileSync(join(appDir, "note.ts"), "// [&>*] stays a web concern\nexport const a = 1;\n");
      const root = fixtureRoot("kumiko-framework", dir, {
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      });
      const outcome = await check.run([root]);
      expect(outcome.violations).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("headless and live subtrees only get the import rules", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      const headlessDir = join(dir, "packages/renderer/src/headless");
      const liveDir = join(dir, "packages/renderer/src/live");
      mkdirSync(headlessDir, { recursive: true });
      mkdirSync(liveDir, { recursive: true });
      writeFileSync(
        join(headlessDir, "page.ts"),
        'export const html = `<div class="x"></div>`;\nexport const a = () => document.title;\n',
      );
      writeFileSync(join(liveDir, "client.ts"), 'export const a = () => fetch("/api/x");\n');
      writeFileSync(
        join(headlessDir, "bad.ts"),
        'import { createRoot } from "react-dom/client";\nimport { x } from "@cosmicdrift/kumiko-renderer-web";\n',
      );
      const root = fixtureRoot("kumiko-framework", dir, {
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      });
      const outcome = await check.run([root]);
      expect(outcome.violations.map((v) => `${v.file}:${v.line}`).sort()).toEqual([
        "packages/renderer/src/headless/bad.ts:1",
        "packages/renderer/src/headless/bad.ts:2",
      ]);
      expect(outcome.violations.every((v) => v.message.includes("forbidden-import"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("web subtree is not scanned, but the shared root and headless must not import it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      const webDir = join(dir, "packages/renderer/src/web");
      const appDir = join(dir, "packages/renderer/src/app");
      const headlessDir = join(dir, "packages/renderer/src/headless");
      mkdirSync(webDir, { recursive: true });
      mkdirSync(appDir, { recursive: true });
      mkdirSync(headlessDir, { recursive: true });
      writeFileSync(
        join(webDir, "root.tsx"),
        'import { createRoot } from "react-dom/client";\nexport const App = () => <div onClick={() => window.alert(1)} />;\n',
      );
      writeFileSync(join(appDir, "leak.ts"), 'import { createApp } from "../web/index.ts";\n');
      writeFileSync(
        join(headlessDir, "leak.ts"),
        'import { a } from "@cosmicdrift/kumiko-renderer/web";\n',
      );
      const root = fixtureRoot("kumiko-framework", dir, {
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      });
      const outcome = await check.run([root]);
      expect(outcome.violations.map((v) => v.file).sort()).toEqual([
        "packages/renderer/src/app/leak.ts",
        "packages/renderer/src/headless/leak.ts",
      ]);
      expect(outcome.violations.every((v) => v.message.includes("forbidden-import"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("check.run — subtree import rules", () => {
  async function violationsFor(files: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), "renderer-boundaries-guard-"));
    try {
      for (const [rel, content] of Object.entries(files)) {
        const full = join(dir, "packages/renderer/src", rel);
        mkdirSync(join(full, ".."), { recursive: true });
        writeFileSync(full, content);
      }
      const root = fixtureRoot("kumiko-framework", dir, {
        kind: "framework",
        sourceRoots: ["packages/*/src"],
        testGlobs: ["packages/*/src/**/*.test.ts"],
      });
      return (await check.run([root])).violations.map((v) => v.file).sort();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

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

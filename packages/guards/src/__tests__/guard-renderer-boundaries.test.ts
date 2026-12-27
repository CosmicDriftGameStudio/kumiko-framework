import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { check } from "../guard-renderer-boundaries";
import { rootOf } from "./_rule-stage";
import { useTempDirs, writeFiles } from "./source-fixtures";

const tempDir = useTempDirs();
const SRC = "packages/renderer/src";
const RENDERER = "@cosmicdrift/kumiko-renderer";

/** Runs the check over a framework checkout holding `files` under packages/renderer/src. */
function run(files: Record<string, string>) {
  const dir = tempDir("renderer-boundaries-guard-");
  writeFiles(join(dir, SRC), files);
  return check.run([rootOf("framework", dir)]);
}

/** What the check reports, as "file:line [rule]". */
const findingsOf = async (files: Record<string, string>) =>
  (await run(files)).violations.map(
    ({ file, line, message }) => `${file}:${line} ${message.slice(0, message.indexOf("]") + 1)}`,
  );

describe("Renderer-Boundaries check: scope", () => {
  test("is not applicable without packages/renderer/src or outside the framework", async () => {
    expect(await run({})).toMatchObject({ notApplicable: true, violations: [] });
    const app = rootOf("app", tempDir("renderer-boundaries-guard-", { "src/a.ts": "window.x;" }));
    expect((await check.run([app])).notApplicable).toBe(true);
    expect((await run({ "a.ts": "export {};" })).notApplicable).toBe(false);
  });
});

describe("Renderer-Boundaries check: symbols and JSX", () => {
  const HERMES =
    "1 [hermes-missing-array-method (ES2023 array method; use a spread copy with sort/reverse/splice, or find on a reversed copy)]";

  test.each([
    [
      "window",
      "mount.ts",
      "export function mount() { window.alert('x'); }",
      ["1 [forbidden-symbol]"],
    ],
    [
      "a bare fetch call, not a qualified .fetch call",
      "load.ts",
      `export const a = () => fetch("/api/x");\nexport const b = (c: Client) => c.fetch("/ok");`,
      ["1 [forbidden-symbol]"],
    ],
    [
      "every JSX tag on a line",
      "view.tsx",
      "export const v = () => <div><span>x</span></div>;",
      ["1 [forbidden-jsx-tag (<div>)]", "1 [forbidden-jsx-tag (<span>)]"],
    ],
    [
      "a JSX tag whose opening ends the line",
      "view.tsx",
      `export const v = () => {
  return (
    <div
      className="x"
    >
      y
    </div>
  );
};`,
      ["3 [forbidden-jsx-tag (<div>)]"],
    ],
    [
      "an ES2023 array method in app/",
      "app/a.ts",
      "export const a = (xs: number[]) => xs.toSorted();",
      [HERMES],
    ],
    [
      "an ES2023 array method in native/",
      "native/b.ts",
      "export const b = (xs: number[]) => xs.findLast((x) => x > 1);",
      [HERMES],
    ],
    [
      "an ES2023 array method in native-ios/",
      "native-ios/c.ts",
      "export const c = (xs: number[]) => xs.toReversed();",
      [HERMES],
    ],
    [
      "an ES2023 array method in native-android/",
      "native-android/c.ts",
      "export const c = (xs: number[]) => xs.toReversed();",
      [HERMES],
    ],
    [
      "window in native/",
      "native/dom.ts",
      "export const a = () => window.alert(1);",
      ["1 [forbidden-symbol]"],
    ],
    [
      "a DOM tag in native/",
      "native/tag.tsx",
      "export const v = () => <div />;",
      ["1 [forbidden-jsx-tag (<div>)]"],
    ],
  ])("flags %s", async (_name, file, source, findings) => {
    expect(await findingsOf({ [file]: source })).toEqual(
      findings.map((finding) => `${SRC}/${file}:${finding}`),
    );
  });

  test("flags an arbitrary selector variant in app/", async () => {
    const outcome = await run({ "app/body.ts": `export const cls = "[&>*]:pb-0";` });
    expect(outcome.violations).toEqual([
      expect.objectContaining({
        file: `${SRC}/app/body.ts`,
        message: expect.stringContaining("arbitrary-selector-variant"),
      }),
    ]);
  });

  test.each([
    [
      "tag-like placeholders in strings",
      "table.ts",
      `export const missing = ["Input <kind> onFilesPicked", "a \\"<b>\\" c"];`,
    ],
    [
      "a selector variant in a comment",
      "app/note.ts",
      "// [&>*] stays a web concern\nexport const a = 1;",
    ],
    ["ES2015 array methods", "app/ok.ts", "export const ok = (xs: number[]) => [...xs].sort();"],
    [
      "browser code under web/",
      "web/root.tsx",
      `import { createRoot } from "react-dom/client";
export const cls = "[&>*]:pb-0";
export const App = () => <div onClick={() => window.alert([1].toReversed())} />;`,
    ],
    // headless/ and live/ only get the import rules.
    [
      "HTML and document in headless/",
      "headless/page.ts",
      `export const html = \`<div class="x"></div>\`;\nexport const a = () => document.title;`,
    ],
    ["fetch in live/", "live/client.ts", `export const a = () => fetch("/api/x");`],
  ])("allows %s", async (_name, file, source) => {
    expect(await findingsOf({ [file]: source })).toEqual([]);
  });
});

describe("Renderer-Boundaries check: imports per layer", () => {
  test.each([
    ["headless", "react-dom/client"],
    ["headless", `${RENDERER}-web`],
    ["headless", `${RENDERER}/web`],
    ["headless", "../index.ts"],
    ["headless", "../app/y.ts"],
    ["headless", "react"],
    ["headless", RENDERER],
    ["headless", `${RENDERER}/live`],
    ["app", "../web/index.ts"],
    ["app", "../live/index.ts"],
    ["hooks", `${RENDERER}/live`],
    ["native", "expo"],
    ["native", "expo-constants"],
    ["native", "@expo/vector-icons"],
    ["native", "react-dom"],
    ["native", "lucide-react"],
    ["native", "radix-ui"],
    ["native", `${RENDERER}/web`],
    ["native", "../native-ios/index.ts"],
    ["native", `${RENDERER}/native-ios`],
    ["native", "../native-android/index.ts"],
    ["native", `${RENDERER}/native-android`],
    ["native-ios", "expo-symbols"],
    ["native-android", "expo-symbols"],
  ])("%s/ may not import '%s'", async (layer, specifier) => {
    const file = `${layer}/a.ts`;
    expect(await findingsOf({ [file]: `import { x } from "${specifier}";` })).toEqual([
      `${SRC}/${file}:1 [forbidden-import]`,
    ]);
  });

  test.each([
    ["native", "../web/widgets/step-list.tsx"],
    ["native-ios", "../web/index.ts"],
    ["native-android", "../web/index.ts"],
  ])("%s/ may not even import a type from '%s'", async (layer, specifier) => {
    const file = `${layer}/a.ts`;
    expect(await findingsOf({ [file]: `import type { X } from "${specifier}";` })).toEqual([
      `${SRC}/${file}:1 [forbidden-import]`,
    ]);
  });

  test.each([
    ["headless/a.ts", ["./sub/x.ts", "zod", "../dev-console.ts"]],
    ["headless/sub/x.ts", ["../a.ts", `${RENDERER}/headless`]],
    ["live/a.ts", ["./b.ts"]],
    // Expo outside native/ is not this rule's business.
    ["app/ok.ts", ["../hooks/y.ts", "expo-constants"]],
    ["native/ok.ts", ["../live/index.ts", "react-native", "./z.ts"]],
    ["native-ios/ok.ts", ["react-native", "../native/system-controls.ts"]],
    ["native-android/ok.ts", ["react-native", "../native/system-controls.ts"]],
  ])("%s may import %j", async (file, specifiers) => {
    const source = specifiers.map((specifier) => `import { x } from "${specifier}";`).join("\n");
    expect(await findingsOf({ [file]: source })).toEqual([]);
  });
});

describe("Renderer-Boundaries check: game packages", () => {
  test("forbids expo everywhere and react or react-native in client folders", async () => {
    const dir = tempDir("renderer-boundaries-guard-");
    writeFiles(join(dir, "packages/gaming-ads/src"), {
      "server.ts": `import { a } from "expo-constants";\nimport { b } from "react";`,
      "client/flow.ts": `import { c } from "react-native-iap";\nimport type { D } from "react";`,
      "client/ok.ts": `import { e } from "../constants.ts";`,
    });
    const { violations } = await check.run([rootOf("framework", dir)]);
    expect(violations.map(({ file, line }) => `${file}:${line}`).sort()).toEqual([
      "packages/gaming-ads/src/client/flow.ts:1",
      "packages/gaming-ads/src/client/flow.ts:2",
      "packages/gaming-ads/src/server.ts:1",
    ]);
  });
});

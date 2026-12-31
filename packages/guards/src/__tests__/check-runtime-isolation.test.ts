import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { check } from "../check-runtime-isolation";
import { createDirectiveClassifier } from "../runtime-isolation-classify";
import { createKumikoPackageClassifier } from "../runtime-isolation-violations";
import { fixtureRoot } from "./parent-workspace-fixture";
import { useTempDirs } from "./source-fixtures";

const tempDir = useTempDirs();
const manifest = { kind: "app" as const, sourceRoots: ["src"], testGlobs: ["src/**/*.test.ts"] };
const EMPTY_BASELINE = JSON.stringify({ format: 1, generated: "fixture", total: 0, perFile: {} });
const BASELINE_FILE = ".kumiko-runtime-isolation-baseline.json";

describe("Runtime-Isolation check.run — repo kind scope", () => {
  test("a tooling root is notApplicable, an app root with a source file is not", () => {
    const dir = tempDir("runtime-isolation-kind-", { "src/plain.ts": "export const value = 1;\n" });
    const tooling = check.run([fixtureRoot("tooling-repo", dir, { ...manifest, kind: "tooling" })]);
    expect(tooling).toMatchObject({ notApplicable: true, violations: [] });
    expect(check.run([fixtureRoot("app-repo", dir, manifest)])).toMatchObject({
      notApplicable: false,
    });
  });
});

describe("Runtime-Isolation check.run — violation line resolution", () => {
  test("each regression points at its own import line, not the file's first violation", async () => {
    const dir = tempDir("runtime-isolation-lines-", {
      "src/dev-a.ts": "// @runtime dev\nexport const a = 1;\n",
      "src/dev-b.ts": "// @runtime dev\nexport const b = 1;\n",
      "src/entry.ts": `// @runtime runtime
import { a } from "./dev-a";


import { b } from "./dev-b";
export const both = [a, b];
`,
      [BASELINE_FILE]: EMPTY_BASELINE,
    });
    const { violations } = await check.run([fixtureRoot("app-repo", dir, manifest)]);
    expect(violations).toHaveLength(2);
    expect(Object.fromEntries(violations.map((v) => [v.file, v.line] as const))).toEqual({
      "src/entry.ts::./dev-a": 2,
      "src/entry.ts::./dev-b": 5,
    });
  });
});

// Incident: a feature's i18n.ts, reached from the browser entry, imported
// handlerTranslationKeys from kumiko-framework/engine instead of /ui-types; pino
// landed in the client bundle and the app did not start in the browser.
// The fixture package name stays outside this repo's tsconfig `paths`, which would
// otherwise resolve @cosmicdrift/kumiko-framework to packages/framework here.
const FIXTURE_PACKAGE = "@cosmicdrift/kumiko-fixture-framework";

describe("Runtime-Isolation check.run — client code importing a Kumiko server entry", () => {
  // "published" mirrors the npm tarball: only compiled dist/ ships, exports point at dist/*.d.ts.
  function appWithFrameworkPackage(i18nSource: string, layout: "source" | "published"): string {
    const pkg = `node_modules/${FIXTURE_PACKAGE}`;
    const published = layout === "published";
    const outDir = published ? "dist" : "src";
    const typesName = published ? "index.d.ts" : "index.ts";
    const entry = (name: string) => ({
      types: `./${outDir}/${name}/${typesName}`,
      default: `./${outDir}/${name}/${published ? "index.js" : typesName}`,
    });
    const declared = published ? "export declare const" : "export const";
    const typed = (signature: string, value: string) => (published ? signature : value);
    const file = (name: string) => `${pkg}/${outDir}/${name}/${typesName}`;
    return tempDir("runtime-isolation-server-entry-", {
      [`${pkg}/package.json`]: JSON.stringify({
        name: FIXTURE_PACKAGE,
        kumiko: { runtime: "runtime" },
        repository: { directory: "packages/framework" },
        exports: {
          "./engine": entry("engine"),
          "./ui-types": entry("ui-types"),
          "./time": entry("time"),
          "./biome": "./presets/biome-app.json",
        },
      }),
      [file("ui-types")]:
        `${declared} handlerTranslationKeys${typed(": (feature: string) => string", " = (feature: string) => feature")};\nexport type TranslationValue = string;\n`,
      [file("engine")]:
        `export { handlerTranslationKeys } from "../ui-types/index";\n${declared} createLogger${typed(": () => number", " = () => 1")};\n`,
      // time/ is client only through the framework-scoped PATH_RULE on packages/framework/src/.
      [file("time")]: `${declared} today${typed(": () => number", " = () => 1")};\n`,
      "package.json": JSON.stringify({ name: "app" }),
      [BASELINE_FILE]: EMPTY_BASELINE,
      "src/client.tsx":
        'import { PublishScreen } from "./features/publish/web/publish-screen";\nexport const screens = [PublishScreen];\n',
      "src/features/publish/web/publish-screen.ts":
        'import { PUBLISH_I18N } from "../i18n";\nexport const PublishScreen = PUBLISH_I18N;\n',
      "src/features/publish/i18n.ts": i18nSource,
    });
  }

  function runOn(i18nSource: string, layout: "source" | "published" = "source") {
    const dir = appWithFrameworkPackage(i18nSource, layout);
    return check.run([fixtureRoot("app-repo", dir, manifest)]);
  }

  const translationsFrom = (entry: string) =>
    `import { handlerTranslationKeys } from "${FIXTURE_PACKAGE}/${entry}";\nexport const PUBLISH_I18N = handlerTranslationKeys("publish");\n`;
  const USE_UI_TYPES = `import handlerTranslationKeys from "${FIXTURE_PACKAGE}/ui-types"`;

  test("a client-reachable value import of /engine is a violation naming chain and replacement", async () => {
    const { violations } = await runOn(translationsFrom("engine"));
    expect(violations).toHaveLength(1);
    const [violation] = violations;
    expect(violation).toMatchObject({
      file: "src/features/publish/i18n.ts",
      line: 1,
      neverFrozen: true,
    });
    expect(violation?.message).toContain(`"${FIXTURE_PACKAGE}/engine"`);
    expect(violation?.message).toContain(
      "src/client.tsx -> src/features/publish/web/publish-screen.ts -> src/features/publish/i18n.ts",
    );
    expect(violation?.message).toContain(USE_UI_TYPES);
  });

  test("the published layout (dist only) is judged by the source-path rules", async () => {
    const fromEngine = await runOn(translationsFrom("engine"), "published");
    expect(fromEngine.violations).toHaveLength(1);
    expect(fromEngine.violations[0]?.message).toContain(USE_UI_TYPES);
    const fromTime = await runOn(
      `import { today } from "${FIXTURE_PACKAGE}/time";\nexport const PUBLISH_I18N = today();\n`,
      "published",
    );
    expect(fromTime.violations).toEqual([]);
  });

  test.each<[string, string]>([
    ["the same import from the client-safe /ui-types entry", translationsFrom("ui-types")],
    [
      "a type-only import of /engine",
      `import type { createLogger } from "${FIXTURE_PACKAGE}/engine";\nexport type Logger = typeof createLogger;\nexport const PUBLISH_I18N = "publish";\n`,
    ],
  ])("%s is allowed", async (_name, i18nSource) => {
    expect((await runOn(i18nSource)).violations).toEqual([]);
  });

  test("a server-only import without a client-safe counterpart lists the package's client entries", async () => {
    const { violations } = await runOn(
      `import { createLogger } from "${FIXTURE_PACKAGE}/engine";\nexport const PUBLISH_I18N = createLogger();\n`,
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain(
      `client-safe entries of ${FIXTURE_PACKAGE}: ${FIXTURE_PACKAGE}/ui-types, ${FIXTURE_PACKAGE}/time;`,
    );
  });
});

// The client-safe entries are derived, not listed: the real framework package.json
// exports plus the guard's own PATH_RULES must keep yielding this split.
describe("createKumikoPackageClassifier — the framework's own exports", () => {
  const frameworkSrc = join(import.meta.dir, "../../../framework/src");
  const judge = createKumikoPackageClassifier({}, createDirectiveClassifier());

  test.each(["engine/index.ts", "db/index.ts", "event-store/index.ts", "i18n/index.ts"])(
    "%s is a server entry",
    (file) => {
      expect(judge(join(frameworkSrc, file), ["*"])?.runtime).toBe("runtime");
    },
  );

  // auth/ only re-exports the ROLES constants; publicstatus imports them in browser code.
  test.each([
    "auth/index.ts",
    "ui-types/index.ts",
    "engine/types/index.ts",
    "errors/index.ts",
    "time/index.ts",
    "utils/index.ts",
  ])("%s is client-safe", (file) => {
    expect(judge(join(frameworkSrc, file), ["*"])).toBeUndefined();
  });

  test("the hint lists exactly the client-safe exports", () => {
    expect(judge(join(frameworkSrc, "engine/index.ts"), ["*"])?.replacement).toBe(
      "this import is not exported by the client-safe entries of @cosmicdrift/kumiko-framework: @cosmicdrift/kumiko-framework/engine/types, @cosmicdrift/kumiko-framework/errors, @cosmicdrift/kumiko-framework/auth, @cosmicdrift/kumiko-framework/time, @cosmicdrift/kumiko-framework/ui-types, @cosmicdrift/kumiko-framework/utils; keep it in server-only code.",
    );
  });
});

// An app's guard judges the installed locale package by these entries; a server-classified one blocks its client bundle.
describe("createKumikoPackageClassifier — the locale packages' browser entries", () => {
  const judge = createKumikoPackageClassifier({}, createDirectiveClassifier());
  const entryOf = (locale: string, file: string) =>
    join(import.meta.dir, `../../../locale-${locale}/src/${file}`);

  test.each(["de", "es", "fr", "it"])(
    "locale-%s: /web and /on-demand are client-safe",
    (locale) => {
      expect(judge(entryOf(locale, "web.ts"), ["*"])).toBeUndefined();
      expect(judge(entryOf(locale, "on-demand.ts"), ["*"])).toBeUndefined();
      expect(judge(entryOf(locale, "index.ts"), ["*"])?.runtime).toBe("runtime");
    },
  );
});

import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { checkI18nKeys, collectInstalledFrameworkKeys } from "../guard-i18n-keys";
import { memoryProject, useTempDirs } from "./source-fixtures";

const tempDir = useTempDirs();
const APP_FILE = "/repo/src/features/greeting/feature.ts";

function featureFile(code: string) {
  return memoryProject({ [APP_FILE]: code }).getSourceFileOrThrow(APP_FILE);
}

/** Source of a feature that registers translations; `keys` is the expression after `keys:`. */
const feature = (name: string, keys: string, before = "") =>
  `export const f = defineFeature("${name}", (r) => {
  ${before}
  r.translations({ keys: ${keys} });
});`;

const authFeature = (key: string) => feature("auth", `{ "${key}": { en: "Sign in" } }`);

const INSTALLED = "node_modules/@cosmicdrift/kumiko-bundled-features";

// Without this the guard scans the real node_modules/@cosmicdrift tree, which these cases do not need.
const noInstalledKeys = { installedFrameworkKeys: () => new Set<string>() };

describe("guard-i18n-keys — plural entries", () => {
  test.each<[string, string, string]>([
    [
      "accepts a plural object as a locale value without a false positive",
      `"greeting.count": { de: { one: "Ein Eintrag", other: "{count} Einträge" }, en: "entries" }`,
      `t("greeting:greeting.count");`,
    ],
    [
      "matches a used and a defined key that spell the same text with different escapes",
      `"greeting.it's": { de: "x", en: "y" }`,
      `t('greeting:greeting.it\\'s');`,
    ],
  ])("%s", (_name, entry, usage) => {
    const sf = featureFile(`
      import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
      export const greetingFeature = defineFeature("greeting", (r) => {
        r.translations({ keys: { ${entry} } });
        ${usage}
      });
    `);
    expect(checkI18nKeys([sf], noInstalledKeys).violations).toHaveLength(0);
  });
});

describe("guard-i18n-keys — keys of installed framework packages", () => {
  test.each<[string, string, string[]]>([
    ["a key defined by an installed package is known", "auth:auth.login.title", []],
    [
      "a key unknown to the app and the installed packages is still flagged",
      "auth:other",
      ['used key without a definition: "auth:auth.login.title"'],
    ],
  ])("%s", (_name, installedKey, expected) => {
    const usage = featureFile(`export const x = () => t("auth:auth.login.title");`);
    const outcome = checkI18nKeys([usage], {
      installedFrameworkKeys: () => new Set([installedKey]),
    });
    expect(outcome.violations.map((v) => v.message)).toEqual(expected);
  });

  test("reads the keys from node_modules/@cosmicdrift packages of a consumer app", () => {
    const root = tempDir("i18n-installed-", {
      [`${INSTALLED}/src/auth/feature.ts`]: authFeature("auth.login.title"),
    });
    expect(collectInstalledFrameworkKeys(root).has("auth:auth.login.title")).toBe(true);
  });

  test("reads compiled dist JS of a package hoisted one level above the app", () => {
    const parent = tempDir("i18n-hoisted-", {
      [`${INSTALLED}/dist/auth/feature.js`]: authFeature("auth.login.title"),
      [`${INSTALLED}/dist/auth/feature.d.ts`]: `r.translations({ keys: { "auth.declared": {} } });`,
    });
    const app = join(parent, "apps/web");
    mkdirSync(app, { recursive: true });
    const keys = collectInstalledFrameworkKeys(app);
    expect(keys.has("auth:auth.login.title")).toBe(true);
    expect(keys.has("auth:auth.declared")).toBe(false);
  });

  test("reads only the app's own scope dir, even when its path contains glob characters", () => {
    const parent = tempDir("i18n-scope-", {
      [`app[1]/${INSTALLED}/src/feature.ts`]: authFeature("auth.own"),
      [`app1/${INSTALLED}/src/feature.ts`]: authFeature("auth.sibling"),
    });
    const keys = collectInstalledFrameworkKeys(join(parent, "app[1]"));
    expect(keys.has("auth:auth.own")).toBe(true);
    expect(keys.has("auth:auth.sibling")).toBe(false);
  });

  test("follows workspace-linked packages that are symlinks into the framework checkout", () => {
    const parent = tempDir("i18n-linked-", {
      "framework/packages/bundled-features/src/feature.ts": authFeature("auth.linked"),
    });
    const scope = join(parent, "app/node_modules/@cosmicdrift");
    mkdirSync(scope, { recursive: true });
    symlinkSync(
      join(parent, "framework/packages/bundled-features"),
      join(scope, "kumiko-bundled-features"),
    );
    expect(collectInstalledFrameworkKeys(join(parent, "app")).has("auth:auth.linked")).toBe(true);
  });

  /** Keys collected from an installed package whose dist/f holds exactly these files. */
  const keysOf = (files: Record<string, string>): string[] => {
    const inDist = Object.entries(files).map(([name, code]) => [
      `node_modules/@cosmicdrift/kumiko-x/dist/f/${name}`,
      code,
    ]);
    const root = tempDir("i18n-resolve-", Object.fromEntries(inDist));
    return [...collectInstalledFrameworkKeys(root)].sort();
  };

  test("resolves `keys` imported from a sibling file and skips files that cannot define keys", () => {
    const keys = keysOf({
      "feature.js": `import { BILLING_KEYS as KEYS } from "./keys/index.js";
${feature("billing", "KEYS")}`,
      "keys/index.js": `export { BILLING_KEYS } from "./catalog.js";`,
      "keys/catalog.js": `export const BILLING_KEYS = { "billing.invoice.title": { en: "Invoice" } };`,
      "i18n.js": `export const bundle = { "billing:billing.bundle.title": { en: "Bundle" } };`,
      "unrelated.js": `export const BILLING_OTHER = { "billing.other": {} };`,
    });
    expect(keys).toEqual(["billing:billing.bundle.title", "billing:billing.invoice.title"]);
  });

  describe("syntactic resolution of `keys` identifiers", () => {
    const def = `{ "f.k": { en: "x" } }`;
    const importing = (importLine: string, others: Record<string, string>) => ({
      "feature.js": `${importLine}\n${feature("f", "K")}`,
      ...others,
    });
    const named = (others: Record<string, string>) =>
      importing(`import { K } from "./c.js";`, others);

    test.each<[string, Record<string, string>, string[]]>([
      [
        "constant declared inside the feature callback",
        { "feature.js": feature("f", "LOCAL", `const LOCAL = ${def};`) },
        ["f:f.k"],
      ],
      [
        "export with an alias and no module path",
        named({ "c.js": `const J = ${def};\nexport { J as K };` }),
        ["f:f.k"],
      ],
      [
        "imported name that is exported again",
        named({
          "c.js": `import { K } from "./d.js";\nexport { K };`,
          "d.js": `export const K = ${def};`,
        }),
        ["f:f.k"],
      ],
      [
        "default export imported as default",
        importing(`import K from "./k.js";`, { "k.js": `const K = ${def};\nexport default K;` }),
        ["f:f.k"],
      ],
      [
        "export * from forwards named exports",
        named({ "c.js": `export * from "./d.js";`, "d.js": `export const K = ${def};` }),
        ["f:f.k"],
      ],
      [
        "export * from does not forward the default export",
        importing(`import K from "./c.js";`, {
          "c.js": `export * from "./d.js";`,
          "d.js": `const K = ${def};\nexport default K;`,
        }),
        [],
      ],
      [
        "export * as ns does not expose the names of the target",
        named({ "c.js": `export * as ns from "./d.js";`, "d.js": `export const K = ${def};` }),
        [],
      ],
      [
        "a re-export chain of five levels resolves",
        importing(`import { K } from "./a.js";`, {
          "a.js": `export { K } from "./b.js";`,
          "b.js": `export { K } from "./c.js";`,
          "c.js": `export { K } from "./d.js";`,
          "d.js": `export { K } from "./e.js";`,
          "e.js": `export { K } from "./g.js";`,
          "g.js": `export const K = ${def};`,
        }),
        ["f:f.k"],
      ],
      [
        "a re-export cycle ends without a result",
        importing(`import { K } from "./a.js";`, {
          "a.js": `export * from "./b.js";`,
          "b.js": `export * from "./a.js";`,
        }),
        [],
      ],
    ])("%s", (_name, files, expected) => {
      expect(keysOf(files)).toEqual(expected);
    });
  });
});

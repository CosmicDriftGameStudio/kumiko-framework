// scaffoldFeature (a sample package of its own) and scaffoldAppFeature (a feature inside an app).

import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseSourceFile, VERSION_HEADER } from "@cosmicdrift/kumiko-feature-ast";
import { validateBoot } from "@cosmicdrift/kumiko-framework/engine";
import { Project } from "ts-morph";
import { scaffoldApp } from "../scaffold-app.ts";
import { scaffoldAppFeature } from "../scaffold-app-feature.ts";
import { scaffoldFeature } from "../scaffold-feature.ts";
import { devServers, textOf } from "./dev-server-stage.ts";

const { folder } = devServers();

describe("scaffoldFeature", () => {
  function scaffolded(name: string) {
    const result = scaffoldFeature({ name, destination: join(folder(), "feature") });
    return { result, text: textOf(result.destination) };
  }

  test("creates package.json, tsconfig.json and src/feature.ts at the destination", () => {
    const { result } = scaffolded("todoList");
    expect(existsSync(result.packageJsonFile)).toBe(true);
    expect(existsSync(result.tsconfigFile)).toBe(true);
    expect(existsSync(result.featureFile)).toBe(true);
    expect(result.featureName).toBe("todoList");
    expect(result.packageName).toBe("@cosmicdrift/kumiko-sample-todo-list");
  });

  test("tsconfig.json is strict, uses bundler resolution and emits nothing", () => {
    const tsconfig = JSON.parse(scaffolded("todoList").text("tsconfig.json"));
    expect(tsconfig.compilerOptions).toMatchObject({
      strict: true,
      noUncheckedIndexedAccess: true,
      moduleResolution: "bundler",
      noEmit: true,
    });
    expect(tsconfig.include).toEqual(["src/**/*"]);
  });

  test("package.json is private, named as a sample and depends on the framework", () => {
    const pkg = JSON.parse(scaffolded("todoList").text("package.json"));
    expect(pkg.name).toBe("@cosmicdrift/kumiko-sample-todo-list");
    expect(pkg.private).toBe(true);
    expect(pkg.dependencies["@cosmicdrift/kumiko-framework"]).toBe("workspace:*");
  });

  test("feature.ts starts with the schema version and parses without errors", () => {
    const source = scaffolded("todoList").text("src/feature.ts");
    expect(source.startsWith(VERSION_HEADER)).toBe(true);
    const project = new Project({
      skipAddingFilesFromTsConfig: true,
      skipFileDependencyResolution: true,
      useInMemoryFileSystem: true,
    });
    const parsed = parseSourceFile(project.createSourceFile("scaffolded.ts", source));
    expect(parsed.errors).toEqual([]);
    expect(parsed.featureName).toBe("todoList");
    // The starter pattern is an entity, so the user has something to extend.
    expect(parsed.patterns[0]?.kind).toBe("entity");
  });

  test("the package name of a camelCase feature is kebab-case", () => {
    expect(scaffolded("userProfileCustomization").result.packageName).toBe(
      "@cosmicdrift/kumiko-sample-user-profile-customization",
    );
  });

  test.each([
    ["", /feature name is required/],
    ["TodoList", /not a valid feature name/],
    ["todo-list", /not a valid feature name/],
    ["1todo", /not a valid feature name/],
    ["delete", /reserved word/],
  ])("rejects the name %j", (name, message) => {
    expect(() => scaffolded(name)).toThrow(message);
  });

  test("the default destination is samples/recipes/<kebab> of the repo", () => {
    const repoRoot = folder();
    const result = scaffoldFeature({ name: "todoList", repoRoot });
    expect(result.destination).toBe(join(repoRoot, "samples", "recipes", "todo-list"));
  });

  test("refuses to overwrite an existing destination", () => {
    const { destination } = scaffolded("todoList").result;
    expect(() => scaffoldFeature({ name: "todoList", destination })).toThrow(/already exists/);
  });
});

describe("scaffoldAppFeature", () => {
  const RUN_CONFIG = "src/run-config.ts";
  let generatedRunConfig = "";
  beforeAll(async () => {
    const destination = join(folder(), "my-shop");
    await scaffoldApp({ name: "my-shop", destination });
    generatedRunConfig = textOf(destination)(RUN_CONFIG);
  });

  /** An app with the run-config.ts of a newly generated app and these features. */
  function appWith(...features: string[]) {
    const appRoot = folder({ [RUN_CONFIG]: generatedRunConfig });
    const add = (name: string) => scaffoldAppFeature({ name, appRoot });
    const results = features.map(add);
    return {
      add,
      results,
      text: textOf(appRoot),
      has: (file: string) => existsSync(join(appRoot, file)),
      writeRunConfig: (content: string) => writeFileSync(join(appRoot, RUN_CONFIG), content),
      removeFeature: (name: string) =>
        rmSync(join(appRoot, "src/features", name), { recursive: true }),
    };
  }

  const mentions = (runConfig: string): readonly string[] =>
    runConfig.match(/productCatalogFeature/g) ?? [];
  const MOUNTED_ONCE = ["productCatalogFeature", "productCatalogFeature"]; // import, array entry

  test("writes all files of the app feature convention", () => {
    const { results, has } = appWith("product-catalog");
    const files = [
      "src/features/product-catalog/feature.ts",
      "src/features/product-catalog/index.ts",
      "src/features/product-catalog/constants.ts",
      "src/features/product-catalog/i18n.ts",
      "src/features/product-catalog/schema/product-catalog-item.ts",
      "src/features/product-catalog/schema/index.ts",
      "src/features/product-catalog/web/index.ts",
      "src/features/product-catalog/__tests__/feature.boot.test.ts",
    ];
    expect(results[0]?.featureName).toBe("product-catalog");
    expect(results[0]?.files).toEqual(files);
    expect(files.filter((file) => !has(file))).toEqual([]);
  });

  test("feature.ts registers the CRUD handlers of the entity from schema/ and the keys from i18n.ts", () => {
    const feature = appWith("product-catalog").text("src/features/product-catalog/feature.ts");
    expect(feature).toContain("defineFeature(PRODUCT_CATALOG_FEATURE");
    expect(feature).toContain("export const productCatalogFeature");
    expect(feature).toContain("r.crud(productCatalogItemEntity,");
    expect(feature).toContain('type: "entityList"');
    expect(feature).toContain("r.translations({ keys: productCatalogTranslationKeys })");
    // Entity fields belong in schema/ rather than inline in feature.ts.
    expect(feature).not.toContain("fields:");
  });

  test("satisfies the boot rules: sortable field, defaultSort, required i18n keys", () => {
    const { text } = appWith("product-catalog");
    const entity = text("src/features/product-catalog/schema/product-catalog-item.ts");
    expect(entity).toContain("sortable: true");
    expect(entity).toContain('name: "product-catalog-item"');
    expect(text("src/features/product-catalog/feature.ts")).toContain(
      'defaultSort: { field: "title", dir: "asc" }',
    );
    const i18n = text("src/features/product-catalog/i18n.ts");
    expect(i18n).toContain('"screen:items.title"');
    expect(i18n).toContain('"product-catalog:entity:product-catalog-item:field:title"');
  });

  test("web/index.ts is a client stub, __tests__ contains a validateBoot test", () => {
    const { text } = appWith("product-catalog");
    const web = text("src/features/product-catalog/web/index.ts");
    expect(web).not.toContain("@runtime");
    expect(web).toContain("export const productCatalogClient: ClientFeatureDefinition");
    expect(text("src/features/product-catalog/__tests__/feature.boot.test.ts")).toContain(
      "validateBoot([productCatalogFeature])",
    );
  });

  test("the scaffolded feature boots", async () => {
    const appRoot = folder({}, { inRepo: true });
    scaffoldAppFeature({ name: "boot-probe", appRoot });
    const scaffolded: {
      readonly bootProbeFeature: Parameters<typeof validateBoot>[0][number];
    } = await import(join(appRoot, "src/features/boot-probe/feature.ts"));
    expect(() => validateBoot([scaffolded.bootProbeFeature])).not.toThrow();
  });

  test("mounts itself in run-config.ts", () => {
    const { results, text } = appWith("product-catalog");
    expect(results[0]?.autoMounted).toBe(true);
    expect(text(RUN_CONFIG)).toContain(
      `import { productCatalogFeature } from "./features/product-catalog";`,
    );
    expect(mentions(text(RUN_CONFIG))).toEqual(MOUNTED_ONCE);
    expect(text(RUN_CONFIG)).toMatch(/\]\s*as const;/);
  });

  test("a second feature leaves the first one mounted exactly once", () => {
    const { add, text } = appWith("product-catalog");
    const before = text(RUN_CONFIG);
    add("billing");
    expect(text(RUN_CONFIG)).toContain("billingFeature");
    expect(mentions(text(RUN_CONFIG))).toEqual(MOUNTED_ONCE);
    expect(before.length).toBeLessThan(text(RUN_CONFIG).length);
  });

  // Only the feature folder goes, otherwise the "already exists" check would stop the second run.
  test("scaffolding a mounted feature again leaves run-config.ts byte-identical", () => {
    const { add, removeFeature, text } = appWith("product-catalog");
    const before = text(RUN_CONFIG);
    removeFeature("product-catalog");
    expect(add("product-catalog").autoMounted).toBe(true);
    expect(text(RUN_CONFIG)).toBe(before);
    expect(mentions(before)).toEqual(MOUNTED_ONCE);
  });

  test("restores a missing APP_FEATURES entry when only the import is left", () => {
    const { add, removeFeature, text, writeRunConfig } = appWith("product-catalog");
    removeFeature("product-catalog");
    const importOnly = text(RUN_CONFIG).replace(/,\s*productCatalogFeature(?=\s*\])/, "");
    // Otherwise the regex removed nothing and the test would prove nothing.
    expect(importOnly).toContain(
      'import { productCatalogFeature } from "./features/product-catalog";',
    );
    expect(mentions(importOnly)).toHaveLength(1);
    writeRunConfig(importOnly);

    expect(add("product-catalog").autoMounted).toBe(true);
    expect(mentions(text(RUN_CONFIG))).toEqual(MOUNTED_ONCE);
    expect(text(RUN_CONFIG)).toMatch(/\]\s*as const;/);
  });

  test("removes its files when run-config.ts has no APP_FEATURES, so a second run works", () => {
    const { add, has, writeRunConfig } = appWith();
    writeRunConfig("export const NOT_APP_FEATURES = [];\n");
    expect(() => add("orders")).toThrow(/APP_FEATURES/);
    expect(has("src/features/orders")).toBe(false);

    writeRunConfig("export const APP_FEATURES = [] as const;\n");
    expect(add("orders").autoMounted).toBe(true);
    expect(has("src/features/orders/feature.ts")).toBe(true);
  });

  test("without a run-config.ts it scaffolds but mounts nothing", () => {
    const result = scaffoldAppFeature({ name: "bar", appRoot: join(folder(), "no-app") });
    expect(result.autoMounted).toBe(false);
  });

  // A trailing or double hyphen would give an invalid identifier like `product-Feature`.
  test.each(["ProductCatalog", "product_catalog", "product-", "foo--bar"])(
    "rejects the name %s (kebab-case)",
    (name) => {
      expect(() => appWith(name)).toThrow(/kebab-case/);
    },
  );

  test("refuses to overwrite an existing feature folder", () => {
    expect(() => appWith("billing", "billing")).toThrow(/already exists/);
  });
});

import { describe, expect, test } from "bun:test";
import { Project } from "ts-morph";
import { guard } from "../guard-app-feature-structure";

function parse(source: string, file: string) {
  const project = new Project({ useInMemoryFileSystem: true });
  return project.createSourceFile(file, source);
}

function violationsOf(source: string, file: string) {
  return guard.run([parse(source, file)]).violations;
}

function registerFeature(body: string): string {
  return `export const f = (r: { screen: (d: unknown) => void }) => {
${body}
};`;
}

const body310 = Array.from({ length: 310 }, (_, i) => `// Zeile ${i}`).join("\n");
const oversized = `${body310}\nexport const f = 1;`;
const custom = registerFeature(`  r.screen({ id: "x", type: "custom" });`);
const customWithComponent = registerFeature(
  `  r.screen({ id: "x", type: "custom", component: "X" });`,
);
const jsxScreen = `export function Screen() { return <div />; }`;
const demo = "src/features/demo/feature.ts";
const bundled = "packages/bundled-features/src/demo/feature.ts";

describe("guard-app-feature-structure", () => {
  test.each<[string, string, string, string]>([
    [
      "web.tsx monolith",
      `export const screens = {};`,
      "src/features/money-horse/web.tsx",
      "monolith",
    ],
    ["feature.ts logic dump", oversized, demo, "lines"],
    ["custom screen without tag", custom, demo, "custom"],
    ["custom screen in bundled-features", custom, bundled, "custom"],
    ["logic dump in bundled-features", oversized, bundled, "lines"],
    [
      "line limit in exempt sample paths",
      oversized,
      "/samples/apps/styleguide/src/features/gallery/feature.ts",
      "lines",
    ],
    ["recipe src/feature.ts limit", oversized, "samples/recipes/demo/src/feature.ts", "lines"],
    [
      "web.ts at recipe src root",
      `export const x = 1;`,
      "samples/recipes/demo/src/web.ts",
      "web monolith",
    ],
    [
      "nested recipe feature keeps its web/ root",
      `// @runtime client\nexport const x = 1;`,
      "samples/recipes/demo/src/features/shop/web/constants.ts",
      "redundant",
    ],
  ])("flags: %s", (_name, source, file, needle) => {
    const violations = violationsOf(source, file);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain(needle);
  });

  test.each<[string, string, string]>([
    ["JSX screen at feature root", jsxScreen, "src/features/demo/screen.tsx"],
    [
      "custom screen in other sample apps",
      customWithComponent,
      "/samples/apps/ui-walkthrough/src/features/rental/feature.ts",
    ],
  ])("flags: %s", (_name, source, file) => {
    expect(violationsOf(source, file)).toHaveLength(1);
  });

  test.each<[string, string, string]>([
    ["screens under web/", jsxScreen, "src/features/demo/web/screen.tsx"],
    [
      "nested type custom in a declarative r.screen",
      registerFeature(
        `  r.screen({ id: "x", type: "entityList", widgets: [{ type: "custom" }] });`,
      ),
      demo,
    ],
    [
      "allowlisted custom screen and other type props",
      registerFeature(`  // kumiko-lint-ignore app-feature-structure Designer-Screen, externes UI
  r.screen({ id: "x", type: "custom" });
  r.screen({ id: "y", type: "entityList" });
  const config = { type: "custom" };
  void config;`),
      demo,
    ],
    [
      "allowlisted custom screen in bundled-features",
      registerFeature(`  // kumiko-lint-ignore app-feature-structure Auth-Flow, kein deklarativer Screen-Typ
  r.screen({ id: "x", type: "custom" });`),
      bundled,
    ],
    [
      "showcase gallery",
      customWithComponent,
      "/samples/apps/showcase/src/features/gallery/feature.ts",
    ],
    ["screens-nav recipe", customWithComponent, "/samples/recipes/screens-nav/src/feature.ts"],
  ])("allows: %s", (_name, source, file) => {
    expect(violationsOf(source, file)).toHaveLength(0);
  });

  test("scan includes bundled-features src paths", () => {
    expect(guard.scan.frameworkWithin?.some((g) => g.includes("bundled-features"))).toBe(true);
  });

  test("scan includes sample apps and recipes", () => {
    expect(guard.scan.frameworkWithin).toContain("samples/apps/*/src/features/**");
    expect(guard.scan.frameworkWithin).toContain("samples/recipes/*/src/**");
  });
});

describe("guard-app-feature-structure: @runtime client marker", () => {
  const marked = `// @runtime client\nexport const FEATURE = "demo";`;

  test.each<[string, string, string]>([
    ["outside web/ is client code in the server tree", "constants.ts", "move it under web/"],
    ["under web/ is redundant", "web/constants.ts", "redundant"],
  ])("flags the marker %s", (_name, path, needle) => {
    const violations = violationsOf(marked, `src/features/demo/${path}`);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain(needle);
  });

  test.each(["dev", "scripts"])("flags the marker under %s/ without advising web/", (dir) => {
    const source = `// @runtime client\nexport const x = 1;`;
    const message = violationsOf(source, `src/features/demo/${dir}/seed.ts`)[0]?.message ?? "";
    expect(message).toContain("remove the marker");
    expect(message).not.toContain("move it under web/");
  });

  test("also applies in bundled-features and to nested paths", () => {
    const violations = violationsOf(
      `// @runtime client\nexport const x = 1;`,
      "packages/bundled-features/src/billing-foundation/consumer-protection/consent-locale.ts",
    );
    expect(violations).toHaveLength(1);
  });

  test("leaves files without a marker and other markers alone", () => {
    const plain = parse(`export const x = 1;`, "src/features/demo/constants.ts");
    const dev = parse(`// @runtime dev\nexport const x = 1;`, "src/features/demo/seed.ts");
    expect(guard.run([plain, dev]).violations).toHaveLength(0);
  });
});

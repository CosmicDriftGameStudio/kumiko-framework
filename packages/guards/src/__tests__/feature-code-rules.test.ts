import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { guard as appFeatureStructure } from "../guard-app-feature-structure";
import { computeOrphans, extractFeatureId } from "../guard-feature-integration-tests";
import { handlerDefinitionFindings } from "../guard-handler-definitions";
import { guard as noLogicInViews } from "../guard-no-logic-in-views";
import { guard as screenConventions } from "../guard-screen-conventions";
import { guard as writeHandlerQns } from "../guard-write-handler-qns";
import { messagesOf } from "./_rule-stage";
import { memoryProject } from "./source-fixtures";

describe("Handler Definitions guard", () => {
  const DEMO = "src/features/demo";
  const WRITE = `export const archive = defineWriteHandler({ name: "a", handler: async () => ({}) });\n`;
  const QUERY = `export const list = defineQueryHandler({ name: "l", handler: async () => ({}) });\n`;
  const findingsFor = (file: string, source: string) =>
    handlerDefinitionFindings(memoryProject({ [`/repo/${file}`]: source }).getSourceFiles(), [
      { absPath: "/repo" },
    ]);

  test.each([
    [
      "an inline literal in feature.ts",
      `${DEMO}/feature.ts`,
      `r.writeHandler({ name: "x", handler: async () => ({}) });\n`,
      1,
    ],
    ["a second handler of a wrong kind", `${DEMO}/handlers/both.write.ts`, WRITE + QUERY, 2],
    ["a write handler in a .query.ts file", `${DEMO}/handlers/list.query.ts`, WRITE, 1],
    ["a handler file without a kind suffix", `${DEMO}/handlers/archive.ts`, WRITE, 1],
    [
      "a literal typed WriteHandlerDef",
      `${DEMO}/lib/x.ts`,
      `export const h: WriteHandlerDef = { name: "a", handler: async () => ({}) };\n`,
      1,
    ],
    [
      "a typed variable initialised by defineWriteHandler, only as a layout finding",
      `${DEMO}/lib/x.ts`,
      `export const h: WriteHandlerDef = defineWriteHandler({ name: "a", handler: async () => ({}) });\n`,
      1,
    ],
    [
      "a typed literal outside any feature",
      "src/lib/x.ts",
      `export const h: WriteHandlerDef = { name: "a" };\n`,
      1,
    ],
    [
      "a function returning a literal as QueryHandlerDef",
      "src/lib/x.ts",
      `export function make(): QueryHandlerDef {\n  return { name: "a" };\n}\n`,
      1,
    ],
    [
      "satisfies and as on a literal",
      "src/lib/x.ts",
      `export const a = { name: "a" } satisfies WriteHandlerDef;\nexport const b = { name: "b" } as QueryHandlerDef;\n`,
      2,
    ],
  ])("counts %s", (_name, file, source, count) => {
    expect(findingsFor(file, source)).toEqual({ [file]: count });
  });

  test.each([
    ["one handler in handlers/<topic>.write.ts", `${DEMO}/handlers/archive.write.ts`, WRITE],
    ["a definition call outside a feature", "src/lib/x.ts", WRITE],
    [
      "calls of inherited object methods",
      `${DEMO}/web/format.ts`,
      `export const a = (value: number) => value.toString();
export const b = (x: unknown) => String(x).valueOf();
export const c = (x: { constructor: (v: number) => unknown }) => x.constructor(1);
export const d = (x: object) => x.hasOwnProperty('k');
`,
    ],
    [
      "a finding under a line marker",
      `${DEMO}/lib/x.ts`,
      `// kumiko-lint-ignore handler-definitions legacy shape kept for import\nexport const h: WriteHandlerDef = { name: "a" };\n`,
    ],
    [
      "a file with a marker in its leading comment",
      `${DEMO}/feature.ts`,
      `// kumiko-lint-ignore-file handler-definitions legacy registration kept\n${WRITE}`,
    ],
  ])("does not count %s", (_name, file, source) => {
    expect(findingsFor(file, source)).toEqual({});
  });
});

describe("No-Logic-In-Views Guard", () => {
  const messages = (source: string, file = "src/features/demo/web/x.tsx") =>
    messagesOf(noLogicInViews, { [file]: source });

  // The 6 real money-horse functions that belong in lib/.
  test.each(
    Object.entries({
      "control flow and computation": `function paidFraction(principal: number, remaining: number): number {
  if (principal <= 0) return 0;
  return Math.max(0, Math.min(1, (principal - remaining) / principal));
}`,
      "local bindings and map": `function parseTxLines(raw: unknown): { readonly amount: number }[] {
  const arr = typeof raw === "string" ? [] : Array.isArray(raw) ? raw : [];
  return arr.map((l) => ({ amount: Number((l as Record<string, unknown>)?.["amount"] ?? 0) }));
}`,
      "try/catch": `function safeJsonArray(s: string): unknown[] {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}`,
      "bindings, if and ternary": `function withWindfall(refinance: BausparRefinance, windfall: number): WindfallOutcome {
  const proj = calcBauspar({ ...refinance.input, guthaben: refinance.input.guthaben + windfall });
  if (!proj.reachesAllotment) return { kind: "never" };
  const monthsLate = monthIndex(proj.allotmentDate) - monthIndex(refinance.targetEnd);
  return monthsLate <= 0 ? { kind: "inTime" } : { kind: "late", monthsLate };
}`,
      "a single return with a domain call": `function summarize(s: ScenarioDraft, rentalIncome: number): ScenarioSummary {
  return summarizeScenario({ sum: s.sum as number, interest: s.interest as number });
}`,
      "let and forEach": `function bestIndex(values: ReadonlyArray<number | null>): number {
  let best = -1;
  let min = Number.POSITIVE_INFINITY;
  values.forEach((v, i) => { if (v !== null && v < min) { min = v; best = i; } });
  return best;
}`,
    }),
  )("flags %s", (_name, source) => {
    expect(messages(source)).toHaveLength(1);
  });

  test.each(
    Object.entries({
      "a type guard": `function isNum(value: number | undefined): value is number {
  return typeof value === "number" && value > 0;
}`,
      "a single-return predicate without a call": `function isComplete(s: ScenarioDraft): boolean {
  return (
    typeof s.sum === "number" && s.sum > 0 &&
    typeof s.interest === "number" && s.interest > 0 &&
    typeof s.repayment === "number"
  );
}`,
      "a predicate with a primitive method": `function isComplete(d: BausparDraft): boolean {
  return d.name.trim().length > 0 && (d.bausparsumme ?? 0) > 0 && d.start.length > 0;
}`,
      "a component": `export function RefinanceVerdict({ refinance }: { refinance: X }): ReactNode {
  const proj = compute(refinance);
  return <div>{proj.value}</div>;
}`,
      "a PascalCase cell renderer without JSX": `function EuroCell({ value }: { value: number }): ReactNode {
  return formatEuro(value);
}`,
      "a hook": `function useOptimizer(input: number): number {
  const [state, setState] = useState(input);
  return state * 2;
}`,
      "an arrow predicate": "const isPositive = (v: number) => v > 0;",
      "a helper nested in a component": `export function Screen(): ReactNode {
  function handleClick() { const x = compute(); return x + 1; }
  return <button onClick={handleClick} />;
}`,
      "an ignore tag on the line above": `// kumiko-lint-ignore no-logic-in-views Hot-Path, bewusst inline
function bestIndex(values: number[]): number {
  let best = -1;
  values.forEach((v, i) => { if (v > best) best = i; });
  return best;
}`,
      "an ignore tag on the same line": `function bestIndex(values: number[]): number { // kumiko-lint-ignore no-logic-in-views Hot-Path, bewusst inline
  let best = -1;
  values.forEach((v, i) => { if (v > best) best = i; });
  return best;
}`,
    }),
  )("allows %s", (_name, source) => {
    expect(messages(source)).toEqual([]);
  });

  test("skips test and integration files", () => {
    const logic = "function compute(): number { const x = 1; return x + 1; }";
    expect(messages(logic)).toHaveLength(1);
    expect(messages(logic, "src/features/demo/web/__tests__/x.test.tsx")).toEqual([]);
    expect(messages(logic, "src/features/demo/web/x.integration.tsx")).toEqual([]);
  });
});

describe("App-Feature-Structure Guard", () => {
  const FEATURE = "src/features/demo/feature.ts";
  const BUNDLED = "packages/bundled-features/src/demo/feature.ts";
  const JSX_SCREEN = `export function Screen() { return <div />; }`;
  const CLIENT = `// @runtime client\nexport const x = 1;`;
  const OVERSIZED = `${"// Zeile\n".repeat(310)}export const f = 1;`;
  const register = (body: string) =>
    `export const f = (r: { screen: (d: unknown) => void }) => {\n${body}\n};`;
  const CUSTOM = register(`  r.screen({ id: "x", type: "custom" });`);
  const WITH_COMPONENT = register(`  r.screen({ id: "x", type: "custom", component: "X" });`);
  const messages = (source: string, file: string) =>
    messagesOf(appFeatureStructure, { [file]: source });

  test.each([
    ["src/features/money-horse/web.tsx", "monolith", `export const screens = {};`],
    [FEATURE, "lines", OVERSIZED],
    [FEATURE, "custom", CUSTOM],
    [BUNDLED, "custom", CUSTOM],
    [BUNDLED, "lines", OVERSIZED],
    ["/samples/apps/styleguide/src/features/gallery/feature.ts", "lines", OVERSIZED],
    ["samples/recipes/demo/src/feature.ts", "lines", OVERSIZED],
    ["samples/recipes/demo/src/web.ts", "web monolith", `export const x = 1;`],
    ["src/features/demo/screen.tsx", "", JSX_SCREEN],
    ["/samples/apps/ui-walkthrough/src/features/rental/feature.ts", "custom", WITH_COMPONENT],
    // The client marker: outside web/ it is client code in the server tree, under web/ redundant.
    ["samples/recipes/demo/src/features/shop/web/constants.ts", "redundant", CLIENT],
    ["src/features/demo/web/constants.ts", "redundant", CLIENT],
    ["src/features/demo/constants.ts", "move it under web/", CLIENT],
    [
      "packages/bundled-features/src/billing-foundation/consumer-protection/consent-locale.ts",
      "",
      CLIENT,
    ],
  ])("flags %s once with '%s'", (file, needle, source) => {
    expect(messages(source, file)).toEqual([expect.stringContaining(needle)]);
  });

  test.each(["dev", "scripts"])("flags the marker under %s/ without advising web/", (dir) => {
    const [message] = messages(CLIENT, `src/features/demo/${dir}/seed.ts`);
    expect(message).toContain("remove the marker");
    expect(message).not.toContain("move it under web/");
  });

  test.each([
    ["screens under web/", "src/features/demo/web/screen.tsx", JSX_SCREEN],
    [
      "nested type custom in a declarative r.screen",
      FEATURE,
      register(`  r.screen({ id: "x", type: "entityList", widgets: [{ type: "custom" }] });`),
    ],
    [
      "an allowlisted custom screen and other type props",
      FEATURE,
      register(`  // kumiko-lint-ignore app-feature-structure Designer-Screen, externes UI
  r.screen({ id: "x", type: "custom" });
  r.screen({ id: "y", type: "entityList" });
  const config = { type: "custom" };
  void config;`),
    ],
    [
      "an allowlisted custom screen in bundled-features",
      BUNDLED,
      register(`  // kumiko-lint-ignore app-feature-structure Auth-Flow, kein deklarativer Screen-Typ
  r.screen({ id: "x", type: "custom" });`),
    ],
    [
      "the showcase gallery",
      "/samples/apps/showcase/src/features/gallery/feature.ts",
      WITH_COMPONENT,
    ],
    ["the screens-nav recipe", "/samples/recipes/screens-nav/src/feature.ts", WITH_COMPONENT],
    ["a file without a marker", "src/features/demo/constants.ts", `export const x = 1;`],
    ["other markers", "src/features/demo/seed.ts", `// @runtime dev\nexport const x = 1;`],
  ])("allows %s", (_name, file, source) => {
    expect(messages(source, file)).toEqual([]);
  });

  test("scans bundled-features, sample apps and recipes", () => {
    const globs = appFeatureStructure.scan.frameworkWithin;
    expect(globs?.some((glob) => glob.includes("bundled-features"))).toBe(true);
    expect(globs).toContain("samples/apps/*/src/features/**");
    expect(globs).toContain("samples/recipes/*/src/**");
  });
});

describe("Screen-Conventions Guard relatedList", () => {
  test.each([
    ["flags neither rowClick nor rowActions", "", 1],
    ["accepts a section that declares itself readOnly", ", readOnly: true", 0],
    ["accepts a section with rowActions", ", rowActions: []", 0],
  ])("%s", (_name, option, count) => {
    const source = `
      export const demo: ProjectionDetailScreenDefinition = {
        id: "demo",
        type: "projectionDetail",
        layout: {
          sections: [{ kind: "relatedList", title: "t", query: "a:query:b", columns: []${option} }],
        },
      };
    `;
    const file = "packages/bundled-features/src/demo/screens.ts";
    expect(messagesOf(screenConventions, { [file]: source })).toHaveLength(count);
  });
});

describe("Write-Handler-QN Guard", () => {
  const UNKNOWN_QN = "totally-fake-feature:write:nonexistent-handler";
  // The guard reads feature-manifest.json off disk below process.cwd(), so the in-memory file
  // must sit at a real repo path for the manifest subtree to match.
  const messages = (file: string) =>
    messagesOf(writeHandlerQns, {
      [join(process.cwd(), "samples/apps", file)]: `dispatcher.write("${UNKNOWN_QN}", {});`,
    });

  test("flags an unknown QN inside the manifest subtree, not in other sample apps", () => {
    expect(messages("use-all-bundled/src/some-screen.tsx")).toEqual([
      expect.stringContaining(UNKNOWN_QN),
    ]);
    expect(messages("styleguide/src/features/content/web-test-fixture.tsx")).toEqual([]);
  });
});

describe("Feature-Integration-Tests Guard", () => {
  const BUNDLED = "/repo/packages/bundled-features/src";
  const AUDIT_TEST = `${BUNDLED}/audit/__tests__/audit.integration.test.ts`;
  const WALKTHROUGH = "/repo/packages/dev-server/src/__tests__/walkthrough.integration.test.ts";
  const PACKAGE = "@cosmicdrift/kumiko-bundled-features";

  test.each([
    ["a relative '../feature' import", "../feature", AUDIT_TEST, "audit"],
    ["a same-level import", "./feature", `${BUNDLED}/audit/some.integration.test.ts`, "audit"],
    ["the package subpath", `${PACKAGE}/auth-foundation`, WALKTHROUGH, "auth-foundation"],
    ["a barrel without a subpath", PACKAGE, WALKTHROUGH, null],
    [
      "a sibling module inside the feature directory",
      "../tenant-defaults",
      `${BUNDLED}/tenant-settings/__tests__/tenant-settings.integration.test.ts`,
      "tenant-settings",
    ],
    [
      "a relative barrel of another feature",
      "../../config",
      `${BUNDLED}/tenant-lifecycle/__tests__/tenant-lifecycle.integration.test.ts`,
      "config",
    ],
    [
      "a relative import outside bundled-features/src",
      "../event-store",
      "/repo/packages/framework/src/pipeline/__tests__/pipeline.integration.test.ts",
      null,
    ],
    ["an unrelated package", "@cosmicdrift/kumiko-framework/engine", AUDIT_TEST, null],
    ["a bare 'feature' package", "feature", "/repo/x.ts", null],
    // Helpers and fixtures do not prove the feature itself is imported.
    ["an import that never leaves __tests__", "./helpers", AUDIT_TEST, null],
  ])("%s: '%s' from %s belongs to %p", (_name, specifier, testFile, feature) => {
    expect(extractFeatureId(specifier, testFile)).toBe(feature);
  });

  test("reports features no integration test imports, unless the passed allowlist names them", () => {
    const features = new Map([
      ["audit", "packages/bundled-features/src/audit/feature.ts"],
      ["sessions", "packages/bundled-features/src/sessions/feature.ts"],
    ]);
    expect(computeOrphans(features, new Set(["audit"]), new Set())).toEqual([
      expect.objectContaining({ name: "sessions" }),
    ]);
    expect(computeOrphans(features, new Set(["audit", "sessions"]), new Set())).toEqual([]);
    expect(computeOrphans(features, new Set(["audit"]), new Set(["sessions"]))).toEqual([]);
  });
});

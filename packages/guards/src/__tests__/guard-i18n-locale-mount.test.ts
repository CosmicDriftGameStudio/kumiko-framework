import { describe, expect, test } from "bun:test";
import { Project } from "ts-morph";
import {
  findViolations,
  hasLocaleDeDependency,
  nearestPackageJson,
} from "../guard-i18n-locale-mount";

const DEPENDENCY = { "@cosmicdrift/kumiko-locale-de": "0.1.0" };
const GATED = { name: "repo", dependencies: DEPENDENCY };
const UNGATED = { name: "repo" };
const MOUNT = "/repo/src/client-app.tsx";
const FEATURES = "/repo/src/app-client-features.tsx";
const OPTIONS = "/repo/src/app-options.tsx";

function projectWith(files: Record<string, string>): Project {
  const project = new Project({ useInMemoryFileSystem: true });
  for (const [path, text] of Object.entries(files)) {
    project.getFileSystem().writeFileSync(path, text);
  }
  return project;
}

// A second package.json one level up makes everything below /other-repo a foreign repo; its files
// are known to the project but not part of the scan.
function findIn(files: Record<string, string>, manifest: object = GATED) {
  const project = projectWith({
    "/repo/package.json": JSON.stringify(manifest),
    "/other-repo/package.json": JSON.stringify({ name: "other-repo" }),
  });
  const sources = Object.entries(files).map(([path, text]) => project.createSourceFile(path, text));
  return findViolations(sources.filter((file) => file.getFilePath().startsWith("/repo/")));
}

// The localeDe() call keeps the server-side rule quiet, so only the client mount point under
// test can produce a finding.
const SERVER = { "/repo/src/run-config.ts": "export const features = [localeDe()];" };
const mounted = (source: string, others: Record<string, string> = {}, manifest: object = GATED) =>
  findIn({ ...SERVER, ...others, [MOUNT]: source }, manifest);
const finding = (part: string) => [
  expect.objectContaining({ message: expect.stringContaining(part) }),
];
const MISSING = finding("localeDeClient() missing");

const provider = (bundles: string) =>
  `const x = <LocaleProvider resolver={r} fallbackBundles={${bundles}}>{y}</LocaleProvider>;`;

describe("package.json lookup", () => {
  test("nearestPackageJson walks up from a nested dir and may find nothing", () => {
    const files = projectWith({ "/repo/package.json": "{}" }).getFileSystem();
    expect(nearestPackageJson(files, "/repo/src/features/x/web")).toBe("/repo/package.json");
    expect(nearestPackageJson(files, "/nowhere/src")).toBeUndefined();
  });

  test.each<[string, boolean]>([
    [JSON.stringify(GATED), true],
    [JSON.stringify({ name: "repo", devDependencies: DEPENDENCY }), true],
    [JSON.stringify(UNGATED), false],
    ["{ not json", false],
  ])("hasLocaleDeDependency of %s: %p", (manifest, expected) => {
    const files = projectWith({ "/repo/package.json": manifest }).getFileSystem();
    expect(hasLocaleDeDependency(files, "/repo/package.json")).toBe(expected);
  });
});

describe("server-side localeDe()", () => {
  const NO_CALL = { "/repo/src/run-config.ts": "export const features = [];" };

  test("no call anywhere in a gated repo is flagged against package.json", () => {
    expect(findIn(NO_CALL)).toEqual([
      expect.objectContaining({
        file: "/repo/package.json",
        message: expect.stringContaining("server-side localeDe() call"),
      }),
    ]);
  });

  test("one call is enough, and an ungated repo needs none", () => {
    expect(findIn(SERVER)).toEqual([]);
    expect(findIn(NO_CALL, UNGATED)).toEqual([]);
  });
});

describe("raw LocaleProvider", () => {
  const german = (suffix = "") =>
    `export const BUNDLES = [{ de: bundle }, defaultTranslations]${suffix};`;

  test.each([
    provider("[{ de: bundle }, defaultTranslations]"),
    provider("[localeDeClient().translations, defaultTranslations]"),
    "const x = <LocaleProvider resolver={r} fallbackBundles={[defaultTranslations]} lazyBundles={[{ translations: localeDeOnDemandClient().lazyTranslations }]}>{y}</LocaleProvider>;",
    `${german()}\n${provider("BUNDLES")}`,
    `${german(" as const")}\n${provider("BUNDLES")}`,
    // In active use for other constants, so it must keep resolving for bundle arrays too.
    `${german(" as const satisfies readonly unknown[]")}\n${provider("BUNDLES")}`,
    `${german()}\n${provider("[...BUNDLES]")}`,
    `${german(" as const")}\n${provider("[...BUNDLES]")}`,
    "const x = <SomethingElse fallbackBundles={[defaultTranslations]} />;",
  ])("clean: %s", (source) => {
    expect(mounted(source)).toEqual([]);
  });

  const PLAIN = "export const BUNDLES = [defaultTranslations] as const;";
  test.each([
    provider("[defaultTranslations]"),
    `${PLAIN}\n${provider("BUNDLES")}`,
    `${PLAIN}\n${provider("[...BUNDLES]")}`,
    // Cycles end in a violation instead of a stack overflow.
    `const a = [...b];\nconst b = [...a];\n${provider("a")}`,
    `const A = B;\nconst B = A;\n${provider("A")}`,
  ])("flagged: %s", (source) => {
    expect(mounted(source)).toEqual(finding("LocaleProvider"));
  });
});

describe("mount call in one file", () => {
  const GERMAN = "const GERMAN = { shell: X, clientFeatures: [localeDeClient()] };";
  const PLAIN = "const PLAIN = { shell: X, clientFeatures: [other()] };";

  test.each([
    // No mount marker at all is a legitimate opt-out.
    "export const x = <div>static</div>;",
    "createKumikoApp({ shell: X, clientFeatures: [localeDeClient(), other()] });",
    "createKumikoApp({ shell: X, clientFeatures: [localeDeOnDemandClient()] });",
    "createKumikoApp({ shell: X, clientFeatures: [...localeDeClient(), other()] });",
    "createKumikoApp({ shell: X, clientFeatures: [localeDeClient()] } satisfies AppOptions);",
    `${GERMAN}\ncreateKumikoApp(GERMAN);`,
    `${GERMAN}\ncreateKumikoApp(GERMAN as AppOptions);`,
    `${GERMAN}\ncreateKumikoApp({ ...(GERMAN as AppOptions), locale: r });`,
    `${GERMAN}\n${PLAIN}\ncreateKumikoApp({ ...PLAIN, ...GERMAN });`,
    "const REST = { shell: X };\ncreateKumikoApp({ clientFeatures: [localeDeClient()], ...REST });",
    "createKumikoApp({ clientFeatures: [localeDeClient()], ...(l !== undefined && { locale: l }) });",
    "createKumikoApp({ clientFeatures: [localeDeClient()], ...(cond ? { locale: 'de' } : {}) });",
    "createKumikoApp({ shell: X, ...(cond && { clientFeatures: [localeDeClient()] }) });",
    // The options type is another AST path for a shorthand property.
    `type Options = { clientFeatures: unknown[] };
declare function createKumikoApp(options: Options): void;
const clientFeatures = [localeDeClient()];
createKumikoApp({ clientFeatures });`,
  ])("clean: %s", (source) => {
    expect(mounted(source)).toEqual([]);
  });

  const OTHER_ONLY = "createKumikoApp({ shell: X, clientFeatures: [other()] });";
  test.each([
    OTHER_ONLY,
    `${PLAIN}\ncreateKumikoApp(PLAIN);`,
    `${PLAIN}\ncreateKumikoApp({ clientFeatures: [localeDeClient()], ...PLAIN });`,
    `${GERMAN}\n${PLAIN}\ncreateKumikoApp({ ...GERMAN, ...PLAIN });`,
    "createKumikoApp({ clientFeatures: [localeDeClient()], ...externalOptions });",
    "createKumikoApp({ shell: X, ...(cond && { clientFeatures: [other()] }) });",
    `createKumikoApp({
  ...(cond ? { clientFeatures: [localeDeClient()] } : { clientFeatures: [other()] }),
});`,
    "createKumikoApp({ shell: X, clientFeatures: [other()], ...(cond && buildOptions()) });",
    "const A = { ...B };\nconst B = { ...A };\ncreateKumikoApp({ ...A });",
    // German, but deeper than the depth bound.
    `const O0 = { clientFeatures: [localeDeClient()] };
${[1, 2, 3, 4, 5, 6, 7].map((n) => `const O${n} = { ...O${n - 1} };`).join("\n")}
createKumikoApp({ ...O7 });`,
  ])("flagged: %s", (source) => {
    expect(mounted(source)).toEqual(MISSING);
  });

  test("createPublicSurface without clientFeatures is flagged under its own name", () => {
    const violations = mounted("createPublicSurface({ shell: X });");
    expect(violations).toEqual(finding('"createPublicSurface(...)"'));
  });

  test("an ungated repo (no locale-de dependency) is not flagged", () => {
    expect(mounted(OTHER_ONLY, {}, UNGATED)).toEqual([]);
  });
});

describe("clientFeatures imported from another file", () => {
  const importFeatures = (from: string) => `import { clientFeatures } from "${from}";\n`;
  const SPREAD = "createKumikoApp({ shell: X, clientFeatures: [...clientFeatures, extra()] });";
  // A ShorthandPropertyAssignment is a different AST node than `clientFeatures: [...]`.
  const SHORTHAND = "createKumikoApp({ shell: X, clientFeatures });";

  test.each([SPREAD, SHORTHAND])("is resolved in %s", (call) => {
    const source = importFeatures("./app-client-features") + call;
    const list = (items: string) => ({
      [FEATURES]: `export const clientFeatures = [${items}];`,
    });
    expect(mounted(source, list("localeDeClient(), profileScreen"))).toEqual([]);
    expect(mounted(source, list("profileScreen"))).toEqual(MISSING);
  });

  // A foreign repo's declaration must be picked up neither by name nor through a relative import
  // that escapes the mount's own package.json root; both fail open.
  test.each([
    ["without an import binding", SPREAD],
    ["outside the own repo", importFeatures("../../other-repo/src/features") + SPREAD],
  ])("a list %s fails open", (_name, source) => {
    const foreign = "export const clientFeatures = [otherFeature()];";
    expect(mounted(source, { "/other-repo/src/features.tsx": foreign })).toEqual([]);
  });
});

describe("options object imported from another file", () => {
  const importOptions = (from: string) => `import { APP_OPTIONS } from "${from}";\n`;
  const SPREAD = "createKumikoApp({ ...APP_OPTIONS, locale: resolver() });";
  const PLAIN = "export const APP_OPTIONS = { shell: X, clientFeatures: [profileScreen] };";

  test.each<[name: string, call: string, others: Record<string, string>]>([
    [
      "its clientFeatures have localeDeClient()",
      SPREAD,
      { [OPTIONS]: "export const APP_OPTIONS = { shell: X, clientFeatures: [localeDeClient()] };" },
    ],
    [
      "clientFeatures is a shorthand of a further import",
      SPREAD,
      {
        [FEATURES]: "export const clientFeatures = [localeDeClient(), profileScreen];",
        [OPTIONS]: `import { clientFeatures } from "./app-client-features";
export const APP_OPTIONS = { shell: X, clientFeatures };`,
      },
    ],
    [
      "it spreads further imported options",
      SPREAD,
      {
        "/repo/src/base-options.tsx":
          "export const BASE_OPTIONS = { shell: X, clientFeatures: [localeDeClient()] };",
        [OPTIONS]: `import { BASE_OPTIONS } from "./base-options";
export const APP_OPTIONS = { ...BASE_OPTIONS, extra: true };`,
      },
    ],
    [
      "a literal clientFeatures at the call site wins",
      "createKumikoApp({ ...APP_OPTIONS, clientFeatures: [localeDeClient()] });",
      { [OPTIONS]: PLAIN },
    ],
  ])("clean when %s", (_name, call, others) => {
    expect(mounted(importOptions("./app-options") + call, others)).toEqual([]);
  });

  test("flagged without localeDeClient(), and when it resolves outside the own repo", () => {
    const own = importOptions("./app-options") + SPREAD;
    expect(mounted(own, { [OPTIONS]: PLAIN })).toEqual(MISSING);
    const foreign = importOptions("../../other-repo/src/app-options") + SPREAD;
    const german = "export const APP_OPTIONS = { clientFeatures: [localeDeClient()] };";
    expect(mounted(foreign, { "/other-repo/src/app-options.tsx": german })).toEqual(MISSING);
  });
});

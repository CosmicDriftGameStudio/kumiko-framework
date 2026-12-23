import { describe, expect, test } from "bun:test";
import { Project } from "ts-morph";
import {
  findViolations,
  hasLocaleDeDependency,
  nearestPackageJson,
} from "../guard-i18n-locale-mount";

const DEP = { "@cosmicdrift/kumiko-locale-de": "0.1.0" };
const MISSING = "localeDeClient() missing";
const APP = "/repo/src/app/mount.tsx";
const AUTH = "/repo/src/auth-mount.tsx";
const CLIENT_APP = "/repo/src/client-app.tsx";
const CLIENT = "/repo/src/client.tsx";
const FEATURES_FILE = "/repo/src/app-client-features.tsx";
const OPTIONS_FILE = "/repo/src/app-options.tsx";
const FOREIGN_PKG = "/other-repo/package.json";

function projectWith(manifest: object | string): Project {
  const project = new Project({ useInMemoryFileSystem: true });
  const text = typeof manifest === "string" ? manifest : JSON.stringify(manifest);
  project.getFileSystem().writeFileSync("/repo/package.json", text);
  return project;
}

const gatedProject = () => projectWith({ name: "repo", dependencies: DEP });
const ungatedProject = () => projectWith({ name: "repo" });

function findIn(files: Record<string, string>, project = gatedProject()) {
  const sources = Object.entries(files).map(([path, source]) =>
    project.createSourceFile(path, source),
  );
  return findViolations(sources);
}

const expectFlagged = (violations: ReturnType<typeof findViolations>, part: string) =>
  expect(violations.some((v) => v.message.includes(part))).toBe(true);

// The trailing localeDe() call keeps the server-side rule quiet, so only the
// client mount point under test can produce a finding.
const withServer = (...lines: string[]) => [...lines, "localeDe();"].join("\n");
const provider = (bundles: string) =>
  `const x = <LocaleProvider resolver={r} fallbackBundles={${bundles}}>{y}</LocaleProvider>;`;
const app = (options: string) => `createKumikoApp(${options});`;
const featureList = (items: string) => `export const clientFeatures = [${items}];`;
const appOptions = (body: string) => `export const APP_OPTIONS = { ${body} };`;
const importFeatures = (from: string) => `import { clientFeatures } from "${from}";`;
const importOptions = (from: string) => `import { APP_OPTIONS } from "${from}";`;
const spreadFeatures = app("{ shell: X, clientFeatures: [...clientFeatures, extra()] }");
const spreadOptions = app("{ ...APP_OPTIONS, locale: resolver() }");

function foreignRepo(path: string, source: string): Project {
  const project = gatedProject();
  project.getFileSystem().writeFileSync(FOREIGN_PKG, JSON.stringify({ name: "other-repo" }));
  project.createSourceFile(path, source);
  return project;
}

describe("guard-i18n-locale-mount — nearestPackageJson", () => {
  test("walks up from a nested src dir to the repo package.json", () => {
    const fs = gatedProject().getFileSystem();
    expect(nearestPackageJson(fs, "/repo/src/features/x/web")).toBe("/repo/package.json");
  });

  test("returns undefined when no package.json exists anywhere above", () => {
    const fs = new Project({ useInMemoryFileSystem: true }).getFileSystem();
    expect(nearestPackageJson(fs, "/nowhere/src")).toBeUndefined();
  });
});

describe("guard-i18n-locale-mount — hasLocaleDeDependency", () => {
  test.each<[string, object | string, boolean]>([
    ["true for a dependencies entry", { name: "repo", dependencies: DEP }, true],
    ["true for a devDependencies entry", { name: "repo", devDependencies: DEP }, true],
    ["false when the dependency is absent", { name: "repo" }, false],
    ["false on unparsable package.json instead of throwing", "{ not json", false],
  ])("%s", (_case, manifest, expected) => {
    const fs = projectWith(manifest).getFileSystem();
    expect(hasLocaleDeDependency(fs, "/repo/package.json")).toBe(expected);
  });
});

describe("guard-i18n-locale-mount — client mount points", () => {
  test.each<[string, string, string]>([
    [
      "createKumikoApp with localeDeClient() in clientFeatures",
      APP,
      withServer(app("{ shell: X, clientFeatures: [localeDeClient(), other()] }")),
    ],
    [
      "a file with no mount marker at all (legit opt-out)",
      "/repo/src/landing-mount.tsx",
      withServer("export const x = <div>static</div>;"),
    ],
    [
      "raw LocaleProvider with a de fallback bundle",
      AUTH,
      withServer(provider("[{ de: bundle }, defaultTranslations]")),
    ],
    [
      "fallbackBundles on an unrelated component",
      "/repo/src/other.tsx",
      withServer("const x = <SomethingElse fallbackBundles={[defaultTranslations]} />;"),
    ],
    [
      "localeDeClient() spread in clientFeatures",
      APP,
      withServer(app("{ shell: X, clientFeatures: [...localeDeClient(), other()] }")),
    ],
    [
      "localeDeClient().translations as LocaleProvider fallback element",
      AUTH,
      withServer(provider("[localeDeClient().translations, defaultTranslations]")),
    ],
  ])("%s is clean", (_case, path, source) => {
    expect(findIn({ [path]: source })).toHaveLength(0);
  });

  test.each<[string, string, string, string]>([
    [
      "createKumikoApp without localeDeClient()",
      APP,
      app("{ shell: X, clientFeatures: [other()] }"),
      MISSING,
    ],
    [
      "createPublicSurface without clientFeatures at all",
      "/repo/src/public/mount.tsx",
      "createPublicSurface({ shell: X });",
      '"createPublicSurface(...)"',
    ],
    [
      "raw LocaleProvider without a de fallback bundle",
      AUTH,
      provider("[defaultTranslations]"),
      "LocaleProvider",
    ],
  ])("%s is flagged", (_case, path, source, message) => {
    expectFlagged(findIn({ [path]: source }), message);
  });

  test("same violation in an ungated repo (no locale-de dependency) is not flagged", () => {
    const source = app("{ shell: X, clientFeatures: [other()] }");
    expect(findIn({ [APP]: source }, ungatedProject())).toHaveLength(0);
  });
});

// fallbackBundles may be an identifier to a same-repo array constant,
// optionally wrapped in `as const` / `satisfies`.
describe("guard-i18n-locale-mount — fallbackBundles identifier and as-const resolution", () => {
  const usage = (declaration: string, reference: string) =>
    findIn({ [AUTH]: withServer(declaration, provider(reference)) });
  const german = (suffix: string) =>
    `export const AUTH_FALLBACK_BUNDLES = [{ de: bundle }, defaultTranslations]${suffix};`;

  // `as const satisfies T[]` is in active use for other constants and must
  // keep resolving for fallback-bundles arrays.
  test.each<[string, string, string]>([
    ["a bare identifier (no as const)", "", "AUTH_FALLBACK_BUNDLES"],
    ["a bare identifier declared with as const", " as const", "AUTH_FALLBACK_BUNDLES"],
    ["a [...CONST] spread (no as const)", "", "[...AUTH_FALLBACK_BUNDLES]"],
    ["a [...CONST] spread declared with as const", " as const", "[...AUTH_FALLBACK_BUNDLES]"],
    [
      "a bare identifier declared with as const satisfies T[]",
      " as const satisfies readonly unknown[]",
      "AUTH_FALLBACK_BUNDLES",
    ],
  ])("%s resolving to a German bundle is clean", (_case, suffix, reference) => {
    expect(usage(german(suffix), reference)).toHaveLength(0);
  });

  test.each<[string, string]>([
    ["a bare identifier", "FALLBACK_BUNDLES"],
    ["a [...CONST] spread", "[...FALLBACK_BUNDLES]"],
  ])("%s to a constant without a German bundle is still flagged", (_case, reference) => {
    const declaration = "export const FALLBACK_BUNDLES = [defaultTranslations] as const;";
    expectFlagged(usage(declaration, reference), "LocaleProvider");
  });
});

describe("guard-i18n-locale-mount — server-side localeDe()", () => {
  const RUN_CONFIG = "/repo/src/run-config.ts";
  const noFeatures = { [RUN_CONFIG]: "export const features = [];" };

  test("at least one localeDe() call anywhere in the gated repo is enough", () => {
    const violations = findIn({
      [RUN_CONFIG]: "export const features = [localeDe()];",
      [APP]: app("{ shell: X, clientFeatures: [localeDeClient()] }"),
    });
    expect(violations).toHaveLength(0);
  });

  test("no localeDe() call anywhere in a gated repo is flagged against package.json", () => {
    const violations = findIn(noFeatures);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.file).toBe("/repo/package.json");
    expect(violations[0]?.message).toContain("server-side localeDe() call");
  });

  test("an ungated repo never gets a server-side finding", () => {
    expect(findIn(noFeatures, ungatedProject())).toHaveLength(0);
  });
});

describe("guard-i18n-locale-mount — identifier and shorthand clientFeatures", () => {
  // money-horse's shape: `createKumikoApp({ shell: X, clientFeatures })` is a
  // ShorthandPropertyAssignment, a different AST node than `clientFeatures: [...]`.
  const shorthand = app("{ shell: X, clientFeatures }");
  const resolved = (items: string, mountPath: string, mount: string) =>
    findIn({
      [FEATURES_FILE]: featureList(items),
      [mountPath]: withServer(importFeatures("./app-client-features"), mount),
    });

  test.each<[string, string, string, string]>([
    ["identifier spread", "localeDeClient(), profileScreen", CLIENT_APP, spreadFeatures],
    ["shorthand property", "localeDeClient(), profileScreen", CLIENT, shorthand],
  ])("%s of a list with localeDeClient() is clean", (_case, items, path, mount) => {
    expect(resolved(items, path, mount)).toHaveLength(0);
  });

  test.each<[string, string, string]>([
    ["identifier spread", CLIENT_APP, spreadFeatures],
    ["shorthand property", CLIENT, shorthand],
  ])("%s of a list missing localeDeClient() is flagged, not fail-opened", (_case, path, mount) => {
    expectFlagged(resolved("profileScreen", path, mount), MISSING);
  });

  // A foreign repo's declaration must never be picked up: neither by name (no
  // import binding, unresolvable spread) nor through a relative import that
  // escapes the mount's own package.json root (monorepo layout mistake). Both
  // fail open instead of being flagged by the foreign, German-less list.
  test.each<[string, string[]]>([
    ["without an import binding (same-named foreign array)", [spreadFeatures]],
    [
      "that resolves outside the mount's own repo",
      [importFeatures("../../other-repo/src/app-client-features"), spreadFeatures],
    ],
  ])("identifier spread %s fails open", (_case, lines) => {
    const project = foreignRepo(
      "/other-repo/src/app-client-features.tsx",
      featureList("otherFeature()"),
    );
    expect(findIn({ [CLIENT_APP]: withServer(...lines) }, project)).toHaveLength(0);
  });
});

describe("guard-i18n-locale-mount — conditional options spread", () => {
  const mount = (options: string) => findIn({ [CLIENT_APP]: withServer(app(options)) });

  test.each<[string, string, number]>([
    [
      "`cond && { locale }` after German clientFeatures is clean",
      "{ shell: X, clientFeatures: [localeDeClient()], ...(opts?.locale !== undefined && { locale: opts.locale }) }",
      0,
    ],
    [
      "a ternary without clientFeatures keeps the earlier German property",
      "{ shell: X, clientFeatures: [localeDeClient()], ...(cond ? { locale: 'de' } : {}) }",
      0,
    ],
    [
      "setting German clientFeatures is clean",
      "{ shell: X, ...(cond && { clientFeatures: [localeDeClient()] }) }",
      0,
    ],
    [
      "setting clientFeatures without German is still flagged",
      "{ shell: X, ...(cond && { clientFeatures: [emailPasswordClient()] }) }",
      1,
    ],
    [
      "a ternary where one branch lacks German is flagged",
      "{ shell: X, ...(cond ? { clientFeatures: [localeDeClient()] } : { clientFeatures: [other()] }) }",
      1,
    ],
    [
      "an unresolvable call stays fail-closed",
      "{ shell: X, clientFeatures: [other()], ...(cond && buildOptions()) }",
      1,
    ],
  ])("%s", (_case, options, count) => {
    expect(mount(options)).toHaveLength(count);
  });
});

// clientFeatures may live inside an options object spread into the call
// (`createKumikoApp({ ...APP_OPTIONS, locale })`) instead of being a literal
// property at the call site, so the lookup follows the spread's source.
describe("guard-i18n-locale-mount — options object spread resolution", () => {
  const mountOptions = (mount: string) => withServer(importOptions("./app-options"), mount);

  test.each<[string, Record<string, string>]>([
    [
      "APP_OPTIONS carries clientFeatures with localeDeClient()",
      {
        [OPTIONS_FILE]: appOptions("shell: X, clientFeatures: [localeDeClient(), profileScreen]"),
        [CLIENT_APP]: mountOptions(spreadOptions),
      },
    ],
    [
      "clientFeatures is pulled two hops through a shorthand re-export inside the spread source",
      {
        [FEATURES_FILE]: featureList("localeDeClient(), profileScreen"),
        [OPTIONS_FILE]: [
          importFeatures("./app-client-features"),
          appOptions("shell: X, clientFeatures"),
        ].join("\n"),
        [CLIENT_APP]: mountOptions(spreadOptions),
      },
    ],
    [
      "APP_OPTIONS spreads BASE_OPTIONS (nested options spread)",
      {
        "/repo/src/base-options.tsx":
          "export const BASE_OPTIONS = { shell: X, clientFeatures: [localeDeClient(), profileScreen] };",
        [OPTIONS_FILE]: [
          'import { BASE_OPTIONS } from "./base-options";',
          appOptions("...BASE_OPTIONS, extra: true"),
        ].join("\n"),
        [CLIENT_APP]: mountOptions(spreadOptions),
      },
    ],
    [
      // Existing workaround keeps working.
      "a literal clientFeatures at the call site wins over the spread source's non-German one",
      {
        [OPTIONS_FILE]: appOptions("shell: X, clientFeatures: [profileScreen]"),
        [CLIENT_APP]: mountOptions(
          app("{ ...APP_OPTIONS, locale: resolver(), clientFeatures: [localeDeClient()] }"),
        ),
      },
    ],
  ])("clean when %s", (_case, files) => {
    expect(findIn(files)).toHaveLength(0);
  });

  test("still flagged when APP_OPTIONS's clientFeatures is missing localeDeClient()", () => {
    const violations = findIn({
      [OPTIONS_FILE]: appOptions("shell: X, clientFeatures: [profileScreen]"),
      [CLIENT_APP]: mountOptions(spreadOptions),
    });
    expectFlagged(violations, MISSING);
  });

  test("an unresolvable/cross-repo spread source is fail-closed (flagged, not silently passed)", () => {
    const project = foreignRepo(
      "/other-repo/src/app-options.tsx",
      appOptions("clientFeatures: [localeDeClient()]"),
    );
    const source = withServer(importOptions("../../other-repo/src/app-options"), spreadOptions);
    expectFlagged(findIn({ [CLIENT_APP]: source }, project), MISSING);
  });
});

describe("guard-i18n-locale-mount — alias cycles and depth", () => {
  const chain = [
    "const O0 = { clientFeatures: [localeDeClient()] };",
    ...[1, 2, 3, 4, 5, 6, 7].map((n) => `const O${n} = { ...O${n - 1} };`),
  ];

  test.each<[string, string, string, string]>([
    [
      "circular array spread constants end in a violation instead of a stack overflow",
      AUTH,
      withServer("const a = [...b];", "const b = [...a];", provider("a")),
      "LocaleProvider",
    ],
    [
      "circular identifier alias for fallbackBundles is flagged, not a crash",
      AUTH,
      withServer("const A = B;", "const B = A;", provider("A")),
      "LocaleProvider",
    ],
    [
      "circular options spread is flagged, not a crash",
      CLIENT_APP,
      withServer("const A = { ...B };", "const B = { ...A };", app("{ ...A }")),
      MISSING,
    ],
    [
      "an options spread chain deeper than the depth bound is fail-closed",
      CLIENT_APP,
      withServer(...chain, app("{ ...O7 }")),
      MISSING,
    ],
  ])("%s", (_case, path, source, message) => {
    expectFlagged(findIn({ [path]: source }), message);
  });
});

describe("guard-i18n-locale-mount — options identifier, wrappers and override order", () => {
  const mount = (declarations: string[], call: string) =>
    findIn({ [CLIENT_APP]: withServer(...declarations, call) });
  const germanOptions = ["const APP_OPTIONS = { shell: X, clientFeatures: [localeDeClient()] };"];
  const twoSpreads = [
    "const GERMAN = { clientFeatures: [localeDeClient()] };",
    "const PLAIN = { clientFeatures: [profileScreen] };",
  ];
  const germanThen = (spread: string) =>
    app(`{ clientFeatures: [localeDeClient()], ...${spread} }`);

  test.each<[string, string[], string]>([
    [
      "an identifier argument resolving to German clientFeatures",
      germanOptions,
      app("APP_OPTIONS"),
    ],
    [
      "an `as` cast on the mount argument (unwrapped)",
      germanOptions,
      app("APP_OPTIONS as AppOptions"),
    ],
    [
      "a `satisfies` on an inline options literal (unwrapped)",
      [],
      app("{ shell: X, clientFeatures: [localeDeClient()] } satisfies AppOptions"),
    ],
    [
      "a parenthesized, cast spread source (unwrapped)",
      germanOptions,
      app("{ ...(APP_OPTIONS as AppOptions), locale: r }"),
    ],
    [
      "a later spread without clientFeatures after a German property",
      ["const APP_OPTIONS = { shell: X };"],
      germanThen("APP_OPTIONS"),
    ],
    [
      "a German later spread over a German-less earlier one",
      twoSpreads,
      app("{ ...PLAIN, ...GERMAN }"),
    ],
  ])("%s is clean", (_case, declarations, call) => {
    expect(mount(declarations, call)).toHaveLength(0);
  });

  test.each<[string, string[], string]>([
    [
      "an identifier argument resolving to options without German",
      ["const APP_OPTIONS = { shell: X, clientFeatures: [profileScreen] };"],
      app("APP_OPTIONS"),
    ],
    [
      "a later spread that overrides a German clientFeatures property",
      ["const APP_OPTIONS = { clientFeatures: [profileScreen] };"],
      germanThen("APP_OPTIONS"),
    ],
    [
      "a German-less later spread over a German earlier one",
      twoSpreads,
      app("{ ...GERMAN, ...PLAIN }"),
    ],
    ["an unresolvable spread after a German property", [], germanThen("externalOptions")],
  ])("%s is flagged", (_case, declarations, call) => {
    expectFlagged(mount(declarations, call), MISSING);
  });
});

describe("guard-i18n-locale-mount — contextually typed shorthand", () => {
  test("createKumikoApp declared with an options type: shorthand clientFeatures resolving to a local localeDeClient() constant is clean", () => {
    const source = withServer(
      "type Options = { clientFeatures: unknown[] };",
      "declare function createKumikoApp(options: Options): void;",
      "const clientFeatures = [localeDeClient()];",
      app("{ clientFeatures }"),
    );
    expect(findIn({ [CLIENT_APP]: source })).toHaveLength(0);
  });
});

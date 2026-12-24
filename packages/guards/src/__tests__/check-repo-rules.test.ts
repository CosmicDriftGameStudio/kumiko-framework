import { describe, expect, test } from "bun:test";
import { check as realProviderIsolation } from "../check-real-provider-isolation";
import { scanLinesForSecretLiterals, check as secretLiterals } from "../check-secret-literals";
import { check as singleRuntimeInstance } from "../check-single-runtime-instance";
import { check as subpathExports } from "../check-subpath-exports";
import { check as biomePreset, repoExtendsFrameworkPreset } from "../guard-biome-preset";
import { checkRunner } from "./_rule-stage";
import { useTempDirs } from "./source-fixtures";

const packageJson = (scripts: Record<string, string>) =>
  JSON.stringify({ name: "fixture-app", scripts });

describe("without a resolved root", () => {
  test.each([realProviderIsolation, secretLiterals])("$name is not applicable", async (check) => {
    expect(await check.run([])).toMatchObject({ notApplicable: true, violations: [] });
  });
});

describe("Secret-Literal Guard: scanned lines", () => {
  const FALLBACK = 'const s = env.JWT_SECRET ?? "hardcoded-prod-secret";';

  test("reports line, name and literal length", () => {
    expect(scanLinesForSecretLiterals([FALLBACK])).toEqual([
      { lineNumber: 1, name: "JWT_SECRET", literalLength: 21 },
    ]);
  });

  test.each<[name: string, source: string, flagged: string]>([
    ["code after a closing */", `/* note\n*/ ${FALLBACK}`, "JWT_SECRET"],
    [
      "a wrapped line starting with * outside any block comment",
      'const s = a\n  * env.JWT_SECRET ?? "hardcoded-prod-secret";',
      "JWT_SECRET",
    ],
    [
      "every fallback on a line, not only the first",
      'const a = env.X ?? "1", jwt = env.JWT_SECRET ?? "hardcoded-prod-secret";',
      "JWT_SECRET",
    ],
    ["code after a /* inside a string", `const g = "src/*";\n${FALLBACK}`, "JWT_SECRET"],
    [
      "code after packages/*/src in a template",
      `const glob = \`\n  packages/*/src\n\`;\n${FALLBACK}`,
      "JWT_SECRET",
    ],
    ["code after a regex with /*", `const re = /^https?:\\/*/;\n${FALLBACK}`, "JWT_SECRET"],
    [
      "code below an ignore tag for another rule",
      `// kumiko-lint-ignore no-inline-styles unrelated slug\n${FALLBACK}`,
      "JWT_SECRET",
    ],
    [
      "a connection string with // in the literal",
      'const dbSecretUrl = env.DB_URL ?? "postgres://user:pass@host/db";',
      "dbSecretUrl",
    ],
    ["a property assignee", 'hmacSecret: config.X ?? "cashcolt-mailer-hmac-secret",', "hmacSecret"],
    ["a literal naming key material", 'const k = env.K ?? "prod-hmac-signing-secret";', "k"],
  ])("flags %s", (_name, source, flagged) => {
    expect(scanLinesForSecretLiterals(source.split("\n")).map((hit) => hit.name)).toEqual([
      flagged,
    ]);
  });

  test.each([
    'const port = env.PORT ?? "3000";',
    'const v = env.SECRET_VERSION ?? "1";',
    `/**\n * ${FALLBACK}\n   ${FALLBACK}\n */`,
    '/* env.JWT_SECRET ?? "hardcoded-prod-secret" */ const x = 1;',
    `// ${FALLBACK}`,
    // A secret-named earlier assignee must not taint the label fallback after it.
    'const secretA = env.A ?? "x", label = t("k") ?? "Secret Santa label";',
    'const label = cfg.title ?? "Secret Santa";',
    'const msg = t("auth.err") ?? "password required here";',
    `// kumiko-lint-ignore secret-literal local-only fixture secret\n${FALLBACK}`,
    `${FALLBACK} // kumiko-lint-ignore secret-literal fixture`,
    `// kumiko-lint-ignore no-inline-styles,secret-literal fixture secret\n${FALLBACK}`,
  ])("does not flag %j", (source) => {
    expect(scanLinesForSecretLiterals(source.split("\n"))).toEqual([]);
  });
});

describe("Secret-Literal Guard: repo scan", () => {
  const run = checkRunner(secretLiterals);
  const SOURCE = 'export const hmacSecret = env.HMAC_SECRET ?? "cashcolt-mailer-hmac-secret";\n';

  // The dev entrypoint bin/server.ts next to it is allowed; the message never quotes the secret.
  test("flags a hardcoded fallback in src/, not in bin/server.ts", async () => {
    const { violations } = await run(
      { "src/config.ts": SOURCE, "bin/server.ts": SOURCE },
      "appWithBin",
    );
    expect(violations.map(({ file, message }) => ({ file, message }))).toEqual([
      { file: "src/config.ts", message: 'hardcoded secret fallback for "hmacSecret" (27 chars)' },
    ]);
  });
});

describe("Real-Provider-Isolation Guard", () => {
  const run = checkRunner(realProviderIsolation);
  const CI = ".github/workflows/ci.yml";
  const REAL_CI = "KUMIKO_REAL_PROVIDERS=1 bun test";
  const INTEGRATION_ONLY = '[test]\npathIgnorePatterns = ["**/*.integration.test.ts"]\n';

  test.each<[name: string, file: string, files: Record<string, string>, message: string]>([
    [
      "a CI workflow setting the env",
      CI,
      { [CI]: "env:\n  KUMIKO_REAL_PROVIDERS: 1\njobs: {}\n" },
      "",
    ],
    ["a CI workflow invoking test:real", CI, { [CI]: "      - run: bun run test:real\n" }, ""],
    [
      "a script other than test:real/e2e:real that sets the env",
      "package.json",
      {
        "package.json": packageJson({
          ci: REAL_CI,
          "test:real": "KUMIKO_REAL_PROVIDERS=1 bun --config=bunfig.real.toml test real.test.ts",
        }),
      },
      'script "ci"',
    ],
    [
      "a default script that chains into test:real",
      "package.json",
      {
        "package.json": packageJson({
          test: "bun test && bun run test:real",
          "test:real": "bun test real.test.ts",
        }),
      },
      'script "test"',
    ],
    [
      "a workspace package.json, skipping node_modules",
      "packages/api/package.json",
      {
        "package.json": JSON.stringify({ name: "fixture-app", workspaces: ["packages/*"] }),
        "packages/api/package.json": packageJson({ ci: REAL_CI }),
        "packages/api/node_modules/dep/package.json": packageJson({ ci: REAL_CI }),
      },
      "",
    ],
    ["a bunfig.toml without the exclusion", "bunfig.toml", { "bunfig.toml": INTEGRATION_ONLY }, ""],
    [
      "an exclusion only in a comment or under coveragePathIgnorePatterns",
      "bunfig.toml",
      {
        "bunfig.toml": `[test]
# pathIgnorePatterns = ["**/*.real.test.ts"]
coveragePathIgnorePatterns = ["**/*.real.test.ts"]
pathIgnorePatterns = ["**/*.integration.test.ts"]
`,
      },
      "",
    ],
  ])("flags %s", async (_name, file, files, message) => {
    expect((await run(files)).violations).toEqual([
      expect.objectContaining({ file, message: expect.stringContaining(message) }),
    ]);
  });

  test.each<[name: string, files: Record<string, string>]>([
    [
      "a clean CI workflow",
      {
        [CI]: "jobs:\n  test:\n    steps:\n      - run: bun test\n",
        "package.json": packageJson({ test: "bun test" }),
      },
    ],
    [
      "the multi-line array the bunfig template generates",
      {
        "bunfig.toml": `[test]
pathIgnorePatterns = [
  "**/*.integration.test.ts",
  "**/*.real.test.ts",
]
`,
      },
    ],
    ["bunfig.real.toml, which targets .real. files", { "bunfig.real.toml": INTEGRATION_ONLY }],
    [
      "a repo-specific bunfig outside the template's set",
      { "bunfig.coverage.toml": '[test]\ncoveragePathIgnorePatterns = ["**/node_modules/**"]\n' },
    ],
  ])("does not flag %s", async (_name, files) => {
    expect((await run(files)).violations).toEqual([]);
  });

  test("does not flag a framework repo's own bunfig.toml, it doesn't consume its scaffold", async () => {
    expect((await run({ "bunfig.toml": INTEGRATION_ONLY }, "framework")).violations).toEqual([]);
  });

  describe("workflow running e2e:real", () => {
    const runWith = async (trigger: string) => {
      const workflow = `${trigger}\njobs:\n  real:\n    steps:\n      - run: bun run e2e:real\n`;
      return (await run({ ".github/workflows/real.yml": workflow })).violations;
    };
    const CRON = 'on:\n  schedule:\n    - cron: "0 3 * * 1"';

    test.each([CRON, "on: workflow_dispatch", "on: [schedule, workflow_dispatch]"])(
      "is allowed for %j",
      async (trigger) => {
        expect(await runWith(trigger)).toEqual([]);
      },
    );

    test.each([
      `${CRON}\n  push:\n    branches: [main]`,
      "on: pull_request",
      "on: [workflow_dispatch, pull_request_target]",
      "on:\n  workflow_call: {}",
      "",
    ])("is flagged for %j", async (trigger) => {
      expect(await runWith(trigger)).toHaveLength(1);
    });

    test("is flagged when the trigger cannot be parsed", async () => {
      expect((await runWith("on: [schedule")).length).toBeGreaterThan(0);
    });
  });
});

describe("Single-Runtime-Instance Guard", () => {
  const run = checkRunner(singleRuntimeInstance);
  const FRAMEWORK = "@cosmicdrift/kumiko-framework";
  const CLI = "@cosmicdrift/kumiko-cli";
  const FEATURE = "@cosmicdrift/kumiko-feature";
  const THING = "@cosmicdriftgamestudio/thing";
  const SERVER = "@cosmicdrift/kumiko-server-runtime";
  const MANIFEST = "@cosmicdrift/kumiko-repo-manifest";

  // `lock`: lock key -> resolved package; `markers`: installed package -> kumiko.runtime marker.
  function runOn(lock: Record<string, string>, markers: Record<string, string | null> = {}) {
    const packages = Object.fromEntries(
      Object.entries(lock).map(([key, resolved]) => [key, [resolved, "", {}]]),
    );
    const installed = Object.entries(markers).map(([name, runtime]) => [
      `node_modules/${name}/package.json`,
      JSON.stringify(runtime === null ? { name } : { name, kumiko: { runtime } }),
    ]);
    return run({
      "bun.lock": JSON.stringify({ lockfileVersion: 1, packages }, null, 2),
      ...Object.fromEntries(installed),
    });
  }
  const twice = (name: string) => ({ [name]: `${name}@1.0.0`, [`a/${name}`]: `${name}@2.0.0` });
  const FRAMEWORK_LOCK = { [FRAMEWORK]: `${FRAMEWORK}@0.323.0` };
  const UNDER_CLI = { ...FRAMEWORK_LOCK, [`${CLI}/${FRAMEWORK}`]: `${FRAMEWORK}@0.285.0` };

  test("flags a nested runtime package at a drifting version with both versions and its path", async () => {
    const nested = { [`${FEATURE}/${FRAMEWORK}`]: `${FRAMEWORK}@0.285.0` };
    const outcome = await runOn({ ...FRAMEWORK_LOCK, ...nested }, { [FRAMEWORK]: "runtime" });
    expect(outcome).toMatchObject({ notApplicable: false, matchedFiles: 1 });
    expect(outcome.violations.map((violation) => violation.file)).toEqual(["bun.lock"]);
    expect(outcome.violations[0]?.line).toBeGreaterThan(1);
    const message = outcome.violations[0]?.message;
    expect(message).toContain("runtime");
    expect(message).toContain("0.323.0");
    expect(message).toContain(`${FEATURE}/${FRAMEWORK}`);
  });

  test("still flags the copy under a runtime feature next to the one under a dev tool", async () => {
    const lock = { ...UNDER_CLI, [`${FEATURE}/${FRAMEWORK}`]: `${FRAMEWORK}@0.300.0` };
    const markers = { [FRAMEWORK]: "runtime", [CLI]: "dev", [FEATURE]: "runtime" };
    const { violations } = await runOn(lock, markers);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("0.300.0");
    expect(violations[0]?.message).not.toContain("0.285.0");
  });

  test.each<
    [
      name: string,
      lock: Record<string, string>,
      markers: Record<string, string | null>,
      message: string,
    ]
  >([
    [
      "a copy under an ancestor without marker",
      UNDER_CLI,
      { [FRAMEWORK]: "runtime", [CLI]: null },
      "",
    ],
    ["a package without marker", twice(THING), { [THING]: null }, "no kumiko.runtime marker"],
    ["a package that is not installed", twice(FRAMEWORK), {}, ""],
    ["a prod package", twice(SERVER), { [SERVER]: "prod" }, "prod"],
  ])("flags %s", async (_name, lock, markers, message) => {
    expect((await runOn(lock, markers)).violations).toEqual([
      expect.objectContaining({ message: expect.stringContaining(message) }),
    ]);
  });

  test.each<[name: string, lock: Record<string, string>, markers: Record<string, string>]>([
    ["a copy only under a dev tool", UNDER_CLI, { [FRAMEWORK]: "runtime", [CLI]: "dev" }],
    ["a dev duplicate", twice(MANIFEST), { [MANIFEST]: "dev" }],
    ["a tooling duplicate", twice(MANIFEST), { [MANIFEST]: "tooling" }],
    ["a test duplicate", twice(MANIFEST), { [MANIFEST]: "test" }],
    [
      "workspace: entries",
      { ...twice(FRAMEWORK), [FRAMEWORK]: `${FRAMEWORK}@workspace:packages/framework` },
      { [FRAMEWORK]: "runtime" },
    ],
    ["a third-party duplicate", twice("picomatch"), {}],
    ["a single version", FRAMEWORK_LOCK, { [FRAMEWORK]: "runtime" }],
  ])("passes %s", async (_name, lock, markers) => {
    expect(await runOn(lock, markers)).toMatchObject({ matchedFiles: 1, violations: [] });
  });

  test("reports an unparsable bun.lock instead of throwing", async () => {
    const outcome = await run({ "bun.lock": "{ broken" });
    expect(outcome.matchedFiles).toBe(1);
    expect(outcome.violations.map((violation) => violation.message)).toEqual([
      expect.stringContaining("bun.lock could not be parsed"),
    ]);
  });

  test("is not applicable without any bun.lock", async () => {
    expect(await run({})).toMatchObject({ notApplicable: true, matchedFiles: 0 });
  });
});

describe("Subpath Exports", () => {
  const run = checkRunner(subpathExports, "library");
  const PUBLISHED = { publishConfig: { registry: "https://registry.example" } };
  const runOn = (exports: Record<string, string>, extra: object = PUBLISHED) =>
    run({
      "packages/lib/package.json": JSON.stringify({ name: "@scope/lib", exports, ...extra }),
      "packages/lib/src/billing/index.ts": "export {};\n",
      "packages/lib/src/billing/web.ts": "export {};\n",
    });
  const BILLING = { "./billing": "./src/billing/index.ts" };

  test("flags src/<feature>/web.ts that is missing in exports", async () => {
    expect((await runOn(BILLING)).violations.map((violation) => violation.message)).toEqual([
      '"./billing/web" is missing in packages/lib/package.json exports',
    ]);
  });

  test.each<[name: string, exports: Record<string, string>]>([
    ["an exported web subpath", { ...BILLING, "./billing/web": "./b.ts" }],
    ["a feature that is not exported at all", { "./other": "./a.ts" }],
  ])("passes %s", async (_name, exports) => {
    expect((await runOn(exports)).violations).toEqual([]);
  });

  test("is not applicable to an unpublished package", async () => {
    expect((await runOn(BILLING, {})).notApplicable).toBe(true);
  });
});

describe("Biome preset", () => {
  const tempDir = useTempDirs();
  const runCheck = checkRunner(biomePreset);
  const EXTENDING = { "biome.json": '{ "extends": ["@cosmicdrift/kumiko-framework/biome"] }' };

  test("passes when biome.json extends the framework preset", async () => {
    expect(repoExtendsFrameworkPreset(tempDir("biome-preset-", EXTENDING))).toBe(true);
    expect((await runCheck(EXTENDING)).violations).toEqual([]);
  });

  test.each<[name: string, files: Record<string, string>]>([
    ["a biome.json without extends", { "biome.json": "{}" }],
    ["no biome config", {}],
  ])("flags an app with %s, a library is not applicable", async (_name, files) => {
    expect((await runCheck(files)).violations).toHaveLength(1);
    const library = await runCheck(files, "library");
    expect(library).toMatchObject({ notApplicable: true, violations: [] });
  });
});

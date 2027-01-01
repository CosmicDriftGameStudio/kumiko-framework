// What scaffoldApp writes. That the generated app boots: scaffold-app-boot.integration.test.ts.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runUpgradeCli } from "@cosmicdrift/kumiko-framework/upgrade-cli";
import { findKumikoPinErrors } from "../managed-files/index.ts";
import { FRAMEWORK_AGENTS_IMPORT } from "../scaffold-agent-docs.ts";
import {
  type ScaffoldAppOptions,
  type ScaffoldAppResult,
  type ScaffoldTestSetup,
  scaffoldApp,
} from "../scaffold-app.ts";
import type { ScaffoldFeatureEntry } from "../scaffold-features.ts";
import { devServers, textOf } from "./dev-server-stage.ts";

const SCAFFOLD_FILES = [
  "package.json",
  "tsconfig.json",
  "kumiko.json",
  ".kumiko/upgrade-state.json",
  "biome.json",
  "bunfig.toml",
  "bunfig.integration.toml",
  "bunfig.real.toml",
  "bunfig.dom.toml",
  "kumiko.config.ts",
  "src/run-config.ts",
  "src/features/tasks/feature.ts",
  "src/features/tasks/index.ts",
  "src/seed.ts",
  "kumiko/schema.ts",
  "bin/main.ts",
  "bin/server.ts",
  "bin/env-schema.ts",
  "bin/kumiko.ts",
  "src/client.tsx",
  "src/styles.css",
  "public/index.html",
  ".env.example",
  "docker-compose.yml",
  "kumiko/migrations/0001_init.sql",
  "kumiko/migrations/.snapshot.json",
  "deploy/Dockerfile",
  "deploy/Dockerfile.dockerignore",
  ".husky/pre-push",
  ".github/workflows/cache-cleanup.yml",
  ".github/workflows/ci.yml",
  ".github/workflows/release.yml",
  "README.md",
  "AGENTS.md",
  "CLAUDE.md",
];

const STUB_TEST_SETUP: ScaffoldTestSetup = {
  files: {
    "bunfig.toml": "# stub unit bunfig\n",
    "e2e/smoke.spec.ts": "// stub spec\n",
    "src/__tests__/stub.test.ts": "// stub test\n",
  },
  scripts: { test: "stub-unit", "test:integration": "stub-integration", e2e: "stub-e2e" },
  devDependencies: { "@cosmicdrift/kumiko-testing": "stub-version", "@playwright/test": "^1.0.0" },
  rulesMarkdown: "## Testing\n\n- stub rule\n",
};

const UUID_V4 = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/;

const bundledFeature = (name: string, exportName: string): ScaffoldFeatureEntry => ({
  name,
  importPath: `@cosmicdrift/kumiko-bundled-features/${name}`,
  exportName,
  callExpression: `${exportName}()`,
});
const TENANT = bundledFeature("tenant", "createTenantFeature");
const DELIVERY = bundledFeature("delivery", "createDeliveryFeature");
const AUTO_MOUNTED = [
  bundledFeature("config", "createConfigFeature"),
  bundledFeature("user", "createUserFeature"),
  TENANT,
  bundledFeature("auth-email-password", "createAuthEmailPasswordFeature"),
];

const shared = devServers(afterAll);
const { folder } = devServers();

/** Generates an app in `<parent>/<name>`; `text`, `json` and `has` look at its files. */
async function generate(options: ScaffoldAppOptions, parent: string = folder()) {
  const result = await scaffoldApp({ destination: join(parent, options.name), ...options });
  const text = textOf(result.destination);
  return {
    result,
    text,
    json: (file: string) => JSON.parse(text(file)),
    has: (file: string) => existsSync(join(result.destination, file)),
  };
}
type GeneratedApp = Awaited<ReturnType<typeof generate>>;

describe("the default app", () => {
  let parent = "";
  let app: GeneratedApp;
  let result: ScaffoldAppResult;
  beforeAll(async () => {
    parent = shared.folder();
    app = await generate({ name: "my-shop" }, parent);
    result = app.result;
  });

  test("lands with the expected files in the destination", () => {
    expect(result.appName).toBe("my-shop");
    expect(result.destination).toBe(join(parent, "my-shop"));
    expect(result.files).toEqual(expect.arrayContaining(SCAFFOLD_FILES));
    expect(SCAFFOLD_FILES.filter((file) => !app.has(file))).toEqual([]);
  });

  test(".env is .env.example with two fresh 32-byte secrets", () => {
    const secretLine = /^(JWT_SECRET|KUMIKO_SECRETS_MASTER_KEY_V1)=(.*)$/gm;
    const env = app.text(".env");
    const secrets = [...env.matchAll(secretLine)].map((match) => match[2] ?? "");
    expect(secrets.map((secret) => Buffer.from(secret, "base64").length)).toEqual([32, 32]);
    expect(new Set(secrets).size).toBe(2);
    expect(env.replace(secretLine, "")).toBe(app.text(".env.example").replace(secretLine, ""));
    expect(statSync(join(result.destination, ".env")).mode & 0o777).toBe(0o600);
  });

  test("an existing directory is refused, so its .env stays untouched", async () => {
    const destination = join(folder(), "taken");
    mkdirSync(destination);
    writeFileSync(join(destination, ".env"), "KEEP=1\n");
    await expect(scaffoldApp({ name: "taken", destination })).rejects.toThrow("already exists");
    expect(readFileSync(join(destination, ".env"), "utf-8")).toBe("KEEP=1\n");
  });

  test("package.json has no kumiko.deploy without an infraRef", () => {
    expect(app.json("package.json").kumiko).toBeUndefined();
  });

  test("package.json requires the Bun version whose check runs the typecheck script", () => {
    const pkg = app.json("package.json");
    expect(pkg.scripts.typecheck).toBe("bun check --no-script");
    expect(pkg.engines.bun).toBe(">=1.4.5");
  });

  test("CLAUDE.md imports the framework guide and AGENTS.md points at it", () => {
    const claudeLines = app.text("CLAUDE.md").split("\n");
    expect(claudeLines[0]).toBe("@node_modules/@cosmicdrift/kumiko-framework/AGENTS.md");
    expect(claudeLines[1]).toBe("@AGENTS.md");
    expect(app.text("AGENTS.md")).toContain("node_modules/@cosmicdrift/kumiko-framework/AGENTS.md");
  });

  test("the default framework version gives exact pins that pass findKumikoPinErrors", () => {
    expect(findKumikoPinErrors(app.json("package.json"))).toEqual([]);
  });

  test("without testSetup it still has the managed bunfigs and a unit test script", () => {
    const pkg = app.json("package.json");
    expect(pkg.scripts.test).toBe("bun --config=bunfig.toml test --dots");
    expect(Object.keys(pkg.scripts)).not.toContain("e2e");
    expect(Object.keys(pkg.devDependencies)).not.toContain("@cosmicdrift/kumiko-testing");
    expect(result.files).toContain("bunfig.integration.toml");
    expect(result.files).not.toContain("bunfig.ci.toml");
    expect(app.has("e2e")).toBe(false);
    expect(app.text("README.md")).not.toContain("## Testing");
  });

  test.each(["bunfig.toml", "bunfig.integration.toml", "bunfig.dom.toml"])(
    "%s has no [test].concurrency key",
    (file) => {
      const parsed = Bun.TOML.parse(app.text(file));
      expect(parsed).toHaveProperty("test");
      expect(parsed).not.toHaveProperty("test.concurrency");
    },
  );

  test("src/seed.ts has a skip comment directly above its bare return", () => {
    const lines = app.text("src/seed.ts").split("\n");
    const returnLineIndex = lines.findIndex((line) => /^\s*if\s*\(.*\)\s*return;\s*$/.test(line));
    expect(returnLineIndex).toBeGreaterThan(-1);
    expect(lines[returnLineIndex - 1]).toMatch(/^\s*\/\/\s*skip:/i);
  });

  test.each([
    ["the auth-mode tables", "read_users"],
    ["the audit table of the security baseline", "store_access_log"],
  ])("the init migration creates %s", (_what, table) => {
    expect(app.text("kumiko/migrations/0001_init.sql")).toContain(
      `CREATE TABLE IF NOT EXISTS "${table}"`,
    );
  });

  test("run-config.ts mounts the security baseline right after sessions", () => {
    const runConfig = app.text("src/run-config.ts");
    expect(runConfig).toContain(
      'import { composeSecurityStack } from "@cosmicdrift/kumiko-dev-server/compose-security-stack";',
    );
    expect(runConfig).toMatch(
      /createSessionsFeature\(\),\s+\.\.\.composeSecurityStack\(\{ includeSessions: false \}\),/,
    );
  });

  test("run-config.ts mounts secrets, auth-foundation, sessions, tasks and HAS_AUTH", () => {
    const runConfig = app.text("src/run-config.ts");
    expect(runConfig).toContain("createSecretsFeature()");
    expect(runConfig).toContain("createAuthFoundationFeature()");
    expect(runConfig).toContain("createSessionsFeature()");
    expect(runConfig).toContain("tasksFeature");
    expect(runConfig).toContain('from "./features/tasks"');
    expect(runConfig).toContain("export const APP_FEATURES");
    expect(runConfig).toContain("export const HAS_AUTH");
  });

  test("kumiko.config.ts is the single feature source", () => {
    const config = app.text("kumiko.config.ts");
    expect(config).toContain("export default defineAppConfig({");
    expect(config).toContain("composeFeatures([...APP_FEATURES], { includeBundled: HAS_AUTH })");
    expect(config).toContain('client: { entries: ["src/client.tsx"] }');
    expect(config).toContain("ports: { dev: 4173, e2e: 4174 }");
  });

  test("kumiko/schema.ts takes features and boot options from kumiko.config.ts", () => {
    const schema = app.text("kumiko/schema.ts");
    expect(schema.split("\n")[0]).toBe("// kumiko-managed");
    expect(schema).toContain("allAppFeatures(appConfig)");
    expect(schema).toContain("collectTableMetas");
    expect(schema).toContain("export const VALIDATE_BOOT_OPTIONS = appConfig.validateBootOptions;");
    expect(schema).toContain("export const ROW_LEVEL_SECURITY = appConfig.rowLevelSecurity;");
  });

  test.each(["bin/main.ts", "bin/server.ts"])(
    "%s takes the options kumiko.config.ts hands to `kumiko check`",
    (file) => {
      const source = app.text(file);
      expect(source).toContain('import appConfig from "../kumiko.config";');
      expect(source).toContain(
        "...(appConfig.validateBootOptions && { validateBootOptions: appConfig.validateBootOptions }),",
      );
    },
  );

  test("bin/kumiko.ts runs the standalone CLI with the features of kumiko/schema.ts", () => {
    const kumikoBin = app.text("bin/kumiko.ts");
    expect(kumikoBin.split("\n")[0]).toBe("#!/usr/bin/env bun");
    expect(kumikoBin.split("\n")[1]).toBe("// kumiko-managed");
    expect(kumikoBin).toContain(
      'import { runStandaloneCli } from "@cosmicdrift/kumiko-server-runtime/standalone-cli";',
    );
    expect(kumikoBin).toContain('import { FEATURES } from "../kumiko/schema";');
    expect(kumikoBin).not.toContain("allAppFeatures");
    expect(kumikoBin).toContain("features: FEATURES,");
    expect(kumikoBin).toContain("  envSchema,");
    expect(kumikoBin).toContain("process.exitCode = await runStandaloneCli(");
    expect(kumikoBin).not.toContain("process.exit(");
    // schema apply must heal the mode runProdApp boots with; the prod image ships no kumiko/schema.ts.
    expect(kumikoBin).toContain(
      "...(appConfig.rowLevelSecurity && { rowLevelSecurity: appConfig.rowLevelSecurity }),",
    );
    expect(kumikoBin).toContain("...(appConfig.kmsMode && { kmsMode: appConfig.kmsMode }),");
  });

  test.each([
    ".github/workflows/ci.yml",
    ".github/workflows/release.yml",
    ".github/workflows/cache-cleanup.yml",
    ".husky/pre-push",
  ])("%s carries the kumiko-managed marker", (file) => {
    expect(app.text(file)).toContain("# kumiko-managed\n");
  });

  test("release.yml names the app and has no open placeholder", () => {
    const release = app.text(".github/workflows/release.yml");
    expect(release).toContain("my-shop");
    expect(release).not.toMatch(/(?<!\$)\{\{/);
  });

  test("kumiko.json declares kind app with uiRoots so `kumiko check` accepts a fresh app", () => {
    expect(result.files).toContain("kumiko.json");
    const manifest = app.json("kumiko.json");
    expect(manifest.kind).toBe("app");
    expect(manifest.uiRoots).toEqual(["src/features/*/web"]);
  });

  test("bin/server.ts contains runDevApp, welcomeBanner, admin login and clientEntry", () => {
    const dev = app.text("bin/server.ts");
    expect(dev).toContain("runDevApp");
    expect(dev).toContain("welcomeBanner: true");
    expect(dev).toContain("admin@my-shop.local");
    expect(dev).toContain(`password: "changeme"`);
    expect(dev).toContain(`clientEntry: "./src/client.tsx"`);
  });

  test("src/client.tsx bundles createKumikoApp, emailPasswordClient and DefaultAppShell", () => {
    const client = app.text("src/client.tsx");
    expect(client).toContain("createKumikoApp");
    expect(client).toContain("emailPasswordClient");
    expect(client).toContain("headerActions={<UserMenu />}");
    expect(client).toContain("DefaultAppShell");
    expect(client).toContain("shell: AppShell");
    expect(client).toContain("function AppShell(");
    expect(client).toContain("brand={<span");
    expect(client).toContain(">my-shop</span>");
    expect(client).toContain('from "@cosmicdrift/kumiko-renderer/web"');
    expect(client).toContain('from "@cosmicdrift/kumiko-bundled-features/auth-email-password/web"');
    expect(client).toContain("tasksClient");
  });

  test("src/client.tsx passes the shell user to DefaultAppShell", () => {
    const client = app.text("src/client.tsx");
    expect(client).toContain("const user = useShellUser();");
    expect(client).toContain("{...(user !== undefined && { user })}");
  });

  const AUDIT = bundledFeature("audit", "createAuditFeature");
  const SESSIONS = bundledFeature("sessions", "createSessionsFeature");
  test.each([
    ["picked alone", [AUDIT]],
    ["picked with sessions, whose security stack brings it too", [AUDIT, SESSIONS]],
  ])("audit %s registers its client once", async (_case, features) => {
    const client = (await generate({ name: "audited", features })).text("src/client.tsx");
    expect(client.match(/auditClient\(\)/g)).toHaveLength(1);
  });

  test("the German locale is mounted on client and server, its translations are required", () => {
    expect(app.text("src/client.tsx")).toContain("localeDeClient()");
    expect(app.text("src/run-config.ts")).toContain("localeDe()");
    expect(Object.keys(app.json("package.json").dependencies)).toContain(
      "@cosmicdrift/kumiko-locale-de",
    );
    expect(app.text("kumiko.config.ts")).toContain(
      "validateBootOptions: { requireFieldValueTranslations: true }",
    );
  });

  test(".env.example names a dev database, so data survives a restart", () => {
    expect(app.text(".env.example")).toContain("KUMIKO_DEV_DB_NAME=my_shop_dev");
  });

  test(".env.example lists TEST_DATABASE_URL (bun dev) and DATABASE_URL (prod)", () => {
    expect(app.text(".env.example")).toContain("TEST_DATABASE_URL=");
    expect(app.text(".env.example")).toContain("DATABASE_URL=");
  });

  // Unset, so resolveKmsWiring falls back to plaintext: a half-filled trio would abort the boot.
  test(".env.example documents the three KMS values, unset by default", () => {
    const envExample = app.text(".env.example");
    expect(envExample).toContain("# PLATFORM_KEK=\n");
    expect(envExample).toContain("# SUBJECT_KEYS_DATABASE_URL=\n");
    expect(envExample).toContain("# KUMIKO_BLIND_INDEX_KEY=\n");
  });

  test("README documents the plaintext PII default until the KMS values are set", () => {
    expect(app.text("README.md")).toContain("PLATFORM_KEK");
    expect(app.text("README.md")).toContain("plaintext");
  });

  test("docker-compose.yml ports and credentials match the URLs of .env.example", () => {
    const compose = app.text("docker-compose.yml");
    const envExample = app.text(".env.example");
    expect(envExample).toContain("127.0.0.1:5432");
    expect(envExample).toContain("127.0.0.1:6379");
    expect(compose).toContain('"127.0.0.1:5432:5432"');
    expect(compose).toContain('"127.0.0.1:6379:6379"');
    expect(compose).not.toContain('"5432:5432"');
    expect(compose).not.toContain('"6379:6379"');
    expect(compose).toContain("POSTGRES_PASSWORD: postgres");
    expect(compose).toContain("image: postgres:");
    expect(compose).toContain("image: redis:");
    expect(compose).toContain("max_connections=300");
  });

  test("public/index.html wires bundle and stylesheet, so `bun run build` finds a template", () => {
    const html = app.text("public/index.html");
    expect(html).toContain('src="/client.js"');
    expect(html).toContain('href="/styles.css"');
    expect(html).toContain("<title>my-shop</title>");
  });

  test("bin/main.ts contains runProdApp, the auth.admin stub and staticDir", () => {
    const main = app.text("bin/main.ts");
    expect(main).toContain("runProdApp");
    expect(main).toContain('staticDir: "./dist"');
    expect(main).toContain("auth: {");
    expect(main).toContain("admin@my-shop.local");
    expect(main).toContain('tenantKey: "my-shop"');
    expect(main).toMatch(UUID_V4);
  });

  test("bin/env-schema.ts composes the auth-mode features into the envSchema of the boot", () => {
    const envSchema = app.text("bin/env-schema.ts");
    expect(envSchema).toContain("composeEnvSchema({");
    expect(envSchema).toContain("core: frameworkCoreEnvSchema,");
    expect(envSchema).toContain("features: allAppFeatures(appConfig),");
    const main = app.text("bin/main.ts");
    expect(main).toContain('import { envSchema } from "./env-schema";');
    expect(main).toContain("  envSchema,");
  });

  // The recommended features hold personal data: without kms or allowPlaintextPii the boot aborts.
  // resolveKmsWiring gives a real KMS, or a plaintext fallback that is logged, never silent.
  test("bin/main.ts wires resolveKmsWiring and observability into runProdApp", () => {
    const main = app.text("bin/main.ts");
    expect(main).toContain('from "@cosmicdrift/kumiko-framework/crypto"');
    expect(main).toContain("productionKmsMode(appConfig.kmsMode, process.env)");
    expect(main).not.toContain("requireKmsWiring");
    expect(main).toContain("resolveKmsWiring(process.env");
    expect(main).not.toContain('if ("allowPlaintextPii" in kmsWiring)');
    expect(main).toContain("...kmsWiring,");
    expect(main).toContain("resolveObservabilityWiring(");
    expect(app.text("bin/env-schema.ts")).toContain("prometheusMetricsEnvSchema");
  });
});

describe("the app with a test setup", () => {
  let app: GeneratedApp;
  let received: { appName: string; frameworkVersion: string } | undefined;
  beforeAll(async () => {
    const filesFeature = {
      name: "files",
      importPath: "@cosmicdrift/kumiko-framework/files",
      exportName: "createFilesFeature",
      callExpression: "createFilesFeature()",
    };
    app = await generate(
      {
        name: "my-shop",
        frameworkVersion: "^0.13.0",
        features: [filesFeature],
        testSetup: (input) => {
          received = input;
          return STUB_TEST_SETUP;
        },
      },
      shared.folder(),
    );
  });

  test("the factory gets name and version", () => {
    expect(received).toEqual({ appName: "my-shop", frameworkVersion: "^0.13.0" });
  });

  test("package.json pins the @cosmicdrift packages to the given version", () => {
    const pkg = app.json("package.json");
    expect(pkg.name).toBe("my-shop");
    expect(pkg.dependencies).toMatchObject({
      "@cosmicdrift/kumiko-bundled-features": "^0.13.0",
      "@cosmicdrift/kumiko-dev-server": "^0.13.0",
      "@cosmicdrift/kumiko-framework": "^0.13.0",
      "@cosmicdrift/kumiko-renderer": "^0.13.0",
    });
    expect(pkg.scripts.boot).toContain("KUMIKO_DRY_RUN_ENV=boot");
    expect(pkg.scripts).toMatchObject({
      dev: "bun --watch bin/server.ts",
      check: "kumiko check",
      build: "bun kumiko-build",
      start: "bun run bin/main.ts",
      lint: "biome check .",
    });
  });

  test.each(Object.entries(STUB_TEST_SETUP.files))("%s lands and is reported", (file, content) => {
    expect(app.result.files).toContain(file);
    expect(app.text(file)).toBe(content);
  });

  test("its bunfig.toml replaces the managed one", () => {
    expect(app.has("bunfig.ci.toml")).toBe(false);
    expect(app.result.files.filter((file) => file === "bunfig.toml")).toHaveLength(1);
  });

  test("scripts replace test in place, devDependencies merge sorted, rules end the README", () => {
    const pkg = app.json("package.json");
    expect(pkg.scripts.test).toBe("stub-unit");
    expect(Object.keys(pkg.scripts)).toEqual([
      "dev",
      "build",
      "start",
      "boot",
      "typecheck",
      "lint",
      "check",
      "test",
      "test:integration",
      "e2e",
      "schema:apply",
      "schema:generate",
      "prepare",
    ]);
    expect(pkg.devDependencies["@cosmicdrift/kumiko-testing"]).toBe("stub-version");
    const names = Object.keys(pkg.devDependencies);
    expect(names).toEqual([...names].sort());
    expect(names).toContain("@biomejs/biome");

    const readme = app.text("README.md");
    expect(readme).toContain("## Architecture");
    expect(readme.endsWith(STUB_TEST_SETUP.rulesMarkdown)).toBe(true);
  });

  test("AGENTS.md fills name, features and commands and leaves TODOs for the owner", () => {
    const agentsMd = app.text("AGENTS.md");
    expect(agentsMd.startsWith("# my-shop: agent instructions\n")).toBe(true);
    expect(agentsMd).toContain("- `files`\n- `tasks` (demo");
    expect(agentsMd).toContain("- `bun run test:integration`");
    expect(agentsMd).toContain("- `bun run schema:generate`");
    expect(agentsMd).toContain("- Purpose: TODO(app owner)");
    expect(agentsMd).toContain("- Production URL: TODO(app owner)");
    expect(agentsMd).toContain("## App-specific rules\n\nTODO(app owner)");
    expect(agentsMd).not.toMatch(/\{\{|\}\}/);
  });

  test("AGENTS.md lists every script of the generated package.json", () => {
    const agentsMd = app.text("AGENTS.md");
    const missing = Object.keys(app.json("package.json").scripts).filter(
      (script) => !agentsMd.includes(`- \`bun run ${script}\``),
    );
    expect(missing).toEqual([]);
  });

  test("tsconfig and biome extend the framework presets, which cover the e2e sources", () => {
    const tsconfig = app.json("tsconfig.json");
    expect(tsconfig.extends).toBe("@cosmicdrift/kumiko-framework/tsconfig.app.json");
    expect(tsconfig.include).toEqual(
      expect.arrayContaining(["e2e", "kumiko.config.ts", "playwright.config.ts"]),
    );
    expect(app.json("biome.json").extends).toEqual(["@cosmicdrift/kumiko-framework/biome"]);

    const presetFile = Bun.resolveSync("@cosmicdrift/kumiko-framework/biome", import.meta.dir);
    const preset = JSON.parse(readFileSync(presetFile, "utf-8"));
    expect(preset.files.includes).toEqual(
      expect.arrayContaining(["e2e/**", "kumiko.config.ts", "playwright.config.ts"]),
    );
    expect(preset.vcs.useIgnoreFile).toBe(false);
  });
});

describe("the blank starter", () => {
  let app: GeneratedApp;
  beforeAll(async () => {
    app = await generate({ name: "blank-files", starter: "blank" }, shared.folder());
  });

  test.each([
    "src/features/tasks",
    "src/seed.ts",
    "e2e/smoke.spec.ts",
    "src/__tests__/tasks.integration.test.ts",
  ])("has no %s", (file) => {
    expect(app.has(file)).toBe(false);
  });

  test.each(["bin/env-schema.ts", "bin/main.ts", ".env.example", "README.md"])(
    "%s asks for no demo password",
    (file) => {
      expect(app.text(file)).not.toContain("DEMO_ADMIN_PASSWORD");
    },
  );

  test("takes the admin from the environment and wires KMS, observability and CLI", () => {
    const main = app.text("bin/main.ts");
    expect(main).toContain("bootstrapAdminFromEnv");
    // The sync wiring rejects *_CIPHERTEXT keys; kmsMode resolves them through the Key Manager.
    expect(main).toContain("productionKmsMode(appConfig.kmsMode, process.env)");
    expect(main).not.toContain("requireKmsWiring");
    expect(main).toContain("resolveObservabilityWiring(");
    expect(app.text("bin/env-schema.ts")).toContain("prometheusMetricsEnvSchema");
    expect(app.text("bin/kumiko.ts")).toContain("runStandaloneCli");
    expect(app.text(".env.example")).toContain("KUMIKO_BOOTSTRAP_ADMIN_EMAIL=");
    expect(app.text("src/run-config.ts")).toContain("createDeliveryFeature");
  });
});

// Otherwise the codemod test of feature-ast proves a shape no new app has.
test.each([
  ["demoapp", "demo", "new-demo-main.txt"],
  ["blankapp", "blank", "new-blank-main.txt"],
] as const)("bin/main.ts of %s equals its codemod fixture", async (name, starter, fixture) => {
  const app = await generate({ name, starter, frameworkVersion: "0.1.0" });
  const fixtures = "../../../feature-ast/src/__tests__/fixtures/scaffold-kms-mode";
  expect(app.text("bin/main.ts")).toBe(textOf(join(import.meta.dir, fixtures))(fixture));
});

test("the first upgrade after a version bump lists what came since the app was created", async () => {
  const app = await generate({ name: "my-shop", frameworkVersion: "0.1.0" });
  const installed = {
    "packages/bundled-features/package.json": { version: "0.2.0" },
    "packages/framework/src/changes.json": [
      { version: "0.1.0", type: "fix", title: "already in the new app" },
      { version: "0.2.0", type: "fix", title: "came with the bump" },
    ],
  };
  for (const [file, content] of Object.entries(installed)) {
    const path = join(app.result.destination, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(content));
  }
  const lines: string[] = [];
  const collect = (line: string) => lines.push(line);

  await runUpgradeCli(["--json"], app.result.destination, { log: collect, err: collect });

  const { pending } = JSON.parse(lines.join("\n"));
  expect(pending.map(({ title }: { title: string }) => title)).toEqual(["came with the bump"]);
});

test("infraRef is written to kumiko.deploy", async () => {
  const app = await generate({ name: "my-shop", infraRef: "infra-v1" });
  expect(app.json("package.json").kumiko.deploy.infraRef).toBe("infra-v1");
});

test("writes .github and .husky also inside a parent git checkout", async () => {
  const app = await generate({ name: "my-shop" }, folder({ ".git/HEAD": "" }));
  expect(app.has(".github/workflows/ci.yml")).toBe(true);
  expect(app.has(".husky/pre-push")).toBe(true);
});

test("the CLAUDE.md import path resolves to a file the framework package ships", () => {
  const packageJsonPath = Bun.resolveSync(
    "@cosmicdrift/kumiko-framework/package.json",
    import.meta.dir,
  );
  const packageFiles: unknown = JSON.parse(readFileSync(packageJsonPath, "utf-8")).files;

  expect(FRAMEWORK_AGENTS_IMPORT).toBe("@node_modules/@cosmicdrift/kumiko-framework/AGENTS.md");
  expect(existsSync(join(dirname(packageJsonPath), "AGENTS.md"))).toBe(true);
  expect(packageFiles).toContain("AGENTS.md");
  expect(packageFiles).toContain("agents");
});

describe("name and destination", () => {
  test.each(["MyShop", "my_shop", "0shop", "my-shop-", "my--shop"])(
    "rejects %s, which is not kebab-case",
    async (name) => {
      await expect(scaffoldApp({ name, destination: folder() })).rejects.toThrow(/kebab-case/);
    },
  );

  test.each([
    ["a relative destination", { destination: "apps/shop" }, "apps/shop"],
    ["the destination from the name", {}, "shop"],
  ])("resolves %s against the given cwd", async (_what, options, expected) => {
    const cwd = folder();
    const result = await scaffoldApp({ name: "shop", cwd, ...options });
    expect(result.destination).toBe(join(cwd, expected));
    expect(existsSync(join(cwd, expected, "package.json"))).toBe(true);
  });

  test("refuses to overwrite an existing destination", async () => {
    const parent = folder();
    await generate({ name: "existing" }, parent);
    await expect(generate({ name: "existing" }, parent)).rejects.toThrow(/already exists/);
  });

  test("the same name gives the same tenant id, so boots are reproducible", async () => {
    const first = await generate({ name: "stable" });
    const second = await generate({ name: "stable" });
    const tenantId = first.text("bin/main.ts").match(UUID_V4)?.[0];
    expect(tenantId).toBeDefined();
    expect(second.text("bin/main.ts").match(UUID_V4)?.[0]).toBe(tenantId);
  });
});

describe("features option", () => {
  test("the selection replaces the foundation features in run-config.ts", async () => {
    const billing = bundledFeature("billing-foundation", "createBillingFoundationFeature");
    const app = await generate({ name: "custom-features", features: [billing, DELIVERY] });
    const runConfig = app.text("src/run-config.ts");
    expect(runConfig).toContain('from "@cosmicdrift/kumiko-bundled-features/billing-foundation"');
    expect(runConfig).toContain('from "@cosmicdrift/kumiko-bundled-features/delivery"');
    expect(runConfig).toContain("createBillingFoundationFeature()");
    expect(runConfig).toContain("createDeliveryFeature()");
    expect(runConfig).not.toContain("createSecretsFeature");
    expect(runConfig).not.toContain("createSessionsFeature");
  });

  test("the README lists the mounted features", async () => {
    const app = await generate({ name: "my-shop", features: [TENANT, DELIVERY] });
    const readme = app.text("README.md");
    expect(readme).toContain("## Mounted features");
    expect(readme).toContain("- `tenant`");
    expect(readme).toContain("- `delivery`");
  });

  test("an empty list falls back to the foundation features", async () => {
    const app = await generate({ name: "empty-features", features: [] });
    expect(app.text("src/run-config.ts")).toContain("createSecretsFeature()");
    expect(app.text("src/run-config.ts")).toContain("createSessionsFeature()");
  });

  test("features that composeFeatures mounts itself are left out", async () => {
    const app = await generate({ name: "filtered", features: [...AUTO_MOUNTED, DELIVERY] });
    const runConfig = app.text("src/run-config.ts");
    expect(runConfig).not.toContain("createConfigFeature");
    expect(runConfig).not.toContain("createUserFeature");
    expect(runConfig).not.toContain("createTenantFeature");
    expect(runConfig).not.toContain("createAuthEmailPasswordFeature");
    expect(runConfig).toContain("createDeliveryFeature()");
  });

  test("only such features give an empty selection, not the foundation features", async () => {
    const app = await generate({ name: "only-auto-mounted", features: AUTO_MOUNTED });
    const runConfig = app.text("src/run-config.ts");
    expect(runConfig).not.toContain("createSecretsFeature");
    expect(runConfig).not.toContain("createSessionsFeature");
    expect(runConfig).toContain("tasksFeature");
  });

  test("a factory export declared as a plain object throws", async () => {
    const mismatch = { ...DELIVERY, callExpression: "createDeliveryFeature" };
    await expect(generate({ name: "my-shop", features: [mismatch] })).rejects.toThrow(
      /is.*callable but callExpression/,
    );
  });
});

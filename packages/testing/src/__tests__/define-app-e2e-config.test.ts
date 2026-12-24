import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PROD_BUNDLES_ENV as DEV_SERVER_PROD_BUNDLES_ENV,
  STYLESHEET_WATCH_ENV as DEV_SERVER_STYLESHEET_WATCH_ENV,
} from "@cosmicdrift/kumiko-dev-server";
import { TRUSTED_PROXY_HOPS_ENV as FRAMEWORK_TRUSTED_PROXY_HOPS_ENV } from "@cosmicdrift/kumiko-framework/api";
import { SEED_MODE_ENV } from "@cosmicdrift/kumiko-framework/event-store";
import { MEILI_INDEX_PREFIX_ENV as FRAMEWORK_MEILI_INDEX_PREFIX_ENV } from "@cosmicdrift/kumiko-framework/search/meilisearch";
import {
  E2E_MEILI_RUN_PREFIX_ENV,
  E2E_REMOTE_BASE_URL_ENV,
  E2E_STORAGE_STATE_ENV,
  E2E_WORKERS_ENV,
  MEILI_INDEX_PREFIX_ENV,
  PLAYWRIGHT_DEMO_ENV,
  PROD_BUNDLES_ENV,
  SEED_ENABLE_ENV,
  SEED_TOKEN_ENV,
  STYLESHEET_WATCH_ENV,
  TRUSTED_PROXY_HOPS_ENV,
} from "../e2e/constants";
import {
  defineAppE2eConfig,
  type E2eProject,
  ISOLATED_E2E_PROJECT_NAME,
  NON_REAL_SPEC_PATTERN,
  resolveE2eWorkers,
} from "../e2e/define-app-e2e-config";
import { screenshotSpecsIgnore } from "../e2e/screenshot-dir";
import { E2E_TIMEOUT_MS } from "../e2e-timeouts";
import { REAL_PROVIDERS_ENV } from "../helpers/real-providers.ts";
import { withEnv } from "../helpers/with-env.ts";
import { SERVICE_ENV_DEFAULTS } from "../preload/service-env-defaults-values";

const TOUCHED_ENV = [
  SEED_TOKEN_ENV,
  E2E_MEILI_RUN_PREFIX_ENV,
  E2E_WORKERS_ENV,
  E2E_REMOTE_BASE_URL_ENV,
  E2E_STORAGE_STATE_ENV,
  REAL_PROVIDERS_ENV,
  "CI",
  "SCREENSHOT_DIR",
  "MEILI_URL",
  "MEILI_MASTER_KEY",
  "MINIO_ENDPOINT",
  "MINIO_ACCESS_KEY",
  "MINIO_SECRET_KEY",
  "MINIO_BUCKET",
  "MINIO_REGION",
  "S3_ENDPOINT",
  "S3_ACCESS_KEY",
  "S3_SECRET_KEY",
  "S3_BUCKET",
  "S3_REGION",
  "S3_FORCE_PATH_STYLE",
] as const;
let saved: Record<string, string | undefined> = {};

beforeEach(() => {
  saved = Object.fromEntries(TOUCHED_ENV.map((key) => [key, process.env[key]]));
  for (const key of TOUCHED_ENV) delete process.env[key];
});

afterEach(() => {
  for (const key of TOUCHED_ENV) {
    const value = saved[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("defineAppE2eConfig remote target", () => {
  test("a remote base URL drops the web server and points the run at it", () => {
    process.env[E2E_REMOTE_BASE_URL_ENV] = "https://staging.example.com";
    process.env[E2E_STORAGE_STATE_ENV] = "/tmp/session.json";

    const config = defineAppE2eConfig({ port: 4321 });

    expect(config.webServer).toBeUndefined();
    expect(config.use?.baseURL).toBe("https://staging.example.com");
    expect(config.use?.storageState).toBe("/tmp/session.json");
    expect(config.timeout).toBe(E2E_TIMEOUT_MS.test);
    expect(config.use?.actionTimeout).toBe(E2E_TIMEOUT_MS.action);
    expect(config.projects?.[0]?.use?.viewport).toBeDefined();
  });

  test("a remote base URL without a storage state sets none", () => {
    process.env[E2E_REMOTE_BASE_URL_ENV] = "http://localhost:9999";

    const config = defineAppE2eConfig({ port: 4321 });

    expect(config.webServer).toBeUndefined();
    expect(config.use?.baseURL).toBe("http://localhost:9999");
    expect(config.use).not.toHaveProperty("storageState");
  });

  test("a remote target records no trace, screenshot or video", () => {
    process.env[E2E_REMOTE_BASE_URL_ENV] = "https://staging.example.com";

    const config = defineAppE2eConfig({ port: 4321 });

    expect(config.use?.trace).toBe("off");
    expect(config.use?.screenshot).toBe("off");
    expect(config.use?.video).toBe("off");
  });

  test("without the remote env the local web server is unchanged", () => {
    const config = defineAppE2eConfig({ port: 4321 });

    expect(config.use?.trace).toBe("retain-on-failure");
    expect(config.use?.screenshot).toBe("only-on-failure");
    expect(config.webServer).toBeDefined();
    expect(config.use?.baseURL).toBe("http://localhost:4321");
    expect(config.use).not.toHaveProperty("storageState");
  });

  test("in CI a local run records no trace but still screenshots failures", async () => {
    const config = await withEnv({ CI: "true" }, () => defineAppE2eConfig({ port: 4321 }));

    expect(config.use?.trace).toBe("off");
    expect(config.use?.screenshot).toBe("only-on-failure");
  });

  test.each(["ftp://example.com", "not a url", "file:///tmp/x"])(
    "rejects %p as remote base URL",
    (value) => {
      process.env[E2E_REMOTE_BASE_URL_ENV] = value;
      expect(() => defineAppE2eConfig({ port: 4321 })).toThrow(E2E_REMOTE_BASE_URL_ENV);
    },
  );

  test("a storage state without a remote base URL fails instead of being ignored", () => {
    process.env[E2E_STORAGE_STATE_ENV] = "/tmp/session.json";
    expect(() => defineAppE2eConfig({ port: 4321 })).toThrow(E2E_STORAGE_STATE_ENV);
  });
});

describe("defineAppE2eConfig Meilisearch isolation", () => {
  function serverEnv(): Readonly<Record<string, string>> {
    const server = defineAppE2eConfig({ port: 1 }).webServer;
    if (Array.isArray(server) || server === undefined) throw new Error("expected one webServer");
    return server.env ?? {};
  }

  test("the server gets one index prefix per run, also when a worker re-evaluates the config", () => {
    const first = serverEnv()[MEILI_INDEX_PREFIX_ENV];
    expect(first).toMatch(/^e2e_[0-9a-f-]+_$/);
    expect(serverEnv()[MEILI_INDEX_PREFIX_ENV]).toBe(first);
  });

  test("a prefix exported in the shell does not become the run's prefix", () => {
    const saved = process.env[MEILI_INDEX_PREFIX_ENV];
    process.env[MEILI_INDEX_PREFIX_ENV] = "kumiko_";
    try {
      expect(serverEnv()[MEILI_INDEX_PREFIX_ENV]).toMatch(/^e2e_/);
    } finally {
      if (saved === undefined) delete process.env[MEILI_INDEX_PREFIX_ENV];
      else process.env[MEILI_INDEX_PREFIX_ENV] = saved;
    }
  });

  test("the teardown points at an existing file", () => {
    const { globalTeardown } = defineAppE2eConfig({ port: 1 });
    if (typeof globalTeardown !== "string") throw new Error("expected one teardown file");
    expect(existsSync(globalTeardown)).toBe(true);
  });

  test("a remote run has no teardown", () => {
    process.env[E2E_REMOTE_BASE_URL_ENV] = "https://staging.example.com";
    expect(defineAppE2eConfig({ port: 1 }).globalTeardown).toBeUndefined();
  });

  test("an app cannot override the run's prefix", () => {
    expect(() => defineAppE2eConfig({ port: 1, env: { [MEILI_INDEX_PREFIX_ENV]: "x_" } })).toThrow(
      MEILI_INDEX_PREFIX_ENV,
    );
  });

  test("the env name matches the framework adapter", () => {
    expect(MEILI_INDEX_PREFIX_ENV).toBe(FRAMEWORK_MEILI_INDEX_PREFIX_ENV);
  });
});

describe("defineAppE2eConfig defaults", () => {
  test("enforces parallelism, retries, budgets and a fresh server", () => {
    const config = defineAppE2eConfig({ port: 4321 });

    expect(config.fullyParallel).toBe(true);
    expect(config.retries).toBe(0);
    expect(config.timeout).toBe(E2E_TIMEOUT_MS.test);
    expect(config.expect?.timeout).toBe(E2E_TIMEOUT_MS.expect);
    expect(config.use?.actionTimeout).toBe(E2E_TIMEOUT_MS.action);
    expect(config.use?.navigationTimeout).toBe(E2E_TIMEOUT_MS.navigation);
    expect(config.use?.baseURL).toBe("http://localhost:4321");
    expect(config.use?.locale).toBe("en");
    expect(config.testDir).toBe("./e2e");
    const server = config.webServer;
    if (Array.isArray(server) || server === undefined) throw new Error("expected one webServer");
    expect(server.reuseExistingServer).toBe(false);
    expect(server.command).toBe("bun run e2e/server.ts");
    expect(server.url).toBe("http://localhost:4321");
    expect(server.timeout).toBe(E2E_TIMEOUT_MS.webServer);
  });

  test("stops the server with SIGTERM so the dev server's stop() removes its job queues", () => {
    const server = defineAppE2eConfig({ port: 4321 }).webServer;
    if (Array.isArray(server) || server === undefined) throw new Error("expected one webServer");
    expect(server.gracefulShutdown).toEqual({
      signal: "SIGTERM",
      timeout: E2E_TIMEOUT_MS.webServerShutdown,
    });
  });

  test("screenshot specs only run when SCREENSHOT_DIR is set", () => {
    expect(defineAppE2eConfig({ port: 4321 }).testIgnore).toContain("**/screenshots.spec.ts");

    process.env["SCREENSHOT_DIR"] = "/tmp/shots";
    expect(defineAppE2eConfig({ port: 4321 }).testIgnore).not.toContain("**/screenshots.spec.ts");
  });

  test("a dedicated screenshots testDir fails fast with a clear message when SCREENSHOT_DIR is unset", () => {
    expect(() => defineAppE2eConfig({ port: 1, testDir: "./e2e/screenshots" })).toThrow(
      /SCREENSHOT_DIR is required for screenshot runs/,
    );

    process.env["SCREENSHOT_DIR"] = "/tmp/shots";
    expect(defineAppE2eConfig({ port: 1, testDir: "./e2e/screenshots" }).testDir).toBe(
      "./e2e/screenshots",
    );
  });

  test("real-provider specs stay out of the default run and are the only ones in a real run", () => {
    const normal = defineAppE2eConfig({ port: 4321, testMatch: "**/flows/*.spec.ts" });
    expect(normal.testIgnore).toContain("**/*.real.spec.ts");
    expect(normal.testMatch).toBe("**/flows/*.spec.ts");

    process.env[REAL_PROVIDERS_ENV] = "1";
    const real = defineAppE2eConfig({ port: 4321, testMatch: "**/flows/*.spec.ts" });
    expect(real.testIgnore).not.toContain("**/*.real.spec.ts");
    expect(real.testMatch).toBe("**/*.real.spec.ts");
  });

  test("an API key alone never selects the real specs", () => {
    process.env["ANTHROPIC_API_KEY"] = "sk-test";
    try {
      expect(defineAppE2eConfig({ port: 4321 }).testIgnore).toContain("**/*.real.spec.ts");
    } finally {
      delete process.env["ANTHROPIC_API_KEY"];
    }
  });

  test("the free parameters include port, env, locale, projects, serverEntry, testDir and testMatch", () => {
    const config = defineAppE2eConfig({
      port: 5000,
      locale: "de",
      serverEntry: "e2e/custom-server.ts",
      env: { APP_FLAG: "on" },
      projects: [{ name: "mobile", use: { viewport: { width: 390, height: 844 } } }],
    });

    expect(config.use?.locale).toBe("de");
    expect(config.projects?.map((project) => project.name)).toStrictEqual(["chromium", "mobile"]);
    const server = config.webServer;
    if (Array.isArray(server) || server === undefined) throw new Error("expected one webServer");
    expect(server.command).toBe("bun run e2e/custom-server.ts");
    expect(server.env?.["APP_FLAG"]).toBe("on");
  });

  test("permissions and launchOptions land in the shared use block and stay unset by default", () => {
    const config = defineAppE2eConfig({
      port: 1,
      permissions: ["camera", "microphone"],
      launchOptions: { args: ["--use-fake-device-for-media-stream"] },
    });
    expect(config.use?.permissions).toEqual(["camera", "microphone"]);
    expect(config.use?.launchOptions).toEqual({ args: ["--use-fake-device-for-media-stream"] });

    const defaults = defineAppE2eConfig({ port: 1 });
    expect(defaults.use?.permissions).toBeUndefined();
    expect(defaults.use?.launchOptions).toBeUndefined();
    expect(defaults.use).not.toHaveProperty("permissions");
    expect(defaults.use).not.toHaveProperty("launchOptions");
  });

  test("serverCommand is used verbatim as the webServer command", () => {
    const server = defineAppE2eConfig({
      port: 1,
      serverCommand: "cd .. && bun run src/app/server.ts",
    }).webServer;
    if (Array.isArray(server) || server === undefined) throw new Error("expected one webServer");
    expect(server.command).toBe("cd .. && bun run src/app/server.ts");
  });

  test("preload (single and list) puts --preload flags before the server entry", () => {
    const commandOf = (input: Parameters<typeof defineAppE2eConfig>[0]) => {
      const server = defineAppE2eConfig(input).webServer;
      if (Array.isArray(server) || server === undefined) throw new Error("expected one webServer");
      return server.command;
    };
    expect(commandOf({ port: 1, preload: "./e2e/_helpers/fake.ts" })).toBe(
      "bun run --preload ./e2e/_helpers/fake.ts e2e/server.ts",
    );
    expect(
      commandOf({ port: 1, serverEntry: "src/server.ts", preload: ["./a.ts", "./b.ts"] }),
    ).toBe("bun run --preload ./a.ts --preload ./b.ts src/server.ts");
  });

  test("serverCommand combined with serverEntry or preload is a type error and throws at runtime", () => {
    // @ts-expect-error serverCommand replaces serverEntry
    const withEntry = () => defineAppE2eConfig({ port: 1, serverCommand: "x", serverEntry: "y" });
    // @ts-expect-error serverCommand replaces preload
    const withPreload = () => defineAppE2eConfig({ port: 1, serverCommand: "x", preload: "p" });
    expect(withEntry).toThrow(/serverCommand replaces serverEntry and preload/);
    expect(withPreload).toThrow(/serverCommand replaces serverEntry and preload/);
  });

  test("the default chromium project runs at the 1920×1080 desktop standard, not the device's 1280×720", () => {
    const chromium = defineAppE2eConfig({ port: 5000 }).projects?.find(
      (project) => project.name === "chromium",
    );
    expect(chromium?.use?.viewport).toEqual({ width: 1920, height: 1080 });
    expect(chromium?.use?.userAgent).toContain("Chrome");
  });

  test("screenshot runs render the chromium project at 2x, plain e2e runs at 1x", () => {
    const scaleOf = () =>
      defineAppE2eConfig({ port: 5000 }).projects?.find((project) => project.name === "chromium")
        ?.use?.deviceScaleFactor;
    expect(scaleOf()).toBe(1);

    process.env["SCREENSHOT_DIR"] = "/tmp/shots";
    expect(scaleOf()).toBe(2);
  });

  test("testDir and testMatch pass through; without them the whole ./e2e tree is collected", () => {
    const narrowed = defineAppE2eConfig({
      port: 1,
      testDir: "./e2e/flows",
      testMatch: ["**/login.spec.ts", /checkout\.spec\.ts$/],
    });
    expect(narrowed.testDir).toBe("./e2e/flows");
    expect(narrowed.testMatch).toEqual(["**/login.spec.ts", /checkout\.spec\.ts$/]);
    expect(defineAppE2eConfig({ port: 1, testMatch: "**/one.spec.ts" }).testMatch).toBe(
      "**/one.spec.ts",
    );

    const defaults = defineAppE2eConfig({ port: 1 });
    expect(defaults.testDir).toBe("./e2e");
    expect("testMatch" in defaults).toBe(false);
  });

  test("server env carries port, seed switch, token and the demo defaults; app env may override defaults", () => {
    const config = defineAppE2eConfig({
      port: 6000,
      env: { JWT_SECRET: "app-secret-of-32-characters-long!" },
    });
    const server = config.webServer;
    if (Array.isArray(server) || server === undefined) throw new Error("expected one webServer");

    expect(server.env?.["PORT"]).toBe("6000");
    expect(server.env?.[SEED_ENABLE_ENV]).toBe("1");
    expect(server.env?.[SEED_TOKEN_ENV]).toBe(process.env[SEED_TOKEN_ENV]);
    expect(server.env?.["KUMIKO_SECRETS_MASTER_KEY_V1"]).toBe(
      PLAYWRIGHT_DEMO_ENV.KUMIKO_SECRETS_MASTER_KEY_V1,
    );
    expect(server.env?.["JWT_SECRET"]).toBe("app-secret-of-32-characters-long!");
    expect(server.env?.[STYLESHEET_WATCH_ENV]).toBe("0");
    expect(server.env?.[PROD_BUNDLES_ENV]).toBe("1");
    expect(server.env?.[TRUSTED_PROXY_HOPS_ENV]).toBe("1");
  });

  test("real runs get the 240s real-provider budget from the template", () => {
    expect(defineAppE2eConfig({ port: 1 }).timeout).toBe(E2E_TIMEOUT_MS.test);
    process.env[REAL_PROVIDERS_ENV] = "1";
    expect(defineAppE2eConfig({ port: 1 }).timeout).toBe(E2E_TIMEOUT_MS.real);
  });

  test("webServer env defaults the infra vars, but an env var already set wins", () => {
    const saved = process.env["DATABASE_URL"];
    delete process.env["DATABASE_URL"];
    // A developer's .env in the working directory would otherwise win over the default.
    const originalCwd = process.cwd();
    const appDir = mkdtempSync(join(tmpdir(), "e2e-config-no-dotenv-"));
    process.chdir(appDir);
    try {
      const server = defineAppE2eConfig({ port: 1 }).webServer;
      if (Array.isArray(server) || server === undefined) throw new Error("expected one webServer");
      expect(server.env?.["DATABASE_URL"]).toBe(
        "postgresql://kumiko:kumiko@localhost:15432/kumiko_dev",
      );

      process.env["DATABASE_URL"] = "postgresql://ci:ci@ci-host:5432/ci_db";
      const ciServer = defineAppE2eConfig({ port: 1 }).webServer;
      if (Array.isArray(ciServer) || ciServer === undefined) {
        throw new Error("expected one webServer");
      }
      expect(ciServer.env?.["DATABASE_URL"]).toBe("postgresql://ci:ci@ci-host:5432/ci_db");
    } finally {
      process.chdir(originalCwd);
      rmSync(appDir, { recursive: true, force: true });
      if (saved === undefined) delete process.env["DATABASE_URL"];
      else process.env["DATABASE_URL"] = saved;
    }
  });

  test("webServer env leaves a key to the app's .env instead of overriding it with the template default", () => {
    const appDir = mkdtempSync(join(tmpdir(), "e2e-config-dotenv-"));
    writeFileSync(
      join(appDir, ".env"),
      'DATABASE_URL="postgresql://app:app@app-host:5432/app_db"\n',
    );
    const originalCwd = process.cwd();
    const savedDatabaseUrl = process.env["DATABASE_URL"];
    const savedRedisUrl = process.env["REDIS_URL"];
    delete process.env["DATABASE_URL"];
    delete process.env["REDIS_URL"];
    try {
      process.chdir(appDir);
      const server = defineAppE2eConfig({ port: 1 }).webServer;
      if (Array.isArray(server) || server === undefined) throw new Error("expected one webServer");
      expect(server.env).not.toHaveProperty("DATABASE_URL");
      expect(server.env?.["REDIS_URL"]).toBe("redis://localhost:16379");

      process.env["DATABASE_URL"] = "postgresql://ci:ci@ci-host:5432/ci_db";
      const ciServer = defineAppE2eConfig({ port: 1 }).webServer;
      if (Array.isArray(ciServer) || ciServer === undefined) {
        throw new Error("expected one webServer");
      }
      expect(ciServer.env?.["DATABASE_URL"]).toBe("postgresql://ci:ci@ci-host:5432/ci_db");
    } finally {
      process.chdir(originalCwd);
      rmSync(appDir, { recursive: true, force: true });
      if (savedDatabaseUrl === undefined) delete process.env["DATABASE_URL"];
      else process.env["DATABASE_URL"] = savedDatabaseUrl;
      if (savedRedisUrl === undefined) delete process.env["REDIS_URL"];
      else process.env["REDIS_URL"] = savedRedisUrl;
    }
  });

  test("webServer env also leaves keys defined only in .env.local to the server's own loading", () => {
    const appDir = mkdtempSync(join(tmpdir(), "e2e-config-dotenv-local-"));
    writeFileSync(join(appDir, ".env.local"), 'REDIS_URL="redis://local-host:6379"\n');
    const originalCwd = process.cwd();
    const savedRedisUrl = process.env["REDIS_URL"];
    delete process.env["REDIS_URL"];
    try {
      process.chdir(appDir);
      const server = defineAppE2eConfig({ port: 1 }).webServer;
      if (Array.isArray(server) || server === undefined) throw new Error("expected one webServer");
      expect(server.env).not.toHaveProperty("REDIS_URL");
    } finally {
      process.chdir(originalCwd);
      rmSync(appDir, { recursive: true, force: true });
      if (savedRedisUrl === undefined) delete process.env["REDIS_URL"];
      else process.env["REDIS_URL"] = savedRedisUrl;
    }
  });

  test("webServer env leaves Meilisearch unset unless the environment or the app env asks for it", () => {
    const server = defineAppE2eConfig({ port: 1 }).webServer;
    if (Array.isArray(server) || server === undefined) throw new Error("expected one webServer");
    expect(server.env).not.toHaveProperty("MEILI_URL");
    expect(server.env).not.toHaveProperty("MEILI_MASTER_KEY");

    const appServer = defineAppE2eConfig({
      port: 1,
      env: { MEILI_URL: "http://localhost:17700" },
    }).webServer;
    if (Array.isArray(appServer) || appServer === undefined) {
      throw new Error("expected one webServer");
    }
    expect(appServer.env?.["MEILI_URL"]).toBe("http://localhost:17700");

    process.env["MEILI_URL"] = "http://ci-meili:7700";
    process.env["MEILI_MASTER_KEY"] = "ci-key";
    const ciServer = defineAppE2eConfig({ port: 1 }).webServer;
    if (Array.isArray(ciServer) || ciServer === undefined) {
      throw new Error("expected one webServer");
    }
    expect(ciServer.env?.["MEILI_URL"]).toBe("http://ci-meili:7700");
    expect(ciServer.env?.["MEILI_MASTER_KEY"]).toBe("ci-key");
  });

  describe("S3 env for the s3-env provider", () => {
    function webServerEnvIn(appDir: string): Record<string, string> | undefined {
      const originalCwd = process.cwd();
      try {
        process.chdir(appDir);
        const server = defineAppE2eConfig({ port: 1 }).webServer;
        if (Array.isArray(server) || server === undefined) {
          throw new Error("expected one webServer");
        }
        return server.env;
      } finally {
        process.chdir(originalCwd);
      }
    }

    function withAppDir<T>(dotenv: string | undefined, run: (appDir: string) => T): T {
      const appDir = mkdtempSync(join(tmpdir(), "e2e-config-s3-"));
      if (dotenv !== undefined) writeFileSync(join(appDir, ".env"), dotenv);
      try {
        return run(appDir);
      } finally {
        rmSync(appDir, { recursive: true, force: true });
      }
    }

    test("defaults to the local MinIO values and path-style addressing", () => {
      const env = withAppDir(undefined, webServerEnvIn);

      expect(env?.["S3_ENDPOINT"]).toBe(SERVICE_ENV_DEFAULTS.MINIO_ENDPOINT);
      expect(env?.["S3_ACCESS_KEY"]).toBe(SERVICE_ENV_DEFAULTS.MINIO_ACCESS_KEY);
      expect(env?.["S3_SECRET_KEY"]).toBe(SERVICE_ENV_DEFAULTS.MINIO_SECRET_KEY);
      expect(env?.["S3_BUCKET"]).toBe(SERVICE_ENV_DEFAULTS.MINIO_BUCKET);
      expect(env?.["S3_REGION"]).toBe(SERVICE_ENV_DEFAULTS.MINIO_REGION);
      expect(env?.["S3_FORCE_PATH_STYLE"]).toBe("true");
    });

    test("follows a MINIO_BUCKET set in the shell", () => {
      process.env["MINIO_BUCKET"] = "ci-bucket";

      expect(withAppDir(undefined, webServerEnvIn)?.["S3_BUCKET"]).toBe("ci-bucket");
    });

    test("leaves S3_BUCKET to the app's .env when it defines it", () => {
      const env = withAppDir('S3_BUCKET="app-bucket"\n', webServerEnvIn);

      expect(env).not.toHaveProperty("S3_BUCKET");
      expect(env?.["S3_REGION"]).toBe(SERVICE_ENV_DEFAULTS.MINIO_REGION);
    });
  });

  test("forbidOnly follows CI", () => {
    expect(defineAppE2eConfig({ port: 1 }).forbidOnly).toBe(false);
    process.env["CI"] = "true";
    expect(defineAppE2eConfig({ port: 1 }).forbidOnly).toBe(true);
  });
});

describe("seed token", () => {
  test("is generated once per run and reused when the env already carries one", () => {
    const first = defineAppE2eConfig({ port: 1 });
    const token = process.env[SEED_TOKEN_ENV];
    expect(token).toMatch(/^[0-9a-f-]{36}$/);

    const second = defineAppE2eConfig({ port: 1 });

    expect(process.env[SEED_TOKEN_ENV]).toBe(token);
    const tokens = [first, second].map((config) =>
      Array.isArray(config.webServer) ? undefined : config.webServer?.env?.[SEED_TOKEN_ENV],
    );
    expect(tokens).toStrictEqual([token, token]);
  });

  test("an inherited token (Playwright worker) is kept, not regenerated", () => {
    process.env[SEED_TOKEN_ENV] = "inherited-from-runner";

    defineAppE2eConfig({ port: 1 });

    expect(process.env[SEED_TOKEN_ENV]).toBe("inherited-from-runner");
  });
});

describe("template-owned settings cannot be overridden", () => {
  const forbiddenProjects = [
    { name: "a", retries: 2 },
    { name: "b", workers: 1 },
    { name: "c", timeout: 120_000 },
    { name: "d", fullyParallel: false },
    { name: "e", expect: { timeout: 60_000 } },
    { name: "f", use: { actionTimeout: 60_000 } },
    { name: "g", use: { navigationTimeout: 60_000 } },
  ];

  test("type level: E2eProject rejects the keys", () => {
    // @ts-expect-error retries is template-owned
    const retries: E2eProject = { name: "a", retries: 2 };
    // @ts-expect-error workers is template-owned
    const workers: E2eProject = { name: "b", workers: 1 };
    // @ts-expect-error timeout is template-owned
    const timeout: E2eProject = { name: "c", timeout: 1 };
    // @ts-expect-error fullyParallel is template-owned
    const parallel: E2eProject = { name: "d", fullyParallel: false };
    // @ts-expect-error actionTimeout is template-owned
    const action: E2eProject = { name: "f", use: { actionTimeout: 1 } };
    expect([retries, workers, timeout, parallel, action]).toHaveLength(5);
  });

  test.each(forbiddenProjects)(
    "runtime level: %o throws even when the type is bypassed",
    (project) => {
      // @cast-boundary engine-bridge — deliberately bypasses the type to prove the runtime guard
      const bypassed = project as unknown as E2eProject;

      expect(() => defineAppE2eConfig({ port: 1, projects: [bypassed] })).toThrow(
        /belong to the template/,
      );
    },
  );

  test.each([
    "PORT",
    SEED_ENABLE_ENV,
    SEED_TOKEN_ENV,
    STYLESHEET_WATCH_ENV,
    PROD_BUNDLES_ENV,
    TRUSTED_PROXY_HOPS_ENV,
  ])("env key %s is reserved", (key) => {
    expect(() => defineAppE2eConfig({ port: 1, env: { [key]: "x" } })).toThrow(/template owns/);
  });

  test("the reserved KUMIKO_DEV_STYLESHEET_WATCH literal matches kumiko-dev-server's own constant", () => {
    expect(STYLESHEET_WATCH_ENV).toBe(DEV_SERVER_STYLESHEET_WATCH_ENV);
  });

  test("the reserved KUMIKO_DEV_PROD_BUNDLES literal matches kumiko-dev-server's own constant", () => {
    expect(PROD_BUNDLES_ENV).toBe(DEV_SERVER_PROD_BUNDLES_ENV);
  });

  test("the reserved KUMIKO_TRUSTED_PROXY_HOPS literal matches kumiko-framework's own constant", () => {
    expect(TRUSTED_PROXY_HOPS_ENV).toBe(FRAMEWORK_TRUSTED_PROXY_HOPS_ENV);
  });

  test("the seed-mode literal matches kumiko-framework's own constant", () => {
    expect(SEED_ENABLE_ENV).toBe(SEED_MODE_ENV);
  });
});

describe("resolveE2eWorkers", () => {
  test.each([
    [1, 1],
    [2, 1],
    [4, 2],
    [6, 3],
    [8, 4],
    [64, 4],
  ])("%i cpus -> %i workers", (cpus, expected) => {
    expect(resolveE2eWorkers({}, cpus)).toBe(expected);
  });

  test("KUMIKO_E2E_WORKERS overrides the default", () => {
    expect(resolveE2eWorkers({ [E2E_WORKERS_ENV]: "7" }, 4)).toBe(7);
  });

  test.each(["0", "-1", "1.5", "many"])("invalid override %s throws", (value) => {
    expect(() => resolveE2eWorkers({ [E2E_WORKERS_ENV]: value }, 4)).toThrow(E2E_WORKERS_ENV);
  });

  test("an empty override falls back to the default", () => {
    expect(resolveE2eWorkers({ [E2E_WORKERS_ENV]: "" }, 8)).toBe(4);
  });

  // pdfjs replaced globalThis.navigator under Bun, availableParallelism() returned NaN
  // and Playwright hung on "NaN workers".
  test.each([Number.NaN, 0, -2, 1.5])(
    "an unusable availableParallelism() (%p) falls back to os.cpus().length",
    (broken) => {
      expect(resolveE2eWorkers({}, broken, () => 6)).toBe(3);
    },
  );

  test("throws a clear error when neither CPU source yields a positive integer", () => {
    expect(() => resolveE2eWorkers({}, Number.NaN, () => 0)).toThrow(
      /cannot determine the CPU count.*KUMIKO_E2E_WORKERS/,
    );
  });

  test("a valid override needs no CPU count at all", () => {
    expect(resolveE2eWorkers({ [E2E_WORKERS_ENV]: "2" }, Number.NaN, () => Number.NaN)).toBe(2);
  });

  test("defineAppE2eConfig applies the override", () => {
    process.env[E2E_WORKERS_ENV] = "3";
    expect(defineAppE2eConfig({ port: 1 }).workers).toBe(3);
  });
});

describe("isolatedSpecs", () => {
  const isolatedSpec = "**/composer.spec.ts";
  const defaultRunIgnore = () => [...screenshotSpecsIgnore(), "**/*.real.spec.ts"];

  test("without the option or with an empty list the projects stay as before", () => {
    for (const config of [
      defineAppE2eConfig({ port: 1 }),
      defineAppE2eConfig({ port: 1, isolatedSpecs: [] }),
    ]) {
      expect(config.projects?.map((project) => project.name)).toStrictEqual(["chromium"]);
      expect(config.projects?.[0]).not.toHaveProperty("testIgnore");
    }
  });

  test("an app project with its own ignore keeps the default-run ignore without isolatedSpecs", () => {
    const config = defineAppE2eConfig({
      port: 1,
      projects: [{ name: "mobile", testIgnore: "**/desktop-only.spec.ts" }],
    });
    const mobile = config.projects?.find((project) => project.name === "mobile");
    expect(mobile?.testIgnore).toEqual([...defaultRunIgnore(), "**/desktop-only.spec.ts"]);
  });

  test("chromium ignores the isolated specs and a separate serial project runs them", () => {
    const config = defineAppE2eConfig({ port: 1, isolatedSpecs: isolatedSpec });
    const [chromium, isolated] = config.projects ?? [];
    expect(chromium?.testIgnore).toEqual([...defaultRunIgnore(), isolatedSpec]);
    expect(isolated?.name).toBe(ISOLATED_E2E_PROJECT_NAME);
    expect(isolated?.testMatch).toEqual([isolatedSpec]);
    expect(isolated?.dependencies).toEqual(["chromium"]);
    expect(isolated?.workers).toBe(1);
    expect(isolated?.fullyParallel).toBe(false);
    expect(isolated?.use?.viewport).toEqual(chromium?.use?.viewport);
    expect(isolated?.use?.deviceScaleFactor).toBe(chromium?.use?.deviceScaleFactor);
  });

  test("named app projects keep their own ignore, gain the isolated ones and are awaited", () => {
    const config = defineAppE2eConfig({
      port: 1,
      isolatedSpecs: isolatedSpec,
      projects: [{ name: "mobile", testIgnore: "**/desktop-only.spec.ts" }],
    });
    const mobile = config.projects?.find((project) => project.name === "mobile");
    expect(mobile?.testIgnore).toEqual([
      ...defaultRunIgnore(),
      "**/desktop-only.spec.ts",
      isolatedSpec,
    ]);
    const isolatedNames = config.projects?.map((project) => project.name).slice(2);
    expect(isolatedNames).toStrictEqual([ISOLATED_E2E_PROJECT_NAME, "mobile-isolated"]);
  });

  test("every project keeps its isolated specs under its own use and runs them serially", () => {
    const mobileUse = { viewport: { width: 390, height: 844 }, locale: "de" };
    const config = defineAppE2eConfig({
      port: 1,
      isolatedSpecs: isolatedSpec,
      projects: [{ name: "mobile", use: mobileUse, testIgnore: "**/desktop-only.spec.ts" }],
    });
    const mobileIsolated = config.projects?.find((project) => project.name === "mobile-isolated");
    expect(mobileIsolated?.use).toEqual(mobileUse);
    expect(mobileIsolated?.testMatch).toEqual([isolatedSpec]);
    expect(mobileIsolated?.testIgnore).toEqual([...defaultRunIgnore(), "**/desktop-only.spec.ts"]);
    expect(mobileIsolated?.workers).toBe(1);
    expect(mobileIsolated?.dependencies).toEqual(["chromium", "mobile", ISOLATED_E2E_PROJECT_NAME]);
    const chromiumIsolated = config.projects?.find(
      (project) => project.name === ISOLATED_E2E_PROJECT_NAME,
    );
    expect(chromiumIsolated?.dependencies).toEqual(["chromium", "mobile"]);
  });

  test("an app project with its own testMatch is rejected with isolatedSpecs", () => {
    expect(() =>
      defineAppE2eConfig({
        port: 1,
        isolatedSpecs: isolatedSpec,
        projects: [{ name: "mobile", testMatch: "**/mobile/*.spec.ts" }],
      }),
    ).toThrow(/cannot be combined with testMatch on project "mobile"/);
  });

  test("an unnamed app project is rejected", () => {
    expect(() =>
      defineAppE2eConfig({ port: 1, isolatedSpecs: isolatedSpec, projects: [{ testMatch: "x" }] }),
    ).toThrow(/isolatedSpecs needs named projects/);
  });

  test("a real run keeps plain specs out of the isolated project", () => {
    process.env[REAL_PROVIDERS_ENV] = "1";
    const config = defineAppE2eConfig({ port: 1, isolatedSpecs: isolatedSpec });
    const isolated = config.projects?.at(-1);
    expect(isolated?.testIgnore).toContain(NON_REAL_SPEC_PATTERN);
    expect(NON_REAL_SPEC_PATTERN.test("x/composer.spec.ts")).toBe(true);
    expect(NON_REAL_SPEC_PATTERN.test("x/composer.real.spec.ts")).toBe(false);
  });

  test("--shard is rejected with isolatedSpecs and ignored without", () => {
    const savedArgv = process.argv;
    process.argv = [...savedArgv, "--shard=1/2"];
    try {
      expect(() => defineAppE2eConfig({ port: 1, isolatedSpecs: isolatedSpec })).toThrow(/--shard/);
      expect(() => defineAppE2eConfig({ port: 1 })).not.toThrow();
    } finally {
      process.argv = savedArgv;
    }
  });
});

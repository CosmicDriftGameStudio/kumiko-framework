import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { formatBuildResult } from "@cosmicdrift/kumiko-server-runtime/build-prod-bundle";
import {
  type BuildServerBundleOptions,
  buildServerBundle,
  discoverServerEntry,
  parseKumikoBuildArgs,
  readExtraRuntimeExternals,
} from "../build-server-bundle.ts";
import { devServers, runProcess, textOf } from "./dev-server-stage.ts";

type Files = Readonly<Record<string, string | object>>;
type BuildResult = Awaited<ReturnType<typeof buildServerBundle>>;

const RUNTIME_PINS: Record<string, string> = {
  "@node-rs/argon2": "2.0.2",
  sharp: "0.34.5",
  bullmq: "5.81.6",
  ioredis: "5.11.1",
  "temporal-polyfill": "0.3.0",
  pino: "9.14.0",
};

const OPTIONAL_SEARCH_PEER = {
  peerDependencies: { meilisearch: "^0.58.0" },
  peerDependenciesMeta: { meilisearch: { optional: true } },
};

const { folder } = devServers();

const sharedImporter = (label: string) =>
  `import { shared } from "../src/shared";\nconsole.log("${label}", shared());\n`;

const appPackage = (manifest: object = {}): Files => ({
  "package.json": { name: "fixture-app", ...manifest },
});

/** An installed @cosmicdrift/kumiko-<shortName> package. */
const installed = (shortName: string, manifest: object): Files => {
  const name = `@cosmicdrift/kumiko-${shortName}`;
  return { [`node_modules/${name}/package.json`]: { name, ...manifest } };
};

/** The framework of a monorepo checkout: the pin source with the lowest priority. */
const repoFramework = (dependencies: object): Files => ({
  "packages/framework/package.json": { name: "@cosmicdrift/kumiko-framework", dependencies },
});

// bin/kumiko.ts is only built when the repo root is found through it.
const APP: Files = {
  ...appPackage(),
  ...repoFramework(RUNTIME_PINS),
  "src/shared.ts": "export function shared(): number { return 42; }\n",
  "bin/main.ts": sharedImporter("server"),
  "bin/kumiko.ts": sharedImporter("migrate"),
};

const LONE_SERVER: Files = { ...appPackage(), "bin/main.ts": `console.log("server");\n` };

const build = (dir: string, options: BuildServerBundleOptions = {}) =>
  buildServerBundle({ cwd: dir, outDir: join(dir, "dist-server"), ...options });

/** Builds the app above, with these files added or replaced. */
const buildApp = (files: Files = {}, options: BuildServerBundleOptions = {}) =>
  build(folder({ ...APP, ...files }), options);

const entryFiles = (result: BuildResult) => result.entries.map((entry) => entry.file).sort();

const distPackage = (
  result: BuildResult,
): { scripts: Record<string, string>; dependencies: Record<string, string> } =>
  JSON.parse(textOf(result.outDir)("package.json"));

const runEntry = (result: BuildResult, file: string) =>
  runProcess([process.execPath, join(result.outDir, file)], { cwd: result.outDir });

describe("entries and chunks", () => {
  test("builds server.js and kumiko.js with one shared chunk", async () => {
    const result = await buildApp();
    expect(entryFiles(result)).toEqual(["kumiko.js", "server.js"]);
    expect(result.chunks.length).toBeGreaterThanOrEqual(1);
    expect(textOf(result.outDir)("server.js")).toContain("chunk-");
    expect(result.totalBytes).toBeGreaterThan(0);

    const files = readdirSync(result.outDir);
    expect(files).toEqual(expect.arrayContaining(["server.js", "kumiko.js", "package.json"]));
    expect(files).not.toContain("main.js");
    expect(files).not.toContain("worker.js");
    expect(files).not.toContain("bootstrap.js");
    expect(files).not.toContain("migration-hooks.js");
    expect(files).not.toContain("drizzle.config.ts");
  });

  test("the built package.json starts server.js and leaves build-only packages out", async () => {
    const { scripts, dependencies } = distPackage(await buildApp());
    expect(scripts["start"]).toBe("bun run server.js");
    expect(dependencies).toHaveProperty("sharp");
    expect(dependencies).not.toHaveProperty("drizzle-kit");
    expect(dependencies).not.toHaveProperty("drizzle-orm");
  });

  test("reads NODE_ENV at runtime instead of inlining the build host's value", async () => {
    const result = await buildApp({
      "bin/main.ts": `if (process.env.NODE_ENV !== "production") console.log("development");\n`,
    });
    expect(textOf(result.outDir)("server.js")).toContain('process.env.NODE_ENV !== "production"');
  });

  test.each([
    ["worker", ["kumiko.js", "server.js", "worker.js"]],
    ["bootstrap", ["bootstrap.js", "kumiko.js", "server.js"]],
  ])("bin/%s.ts becomes an entry of its own that shares the chunk", async (name, expected) => {
    const result = await buildApp({ [`bin/${name}.ts`]: sharedImporter(name) });
    expect(entryFiles(result)).toEqual(expected);
    expect(textOf(result.outDir)(`${name}.js`)).toContain("chunk-");
    expect(await runEntry(result, `${name}.js`)).toMatchObject({ code: 0, stdout: `${name} 42\n` });
  });

  test("bin/main.js and bin/worker.js become server.js and worker.js", async () => {
    const { "bin/main.ts": _typescriptMain, ...withoutMain } = APP;
    const dir = folder({
      ...withoutMain,
      "bin/main.js": sharedImporter("server"),
      "bin/worker.js": sharedImporter("worker"),
    });
    expect(entryFiles(await build(dir))).toEqual(["kumiko.js", "server.js", "worker.js"]);
  });
});

describe("extraEntries", () => {
  test("emits <basename>.js per extra entry, sharing the framework chunk", async () => {
    const result = await buildApp(
      { "bin/remote-probe.ts": sharedImporter("probe") },
      { extraEntries: ["bin/remote-probe.ts"] },
    );
    expect(entryFiles(result)).toEqual(["kumiko.js", "remote-probe.js", "server.js"]);
    expect(textOf(result.outDir)("remote-probe.js")).toContain("chunk-");
    expect((await runEntry(result, "remote-probe.js")).stdout.trim()).toBe("probe 42");
  });

  test("a missing extra entry throws naming the path and keeps the previous output", async () => {
    const dir = folder({ ...APP, "dist-server/previous.js": "// previous build\n" });
    await expect(build(dir, { extraEntries: ["bin/not-there.ts"] })).rejects.toThrow(
      "bin/not-there.ts",
    );
    expect(existsSync(join(dir, "dist-server/previous.js"))).toBe(true);
  });

  test.each([
    ["server.js (main.ts is renamed to it)", "tools/main.ts"],
    ["kumiko.js", "tools/kumiko.ts"],
    ["worker.js", "tools/worker.ts"],
    ["bootstrap.js", "tools/bootstrap.ts"],
  ])("an extra entry colliding with %s throws", async (_case, entry) => {
    const building = buildApp({ [entry]: sharedImporter("dup") }, { extraEntries: [entry] });
    await expect(building).rejects.toThrow("built-in entry");
  });

  test("two extra entries with the same basename throw", async () => {
    const building = buildApp(
      { "bin/a/probe.ts": sharedImporter("a"), "bin/b/probe.ts": sharedImporter("b") },
      { extraEntries: ["bin/a/probe.ts", "bin/b/probe.ts"] },
    );
    await expect(building).rejects.toThrow("both emit probe.js");
  });
});

describe("version pins of the runtime dependencies", () => {
  // "*" leaves the framework's pin as the only version source.
  const APP_WITH_SEARCH: Files = {
    ...appPackage({ dependencies: { meilisearch: "*" } }),
    "bin/main.ts": `import { MeiliSearch } from "meilisearch";\nconsole.log(MeiliSearch);\n`,
  };

  test("come from the installed @cosmicdrift packages", async () => {
    const { runtimeDeps } = await buildApp({
      ...APP_WITH_SEARCH,
      ...installed("framework", { dependencies: { meilisearch: "^0.58.0" } }),
      ...installed("bundled-features", { dependencies: { ioredis: "^5.4.1" } }),
    });
    expect(runtimeDeps).toMatchObject({ meilisearch: "^0.58.0", ioredis: "^5.4.1" });
  });

  test("come from an optional peer of the framework too", async () => {
    const { runtimeDeps } = await buildApp({
      ...APP_WITH_SEARCH,
      ...installed("framework", OPTIONAL_SEARCH_PEER),
    });
    expect(runtimeDeps["meilisearch"]).toBe("^0.58.0");
  });

  // node_modules is what gets shipped.
  test("come from node_modules before packages/framework", async () => {
    const { runtimeDeps } = await buildApp({
      ...APP_WITH_SEARCH,
      ...installed("framework", { dependencies: { meilisearch: "^0.58.0" } }),
      ...repoFramework({ ...RUNTIME_PINS, meilisearch: "^0.30.0" }),
    });
    expect(runtimeDeps["meilisearch"]).toBe("^0.58.0");
  });

  test("come from the node_modules of the monorepo root when the app has none", async () => {
    const root = folder({
      ...installed("framework", { dependencies: RUNTIME_PINS }),
      "apps/app/package.json": { name: "hoisted-app" },
      "apps/app/bin/main.ts": `console.log("server");\n`,
    });
    const { runtimeDeps } = await build(join(root, "apps/app"));
    expect(runtimeDeps).toMatchObject({ bullmq: "5.81.6", ioredis: "5.11.1" });
  });

  test("the app's own version does not override the framework's", async () => {
    const { runtimeDeps } = await buildApp(
      {
        ...appPackage({ dependencies: { meilisearch: "^0.1.0", "@napi-rs/canvas": "0.1.65" } }),
        ...installed("framework", { dependencies: { meilisearch: "^0.58.0" } }),
      },
      { extraRuntimeExternals: ["@napi-rs/canvas"] },
    );
    expect(runtimeDeps).toMatchObject({ meilisearch: "^0.58.0", "@napi-rs/canvas": "0.1.65" });
  });

  test("the build fails naming every dependency without a pin", async () => {
    const building = build(folder(LONE_SERVER));
    await expect(building).rejects.toThrow(/bullmq/);
    await expect(building).rejects.toThrow(/ioredis/);
  });

  // Only bundled-features pins sharp and argon2, so the message must name the missing package.
  test("the failure names bundled-features when only the framework is installed", async () => {
    const { sharp: _sharp, "@node-rs/argon2": _argon2, ...dependencies } = RUNTIME_PINS;
    const building = build(folder({ ...LONE_SERVER, ...installed("framework", { dependencies }) }));
    await expect(building).rejects.toThrow(
      /No version pin for runtime dependencies: @node-rs\/argon2, sharp\./,
    );
    await expect(building).rejects.toThrow(
      /Not installed: @cosmicdrift\/kumiko-bundled-features\./,
    );
    await expect(building).rejects.not.toThrow(/Not installed:[^.]*kumiko-framework/);
  });
});

describe("optional runtime dependencies", () => {
  test("postgres and pino-pretty stay out by default, pino is in", async () => {
    const { runtimeDeps } = await buildApp();
    expect(runtimeDeps).toHaveProperty("pino");
    expect(runtimeDeps).not.toHaveProperty("postgres");
    expect(runtimeDeps).not.toHaveProperty("pino-pretty");
  });

  test("pino-pretty is installed when the app declares it", async () => {
    const { runtimeDeps } = await buildApp(
      appPackage({ dependencies: { "pino-pretty": "^13.0.0" } }),
    );
    expect(runtimeDeps["pino-pretty"]).toBe("^13.0.0");
  });

  test.each([
    ["no import", sharedImporter("server")],
    ["a static import", `import { MeiliSearch } from "meilisearch";\nconsole.log(MeiliSearch);\n`],
    ["a dynamic import", `const search = await import("meilisearch");\nconsole.log(search);\n`],
    ["a require call", `const search = require("meilisearch");\nconsole.log(search);\n`],
    ["a subpath import", `import { token } from "meilisearch/token";\nconsole.log(token);\n`],
  ])("an undeclared meilisearch is not installed with %s", async (_case, source) => {
    const result = await buildApp({
      "bin/main.ts": source,
      ...installed("framework", OPTIONAL_SEARCH_PEER),
    });
    expect(result.runtimeDeps).not.toHaveProperty("meilisearch");
    expect(distPackage(result).dependencies).not.toHaveProperty("meilisearch");
  });

  test("an undeclared meilisearch is not installed when only the chunk imports it", async () => {
    const { runtimeDeps, chunks } = await buildApp({
      "src/shared.ts": `import { MeiliSearch } from "meilisearch";
export function shared(): unknown { return MeiliSearch; }
`,
      ...installed("framework", OPTIONAL_SEARCH_PEER),
    });
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    expect(runtimeDeps).not.toHaveProperty("meilisearch");
  });

  test.each(["dependencies", "optionalDependencies"])(
    "meilisearch is installed when the app declares it in %s",
    async (field) => {
      const result = await buildApp({
        ...appPackage({ [field]: { meilisearch: "^0.58.0" } }),
        ...installed("framework", OPTIONAL_SEARCH_PEER),
      });
      expect(result.runtimeDeps["meilisearch"]).toBe("^0.58.0");
      expect(distPackage(result).dependencies["meilisearch"]).toBe("^0.58.0");
    },
  );
});

describe("kumiko.extraRuntimeExternals in package.json", () => {
  test.each<[string, object, string[]]>([
    ["keeps package names", { extraRuntimeExternals: ["sharp", "canvas"] }, ["sharp", "canvas"]],
    ["ignores a non-array value", { extraRuntimeExternals: "nope" }, []],
    ["drops blank and non-string items", { extraRuntimeExternals: ["ok", 1, "", "  "] }, ["ok"]],
  ])("%s", (_case, kumiko, expected) => {
    expect(readExtraRuntimeExternals(folder(appPackage({ kumiko })))).toEqual(expected);
  });

  test("is empty without the field", () => {
    expect(readExtraRuntimeExternals(folder(appPackage()))).toEqual([]);
  });

  test("the named packages become runtime dependencies with the app's version", async () => {
    const dir = folder({
      ...APP,
      ...appPackage({
        dependencies: { "@napi-rs/canvas": "0.1.65" },
        kumiko: { extraRuntimeExternals: ["@napi-rs/canvas"] },
      }),
    });
    const result = await build(dir, { extraRuntimeExternals: readExtraRuntimeExternals(dir) });
    expect(result.runtimeDeps["@napi-rs/canvas"]).toBe("0.1.65");
    expect(distPackage(result).dependencies["@napi-rs/canvas"]).toBe("0.1.65");
  });
});

describe("parseKumikoBuildArgs", () => {
  test.each<[string[], string | undefined, string[]]>([
    [[], undefined, []],
    [["shop", "--entry", "bin/a.ts", "--entry=bin/b.ts"], "shop", ["bin/a.ts", "bin/b.ts"]],
    [["--entry", "bin/a.ts", "shop"], "shop", ["bin/a.ts"]],
  ])("%j", (args, appDir, extraEntries) => {
    expect(parseKumikoBuildArgs(args)).toEqual({ appDir, extraEntries });
  });

  test.each([[["--entry"]], [["--entry="]], [["--bogus"]], [["a", "b"]]])(
    "%j is rejected",
    (args) => {
      expect(() => parseKumikoBuildArgs(args)).toThrow("kumiko-build:");
    },
  );
});

describe("discoverServerEntry", () => {
  test("finds bin/main.ts", () => {
    const dir = folder(LONE_SERVER);
    expect(discoverServerEntry(dir)).toBe(join(dir, "bin/main.ts"));
  });

  test("returns undefined when no entry exists", () => {
    expect(discoverServerEntry(folder())).toBeUndefined();
  });
});

test("formatBuildResult names the output folder, the files and the duration", () => {
  const manifest = { "app.js": "app.abc123.js" };
  const summary = formatBuildResult({ outDir: "dist/client", manifest }, 42);
  expect(summary).toContain("dist/client");
  expect(summary).toContain("app.js");
  expect(summary).toContain("42ms");
});

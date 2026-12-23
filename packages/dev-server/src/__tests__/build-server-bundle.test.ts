import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  type BuildServerBundleOptions,
  buildServerBundle,
  parseKumikoBuildArgs,
  readExtraRuntimeExternals,
} from "../build-server-bundle.ts";

const RUNTIME_PINS: Record<string, string> = {
  "@node-rs/argon2": "2.0.2",
  sharp: "0.34.5",
  bullmq: "5.81.6",
  ioredis: "5.11.1",
  "temporal-polyfill": "0.3.0",
  pino: "9.14.0",
};

const fixtures: string[] = [];

afterEach(() => {
  for (const dir of fixtures.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  fixtures.push(dir);
  return dir;
}

function writeFile(dir: string, relativePath: string, content: string): void {
  mkdirSync(dirname(join(dir, relativePath)), { recursive: true });
  writeFileSync(join(dir, relativePath), content);
}

function writeJson(dir: string, relativePath: string, value: object): void {
  writeFile(dir, relativePath, `${JSON.stringify(value)}\n`);
}

const writeAppPackage = (dir: string, value: object) => writeJson(dir, "package.json", value);

// An installed @cosmicdrift/kumiko-<shortName> package below root/node_modules.
function writeInstalled(root: string, shortName: string, manifest: object): void {
  const name = `@cosmicdrift/kumiko-${shortName}`;
  writeJson(root, `node_modules/${name}/package.json`, { name, ...manifest });
}

function writeSharedImporter(dir: string, relativePath: string, label: string): void {
  writeFile(
    dir,
    relativePath,
    `import { shared } from "../src/shared";\nconsole.log("${label}", shared());\n`,
  );
}

// A mini-app where bin/main.ts and bin/kumiko.ts share a module: one Bun.build call must produce
// both entries plus a shared chunk instead of two complete bundles.
function makeFixture(): string {
  const dir = tempDir("server-bundle-");
  writeAppPackage(dir, { name: "fixture-app" });
  // Lowest-priority pin source (repo-root fallback); tests that care about pins write
  // node_modules/@cosmicdrift/* on top.
  writeJson(dir, "packages/framework/package.json", {
    name: "@cosmicdrift/kumiko-framework",
    dependencies: RUNTIME_PINS,
  });
  writeFile(dir, "src/shared.ts", "export function shared(): number { return 42; }\n");
  // main.ts is renamed to server.js; kumiko.ts makes findRepoRoot return this fixture's
  // repoRoot, so kumiko.js is built.
  writeSharedImporter(dir, "bin/main.ts", "server");
  writeSharedImporter(dir, "bin/kumiko.ts", "migrate");
  return dir;
}

const build = (dir: string, options: BuildServerBundleOptions = {}) =>
  buildServerBundle({ cwd: dir, outDir: join(dir, "dist-server"), ...options });

const entryFiles = (result: Awaited<ReturnType<typeof build>>) =>
  result.entries.map((e) => e.file).sort();

function distDependencies(dir: string): Record<string, string> {
  const pkg = JSON.parse(readFileSync(join(dir, "dist-server/package.json"), "utf8")) as {
    dependencies: Record<string, string>;
  };
  return pkg.dependencies;
}

// meilisearch enters the runtime dependencies only through the app's declaration; "*" keeps
// the framework pin as the version source under test.
function importMeilisearchInMain(dir: string): void {
  writeAppPackage(dir, { name: "fixture-app", dependencies: { meilisearch: "*" } });
  writeFile(
    dir,
    "bin/main.ts",
    `import { MeiliSearch } from "meilisearch";\nconsole.log("server", MeiliSearch);\n`,
  );
}

const optionalMeilisearchPeer = {
  peerDependencies: { meilisearch: "^0.58.0" },
  peerDependenciesMeta: { meilisearch: { optional: true } },
};

describe("buildServerBundle (multi-entry + splitting)", () => {
  test("produces server.js + kumiko.js as entries + a shared chunk", async () => {
    const result = await build(makeFixture());
    const outDir = result.outDir;

    expect(existsSync(join(outDir, "server.js"))).toBe(true);
    expect(existsSync(join(outDir, "main.js"))).toBe(false);
    expect(existsSync(join(outDir, "kumiko.js"))).toBe(true);
    expect(entryFiles(result)).toEqual(["kumiko.js", "server.js"]);

    // The shared module is placed in a chunk rather than inlined into both entries.
    expect(result.chunks.length).toBeGreaterThanOrEqual(1);
    expect(readFileSync(join(outDir, "server.js"), "utf8")).toContain("chunk-");

    // No legacy Drizzle output remains.
    expect(existsSync(join(outDir, "migration-hooks.js"))).toBe(false);
    expect(existsSync(join(outDir, "drizzle.config.ts"))).toBe(false);

    const pkg = JSON.parse(readFileSync(join(outDir, "package.json"), "utf8"));
    expect(pkg.scripts.start).toBe("bun run server.js");
    expect(Object.keys(pkg.dependencies)).not.toContain("drizzle-kit");
    expect(Object.keys(pkg.dependencies)).not.toContain("drizzle-orm");
    // Positive counterpart: a runtime external accidentally moved from RUNTIME_EXTERNALS into
    // BUILD_ONLY_EXTERNALS would slip through silently.
    expect(Object.keys(pkg.dependencies)).toContain("sharp");

    expect(result.totalBytes).toBeGreaterThan(0);
  });

  test("reads NODE_ENV at runtime instead of inlining the build host's value", async () => {
    const dir = makeFixture();
    writeFile(
      dir,
      "bin/main.ts",
      `if (process.env.NODE_ENV !== "production") console.log("development branch");\n`,
    );
    const result = await build(dir);
    const serverSrc = readFileSync(join(result.outDir, "server.js"), "utf8");
    expect(serverSrc).toContain('process.env.NODE_ENV !== "production"');
  });

  test.each<[string, string[]]>([
    ["worker", ["kumiko.js", "server.js", "worker.js"]],
    ["bootstrap", ["bootstrap.js", "kumiko.js", "server.js"]],
  ])(
    "bundles bin/%s.ts as its own entry sharing the chunk; absent → not emitted",
    async (name, expected) => {
      const plain = await build(makeFixture());
      expect(existsSync(join(plain.outDir, `${name}.js`))).toBe(false);

      const dir = makeFixture();
      writeSharedImporter(dir, `bin/${name}.ts`, name);
      const result = await build(dir);
      expect(entryFiles(result)).toEqual(expected);
      expect(readFileSync(join(result.outDir, `${name}.js`), "utf8")).toContain("chunk-");
      const run = Bun.spawnSync([process.execPath, join(result.outDir, `${name}.js`)]);
      expect(run.exitCode, run.stderr.toString()).toBe(0);
      expect(run.stdout.toString().trim()).toBe(`${name} 42`);
    },
  );

  test("bundles bin/main.js with bin/worker.js as server.js and worker.js", async () => {
    const dir = makeFixture();
    rmSync(join(dir, "bin/main.ts"));
    writeSharedImporter(dir, "bin/main.js", "server");
    writeSharedImporter(dir, "bin/worker.js", "worker");
    const result = await build(dir);
    expect(entryFiles(result)).toEqual(["kumiko.js", "server.js", "worker.js"]);
  });

  // A consumer app has no packages/ directory, so versions must come from the installed
  // node_modules/@cosmicdrift/* packages rather than "*".
  test("pins runtime-deps from node_modules/@cosmicdrift/* for consumer apps without a packages/ dir", async () => {
    const dir = makeFixture();
    importMeilisearchInMain(dir);
    writeInstalled(dir, "framework", { dependencies: { meilisearch: "^0.58.0" } });
    writeInstalled(dir, "bundled-features", { dependencies: { ioredis: "^5.4.1" } });

    const result = await build(dir);

    expect(result.runtimeDeps["meilisearch"]).toBe("^0.58.0");
    expect(result.runtimeDeps["ioredis"]).toBe("^5.4.1");
  });

  test("pins a runtime external the framework only lists as an optional peer", async () => {
    const dir = makeFixture();
    importMeilisearchInMain(dir);
    writeInstalled(dir, "framework", optionalMeilisearchPeer);

    const result = await build(dir);

    expect(result.runtimeDeps["meilisearch"]).toBe("^0.58.0");
  });

  // node_modules reflects what actually gets shipped; packages/framework is only a repo-root
  // fallback (monorepo checkout, both present and diverging).
  test("prefers node_modules/@cosmicdrift/* over packages/* when both declare a version", async () => {
    const dir = makeFixture();
    importMeilisearchInMain(dir);
    writeInstalled(dir, "framework", { dependencies: { meilisearch: "^0.58.0" } });
    writeJson(dir, "packages/framework/package.json", {
      name: "@cosmicdrift/kumiko-framework",
      dependencies: { ...RUNTIME_PINS, meilisearch: "^0.30.0" },
    });

    const result = await build(dir);

    expect(result.runtimeDeps["meilisearch"]).toBe("^0.58.0");
  });

  test("pins from a hoisted monorepo root node_modules when the app has none", async () => {
    const root = tempDir("server-bundle-hoisted-");
    writeInstalled(root, "framework", { dependencies: RUNTIME_PINS });
    const appDir = join(root, "apps/app");
    writeAppPackage(appDir, { name: "hoisted-app" });
    writeFile(appDir, "bin/main.ts", `console.log("server");\n`);

    const result = await build(appDir);

    expect(result.runtimeDeps["bullmq"]).toBe("5.81.6");
    expect(result.runtimeDeps["ioredis"]).toBe("5.11.1");
  });

  test("fails the build naming every runtime dependency without a pin", async () => {
    const dir = tempDir("server-bundle-nopin-");
    writeAppPackage(dir, { name: "nopin-app" });
    writeFile(dir, "bin/main.ts", `console.log("server");\n`);

    const failing = build(dir);

    await expect(failing).rejects.toThrow(/bullmq/);
    await expect(failing).rejects.toThrow(/ioredis/);
  });

  // sharp and @node-rs/argon2 are pinned by bundled-features only, so a framework-only
  // install must point at the missing package instead of the installed one.
  test("names bundled-features when only the framework is installed", async () => {
    const dir = tempDir("server-bundle-fw-only-");
    const { sharp: _sharp, "@node-rs/argon2": _argon2, ...frameworkPins } = RUNTIME_PINS;
    writeInstalled(dir, "framework", { dependencies: frameworkPins });
    writeAppPackage(dir, { name: "fw-only-app" });
    writeFile(dir, "bin/main.ts", `console.log("server");\n`);

    const failing = build(dir);

    await expect(failing).rejects.toThrow(
      /No version pin for runtime dependencies: @node-rs\/argon2, sharp\./,
    );
    await expect(failing).rejects.toThrow(/Not installed: @cosmicdrift\/kumiko-bundled-features\./);
    await expect(failing).rejects.not.toThrow(/Not installed:[^.]*kumiko-framework/);
  });
});

describe("buildServerBundle postgres and pino-pretty runtime dependencies", () => {
  test("neither is installed unless a file imports it or the app declares it", async () => {
    const result = await build(makeFixture());
    expect(result.runtimeDeps).not.toHaveProperty("postgres");
    expect(result.runtimeDeps).not.toHaveProperty("pino-pretty");
    expect(result.runtimeDeps).toHaveProperty("pino");
  });

  test("pino-pretty is installed when the app declares it", async () => {
    const dir = makeFixture();
    writeAppPackage(dir, { name: "fixture-app", dependencies: { "pino-pretty": "^13.0.0" } });
    const result = await build(dir);
    expect(result.runtimeDeps["pino-pretty"]).toBe("^13.0.0");
  });
});

describe("buildServerBundle meilisearch runtime dependency", () => {
  async function runtimeDepsOf(dir: string) {
    writeInstalled(dir, "framework", optionalMeilisearchPeer);
    const result = await build(dir);
    return { result, packageJsonDependencies: distDependencies(dir) };
  }

  test("an app that neither imports nor declares meilisearch does not install it", async () => {
    const { result, packageJsonDependencies } = await runtimeDepsOf(makeFixture());
    expect(result.runtimeDeps).not.toHaveProperty("meilisearch");
    expect(packageJsonDependencies).not.toHaveProperty("meilisearch");
  });

  test.each<[string, string]>([
    ["a static import", `import { MeiliSearch } from "meilisearch";\nconsole.log(MeiliSearch);\n`],
    ["a dynamic import", `const search = await import("meilisearch");\nconsole.log(search);\n`],
    ["a require call", `const search = require("meilisearch");\nconsole.log(search);\n`],
    [
      "a subpath import",
      `import { generateTenantToken } from "meilisearch/token";\nconsole.log(generateTenantToken);\n`,
    ],
  ])("does not install an undeclared meilisearch when the bundle has %s", async (_case, source) => {
    const dir = makeFixture();
    writeFile(dir, "bin/main.ts", source);
    const { result, packageJsonDependencies } = await runtimeDepsOf(dir);
    expect(result.runtimeDeps).not.toHaveProperty("meilisearch");
    expect(packageJsonDependencies).not.toHaveProperty("meilisearch");
  });

  test("does not install an undeclared meilisearch that only a shared chunk imports", async () => {
    const dir = makeFixture();
    writeFile(
      dir,
      "src/shared.ts",
      `import { MeiliSearch } from "meilisearch";\nexport function shared(): unknown { return MeiliSearch; }\n`,
    );
    const { result } = await runtimeDepsOf(dir);
    expect(result.chunks.length).toBeGreaterThanOrEqual(1);
    expect(result.runtimeDeps).not.toHaveProperty("meilisearch");
  });

  test.each<[string]>([["dependencies"], ["optionalDependencies"]])(
    "installs meilisearch when the app declares it in %s",
    async (field) => {
      const dir = makeFixture();
      writeAppPackage(dir, { name: "fixture-app", [field]: { meilisearch: "^0.58.0" } });
      const { result, packageJsonDependencies } = await runtimeDepsOf(dir);
      expect(result.runtimeDeps["meilisearch"]).toBe("^0.58.0");
      expect(packageJsonDependencies["meilisearch"]).toBe("^0.58.0");
    },
  );
});

describe("readExtraRuntimeExternals (package.json kumiko field)", () => {
  test("reads string list from kumiko.extraRuntimeExternals", () => {
    const dir = tempDir("extra-ext-");
    writeAppPackage(dir, {
      name: "app",
      kumiko: { extraRuntimeExternals: ["@napi-rs/canvas", "pdf-parse"] },
    });
    expect(readExtraRuntimeExternals(dir)).toEqual(["@napi-rs/canvas", "pdf-parse"]);
  });

  test.each<[string, object, string[]]>([
    ["a missing field", { name: "app" }, []],
    ["a non-array value", { name: "app", kumiko: { extraRuntimeExternals: "nope" } }, []],
    [
      "non-string and blank items",
      { name: "app", kumiko: { extraRuntimeExternals: ["ok", 1, "", "  "] } },
      ["ok"],
    ],
  ])("ignores %s", (_case, manifest, expected) => {
    const dir = tempDir("extra-ext-bad-");
    writeAppPackage(dir, manifest);
    expect(readExtraRuntimeExternals(dir)).toEqual(expected);
  });
});

describe("buildServerBundle + package.json extras", () => {
  test("extraRuntimeExternals from options land in runtimeDeps with app pin", async () => {
    const dir = makeFixture();
    writeAppPackage(dir, {
      name: "fixture-app",
      dependencies: { "@napi-rs/canvas": "0.1.65" },
      kumiko: { extraRuntimeExternals: ["@napi-rs/canvas"] },
    });
    const result = await build(dir, { extraRuntimeExternals: readExtraRuntimeExternals(dir) });
    expect(result.runtimeDeps["@napi-rs/canvas"]).toBe("0.1.65");
    expect(distDependencies(dir)["@napi-rs/canvas"]).toBe("0.1.65");
  });

  test("app package.json does not override framework runtime pins", async () => {
    const dir = makeFixture();
    writeInstalled(dir, "framework", { dependencies: { meilisearch: "^0.58.0" } });
    writeAppPackage(dir, {
      name: "fixture-app",
      dependencies: { meilisearch: "^0.1.0", "@napi-rs/canvas": "0.1.65" },
      kumiko: { extraRuntimeExternals: ["@napi-rs/canvas"] },
    });
    const result = await build(dir, { extraRuntimeExternals: readExtraRuntimeExternals(dir) });
    expect(result.runtimeDeps["meilisearch"]).toBe("^0.58.0");
    expect(result.runtimeDeps["@napi-rs/canvas"]).toBe("0.1.65");
  });
});

describe("buildServerBundle extraEntries", () => {
  test("emits <basename>.js per extra entry, sharing the framework chunk", async () => {
    const dir = makeFixture();
    writeSharedImporter(dir, "bin/remote-probe.ts", "probe");
    const result = await build(dir, { extraEntries: ["bin/remote-probe.ts"] });
    expect(entryFiles(result)).toEqual(["kumiko.js", "remote-probe.js", "server.js"]);
    expect(readFileSync(join(result.outDir, "remote-probe.js"), "utf8")).toContain("chunk-");
    const run = Bun.spawnSync(["bun", join(result.outDir, "remote-probe.js")]);
    expect(run.stdout.toString().trim()).toBe("probe 42");
  });

  test("a missing extra entry throws naming the path and leaves the previous output alone", async () => {
    const dir = makeFixture();
    writeFile(dir, "dist-server/previous.js", "// previous build\n");
    await expect(build(dir, { extraEntries: ["bin/not-there.ts"] })).rejects.toThrow(
      "bin/not-there.ts",
    );
    expect(existsSync(join(dir, "dist-server/previous.js"))).toBe(true);
  });

  test.each<[string, string]>([
    ["server.js (main.ts is renamed to it)", "tools/main.ts"],
    ["kumiko.js", "tools/kumiko.ts"],
    ["worker.js", "tools/worker.ts"],
    ["bootstrap.js", "tools/bootstrap.ts"],
  ])("an extra entry colliding with %s throws", async (_case, entry) => {
    const dir = makeFixture();
    writeSharedImporter(dir, entry, "dup");
    await expect(build(dir, { extraEntries: [entry] })).rejects.toThrow("built-in entry");
  });

  test("two extra entries with the same basename throw", async () => {
    const dir = makeFixture();
    writeSharedImporter(dir, "bin/a/probe.ts", "a");
    writeSharedImporter(dir, "bin/b/probe.ts", "b");
    await expect(
      build(dir, { extraEntries: ["bin/a/probe.ts", "bin/b/probe.ts"] }),
    ).rejects.toThrow("both emit probe.js");
  });
});

describe("parseKumikoBuildArgs", () => {
  test("collects repeatable --entry flags (both spellings) and the app dir", () => {
    expect(parseKumikoBuildArgs(["apps/shop", "--entry", "bin/a.ts", "--entry=bin/b.ts"])).toEqual({
      appDir: "apps/shop",
      extraEntries: ["bin/a.ts", "bin/b.ts"],
    });
    expect(parseKumikoBuildArgs([])).toEqual({ appDir: undefined, extraEntries: [] });
  });

  test("a flag before the app dir does not turn into the app dir", () => {
    expect(parseKumikoBuildArgs(["--entry", "bin/a.ts", "apps/shop"])).toEqual({
      appDir: "apps/shop",
      extraEntries: ["bin/a.ts"],
    });
  });

  test.each([[["--entry"]], [["--entry="]], [["--bogus"]], [["a", "b"]]])(
    "%j is rejected",
    (args) => {
      expect(() => parseKumikoBuildArgs(args)).toThrow("kumiko-build:");
    },
  );
});

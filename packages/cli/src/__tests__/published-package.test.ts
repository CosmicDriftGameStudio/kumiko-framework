// Proves the PUBLISHED tarball ships the `kumiko` bin with agent/project/
// consumer wired in — not just that the source files exist locally. Packs,
// unpacks and installs the package like npm would, then runs the real bin.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const PACKAGE_ROOT = resolve(import.meta.dir, "../..");

function declaresWorkspaces(dir: string): boolean {
  const manifestPath = join(dir, "package.json");
  if (!existsSync(manifestPath)) return false;
  const parsed: unknown = JSON.parse(readFileSync(manifestPath, "utf8"));
  return typeof parsed === "object" && parsed !== null && "workspaces" in parsed;
}

function outermostWorkspaceRoot(): string {
  let outermost = PACKAGE_ROOT;
  let dir = PACKAGE_ROOT;
  while (dirname(dir) !== dir) {
    dir = dirname(dir);
    if (declaresWorkspaces(dir)) outermost = dir;
  }
  return outermost;
}

function pathEntryExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

// Workspace hoisting installs @cosmicdrift/* into the parent workspace's
// node_modules, not this repo's, so a fixed `<repo>/node_modules` path is
// only right for a standalone clone. Walk up like node's resolver,
// but never past the outermost workspace root: a stray ~/node_modules must
// not be picked up as the install.
function installedPackageDir(name: string): string {
  const stopAt = outermostWorkspaceRoot();
  let dir = PACKAGE_ROOT;
  for (;;) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(candidate)) return candidate;
    if (pathEntryExists(candidate)) {
      throw new Error(`${candidate} is a broken symlink — run bun install`);
    }
    if (dir === stopAt) {
      throw new Error(`no node_modules up to ${stopAt} contains ${name} — run bun install`);
    }
    dir = dirname(dir);
  }
}

type PackedManifest = {
  readonly bin: Record<string, string>;
  readonly dependencies?: Record<string, string>;
  readonly peerDependencies?: Record<string, string>;
  readonly peerDependenciesMeta?: Record<string, { readonly optional?: boolean }>;
};

// Mirrors what a consumer install provides: declared dependencies plus the
// peers an app is expected to install itself.
function declaredCosmicdriftPackages(declared: PackedManifest): string[] {
  return [
    ...Object.keys(declared.dependencies ?? {}),
    ...Object.keys(declared.peerDependencies ?? {}),
  ].filter((name) => name.startsWith("@cosmicdrift/"));
}

let installRoot: string;
let tgzPath: string;
let installedPkgRoot: string;
let manifest: PackedManifest;
let KUMIKO_BIN: string;

beforeAll(() => {
  installRoot = mkdtempSync(join(tmpdir(), "kumiko-cli-published-"));

  const pack = Bun.spawnSync(["bun", "pm", "pack", "--destination", installRoot], {
    cwd: PACKAGE_ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (pack.exitCode !== 0) {
    throw new Error(`bun pm pack failed: ${pack.stderr.toString()}`);
  }

  const packed = readdirSync(installRoot).find((f) => f.endsWith(".tgz"));
  if (!packed) {
    throw new Error(`bun pm pack produced no .tgz in ${installRoot}`);
  }
  tgzPath = join(installRoot, packed);

  mkdirSync(join(installRoot, "node_modules", "@cosmicdrift"), { recursive: true });

  const extract = Bun.spawnSync(["tar", "-xzf", tgzPath, "-C", installRoot]);
  if (extract.exitCode !== 0) {
    throw new Error(`tar -xzf failed: ${extract.stderr.toString()}`);
  }

  installedPkgRoot = join(installRoot, "node_modules", "@cosmicdrift", "kumiko-cli");
  renameSync(join(installRoot, "package"), installedPkgRoot);

  manifest = JSON.parse(
    readFileSync(join(installedPkgRoot, "package.json"), "utf-8"),
  ) as PackedManifest;

  for (const name of declaredCosmicdriftPackages(manifest)) {
    symlinkSync(installedPackageDir(name), join(installRoot, "node_modules", name));
  }
  symlinkSync(installedPackageDir("zod"), join(installRoot, "node_modules", "zod"));
  symlinkSync(installedPackageDir("marked"), join(installRoot, "node_modules", "marked"));
  const binTarget = resolve(installedPkgRoot, manifest.bin["kumiko"] ?? "");
  chmodSync(binTarget, 0o755);

  mkdirSync(join(installRoot, "node_modules", ".bin"), { recursive: true });
  symlinkSync(binTarget, join(installRoot, "node_modules", ".bin", "kumiko"));
  KUMIKO_BIN = join(installRoot, "node_modules", ".bin", "kumiko");
});

afterAll(() => {
  rmSync(installRoot, { recursive: true, force: true });
});

function runKumiko(args: readonly string[], cwd: string): { code: number | null; out: string } {
  const p = Bun.spawnSync([KUMIKO_BIN, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode, out: `${p.stdout.toString()}${p.stderr.toString()}` };
}

describe("published @cosmicdrift/kumiko-cli tarball", () => {
  test("tarball declares the kumiko bin", () => {
    expect(manifest.bin["kumiko"]).toBeTruthy();
    const binTarget = resolve(installedPkgRoot, manifest.bin["kumiko"] ?? "");
    expect(() => readFileSync(binTarget, "utf-8")).not.toThrow();
  });

  test("framework, bundled-features and renderer ship as dependencies; sharp stays an optional peer", () => {
    for (const name of [
      "@cosmicdrift/kumiko-framework",
      "@cosmicdrift/kumiko-bundled-features",
      "@cosmicdrift/kumiko-renderer",
    ]) {
      expect(manifest.dependencies ?? {}).toHaveProperty([name]);
      expect(manifest.peerDependencies ?? {}).not.toHaveProperty([name]);
    }
    expect(manifest.peerDependenciesMeta?.["sharp"]?.optional).toBe(true);
  });

  test("the packed bin lists the app commands in --help", () => {
    const res = runKumiko(["--help"], installRoot);
    expect(res.code).toBe(0);
    expect(res.out).toContain("kumiko check");
    expect(res.out).toContain("kumiko agent");
    expect(res.out).toContain("kumiko project");
    expect(res.out).toContain("kumiko consumer");
    expect(res.out).toContain("kumiko handbuch");
  });

  test("kumiko check --help works from the packed install", () => {
    const res = runKumiko(["check", "--help"], installRoot);
    expect(res.code).toBe(0);
    expect(res.out).not.toContain("not found");
    expect(res.out).toContain("kumiko.json");
    expect(res.out).toContain("--explain");
  });

  test("kumiko agent --help works from the packed install", () => {
    const res = runKumiko(["agent", "--help"], installRoot);
    expect(res.code).toBe(0);
    expect(res.out).not.toContain("not found");
    expect(res.out).toContain("lint");
  });

  test("kumiko project --help works from the packed install", () => {
    const res = runKumiko(["project", "--help"], installRoot);
    expect(res.code).toBe(0);
    expect(res.out).not.toContain("not found");
    expect(res.out).toContain("rebuild");
  });

  test("kumiko consumer --help works from the packed install", () => {
    const res = runKumiko(["consumer", "--help"], installRoot);
    expect(res.code).toBe(0);
    expect(res.out).not.toContain("not found");
    expect(res.out).toContain("restart");
  });

  test("kumiko handbuch --help works from the packed install", () => {
    const res = runKumiko(["handbuch", "--help"], installRoot);
    expect(res.code).toBe(0);
    expect(res.out).not.toContain("not found");
    expect(res.out).toContain("--web-shots");
  });

  test("kumiko agent lint reports a doc gap from the packed install", () => {
    const appDir = join(installRoot, "app-with-gap");
    mkdirSync(appDir, { recursive: true });
    writeFileSync(
      join(appDir, "kumiko.config.ts"),
      `import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

const feature = defineFeature("published-cli-fixture", (r) => {
  r.queryHandler({
    name: "widget:publishedCliGapHandler",
    schema: z.object({ id: z.string() }),
    handler: async () => ({}),
    access: { roles: ["admin"] },
    agent: { expose: true },
  });
});

export default { features: [feature] };
`,
    );

    const res = runKumiko(["agent", "lint"], appDir);
    expect(res.code).toBe(1);
    expect(res.out).toContain("published-cli-gap-handler");
  });

  test("kumiko agent lint passes for a documented handler", () => {
    const appDir = join(installRoot, "app-with-clean-handler");
    mkdirSync(appDir, { recursive: true });
    writeFileSync(
      join(appDir, "kumiko.config.ts"),
      `import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

const feature = defineFeature("published-cli-fixture-clean", (r) => {
  r.queryHandler({
    name: "widget:publishedCliCleanHandler",
    schema: z.object({ id: z.string() }),
    handler: async () => ({}),
    access: { roles: ["admin"] },
    description: "Looks up a widget by id.",
  });
});

export default { features: [feature] };
`,
    );

    const res = runKumiko(["agent", "lint"], appDir);
    expect(res.code).toBe(0);
    expect(res.out).toContain("No AI-agent doc gaps found");
  });

  test("the tarball ships no test files", () => {
    const list = Bun.spawnSync(["tar", "-tzf", tgzPath]);
    const entries = list.stdout.toString().split("\n");
    expect(entries.some((e) => e.includes("__tests__"))).toBe(false);
  });

  test("every @cosmicdrift specifier the app commands import is a declared subpath export", () => {
    const sourceFiles = ["agent.ts", "check.ts", "project.ts", "consumer.ts"].map((f) =>
      join(PACKAGE_ROOT, "src", "commands", f),
    );
    const specifiers = new Set<string>();
    for (const file of sourceFiles) {
      const content = readFileSync(file, "utf-8");
      for (const match of content.matchAll(/["'](@cosmicdrift\/[^"']+)["']/g)) {
        specifiers.add(match[1] ?? "");
      }
    }
    expect(specifiers.size).toBeGreaterThanOrEqual(3);

    for (const specifier of specifiers) {
      const slashIndex = specifier.indexOf("/", specifier.indexOf("/") + 1);
      const hasSubpath = slashIndex >= 0;
      const packageName = hasSubpath ? specifier.slice(0, slashIndex) : specifier;
      const subpath = hasSubpath ? `.${specifier.slice(slashIndex)}` : ".";

      const pkgJsonPath = join(installedPackageDir(packageName), "package.json");
      const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf-8")) as {
        readonly exports: Record<string, unknown>;
      };
      expect(Object.keys(pkg.exports)).toContain(subpath);
    }
  });
});

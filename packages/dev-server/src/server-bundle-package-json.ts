// Which packages the server bundle leaves to `bun install` in the runtime
// container, and the dist-server/package.json that pins them.

import { existsSync, readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseJsonOrThrow, parseJsonSafe } from "@cosmicdrift/kumiko-framework/utils";
import { findInstalledPackageDir } from "@cosmicdrift/kumiko-server-runtime/resolve-installed-package";

type PackageDependencyFields = {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

// Packages that the bundle still references at runtime (`from "<pkg>"` after
// tree-shaking). Native bindings (argon2), worker-thread loaders (bullmq,
// ioredis), and dynamic require (temporal-polyfill) — anything that breaks under Bun
// bundling. (drizzle-kit/drizzle-orm are excluded: the migration path now uses the
// framework's runMigrationsFromDir, not drizzle-kit.)
export const RUNTIME_EXTERNALS = [
  "@node-rs/argon2",
  "sharp",
  "bullmq",
  "ioredis",
  "temporal-polyfill",
  "pino",
] as const;

// Must stay external (as BUILD_ONLY_EXTERNALS meilisearch crashed money-horse with
// "Cannot find package 'meilisearch'"), but apps that do not use them should not install
// them. postgres is no longer imported by the framework (Bun.SQL) and pino-pretty is only
// loaded for LOG_FORMAT=pretty; neither is in an app lock unless the app declares it, so
// listing them unconditionally forced a registry lookup on every build. pino-pretty is only
// named as a string transport target, which the import scan cannot see; scanning for the
// string would match every app because the logger is always bundled. So pino-pretty enters
// only through the app's own declaration. meilisearch too: server-runtime lazy-loads the
// framework's meilisearch adapter, so every bundle carries `from "meilisearch"` and the scan
// would install it for every app; offline customer builds then fail on the missing lock entry.
// An app without the declaration that configures search gets resolveSearchOption's error.
const DECLARATION_ONLY_EXTERNALS: ReadonlySet<string> = new Set(["meilisearch", "pino-pretty"]);
export const OPTIONAL_RUNTIME_EXTERNALS: readonly string[] = [
  ...DECLARATION_ONLY_EXTERNALS,
  "postgres",
];

export async function writeRuntimePackageJson(options: {
  readonly cwd: string;
  readonly repoRoot: string | undefined;
  readonly outDir: string;
  readonly emittedCode: readonly string[];
  readonly extraRuntimeExternals: readonly string[];
}): Promise<Record<string, string>> {
  const { cwd, repoRoot, emittedCode } = options;
  const declaredAppDependencies = readDeclaredAppDependencies(cwd);
  const neededOptionalExternals = OPTIONAL_RUNTIME_EXTERNALS.filter(
    (pkg) =>
      declaredAppDependencies.has(pkg) ||
      (!DECLARATION_ONLY_EXTERNALS.has(pkg) &&
        emittedCode.some((code) => importsBarePackage(code, pkg))),
  );
  const runtimeDeps = await resolveRuntimeDepsVersions(cwd, repoRoot, [
    ...RUNTIME_EXTERNALS,
    ...neededOptionalExternals,
    ...options.extraRuntimeExternals,
  ]);

  const runtimePkg = {
    name: derivePkgName(cwd),
    private: true,
    type: "module",
    scripts: { start: "bun run server.js" },
    dependencies: runtimeDeps,
  };
  await writeFile(join(options.outDir, "package.json"), `${JSON.stringify(runtimePkg, null, 2)}\n`);
  return runtimeDeps;
}

// Static, dynamic and CommonJS imports of an external survive bundling as a bare specifier
// (require becomes __require(...)).
function importsBarePackage(code: string, pkg: string): boolean {
  const escaped = pkg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\w*[rR]equire\\w*\\s*\\(\\s*)["'\`]${escaped}(?:/[^"'\`]*)?["'\`]`,
  ).test(code);
}

function readDeclaredAppDependencies(cwd: string): ReadonlySet<string> {
  const appPkg = join(cwd, "package.json");
  if (!existsSync(appPkg)) return new Set();
  const parsed = parseJsonSafe<PackageDependencyFields>(readFileSync(appPkg, "utf-8"), {});
  return new Set(Object.keys({ ...parsed.dependencies, ...parsed.optionalDependencies }));
}

const PIN_SOURCE_PACKAGES = [
  "@cosmicdrift/kumiko-framework",
  "@cosmicdrift/kumiko-bundled-features",
] as const;

async function resolveRuntimeDepsVersions(
  cwd: string,
  repoRoot: string | undefined,
  packages: readonly string[],
): Promise<Record<string, string>> {
  const installedPinSourceDirs = PIN_SOURCE_PACKAGES.map((name) => ({
    name,
    dir: findInstalledPackageDir(name, cwd),
  }));
  const pinSources = [
    ...(repoRoot
      ? [
          join(repoRoot, "packages/framework/package.json"),
          join(repoRoot, "packages/bundled-features/package.json"),
        ]
      : []),
    // node_modules applied last among framework sources so installed versions
    // win over the repo-root fallback. Bun hoists workspace deps to the monorepo root, so
    // they are looked up from the app upwards, not only in its own node_modules.
    ...installedPinSourceDirs.flatMap(({ dir }) =>
      dir === undefined ? [] : [join(dir, "package.json")],
    ),
  ];
  const allDeps: Record<string, string> = {};
  for (const path of pinSources) {
    if (!existsSync(path)) continue;
    const raw = await readFile(path, "utf-8");
    const parsed = parseJsonOrThrow<PackageDependencyFields>(raw, path);
    // Peers first: a real dependency of the same source overrides a peer range.
    Object.assign(
      allDeps,
      parsed.peerDependencies,
      parsed.dependencies,
      parsed.optionalDependencies,
    );
  }
  // App package.json fills gaps only — pins extraRuntimeExternals without
  // overriding framework-native pins the app may also list.
  const appPkg = join(cwd, "package.json");
  if (existsSync(appPkg)) {
    const raw = await readFile(appPkg, "utf-8");
    const parsed = parseJsonOrThrow<PackageDependencyFields>(raw, appPkg);
    const declared = { ...parsed.dependencies, ...parsed.optionalDependencies };
    for (const [name, ver] of Object.entries(declared)) {
      if (allDeps[name] === undefined) allDeps[name] = ver;
    }
  }
  const searched = `node_modules from ${cwd} upwards for ${PIN_SOURCE_PACKAGES.join(" and ")}${repoRoot ? `, ${repoRoot}/packages` : ""} and ${appPkg}`;
  const notInstalled = installedPinSourceDirs
    .filter(({ dir }) => dir === undefined)
    .map(({ name }) => name);
  return pickPinnedVersions(packages, allDeps, searched, notInstalled);
}

// A package no source knows is an error: a "*" range lets the lock resolve to a new major
// at image-build time (bullmq 6 instead of 5 broke prod).
function pickPinnedVersions(
  packages: readonly string[],
  allDeps: Readonly<Record<string, string>>,
  searched: string,
  notInstalled: readonly string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const pkg of packages) {
    const version = allDeps[pkg];
    if (version === undefined) missing.push(pkg);
    else out[pkg] = version;
  }
  if (missing.length > 0) {
    const notInstalledHint =
      notInstalled.length > 0 ? ` Not installed: ${notInstalled.join(", ")}.` : "";
    throw new Error(
      `No version pin for runtime dependencies: ${missing.join(", ")}. Searched ${searched}.${notInstalledHint} Install the pin sources (a hoisted parent node_modules counts) or declare the missing ones in the app's package.json.`,
    );
  }
  return out;
}

function derivePkgName(cwd: string): string {
  const pkgJson = join(cwd, "package.json");
  if (!existsSync(pkgJson)) return "kumiko-app-runtime";
  // existsSync/readFileSync race (deleted between the two calls) or a
  // permission error must fall back like a missing file, not crash the
  // build — read here too, not just the JSON.parse below.
  let raw: string;
  try {
    raw = readFileSync(pkgJson, "utf-8");
  } catch {
    return "kumiko-app-runtime";
  }
  const parsed = parseJsonSafe<{ name?: string }>(raw, {});
  return parsed.name ? `${parsed.name}-runtime` : "kumiko-app-runtime";
}

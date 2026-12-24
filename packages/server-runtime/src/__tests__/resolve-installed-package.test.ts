import { describe, expect, test } from "bun:test";
import { mkdirSync, symlinkSync } from "node:fs";
import {
  findInstalledPackageDir,
  packageNameOf,
  resolveInstalledSync,
} from "../resolve-installed-package.ts";
import { canResolveTailwindStylesheet, resolveTailwindCli } from "../resolve-tailwind-cli.ts";
import { tempDirForEachTest } from "./captured-io.ts";

const root = tempDirForEachTest();

function installPackage(name: string): string {
  root.write({ [`node_modules/${name}/package.json`]: "{}" });
  return root.path("node_modules", name);
}

describe("packageNameOf", () => {
  test("keeps scope and name, drops the subpath", () => {
    expect(packageNameOf("@scope/pkg/dist/file.css")).toBe("@scope/pkg");
    expect(packageNameOf("@scope/pkg")).toBe("@scope/pkg");
    expect(packageNameOf("pkg/sub/file.js")).toBe("pkg");
    expect(packageNameOf("pkg")).toBe("pkg");
  });
});

describe("findInstalledPackageDir", () => {
  test("finds scoped and unscoped packages in an ancestor node_modules", () => {
    const scoped = installPackage("@scope/pkg");
    const plain = installPackage("plain");
    const from = root.path("packages/app/src");
    mkdirSync(from, { recursive: true });
    expect(findInstalledPackageDir("@scope/pkg", from)).toBe(scoped);
    expect(findInstalledPackageDir("plain", from)).toBe(plain);
  });

  test("returns the real path of a symlinked entry", () => {
    const real = root.path("store/pkg-1.0.0");
    root.write({ "store/pkg-1.0.0/package.json": "{}" });
    mkdirSync(root.path("node_modules"));
    symlinkSync(real, root.path("node_modules/pkg"));
    expect(findInstalledPackageDir("pkg", root.path())).toBe(real);
  });

  test("no node_modules tree → undefined", () => {
    expect(findInstalledPackageDir("@scope/missing", root.path())).toBeUndefined();
  });
});

describe("resolveInstalledSync", () => {
  function countingResolver(result: string) {
    const calls: Array<{ id: string; from: string }> = [];
    return {
      calls,
      resolveSync: (id: string, from: string) => {
        calls.push({ id, from });
        return result;
      },
    };
  }

  test("does not call the resolver for a package that is not installed", () => {
    const bun = countingResolver("/bun-cache/pkg/index.js");
    expect(resolveInstalledSync("pkg/file.css", root.path(), bun)).toBeUndefined();
    expect(bun.calls).toEqual([]);
  });

  test("passes the resolver result through for an installed package", () => {
    installPackage("@scope/pkg");
    const bun = countingResolver("/resolved/by/bun.css");
    expect(resolveInstalledSync("@scope/pkg/file.css", root.path(), bun)).toBe(
      "/resolved/by/bun.css",
    );
    expect(bun.calls).toEqual([{ id: "@scope/pkg/file.css", from: root.path() }]);
  });

  test("resolver throw → undefined", () => {
    installPackage("pkg");
    const bun = {
      resolveSync: () => {
        throw new Error("no such export");
      },
    };
    expect(resolveInstalledSync("pkg", root.path(), bun)).toBeUndefined();
  });

  test("without a resolver → undefined", () => {
    installPackage("pkg");
    expect(resolveInstalledSync("pkg", root.path(), undefined)).toBeUndefined();
  });
});

// No Bun or an uninstalled package answers undefined/false instead of crashing the dev server or
// triggering a registry auto-install.
describe("resolveTailwindCli", () => {
  const bun = { resolveSync: () => "unused" };

  test("installed → absolute bin path under the real package dir", () => {
    const cli = installPackage("@tailwindcss/cli");
    expect(resolveTailwindCli({ bun, cwd: root.path("apps/web") })).toBe(`${cli}/dist/index.mjs`);
  });

  test("not installed → undefined", () => {
    expect(resolveTailwindCli({ bun, cwd: root.path() })).toBeUndefined();
  });

  test("without Bun → undefined (silent skip)", () => {
    installPackage("@tailwindcss/cli");
    expect(resolveTailwindCli({ bun: undefined, cwd: root.path() })).toBeUndefined();
  });
});

describe("canResolveTailwindStylesheet", () => {
  const bun = { resolveSync: () => "/bun-cache/tailwindcss@4/dist/lib.mjs" };

  test("tailwindcss installed in an ancestor node_modules → true", () => {
    installPackage("tailwindcss");
    const stylesheet = root.path("packages/app/src/styles.css");
    expect(canResolveTailwindStylesheet(stylesheet, { bun, cwd: root.path("packages/app") })).toBe(
      true,
    );
  });

  test("no node_modules tree → false even when the Bun resolver auto-installs tailwindcss", () => {
    const stylesheet = root.path("@cosmicdrift/kumiko-renderer/src/web/styles.css");
    expect(canResolveTailwindStylesheet(stylesheet, { bun, cwd: root.path() })).toBe(false);
  });

  test("without Bun → false", () => {
    installPackage("tailwindcss");
    const options = { bun: undefined, cwd: root.path() };
    expect(canResolveTailwindStylesheet(root.path("src/styles.css"), options)).toBe(false);
  });
});

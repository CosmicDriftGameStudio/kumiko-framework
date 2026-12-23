// writeServerLockfile runs the real `bun install --lockfile-only` for the server bundle.

import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { writeServerLockfile } from "../write-server-lockfile.ts";
import { devServers } from "./dev-server-stage.ts";

const REPO_LOCKFILE = readFileSync(resolve(import.meta.dir, "../../../../bun.lock"), "utf8");
const LOCKED_PACKAGE = "escape-string-regexp";

const jsonObject = z.record(z.string(), z.unknown());
const parseJsonc = (text: string) => jsonObject.parse(Bun.JSONC.parse(text));

function lockedVersionIn(lockfile: string): string | undefined {
  const entry = new RegExp(`"${LOCKED_PACKAGE}": \\["${LOCKED_PACKAGE}@([^"]+)"`);
  return entry.exec(lockfile)?.[1];
}

describe("writeServerLockfile", () => {
  const { folder } = devServers();
  const repoVersion = lockedVersionIn(REPO_LOCKFILE);
  const repoOverrides = parseJsonc(REPO_LOCKFILE)["overrides"];
  let appDir: string;
  let outDir: string;

  beforeEach(() => {
    appDir = folder();
    outDir = join(appDir, "dist-server");
    mkdirSync(outDir);
    // An open range: a fresh resolve picks the newest release, the seed pins the locked one.
    needPackage(LOCKED_PACKAGE, ">=2.0.0");
  });

  const needPackage = (name: string, range: string) =>
    writeFileSync(
      join(outDir, "package.json"),
      JSON.stringify({
        name: "server-lock-fixture-runtime",
        private: true,
        dependencies: { [name]: range },
      }),
    );
  const seedWith = (lockfile: string) => writeFileSync(join(appDir, "bun.lock"), lockfile);
  const written = (file: string) => readFileSync(join(outDir, file), "utf8");

  function expectFrozenInstallAccepts(): void {
    const { exitCode, stderr } = Bun.spawnSync(
      [process.execPath, "install", "--production", "--frozen-lockfile", "--lockfile-only"],
      { cwd: outDir, env: process.env, stdout: "pipe", stderr: "pipe" },
    );
    expect(exitCode, stderr.toString()).toBe(0);
  }

  test("seeds from the nearest app bun.lock and keeps its locked versions", async () => {
    expect(repoVersion).toBeDefined();
    seedWith(REPO_LOCKFILE);
    const cwd = join(appDir, "apps", "demo");
    mkdirSync(cwd, { recursive: true });

    expect(await writeServerLockfile({ cwd, outDir })).toEqual({
      mode: "seeded",
      seedLockfile: join(appDir, "bun.lock"),
      lockfile: join(outDir, "bun.lock"),
    });
    expect(lockedVersionIn(written("bun.lock"))).toBe(repoVersion);
    expectFrozenInstallAccepts();
  });

  test("needs no network when the seed lock carries every runtime dependency", async () => {
    expect(repoVersion).toBeDefined();
    expect(repoOverrides).toBeDefined();
    seedWith(REPO_LOCKFILE);
    const deadProxy = "http://127.0.0.1:9";
    const offline = {
      BUN_INSTALL_CACHE_DIR: folder(),
      HTTPS_PROXY: deadProxy,
      HTTP_PROXY: deadProxy,
      NO_PROXY: "",
      no_proxy: "",
    };
    await withEnv(offline, async () => {
      expect(await writeServerLockfile({ cwd: appDir, outDir })).toMatchObject({ mode: "seeded" });
      expectFrozenInstallAccepts();
    });
    expect(lockedVersionIn(written("bun.lock"))).toBe(repoVersion);
    expect(parseJsonc(written("package.json"))["overrides"]).toEqual(repoOverrides);
    expect(parseJsonc(written("bun.lock"))["overrides"]).toEqual(repoOverrides);
  });

  test("carries a scoped override from the seed lock into the server package", async () => {
    const overrides = {
      ...jsonObject.parse(repoOverrides ?? {}),
      [LOCKED_PACKAGE]: { "left-pad": "1.3.0" },
    };
    seedWith(JSON.stringify({ ...parseJsonc(REPO_LOCKFILE), overrides }));

    expect(await writeServerLockfile({ cwd: appDir, outDir })).toMatchObject({ mode: "seeded" });
    expect(parseJsonc(written("package.json"))["overrides"]).toEqual(overrides);
    expectFrozenInstallAccepts();
  });

  test("resolves fresh when no bun.lock exists above the app", async () => {
    expect(await writeServerLockfile({ cwd: appDir, outDir })).toEqual({
      mode: "resolved",
      lockfile: join(outDir, "bun.lock"),
    });
    // Proves the open range really moves without a seed, so the seeded case above pins something.
    expect(lockedVersionIn(written("bun.lock"))).not.toBe(repoVersion);
    expectFrozenInstallAccepts();
  });

  test("fails with the install error when a dependency does not exist", async () => {
    needPackage("kumiko-nonexistent-package-for-lockfile-test", "^1.0.0");
    await expect(writeServerLockfile({ cwd: appDir, outDir })).rejects.toThrow(
      /bun install --lockfile-only failed/,
    );
  });
});

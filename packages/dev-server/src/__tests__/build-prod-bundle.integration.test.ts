// buildProdBundle on a real folder, and the kumiko-build program with a real Bun.build.

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { buildProdBundle } from "@cosmicdrift/kumiko-server-runtime/build-prod-bundle";
import { devServers } from "./dev-server-stage.ts";

const KUMIKO_BUILD_BIN = resolve(import.meta.dir, "../../bin/kumiko-build.ts");

// The spawn is synchronous, so the test timeout only fires after the child exits: this one is
// what actually kills a hung build.
const BUILD_PROCESS_TIMEOUT_MS = 6_000;

const { folder } = devServers();

const page = (body: string) => `<!doctype html><html><body>${body}</body></html>`;
const scriptTag = (entry: string) => `<script type="module" src="/${entry}.js"></script>`;
const packageJson = (kumiko?: object) =>
  JSON.stringify({ name: "build-fixture", private: true, kumiko });

const dist = (app: string, path: string) => readFileSync(join(app, "dist", path), "utf8");
const manifestOf = (app: string): Record<string, string> => JSON.parse(dist(app, "manifest.json"));

describe("buildProdBundle without a client", () => {
  test("copies public/, renders index.html as template and removes the old dist/", async () => {
    const robots = "User-agent: *\nDisallow:\n";
    const app = folder({
      "public/favicon.txt": "fav-content",
      "public/robots.txt": robots,
      "public/index.html": `<html><head><title>Custom Title</title></head><body>Custom Body</body></html>`,
      "dist/old/stale.js": "old content",
    });

    expect((await buildProdBundle({ cwd: app })).manifest).toEqual({});

    expect(manifestOf(app)).toEqual({});
    expect(dist(app, "favicon.txt")).toBe("fav-content");
    expect(dist(app, "robots.txt")).toBe(robots);
    expect(dist(app, "index.html")).toContain("Custom Title");
    expect(dist(app, "index.html")).toContain("Custom Body");
    expect(existsSync(join(app, "dist/old/stale.js"))).toBe(false);
  });

  test("throws a clear message when neither public/ nor index.html nor client exists", async () => {
    await expect(buildProdBundle({ cwd: folder() })).rejects.toThrow(/nothing to build/);
  });
});

describe("kumiko-build", () => {
  function kumikoBuild(app: string) {
    const startedAt = performance.now();
    // The fixtures have no node_modules, and since Bun 1.4.4 a missed resolve auto-installs the
    // package from the registry; --no-install keeps the build on what is actually installed.
    const { status, stdout, stderr, error } = spawnSync(
      process.execPath,
      ["--no-install", KUMIKO_BUILD_BIN, app],
      { encoding: "utf8", timeout: BUILD_PROCESS_TIMEOUT_MS },
    );
    // Elapsed time and output show whether the build or the process start stalled.
    if (error !== undefined) {
      const elapsedMs = Math.round(performance.now() - startedAt);
      throw new Error(
        `kumiko-build did not finish after ${elapsedMs}ms (${error.message}); stdout: ${stdout} stderr: ${stderr}`,
        { cause: error },
      );
    }
    return { status, stderr };
  }

  test("client.ts becomes a hashed bundle that the page loads, twice the same", () => {
    // No src/styles.css and outside the monorepo: builds like `stylesheet: false`.
    const app = folder({
      "package.json": packageJson(),
      "src/client.ts": `const root = document.getElementById("root"); if (root) root.textContent = "hi";`,
      "public/index.html": page(`<div id="root"></div>${scriptTag("client")}`),
    });
    expect(kumikoBuild(app)).toMatchObject({ status: 0 });

    const manifest = manifestOf(app);
    const bundle = manifest["client.js"] ?? "";
    expect(bundle).toMatch(/^\/assets\/client-[a-z0-9]+\.js$/);
    expect(dist(app, "index.html")).toContain(`src="${bundle}"`);
    expect(dist(app, "index.html")).toContain('id="root"');
    // Minification mangles identifiers, so only the literal proves the user code is in.
    expect(dist(app, bundle)).toContain('"hi"');

    expect(kumikoBuild(app)).toMatchObject({ status: 0 });
    expect(manifestOf(app)).toEqual(manifest);
  });

  test("kumiko.clientEntries builds one bundle per entry", () => {
    const app = folder({
      "package.json": packageJson({
        clientEntries: [
          { name: "admin", sourceFile: "./src/client-admin.ts" },
          { name: "public", sourceFile: "./src/client-public.ts" },
        ],
      }),
      "src/client-admin.ts": `console.log("admin-bundle");`,
      "src/client-public.ts": `console.log("public-bundle");`,
      "public/admin.html": page(scriptTag("client-admin")),
      "public/index.html": page(scriptTag("client-public")),
    });
    expect(kumikoBuild(app)).toEqual({ status: 0, stderr: "" });

    const manifest = manifestOf(app);
    for (const name of ["admin", "public"]) {
      const bundle = manifest[`client-${name}.js`] ?? "";
      expect(bundle).toMatch(new RegExp(`^/assets/client-${name}-[a-z0-9]+\\.js$`));
      expect(dist(app, bundle)).toContain(`${name}-bundle`);
    }
  });

  const client = { "package.json": packageJson(), "src/client.ts": `console.log("hi");` };

  test.each<[string, Record<string, string>, string[]]>([
    ["client.ts without index.html", client, ["kein index.html gefunden", scriptTag("client")]],
    [
      "index.html without the /client.js tag",
      { ...client, "public/index.html": page("no script") },
      ["keinen Entry-Tag für /client.js", scriptTag("client")],
    ],
    [
      "clientEntry together with clientEntries",
      {
        "package.json": packageJson({
          clientEntry: "./src/main.ts",
          clientEntries: [{ name: "main", sourceFile: "./src/main.ts" }],
        }),
        "src/main.ts": `console.log("x");`,
      },
      ["mutually exclusive"],
    ],
  ])("%s exits with 1 and says why", (_case, files, messages) => {
    const { status, stderr } = kumikoBuild(folder(files));
    expect(status).toBe(1);
    for (const message of messages) expect(stderr).toContain(message);
  });

  test("client-admin.tsx is no entry unless kumiko.clientEntries declares it", () => {
    const app = folder({
      "package.json": packageJson(),
      "src/client-admin.tsx": `console.log("admin");`,
    });
    const { status, stderr } = kumikoBuild(app);
    expect(status).toBe(1);
    expect(stderr).toContain("Nichts zu bauen");
    expect(existsSync(join(app, "dist"))).toBe(false);
  });
});

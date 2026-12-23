// Integration tests for buildProdBundle — end-to-end path against the
// real filesystem.
//
// Two scenarios:
//
//   1. Vanilla pipeline (no client.tsx, only public/ + HTML template):
//      runs directly under Node-Vitest — no Bun.build or
//      subprocess handling. Verifies discovery + HTML rendering +
//      public copying + manifest format.
//
//   2. Full pipeline (client.tsx + Bun.build + hash + manifest):
//      requires Bun. Spawns kumiko-build as a subprocess via PATH.
//      Skipped when `bun` is unavailable — uncommon, but handled cleanly.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildProdBundle } from "@cosmicdrift/kumiko-server-runtime/build-prod-bundle";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const KUMIKO_BUILD_BIN = resolve(__dirname, "../../bin/kumiko-build.ts");

// Each of these tests spawns kumiko-build (real Bun.build + tailwind, ~1s). The
// spawn is synchronous, so the test timeout only fires after the child exits:
// BUILD_PROCESS_TIMEOUT_MS is what actually kills a hung build.
const BUILD_PROCESS_TIMEOUT_MS = 6_000;

function bunAvailable(): boolean {
  try {
    execFileSync("bun", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

let tmp = "";

function useTmpDir(prefix: string): void {
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), prefix));
  });
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });
}

async function put(relativePath: string, content: string): Promise<void> {
  await mkdir(dirname(join(tmp, relativePath)), { recursive: true });
  await writeFile(join(tmp, relativePath), content);
}

const dist = (relativePath: string) => readFile(join(tmp, "dist", relativePath), "utf8");

const readManifest = async () => JSON.parse(await dist("manifest.json")) as Record<string, string>;

const htmlWithScripts = (body: string) => `<!doctype html><html><body>${body}</body></html>`;
const scriptTag = (entry: string) => `<script type="module" src="/${entry}.js"></script>`;

describe("buildProdBundle (vanilla pipeline)", () => {
  useTmpDir("kumiko-build-it-");

  test("copies public/ verbatim to dist/", async () => {
    await put("public/favicon.txt", "fav-content");
    await put("public/robots.txt", "User-agent: *\nDisallow:\n");
    await put("public/index.html", htmlWithScripts("Hello"));

    const result = await buildProdBundle({ cwd: tmp });

    expect(result.manifest).toEqual({});
    expect(await dist("favicon.txt")).toBe("fav-content");
    expect(await dist("robots.txt")).toContain("User-agent");
  });

  test("renders public/index.html as a template (preserving content)", async () => {
    await put(
      "public/index.html",
      `<!doctype html><html><head><title>Custom Title</title></head><body>Custom Body</body></html>`,
    );

    await buildProdBundle({ cwd: tmp });

    const html = await dist("index.html");
    expect(html).toContain("Custom Title");
    expect(html).toContain("Custom Body");
  });

  test("writes manifest.json even when empty", async () => {
    await put("public/index.html", `<html></html>`);

    await buildProdBundle({ cwd: tmp });

    expect(await readManifest()).toEqual({});
  });

  test("public/index.html does NOT land as a raw file in dist/ (it is treated as a template)", async () => {
    await put("public/index.html", htmlWithScripts("SOURCE"));
    await put("public/other.txt", "ABC");

    await buildProdBundle({ cwd: tmp });

    expect(existsSync(join(tmp, "dist/index.html"))).toBe(true);
    expect(existsSync(join(tmp, "dist/other.txt"))).toBe(true);
    // No duplicate path where public/index.html and dist/index.html overwrite each other.
    expect(await dist("index.html")).toContain("SOURCE");
  });

  test("clean wipe: removes existing dist/ junk", async () => {
    await put("public/index.html", `<html></html>`);
    await put("dist/old/stale.js", "old content");

    await buildProdBundle({ cwd: tmp });

    expect(existsSync(join(tmp, "dist/old/stale.js"))).toBe(false);
  });

  test("throws a clear message when neither public/ nor index.html nor client exists", async () => {
    await expect(buildProdBundle({ cwd: tmp })).rejects.toThrow(/nothing to build/);
  });
});

// Full pipeline (Bun.build + Tailwind) against the actual CLI binary through a subprocess.
describe.skipIf(!bunAvailable())("kumiko-build CLI (full pipeline with bun)", () => {
  useTmpDir("kumiko-build-cli-");

  const putPackage = (name: string, kumiko?: object) =>
    put("package.json", JSON.stringify({ name, private: true, kumiko }));

  test("client.ts → hashed bundle, manifest, HTML with injected script tag", async () => {
    // A client without external deps leaves Bun.build nothing to resolve.
    await put(
      "src/client.ts",
      `const root = document.getElementById("root"); if (root) root.textContent = "hi";`,
    );
    await put(
      "public/index.html",
      `<!doctype html><html><head></head><body><div id="root"></div>${scriptTag("client")}</body></html>`,
    );
    // Acts like stylesheet:false: no src/styles.css and outside the monorepo,
    // so the renderer/web fallback fails and resolves to undefined.
    await putPackage("build-it-fixture");

    buildOrThrow(tmp);

    const manifest = await readManifest();
    expect(manifest["client.js"]).toMatch(/^\/assets\/client-[a-z0-9]+\.js$/);

    const html = await dist("index.html");
    expect(html).toContain(`src="${manifest["client.js"]}"`);
    expect(html).toContain('id="root"');

    expect(existsSync(join(tmp, "dist", manifest["client.js"] ?? ""))).toBe(true);
    // Minification mangles identifiers, so only the "hi" literal proves the user code is in.
    expect(await dist(manifest["client.js"] ?? "")).toContain('"hi"');
  });

  test.each<[string, string | undefined, string]>([
    ["client.ts without index.html", undefined, "kein index.html gefunden"],
    [
      "index.html without /client.js placeholder",
      htmlWithScripts("no script"),
      "keinen Entry-Tag für /client.js",
    ],
  ])("%s → clear error with template suggestion", async (_case, indexHtml, message) => {
    await put("src/client.ts", `console.log("hi");`);
    if (indexHtml !== undefined) await put("public/index.html", indexHtml);
    await putPackage("no-html");

    const { status, stderr } = runKumikoBuild(tmp);

    expect(status).not.toBe(0);
    expect(stderr).toContain(message);
    expect(stderr).toContain(scriptTag("client"));
  });

  // A killed child (ETIMEDOUT) used to surface as a bare spawn error; naming the elapsed time and the child's output shows whether the build or the process start stalled.
  function runKumikoBuild(cwd: string): { status: number | null; stdout: string; stderr: string } {
    const startedAt = performance.now();
    // The fixtures have no node_modules, and since Bun 1.4.4 a missed resolve auto-installs the
    // package from the registry; --no-install keeps the build on what is actually installed.
    const result = spawnSync("bun", ["--no-install", KUMIKO_BUILD_BIN, cwd], {
      encoding: "utf8",
      timeout: BUILD_PROCESS_TIMEOUT_MS,
    });
    if (result.error !== undefined) {
      const elapsedMs = Math.round(performance.now() - startedAt);
      throw new Error(
        `kumiko-build did not finish after ${elapsedMs}ms (${result.error.message}); stdout: ${result.stdout} stderr: ${result.stderr}`,
        { cause: result.error },
      );
    }
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  }

  function buildOrThrow(cwd: string): void {
    const result = runKumikoBuild(cwd);
    if (result.status !== 0) {
      throw new Error(`kumiko-build exited ${result.status}: ${result.stderr}`);
    }
  }

  test("src/client-admin.tsx without a kumiko.clientEntries declaration is no entry: nothing to build", async () => {
    await put("src/client-admin.tsx", `console.log("admin");`);
    await putPackage("legacy-entry");

    const result = runKumikoBuild(tmp);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Nichts zu bauen");
    expect(existsSync(join(tmp, "dist"))).toBe(false);
  });

  test("clientEntry and clientEntries together → exit 1 through the shared error path", async () => {
    await put("src/main.ts", `console.log("x");`);
    await putPackage("both-declared", {
      clientEntry: "./src/main.ts",
      clientEntries: [{ name: "main", sourceFile: "./src/main.ts" }],
    });

    const result = runKumikoBuild(tmp);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("mutually exclusive");
  });

  test("a valid kumiko.clientEntries declaration builds both bundles", async () => {
    await put("src/client-admin.ts", `console.log("admin-bundle");`);
    await put("src/client-public.ts", `console.log("public-bundle");`);
    await put("public/admin.html", htmlWithScripts(scriptTag("client-admin")));
    await put("public/index.html", htmlWithScripts(scriptTag("client-public")));
    await putPackage("multi-entry", {
      clientEntries: [
        { name: "admin", sourceFile: "./src/client-admin.ts" },
        { name: "public", sourceFile: "./src/client-public.ts" },
      ],
    });

    const result = runKumikoBuild(tmp);

    expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: "" });
    const manifest = await readManifest();
    expect(manifest["client-admin.js"]).toMatch(/^\/assets\/client-admin-[a-z0-9]+\.js$/);
    expect(manifest["client-public.js"]).toMatch(/^\/assets\/client-public-[a-z0-9]+\.js$/);
    expect(await dist(manifest["client-admin.js"] ?? "")).toContain("admin-bundle");
    expect(await dist(manifest["client-public.js"] ?? "")).toContain("public-bundle");
  });

  test("Rebuild with unchanged source produces identical hash (reproducibility)", async () => {
    await put("src/client.ts", `console.log("stable");`);
    await put("public/index.html", htmlWithScripts(scriptTag("client")));
    await putPackage("hash-stability");

    buildOrThrow(tmp);
    const manifest1 = await readManifest();
    buildOrThrow(tmp);
    const manifest2 = await readManifest();

    expect(manifest2["client.js"]).toBe(manifest1["client.js"]);
  });
});

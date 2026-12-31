// In-process buildProdBundle — covers Bun.build + HTML render + build-info
// in the same process (CLI subprocess tests do not contribute to lcov).

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import {
  assertRendererWebShellPresent,
  buildProdBundle,
  DEFAULT_HTML,
} from "../build-prod-bundle.ts";
import { ZOD_JITLESS_BANNER } from "../security-headers.ts";
import { type TempDir, tempDirForEachTest } from "./captured-io.ts";

const REPO_ROOT = resolve(import.meta.dir, "../../../..");
const hiClient = `const root = document.getElementById("root"); if (root) root.textContent = "hi";`;

function htmlPage(body: string, head = ""): string {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

function scriptTag(src: string): string {
  return `<script type="module" src="/${src}"></script>`;
}

const rootAndEntry = `<div id="root"></div>${scriptTag("client.js")}`;
const styledPage = htmlPage(rootAndEntry, `<link rel="stylesheet" href="/styles.css" />`);
const minimalApp = { "src/client.ts": hiClient, "public/index.html": htmlPage(rootAndEntry) };

const read = (path: string): string => readFileSync(path, "utf8");

function writeApp(dir: TempDir, files: Record<string, string>): void {
  dir.write({ ...files, "package.json": `{"name":"inproc-fixture","private":true}` });
}

describe("buildProdBundle in-process (Bun.build)", () => {
  const app = tempDirForEachTest();

  test("client.ts → hashed bundle, manifest, build-info, injected script", async () => {
    writeApp(app, minimalApp);

    const result = await buildProdBundle({ cwd: app.path(), stylesheet: false });

    expect(result.manifest["client.js"]).toMatch(/^\/assets\/client-[a-z0-9]+\.js$/);
    expect(result.buildInfo?.id).toMatch(/^[0-9a-f]{12}$/);
    expect(existsSync(app.path("dist/build-info.json"))).toBe(true);

    const html = read(app.path("dist/index.html"));
    expect(html).toContain(`src="${result.manifest["client.js"]}"`);
    expect(html).toContain(`<meta name="kumiko-build" content="${result.buildInfo?.id}"`);
    // Strict CSP (script-src 'self') blocks inline scripts: every script tag must carry src.
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);

    const assetPath = app.path("dist", result.manifest["client.js"] ?? "");
    expect(existsSync(assetPath)).toBe(true);
    const asset = read(assetPath);
    expect(asset).toContain('"hi"');
    // zod reads its config on first schema build: the flag must run before any bundled code.
    expect(asset.startsWith(ZOD_JITLESS_BANNER)).toBe(true);
  });

  test("a bundle gets a .br sibling that decompresses to the original bytes", async () => {
    const bigClient = `document.title = ${JSON.stringify("kumiko ".repeat(400))};`;
    writeApp(app, { ...minimalApp, "src/client.ts": bigClient });

    const result = await buildProdBundle({ cwd: app.path(), stylesheet: false });

    const assetPath = app.path("dist", result.manifest["client.js"] ?? "");
    const compressed = readFileSync(`${assetPath}.br`);
    expect(brotliDecompressSync(compressed)).toEqual(readFileSync(assetPath));
  });

  test("missing index.html → error with template snippet", async () => {
    writeApp(app, { "src/client.ts": `console.log("hi");` });

    await expect(buildProdBundle({ cwd: app.path(), stylesheet: false })).rejects.toThrow(
      /no index\.html found/,
    );
  });

  test.each<[string, Record<string, string>, RegExp]>([
    [
      "index.html without /client.js placeholder → error with snippet",
      { "public/index.html": htmlPage("no script") },
      /no entry tag for \/client\.js/,
    ],
    // Bun may throw "Bundle failed" before returning `{ success: false }`.
    [
      "syntax-broken client → Bun.build rejects",
      { "src/client.ts": `const x = {{{` },
      /Bundle failed|Bun\.build failed/,
    ],
  ])("%s", async (_name, overrides, error) => {
    writeApp(app, { ...minimalApp, ...overrides });

    await expect(buildProdBundle({ cwd: app.path(), stylesheet: false })).rejects.toThrow(error);
  });

  test("multi-entry client-admin + client-public via kumiko.clientEntries → two hashed bundles", async () => {
    writeApp(app, {
      "src/client-admin.ts": `console.log("admin");`,
      "src/client-public.ts": `console.log("public");`,
      "public/index.html": htmlPage(scriptTag("client-public.js")),
      "admin.html": htmlPage(scriptTag("client-admin.js")),
    });

    const result = await buildProdBundle({
      cwd: app.path(),
      stylesheet: false,
      clientEntries: [
        { name: "admin", sourceFile: "./src/client-admin.ts" },
        { name: "public", sourceFile: "./src/client-public.ts" },
      ],
    });

    expect(result.manifest["client-admin.js"]).toMatch(/^\/assets\/client-admin-/);
    expect(result.manifest["client-public.js"]).toMatch(/^\/assets\/client-public-/);
    expect(existsSync(app.path("dist/admin.html"))).toBe(true);
    expect(existsSync(app.path("dist/index.html"))).toBe(true);
  });

  test("undeclared helper next to declared entries produces no bundle for it", async () => {
    writeApp(app, {
      "src/client-public.ts": `console.log("public");`,
      "src/client-helper.ts": `export const helper = "unused";`,
      "public/index.html": htmlPage(scriptTag("client-public.js")),
    });

    const result = await buildProdBundle({
      cwd: app.path(),
      stylesheet: false,
      clientEntries: [{ name: "public", sourceFile: "./src/client-public.ts" }],
    });

    expect(Object.keys(result.manifest)).toEqual(["client-public.js"]);
    const assetFiles = readdirSync(app.path("dist/assets"));
    expect(assetFiles.some((f) => f.startsWith("client-helper-"))).toBe(false);
  });
});

// @tailwindcss/cli and its tailwindcss peer only resolve from inside the repo.
describe("buildProdBundle in-process with a stylesheet", () => {
  const app = tempDirForEachTest(join(REPO_ROOT, ".inproc-styles-"));

  test("stylesheet override src/styles.css → hashed styles.css in manifest", async () => {
    writeApp(app, {
      "src/client.ts": hiClient,
      "src/styles.css": "body { margin: 0; }\n",
      "public/index.html": styledPage,
    });

    const result = await buildProdBundle({ cwd: app.path(), stylesheet: "src/styles.css" });

    expect(result.manifest["styles.css"]).toMatch(/^\/assets\/styles-[a-z0-9]+\.css$/);
    const cssPath = app.path("dist", result.manifest["styles.css"] ?? "");
    expect(existsSync(cssPath)).toBe(true);
    expect(read(cssPath)).toMatch(/margin:\s*0/);

    const html = read(app.path("dist/index.html"));
    expect(html).toContain(`href="${result.manifest["styles.css"]}"`);
    expect(html).not.toContain('href="/styles.css"');
  });

  test("renderer-web stylesheet → woff2 files land where the CSS points, no external font URL", async () => {
    writeApp(app, {
      "src/client.ts": hiClient,
      "src/styles.css": `@import "@cosmicdrift/kumiko-renderer/web/styles.css";\n`,
      "public/index.html": styledPage,
    });

    const result = await buildProdBundle({ cwd: app.path(), stylesheet: "src/styles.css" });

    const css = read(app.path("dist", result.manifest["styles.css"] ?? ""));
    const referenced = [
      ...css.matchAll(/url\("?(\/assets\/kumiko\/fonts\/[a-z0-9-]+\.woff2)"?\)/g),
    ].map((m) => m[1] ?? "");
    expect(referenced.length).toBeGreaterThanOrEqual(10);
    const magicNumbers = referenced.map((url) =>
      readFileSync(app.path("dist", url)).subarray(0, 4).toString("latin1"),
    );
    expect(new Set(magicNumbers)).toEqual(new Set(["wOF2"]));
    expect(css).not.toMatch(/url\(\s*["']?(https?:)?\/\//);
    expect(css).not.toContain("data:font");
  });

  test("missing stylesheet override → tailwind rejects", async () => {
    writeApp(app, {
      "src/client.ts": `console.log("hi");`,
      "public/index.html": htmlPage(rootAndEntry),
    });

    await expect(
      buildProdBundle({ cwd: app.path(), stylesheet: "src/missing-theme.css" }),
    ).rejects.toThrow(/tailwind|Bundle failed|tailwindcss/i);
  });
});

// Without the sentinel class in the packaged fallback stylesheet, production renders unstyled.
describe("assertRendererWebShellPresent", () => {
  const fallback = {
    path: "/app/node_modules/renderer-web/src/styles.css",
    isRendererWebFallback: true,
  };
  const appOwned = { path: "/app/src/styles.css", isRendererWebFallback: false };

  test("fallback without the shell sentinel class → throws and points to src/styles.css", () => {
    const check = () => assertRendererWebShellPresent(".some-other{display:flex}", fallback);
    expect(check).toThrow(/min-h-screen/);
    expect(check).toThrow(/src\/styles\.css/);
  });

  test.each([
    ["fallback with the sentinel class", ".min-h-screen{min-height:100vh}", fallback],
    ["app-owned styles.css without it", "", appOwned],
  ])("%s passes", (_name, css, stylesheet) => {
    expect(() => assertRendererWebShellPresent(css, stylesheet)).not.toThrow();
  });
});

// Without interactive-widget=resizes-content a mobile keyboard overlays position:fixed bottom bars
// (wizard Next button) instead of lifting them.
test("DEFAULT_HTML viewport meta keeps fixed bars above the mobile keyboard", () => {
  expect(DEFAULT_HTML).toContain(
    '<meta name="viewport" content="width=device-width,initial-scale=1,interactive-widget=resizes-content" />',
  );
});

// In-process buildProdBundle — covers Bun.build + HTML render + build-info
// in the same process (CLI subprocess tests do not contribute to lcov).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { buildProdBundle } from "../build-prod-bundle.ts";
import { ZOD_JITLESS_BANNER } from "../security-headers.ts";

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

async function writeApp(cwd: string, name: string, files: Record<string, string>) {
  const all = { ...files, "package.json": `{"name":"${name}","private":true}` };
  for (const [path, content] of Object.entries(all)) {
    await mkdir(dirname(join(cwd, path)), { recursive: true });
    await writeFile(join(cwd, path), content);
  }
}

describe("buildProdBundle in-process (Bun.build)", () => {
  let tmp = "";
  const repoDirs: string[] = [];

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), "kumiko-build-inproc-"));
  });

  afterEach(async () => {
    for (const dir of [tmp, ...repoDirs.splice(0)]) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  // Temp under REPO_ROOT so @tailwindcss/cli + tailwindcss peer resolve
  // (same constraint as renderer-web-css-relocation.integration.test.ts).
  async function writeRepoApp(name: string, files: Record<string, string>) {
    const dir = await mkdtemp(join(REPO_ROOT, `.${name}-`));
    repoDirs.push(dir);
    const cwd = join(dir, "app");
    await writeApp(cwd, name, files);
    return cwd;
  }

  test("client.ts → hashed bundle, manifest, build-info, injected script", async () => {
    await writeApp(tmp, "inproc-fixture", minimalApp);

    const result = await buildProdBundle({ cwd: tmp, stylesheet: false });

    expect(result.manifest["client.js"]).toMatch(/^\/assets\/client-[a-z0-9]+\.js$/);
    expect(result.buildInfo?.id).toMatch(/^[0-9a-f]{12}$/);
    expect(existsSync(join(tmp, "dist/build-info.json"))).toBe(true);

    const html = await readFile(join(tmp, "dist/index.html"), "utf8");
    expect(html).toContain(`src="${result.manifest["client.js"]}"`);
    expect(html).toContain(`<meta name="kumiko-build" content="${result.buildInfo?.id}"`);
    // Strict CSP (script-src 'self') blocks inline scripts: every script tag must carry src.
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);

    const assetPath = join(tmp, "dist", result.manifest["client.js"] ?? "");
    expect(existsSync(assetPath)).toBe(true);
    const asset = await readFile(assetPath, "utf8");
    expect(asset).toContain('"hi"');
    // zod reads its config on first schema build: the flag must run before any bundled code.
    expect(asset.startsWith(ZOD_JITLESS_BANNER)).toBe(true);
  });

  test("missing index.html → error with template snippet", async () => {
    await writeApp(tmp, "no-html", { "src/client.ts": `console.log("hi");` });

    await expect(buildProdBundle({ cwd: tmp, stylesheet: false })).rejects.toThrow(
      /kein index\.html gefunden/,
    );
  });

  test.each<[string, Record<string, string>, RegExp]>([
    [
      "index.html without /client.js placeholder → error with snippet",
      { "public/index.html": htmlPage("no script") },
      /keinen Entry-Tag für \/client\.js/,
    ],
    // Bun may throw "Bundle failed" before returning `{ success: false }`.
    [
      "syntax-broken client → Bun.build rejects",
      { "src/client.ts": `const x = {{{` },
      /Bundle failed|Bun\.build failed/,
    ],
  ])("%s", async (_name, overrides, error) => {
    await writeApp(tmp, "inproc-fixture", { ...minimalApp, ...overrides });

    await expect(buildProdBundle({ cwd: tmp, stylesheet: false })).rejects.toThrow(error);
  });

  test("stylesheet override src/styles.css → hashed styles.css in manifest", async () => {
    const cwd = await writeRepoApp("inproc-styles", {
      "src/client.ts": hiClient,
      "src/styles.css": "body { margin: 0; }\n",
      "public/index.html": styledPage,
    });

    const result = await buildProdBundle({ cwd, stylesheet: "src/styles.css" });

    expect(result.manifest["styles.css"]).toMatch(/^\/assets\/styles-[a-z0-9]+\.css$/);
    const cssPath = join(cwd, "dist", result.manifest["styles.css"] ?? "");
    expect(existsSync(cssPath)).toBe(true);
    expect(await readFile(cssPath, "utf8")).toMatch(/margin:\s*0/);

    const html = await readFile(join(cwd, "dist/index.html"), "utf8");
    expect(html).toContain(`href="${result.manifest["styles.css"]}"`);
    expect(html).not.toContain('href="/styles.css"');
  });

  test("renderer-web stylesheet → woff2 files land where the CSS points, no external font URL", async () => {
    const cwd = await writeRepoApp("inproc-fonts", {
      "src/client.ts": hiClient,
      "src/styles.css": `@import "@cosmicdrift/kumiko-renderer/web/styles.css";\n`,
      "public/index.html": styledPage,
    });

    const result = await buildProdBundle({ cwd, stylesheet: "src/styles.css" });

    const css = await readFile(join(cwd, "dist", result.manifest["styles.css"] ?? ""), "utf8");
    const referenced = [
      ...css.matchAll(/url\("?(\/assets\/kumiko\/fonts\/[a-z0-9-]+\.woff2)"?\)/g),
    ].map((m) => m[1] ?? "");
    expect(referenced.length).toBeGreaterThanOrEqual(10);
    for (const url of referenced) {
      const file = join(cwd, "dist", url);
      expect(existsSync(file)).toBe(true);
      // woff2 magic number
      expect((await readFile(file)).subarray(0, 4).toString("latin1")).toBe("wOF2");
    }
    expect(css).not.toMatch(/url\(\s*["']?(https?:)?\/\//);
    expect(css).not.toContain("data:font");
  });

  test("missing stylesheet override → tailwind rejects", async () => {
    const cwd = await writeRepoApp("inproc-styles-miss", {
      "src/client.ts": `console.log("hi");`,
      "public/index.html": htmlPage(rootAndEntry),
    });

    await expect(buildProdBundle({ cwd, stylesheet: "src/missing-theme.css" })).rejects.toThrow(
      /tailwind|Bundle failed|tailwindcss/i,
    );
  });

  test("multi-entry client-admin + client-public via kumiko.clientEntries → two hashed bundles", async () => {
    await writeApp(tmp, "multi-inproc", {
      "src/client-admin.ts": `console.log("admin");`,
      "src/client-public.ts": `console.log("public");`,
      "public/index.html": htmlPage(scriptTag("client-public.js")),
      "admin.html": htmlPage(scriptTag("client-admin.js")),
    });

    const result = await buildProdBundle({
      cwd: tmp,
      stylesheet: false,
      clientEntries: [
        { name: "admin", sourceFile: "./src/client-admin.ts" },
        { name: "public", sourceFile: "./src/client-public.ts" },
      ],
    });

    expect(result.manifest["client-admin.js"]).toMatch(/^\/assets\/client-admin-/);
    expect(result.manifest["client-public.js"]).toMatch(/^\/assets\/client-public-/);
    expect(existsSync(join(tmp, "dist/admin.html"))).toBe(true);
    expect(existsSync(join(tmp, "dist/index.html"))).toBe(true);
  });

  test("undeclared helper next to declared entries produces no bundle for it", async () => {
    await writeApp(tmp, "undeclared-helper", {
      "src/client-public.ts": `console.log("public");`,
      "src/client-helper.ts": `export const helper = "unused";`,
      "public/index.html": htmlPage(scriptTag("client-public.js")),
    });

    const result = await buildProdBundle({
      cwd: tmp,
      stylesheet: false,
      clientEntries: [{ name: "public", sourceFile: "./src/client-public.ts" }],
    });

    expect(Object.keys(result.manifest)).toEqual(["client-public.js"]);
    const assetFiles = readdirSync(join(tmp, "dist/assets"));
    expect(assetFiles.some((f) => f.startsWith("client-helper-"))).toBe(false);
  });
});

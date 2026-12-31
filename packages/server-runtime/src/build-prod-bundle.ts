// buildProdBundle — Production build for Kumiko apps. A generic build step
// with no app-specific knowledge: convention discovery reads the app structure;
// Bun.build + Tailwind + public-folder copying produce a deployable dist/.
//
// Client entries (explicit, no filename inference):
//
//   package.json "kumiko.clientEntries": [{ name, sourceFile, htmlPath? }]
//                                     →  one Bun.build bundle per declared entry
//   package.json "kumiko.clientEntry": "./src/…"
//                                     →  single bundle, name "client"
//   (neither declared)               →  convention: src/client.tsx | src/client.ts
//
// Convention for everything else (all optional, missing → skipped):
//
//   src/styles.css                   →  Tailwind one-shot
//                                       (or fallback to @cosmicdrift/kumiko-renderer/web/styles.css
//                                        when only clientEntry exists and no custom CSS)
//   public/                          →  rsync 1:1 (no hash — URLs are user-facing)
//   public/index.html | index.html   →  template with placeholder tags replaced:
//                                         <script type="module" src="/client.js"> → /assets/client-<hash>.js
//                                         <link href="/styles.css"> → /assets/styles-<hash>.css
//   (no HTML, vanilla)               →  default HTML without asset tags
//
// Failure mode: if client.tsx or Tailwind produced output but the HTML has no
// matching placeholder, the build throws with the exact snippet to copy in.
// No silent injection — the HTML should behave as it does in the dev server.
//
// Output:
//
//   dist/
//     index.html              ← tags with hashed URLs
//     assets/
//       client-<hash>.js      ← entry
//       <chunk>-<hash>.js     ← split chunks
//       styles-<hash>.css     ← Tailwind output
//       <asset>-<hash>.<ext>  ← imported file-loader assets
//       <file>.br             ← Brotli sibling of each compressible file
//     kumiko-bundled-assets/  ← package.json "kumiko.assets", never served over HTTP
//     manifest.json           ← logical → hashed-URL mapping
//     csp-hashes.json         ← sha256 of every inline <script> in the HTML above
//     <public/* 1:1>          ← favicon.ico, robots.txt, og-image.png, …
//
// Cache headers (set by runProdApp, not here):
//
//   /assets/*               →  public, max-age=31536000, immutable
//   /index.html, /sw.js     →  no-cache, must-revalidate
//   /manifest.json          →  no-cache
//   everything else (public/) → default (auto-cache)

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { brotliCompress, constants as zlibConstants } from "node:zlib";
import { isPlainObject, parseJsonOrThrow } from "@cosmicdrift/kumiko-framework/utils";
import { escapeHtmlAttr } from "@cosmicdrift/kumiko-renderer/headless";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import {
  BUNDLED_ASSETS_DIST_DIR,
  type BundledAssetDeclaration,
  readBundledAssetDeclarations,
  resolveBundledAssetSource,
} from "./bundled-assets.ts";
import { CSP_HASHES_FILE, type CspHashesFile, inlineScriptHashes } from "./csp-hashes.ts";
import {
  RENDERER_WEB_FONT_FILE_PATTERN,
  RENDERER_WEB_FONTS_DIST_DIR,
  resolveRendererWebFontsDir,
} from "./renderer-web-fonts.ts";
import { type BunResolver, resolveInstalledSync } from "./resolve-installed-package.ts";
import { canResolveTailwindStylesheet, resolveTailwindCli } from "./resolve-tailwind-cli.ts";
import { ZOD_JITLESS_BANNER } from "./security-headers.ts";

// Bun runtime check as a module-level constant: every build step (Tailwind via
// Bun.spawn, client bundling via Bun.build, and stylesheet resolution via
// Bun.resolveSync) is Bun-only. Per-function inline checks could diverge; one
// constant keeps the checks consistent.
const hasBun = typeof Bun !== "undefined";

export type BuildProdBundleOptions = {
  /** App-Root. Default: process.cwd(). */
  readonly cwd?: string;
  /** Output-Folder relativ zu cwd. Default: "dist". */
  readonly outDir?: string;
  /** Stylesheet override. Default: src/styles.css first, then
   *  @cosmicdrift/kumiko-renderer/web/styles.css when a clientEntry exists.
   *  `false` disables the CSS pipeline explicitly. */
  readonly stylesheet?: string | false;
} & ClientEntriesConfig;

/** One declared client entry, read from package.json `kumiko.clientEntries`.
 *  `name` becomes the output filename (`client-<name>.js` / `<name>.html`
 *  unless `htmlPath` overrides it). */
export type ClientEntryDeclaration = {
  readonly name: string;
  readonly sourceFile: string;
  readonly htmlPath?: string;
};

/** The two mutually exclusive shapes read from package.json `kumiko.*`.
 *  Neither set → convention mode (src/client.tsx | src/client.ts). */
export type ClientEntriesConfig = {
  readonly clientEntry?: string;
  readonly clientEntries?: readonly ClientEntryDeclaration[];
};

export type BuildManifest = Readonly<Record<string, string>>;

export type BuildResult = {
  readonly outDir: string;
  /** Logical → hashed-URL mapping. Example:
   *    { "client.js": "/assets/client-a3f2.js",
   *      "styles.css": "/assets/styles-9b4c.css" } */
  readonly manifest: BuildManifest;
  /** Build identity (hash of the asset URLs) plus a human-readable timestamp.
   *  undefined for vanilla public-only builds (no bundle). */
  readonly buildInfo?: BuildInfo;
};

/** Baked into index.html (`<meta name="kumiko-build">`) AND written as
 *  dist/build-info.json. The UpdateChecker polls build-info.json and compares
 *  `id` with the loaded build, showing a reload banner on drift. */
export type BuildInfo = {
  /** Hash of the sorted, content-hashed asset URLs. Changes exactly when an
   *  asset changes — self-contained, with no environment variable or Dockerfile. */
  readonly id: string;
  /** ISO timestamp of the build, used as the human-readable display version
   *  instead of the raw hash. */
  readonly builtAt: string;
};

// The default HTML is used only when the app author provides no index.html.
// It has no asset placeholders because this path is intended for vanilla apps
// (public/ only); apps that need JS/CSS must provide an index.html with the
// appropriate placeholder tags.
// interactive-widget=resizes-content: keeps `position: fixed` bottom bars
// anchored above a mobile keyboard instead of behind it. iOS Safari ignores
// the key; renderer-web's useKeyboardInset covers it via window.visualViewport.
export const DEFAULT_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1,interactive-widget=resizes-content" />
    <title>Kumiko</title>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`;

/** Folder name relative to dist/ for hashed assets (JS, CSS, file-loader
 *  outputs). Exported so runProdApp uses the same convention for cache headers
 *  and cannot drift. */
export const ASSETS_DIR = "assets";

const ASSET_LOADERS = {
  ".png": "file",
  ".jpg": "file",
  ".jpeg": "file",
  ".gif": "file",
  ".svg": "file",
  ".webp": "file",
  ".ico": "file",
  ".woff": "file",
  ".woff2": "file",
  ".ttf": "file",
  ".otf": "file",
} as const;

const BROTLI_EXTENSIONS: ReadonlySet<string> = new Set([".js", ".mjs", ".css", ".svg", ".json"]);
const BROTLI_MIN_BYTES = 1024;
const compressBrotli = promisify(brotliCompress);

export async function buildProdBundle(options: BuildProdBundleOptions = {}): Promise<BuildResult> {
  const cwd = resolve(options.cwd ?? process.cwd());
  const outDir = resolve(cwd, options.outDir ?? "dist");
  const assetsDir = join(outDir, ASSETS_DIR);

  // 1. Discovery
  const clientEntries = resolveClientEntries(cwd, options);
  const firstClientSource = clientEntries[0]?.sourceFile;
  const stylesheet = resolveStylesheetEntry(cwd, firstClientSource, options.stylesheet);
  const publicDir = resolve(cwd, "public");
  const hasPublicDir = existsSync(publicDir);
  // Validated before the clean step so a bad declaration cannot leave a wiped dist/.
  const bundledAssets = readBundledAssetDeclarations(cwd);

  if (clientEntries.length === 0 && !hasPublicDir) {
    throw new Error(
      `[kumiko build] nothing to build in ${cwd} — expected one of: ` +
        `package.json "kumiko.clientEntry"/"kumiko.clientEntries", src/client.tsx, public/`,
    );
  }

  // 2. Clean + scaffold
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await mkdir(assetsDir, { recursive: true });

  const manifest: Record<string, string> = {};

  // 3. Tailwind one-shot (before JS, because the JS loader would encounter .css
  //    if client.tsx imports "./foo.css" — that case is not supported here;
  //    Tailwind is the only CSS source).
  if (stylesheet) {
    manifest["styles.css"] = await emitStylesheet(stylesheet, cwd, outDir);
  }

  // 4. Bun.build per entry (multi-entry produces N bundles + shared chunks).
  //    A single Bun.build call with all entrypoints deduplicates shared chunks
  //    and keeps hashes deterministic, matching publicstatus's split-tree
  //    pattern (admin + public share renderer-web-core).
  if (clientEntries.length > 0) {
    Object.assign(manifest, await buildClientBundles(clientEntries, assetsDir));
  }
  await writeBrotliSiblings(assetsDir);

  // 5. Public-folder rsync, without the entries' HTML templates: those are
  //    rendered separately.
  if (hasPublicDir) {
    const templateBasenames = new Set(clientEntries.map((e) => basenameOf(e.htmlPath)));
    await copyPublicFolder(publicDir, outDir, templateBasenames);
  }

  // 5a. Declared read-only assets (package.json "kumiko.assets"), copied after
  //     public/ so a same-named public file cannot shadow them.
  await copyBundledAssets(cwd, outDir, bundledAssets);

  // 5b. Build identity: hash of the content-hashed asset URLs plus a readable
  //     timestamp. Baked into index.html and written to build-info.json
  //     (update awareness, enabled by default).
  //     ponytail: id depends only on assets — a server-only deploy with no
  //     client-bundle change keeps the id, so no banner appears (the UI is not
  //     stale). Couple it to the server version when needed.
  const buildInfo: BuildInfo | undefined =
    Object.keys(manifest).length > 0
      ? { id: computeBuildId(manifest), builtAt: Temporal.Now.instant().toString() }
      : undefined;

  // 6. One HTML file per client entry, each with its own script tag. The server
  //    (runProdApp.hostDispatch) serves the matching file for each host.
  for (const entry of clientEntries) {
    const templatePath = resolve(cwd, entry.htmlPath);
    const html = await renderHtml(
      existsSync(templatePath) ? templatePath : undefined,
      manifest,
      entry,
      buildInfo,
    );
    await writeFile(join(outDir, basenameOf(entry.htmlPath)), html);
  }

  await writeBuildMetadata(outDir, manifest, buildInfo);

  return { outDir, manifest, ...(buildInfo && { buildInfo }) };
}

/** Compiles the stylesheet into assets/ and returns its hashed URL. */
async function emitStylesheet(
  stylesheet: ResolvedStylesheet,
  cwd: string,
  outDir: string,
): Promise<string> {
  const css = await runTailwindOnce(stylesheet.path, cwd);
  assertRendererWebShellPresent(css, stylesheet);
  const filename = `styles-${shortHash(css)}.css`;
  await writeFile(join(outDir, ASSETS_DIR, filename), css);
  await copyRendererWebFonts(cwd, outDir);
  return `/${ASSETS_DIR}/${filename}`;
}

async function writeBuildMetadata(
  outDir: string,
  manifest: BuildManifest,
  buildInfo: BuildInfo | undefined,
): Promise<void> {
  await writeFile(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  if (buildInfo) {
    await writeFile(join(outDir, "build-info.json"), `${JSON.stringify(buildInfo)}\n`);
  }
  // CSP script hashes over the finished output (templates and copied
  // public/*.html alike), so the runtime default CSP allows exactly the inline
  // scripts that shipped. Must run after every HTML file is written.
  await writeFile(
    join(outDir, CSP_HASHES_FILE),
    `${JSON.stringify(collectBuildScriptHashes(outDir), null, 2)}\n`,
  );
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

// Single client-entry shape — one bundle, one html-template.
export type ClientEntry = {
  /** Logical name. "client" for single-entry mode (package.json
   *  `kumiko.clientEntry` or the src/client.tsx convention); otherwise the
   *  `name` declared in package.json `kumiko.clientEntries[]`. */
  readonly name: string;
  /** Absolute path to the TypeScript entry module. */
  readonly sourceFile: string;
  /** Manifest key & logical asset path. "client.js" for single-entry mode,
   *  otherwise "client-<name>.js". */
  readonly manifestKey: string;
  /** HTML template path — absolute when declared or discovered on disk,
   *  otherwise a bare default filename ("index.html", "<name>.html")
   *  resolved against cwd by the caller. Naming is deliberately symmetric
   *  to `runDevApp.clientEntries[].htmlPath` so build and dev server agree
   *  on the same convention. */
  readonly htmlPath: string;
};

const ENTRY_NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

// The extension guard and sourceStemOf must agree, otherwise an accepted entry
// maps to no bundle.
const SOURCE_EXTENSION_PATTERN = /\.(?:tsx?|jsx?)$/;

/** Resolves the client entries to build. Public — also called from
 *  `kumiko-build`/`kumiko build` via `@cosmicdrift/kumiko-dev-server/build`,
 *  not just from unit tests.
 *
 * Precedence (explicit declaration, no filename inference):
 *   1. `declared.clientEntry` and `declared.clientEntries` both set → throw.
 *   2. `declared.clientEntries` (non-empty) → one entry per declaration.
 *   3. `declared.clientEntry` → single entry, name "client".
 *   4. Neither → convention: src/client.tsx | src/client.ts (name "client"). */
export function resolveClientEntries(
  cwd: string,
  declared: ClientEntriesConfig,
): readonly ClientEntry[] {
  const hasClientEntry = declared.clientEntry !== undefined;
  const hasClientEntries = declared.clientEntries !== undefined;
  if (hasClientEntry && hasClientEntries) {
    throw new Error(
      '[kumiko build] package.json "kumiko.clientEntry" and "kumiko.clientEntries" ' +
        "are mutually exclusive — declare only one.",
    );
  }
  if (declared.clientEntries !== undefined) {
    return resolveDeclaredMultiEntries(cwd, declared.clientEntries);
  }
  if (declared.clientEntry !== undefined) {
    const sourceFile = resolveSourceFile(cwd, declared.clientEntry, "kumiko.clientEntry");
    return [singleClientEntry(cwd, sourceFile)];
  }
  return resolveConventionEntries(cwd);
}

function resolveDeclaredMultiEntries(
  cwd: string,
  declarations: readonly ClientEntryDeclaration[],
): readonly ClientEntry[] {
  if (declarations.length === 0) {
    throw new Error(
      '[kumiko build] package.json "kumiko.clientEntries" is empty — omit the key ' +
        "entirely to use the src/client.tsx convention.",
    );
  }
  const entries = declarations.map((decl) => resolveDeclaredEntry(cwd, decl));

  const sameName = findRepeatedEntry(entries, (entry) => entry.name);
  if (sameName) {
    throw new Error(
      `[kumiko build] duplicate "kumiko.clientEntries[].name" "${sameName.name}" — names must be unique.`,
    );
  }
  const sameHtml = findRepeatedEntry(entries, (entry) => basenameOf(entry.htmlPath));
  if (sameHtml) {
    throw new Error(
      `[kumiko build] two "kumiko.clientEntries" entries resolve to the same HTML ` +
        `output file "${basenameOf(sameHtml.htmlPath)}" — set an explicit "htmlPath" on one of them.`,
    );
  }
  // Bun.build's output → ClientEntry mapping (buildClientBundles) matches on
  // the source stem. Two entries sharing it would silently map to the same bundle.
  const sameStem = findRepeatedEntry(entries, (entry) => sourceStemOf(entry.sourceFile));
  if (sameStem) {
    throw new Error(
      `[kumiko build] two "kumiko.clientEntries" entries share the source basename ` +
        `"${sourceStemOf(sameStem.sourceFile)}" ("${sameStem.sourceFile}") — rename one of the source files.`,
    );
  }

  return [...entries].sort((a, b) => a.name.localeCompare(b.name));
}

/** The first entry whose key an earlier entry already has. */
function findRepeatedEntry(
  entries: readonly ClientEntry[],
  keyOf: (entry: ClientEntry) => string,
): ClientEntry | undefined {
  const keys = entries.map(keyOf);
  return entries.find((entry, index) => keys.indexOf(keyOf(entry)) !== index);
}

function resolveDeclaredEntry(cwd: string, decl: ClientEntryDeclaration): ClientEntry {
  if (!ENTRY_NAME_PATTERN.test(decl.name)) {
    throw new Error(
      `[kumiko build] invalid "kumiko.clientEntries[].name" "${decl.name}" — must match ` +
        `^[a-z][a-z0-9-]*$ (it becomes the output filename client-${decl.name}.js).`,
    );
  }
  const label = `kumiko.clientEntries["${decl.name}"]`;
  const sourceFile = resolveSourceFile(cwd, decl.sourceFile, `${label}.sourceFile`);
  const htmlPath =
    decl.htmlPath !== undefined
      ? resolveDeclaredHtmlPath(cwd, decl.htmlPath, `${label}.htmlPath`)
      : htmlTemplateOrDefault(cwd, decl.name === "public" ? "index" : decl.name);
  return { name: decl.name, sourceFile, manifestKey: `client-${decl.name}.js`, htmlPath };
}

function resolveSourceFile(cwd: string, value: string, label: string): string {
  const sourceFile = resolveWithinCwd(cwd, value, label);
  assertValidSourceExtension(value, label);
  if (!isExistingFile(sourceFile)) {
    throw new Error(`[kumiko build] ${label} "${value}" does not exist (resolved: ${sourceFile}).`);
  }
  return sourceFile;
}

function resolveDeclaredHtmlPath(cwd: string, htmlPath: string, label: string): string {
  const resolved = resolveWithinCwd(cwd, htmlPath, label);
  assertValidHtmlExtension(htmlPath, label);
  return resolved;
}

// The unnamed entry of single-entry and convention mode.
function singleClientEntry(cwd: string, sourceFile: string): ClientEntry {
  return {
    name: "client",
    sourceFile,
    manifestKey: "client.js",
    htmlPath: htmlTemplateOrDefault(cwd, "index"),
  };
}

function htmlTemplateOrDefault(cwd: string, templateName: string): string {
  return discoverHtmlTemplateFor(cwd, templateName) ?? `${templateName}.html`;
}

function resolveConventionEntries(cwd: string): readonly ClientEntry[] {
  const sourceFile = ["src/client.tsx", "src/client.ts"]
    .map((candidate) => resolve(cwd, candidate))
    .find((path) => existsSync(path));
  return sourceFile === undefined ? [] : [singleClientEntry(cwd, sourceFile)];
}

function resolveWithinCwd(cwd: string, value: string, label: string): string {
  const resolved = resolve(cwd, value);
  const rel = relative(cwd, resolved);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`[kumiko build] ${label} "${value}" resolves outside the app root ${cwd}.`);
  }
  return resolved;
}

function isExistingFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

// The basename of htmlPath becomes a dist output filename (e.g. "manifest.json"
// would collide with a file the build writes itself) — restrict it to .html.
function assertValidHtmlExtension(value: string, label: string): void {
  if (!value.endsWith(".html")) {
    throw new Error(`[kumiko build] ${label} "${value}" must point to an .html file.`);
  }
}

function assertValidSourceExtension(value: string, label: string): void {
  if (!SOURCE_EXTENSION_PATTERN.test(value)) {
    throw new Error(
      `[kumiko build] ${label} "${value}" must point to a .ts, .tsx, .js or .jsx file.`,
    );
  }
}

/** Reads package.json → `kumiko.clientEntry` / `kumiko.clientEntries`.
 *  Missing file or missing keys → `{}` (falls back to convention mode). A
 *  malformed value under either key throws — a typo here must fail the
 *  build loudly instead of silently dropping declared entries. */
export function readClientEntriesConfig(cwd: string): ClientEntriesConfig {
  const pkgJsonPath = resolve(cwd, "package.json");
  if (!existsSync(pkgJsonPath)) return {};
  const raw = readFileSync(pkgJsonPath, "utf8");
  const parsed = parseJsonOrThrow<unknown>(raw, pkgJsonPath);
  if (!isPlainObject(parsed)) return {};
  const kumiko = parsed["kumiko"];
  if (!isPlainObject(kumiko)) return {};

  const result: { clientEntry?: string; clientEntries?: readonly ClientEntryDeclaration[] } = {};

  if ("clientEntry" in kumiko) {
    const value = kumiko["clientEntry"];
    if (typeof value !== "string") {
      throw new Error(
        `[kumiko build] package.json "kumiko.clientEntry" must be a string, got ${typeof value}.`,
      );
    }
    result.clientEntry = value;
  }

  if ("clientEntries" in kumiko) {
    const value = kumiko["clientEntries"];
    if (!Array.isArray(value)) {
      throw new Error(
        `[kumiko build] package.json "kumiko.clientEntries" must be an array, got ${typeof value}.`,
      );
    }
    result.clientEntries = value.map((item, index) => parseClientEntryDeclaration(item, index));
  }

  return result;
}

function parseClientEntryDeclaration(item: unknown, index: number): ClientEntryDeclaration {
  if (!isPlainObject(item)) {
    throw new Error(
      `[kumiko build] package.json "kumiko.clientEntries[${index}]" must be an object.`,
    );
  }
  const fieldError = (field: string, rule: string): Error =>
    new Error(`[kumiko build] package.json "kumiko.clientEntries[${index}].${field}" ${rule}.`);
  const requiredString = (field: "name" | "sourceFile"): string => {
    const value = item[field];
    if (typeof value !== "string" || value.length === 0) {
      throw fieldError(field, "must be a non-empty string");
    }
    return value;
  };
  const name = requiredString("name");
  const sourceFile = requiredString("sourceFile");
  const htmlPath = item["htmlPath"];
  if (htmlPath !== undefined && typeof htmlPath !== "string") {
    throw fieldError("htmlPath", "must be a string when set");
  }
  return { name, sourceFile, ...(htmlPath !== undefined && { htmlPath }) };
}

function discoverHtmlTemplateFor(cwd: string, basename: string): string | undefined {
  for (const candidate of [`${basename}.html`, `public/${basename}.html`]) {
    const path = resolve(cwd, candidate);
    if (existsSync(path)) return path;
  }
  return undefined;
}

type ResolvedStylesheet = {
  readonly path: string;
  /** True only when falling back to the packaged renderer-web-styles.css
   *  (the app has clientEntry and a renderer-web dependency, but no
   *  src/styles.css). Controls the shell-class sentinel check during the build. */
  readonly isRendererWebFallback: boolean;
};

// The outer wrapper of DefaultAppShell/WorkspaceShell carries this utility
// (app-layout.tsx: "flex min-h-screen …"). It is a real Tailwind utility in
// the compiled output, so it provides a stable substring sentinel without CSS
// escaping.
const RENDERER_WEB_SHELL_SENTINEL = "min-h-screen";

function resolveStylesheetEntry(
  cwd: string,
  clientEntry: string | undefined,
  override: BuildProdBundleOptions["stylesheet"],
): ResolvedStylesheet | undefined {
  if (override === false) return undefined;
  if (typeof override === "string") {
    return { path: resolve(cwd, override), isRendererWebFallback: false };
  }

  // An app's own styles.css takes precedence over the default.
  const local = resolve(cwd, "src/styles.css");
  if (existsSync(local)) return { path: local, isRendererWebFallback: false };

  // Otherwise, fall back to renderer-web/styles.css only when a client exists.
  // Sample apps and showcases all use this, matching the dev server so local
  // and production builds behave identically.
  if (!clientEntry) return undefined;

  const resolved = resolveInstalledSync("@cosmicdrift/kumiko-renderer/web/styles.css", cwd);
  if (resolved === undefined || !canResolveTailwindStylesheet(resolved, { bun: Bun, cwd })) {
    return undefined;
  }
  return { path: resolved, isRendererWebFallback: true };
}

// Build-time guard against unstyled production output: when the build falls
// back to renderer-web/styles.css but the compiled CSS lacks the shell sentinel,
// DefaultAppShell styles were not scanned (renderer-web is not installed where
// Tailwind scans, or an @source regression occurred).
// Fail rather than shipping a 15KB image that renders unstyled in production.
// @internal — exported only for unit tests.
export function assertRendererWebShellPresent(css: string, stylesheet: ResolvedStylesheet): void {
  // skip: not the renderer-web fallback stylesheet, invariant doesn't apply
  if (!stylesheet.isRendererWebFallback) return;
  // skip: shell sentinel class present, styles were scanned correctly
  if (css.includes(RENDERER_WEB_SHELL_SENTINEL)) return;
  throw new Error(
    `[kumiko build] renderer-web fallback CSS is missing the shell class "${RENDERER_WEB_SHELL_SENTINEL}" — ` +
      "the DefaultAppShell/WorkspaceShell styles are absent, so prod would render unstyled. Usually " +
      "@cosmicdrift/kumiko-renderer/web is not installed where Tailwind scans its sources. " +
      'Fix: create src/styles.css with `@import "@cosmicdrift/kumiko-renderer/web/styles.css";` ' +
      '(+ `@source "./**/*.{ts,tsx}";` to scan your own components too).',
  );
}

// The compiled CSS points at absolute /assets/kumiko/fonts/<file>.woff2 URLs
// (see renderer-web-fonts.ts), so the files have to sit at exactly that path in
// dist. Skipped when renderer-web isn't resolvable — then no such CSS exists.
async function copyRendererWebFonts(cwd: string, outDir: string): Promise<void> {
  const fontsDir = resolveRendererWebFontsDir([cwd]);
  // skip: renderer-web not resolvable, so no font-referencing CSS exists.
  if (fontsDir === undefined || !existsSync(fontsDir)) return;
  const target = join(outDir, RENDERER_WEB_FONTS_DIST_DIR);
  await mkdir(target, { recursive: true });
  for (const file of readdirSync(fontsDir)) {
    if (RENDERER_WEB_FONT_FILE_PATTERN.test(file)) {
      await cp(join(fontsDir, file), join(target, file));
    }
  }
}

// Fails the build on a missing source: a runtime readBundledAsset() miss in
// prod would otherwise only surface on the first request that needs the file.
async function copyBundledAssets(
  cwd: string,
  outDir: string,
  declarations: readonly BundledAssetDeclaration[],
): Promise<void> {
  const target = join(outDir, BUNDLED_ASSETS_DIST_DIR);
  for (const declaration of declarations) {
    const source = resolveBundledAssetSource(cwd, declaration);
    if (!isExistingFile(source)) {
      throw new Error(
        `[kumiko build] package.json "kumiko.assets" "${declaration.name}": source file not found ` +
          `at ${source} (declared as "${declaration.source}").`,
      );
    }
    await mkdir(target, { recursive: true });
    await cp(source, join(target, declaration.name));
  }
}

// @internal — exported only for unit tests.
export function discoverHtmlTemplate(cwd: string): string | undefined {
  return discoverHtmlTemplateFor(cwd, "index");
}

// ---------------------------------------------------------------------------
// Build steps
// ---------------------------------------------------------------------------

// @internal — exported only for unit tests (relocation test for the @source layout).
export async function runTailwindOnce(entry: string, cwd: string): Promise<string> {
  if (!hasBun) {
    throw new Error(
      "[kumiko build] Tailwind one-shot requires Bun (Bun.spawn) — run via `bun run …` or `bun kumiko build`.",
    );
  }
  const cliPath = resolveTailwindCli({ bun: Bun, cwd });
  if (cliPath === undefined) {
    throw new Error(
      "[kumiko build] @tailwindcss/cli cannot be resolved — run `bun install` in the app root.",
    );
  }
  if (!canResolveTailwindStylesheet(entry, { bun: Bun, cwd })) {
    throw new Error(
      `[kumiko build] tailwindcss cannot be resolved for ${entry} — the peer dependency is missing next to the stylesheet.`,
    );
  }
  const { compile, optimize, Scanner } = await loadTailwindEngine(cliPath, Bun);
  const input = resolve(cwd, entry);
  if (!existsSync(input)) {
    throw new Error(`[kumiko build] tailwind: stylesheet not found: ${input}`);
  }
  const css = await readFile(input, "utf8");
  // Mirrors `@tailwindcss/cli -i <entry> -o <file> --minify` option for option, so the output
  // stays byte-identical to the CLI without spawning a child process.
  const compiler = await compile(css, {
    from: input,
    base: dirname(input),
    onDependency: () => {},
  });
  const scanner = new Scanner({
    sources: [
      ...rootSourcesOf(compiler.root, cwd),
      ...compiler.sources,
      { base: dirname(process.execPath), pattern: basename(process.execPath), negated: true },
    ],
  });
  return optimize(compiler.build(scanner.scan()), { file: input, minify: true }).code;
}

type TailwindSource = { base: string; pattern: string; negated: boolean };
type TailwindCompiler = {
  root: "none" | null | { base: string; pattern: string };
  sources: TailwindSource[];
  build: (candidates: string[]) => string;
};
type TailwindEngine = {
  compile: (
    css: string,
    opts: { from: string; base: string; onDependency: (path: string) => void },
  ) => Promise<TailwindCompiler>;
  optimize: (css: string, opts: { file: string; minify: boolean }) => { code: string };
  Scanner: new (opts: { sources: TailwindSource[] }) => { scan: () => string[] };
};

function rootSourcesOf(root: TailwindCompiler["root"], cwd: string): TailwindSource[] {
  if (root === "none") return [];
  return [{ ...(root ?? { base: resolve(cwd), pattern: "**/*" }), negated: false }];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

type TailwindEngineCandidate = { compile: unknown; optimize: unknown; Scanner: unknown };

// Dynamic import of an external package: only the shape is checkable, the signatures are the documented Tailwind v4 API.
function isTailwindEngine(candidate: TailwindEngineCandidate): candidate is TailwindEngine {
  return (
    typeof candidate.compile === "function" &&
    typeof candidate.optimize === "function" &&
    typeof candidate.Scanner === "function"
  );
}

// Both packages are the CLI's own dependencies, so they resolve from the CLI package directory
// (same version the CLI would run), not from the app root.
async function loadTailwindEngine(cliPath: string, bun: BunResolver): Promise<TailwindEngine> {
  const cliDir = resolve(cliPath, "..", "..");
  const importFromCli = (packageName: string): Promise<unknown> => {
    const entry = resolveInstalledSync(packageName, cliDir, bun);
    if (entry !== undefined) return import(entry);
    throw new Error(
      `[kumiko build] ${packageName} is not installed next to @tailwindcss/cli (${cliDir}).`,
    );
  };
  const node = await importFromCli("@tailwindcss/node");
  const oxide = await importFromCli("@tailwindcss/oxide");
  const engine: TailwindEngineCandidate = {
    compile: isRecord(node) ? node["compile"] : undefined,
    optimize: isRecord(node) ? node["optimize"] : undefined,
    Scanner: isRecord(oxide) ? oxide["Scanner"] : undefined,
  };
  if (!isTailwindEngine(engine)) {
    throw new Error(
      "[kumiko build] @tailwindcss/node or @tailwindcss/oxide has an unexpected API.",
    );
  }
  return engine;
}

// Exact `<base>-<hash>.js` match: a plain prefix check would let
// `client-admin-legacy-<hash>.js` satisfy the `client-admin` entry. The hash is
// alphanumeric, so any further `-` in the remainder means another entry's base.
export function isEntryOutputFor(outName: string, baseName: string): boolean {
  const prefix = `${baseName}-`;
  if (!outName.startsWith(prefix) || !outName.endsWith(".js")) return false;
  return /^[A-Za-z0-9]+$/.test(outName.slice(prefix.length, -".js".length));
}

/** Multi-entry build: one Bun.build call with all entrypoints, so shared
 *  chunks are deduplicated and hashes remain deterministic. Returns a map of
 *  manifestKey → hashed asset URL. */
async function buildClientBundles(
  entries: readonly ClientEntry[],
  assetsDir: string,
): Promise<Record<string, string>> {
  if (!hasBun) {
    throw new Error("[kumiko build] requires Bun — run via `bun run …` or `bun kumiko build`.");
  }
  const built = await Bun.build({
    entrypoints: entries.map((e) => e.sourceFile),
    outdir: assetsDir,
    target: "browser",
    splitting: true,
    minify: true,
    // No source maps in production: 1.6 MB+ of container waste, plus exposed
    // reverse-engineerable source code. Development has its own sourcemaps via
    // create-kumiko-server.ts.
    sourcemap: "none",
    banner: ZOD_JITLESS_BANNER,
    naming: {
      entry: "[name]-[hash].[ext]",
      chunk: "[name]-[hash].[ext]",
      asset: "[name]-[hash].[ext]",
    },
    loader: ASSET_LOADERS,
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
    },
  });
  if (!built.success) {
    const errs = built.logs.map((log) => String(log)).join("\n");
    throw new Error(`[kumiko build] Bun.build failed:\n${errs}`);
  }
  const entryOutputs = built.outputs.filter((o) => o.kind === "entry-point");
  if (entryOutputs.length !== entries.length) {
    throw new Error(
      `[kumiko build] expected ${entries.length} entry-point outputs, got ${entryOutputs.length}`,
    );
  }
  // Bun.build names entry files after the source basename (without the extension):
  // `src/client-admin.tsx` → `client-admin-<hash>.js`. Map each entry output
  // back to its ClientEntry by matching the basename.
  const urls: Record<string, string> = {};
  for (const entry of entries) {
    const stem = sourceStemOf(entry.sourceFile);
    const match = entryOutputs.find((o) => isEntryOutputFor(basenameOf(o.path), stem));
    if (!match) {
      throw new Error(
        `[kumiko build] no entry-point output for "${entry.sourceFile}" (looked for "${stem}-*.js")`,
      );
    }
    urls[entry.manifestKey] = `/${ASSETS_DIR}/${basenameOf(match.path)}`;
  }
  return urls;
}

// ponytail: brotli only, every browser that runs the app accepts it; add gzip siblings when a client without br matters
async function writeBrotliSiblings(assetsDir: string): Promise<void> {
  const compressible = readdirSync(assetsDir, { withFileTypes: true }).filter(
    (entry) => entry.isFile() && BROTLI_EXTENSIONS.has(extname(entry.name)),
  );
  await Promise.all(
    compressible.map(async (entry) => {
      const filePath = join(assetsDir, entry.name);
      const content = await readFile(filePath);
      if (content.byteLength < BROTLI_MIN_BYTES) return;
      const compressed = await compressBrotli(content, {
        params: {
          [zlibConstants.BROTLI_PARAM_QUALITY]: zlibConstants.BROTLI_MAX_QUALITY,
          [zlibConstants.BROTLI_PARAM_SIZE_HINT]: content.byteLength,
        },
      });
      await writeFile(`${filePath}.br`, compressed);
    }),
  );
}

function basenameOf(p: string): string {
  return p.split("/").pop() ?? p;
}

// Collision check and Bun.build output mapping must derive the same stem.
function sourceStemOf(sourceFile: string): string {
  return basenameOf(sourceFile).replace(SOURCE_EXTENSION_PATTERN, "");
}

async function copyPublicFolder(
  src: string,
  dst: string,
  templateBasenames: ReadonlySet<string>,
): Promise<void> {
  // HTML templates are rendered separately rather than copied blindly, because
  // copying them would overwrite the injected version (for example index.html
  // or admin.html in a multi-entry build).
  const toPosix = (path: string): string => path.replace(/\\/g, "/");
  const root = `${toPosix(src)}/`;
  await cp(src, dst, {
    recursive: true,
    filter: (source) => {
      const path = toPosix(source);
      return !templateBasenames.has(path.startsWith(root) ? path.slice(root.length) : "");
    },
  });
}

// ---------------------------------------------------------------------------
// HTML render
// ---------------------------------------------------------------------------

async function renderHtml(
  templatePath: string | undefined,
  manifest: BuildManifest,
  entry: ClientEntry,
  buildInfo: BuildInfo | undefined,
): Promise<string> {
  // Edge case: no custom HTML template exists, but Bun.build or Tailwind produced
  // output. DEFAULT_HTML has no placeholders (it is a vanilla template), so
  // injectAssetTags would fail anyway. Report a clear error with a snippet to
  // copy in.
  if (!templatePath && Object.keys(manifest).length > 0) {
    throw new Error(buildMissingTemplateError(manifest, entry));
  }
  const template = templatePath ? await readFile(templatePath, "utf8") : DEFAULT_HTML;
  return injectAssetTags(template, manifest, entry, buildInfo);
}

// The message must name the source file and, for a declared multi-entry,
// which package.json "kumiko.clientEntries" entry it came from.
function buildMissingTemplateError(manifest: BuildManifest, entry: ClientEntry): string {
  const cssLine = manifest["styles.css"]
    ? `    <link rel="stylesheet" href="/styles.css" />\n`
    : "";
  const jsLine = manifest[entry.manifestKey]
    ? // html-ok: Error-help text (tag snippet as text), never rendered.
      `    <script type="module" src="/${entry.manifestKey}"></script>\n`
    : "";
  const sourceBasename = basenameOf(entry.sourceFile);
  // Single-mode entries always carry manifestKey "client.js"; any other
  // value came from a declared package.json "kumiko.clientEntries" entry.
  const isMultiEntry = entry.manifestKey !== "client.js";
  const discoveryHint = isMultiEntry
    ? `Entry "${entry.name}" comes from package.json "kumiko.clientEntries" ` +
      `(sourceFile: "src/${sourceBasename}").\n\n`
    : "";
  return (
    `[kumiko build] no ${entry.htmlPath} found for entry "src/${sourceBasename}", ` +
    `but there is JS/CSS output.\n` +
    discoveryHint +
    `Create public/${basenameOf(entry.htmlPath)} or ${basenameOf(entry.htmlPath)} in the app root, e.g.:\n` +
    `\n` +
    `<!doctype html>\n` +
    `<html>\n` +
    `  <head>\n` +
    `    <meta charset="utf-8" />\n` +
    `    <title>My App</title>\n` +
    cssLine +
    `  </head>\n` +
    `  <body>\n` +
    `    <div id="root"></div>\n` +
    jsLine +
    `  </body>\n` +
    `</html>\n` +
    `\n` +
    `The build replaces /styles.css and /${entry.manifestKey} with the hashed URLs.`
  );
}

const BUILD_META_NAME = "kumiko-build";

// @internal — exported only for unit tests.
//
// The HTML template MUST contain placeholder tags for every asset of this entry:
//   - `<script type="module" src="/client.js">` for single-mode entry "client"
//   - `<script type="module" src="/client-<name>.js">` for multi-mode entry "<name>"
//   - `<link href="/styles.css">` for styles shared by all entries
// The build replaces them with hashed URLs.
//
// If an expected tag is missing, the build throws an error with the exact
// snippet to copy in — no silent injection, which would hide differences
// between development and production HTML.
export function injectAssetTags(
  html: string,
  manifest: BuildManifest,
  entry: ClientEntry,
  buildInfo?: BuildInfo,
): string {
  let result = html;

  // Meta tag instead of an inline script: strict CSPs (script-src 'self') block inline scripts.
  // Without </head> (e.g. a fragment) skip silently.
  if (buildInfo && result.includes("</head>")) {
    const tag = `<meta name="${BUILD_META_NAME}" content="${escapeHtmlAttr(buildInfo.id)}" data-built-at="${escapeHtmlAttr(buildInfo.builtAt)}" />`;
    result = result.replace("</head>", `    ${tag}\n  </head>`);
  }

  const cssUrl = manifest["styles.css"];
  if (cssUrl && !result.includes(cssUrl)) {
    // html-ok: cssUrl is a self-generated manifest asset path (hashed name).
    const tag = `<link rel="stylesheet" href="${cssUrl}" />`;
    result = replacePlaceholderTag(
      result,
      /<link\s+rel="stylesheet"\s+href="\/styles\.css"\s*\/?>/,
      tag,
      {
        htmlPath: entry.htmlPath,
        assetKey: "styles.css",
        tagSnippet: `<link rel="stylesheet" href="/styles.css" />`,
        insertHint: "inside <head>",
        hashedAssetHint: "/assets/styles-<hash>.css",
      },
    );
  }

  const jsUrl = manifest[entry.manifestKey];
  if (jsUrl && !result.includes(jsUrl)) {
    // Placeholder pattern: src="/client.js" or src="/client-<name>.js"
    const placeholderRx = new RegExp(
      `<script\\b[^>]*src="\\/${entry.manifestKey.replace(/\./g, "\\.")}"[^>]*><\\/script>`,
    );
    // html-ok: jsUrl is a self-generated manifest asset path (hashed name).
    const tag = `<script type="module" src="${jsUrl}"></script>`;
    result = replacePlaceholderTag(result, placeholderRx, tag, {
      htmlPath: entry.htmlPath,
      assetKey: entry.manifestKey,
      // html-ok: Error-help text (tag snippet as text), never rendered.
      tagSnippet: `<script type="module" src="/${entry.manifestKey}"></script>`,
      insertHint: "before </body>",
      hashedAssetHint: `/assets/${entry.manifestKey.replace(/\.js$/, "")}-<hash>.js`,
    });
  }

  return result;
}

function replacePlaceholderTag(
  html: string,
  placeholderRx: RegExp,
  tag: string,
  missing: Parameters<typeof buildMissingTagError>[0],
): string {
  const placeholder = placeholderRx.exec(html);
  if (!placeholder) throw new Error(buildMissingTagError(missing));
  return html.replace(placeholder[0], tag);
}

/** Consistent error format for missing asset tags in the HTML template
 *  (the script tag for the JS bundle or the stylesheet link for Tailwind). */
function buildMissingTagError(args: {
  readonly htmlPath: string;
  readonly assetKey: string;
  readonly tagSnippet: string;
  readonly insertHint: string;
  readonly hashedAssetHint: string;
}): string {
  const tpl = basenameOf(args.htmlPath);
  return (
    `[kumiko build] ${tpl} has no entry tag for /${args.assetKey} — add this ${args.insertHint}:\n` +
    `\n` +
    `    ${args.tagSnippet}\n` +
    `\n` +
    `The build replaces it with ${args.hashedAssetHint}. The dev server serves the file directly.`
  );
}

// ---------------------------------------------------------------------------
// Hash helpers
// ---------------------------------------------------------------------------

function shortHash(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 8);
}

// Build identity from the content-hashed asset URLs. Sorted for determinism
// (manifest-key order does not matter). Identical source produces the same id;
// a changed asset produces a different id.
// @internal — exported only for unit tests.
export function computeBuildId(manifest: BuildManifest): string {
  return createHash("sha256")
    .update(Object.values(manifest).sort(compareByCodepoint).join("\n"))
    .digest("hex")
    .slice(0, 12);
}

// ---------------------------------------------------------------------------
// CLI output
// ---------------------------------------------------------------------------

/** Formats a BuildResult as a CLI-friendly, multi-line summary with ANSI
 *  colors. Used by both `kumiko build` and the hoisted `kumiko-build` binary
 *  so their output remains consistent. */
export function formatBuildResult(result: BuildResult, durationMs: number): string {
  const dim = "\x1b[2m";
  const green = "\x1b[32m";
  const reset = "\x1b[0m";
  const lines: string[] = [
    "",
    `  ${green}✓${reset} built ${result.outDir} ${dim}(${durationMs}ms)${reset}`,
  ];
  for (const [logical, hashed] of Object.entries(result.manifest)) {
    lines.push(`    ${dim}${logical.padEnd(14)}${reset} ${hashed}`);
  }
  lines.push("");
  return lines.join("\n");
}

function htmlFilesUnder(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      // Bundled assets are never served over HTTP.
      if (entry.name === BUNDLED_ASSETS_DIST_DIR) continue;
      files.push(...htmlFilesUnder(join(dir, entry.name)));
    } else if (entry.name.endsWith(".html")) {
      files.push(join(dir, entry.name));
    }
  }
  return files;
}

/** Hashes every inline script in the HTML files of a finished build output, so the
 *  CSP only ever allows code that shipped in the artefact. */
export function collectBuildScriptHashes(distDir: string): CspHashesFile {
  const hashes = new Set(
    htmlFilesUnder(distDir).flatMap((file) => inlineScriptHashes(readFileSync(file, "utf8"))),
  );
  return { scriptSrc: [...hashes].sort(compareByCodepoint) };
}

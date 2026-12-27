#!/usr/bin/env bun
/**
 * Guard: prevents `@cosmicdrift/kumiko-renderer` (shared, platform-neutral)
 * from touching DOM- or platform-specific APIs. As soon as window/document/
 * EventSource/react-dom show up, the separation is broken and the code
 * belongs in `src/web` instead.
 *
 * `src/web/**` is the browser layer and not scanned at all: it may import
 * everything. `src/headless/**`, `src/flow-diagram/**` and `src/live/**` only get
 * the import rules: the apex page builder emits HTML strings, the flow diagram
 * emits SVG strings and the live dispatcher is a fetch client, so the symbol and JSX-tag rules would be noise there. They stay free
 * of react-dom, jsdom and any import of `src/web`.
 *
 * `headless` additionally may not import react, the renderer root or anything outside its own
 * folder (server/mail bundles import it); the shared layer may not import `live`.
 *
 * `src/native/**` is the React Native layer with its own import rules: no `expo*`, `@expo/*`,
 * `react-dom`, `lucide-react`, `radix-ui` and no `src/web` (also not as `import type`); it may
 * import `live`. The symbol and JSX-tag rules apply to it like to the shared layer.
 *
 * `src/native-ios/**` and `src/native-android/**` are the phone bindings of the native layer's system
 * controls: they follow the same import rules as `src/native`. `src/native` itself may not import it, so the core stays
 * complete without the binding.
 *
 * Deliberately simple: a regex scan over the source text. False positives
 * (e.g. "window" in a string literal) are possible but rare — the guard is a
 * maintenance alarm, not a semantic proof.
 *
 * Checked:
 *   - Imports:  react-dom/*, jsdom, `src/web` (relative or as
 *               @cosmicdrift/kumiko-renderer/web), and the deprecated renderer-web /
 *               headless / dispatcher-live shims (they depend on this package)
 *   - Symbols:  window., document., location., history., localStorage,
 *               sessionStorage, navigator., EventSource, fetch(
 *               (bare — unqualified), HTMLElement, createRoot
 *
 * The sources of the game packages (GAME_PACKAGES) get import rules too: no `expo*` anywhere, and no
 * `react` or `react-native*` in their `client/` folders.
 *
 * __tests__ folders are excluded — tests mount in jsdom, that's expected.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { type RepoCheck, reportResults, runRepoChecks } from "./_lib/guard-kit";

// Imports that are taboo in the shared layer.
const FORBIDDEN_IMPORTS = [
  /from ["']react-dom(?:\/.*)?["']/,
  /from ["']jsdom["']/,
  /from ["']@cosmicdrift\/kumiko-renderer-web(?:\/.*)?["']/,
  /from ["']@cosmicdrift\/kumiko-renderer\/web(?:\/.*)?["']/,
  /from ["'](?:\.\.?\/)+web(?:\/.*)?["']/,
  /from ["']@cosmicdrift\/kumiko-headless(?:\/.*)?["']/,
  /from ["']@cosmicdrift\/kumiko-dispatcher-live["']/,
];

// `headless` is consumed server-side (prod bundle, mail HTML): it must stay free of React and of
// the shared layer, so it may only import itself and third-party packages other than react.
const HEADLESS_FORBIDDEN_IMPORTS = [
  /from ["']react(?:\/.*)?["']/,
  /from ["']@cosmicdrift\/kumiko-renderer(?:\/(?!headless(?:["'/]))[^"']*)?["']/,
];

// The fetch/document.cookie dispatcher client belongs to consumers of `live`, not the shared layer.
const SHARED_FORBIDDEN_IMPORTS = [
  /from ["'](?:\.\.?\/)+live(?:\/.*)?["']/,
  /from ["']@cosmicdrift\/kumiko-renderer\/live(?:\/.*)?["']/,
];

// `native` runs in a bare React Native app: no Expo (the shell app owns it), no DOM libraries.
// It may import `live` (the dispatcher is its network access); `src/web` is already covered by
// FORBIDDEN_IMPORTS, type-only imports included.
const EXPO_IMPORTS = [
  /(?:from|import) ["']expo(?:-[\w-]+)?(?:\/.*)?["']/,
  /(?:from|import) ["']@expo\/[^"']*["']/,
];
const NATIVE_FORBIDDEN_IMPORTS = [
  ...EXPO_IMPORTS,
  /(?:from|import) ["']lucide-react(?:\/.*)?["']/,
  /(?:from|import) ["'](?:@radix-ui\/[\w-]+|radix-ui)(?:\/.*)?["']/,
];

// The core draws a fallback for every system control, so it must not depend on the binding.
const NATIVE_CORE_FORBIDDEN_IMPORTS = [
  /from ["'](?:\.\.?\/)+native-(?:ios|android)(?:\/.*)?["']/,
  /from ["']@cosmicdrift\/kumiko-renderer\/native-(?:ios|android)["']/,
];

// The app fills the device interfaces of the game packages, so their client flows stay plain TypeScript.
const GAME_PACKAGES = ["gaming", "gaming-payment", "gaming-ads"] as const;
const GAME_CLIENT_FORBIDDEN_IMPORTS = [
  /(?:from|import) ["']react(?:-native(?:-[\w-]+)?)?(?:\/.*)?["']/,
  /(?:from|import) ["']@react-native[\w-]*\/[^"']*["']/,
];

// The per-platform bindings of the native layer's system controls.
const NATIVE_BINDING_DIRS = ["native-ios", "native-android"] as const;

// dev-console.ts (console wrapper) and server-clock.ts (clock offset) are dependency-free,
// safe in server bundles.
const HEADLESS_ALLOWED_LEAF = /(?:^|\/)(?:dev-console|server-clock)(?:\.ts)?$/;

const RELATIVE_SPECIFIER = /from ["'](\.\.?\/[^"']*)["']/;

// Runtime symbols that mean DOM/browser. `\b` prevents substring matches
// (e.g. "origin" not matched as "origin.foo"). This is a coarse guard — a
// ts-morph-based check would be more precise, but not worth the effort here.
const FORBIDDEN_SYMBOLS = [
  /\bwindow\s*\./,
  /\bdocument\s*\./,
  /\blocation\s*\./,
  /\bhistory\s*\./,
  /\blocalStorage\b/,
  /\bsessionStorage\b/,
  /\bnavigator\s*\./,
  /\bEventSource\b/,
  /(?<![.\w])fetch\s*\(/,
  /\bHTMLElement\b/,
  /\bcreateRoot\b/,
];

// JSX elements with a lowercase name = HTML tags (React convention:
// lowercase = intrinsic DOM element, Capitalized = component). The shared
// renderer must not emit DOM tags — everything goes through primitives,
// which are platform-bound.
//
// Match: `<tagname` at the start of a JSX opening, with a lowercase letter.
// Ignored: fragment `<>`, components `<Capitalized`, attribute values like
// `<string>` in a type-annotation context (the regex only matches right
// after whitespace/newline/>, not after an identifier character).
const FORBIDDEN_JSX_TAG = /(^|\s|>|\()<([a-z][a-zA-Z0-9-]*)(?=[\s/>]|$)/g;
// JSX never sits inside a double-quoted string, but placeholders like "Input <kind>" do.
const DOUBLE_QUOTED_STRING = /"(?:[^"\\]|\\.)*"/g;

// A Tailwind arbitrary variant such as `[&>*]:pb-0` reaches into the DOM a web primitive renders;
// the shared layer expresses the same look as a typed primitive prop.
const ARBITRARY_SELECTOR_VARIANT = /\[&/;

// Array methods the phone's Hermes engine lacks (ES2023): the code runs there without a
// polyfill, so a call is a runtime TypeError that tsc (lib ES2023+) and the web build do not show.
// Array#with is left out on purpose: Temporal's .with({...}) in native/date-time-value.ts is indistinguishable by regex.
const HERMES_MISSING_ARRAY_METHODS =
  /\.(?:toSorted|toReversed|toSpliced|findLast|findLastIndex)\s*\(/;

// Subtrees of packages/renderer/src that carry only the import rules.
const IMPORT_RULES_ONLY_DIRS = ["headless", "flow-diagram", "live"] as const;

// The browser layer may import anything, so it is not scanned.
const UNSCANNED_TOP_LEVEL_DIRS = ["web"] as const;

type Violation = {
  readonly file: string;
  readonly line: number;
  readonly rule: string;
  readonly excerpt: string;
};

const RENDERER_SRC = `${path.sep}packages${path.sep}renderer${path.sep}src${path.sep}`;

// Absolute path of `packages/renderer/src/<dir>` containing `file`, or "" when it is elsewhere.
function rendererSrcSubdir(file: string, dir: string): string {
  const marker = `${RENDERER_SRC}${dir}${path.sep}`;
  const index = file.indexOf(marker);
  return index === -1 ? "" : file.slice(0, index + marker.length - 1);
}

function isInside(dir: string, target: string): boolean {
  return target === dir || target.startsWith(dir + path.sep);
}

function escapesHeadless(file: string, line: string): boolean {
  const headlessDir = rendererSrcSubdir(file, "headless");
  const specifier = RELATIVE_SPECIFIER.exec(line)?.[1];
  if (headlessDir === "" || specifier === undefined) return false;
  if (HEADLESS_ALLOWED_LEAF.test(specifier)) return false;
  return !isInside(headlessDir, path.resolve(path.dirname(file), specifier));
}

function isNativeLayer(file: string): boolean {
  return ["native", ...NATIVE_BINDING_DIRS].some((dir) => rendererSrcSubdir(file, dir) !== "");
}

function isSharedLayer(file: string): boolean {
  return (
    file.includes(RENDERER_SRC) &&
    ["headless", "live", "native", ...NATIVE_BINDING_DIRS, "web"].every(
      (dir) => rendererSrcSubdir(file, dir) === "",
    )
  );
}

function walk(dir: string, skippedDirs: readonly string[] = []): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__") continue;
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      if (skippedDirs.includes(entry.name)) continue;
      out.push(...walk(full));
      continue;
    }
    if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function importPatternsFor(file: string): readonly RegExp[] {
  return [
    ...FORBIDDEN_IMPORTS,
    ...(rendererSrcSubdir(file, "headless") !== "" ? HEADLESS_FORBIDDEN_IMPORTS : []),
    ...(isSharedLayer(file) ? SHARED_FORBIDDEN_IMPORTS : []),
    ...(isNativeLayer(file) ? NATIVE_FORBIDDEN_IMPORTS : []),
    ...(rendererSrcSubdir(file, "native") !== "" ? NATIVE_CORE_FORBIDDEN_IMPORTS : []),
  ];
}

function violatesImportRules(file: string, line: string): boolean {
  return (
    importPatternsFor(file).some((pattern) => pattern.test(line)) || escapesHeadless(file, line)
  );
}

function lineRuleNames(line: string): string[] {
  const unquoted = line.replace(DOUBLE_QUOTED_STRING, '""');
  const rules = [
    ...FORBIDDEN_SYMBOLS.filter((pattern) => pattern.test(line)).map(() => "forbidden-symbol"),
    ...Array.from(
      unquoted.matchAll(FORBIDDEN_JSX_TAG),
      (match) => `forbidden-jsx-tag (<${match[2]}>)`,
    ),
  ];
  if (HERMES_MISSING_ARRAY_METHODS.test(line)) {
    rules.push(
      "hermes-missing-array-method (ES2023 array method; use a spread copy with sort/reverse/splice, or find on a reversed copy)",
    );
  }
  if (ARBITRARY_SELECTOR_VARIANT.test(line)) {
    rules.push(
      "arbitrary-selector-variant (`[&…]` in the platform-neutral renderer layer; express it as a primitive prop)",
    );
  }
  return rules;
}

export function findViolations(file: string, root: string, importRulesOnly = false): Violation[] {
  const text = fs.readFileSync(file, "utf-8");
  const relativeFile = path.relative(root, file);
  return text.split("\n").flatMap((line, index) => {
    // Skip comments. Pure heuristic — multi-line block comments aren't
    // caught. Good enough for source that doesn't jsdoc-block-paste 'window.*' as prose.
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("*")) return [];

    const rules = violatesImportRules(file, line) ? ["forbidden-import"] : [];
    if (!importRulesOnly) rules.push(...lineRuleNames(line));
    return rules.map((rule) => ({
      file: relativeFile,
      line: index + 1,
      rule,
      excerpt: trimmed,
    }));
  });
}

function isImportRulesOnly(file: string): boolean {
  return IMPORT_RULES_ONLY_DIRS.some((dir) => rendererSrcSubdir(file, dir) !== "");
}

function findGameViolations(file: string, root: string): Violation[] {
  const isClient = file.includes(`${path.sep}src${path.sep}client${path.sep}`);
  const patterns = [...EXPO_IMPORTS, ...(isClient ? GAME_CLIENT_FORBIDDEN_IMPORTS : [])];
  return fs
    .readFileSync(file, "utf-8")
    .split("\n")
    .flatMap((line, index) => {
      const excerpt = line.trim();
      if (excerpt.startsWith("//") || excerpt.startsWith("*")) return [];
      if (!patterns.some((pattern) => pattern.test(line))) return [];
      const relativeFile = path.relative(root, file);
      return [{ file: relativeFile, line: index + 1, rule: "forbidden-import", excerpt }];
    });
}

export const check: RepoCheck = {
  name: "Renderer-Boundaries Guard",
  hint: "@cosmicdrift/kumiko-renderer must not use DOM/browser/platform APIs. Browser code belongs in packages/renderer/src/web; src/native may not import Expo, DOM libraries or src/web. The game packages may not import Expo, their client folders no react or react-native.",
  run(roots) {
    const frameworkRoots = roots.filter((r) => r.kind === "framework");
    const existingSrcDirs = (packageName: string) =>
      frameworkRoots
        .map((r) => path.join(r.absPath, "packages", packageName, "src"))
        .filter((p) => fs.existsSync(p));
    const scanDirs = existingSrcDirs("renderer");
    const gameDirs = GAME_PACKAGES.flatMap(existingSrcDirs);
    if (scanDirs.length === 0 && gameDirs.length === 0) {
      return { violations: [], matchedFiles: 0, notApplicable: true };
    }
    const files = scanDirs.flatMap((dir) => walk(dir, UNSCANNED_TOP_LEVEL_DIRS));
    const root = frameworkRoots[0]?.absPath ?? process.cwd();
    const gameFiles = gameDirs.flatMap((dir) => walk(dir));
    const violations = [
      ...files.flatMap((file) => findViolations(file, root, isImportRulesOnly(file))),
      ...gameFiles.flatMap((file) => findGameViolations(file, root)),
    ].map((v) => ({ file: v.file, line: v.line, message: `[${v.rule}] ${v.excerpt}` }));
    return { violations, matchedFiles: files.length + gameFiles.length, notApplicable: false };
  },
};

if (import.meta.main) {
  const failed = reportResults(await runRepoChecks([check]));
  process.exit(failed > 0 ? 1 : 0);
}

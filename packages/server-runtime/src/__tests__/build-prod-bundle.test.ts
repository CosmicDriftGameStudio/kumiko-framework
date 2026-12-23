// Tests for build-prod-bundle: pure helpers (discovery, HTML injection, build id)
// plus the kumiko.assets copy step, which runs buildProdBundle itself against a
// minimal temp app (no client entries, stylesheet: false).
//
// The full Bun.build + Tailwind pipeline is not exercised here; CI covers it
// with `bun run build` on the showcase app, the more honest smoke test.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  buildProdBundle,
  type ClientEntry,
  type ClientEntryDeclaration,
  computeBuildId,
  discoverHtmlTemplate,
  formatBuildResult,
  injectAssetTags,
  isEntryOutputFor,
  readClientEntriesConfig,
  resolveClientEntries,
} from "../build-prod-bundle.ts";
import { BUNDLED_ASSETS_DIST_DIR } from "../bundled-assets.ts";

// Synthetic single-entry: injectAssetTags only needs the shape, not a
// resolveClientEntries round-trip.
function clientEntry(): ClientEntry {
  return {
    name: "client",
    sourceFile: "src/client.tsx",
    manifestKey: "client.js",
    htmlPath: "index.html",
  };
}

function namedEntry(name: string): ClientEntry {
  return {
    name,
    sourceFile: `src/client-${name}.tsx`,
    manifestKey: `client-${name}.js`,
    htmlPath: name === "public" ? "index.html" : `${name}.html`,
  };
}

let workDir = "";

beforeEach(async () => {
  workDir = await mkdtemp(join(tmpdir(), "kumiko-build-test-"));
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, JSON.stringify(value));
}

async function touch(...paths: readonly string[]): Promise<void> {
  for (const path of paths) {
    await mkdir(dirname(join(workDir, path)), { recursive: true });
    await writeFile(join(workDir, path), `// ${path}`);
  }
}

const declaration = (
  name: string,
  sourceFile: string,
  htmlPath?: string,
): ClientEntryDeclaration => ({ name, sourceFile, ...(htmlPath !== undefined && { htmlPath }) });

const resolveDeclared = (...clientEntries: ClientEntryDeclaration[]) =>
  resolveClientEntries(workDir, { clientEntries });

describe("build-prod-bundle/discovery (convention mode)", () => {
  test("resolveClientEntries finds single-mode src/client.tsx when nothing is declared", async () => {
    await touch("src/client.tsx");

    expect(resolveClientEntries(workDir, {})).toMatchObject([
      { name: "client", manifestKey: "client.js", htmlPath: "index.html" },
    ]);
  });

  test("resolveClientEntries returns an empty array when nothing exists and nothing is declared", () => {
    expect(resolveClientEntries(workDir, {})).toEqual([]);
  });

  // Regression: a plain module named client-<suffix>.tsx next to src/client.tsx stays a module
  // (single mode wins outright).
  test("src/client.tsx alongside src/client-utils.tsx → exactly one entry, no error", async () => {
    await touch("src/client.tsx", "src/client-utils.tsx");

    expect(resolveClientEntries(workDir, {})).toMatchObject([{ name: "client" }]);
  });

  test("src/client-admin.tsx without a declaration and without src/client.tsx → no entries, no error", async () => {
    await touch("src/client-admin.tsx");

    expect(resolveClientEntries(workDir, {})).toEqual([]);
  });

  test.each([
    ["finds index.html in cwd", ["index.html"], "index.html"],
    ["finds public/index.html as a fallback", ["public/index.html"], "public/index.html"],
    [
      "prefers cwd-index.html over public/index.html",
      ["index.html", "public/index.html"],
      "index.html",
    ],
  ])("discoverHtmlTemplate %s", async (_label, files, expected) => {
    await touch(...files);

    expect(discoverHtmlTemplate(workDir)).toBe(join(workDir, expected));
  });

  test("discoverHtmlTemplate returns undefined when nothing exists", () => {
    expect(existsSync(workDir)).toBe(true);
    expect(discoverHtmlTemplate(workDir)).toBeUndefined();
  });
});

describe("build-prod-bundle/resolveClientEntries (declared)", () => {
  test("clientEntry → single entry named 'client'", async () => {
    await touch("src/main.tsx");

    expect(resolveClientEntries(workDir, { clientEntry: "./src/main.tsx" })).toMatchObject([
      {
        name: "client",
        manifestKey: "client.js",
        sourceFile: join(workDir, "src/main.tsx"),
        htmlPath: "index.html",
      },
    ]);
  });

  test("clientEntry: sourceFile does not exist → throws", () => {
    expect(() => resolveClientEntries(workDir, { clientEntry: "./src/missing.tsx" })).toThrow(
      /kumiko\.clientEntry.*does not exist/s,
    );
  });

  test("clientEntry with non-source extension throws even when the file exists", async () => {
    await touch("src/app.json");

    expect(() => resolveClientEntries(workDir, { clientEntry: "./src/app.json" })).toThrow(
      /kumiko\.clientEntry "\.\/src\/app\.json" must point to a \.ts, \.tsx, \.js or \.jsx file/,
    );
  });

  test("clientEntry and clientEntries at the same time → mutual-exclusion error", async () => {
    await touch("src/main.tsx", "src/client-admin.tsx");

    expect(() =>
      resolveClientEntries(workDir, {
        clientEntry: "./src/main.tsx",
        clientEntries: [declaration("admin", "./src/client-admin.tsx")],
      }),
    ).toThrow(/mutually exclusive/);
  });

  test("clientEntries: leeres Array → throws", () => {
    expect(() => resolveDeclared()).toThrow(/"kumiko\.clientEntries" is empty/);
  });

  test.each([
    ["invalid name (leading uppercase letter)", "Admin"],
    ["name containing '..'", "../x"],
  ])("clientEntries: %s → throws", async (_label, name) => {
    await touch("src/client-admin.tsx");

    expect(() => resolveDeclared(declaration(name, "./src/client-admin.tsx"))).toThrow(
      /invalid "kumiko\.clientEntries\[\]\.name"/,
    );
  });

  test.each([
    ["sourceFile escaping cwd via '..'", "../outside.tsx"],
    ["absolute sourceFile outside cwd", "/etc/passwd"],
  ])("clientEntries: %s → throws", (_label, sourceFile) => {
    expect(() => resolveDeclared(declaration("admin", sourceFile))).toThrow(
      /resolves outside the app root/,
    );
  });

  test("clientEntries: htmlPath escaping cwd → throws", async () => {
    await touch("src/client-admin.tsx");

    expect(() =>
      resolveDeclared(declaration("admin", "./src/client-admin.tsx", "../outside.html")),
    ).toThrow(/resolves outside the app root/);
  });

  test("clientEntries: sourceFile does not exist → throws", () => {
    expect(() => resolveDeclared(declaration("admin", "./src/client-admin.tsx"))).toThrow(
      /sourceFile ".*" does not exist/,
    );
  });

  test("clientEntries: sourceFile with non-source extension throws even when the file exists", async () => {
    await touch("src/client-admin.css");

    expect(() => resolveDeclared(declaration("admin", "./src/client-admin.css"))).toThrow(
      /kumiko\.clientEntries\["admin"\]\.sourceFile "\.\/src\/client-admin\.css" must point to a \.ts, \.tsx, \.js or \.jsx file/,
    );
  });

  test("clientEntries: htmlPath with non-html extension throws", async () => {
    await touch("src/client-admin.tsx");

    expect(() =>
      resolveDeclared(declaration("admin", "./src/client-admin.tsx", "./public/manifest.json")),
    ).toThrow(
      /kumiko\.clientEntries\["admin"\]\.htmlPath "\.\/public\/manifest\.json" must point to an \.html file/,
    );
  });

  test("clientEntries: doppelter name → throws", async () => {
    await touch("src/client-admin.tsx", "src/client-admin2.tsx");

    expect(() =>
      resolveDeclared(
        declaration("admin", "./src/client-admin.tsx"),
        declaration("admin", "./src/client-admin2.tsx"),
      ),
    ).toThrow(/duplicate "kumiko\.clientEntries\[\]\.name" "admin"/);
  });

  test("clientEntries: two entries with the same html-basename (default 'public' vs. explicit) → throws", async () => {
    await touch("src/client-public.tsx", "src/client-legacy.tsx");

    expect(() =>
      resolveDeclared(
        declaration("public", "./src/client-public.tsx"),
        declaration("legacy", "./src/client-legacy.tsx", "./index.html"),
      ),
    ).toThrow(/resolve to the same HTML output file "index\.html"/);
  });

  test("clientEntries: two entries with identical source-basename → throws", async () => {
    await touch("src/admin/index.tsx", "src/public/index.tsx");

    expect(() =>
      resolveDeclared(
        declaration("admin", "./src/admin/index.tsx", "./admin.html"),
        declaration("public", "./src/public/index.tsx"),
      ),
    ).toThrow(/share the source basename "index"/);
  });

  test("publicstatus-Shape: public without htmlPath, admin/auth with explicit htmlPath", async () => {
    await touch("public/admin.html", "public/auth.html");
    await touch("src/client-public.tsx", "src/client-admin.tsx", "src/client-auth.tsx");

    const entries = resolveDeclared(
      declaration("public", "./src/client-public.tsx"),
      declaration("admin", "./src/client-admin.tsx", "./public/admin.html"),
      declaration("auth", "./src/client-auth.tsx", "./public/auth.html"),
    );

    expect(entries).toMatchObject([
      {
        name: "admin",
        manifestKey: "client-admin.js",
        htmlPath: join(workDir, "public/admin.html"),
      },
      { name: "auth", htmlPath: join(workDir, "public/auth.html") },
      { name: "public", manifestKey: "client-public.js", htmlPath: "index.html" },
    ]);
  });

  test("show-pony-Shape: admin and public both with explicit htmlPath", async () => {
    await touch("public/admin.html", "public/index.html");
    await touch("src/client-admin.tsx", "src/client-public.tsx");

    const entries = resolveDeclared(
      declaration("admin", "./src/client-admin.tsx", "./public/admin.html"),
      declaration("public", "./src/client-public.tsx", "./public/index.html"),
    );

    expect(entries).toMatchObject([
      { manifestKey: "client-admin.js", htmlPath: join(workDir, "public/admin.html") },
      { manifestKey: "client-public.js", htmlPath: join(workDir, "public/index.html") },
    ]);
  });

  test("offlot-app-Shape: only entry 'app' with explicit htmlPath", async () => {
    await touch("public/app.html", "src/client-app.tsx");

    const entries = resolveDeclared(
      declaration("app", "./src/client-app.tsx", "./public/app.html"),
    );

    expect(entries).toMatchObject([
      { manifestKey: "client-app.js", htmlPath: join(workDir, "public/app.html") },
    ]);
  });
});

describe("build-prod-bundle/readClientEntriesConfig", () => {
  const writePackage = (kumiko?: unknown) =>
    writeJson(join(workDir, "package.json"), { name: "app", kumiko });

  test("no package.json → {}", () => {
    expect(readClientEntriesConfig(workDir)).toEqual({});
  });

  test("package.json without a kumiko block → {}", async () => {
    await writePackage();

    expect(readClientEntriesConfig(workDir)).toEqual({});
  });

  test("valides kumiko.clientEntry", async () => {
    await writePackage({ clientEntry: "./src/client.tsx" });

    expect(readClientEntriesConfig(workDir)).toEqual({ clientEntry: "./src/client.tsx" });
  });

  test("valides kumiko.clientEntries", async () => {
    const declared = [
      declaration("public", "./src/client-public.tsx"),
      declaration("admin", "./src/client-admin.tsx", "./public/admin.html"),
    ];
    await writePackage({ clientEntries: declared });

    expect(readClientEntriesConfig(workDir)).toEqual({ clientEntries: declared });
  });

  test.each([
    ["clientEntry is not a string", { clientEntry: 42 }, /"kumiko\.clientEntry" must be a string/],
    [
      "clientEntries is not an array",
      { clientEntries: { name: "admin" } },
      /"kumiko\.clientEntries" must be an array/,
    ],
    [
      "clientEntries[] without sourceFile",
      { clientEntries: [{ name: "admin" }] },
      /"kumiko\.clientEntries\[0\]\.sourceFile" must be a non-empty string/,
    ],
    [
      "clientEntries[].htmlPath is not a string",
      { clientEntries: [{ name: "admin", sourceFile: "./src/client-admin.tsx", htmlPath: 1 }] },
      /"kumiko\.clientEntries\[0\]\.htmlPath" must be a string/,
    ],
  ])("kumiko.%s → throws", async (_label, kumiko, error) => {
    await writePackage(kumiko);

    expect(() => readClientEntriesConfig(workDir)).toThrow(error);
  });

  test("kaputtes JSON → throws", async () => {
    await writeFile(join(workDir, "package.json"), "{not json");

    expect(() => readClientEntriesConfig(workDir)).toThrow(/Invalid JSON/);
  });
});

const clientScript = `<script type="module" src="/client.js"></script>`;
const clientManifest = { "client.js": "/assets/client-abc.js" };

describe("build-prod-bundle/injectAssetTags", () => {
  test("replaces /client.js with hashed URL in script tag", () => {
    const html = `<html><body>${clientScript}</body></html>`;
    const result = injectAssetTags(html, clientManifest, clientEntry());

    expect(result).toContain('src="/assets/client-abc.js"');
    expect(result).not.toContain('src="/client.js"');
  });

  test("replaces /styles.css with hashed URL in link tag", () => {
    const html = `<html><head><link rel="stylesheet" href="/styles.css" /></head><body></body></html>`;
    const manifest = { "styles.css": "/assets/styles-def456.css" };
    const result = injectAssetTags(html, manifest, clientEntry());

    expect(result).toContain('href="/assets/styles-def456.css"');
    expect(result).not.toContain('href="/styles.css"');
  });

  test.each<[string, string, Record<string, string>, RegExp, RegExp]>([
    [
      "/client.js",
      `<html><body><div id="root"></div></body></html>`,
      clientManifest,
      /keinen Entry-Tag für \/client\.js/,
      /<script type="module" src="\/client\.js"><\/script>/,
    ],
    [
      "/styles.css",
      `<html><head><title>App</title></head><body></body></html>`,
      { "styles.css": "/assets/styles-xyz.css" },
      /keinen Entry-Tag für \/styles\.css/,
      /<link rel="stylesheet" href="\/styles\.css" \/>/,
    ],
  ])(
    "throws with an instruction when the %s placeholder is missing",
    (_asset, html, manifest, missing, instruction) => {
      const inject = () => injectAssetTags(html, manifest, clientEntry());

      expect(inject).toThrow(missing);
      expect(inject).toThrow(instruction);
    },
  );

  test("is idempotent — a second injection into already replaced HTML changes nothing", () => {
    const html = `<html><body>${clientScript}</body></html>`;
    const first = injectAssetTags(html, clientManifest, clientEntry());
    const second = injectAssetTags(first, clientManifest, clientEntry());

    expect(first).toBe(second);
    expect(first).toContain('src="/assets/client-abc.js"');
  });

  test("does not change the template without client/styles in the manifest", () => {
    const html = `<html><body>Hello</body></html>`;

    expect(injectAssetTags(html, {}, clientEntry())).toBe(html);
  });

  test("handles multiple script tags and replaces only /client.js", () => {
    const html = `<html><body>
      <script>console.log("inline");</script>
      ${clientScript}
    </body></html>`;
    const result = injectAssetTags(html, clientManifest, clientEntry());

    expect(result).toContain('console.log("inline")');
    expect(result).toContain('src="/assets/client-abc.js"');
    expect(result).not.toContain('src="/client.js"');
  });

  test("multi-mode: admin entry replaces only /client-admin.js, leaving /client-public.js untouched", () => {
    const html = `<html><body>
      <script type="module" src="/client-admin.js"></script>
      <script type="module" src="/client-public.js"></script>
    </body></html>`;
    const manifest = {
      "client-admin.js": "/assets/client-admin-aaa.js",
      "client-public.js": "/assets/client-public-bbb.js",
    };
    const result = injectAssetTags(html, manifest, namedEntry("admin"));

    expect(result).toContain('src="/assets/client-admin-aaa.js"');
    // The public bundle remains untouched because admin.html loads only its own bundle.
    expect(result).toContain('src="/client-public.js"');
    expect(result).not.toContain('src="/client-admin.js"');
  });

  test("multi-mode: error message names the correct template name", () => {
    const html = `<html><body>no admin script</body></html>`;
    const manifest = { "client-admin.js": "/assets/client-admin-x.js" };

    expect(() => injectAssetTags(html, manifest, namedEntry("admin"))).toThrow(
      /admin\.html hat keinen Entry-Tag für \/client-admin\.js/,
    );
  });
});

describe("build-prod-bundle/computeBuildId", () => {
  test("identisches Manifest → gleiche id", () => {
    const manifest = {
      "client.js": "/assets/client-abc.js",
      "styles.css": "/assets/styles-xyz.css",
    };
    expect(computeBuildId(manifest)).toBe(computeBuildId({ ...manifest }));
  });

  test("Key order does not matter — only the URL values count", () => {
    const a = { "client.js": "/assets/client-abc.js", "styles.css": "/assets/styles-xyz.css" };
    const b = { "styles.css": "/assets/styles-xyz.css", "client.js": "/assets/client-abc.js" };
    expect(computeBuildId(a)).toBe(computeBuildId(b));
  });

  test("changed asset (new hash) → different id", () => {
    const before = { "client.js": "/assets/client-abc.js" };
    const after = { "client.js": "/assets/client-def.js" };
    expect(computeBuildId(before)).not.toBe(computeBuildId(after));
  });

  test("12 Hex-Zeichen", () => {
    expect(computeBuildId({ "client.js": "/assets/client-abc.js" })).toMatch(/^[0-9a-f]{12}$/);
  });
});

describe("build-prod-bundle/injectAssetTags build-info", () => {
  const inject = (head: string, buildInfo?: Parameters<typeof injectAssetTags>[3]) =>
    injectAssetTags(
      `<html><head>${head}</head><body>${clientScript}</body></html>`,
      clientManifest,
      clientEntry(),
      buildInfo,
    );

  test("adds kumiko-build meta before </head> when buildInfo is set, without an inline script", () => {
    const result = inject("<title>x</title>", {
      id: "deadbeef0000",
      builtAt: "2026-06-18T12:00:00.000Z",
    });

    expect(result).toContain(
      '<meta name="kumiko-build" content="deadbeef0000" data-built-at="2026-06-18T12:00:00.000Z" />',
    );
    expect(result.indexOf("kumiko-build")).toBeLessThan(result.indexOf("</head>"));
    expect(result).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
  });

  test("escaped build-info values in the meta attributes", () => {
    const result = inject("", { id: 'x"><script>alert(1)</script>', builtAt: "a&b" });

    expect(result).not.toContain("<script>alert");
    expect(result).toContain('content="x&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"');
    expect(result).toContain('data-built-at="a&amp;b"');
  });

  test("without buildInfo, no kumiko-build meta", () => {
    expect(inject("")).not.toContain("kumiko-build");
  });
});

describe("build-prod-bundle/formatBuildResult", () => {
  test("lists outDir, duration, and every manifest entry", () => {
    const out = formatBuildResult(
      {
        outDir: "dist",
        manifest: {
          "client.js": "/assets/client-abc.js",
          "styles.css": "/assets/styles-xyz.css",
        },
      },
      42,
    );
    expect(out).toContain("dist");
    expect(out).toContain("42ms");
    expect(out).toContain("client.js");
    expect(out).toContain("/assets/client-abc.js");
    expect(out).toContain("styles.css");
    expect(out).toContain("/assets/styles-xyz.css");
  });

  test("empty manifest still prints the success line", () => {
    const out = formatBuildResult({ outDir: "dist-server", manifest: {} }, 1);
    expect(out).toContain("dist-server");
    expect(out).toContain("1ms");
  });
});

describe("build-prod-bundle/discovery edges", () => {
  test("resolveClientEntries accepts src/client.ts (no x)", async () => {
    await touch("src/client.ts");
    const entries = resolveClientEntries(workDir, {});
    expect(entries).toMatchObject([{ name: "client" }]);
    expect(entries[0]?.sourceFile.endsWith("src/client.ts")).toBe(true);
  });

  test("resolveClientEntries ignores non-matching legacy client-* names (no migration error)", async () => {
    // Uppercase / leading digit / underscore violate ^client-([a-z][a-z0-9-]*)\.tsx?$
    await touch("src/client-Admin.tsx", "src/client-1bad.tsx", "src/client_admin.tsx");
    expect(resolveClientEntries(workDir, {})).toEqual([]);
  });
});

describe("buildProdBundle missing HTML template", () => {
  test("a multi-entry names its source file and the kumiko.clientEntries declaration", async () => {
    await touch("src/client-features.tsx");
    const build = buildProdBundle({
      cwd: workDir,
      stylesheet: false,
      clientEntries: [declaration("features", "./src/client-features.tsx")],
    });

    await expect(build).rejects.toThrow(/src\/client-features\.tsx/);
    await expect(build).rejects.toThrow(/kumiko\.clientEntries/);
    await expect(build).rejects.toThrow(/Entry "features"/);
  });

  test("single-mode entry gets no declaration hint", async () => {
    await touch("src/client.tsx");
    const build = buildProdBundle({
      cwd: workDir,
      stylesheet: false,
      clientEntry: "./src/client.tsx",
    });

    await expect(build).rejects.toThrow(/src\/client\.tsx/);
    await expect(build).rejects.not.toThrow(/kumiko\.clientEntries/);
  });
});

describe("build-prod-bundle/isEntryOutputFor", () => {
  test("matches only its own <base>-<hash>.js, not an entry whose base extends it", () => {
    expect(isEntryOutputFor("client-admin-a1B2c3.js", "client-admin")).toBe(true);
    expect(isEntryOutputFor("client-admin-legacy-a1B2c3.js", "client-admin")).toBe(false);
    expect(isEntryOutputFor("client-admin-legacy-a1B2c3.js", "client-admin-legacy")).toBe(true);
  });
});

describe("buildProdBundle bundled assets (kumiko.assets)", () => {
  beforeEach(async () => {
    await mkdir(join(workDir, "public"), { recursive: true });
    await writeFile(join(workDir, "public/index.html"), "<!doctype html>");
    await mkdir(join(workDir, "fonts"), { recursive: true });
    await writeFile(join(workDir, "fonts/inter-bold.ttf"), "ttf-bytes");
  });

  async function declare(assets: unknown): Promise<void> {
    await writeJson(join(workDir, "package.json"), { name: "assets-app", kumiko: { assets } });
  }

  const build = () => buildProdBundle({ cwd: workDir, stylesheet: false });

  test("copies each declared asset into the non-served dist dir", async () => {
    await declare([{ name: "inter-bold.ttf", source: "fonts/inter-bold.ttf" }]);
    await build();
    const copied = join(workDir, "dist", BUNDLED_ASSETS_DIST_DIR, "inter-bold.ttf");
    expect(await readFile(copied, "utf8")).toBe("ttf-bytes");
  });

  test("a missing source file fails the build with the declared name", async () => {
    await declare([{ name: "gone.ttf", source: "fonts/gone.ttf" }]);
    await expect(build()).rejects.toThrow(/"gone\.ttf": source file not found/);
  });

  test("an invalid name fails the build", async () => {
    for (const name of ["../x.ttf", "a/b.ttf", "", ".hidden", "a..b"]) {
      await declare([{ name, source: "fonts/inter-bold.ttf" }]);
      await expect(build()).rejects.toThrow(/invalid asset name|must be a string/);
    }
  });

  test("duplicate names and a source escaping the package dir fail the build", async () => {
    await declare([
      { name: "a.ttf", source: "fonts/inter-bold.ttf" },
      { name: "a.ttf", source: "fonts/inter-bold.ttf" },
    ]);
    await expect(build()).rejects.toThrow(/duplicate/);

    await declare([{ name: "a.ttf", source: "../outside.ttf" }]);
    await expect(build()).rejects.toThrow(/escapes the package dir/);

    await declare([{ name: "a.ttf", source: join(workDir, "fonts/inter-bold.ttf") }]);
    await expect(build()).rejects.toThrow(/must be relative/);
  });
});

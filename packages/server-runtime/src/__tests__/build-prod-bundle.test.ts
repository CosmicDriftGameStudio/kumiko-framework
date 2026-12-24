// Tests for build-prod-bundle: pure helpers (discovery, HTML injection, build id)
// plus the kumiko.assets copy step, which runs buildProdBundle itself against a
// minimal temp app (no client entries, stylesheet: false).
//
// The full Bun.build + Tailwind pipeline is not exercised here; CI covers it
// with `bun run build` on the showcase app, the more honest smoke test.

import { beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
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
import { tempDirForEachTest } from "./captured-io.ts";

// Synthetic single-entry: injectAssetTags only needs the shape, not a
// resolveClientEntries round-trip.
const clientEntry: ClientEntry = {
  name: "client",
  sourceFile: "src/client.tsx",
  manifestKey: "client.js",
  htmlPath: "index.html",
};

const adminEntry: ClientEntry = {
  name: "admin",
  sourceFile: "src/client-admin.tsx",
  manifestKey: "client-admin.js",
  htmlPath: "admin.html",
};

const app = tempDirForEachTest();

function touch(...paths: readonly string[]): void {
  app.write(Object.fromEntries(paths.map((path) => [path, `// ${path}`])));
}

const writePackage = (kumiko?: unknown): void =>
  app.write({ "package.json": JSON.stringify({ name: "app", kumiko }) });

const declaration = (
  name: string,
  sourceFile: string,
  htmlPath?: string,
): ClientEntryDeclaration => ({ name, sourceFile, ...(htmlPath !== undefined && { htmlPath }) });

const resolveDeclared = (...clientEntries: ClientEntryDeclaration[]) =>
  resolveClientEntries(app.path(), { clientEntries });

describe("build-prod-bundle/discovery (convention mode)", () => {
  test("resolveClientEntries finds single-mode src/client.tsx when nothing is declared", () => {
    touch("src/client.tsx");

    expect(resolveClientEntries(app.path(), {})).toMatchObject([
      { name: "client", manifestKey: "client.js", htmlPath: "index.html" },
    ]);
  });

  test("resolveClientEntries accepts src/client.ts (no x)", () => {
    touch("src/client.ts");

    const entries = resolveClientEntries(app.path(), {});
    expect(entries).toMatchObject([{ name: "client" }]);
    expect(entries[0]?.sourceFile.endsWith("src/client.ts")).toBe(true);
  });

  // Regression: a plain module named client-<suffix>.tsx next to src/client.tsx stays a module
  // (single mode wins outright).
  test("src/client.tsx alongside src/client-utils.tsx → exactly one entry, no error", () => {
    touch("src/client.tsx", "src/client-utils.tsx");

    expect(resolveClientEntries(app.path(), {})).toMatchObject([{ name: "client" }]);
  });

  test.each<[string, string[]]>([
    ["an empty app", []],
    ["src/client-admin.tsx without a declaration", ["src/client-admin.tsx"]],
    [
      "client-* names with uppercase, leading digit or underscore",
      ["src/client-Admin.tsx", "src/client-1bad.tsx", "src/client_admin.tsx"],
    ],
  ])("resolveClientEntries: %s → no entries, no error", (_label, files) => {
    touch(...files);

    expect(resolveClientEntries(app.path(), {})).toEqual([]);
  });

  test.each([
    ["finds index.html in cwd", ["index.html"], "index.html"],
    ["finds public/index.html as a fallback", ["public/index.html"], "public/index.html"],
    [
      "prefers cwd-index.html over public/index.html",
      ["index.html", "public/index.html"],
      "index.html",
    ],
  ])("discoverHtmlTemplate %s", (_label, files, expected) => {
    touch(...files);

    expect(discoverHtmlTemplate(app.path())).toBe(app.path(expected));
  });

  test("discoverHtmlTemplate returns undefined when nothing exists", () => {
    expect(existsSync(app.path())).toBe(true);
    expect(discoverHtmlTemplate(app.path())).toBeUndefined();
  });
});

describe("build-prod-bundle/resolveClientEntries (declared)", () => {
  test("clientEntry → single entry named 'client'", () => {
    touch("src/main.tsx");

    expect(resolveClientEntries(app.path(), { clientEntry: "./src/main.tsx" })).toMatchObject([
      {
        name: "client",
        manifestKey: "client.js",
        sourceFile: app.path("src/main.tsx"),
        htmlPath: "index.html",
      },
    ]);
  });

  test("clientEntry: sourceFile does not exist → throws", () => {
    expect(() => resolveClientEntries(app.path(), { clientEntry: "./src/missing.tsx" })).toThrow(
      /kumiko\.clientEntry.*does not exist/s,
    );
  });

  test("clientEntry with non-source extension throws even when the file exists", () => {
    touch("src/app.json");

    expect(() => resolveClientEntries(app.path(), { clientEntry: "./src/app.json" })).toThrow(
      /kumiko\.clientEntry "\.\/src\/app\.json" must point to a \.ts, \.tsx, \.js or \.jsx file/,
    );
  });

  test("clientEntry and clientEntries at the same time → mutual-exclusion error", () => {
    touch("src/main.tsx", "src/client-admin.tsx");

    expect(() =>
      resolveClientEntries(app.path(), {
        clientEntry: "./src/main.tsx",
        clientEntries: [declaration("admin", "./src/client-admin.tsx")],
      }),
    ).toThrow(/mutually exclusive/);
  });

  test.each<[string, string[], ClientEntryDeclaration[], RegExp]>([
    ["empty array", [], [], /"kumiko\.clientEntries" is empty/],
    [
      "invalid name (leading uppercase letter)",
      ["src/client-admin.tsx"],
      [declaration("Admin", "./src/client-admin.tsx")],
      /invalid "kumiko\.clientEntries\[\]\.name"/,
    ],
    [
      "name containing '..'",
      ["src/client-admin.tsx"],
      [declaration("../x", "./src/client-admin.tsx")],
      /invalid "kumiko\.clientEntries\[\]\.name"/,
    ],
    [
      "sourceFile escaping cwd via '..'",
      [],
      [declaration("admin", "../outside.tsx")],
      /resolves outside the app root/,
    ],
    [
      "absolute sourceFile outside cwd",
      [],
      [declaration("admin", "/etc/passwd")],
      /resolves outside the app root/,
    ],
    [
      "htmlPath escaping cwd",
      ["src/client-admin.tsx"],
      [declaration("admin", "./src/client-admin.tsx", "../outside.html")],
      /resolves outside the app root/,
    ],
    [
      "sourceFile does not exist",
      [],
      [declaration("admin", "./src/client-admin.tsx")],
      /sourceFile ".*" does not exist/,
    ],
    [
      "existing sourceFile with non-source extension",
      ["src/client-admin.css"],
      [declaration("admin", "./src/client-admin.css")],
      /kumiko\.clientEntries\["admin"\]\.sourceFile "\.\/src\/client-admin\.css" must point to a \.ts, \.tsx, \.js or \.jsx file/,
    ],
    [
      "htmlPath with non-html extension",
      ["src/client-admin.tsx"],
      [declaration("admin", "./src/client-admin.tsx", "./public/manifest.json")],
      /kumiko\.clientEntries\["admin"\]\.htmlPath "\.\/public\/manifest\.json" must point to an \.html file/,
    ],
    [
      "duplicate name",
      ["src/client-admin.tsx", "src/client-admin2.tsx"],
      [
        declaration("admin", "./src/client-admin.tsx"),
        declaration("admin", "./src/client-admin2.tsx"),
      ],
      /duplicate "kumiko\.clientEntries\[\]\.name" "admin"/,
    ],
    [
      "two entries with the same html-basename (default 'public' vs. explicit)",
      ["src/client-public.tsx", "src/client-legacy.tsx"],
      [
        declaration("public", "./src/client-public.tsx"),
        declaration("legacy", "./src/client-legacy.tsx", "./index.html"),
      ],
      /resolve to the same HTML output file "index\.html"/,
    ],
    [
      "two entries with identical source-basename",
      ["src/admin/index.tsx", "src/public/index.tsx"],
      [
        declaration("admin", "./src/admin/index.tsx", "./admin.html"),
        declaration("public", "./src/public/index.tsx"),
      ],
      /share the source basename "index"/,
    ],
  ])("clientEntries: %s → throws", (_label, files, declared, error) => {
    touch(...files);

    expect(() => resolveDeclared(...declared)).toThrow(error);
  });

  test("publicstatus-Shape: public without htmlPath, admin/auth with explicit htmlPath", () => {
    touch("public/admin.html", "public/auth.html");
    touch("src/client-public.tsx", "src/client-admin.tsx", "src/client-auth.tsx");

    const entries = resolveDeclared(
      declaration("public", "./src/client-public.tsx"),
      declaration("admin", "./src/client-admin.tsx", "./public/admin.html"),
      declaration("auth", "./src/client-auth.tsx", "./public/auth.html"),
    );

    expect(entries).toMatchObject([
      {
        name: "admin",
        manifestKey: "client-admin.js",
        htmlPath: app.path("public/admin.html"),
      },
      { name: "auth", htmlPath: app.path("public/auth.html") },
      { name: "public", manifestKey: "client-public.js", htmlPath: "index.html" },
    ]);
  });

  test("show-pony-Shape: admin and public both with explicit htmlPath", () => {
    touch("public/admin.html", "public/index.html");
    touch("src/client-admin.tsx", "src/client-public.tsx");

    const entries = resolveDeclared(
      declaration("admin", "./src/client-admin.tsx", "./public/admin.html"),
      declaration("public", "./src/client-public.tsx", "./public/index.html"),
    );

    expect(entries).toMatchObject([
      { manifestKey: "client-admin.js", htmlPath: app.path("public/admin.html") },
      { manifestKey: "client-public.js", htmlPath: app.path("public/index.html") },
    ]);
  });

  test("offlot-app-Shape: only entry 'app' with explicit htmlPath", () => {
    touch("public/app.html", "src/client-app.tsx");

    const entries = resolveDeclared(
      declaration("app", "./src/client-app.tsx", "./public/app.html"),
    );

    expect(entries).toMatchObject([
      { manifestKey: "client-app.js", htmlPath: app.path("public/app.html") },
    ]);
  });
});

describe("build-prod-bundle/readClientEntriesConfig", () => {
  test("no package.json → {}", () => {
    expect(readClientEntriesConfig(app.path())).toEqual({});
  });

  test("package.json without a kumiko block → {}", () => {
    writePackage();

    expect(readClientEntriesConfig(app.path())).toEqual({});
  });

  test("valides kumiko.clientEntry", () => {
    writePackage({ clientEntry: "./src/client.tsx" });

    expect(readClientEntriesConfig(app.path())).toEqual({ clientEntry: "./src/client.tsx" });
  });

  test("valides kumiko.clientEntries", () => {
    const declared = [
      declaration("public", "./src/client-public.tsx"),
      declaration("admin", "./src/client-admin.tsx", "./public/admin.html"),
    ];
    writePackage({ clientEntries: declared });

    expect(readClientEntriesConfig(app.path())).toEqual({ clientEntries: declared });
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
  ])("kumiko.%s → throws", (_label, kumiko, error) => {
    writePackage(kumiko);

    expect(() => readClientEntriesConfig(app.path())).toThrow(error);
  });

  test("kaputtes JSON → throws", () => {
    app.write({ "package.json": "{not json" });

    expect(() => readClientEntriesConfig(app.path())).toThrow(/Invalid JSON/);
  });
});

const clientScript = `<script type="module" src="/client.js"></script>`;
const clientManifest = { "client.js": "/assets/client-abc.js" };

describe("build-prod-bundle/injectAssetTags", () => {
  test("replaces /client.js with hashed URL in script tag", () => {
    const html = `<html><body>${clientScript}</body></html>`;
    const result = injectAssetTags(html, clientManifest, clientEntry);

    expect(result).toContain('src="/assets/client-abc.js"');
    expect(result).not.toContain('src="/client.js"');
  });

  test("replaces /styles.css with hashed URL in link tag", () => {
    const html = `<html><head><link rel="stylesheet" href="/styles.css" /></head><body></body></html>`;
    const manifest = { "styles.css": "/assets/styles-def456.css" };
    const result = injectAssetTags(html, manifest, clientEntry);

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
      const inject = () => injectAssetTags(html, manifest, clientEntry);

      expect(inject).toThrow(missing);
      expect(inject).toThrow(instruction);
    },
  );

  test("is idempotent — a second injection into already replaced HTML changes nothing", () => {
    const html = `<html><body>${clientScript}</body></html>`;
    const first = injectAssetTags(html, clientManifest, clientEntry);
    const second = injectAssetTags(first, clientManifest, clientEntry);

    expect(first).toBe(second);
    expect(first).toContain('src="/assets/client-abc.js"');
  });

  test("does not change the template without client/styles in the manifest", () => {
    const html = `<html><body>Hello</body></html>`;

    expect(injectAssetTags(html, {}, clientEntry)).toBe(html);
  });

  test("handles multiple script tags and replaces only /client.js", () => {
    const html = `<html><body>
      <script>console.log("inline");</script>
      ${clientScript}
    </body></html>`;
    const result = injectAssetTags(html, clientManifest, clientEntry);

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
    const result = injectAssetTags(html, manifest, adminEntry);

    expect(result).toContain('src="/assets/client-admin-aaa.js"');
    // The public bundle remains untouched because admin.html loads only its own bundle.
    expect(result).toContain('src="/client-public.js"');
    expect(result).not.toContain('src="/client-admin.js"');
  });

  test("multi-mode: error message names the correct template name", () => {
    const html = `<html><body>no admin script</body></html>`;
    const manifest = { "client-admin.js": "/assets/client-admin-x.js" };

    expect(() => injectAssetTags(html, manifest, adminEntry)).toThrow(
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
      clientEntry,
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

describe("buildProdBundle missing HTML template", () => {
  test("a multi-entry names its source file and the kumiko.clientEntries declaration", async () => {
    touch("src/client-features.tsx");
    const build = buildProdBundle({
      cwd: app.path(),
      stylesheet: false,
      clientEntries: [declaration("features", "./src/client-features.tsx")],
    });

    await expect(build).rejects.toThrow(/src\/client-features\.tsx/);
    await expect(build).rejects.toThrow(/kumiko\.clientEntries/);
    await expect(build).rejects.toThrow(/Entry "features"/);
  });

  test("single-mode entry gets no declaration hint", async () => {
    touch("src/client.tsx");
    const build = buildProdBundle({
      cwd: app.path(),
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
  const asset = (name: string, source = "fonts/inter-bold.ttf") => ({ name, source });

  function buildWithAssets(...assets: ReturnType<typeof asset>[]) {
    writePackage({ assets });
    return buildProdBundle({ cwd: app.path(), stylesheet: false });
  }

  beforeEach(() => {
    app.write({ "public/index.html": "<!doctype html>", "fonts/inter-bold.ttf": "ttf-bytes" });
  });

  test("copies each declared asset into the non-served dist dir", async () => {
    await buildWithAssets(asset("inter-bold.ttf"));
    const copied = app.path("dist", BUNDLED_ASSETS_DIST_DIR, "inter-bold.ttf");
    expect(readFileSync(copied, "utf8")).toBe("ttf-bytes");
  });

  test.each([["../x.ttf"], ["a/b.ttf"], [""], [".hidden"], ["a..b"]])(
    "the invalid name '%s' fails the build",
    async (name) => {
      await expect(buildWithAssets(asset(name))).rejects.toThrow(
        /invalid asset name|must be a string/,
      );
    },
  );

  test("a missing source file fails the build with the declared name", async () => {
    await expect(buildWithAssets(asset("gone.ttf", "fonts/gone.ttf"))).rejects.toThrow(
      /"gone\.ttf": source file not found/,
    );
  });

  test("duplicate names fail the build", async () => {
    await expect(buildWithAssets(asset("a.ttf"), asset("a.ttf"))).rejects.toThrow(/duplicate/);
  });

  test("a source outside the package dir fails the build", async () => {
    await expect(buildWithAssets(asset("a.ttf", "../outside.ttf"))).rejects.toThrow(
      /escapes the package dir/,
    );
    const absolute = app.path("fonts/inter-bold.ttf");
    await expect(buildWithAssets(asset("a.ttf", absolute))).rejects.toThrow(/must be relative/);
  });
});

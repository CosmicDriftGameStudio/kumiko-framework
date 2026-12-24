import { beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { buildProdBundle, collectBuildScriptHashes } from "../build-prod-bundle.ts";
import { CSP_HASHES_FILE, inlineScriptHashes, parseCspHashes } from "../csp-hashes.ts";
import {
  buildStaticFallback,
  resolveCspScriptHashes,
  resolveHostDispatchScriptHashes,
} from "../run-prod-app-static-files.ts";
import { buildDefaultCsp, withSecurityHeaders } from "../security-headers.ts";
import {
  captureConsoleForEachTest,
  noRouteMatchedResponse,
  tempDirForEachTest,
} from "./captured-io.ts";

const output = captureConsoleForEachTest();
const dir = tempDirForEachTest();

const BUILD_HASH = `sha256-${"A".repeat(43)}=`;

const sha256Of = (content: string): string =>
  `sha256-${createHash("sha256").update(content, "utf8").digest("base64")}`;

describe("inlineScriptHashes", () => {
  test("hashes the exact inline content, skips src scripts and data blocks", () => {
    const inline = "document.documentElement.dataset.theme = 'dark';";
    const html = [
      `<script>${inline}</script>`,
      `<script type="module" src="/client.js"></script>`,
      `<script type="application/ld+json">{"a":1}</script>`,
      `<script type="module">import "/x.js"</script>`,
      `<script></script>`,
    ].join("\n");
    expect(inlineScriptHashes(html)).toEqual([sha256Of(inline), sha256Of(`import "/x.js"`)]);
  });

  test("a > inside a quoted attribute value does not truncate the hashed content", () => {
    const inline = "window.x = 1;";
    const html = `<script data-cfg="a>b" data-other='c>d'>${inline}</script>`;
    expect(inlineScriptHashes(html)).toEqual([sha256Of(inline)]);
  });
});

describe("parseCspHashes", () => {
  test("accepts a list of sha256 hashes", () => {
    expect(parseCspHashes(JSON.stringify({ scriptSrc: [BUILD_HASH] }))).toEqual({
      kind: "found",
      scriptSrc: [BUILD_HASH],
    });
  });

  test.each([
    ["a CSP keyword", JSON.stringify({ scriptSrc: ["'unsafe-inline'"] })],
    ["a keyword behind a hash", JSON.stringify({ scriptSrc: ["sha256-x' 'unsafe-inline"] })],
    ["broken json", "{not json"],
  ])("rejects %s", (_name, content) => {
    expect(parseCspHashes(content).kind).toBe("invalid");
  });
});

describe("resolveCspScriptHashes", () => {
  test("warns about a missing file and returns no hashes", async () => {
    expect(await resolveCspScriptHashes(dir.path(), undefined)).toEqual([]);
    expect(output.lines.warn).toEqual([expect.stringContaining(CSP_HASHES_FILE)]);
  });

  test("opting out of the default CSP or having no staticDir stays silent", async () => {
    expect(await resolveCspScriptHashes(dir.path(), { csp: false })).toEqual([]);
    expect(await resolveCspScriptHashes(dir.path(), { csp: "default-src 'self'" })).toEqual([]);
    expect(await resolveCspScriptHashes(dir.path(), false)).toEqual([]);
    expect(await resolveCspScriptHashes(undefined, undefined)).toEqual([]);
    expect(output.lines.warn).toHaveLength(0);
  });

  test("warns about an invalid file", async () => {
    dir.write({ [CSP_HASHES_FILE]: "{not json" });
    expect(await resolveCspScriptHashes(dir.path(), undefined)).toEqual([]);
    expect(output.lines.warn[0]).toContain("is invalid");
  });

  test("unions csp-hashes.json with the inline scripts of html found in staticDir", async () => {
    const bootScript = "window.__lightbox = true;";
    dir.write({
      [CSP_HASHES_FILE]: JSON.stringify({ scriptSrc: [BUILD_HASH] }),
      "pages/en/landing.html": `<!doctype html><html><body><script>${bootScript}</script></body></html>`,
    });
    expect(await resolveCspScriptHashes(dir.path(), undefined)).toEqual(
      [BUILD_HASH, sha256Of(bootScript)].sort(),
    );
  });

  test("finds boot-rendered html even when kumiko build wrote no csp-hashes.json", async () => {
    const bootScript = "window.__only = 1;";
    dir.write({ "page.html": `<html><script>${bootScript}</script></html>` });
    expect(await resolveCspScriptHashes(dir.path(), undefined)).toEqual([sha256Of(bootScript)]);
  });
});

describe("build output to CSP header", () => {
  test("inline scripts of templates and public html end up in csp-hashes.json and the header", async () => {
    const themeScript = "try{document.documentElement.dataset.theme=localStorage.theme}catch(e){}";
    const landingScript = "window.__landing = true;";
    dir.write({
      "package.json": `{"name":"csp-fixture","private":true}`,
      "src/client.ts": `console.log("hi");`,
      "public/index.html": `<!doctype html><html><head><script>${themeScript}</script></head><body><script type="module" src="/client.js"></script></body></html>`,
      "public/landing.html": `<!doctype html><html><body><script>${landingScript}</script></body></html>`,
    });

    await buildProdBundle({ cwd: dir.path(), stylesheet: false });

    const dist = dir.path("dist");
    const expected = [sha256Of(themeScript), sha256Of(landingScript)].sort();
    expect(JSON.parse(await readFile(dir.path("dist", CSP_HASHES_FILE), "utf8"))).toEqual({
      scriptSrc: expected,
    });
    expect(collectBuildScriptHashes(dist).scriptSrc).toEqual(expected);

    const hashes = await resolveCspScriptHashes(dist, undefined);
    const res = await withSecurityHeaders(
      () => new Response("ok"),
      undefined,
      hashes,
    )(new Request("http://localhost/"));
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain(`'${sha256Of(themeScript)}'`);
    expect(csp).toContain(`'${sha256Of(landingScript)}'`);
  });
});

describe("hostDispatch csp hashes", () => {
  beforeEach(() => {
    dir.write({
      [CSP_HASHES_FILE]: JSON.stringify({ scriptSrc: [BUILD_HASH] }),
      "tenant.html": "<!doctype html><html><body>ok</body></html>",
    });
  });

  test("reads the build hashes even when securityHeaders.csp is a custom string", async () => {
    const custom = { csp: "default-src 'self'" };
    expect(await resolveHostDispatchScriptHashes(dir.path(), custom, [])).toEqual([BUILD_HASH]);
    expect(await resolveHostDispatchScriptHashes(dir.path(), undefined, [BUILD_HASH])).toEqual([
      BUILD_HASH,
    ]);
  });

  test("a per-host csp built from deps.cspScriptHashes carries the sha256 source", async () => {
    const hashes = await resolveHostDispatchScriptHashes(dir.path(), { csp: false }, []);
    const handler = buildStaticFallback(
      noRouteMatchedResponse,
      dir.path(),
      (_req, deps) => ({
        kind: "html",
        file: "tenant.html",
        csp: buildDefaultCsp(deps.cspScriptHashes),
      }),
      undefined,
      undefined,
      0,
      hashes,
    );
    const res = await handler(new Request("http://t/", { headers: { host: "a.example" } }));
    expect(res.headers.get("content-security-policy")).toContain(`'${BUILD_HASH}'`);
  });
});

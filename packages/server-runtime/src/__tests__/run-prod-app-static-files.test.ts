// Static serving of runProdApp: disk files, hostDispatch, page head, PWA shell, cache policy.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { rmSync } from "node:fs";
import { cacheControlHeader, requestContext } from "@cosmicdrift/kumiko-framework/api";
import {
  createAnonymousUser,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { BUNDLED_ASSETS_DIST_DIR } from "../bundled-assets.ts";
import type { PwaOptions } from "../pwa.ts";
import { type PageHeadResolver, staticCachePolicy } from "../run-prod-app.ts";
import { loadProdPwaShell } from "../run-prod-app-pwa.ts";
import {
  buildStaticFallback,
  mimeTypeFor,
  prodStaticDirDefault,
  readStaticFile,
  serveDiskFile,
} from "../run-prod-app-static-files.ts";
import { runServiceWorkerScript, SANDBOX_ORIGIN } from "./_pwa-service-worker-sandbox.ts";
import { noRouteMatchedResponse, tempDirForEachTest } from "./captured-io.ts";

type HostDispatch = NonNullable<Parameters<typeof buildStaticFallback>[2]>;
type HostResult = Awaited<ReturnType<HostDispatch>>;
type PageHead = NonNullable<Parameters<typeof buildStaticFallback>[3]>;

const staticDir = tempDirForEachTest();

function fallback(hostDispatch?: HostDispatch, pageHead?: PageHead) {
  return buildStaticFallback(noRouteMatchedResponse, staticDir.path(), hostDispatch, pageHead);
}

function hostFallback(result: HostResult) {
  return fallback(() => result);
}

function get(path: string, headers?: Record<string, string>) {
  return new Request(`http://t${path}`, { headers });
}

function writePage(name: string, body: string) {
  staticDir.write({ [name]: `<!doctype html><html><body>${body}</body></html>` });
}

describe("mimeTypeFor", () => {
  test.each<[string, string]>([
    ["x.html", "text/html; charset=utf-8"],
    ["x.js", "text/javascript; charset=utf-8"],
    ["x.mjs", "text/javascript; charset=utf-8"],
    ["x.css", "text/css; charset=utf-8"],
    ["x.json", "application/json; charset=utf-8"],
    ["x.svg", "image/svg+xml"],
    ["x.png", "image/png"],
    ["x.webp", "image/webp"],
    ["x.jpg", "image/jpeg"],
    ["x.jpeg", "image/jpeg"],
    ["x.ico", "image/x-icon"],
    ["x.txt", "text/plain; charset=utf-8"],
    ["x.xml", "application/xml; charset=utf-8"],
    ["x.webmanifest", "application/manifest+json"],
    ["x.bin", "application/octet-stream"],
    ["noext", "application/octet-stream"],
  ])("%s → %s", (path, mime) => {
    expect(mimeTypeFor(path)).toBe(mime);
  });
});

describe("readStaticFile / serveDiskFile", () => {
  test("a file on disk is read as bytes + mime and served with that content-type", async () => {
    staticDir.write({ "a.css": "body{}", "a.svg": "<svg/>" });
    const css = await readStaticFile(staticDir.path("a.css"));
    expect(css?.mime).toBe("text/css; charset=utf-8");
    expect(new TextDecoder().decode(css!.bytes)).toBe("body{}");

    const svg = await readStaticFile(staticDir.path("a.svg"));
    const res = serveDiskFile(get("/a.svg"), "/a.svg", svg!);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(await res.text()).toBe("<svg/>");
  });

  // Each of these must fall through to the SPA fallback, not answer 500.
  test.each([
    ["a missing file (ENOENT)", "missing.css"],
    ["a directory (EISDIR)", "sub"],
    ["a path through a file (ENOTDIR)", "index.html/x"],
  ])("readStaticFile finds nothing for %s", async (_name, path) => {
    staticDir.write({ "index.html": "<html/>", "sub/nested.txt": "" });
    expect(await readStaticFile(staticDir.path(path))).toBeUndefined();
  });
});

describe("buildStaticFallback precompressed assets", () => {
  const PATH = "/assets/client-abc.js";
  const ORIGINAL = "console.log('original')";
  const BROTLI = "brotli-bytes";

  function writeAsset(withBrotli = true) {
    staticDir.write({
      "assets/client-abc.js": ORIGINAL,
      ...(withBrotli && { "assets/client-abc.js.br": BROTLI }),
    });
  }

  function fetchAsset(acceptEncoding: string) {
    return fallback()(get(PATH, { "accept-encoding": acceptEncoding }));
  }

  test("br accepted → the .br bytes with the original content-type, immutable", async () => {
    writeAsset();
    const res = await fetchAsset("gzip, br");
    expect(await res.text()).toBe(BROTLI);
    expect(res.headers.get("content-encoding")).toBe("br");
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
    expect(res.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  });

  test.each(["gzip", "gzip, br;q=0", "x-br"])(
    "accept-encoding %s → original bytes, still varies",
    async (acceptEncoding) => {
      writeAsset();
      const res = await fetchAsset(acceptEncoding);
      expect(await res.text()).toBe(ORIGINAL);
      expect(res.headers.get("content-encoding")).toBeNull();
      expect(res.headers.get("vary")).toBe("Accept-Encoding");
    },
  );

  test("no .br file → original bytes, still varies", async () => {
    writeAsset(false);
    const res = await fetchAsset("br");
    expect(await res.text()).toBe(ORIGINAL);
    expect(res.headers.get("content-encoding")).toBeNull();
    expect(res.headers.get("vary")).toBe("Accept-Encoding");
  });

  test("the two encodings carry different ETags", async () => {
    writeAsset();
    const compressed = await fetchAsset("br");
    const identity = await fetchAsset("identity");
    expect(compressed.headers.get("etag")).not.toBe(identity.headers.get("etag"));
  });
});

describe("buildStaticFallback hostDispatch", () => {
  test.each<["html" | "not-found"]>([["html"], ["not-found"]])(
    "hostDispatch %s pointing at a missing file → 500",
    async (kind) => {
      const res = await hostFallback({ kind, file: "gone.html" })(get("/"));
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("hostDispatch: file not found: gone.html");
    },
  );

  test("hostDispatch redirect keeps status and location", async () => {
    const redirect = hostFallback({ kind: "redirect", to: "https://example.com/", status: 301 });
    const res = await redirect(get("/"));
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://example.com/");
  });

  test("bundled assets under dist answer 404, files beside them are served", async () => {
    staticDir.write({
      [`${BUNDLED_ASSETS_DIST_DIR}/secret.ttf`]: "font-bytes",
      "public.txt": "ok",
    });
    const handler = fallback();
    expect(await (await handler(get("/public.txt"))).text()).toBe("ok");
    const res = await handler(get(`/${BUNDLED_ASSETS_DIST_DIR}/secret.ttf`));
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("font-bytes");
  });

  test.each([
    `//${BUNDLED_ASSETS_DIST_DIR}/secret.ttf`,
    `/${BUNDLED_ASSETS_DIST_DIR.toUpperCase()}/secret.ttf`,
    `/x/../${BUNDLED_ASSETS_DIST_DIR}/secret.ttf`,
  ])("%s does not reach a bundled asset either", async (bypass) => {
    staticDir.write({ [`${BUNDLED_ASSETS_DIST_DIR}/secret.ttf`]: "font-bytes" });
    expect(await (await fallback()(get(bypass))).text()).not.toContain("font-bytes");
  });

  test("/api/* always hits apiHandler", async () => {
    const handler = buildStaticFallback(() => new Response("from-api"), staticDir.path());
    const res = await handler(new Request("http://t/api/query", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("from-api");
  });

  test("serves disk asset under staticDir", async () => {
    staticDir.write({ "logo.png": "PNGDATA" });
    const res = await fallback()(get("/logo.png"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(await res.text()).toBe("PNGDATA");
  });

  test("a request for a directory copied from public/ falls back to index.html, no 500", async () => {
    staticDir.write({ "sub/nested.txt": "" });
    writePage("index.html", "spa-shell");
    const res = await fallback()(get("/sub"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("spa-shell");
  });

  test("hostDispatch html with CSP + Vary: Host", async () => {
    writePage("tenant.html", "ok");
    const handler = hostFallback({ kind: "html", file: "tenant.html", csp: "default-src 'self'" });
    const res = await handler(get("/", { host: "a.example" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("vary")).toBe("Host");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'self'");
    expect(await res.text()).toContain("ok");
  });

  test("hostDispatch not-found with file → 404 with that page, Vary: Host and CSP", async () => {
    writePage("unknown.html", "unknown");
    const csp = "default-src 'self'";
    const handler = hostFallback({ kind: "not-found", file: "unknown.html", csp });
    const res = await handler(get("/", { host: "x.example" }));
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("vary")).toBe("Host");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'self'");
    expect(await res.text()).toContain("unknown");
  });

  test("hostDispatch not-found page ignores If-None-Match and carries no ETag", async () => {
    writePage("unknown.html", "unknown");
    const handler = fallback(({ host }) =>
      host === "known.example"
        ? { kind: "html", file: "unknown.html" }
        : { kind: "not-found", file: "unknown.html" },
    );
    const ok = await handler(get("/", { host: "known.example" }));
    const etag = ok.headers.get("etag");
    expect(ok.status).toBe(200);
    expect(etag).not.toBeNull();

    const res = await handler(get("/", { host: "x.example", "if-none-match": etag ?? "" }));
    expect(res.status).toBe(404);
    expect(res.headers.get("etag")).toBeNull();
    expect(await res.text()).toContain("unknown");
  });

  test("hostDispatch not-found without file stays plain Not Found", async () => {
    const res = await hostFallback({ kind: "not-found" })(get("/"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
  });

  test("a matched route's own deliberate 404 stays 404, not masked as the SPA shell", async () => {
    // With index.html on disk, a status-only heuristic would serve it as 200 for a matched
    // route's 404 too (one without NO_ROUTE_MATCH_HEADER_NAME).
    writePage("index.html", "spa-shell");
    const handler = buildStaticFallback(
      () => new Response("not found", { status: 404 }),
      staticDir.path(),
    );
    const res = await handler(get("/files/deadbeef/thumb"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });

  test("an unknown SPA route with no matching handler still gets the SPA shell", async () => {
    writePage("index.html", "spa-shell");
    const res = await fallback()(get("/some/client-side/route"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("spa-shell");
  });
});

describe("buildStaticFallback resolvePageHead", () => {
  const HTML = "<!doctype html><html><head><title>Offlot</title></head><body>shell</body></html>";
  const tenantHtml = () => ({ kind: "html" as const, file: "tenant.html" });

  function stubDispatcher(): { query: () => Promise<unknown> } {
    return { query: async () => ({}) };
  }

  // Goes through hostDispatch's "html" branch, the path offlot uses in production.
  function tenantPage(resolvePageHead: PageHeadResolver) {
    return fallback(tenantHtml, { resolvePageHead, dispatcher: stubDispatcher() });
  }

  beforeEach(() => {
    staticDir.write({ "tenant.html": HTML, "index.html": HTML });
  });

  test("resolver meta → og-tags appear in the hostDispatch HTML response", async () => {
    const handler = tenantPage(async () => ({
      title: "Vehicle X",
      description: "A car",
      ogImage: "https://x/i.png",
    }));
    const res = await handler(get("/"));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("<title>Vehicle X</title>");
    expect(text).toContain('<meta property="og:image" content="https://x/i.png" />');
  });

  test("meta.robots is sent as X-Robots-Tag and as a meta tag; without it no header", async () => {
    const handler = tenantPage(async ({ path }) =>
      path === "/hidden" ? { title: "Hidden", robots: "noindex, nofollow" } : { title: "Open" },
    );
    const hidden = await handler(get("/hidden"));
    expect(hidden.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await hidden.text()).toContain('<meta name="robots" content="noindex, nofollow" />');
    const open = await handler(get("/open"));
    expect(open.headers.get("x-robots-tag")).toBeNull();
  });

  test("a robots value that is not printable ASCII still serves the shell, without the header", async () => {
    const handler = tenantPage(async () => ({ title: "Odd", robots: "noindex – test" }));
    const res = await handler(get("/odd"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBeNull();
  });

  test.each<[string, PageHeadResolver]>([
    [
      "throws",
      async () => {
        throw new Error("boom");
      },
    ],
    ["never resolves (timeout)", () => new Promise(() => {})],
  ])("resolver %s → 200 with the unchanged shell", async (_name, resolvePageHead) => {
    const res = await tenantPage(resolvePageHead)(get("/"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(HTML);
  });

  test("two paths with different resolved titles get different ETags", async () => {
    const handler = tenantPage(async ({ path }) => ({ title: `Title for ${path}` }));
    const resA = await handler(get("/a"));
    const resB = await handler(get("/b"));
    expect(resA.headers.get("etag")).not.toBe(resB.headers.get("etag"));
  });

  test("injected head → If-Modified-Since in the future still gets 200, not a stale 304", async () => {
    const handler = tenantPage(async () => ({ title: "Vehicle X" }));
    const future = new Date(Date.now() + 86_400_000).toUTCString();
    const res = await handler(get("/", { "if-modified-since": future }));
    expect(res.status).toBe(200);
    expect(res.headers.get("last-modified")).toBeNull();
    expect(await res.text()).toContain("<title>Vehicle X</title>");
  });

  test("default single-app path (no hostDispatch): resolver meta lands in index.html", async () => {
    const handler = fallback(undefined, {
      resolvePageHead: async ({ path }) => ({ title: `Default for ${path}` }),
      dispatcher: stubDispatcher(),
    });
    const res = await handler(get("/some/route"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>Default for /some/route</title>");
  });

  describe("systemQuery dispatch identity", () => {
    const TENANT = "00000000-0000-4000-8000-0000000000aa" as TenantId;
    type Seen = { type: string; payload: unknown; user: SessionUser; ip: string | undefined };

    function spyDispatcher(seen: Seen[]) {
      return {
        query: async (type: string, payload: unknown, user: SessionUser) => {
          seen.push({ type, payload, user, ip: requestContext.get()?.ip });
          return {};
        },
      };
    }

    function resolverCallingSystemQuery(): PageHeadResolver {
      return async ({ systemQuery }) => {
        await systemQuery("probe:query:meta", { slug: "x" }, TENANT);
        return { title: "T" };
      };
    }

    const forwardedFor = { "x-forwarded-for": "203.0.113.7" };

    const anonymousCall = (type: string, payload: unknown) => ({
      type,
      payload,
      user: createAnonymousUser(TENANT),
      ip: "203.0.113.7",
    });

    test("pageHead.dispatcher queries as that tenant's anonymous user with the proxied IP", async () => {
      const seen: Seen[] = [];
      const handler = buildStaticFallback(
        noRouteMatchedResponse,
        staticDir.path(),
        undefined,
        { resolvePageHead: resolverCallingSystemQuery(), dispatcher: spyDispatcher(seen) },
        undefined,
        1,
      );
      await handler(get("/", forwardedFor), "10.0.0.1");

      expect(seen).toEqual([anonymousCall("probe:query:meta", { slug: "x" })]);
    });

    test("the resolver gets ?lang= first, then Accept-Language by q, without an invalid ?lang=", async () => {
      const seen: (readonly string[])[] = [];
      const handler = fallback(undefined, {
        resolvePageHead: async ({ preferredLocales }) => {
          seen.push(preferredLocales);
          return null;
        },
        dispatcher: spyDispatcher([]),
      });
      const acceptLanguage = { "accept-language": "it;q=0.9, en;q=0.8" };
      const res = await handler(get("/?lang=fr", acceptLanguage));
      await handler(get("/?lang=%3Cscript%3E", acceptLanguage));

      expect(seen).toEqual([
        ["fr", "it", "en"],
        ["it", "en"],
      ]);
      expect(res.headers.get("vary")).toBe("Host, Accept-Language");
    });

    test("hostDispatch html with a page head varies on Host and Accept-Language", async () => {
      const handler = fallback(tenantHtml, {
        resolvePageHead: async () => null,
        dispatcher: spyDispatcher([]),
      });
      const res = await handler(get("/", { host: "a.example" }));
      expect(res.status).toBe(200);
      expect(res.headers.get("vary")).toBe("Host, Accept-Language");
    });

    test("the resolver's query gets a request-context signal that aborts on resolver timeout", async () => {
      const signals: (AbortSignal | undefined)[] = [];
      const handler = fallback(undefined, {
        resolvePageHead: async ({ systemQuery }) => {
          await systemQuery("probe:query:meta", {}, TENANT);
          return new Promise(() => {});
        },
        dispatcher: {
          query: async () => {
            signals.push(requestContext.get()?.signal);
            return {};
          },
        },
      });
      const res = await handler(get("/"));

      expect(res.status).toBe(200);
      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(true);
    });

    test("without trusted proxy hops a spoofed X-Forwarded-For loses to the socket address", async () => {
      const seen: Seen[] = [];
      const handler = fallback(undefined, {
        resolvePageHead: resolverCallingSystemQuery(),
        dispatcher: spyDispatcher(seen),
      });
      await handler(get("/", forwardedFor), "10.0.0.1");

      expect(seen.map((entry) => entry.ip)).toStrictEqual(["10.0.0.1"]);
    });

    test("hostDispatch's systemQuery uses the same anonymous identity and client IP", async () => {
      const seen: Seen[] = [];
      const handler = buildStaticFallback(
        noRouteMatchedResponse,
        staticDir.path(),
        async (_target, { systemQuery }) => {
          await systemQuery("probe:query:host", {}, TENANT);
          return { kind: "html", file: "tenant.html" };
        },
        undefined,
        spyDispatcher(seen),
        1,
      );
      const res = await handler(get("/", forwardedFor), "10.0.0.1");

      expect(res.status).toBe(200);
      expect(seen).toEqual([anonymousCall("probe:query:host", {})]);
    });
  });

  test("no resolvePageHead configured → response is byte-identical to the no-resolver call", async () => {
    const res = await fallback(tenantHtml)(get("/"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(HTML);
  });
});

describe("pwa option", () => {
  const pwa: PwaOptions = {
    name: "Tasks Pro",
    shortName: "Tasks",
    themeColor: "#0f172a",
    backgroundColor: "#ffffff",
    icons: [{ src: "/icons/192.png", sizes: "192x192", type: "image/png" }],
  };

  const INDEX_HTML =
    '<!doctype html><html><head><title>App</title></head><body><script type="module" src="/assets/client-abc.js"></script></body></html>';

  beforeEach(() => {
    staticDir.write({
      "index.html": INDEX_HTML,
      "manifest.json": JSON.stringify({
        "client.js": "/assets/client-abc.js",
        "styles.css": "/assets/styles-def.css",
      }),
      "build-info.json": JSON.stringify({ id: "build-1" }),
      "sw.js": "// the app's own file on disk",
    });
  });

  async function fallbackWith(pwaOptions: PwaOptions | undefined) {
    const shell = await loadProdPwaShell(pwaOptions, staticDir.path());
    return buildStaticFallback(
      noRouteMatchedResponse,
      staticDir.path(),
      undefined,
      undefined,
      undefined,
      0,
      [],
      shell,
    );
  }

  describe("loadProdPwaShell", () => {
    test("no pwa option, no shell", async () => {
      expect(await loadProdPwaShell(undefined, staticDir.path())).toBeUndefined();
    });

    test("pwa without staticDir fails the boot", async () => {
      await expect(loadProdPwaShell(pwa, undefined)).rejects.toThrow(/needs `staticDir`/);
    });

    test("the worker precaches the hashed bundles kumiko build wrote", async () => {
      const shell = await loadProdPwaShell(pwa, staticDir.path());
      const res = shell?.respond(new Request(`${SANDBOX_ORIGIN}/sw.js`), "/sw.js");
      const worker = runServiceWorkerScript((await res?.text()) ?? "");
      await worker.install();
      expect(worker.networkRequests.sort()).toEqual(
        [
          "/",
          "/manifest.webmanifest",
          "/icons/192.png",
          "/assets/client-abc.js",
          "/assets/styles-def.css",
        ].sort(),
      );
    });

    test("a new build id gives a new cache name", async () => {
      const first = (await loadProdPwaShell(pwa, staticDir.path()))?.cacheName;
      staticDir.write({ "build-info.json": JSON.stringify({ id: "build-2" }) });
      expect((await loadProdPwaShell(pwa, staticDir.path()))?.cacheName).not.toBe(first);
    });

    test("missing or broken build files still give a shell", async () => {
      staticDir.write({ "manifest.json": "{not json" });
      rmSync(staticDir.path("build-info.json"));
      expect((await loadProdPwaShell(pwa, staticDir.path()))?.cacheName).toMatch(/^kumiko-pwa-/);
    });
  });

  describe("buildStaticFallback with pwa", () => {
    test("the index shell carries the PWA head tags and a validator over the injected bytes", async () => {
      const serve = await fallbackWith(pwa);
      const res = await serve(get("/tasks/1"));
      const html = await res.text();
      expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
      expect(html).toContain('<meta name="kumiko-pwa-sw" content="/sw.js" />');
      expect(res.headers.get("etag")).not.toMatch(/^W\//);
      expect(res.headers.get("last-modified")).toBeNull();
    });

    test("serves the manifest and the generated worker instead of the disk file", async () => {
      const serve = await fallbackWith(pwa);
      const manifest = await serve(get("/manifest.webmanifest"));
      expect(manifest.headers.get("content-type")).toBe("application/manifest+json");
      expect(await manifest.json()).toMatchObject({ name: "Tasks Pro", short_name: "Tasks" });
      const worker = await serve(get("/sw.js"));
      expect(worker.headers.get("cache-control")).toBe("no-cache");
      expect(await worker.text()).not.toContain("the app's own file on disk");
    });

    test("without pwa the shell is untouched and /sw.js stays the app's disk file", async () => {
      const serve = await fallbackWith(undefined);
      expect(await (await serve(get("/"))).text()).toBe(INDEX_HTML);
      expect(await (await serve(get("/sw.js"))).text()).toBe("// the app's own file on disk");
      const manifest = await serve(get("/manifest.webmanifest"));
      expect(manifest.headers.get("content-type")).not.toBe("application/manifest+json");
    });
  });
});

describe("staticCachePolicy", () => {
  const IMMUTABLE = "public, max-age=31536000, immutable";
  const REVALIDATE = "public, max-age=0, must-revalidate";

  test.each<[string, string | undefined]>([
    ["/assets/client-abc123.js", IMMUTABLE],
    ["/assets/styles-def456.css", IMMUTABLE],
    ["/assets/chunks/foo-789.js", IMMUTABLE],
    ["/", REVALIDATE],
    ["/index.html", REVALIDATE],
    ["/manifest.json", "no-cache"],
    ["/sw.js", "no-cache"],
    // A cached build-info would make the UpdateChecker poll a stale id.
    ["/build-info.json", "no-cache"],
    ["/favicon.ico", undefined],
    ["/og-image.png", undefined],
    // Only the /assets/ prefix marks hashed files; elsewhere immutable would be wrong.
    ["/myassets/foo.js", undefined],
    ["/foo/assets/bar.js", undefined],
  ])("%s → cache-control %s", (pathname, header) => {
    expect(cacheControlHeader(staticCachePolicy(pathname))).toBe(header);
  });
});

describe("prodStaticDirDefault", () => {
  const PRODUCTION = { NODE_ENV: "production" };

  test('defaults to "./dist" in production, only when the folder exists', () => {
    expect(prodStaticDirDefault(undefined, PRODUCTION, () => true)).toBe("./dist");
    expect(prodStaticDirDefault(undefined, PRODUCTION, () => false)).toBeUndefined();
  });

  test("an explicit staticDir wins", () => {
    expect(prodStaticDirDefault("./public", PRODUCTION, () => true)).toBe("./public");
  });

  test("sets nothing outside production and does not touch the file system", () => {
    const probe = mock(() => true);
    expect(prodStaticDirDefault(undefined, { NODE_ENV: "test" }, probe)).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
  });
});

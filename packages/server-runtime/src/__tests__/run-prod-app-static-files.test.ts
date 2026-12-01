// Unit coverage for mimeTypeFor + hostDispatch edge in buildStaticFallback.

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_ROUTE_MATCH_HEADER_NAME, requestContext } from "@cosmicdrift/kumiko-framework/api";
import {
  createAnonymousUser,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { BUNDLED_ASSETS_DIST_DIR } from "../bundled-assets.ts";
import type { PageHeadResolver } from "../run-prod-app.ts";
import {
  buildStaticFallback,
  mimeTypeFor,
  readStaticFile,
  serveDiskFile,
} from "../run-prod-app-static-files.ts";

// Stand-in for a real Hono app's fetch when the test wants "no route
// matched" — must carry NO_ROUTE_MATCH_HEADER_NAME, same as buildServer's
// app.notFound() (framework/api/server.ts), otherwise tryHonoFirst treats
// the fake apiHandler's 404 as a matched route's own deliberate 404 and
// never falls through to disk/SPA.
function noRouteMatchedResponse(): Response {
  return new Response("404", { status: 404, headers: { [NO_ROUTE_MATCH_HEADER_NAME]: "1" } });
}

describe("mimeTypeFor", () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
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
  ];

  for (const [path, mime] of cases) {
    test(`${path} → ${mime}`, () => {
      expect(mimeTypeFor(path)).toBe(mime);
    });
  }
});

describe("readStaticFile / serveDiskFile", () => {
  let tmp = "";

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), "kumiko-static-"));
  });

  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  test("readStaticFile returns bytes+mime; ENOENT → undefined", async () => {
    const path = join(tmp, "a.css");
    await writeFile(path, "body{}");
    const file = await readStaticFile(path);
    expect(file?.mime).toBe("text/css; charset=utf-8");
    expect(new TextDecoder().decode(file!.bytes)).toBe("body{}");
    expect(await readStaticFile(join(tmp, "missing.css"))).toBeUndefined();
  });

  test("readStaticFile on a directory → undefined (EISDIR), not a throw", async () => {
    const dirPath = join(tmp, "sub");
    await mkdir(dirPath);
    expect(await readStaticFile(dirPath)).toBeUndefined();
  });

  test("readStaticFile through a file used as a directory segment → undefined (ENOTDIR), not a throw", async () => {
    const path = join(tmp, "index.html");
    await writeFile(path, "<html/>");
    // GET /index.html/x — "index.html" is a file, so treating it as a
    // directory segment must fall through to the SPA fallback, not 500.
    expect(await readStaticFile(join(path, "x"))).toBeUndefined();
  });

  test("serveDiskFile sets content-type from mime", async () => {
    const path = join(tmp, "a.svg");
    await writeFile(path, "<svg/>");
    const file = await readStaticFile(path);
    const res = serveDiskFile(new Request("http://t/a.svg"), "/a.svg", file!);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(await res.text()).toBe("<svg/>");
  });
});

describe("buildStaticFallback hostDispatch", () => {
  let tmp = "";

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), "kumiko-fallback-"));
  });

  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  test("hostDispatch html pointing at missing file → 500", async () => {
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "html", file: "gone.html" }),
    );
    const res = await handler(new Request("http://t/"));
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("hostDispatch: file not found: gone.html");
  });

  test("hostDispatch not-found → 404; redirect → 302", async () => {
    const notFound = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "not-found" }),
    );
    expect((await notFound(new Request("http://t/"))).status).toBe(404);

    const redirect = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "redirect", to: "https://example.com/", status: 301 }),
    );
    const res = await redirect(new Request("http://t/"));
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://example.com/");
  });

  test("bundled assets under dist are never served over HTTP", async () => {
    await mkdir(join(tmp, BUNDLED_ASSETS_DIST_DIR), { recursive: true });
    await writeFile(join(tmp, BUNDLED_ASSETS_DIST_DIR, "secret.ttf"), "font-bytes");
    await writeFile(join(tmp, "public.txt"), "ok");
    const handler = buildStaticFallback(() => noRouteMatchedResponse(), tmp);
    expect(await (await handler(new Request("http://t/public.txt"))).text()).toBe("ok");
    const res = await handler(new Request(`http://t/${BUNDLED_ASSETS_DIST_DIR}/secret.ttf`));
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("font-bytes");
    for (const bypass of [
      `http://t//${BUNDLED_ASSETS_DIST_DIR}/secret.ttf`,
      `http://t/${BUNDLED_ASSETS_DIST_DIR.toUpperCase()}/secret.ttf`,
      `http://t/x/../${BUNDLED_ASSETS_DIST_DIR}/secret.ttf`,
    ]) {
      expect(await (await handler(new Request(bypass))).text()).not.toContain("font-bytes");
    }
  });

  test("/api/* always hits apiHandler", async () => {
    const handler = buildStaticFallback(() => new Response("from-api", { status: 200 }), tmp);
    const res = await handler(new Request("http://t/api/query", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("from-api");
  });

  test("serves disk asset under staticDir", async () => {
    await writeFile(join(tmp, "logo.png"), "PNGDATA");
    const handler = buildStaticFallback(() => noRouteMatchedResponse(), tmp);
    const res = await handler(new Request("http://t/logo.png"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(await res.text()).toBe("PNGDATA");
  });

  test("a request for a directory copied verbatim from public/ falls back to index.html instead of 500ing", async () => {
    await mkdir(join(tmp, "sub"));
    await writeFile(join(tmp, "index.html"), "<!doctype html><html><body>spa-shell</body></html>");
    const handler = buildStaticFallback(() => noRouteMatchedResponse(), tmp);
    const res = await handler(new Request("http://t/sub"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("spa-shell");
  });

  test("hostDispatch html with CSP + Vary: Host", async () => {
    await writeFile(join(tmp, "tenant.html"), "<!doctype html><html><body>ok</body></html>");
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({
        kind: "html",
        file: "tenant.html",
        csp: "default-src 'self'",
      }),
    );
    const res = await handler(new Request("http://t/", { headers: { host: "a.example" } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("vary")).toBe("Host");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'self'");
    expect(await res.text()).toContain("ok");
  });

  test("hostDispatch not-found with file → 404 with that page, Vary: Host and CSP", async () => {
    await writeFile(join(tmp, "unknown.html"), "<!doctype html><html><body>unknown</body></html>");
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "not-found", file: "unknown.html", csp: "default-src 'self'" }),
    );
    const res = await handler(new Request("http://t/", { headers: { host: "x.example" } }));
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("vary")).toBe("Host");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'self'");
    expect(await res.text()).toContain("unknown");
  });

  test("hostDispatch not-found page ignores If-None-Match and carries no ETag", async () => {
    await writeFile(join(tmp, "unknown.html"), "<!doctype html><html><body>unknown</body></html>");
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      ({ host }) =>
        host === "known.example"
          ? { kind: "html", file: "unknown.html" }
          : { kind: "not-found", file: "unknown.html" },
    );
    const ok = await handler(new Request("http://t/", { headers: { host: "known.example" } }));
    const etag = ok.headers.get("etag");
    expect(ok.status).toBe(200);
    expect(etag).not.toBeNull();

    const res = await handler(
      new Request("http://t/", {
        headers: { host: "x.example", "if-none-match": etag ?? "" },
      }),
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("etag")).toBeNull();
    expect(await res.text()).toContain("unknown");
  });

  test("hostDispatch not-found without file stays plain Not Found", async () => {
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "not-found" }),
    );
    const res = await handler(new Request("http://t/"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not Found");
  });

  test("hostDispatch not-found pointing at a missing file → 500", async () => {
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "not-found", file: "gone.html" }),
    );
    const res = await handler(new Request("http://t/"));
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("hostDispatch: file not found: gone.html");
  });

  test("a matched route's own deliberate 404 stays 404, not masked as the SPA shell", async () => {
    // An index.html exists on disk, so the OLD status-only heuristic would
    // have served it with status 200 for ANY 404 — including one from a
    // matched route (e.g. file-derivatives' public-variant default-deny)
    // that never carries NO_ROUTE_MATCH_HEADER_NAME.
    await writeFile(join(tmp, "index.html"), "<!doctype html><html><body>spa-shell</body></html>");
    const handler = buildStaticFallback(() => new Response("not found", { status: 404 }), tmp);
    const res = await handler(new Request("http://t/files/deadbeef/thumb"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });

  test("an unknown SPA route with no matching handler still gets the SPA shell", async () => {
    await writeFile(join(tmp, "index.html"), "<!doctype html><html><body>spa-shell</body></html>");
    const handler = buildStaticFallback(() => noRouteMatchedResponse(), tmp);
    const res = await handler(new Request("http://t/some/client-side/route"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("spa-shell");
  });
});

describe("buildStaticFallback resolvePageHead", () => {
  let tmp = "";

  const HTML = "<!doctype html><html><head><title>Offlot</title></head><body>shell</body></html>";

  function stubDispatcher(): { query: () => Promise<unknown> } {
    return { query: async () => ({}) };
  }

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), "kumiko-pagehead-"));
    await writeFile(join(tmp, "tenant.html"), HTML);
    await writeFile(join(tmp, "index.html"), HTML);
  });

  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  // Exercised through hostDispatch's "html" branch — that's the path
  // offlot actually uses in production (createOfflotHostDispatch returns
  // {kind:"html", ...} for every host), not the default single-app path.
  test("resolver meta → og-tags appear in the hostDispatch HTML response", async () => {
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "html", file: "tenant.html" }),
      {
        resolvePageHead: async () => ({
          title: "Vehicle X",
          description: "A car",
          ogImage: "https://x/i.png",
        }),
        dispatcher: stubDispatcher(),
      },
    );
    const res = await handler(new Request("http://t/"));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("<title>Vehicle X</title>");
    expect(text).toContain('<meta property="og:image" content="https://x/i.png" />');
  });

  test("meta.robots is sent as X-Robots-Tag and as a meta tag; without it no header", async () => {
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "html", file: "tenant.html" }),
      {
        resolvePageHead: async ({ path }) =>
          path === "/hidden" ? { title: "Hidden", robots: "noindex, nofollow" } : { title: "Open" },
        dispatcher: stubDispatcher(),
      },
    );
    const hidden = await handler(new Request("http://t/hidden"));
    expect(hidden.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await hidden.text()).toContain('<meta name="robots" content="noindex, nofollow" />');
    const open = await handler(new Request("http://t/open"));
    expect(open.headers.get("x-robots-tag")).toBeNull();
  });

  test("a robots value that is not printable ASCII still serves the shell, without the header", async () => {
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "html", file: "tenant.html" }),
      {
        resolvePageHead: async () => ({ title: "Odd", robots: "noindex – test" }),
        dispatcher: stubDispatcher(),
      },
    );
    const res = await handler(new Request("http://t/odd"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBeNull();
  });

  test("resolver throws → 200 with the unchanged shell", async () => {
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "html", file: "tenant.html" }),
      {
        resolvePageHead: async () => {
          throw new Error("boom");
        },
        dispatcher: stubDispatcher(),
      },
    );
    const res = await handler(new Request("http://t/"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(HTML);
  });

  test("resolver never resolves → 200 with the unchanged shell after the timeout", async () => {
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "html", file: "tenant.html" }),
      {
        resolvePageHead: () => new Promise(() => {}),
        dispatcher: stubDispatcher(),
      },
    );
    const res = await handler(new Request("http://t/"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(HTML);
  });

  test("two paths with different resolved titles get different ETags", async () => {
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "html", file: "tenant.html" }),
      {
        resolvePageHead: async ({ path }) => ({ title: `Title for ${path}` }),
        dispatcher: stubDispatcher(),
      },
    );
    const resA = await handler(new Request("http://t/a"));
    const resB = await handler(new Request("http://t/b"));
    expect(resA.headers.get("etag")).not.toBe(resB.headers.get("etag"));
  });

  test("injected head → If-Modified-Since in the future still gets 200, not a stale 304", async () => {
    const handler = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "html", file: "tenant.html" }),
      {
        resolvePageHead: async () => ({ title: "Vehicle X" }),
        dispatcher: stubDispatcher(),
      },
    );
    const future = new Date(Date.now() + 86_400_000).toUTCString();
    const res = await handler(
      new Request("http://t/", { headers: { "if-modified-since": future } }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("last-modified")).toBeNull();
    expect(await res.text()).toContain("<title>Vehicle X</title>");
  });

  test("default single-app path (no hostDispatch): resolver meta lands in the index.html response", async () => {
    const handler = buildStaticFallback(() => noRouteMatchedResponse(), tmp, undefined, {
      resolvePageHead: async ({ path }) => ({ title: `Default for ${path}` }),
      dispatcher: stubDispatcher(),
    });
    const res = await handler(new Request("http://t/some/route"));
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

    test("pageHead.dispatcher runs the query as the anonymous user of that tenant with the proxied client IP", async () => {
      const seen: Seen[] = [];
      const handler = buildStaticFallback(
        () => noRouteMatchedResponse(),
        tmp,
        undefined,
        { resolvePageHead: resolverCallingSystemQuery(), dispatcher: spyDispatcher(seen) },
        undefined,
        1,
      );
      await handler(new Request("http://t/", { headers: forwardedFor }), "10.0.0.1");

      expect(seen).toEqual([
        {
          type: "probe:query:meta",
          payload: { slug: "x" },
          user: createAnonymousUser(TENANT),
          ip: "203.0.113.7",
        },
      ]);
    });

    test("the resolver receives ?lang= first, then Accept-Language by q, and drops an invalid ?lang=", async () => {
      const seen: (readonly string[])[] = [];
      const handler = buildStaticFallback(() => noRouteMatchedResponse(), tmp, undefined, {
        resolvePageHead: async ({ preferredLocales }) => {
          seen.push(preferredLocales);
          return null;
        },
        dispatcher: spyDispatcher([]),
      });
      const acceptLanguage = { "accept-language": "it;q=0.9, en;q=0.8" };
      const res = await handler(new Request("http://t/?lang=fr", { headers: acceptLanguage }));
      await handler(new Request("http://t/?lang=%3Cscript%3E", { headers: acceptLanguage }));

      expect(seen).toEqual([
        ["fr", "it", "en"],
        ["it", "en"],
      ]);
      expect(res.headers.get("vary")).toBe("Host, Accept-Language");
    });

    test("hostDispatch html with a page head varies on Host and Accept-Language", async () => {
      await writeFile(
        join(tmp, "tenant.html"),
        "<!doctype html><html><head></head><body>ok</body></html>",
      );
      const handler = buildStaticFallback(
        () => noRouteMatchedResponse(),
        tmp,
        () => ({ kind: "html", file: "tenant.html" }),
        { resolvePageHead: async () => null, dispatcher: spyDispatcher([]) },
      );
      const res = await handler(new Request("http://t/", { headers: { host: "a.example" } }));
      expect(res.status).toBe(200);
      expect(res.headers.get("vary")).toBe("Host, Accept-Language");
    });

    test("the resolver's query runs under a request-context signal that aborts when the resolver times out", async () => {
      const signals: (AbortSignal | undefined)[] = [];
      const handler = buildStaticFallback(() => noRouteMatchedResponse(), tmp, undefined, {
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
      const res = await handler(new Request("http://t/"));

      expect(res.status).toBe(200);
      expect(signals).toHaveLength(1);
      expect(signals[0]?.aborted).toBe(true);
    });

    test("without trusted proxy hops a spoofed X-Forwarded-For is ignored: the socket address wins", async () => {
      const seen: Seen[] = [];
      const handler = buildStaticFallback(() => noRouteMatchedResponse(), tmp, undefined, {
        resolvePageHead: resolverCallingSystemQuery(),
        dispatcher: spyDispatcher(seen),
      });
      await handler(new Request("http://t/", { headers: forwardedFor }), "10.0.0.1");

      expect(seen.map((entry) => entry.ip)).toEqual(["10.0.0.1"]);
    });

    test("hostDispatch's systemQuery uses the same anonymous identity and client IP", async () => {
      const seen: Seen[] = [];
      const handler = buildStaticFallback(
        () => noRouteMatchedResponse(),
        tmp,
        async (_target, { systemQuery }) => {
          await systemQuery("probe:query:host", {}, TENANT);
          return { kind: "html", file: "tenant.html" };
        },
        undefined,
        spyDispatcher(seen),
        1,
      );
      const res = await handler(new Request("http://t/", { headers: forwardedFor }), "10.0.0.1");

      expect(res.status).toBe(200);
      expect(seen).toEqual([
        {
          type: "probe:query:host",
          payload: {},
          user: createAnonymousUser(TENANT),
          ip: "203.0.113.7",
        },
      ]);
    });
  });

  test("no resolvePageHead configured → response is byte-identical to the no-resolver call", async () => {
    const withoutPageHead = buildStaticFallback(
      () => noRouteMatchedResponse(),
      tmp,
      () => ({ kind: "html", file: "tenant.html" }),
    );
    const res = await withoutPageHead(new Request("http://t/"));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(HTML);
  });
});

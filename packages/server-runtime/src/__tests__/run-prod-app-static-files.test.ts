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

type HostDispatch = NonNullable<Parameters<typeof buildStaticFallback>[2]>;
type HostResult = Awaited<ReturnType<HostDispatch>>;
type PageHead = NonNullable<Parameters<typeof buildStaticFallback>[3]>;

let tmp = "";

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), "kumiko-static-"));
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

function fallback(hostDispatch?: HostDispatch, pageHead?: PageHead) {
  return buildStaticFallback(() => noRouteMatchedResponse(), tmp, hostDispatch, pageHead);
}

function hostFallback(result: HostResult) {
  return fallback(() => result);
}

function get(path: string, headers?: Record<string, string>) {
  return new Request(`http://t${path}`, { headers });
}

function writePage(name: string, body: string) {
  return writeFile(join(tmp, name), `<!doctype html><html><body>${body}</body></html>`);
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

  test("readStaticFile through a file used as a directory segment → undefined (ENOTDIR)", async () => {
    const path = join(tmp, "index.html");
    await writeFile(path, "<html/>");
    // GET /index.html/x must fall through to the SPA fallback, not 500.
    expect(await readStaticFile(join(path, "x"))).toBeUndefined();
  });

  test("serveDiskFile sets content-type from mime", async () => {
    const path = join(tmp, "a.svg");
    await writeFile(path, "<svg/>");
    const file = await readStaticFile(path);
    const res = serveDiskFile(get("/a.svg"), "/a.svg", file!);
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(await res.text()).toBe("<svg/>");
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

  test("hostDispatch not-found → 404; redirect → 302", async () => {
    expect((await hostFallback({ kind: "not-found" })(get("/"))).status).toBe(404);

    const redirect = hostFallback({ kind: "redirect", to: "https://example.com/", status: 301 });
    const res = await redirect(get("/"));
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://example.com/");
  });

  test("bundled assets under dist are never served over HTTP", async () => {
    await mkdir(join(tmp, BUNDLED_ASSETS_DIST_DIR), { recursive: true });
    await writeFile(join(tmp, BUNDLED_ASSETS_DIST_DIR, "secret.ttf"), "font-bytes");
    await writeFile(join(tmp, "public.txt"), "ok");
    const handler = fallback();
    expect(await (await handler(get("/public.txt"))).text()).toBe("ok");
    const res = await handler(get(`/${BUNDLED_ASSETS_DIST_DIR}/secret.ttf`));
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain("font-bytes");
    for (const bypass of [
      `//${BUNDLED_ASSETS_DIST_DIR}/secret.ttf`,
      `/${BUNDLED_ASSETS_DIST_DIR.toUpperCase()}/secret.ttf`,
      `/x/../${BUNDLED_ASSETS_DIST_DIR}/secret.ttf`,
    ]) {
      expect(await (await handler(get(bypass))).text()).not.toContain("font-bytes");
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
    const res = await fallback()(get("/logo.png"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(await res.text()).toBe("PNGDATA");
  });

  test("a request for a directory copied from public/ falls back to index.html, no 500", async () => {
    await mkdir(join(tmp, "sub"));
    await writePage("index.html", "spa-shell");
    const res = await fallback()(get("/sub"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("spa-shell");
  });

  test("hostDispatch html with CSP + Vary: Host", async () => {
    await writePage("tenant.html", "ok");
    const handler = hostFallback({ kind: "html", file: "tenant.html", csp: "default-src 'self'" });
    const res = await handler(get("/", { host: "a.example" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("vary")).toBe("Host");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'self'");
    expect(await res.text()).toContain("ok");
  });

  test("hostDispatch not-found with file → 404 with that page, Vary: Host and CSP", async () => {
    await writePage("unknown.html", "unknown");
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
    await writePage("unknown.html", "unknown");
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
    await writePage("index.html", "spa-shell");
    const handler = buildStaticFallback(() => new Response("not found", { status: 404 }), tmp);
    const res = await handler(get("/files/deadbeef/thumb"));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });

  test("an unknown SPA route with no matching handler still gets the SPA shell", async () => {
    await writePage("index.html", "spa-shell");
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

  beforeEach(async () => {
    await writeFile(join(tmp, "tenant.html"), HTML);
    await writeFile(join(tmp, "index.html"), HTML);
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
        () => noRouteMatchedResponse(),
        tmp,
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
      await writeFile(
        join(tmp, "tenant.html"),
        "<!doctype html><html><head></head><body>ok</body></html>",
      );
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

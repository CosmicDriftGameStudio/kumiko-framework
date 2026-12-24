import { describe, expect, test } from "bun:test";
import { pwaCacheScopePrefixOf } from "@cosmicdrift/kumiko-renderer/headless";
import { createPwaShell, type PwaOptions, type PwaShell } from "../pwa.ts";
import { PWA_CACHE_NAME_PREFIX } from "../pwa-service-worker-script.ts";
import {
  basicResponse,
  redirectedBasicResponse,
  runServiceWorkerScript,
  SANDBOX_ORIGIN,
  type ServiceWorkerSandbox,
} from "./_pwa-service-worker-sandbox.ts";

const pwa: PwaOptions = {
  name: "Tasks Pro",
  shortName: "Tasks",
  themeColor: "#0f172a",
  backgroundColor: "#ffffff",
  icons: [
    { src: "/icons/192.png", sizes: "192x192", type: "image/png" },
    { src: "/icons/512.png", sizes: "512x512", type: "image/png" },
    { src: "/icons/maskable-1024.png", sizes: "1024x1024", type: "image/png", purpose: "maskable" },
  ],
};

const build = {
  appShellUrls: ["/assets/client-abc.js", "/assets/styles-def.css"],
  buildToken: "b1",
};

const SHELL_HTML = "<!doctype html><html><head><title>x</title></head><body></body></html>";

const respondTo = (shell: PwaShell, path: string, method = "GET"): Response | undefined =>
  shell.respond(new Request(`${SANDBOX_ORIGIN}${path}`, { method }), path);

const cachedPaths = (worker: ServiceWorkerSandbox, shell: PwaShell): string[] =>
  [...(worker.cacheStore.get(shell.cacheName)?.keys() ?? [])].map((url) => new URL(url).pathname);

const goOffline = (worker: ServiceWorkerSandbox): void =>
  worker.setNetwork(() => {
    throw new TypeError("offline");
  });

const answerWithPath = (worker: ServiceWorkerSandbox): void =>
  worker.setNetwork((url) => basicResponse(`shell:${new URL(url).pathname}`));

async function serviceWorkerOf(
  shell = createPwaShell(pwa, build),
  workerPath = "/sw.js",
  cacheStore?: Map<string, Map<string, Response>>,
): Promise<ServiceWorkerSandbox> {
  const response = respondTo(shell, workerPath);
  if (!response) throw new Error("no service worker response");
  return runServiceWorkerScript(await response.text(), cacheStore);
}

describe("createPwaShell — options", () => {
  test.each([
    "//evil.example/icon.png",
    "https://evil.example/icon.png",
    "icons/192.png",
    "/\\evil.example/icon.png",
    "/\t/evil.example/i.png",
    "/\n/evil.example/i.png",
  ])("rejects icon src %j at boot", (src) => {
    expect(() => createPwaShell({ ...pwa, icons: [{ src, sizes: "192x192" }] }, build)).toThrow(
      /same-origin path/,
    );
  });
});

describe("createPwaShell — served files", () => {
  test("GET /manifest.webmanifest answers the manifest built from the options", async () => {
    const res = respondTo(createPwaShell(pwa, build), "/manifest.webmanifest");
    expect(res?.status).toBe(200);
    expect(res?.headers.get("content-type")).toBe("application/manifest+json");
    expect(res?.headers.get("cache-control")).toBe("no-cache");
    expect(await res?.json()).toEqual({
      id: "/",
      name: "Tasks Pro",
      short_name: "Tasks",
      start_url: "/",
      scope: "/",
      display: "standalone",
      theme_color: "#0f172a",
      background_color: "#ffffff",
      icons: [
        { src: "/icons/192.png", sizes: "192x192", type: "image/png" },
        { src: "/icons/512.png", sizes: "512x512", type: "image/png" },
        {
          src: "/icons/maskable-1024.png",
          sizes: "1024x1024",
          type: "image/png",
          purpose: "maskable",
        },
      ],
    });
  });

  test("GET /sw.js answers JavaScript that must be revalidated", () => {
    const res = respondTo(createPwaShell(pwa, build), "/sw.js");
    expect(res?.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(res?.headers.get("cache-control")).toBe("no-cache");
  });

  test("HEAD answers the headers without a body", async () => {
    const res = respondTo(createPwaShell(pwa, build), "/sw.js", "HEAD");
    expect(res?.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(await res?.text()).toBe("");
  });

  test("other paths and other methods are left to the normal routes", () => {
    const shell = createPwaShell(pwa, build);
    expect(respondTo(shell, "/manifest.json")).toBeUndefined();
    expect(respondTo(shell, "/sw.js", "POST")).toBeUndefined();
  });
});

describe("createPwaShell — head tags", () => {
  test("adds manifest, theme color, apple tags and the service worker meta before </head>", () => {
    const html = createPwaShell(pwa, build).injectHeadTags(SHELL_HTML);
    const head = html.slice(0, html.indexOf("</head>"));
    expect(head).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(head).toContain('<meta name="theme-color" content="#0f172a" />');
    expect(head).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
    expect(head).toContain('<meta name="apple-mobile-web-app-title" content="Tasks" />');
    expect(head).toContain('<meta name="kumiko-pwa-sw" content="/sw.js" />');
  });

  test("apple-touch-icon is the largest icon that is not maskable", () => {
    const html = createPwaShell(pwa, build).injectHeadTags(SHELL_HTML);
    expect(html).toContain('<link rel="apple-touch-icon" href="/icons/512.png" />');
  });

  test("option values are escaped and never read as replacement patterns", () => {
    const html = createPwaShell(
      { ...pwa, shortName: '$& "><script>x</script>', themeColor: "red' onload='x" },
      build,
    ).injectHeadTags(SHELL_HTML);
    expect(html).not.toContain("<script>");
    expect(html).toContain('content="$&amp; &quot;&gt;&lt;script&gt;x&lt;/script&gt;"');
    expect(html).toContain('content="red&#39; onload=&#39;x"');
  });

  test("HTML without </head> stays as it is", () => {
    expect(createPwaShell(pwa, build).injectHeadTags("<div>fragment</div>")).toBe(
      "<div>fragment</div>",
    );
  });
});

describe("createPwaShell — cache name", () => {
  test.each(["/", "/a/", "/tenant/app/"])(
    "the web client derives the same scope prefix for base path %s",
    async (basePath) => {
      const { cacheName } = createPwaShell({ ...pwa, basePath }, build);
      expect(cacheName.startsWith(await pwaCacheScopePrefixOf(basePath))).toBe(true);
    },
  );

  test("is stable for the same build and changes with a new build", () => {
    const first = createPwaShell(pwa, build).cacheName;
    expect(first.startsWith(PWA_CACHE_NAME_PREFIX)).toBe(true);
    expect(createPwaShell(pwa, build).cacheName).toBe(first);
    expect(createPwaShell(pwa, { ...build, buildToken: "b2" }).cacheName).not.toBe(first);
    expect(
      createPwaShell(pwa, { ...build, appShellUrls: ["/assets/client-new.js"] }).cacheName,
    ).not.toBe(first);
  });
});

describe("service worker — requests it leaves alone", () => {
  type FetchInit = Parameters<ServiceWorkerSandbox["dispatchFetch"]>[1];

  test.each<[string, FetchInit]>([
    ["/api/query", {}],
    ["/api", {}],
    ["/sse", {}],
    ["/sse/stream", {}],
    ["/auth/login", {}],
    ["/_reload", {}],
    ["/health", {}],
    ["/build-info.json", {}],
    ["/sw.js", {}],
    ["/assets/client-abc.js", { method: "POST" }],
    ["/assets/live.js", { accept: "text/event-stream" }],
    ["https://cdn.other.example/assets/lib.js", {}],
    ["/feed.xml", {}],
    ["/api/files/1", { mode: "navigate" }],
  ])("%s %j", async (path, init) => {
    const worker = await serviceWorkerOf();
    expect(await worker.dispatchFetch(path, init)).toBeUndefined();
  });
});

describe("service worker — install and activate", () => {
  test("install caches shell, manifest, icons and bundles, then takes over at once", async () => {
    const shell = createPwaShell(pwa, build);
    const worker = await serviceWorkerOf(shell);
    await worker.install();
    const cached = cachedPaths(worker, shell);
    expect(cached.sort()).toEqual(
      [
        "/",
        "/manifest.webmanifest",
        "/icons/192.png",
        "/icons/512.png",
        "/icons/maskable-1024.png",
        "/assets/client-abc.js",
        "/assets/styles-def.css",
      ].sort(),
    );
    expect(worker.calls.skipWaiting).toBe(1);
  });

  test("a missing or no-store file is skipped without failing the install", async () => {
    const shell = createPwaShell(pwa, build);
    const worker = await serviceWorkerOf(shell);
    worker.setNetwork((url) => {
      const path = new URL(url).pathname;
      if (path === "/icons/512.png") return basicResponse("missing", { status: 404 });
      if (path === "/icons/192.png") throw new TypeError("offline");
      if (path === "/") return basicResponse("shell", { headers: { "cache-control": "no-store" } });
      return basicResponse(path);
    });
    await worker.install();
    const cached = cachedPaths(worker, shell);
    expect(cached).not.toContain("/icons/512.png");
    expect(cached).not.toContain("/icons/192.png");
    expect(cached).not.toContain("/");
    expect(cached).toContain("/assets/client-abc.js");
    expect(worker.calls.skipWaiting).toBe(1);
  });

  test("a redirected response is not cached, a navigation offline then has no stale redirect", async () => {
    const shell = createPwaShell(pwa, build);
    const worker = await serviceWorkerOf(shell);
    worker.setNetwork((url) =>
      new URL(url).pathname === "/" ? redirectedBasicResponse("moved") : basicResponse("ok"),
    );
    await worker.install();
    const cached = cachedPaths(worker, shell);
    expect(cached).not.toContain("/");
    expect(cached).toContain("/assets/client-abc.js");
  });

  test("activate drops its older caches, keeps foreign ones and claims the clients", async () => {
    const shell = createPwaShell(pwa, build);
    const worker = await serviceWorkerOf(shell);
    const ownScopePrefix = shell.cacheName.slice(0, shell.cacheName.lastIndexOf("-") + 1);
    const otherScopeCache = `${PWA_CACHE_NAME_PREFIX}${"f".repeat(8)}-${"0".repeat(16)}`;
    expect(otherScopeCache.startsWith(ownScopePrefix)).toBe(false);
    worker.cacheStore.set(`${ownScopePrefix}old`, new Map());
    // Cache names had no scope part before several apps could share one origin.
    worker.cacheStore.set(`${PWA_CACHE_NAME_PREFIX}0123456789abcdef`, new Map());
    worker.cacheStore.set(otherScopeCache, new Map());
    worker.cacheStore.set("other-library-cache", new Map());
    await worker.install();
    await worker.activate();
    expect([...worker.cacheStore.keys()].sort()).toEqual(
      [shell.cacheName, otherScopeCache, "other-library-cache"].sort(),
    );
    expect(worker.calls.claim).toBe(1);
  });
});

describe("service worker — fetch strategies", () => {
  test("a navigation goes to the network while online, even when it fails with 500", async () => {
    const worker = await serviceWorkerOf();
    await worker.install();
    worker.setNetwork(() => basicResponse("server error", { status: 500 }));
    const res = await worker.dispatchFetch("/tasks/42", { mode: "navigate" });
    expect(res?.status).toBe(500);
  });

  test("a navigation while offline answers the cached shell", async () => {
    const worker = await serviceWorkerOf();
    worker.setNetwork(() => basicResponse("SHELL"));
    await worker.install();
    goOffline(worker);
    const res = await worker.dispatchFetch("/tasks/42", { mode: "navigate" });
    expect(await res?.text()).toBe("SHELL");
  });

  test("a hashed asset is answered from the cache without the network", async () => {
    const worker = await serviceWorkerOf();
    await worker.install();
    worker.networkRequests.length = 0;
    const res = await worker.dispatchFetch("/assets/client-abc.js");
    expect(await res?.text()).toBe("network:/assets/client-abc.js");
    expect(worker.networkRequests).toEqual([]);
  });

  test("a lazy chunk under /assets is cached on first use", async () => {
    const worker = await serviceWorkerOf();
    await worker.install();
    await worker.dispatchFetch("/assets/chunk-9.js");
    goOffline(worker);
    const res = await worker.dispatchFetch("/assets/chunk-9.js");
    expect(await res?.text()).toBe("network:/assets/chunk-9.js");
  });

  test("an unhashed shell file is fetched fresh online and served from the cache offline", async () => {
    const shell = createPwaShell(pwa, { appShellUrls: ["/client.js"], buildToken: "dev" });
    const worker = await serviceWorkerOf(shell);
    await worker.install();
    worker.setNetwork(() => basicResponse("client v2"));
    expect(await (await worker.dispatchFetch("/client.js"))?.text()).toBe("client v2");
    goOffline(worker);
    expect(await (await worker.dispatchFetch("/client.js"))?.text()).toBe("client v2");
  });
});

describe("createPwaShell — base path", () => {
  const underA = createPwaShell({ ...pwa, basePath: "/a/" }, build);
  const workerUnderA = () => serviceWorkerOf(underA, "/a/sw.js");

  test.each([
    "a/",
    "/a",
    "//evil.example/",
    "/a/../",
    "/a//",
    "/a/./",
    "/a/?x=1",
    "/a/#x",
    "/a b/",
  ])("rejects basePath %j at boot", (basePath) => {
    expect(() => createPwaShell({ ...pwa, basePath }, build)).toThrow(/basePath/);
  });

  test("the manifest scopes start_url and scope to the base path", async () => {
    const res = respondTo(underA, "/a/manifest.webmanifest");
    expect(await res?.json()).toMatchObject({ id: "/a/", start_url: "/a/", scope: "/a/" });
  });

  test("only the prefixed paths are answered", () => {
    expect(respondTo(underA, "/sw.js")).toBeUndefined();
    expect(respondTo(underA, "/manifest.webmanifest")).toBeUndefined();
    expect(respondTo(underA, "/a/sw.js")?.status).toBe(200);
  });

  test("head tags point at the prefixed manifest and worker", () => {
    const head = underA.injectHeadTags(SHELL_HTML);
    expect(head).toContain('<link rel="manifest" href="/a/manifest.webmanifest" />');
    expect(head).toContain('<meta name="kumiko-pwa-sw" content="/a/sw.js" />');
  });

  test("the cache name differs from the root variant", () => {
    expect(underA.cacheName).not.toBe(createPwaShell(pwa, build).cacheName);
  });

  test("install precaches the shell and manifest under the base path, assets stay at the root", async () => {
    const worker = await workerUnderA();
    await worker.install();
    const cached = cachedPaths(worker, underA);
    expect(cached).toContain("/a/");
    expect(cached).toContain("/a/manifest.webmanifest");
    expect(cached).toContain("/assets/client-abc.js");
    expect(cached).not.toContain("/");
  });

  test("an offline navigation falls back to the shell under the base path", async () => {
    const worker = await workerUnderA();
    answerWithPath(worker);
    await worker.install();
    goOffline(worker);
    const res = await worker.dispatchFetch("/a/tasks/42", { mode: "navigate" });
    expect(await res?.text()).toBe("shell:/a/");
  });

  test("two apps on one origin keep each other's cache, and a new version replaces only its own", async () => {
    const sharedCaches = new Map<string, Map<string, Response>>();
    const deploy = async (shell: PwaShell, workerPath: string) => {
      const worker = await serviceWorkerOf(shell, workerPath, sharedCaches);
      answerWithPath(worker);
      await worker.install();
      await worker.activate();
      return worker;
    };
    const shellB = createPwaShell({ ...pwa, basePath: "/b/" }, build);
    const workerA = await deploy(underA, "/a/sw.js");
    await deploy(shellB, "/b/sw.js");

    expect(sharedCaches.has(underA.cacheName)).toBe(true);
    expect(sharedCaches.has(shellB.cacheName)).toBe(true);
    goOffline(workerA);
    const res = await workerA.dispatchFetch("/a/tasks/1", { mode: "navigate" });
    expect(await res?.text()).toBe("shell:/a/");

    const nextA = createPwaShell({ ...pwa, basePath: "/a/" }, { ...build, buildToken: "b2" });
    await deploy(nextA, "/a/sw.js");
    expect([...sharedCaches.keys()].sort()).toEqual([nextA.cacheName, shellB.cacheName].sort());
  });

  test("/api stays uncached and /assets stays cache-first", async () => {
    const worker = await workerUnderA();
    await worker.install();
    expect(await worker.dispatchFetch("/api/query")).toBeUndefined();
    expect(await worker.dispatchFetch("/a/sw.js")).toBeUndefined();
    worker.networkRequests.length = 0;
    const res = await worker.dispatchFetch("/assets/client-abc.js");
    expect(await res?.text()).toBe("network:/assets/client-abc.js");
    expect(worker.networkRequests).toEqual([]);
  });
});

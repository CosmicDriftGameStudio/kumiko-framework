// What a booted app answers on page and asset URLs: static fallback, hostDispatch, the default
// CSP, and the UI schema endpoint. Driven through handle.fetch, because the static-fallback
// wrapper sits outside the Hono app.

import { describe, expect, test } from "bun:test";
import {
  APEX_LIGHTBOX_SCRIPT_CSP_HASH,
  renderApexPage,
} from "@cosmicdrift/kumiko-renderer/headless/apex";
import { AUTH_COOKIE_BASE, sessionCookieName } from "@cosmicdrift/kumiko-types/session-cookies";
import type { ProdAppHandle, RunProdAppOptions } from "../run-prod-app.ts";
import {
  bootSuite,
  get,
  seen,
  TENANT_ID,
  tokenOf,
  widgetEntity,
  widgetFeature,
} from "./boot-stage.ts";

const suite = bootSuite({ entities: [widgetEntity] });

const SHELL = "<html>SPA shell</html>";
const ROBOTS = "User-agent: *\nAllow: /";
const siteFiles = { "index.html": SHELL, "robots.txt": ROBOTS, "feed.xml": "<disk-version />" };

type Options = Partial<RunProdAppOptions>;

const bootStatic = async (files: Record<string, string>, options: Options = {}) =>
  suite.bootProd({
    features: [widgetFeature],
    staticDir: await suite.tempDir(files),
    ...options,
  });

const apiOnly: Options = { staticDir: undefined };
const probeRoute: Options = {
  extraRoutes: [
    {
      method: "GET",
      path: "/probe/:id",
      entry: "anonymous",
      handler: (c) => c.text("not found", 404),
    },
  ],
};
const feedRoute: Options = {
  extraRoutes: [
    {
      method: "GET",
      path: "/feed.xml",
      entry: "anonymous",
      handler: (c) => c.body("<hono-version />", 200),
    },
  ],
};
const anonymousAllowed: Options = { anonymousAccess: { defaultTenantId: TENANT_ID } };

const notTheShell = expect.not.stringContaining("SPA shell");
const page = (body: string) => ({ status: 200, body, leaksMarker: false });
const missing = (body: unknown = notTheShell) => ({ status: 404, body, leaksMarker: false });

describe("static fallback", () => {
  test.each<[string, Options, string, string, unknown]>([
    ["an extraRoute beats the disk file", feedRoute, "GET", "/feed.xml", page("<hono-version />")],
    ["a disk file without a route is served", {}, "GET", "/robots.txt", page(ROBOTS)],
    ["an unknown path gets the SPA shell", {}, "GET", "/some/spa/route", page(SHELL)],
    ["so does one next to a 404ing route", probeRoute, "GET", "/some/client-route", page(SHELL)],
    ["HEAD mirrors GET", {}, "HEAD", "/some/spa/route", { status: 200, leaksMarker: false }],
    // Masking it as the shell with 200 would hide default-deny reads.
    ["a route's own 404 stays 404", probeRoute, "GET", "/probe/missing", missing("not found")],
    // Anonymous access gets the request past the auth guard and into the router.
    ["an unknown /api path stays 404", anonymousAllowed, "GET", "/api/unknown-route", missing()],
    // 200 with the shell would tell a webhook provider that the event was delivered.
    ["POST without a route is 404", {}, "POST", "/webhooks/subscription/stripe", missing()],
    ["POST on a disk file is 404", {}, "POST", "/robots.txt", missing()],
    // Without staticDir the handler is app.fetch itself, a second place that strips the marker.
    ["API-only: a router miss", { ...probeRoute, ...apiOnly }, "GET", "/unknown/path", missing()],
    [
      "API-only: a route's own 404",
      { ...probeRoute, ...apiOnly },
      "GET",
      "/probe/missing",
      missing("not found"),
    ],
  ])("%s", async (_name, options, method, path, expected) => {
    const app = await bootStatic(siteFiles, options);

    expect(await seen(get(app, path, { method }))).toMatchObject(expected as object);
  });

  test.each(["/robots.txt", "/some/spa/route"])("If-None-Match answers 304 on %s", async (path) => {
    const app = await bootStatic(siteFiles);
    const etag = (await get(app, path)).headers.get("etag") ?? "";
    expect(etag).not.toBe("");

    expect(await seen(get(app, path, { headers: { "if-none-match": etag } }))).toEqual({
      status: 304,
      body: "",
      leaksMarker: false,
    });
  });
});

const appFiles = {
  "index.html": "<html><body>PUBLIC</body><script src=/client.js></script></html>",
  "admin.html": "<html><body>ADMIN</body><script src=/client.js></script></html>",
  "assets/app-abc.js": "console.log('app');",
};

const cspOf = async (app: ProdAppHandle, host: string) =>
  (await get(app, `http://${host}/`)).headers.get("content-security-policy");

describe("hostDispatch", () => {
  test("picks html, redirect or 404 per host; assets skip it", async () => {
    const app = await bootStatic(appFiles, {
      hostDispatch: ({ host }) => {
        if (host === "admin.example.test") return { kind: "html", file: "admin.html" };
        if (host === "demo.example.test") return { kind: "html", file: "index.html" };
        if (host === "apex.example.test") {
          return { kind: "redirect", to: "https://target.example", status: 302 };
        }
        return { kind: "not-found" };
      },
    });

    // Neither page carries a schema: the client fetches it from /api/schema after sign-in.
    expect(await seen(get(app, "http://demo.example.test/"))).toEqual(page(appFiles["index.html"]));
    expect(await seen(get(app, "http://admin.example.test/"))).toEqual(
      page(appFiles["admin.html"]),
    );
    const redirect = await get(app, "http://apex.example.test/");
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("Location")).toBe("https://target.example");
    expect(await seen(get(app, "http://unknown.example.test/"))).toMatchObject({ status: 404 });
    // The client loads bundles by absolute URL, whatever the host.
    expect(await seen(get(app, "http://unknown.example.test/assets/app-abc.js"))).toEqual(
      page(appFiles["assets/app-abc.js"]),
    );
  });

  test("an async dispatcher queries as the system through deps.systemQuery", async () => {
    let answer: unknown;
    const app = await bootStatic(siteFiles, {
      hostDispatch: async (_req, deps) => {
        answer = await deps.systemQuery("prod-probe:query:ping", {}, TENANT_ID);
        return { kind: "not-found" };
      },
    });

    expect(await seen(get(app, "/"))).toMatchObject({ status: 404 });
    expect(answer).toEqual({ pong: true });
  });

  test("a per-host CSP wins, other hosts get the default with the build hashes", async () => {
    const hash = `sha256-${"B".repeat(43)}=`;
    const hostCsp = "default-src 'self'; script-src 'self'";
    const app = await bootStatic(
      { ...appFiles, "csp-hashes.json": JSON.stringify({ scriptSrc: [hash] }) },
      {
        hostDispatch: ({ host }) => ({
          kind: "html",
          file: "index.html",
          ...(host === "special.example.test" && { csp: hostCsp }),
        }),
      },
    );

    expect(await cspOf(app, "special.example.test")).toBe(hostCsp);
    expect(await cspOf(app, "other.example.test")).toContain(`script-src 'self' '${hash}'`);
  });
});

describe("default CSP", () => {
  test("is on without configuration; csp: false removes only it", async () => {
    expect(await cspOf(await bootStatic(appFiles), "x.example.test")).toContain(
      "default-src 'self'",
    );

    const app = await bootStatic(appFiles, { securityHeaders: { csp: false } });
    expect(await cspOf(app, "x.example.test")).toBeNull();
    expect((await get(app, "/")).headers.get("x-frame-options")).toBe("DENY");
  });

  test("covers apex pages the app renders into staticDir after kumiko build", async () => {
    const landing = renderApexPage({
      brand: { tokensCss: ":root{--primary:#123;}" },
      head: { lang: "en", title: "Landing", description: "Landing page" },
      header: { brand: { href: "/", label: "Acme" } },
      sections: [],
      footer: { brand: { label: "Acme" } },
    });
    const app = await bootStatic({
      ...appFiles,
      "csp-hashes.json": JSON.stringify({ scriptSrc: [] }),
      "pages/en/landing.html": landing,
    });

    expect(await cspOf(app, "x.example.test")).toContain(`'${APEX_LIGHTBOX_SCRIPT_CSP_HASH}'`);
  });
});

describe("GET /api/schema", () => {
  const schemaFor = async (app: ProdAppHandle, headers: Record<string, string>) => {
    const response = await get(app, "/api/schema", { headers });
    expect(response.status).toBe(200);
    const { features }: { features: { searchAdapterMissing?: boolean }[] } = await response.json();
    expect(features.length).toBeGreaterThan(0);
    return features.map((feature) => feature.searchAdapterMissing === true);
  };

  test("answers a session cookie, not a visitor; no page carries the schema", async () => {
    const app = await bootStatic(appFiles);

    expect(await seen(get(app, "/"))).toEqual(page(appFiles["index.html"]));
    expect(await seen(get(app, "/some/spa/route"))).toEqual(page(appFiles["index.html"]));
    expect((await get(app, "/api/schema")).status).toBe(401);
    // Without `auth:` the cookie names follow NODE_ENV, so there is no __Host- prefix here.
    const cookieName = sessionCookieName(AUTH_COOKIE_BASE, { secure: false });
    await schemaFor(app, { Cookie: `${cookieName}=${await tokenOf(app)}` });
  });

  test("stays closed for the synthesised anonymous user", async () => {
    const app = await bootStatic(siteFiles, anonymousAllowed);

    expect((await get(app, "/api/schema")).status).toBe(401);
  });

  test.each<[string, Options, boolean]>([
    ["absent marks every feature", {}, true],
    [
      "wired marks none",
      { extraContext: { searchAdapter: { configure: async () => {}, search: async () => [] } } },
      false,
    ],
  ])("extraContext.searchAdapter %s as searchAdapterMissing", async (_name, options, missing) => {
    const app = await bootStatic(siteFiles, options);

    const marks = await schemaFor(app, { Authorization: `Bearer ${await tokenOf(app)}` });
    expect(new Set(marks)).toEqual(new Set([missing]));
  });
});

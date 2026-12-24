// createKumikoServer without a test stack: rejected boots, stylesheet choice, live reload,
// shutdown, default page and host dispatch.

import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { createHostDispatch } from "@cosmicdrift/kumiko-bundled-features/host-routing";
import type { PageHeadSystemQuery } from "@cosmicdrift/kumiko-renderer/headless/apex";
import type { HostDispatchFn } from "@cosmicdrift/kumiko-server-runtime/run-prod-app";
import { DEFAULT_HTML } from "../create-kumiko-server-html.ts";
import {
  broadcastReload,
  createReloadHub,
  openReloadStream,
} from "../create-kumiko-server-reload.ts";
import { createDevServerStop } from "../create-kumiko-server-shutdown.ts";
import {
  resolveStylesheet,
  resolveStylesheetWatch,
  STYLESHEET_WATCH_ENV,
} from "../create-kumiko-server-stylesheet.ts";
import { toDevHostDispatch } from "../host-dispatch-adapter.ts";
import { devServers } from "./dev-server-stage.ts";

const { boot, folder } = devServers();

describe("a rejected boot", () => {
  const clientEntries = [{ name: "admin", sourceFile: "src/client-admin.tsx" }];

  test("clientEntry and clientEntries are mutually exclusive", async () => {
    await expect(boot({ clientEntry: "src/client.tsx", clientEntries })).rejects.toThrow(
      /mutually exclusive/,
    );
  });

  test("clientEntries need a hostDispatch", async () => {
    await expect(boot({ clientEntries })).rejects.toThrow(/hostDispatch/);
  });

  test("kills the Tailwind watcher when a later boot phase throws", async () => {
    let killed = 0;
    await expect(
      boot({
        htmlPath: join(folder(), "missing-template", "index.html"),
        _startStylesheet: async () => ({
          outPath: "/unused/styles.css",
          kill: () => {
            killed += 1;
          },
        }),
      }),
    ).rejects.toThrow(/ENOENT/);
    expect(killed).toBe(1);
  });

  test("a client entry with a syntax error fails the client bundle", async () => {
    const clientEntry = join(folder({ "client.tsx": "const x = {{{\n" }), "client.tsx");
    await expect(boot({ clientEntry, stylesheet: false })).rejects.toThrow(
      /client bundle failed|Bundle failed/,
    );
  });

  test("an error thrown by the bundler reaches the caller", async () => {
    await expect(
      boot({
        clientEntry: join(folder({ "client.tsx": "// noop\n" }), "client.tsx"),
        stylesheet: false,
        _buildBundle: async () => {
          throw new Error("stub build blew up");
        },
      }),
    ).rejects.toThrow(/stub build blew up/);
  });
});

describe("resolveStylesheet", () => {
  const withClientEntry = { features: [], clientEntry: "./entry.tsx" };

  test("a relative path is resolved against the working directory", () => {
    expect(resolveStylesheet({ features: [], stylesheet: "./some/stylesheet.css" })).toBe(
      join(process.cwd(), "some/stylesheet.css"),
    );
  });

  test("an absolute path stays as it is", () => {
    expect(resolveStylesheet({ features: [], stylesheet: "/abs/path/styles.css" })).toBe(
      "/abs/path/styles.css",
    );
  });

  test("false turns the stylesheet off", () => {
    expect(resolveStylesheet({ ...withClientEntry, stylesheet: false })).toBeUndefined();
  });

  test("without a client entry there is no stylesheet", () => {
    expect(resolveStylesheet({ features: [] })).toBeUndefined();
  });

  test("the default is the stylesheet of the renderer", () => {
    expect(resolveStylesheet(withClientEntry)).toMatch(/renderer\/src\/web\/styles\.css$/);
  });

  test("a renderer that cannot be resolved gives no stylesheet instead of an error", () => {
    folder({}, { cwd: true });
    expect(resolveStylesheet(withClientEntry)).toBeUndefined();
  });

  // As in the production build, so an app with a theme does not have to set `stylesheet`.
  test("src/styles.css of the app wins over the renderer default", () => {
    const appRoot = folder({ "src/styles.css": "/* app theme */" }, { cwd: true });
    expect(resolveStylesheet(withClientEntry)).toBe(join(appRoot, "src/styles.css"));
  });
});

describe("resolveStylesheetWatch", () => {
  test.each([
    ["the option false", { stylesheetWatch: false }, undefined, false],
    ["the option true over env 0", { stylesheetWatch: true }, "0", true],
    ["env 0", {}, "0", false],
    ["env 1", {}, "1", true],
    ["neither option nor env", {}, undefined, true],
  ])("%s", (_case, options, envValue, watches) => {
    expect(resolveStylesheetWatch(options, { [STYLESHEET_WATCH_ENV]: envValue })).toBe(watches);
  });
});

describe("live reload streams", () => {
  test("cancelling a stream removes its own client from the hub", async () => {
    const hub = createReloadHub();
    const response = openReloadStream(hub);
    expect(hub.clients.size).toBe(1);

    await response.body?.cancel();
    expect(hub.clients.size).toBe(0);
  });

  test("cancelling one of two streams keeps the other receiving reloads", async () => {
    const hub = createReloadHub();
    const cancelled = openReloadStream(hub);
    const reader = openReloadStream(hub).body?.getReader();
    await reader?.read();
    await reader?.read();

    await cancelled.body?.cancel();
    expect(hub.clients.size).toBe(1);

    broadcastReload(hub, "a.ts");
    const chunk = await reader?.read();
    expect(new TextDecoder().decode(chunk?.value)).toContain('event: reload\ndata: "a.ts"');
  });
});

test("a second stop() joins the first teardown instead of running another", async () => {
  let teardowns = 0;
  const countTeardown = async (): Promise<void> => {
    teardowns += 1;
  };
  // A persistent DB keeps its job queues, so the stack's Redis client is never duplicated.
  const duplicate = (): never => {
    throw new Error("unexpected duplicate()");
  };
  const stop = createDevServerStop({
    watcherAbort: new AbortController(),
    killTailwind: undefined,
    server: undefined,
    stack: { cleanup: countTeardown, redis: { redis: { duplicate } } },
    devJobRunners: { runners: [], stop: countTeardown },
    dbMode: { devDbName: "d", persistentDb: true, jobQueueNamePrefix: "j", sseChannelPrefix: "s" },
    ownedRedisSseBroker: undefined,
  });

  const first = stop();
  expect(stop()).toBe(first);
  await first;
  await stop();
  expect(teardowns).toBe(2);
});

// Otherwise a mobile keyboard covers position:fixed bottom bars (wizard Next button).
test("the viewport of the default page keeps fixed bars above the mobile keyboard", () => {
  expect(DEFAULT_HTML).toContain(
    '<meta name="viewport" content="width=device-width,initial-scale=1,interactive-widget=resizes-content" />',
  );
});

describe("toDevHostDispatch", () => {
  const systemQuery: PageHeadSystemQuery = async (_type, payload) => ({
    exists:
      typeof payload === "object" && payload !== null && "key" in payload && payload.key === "acme",
  });
  const dispatch = createHostDispatch({
    tenantBy: "host",
    baseDomain: "example.test",
    apex: { file: "index.html" },
    tenant: { file: "tenant.html", csp: "default-src 'self'" },
    unknownTenant: { file: "unknown-tenant.html" },
    locales: { default: "de", prefixed: ["en"] },
  });
  // Compile-time pin: the bundled dispatch must fit runProdApp's hostDispatch unchanged.
  const prodHostDispatch: HostDispatchFn = dispatch;
  const devDispatch = toDevHostDispatch(dispatch, {
    entries: { "tenant.html": "tenant" },
    staticDir: "dist/static",
  });
  const deps = { systemQuery, cspScriptHashes: [] };

  test("prod gets the per-surface CSP that dev drops", async () => {
    expect(
      await prodHostDispatch({ host: "acme.example.test", path: "/", search: "" }, deps),
    ).toEqual({ kind: "html", file: "tenant.html", csp: "default-src 'self'" });
  });

  test.each([
    [
      "a mapped prod file becomes the dev client entry",
      "acme.example.test:3000",
      "/",
      { kind: "html", entryName: "tenant" },
    ],
    [
      "an unmapped prod file is served verbatim from staticDir",
      "example.test",
      "/",
      { kind: "static-html", file: "dist/static/index.html" },
    ],
    [
      "an unknown tenant keeps the 404 page",
      "nope.example.test",
      "/",
      { kind: "not-found", file: "dist/static/unknown-tenant.html" },
    ],
    [
      "a redirect passes through with the query string",
      "example.test",
      "/de/pricing?ref=x",
      { kind: "redirect", to: "/pricing?ref=x", status: 301 },
    ],
  ])("%s", async (_case, host, path, result) => {
    const request = new Request(`http://localhost:3000${path}`, { headers: { host } });
    expect<unknown>(await devDispatch(request, deps)).toEqual(result);
  });
});

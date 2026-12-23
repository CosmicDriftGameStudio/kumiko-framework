import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { readSseFrames, withEnv } from "@cosmicdrift/kumiko-testing/helpers";
import type { CreateKumikoServerOptions, KumikoServerHandle } from "../create-kumiko-server.ts";
import { PROD_BUNDLES_ENV } from "../create-kumiko-server-client-bundles.ts";
import { STYLESHEET_WATCH_ENV } from "../create-kumiko-server-stylesheet.ts";
import { devServers, get, probeFeature, seen } from "./dev-server-stage.ts";

const { boot, folder } = devServers();

const JAVASCRIPT = "application/javascript; charset=utf-8";

// public/ belongs to the working directory, so the server boots inside the app folder.
describe("createKumikoServer serves the files of public/ and the renderer's fonts", () => {
  const FONT = "ibm-plex-sans-latin-400.woff2";
  const FONT_FILE = join(import.meta.dir, "../../../renderer/src/web/fonts", FONT);

  const robotsRouteFeature = defineFeature("dev-server-probe-robots-route", (r) => {
    r.httpRoute({
      method: "GET",
      path: "/robots.txt",
      anonymous: true,
      handler: async (c) => c.text("ROUTE-ROBOTS", 200),
    });
  });

  const suite = devServers(afterAll);
  let server: KumikoServerHandle;
  beforeAll(async () => {
    const dir = suite.folder(
      {
        "public/marketing/hero.png": "PNGDATA",
        "public/photo.webp": "WEBPDATA",
        "public/robots.txt": "FILE-ROBOTS",
        "public/sw.js": "// the app's own sw.js",
        "secret.txt": "TOP-SECRET",
      },
      { cwd: true },
    );
    // Lexically inside public/: only the realpath guard catches it.
    symlinkSync(join(dir, "secret.txt"), join(dir, "public/leak.txt"));
    server = await suite.boot({ features: [probeFeature, robotsRouteFeature] });
  });

  test.each([
    ["a file", "/marketing/hero.png", "image/png", "PNGDATA"],
    ["a webp file", "/photo.webp", "image/webp", "WEBPDATA"],
    ["a feature route before the file", "/robots.txt", "text/plain; charset=UTF-8", "ROUTE-ROBOTS"],
    ["the app's own sw.js", "/sw.js", "text/javascript; charset=utf-8", "// the app's own sw.js"],
  ])("%s: GET %s", async (_name, path, type, body) => {
    expect(await seen(get(server, path))).toEqual({ status: 200, type, body });
  });

  test("HEAD answers with the file's content type", async () => {
    const response = await get(server, "/marketing/hero.png", { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
  });

  test("a path without a dot gets the shell, without pwa free of its tags", async () => {
    const { body, ...head } = await seen(get(server, "/some/client-route"));
    expect(head).toEqual({ status: 200, type: "text/html; charset=utf-8" });
    expect(body).toContain('<div id="root">');
    expect(body).not.toContain('rel="manifest"');
    expect(body).not.toContain("kumiko-pwa-sw");
  });

  test("a font arrives byte for byte", async () => {
    const response = await get(server, `/assets/kumiko/fonts/${FONT}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("font/woff2");
    expect(readFileSync(FONT_FILE).equals(await response.bytes())).toBe(true);
  });

  test.each([
    "/../secret.txt",
    // An encoded slash survives URL parsing, so this one reaches the path guard.
    "/%2e%2e%2fsecret.txt",
    "/..%5Csecret.txt",
    "/leak.txt",
    // A NUL byte must not end as a 500 from readFile.
    "/foo%00.png",
    "/assets/kumiko/fonts/nope.woff2",
    "/assets/kumiko/fonts/OFL.txt",
    "/assets/kumiko/fonts/../styles.css",
    "/assets/kumiko/fonts/..%2fstyles.css",
    "/assets/kumiko/fonts/%2e%2e%2f%2e%2e%2fpackage.json",
    `/assets/kumiko/fonts/${FONT}/x`,
  ])("%s is a 404 and leaks nothing", async (path) => {
    const { status, body } = await seen(get(server, path));
    expect(status).toBe(404);
    expect(body).not.toContain("TOP-SECRET");
  });
});

test("a public/ that is itself a symlink serves its files and nothing beside them", async () => {
  const files = { "shared-assets/logo.png": "PNGDATA", "secret.txt": "TOP-SECRET" };
  const dir = folder(files, { cwd: true });
  symlinkSync(join(dir, "shared-assets"), join(dir, "public"));
  const server = await boot();
  expect(await seen(get(server, "/logo.png"))).toMatchObject({ status: 200, body: "PNGDATA" });
  expect((await get(server, "/%2e%2e%2fsecret.txt")).status).toBe(404);
  expect((await get(server, "/..%5Csecret.txt")).status).toBe(404);
});

test("pwa adds its tags to the shell and serves manifest and worker over the app's sw.js", async () => {
  folder({ "public/sw.js": "// the app's own sw.js" }, { cwd: true });
  const server = await boot({
    pwa: {
      name: "Tasks Pro",
      shortName: "Tasks",
      themeColor: "#0f172a",
      backgroundColor: "#ffffff",
      icons: [{ src: "/icons/192.png", sizes: "192x192", type: "image/png" }],
    },
  });
  const shell = (await seen(get(server, "/tasks/1"))).body;
  expect(shell).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
  expect(shell).toContain('<meta name="kumiko-pwa-sw" content="/sw.js" />');

  const manifest = await get(server, "/manifest.webmanifest");
  expect(manifest.headers.get("content-type")).toBe("application/manifest+json");
  expect(await manifest.json()).toMatchObject({ name: "Tasks Pro", display: "standalone" });

  const worker = await seen(get(server, "/sw.js"));
  expect(worker.type).toBe("text/javascript; charset=utf-8");
  expect(worker.body).not.toContain("the app's own sw.js");
});

describe("createKumikoServer builds the stylesheet", () => {
  test("a missing stylesheet boots without CSS", async () => {
    const dir = folder({ "client.tsx": "" });
    const server = await boot({
      clientEntry: join(dir, "client.tsx"),
      stylesheet: join(dir, "does-not-exist.css"),
      _buildBundle: async () => ({ js: "// stub", map: "" }),
    });
    expect(await seen(get(server, "/styles.css"))).toMatchObject({
      status: 404,
      body: "no stylesheet",
    });
  });

  test("KUMIKO_DEV_STYLESHEET_WATCH=0 serves the built CSS and leaves no --watch process", async () => {
    // Without an import and with a number: Tailwind and lightningcss keep it as it is.
    const css = ".kumiko-probe { --probe-marker: 42; }\n";
    const stylesheet = join(folder({ "styles.css": css }), "styles.css");
    const server = await withEnv({ [STYLESHEET_WATCH_ENV]: "0" }, () => boot({ stylesheet }));
    expect(await seen(get(server, "/styles.css"))).toMatchObject({
      status: 200,
      body: expect.stringContaining("--probe-marker: 42"),
    });

    // -ww: with cut-off arguments the negative check below would always pass.
    const { stdout } = Bun.spawnSync(["ps", "-A", "-ww", "-o", "pid=,args="]);
    const processes = stdout.toString().split("\n");
    expect(processes.some((line) => line.trim().startsWith(`${process.pid} `))).toBe(true);
    const ofThisStylesheet = processes.filter((line) => line.includes(stylesheet));
    expect(ofThisStylesheet.filter((line) => line.includes("--watch"))).toEqual([]);
  });
});

describe("createKumikoServer builds the client bundle", () => {
  test("Bun.build produces /client.js and its source map", async () => {
    const dir = folder({ "client.tsx": "export const ping = 1;\n" });
    // Empty folders for the watch pattern: a file event outside web/ would restart the process.
    for (const name of ["pkg-a", "pkg-b"]) mkdirSync(join(dir, name));
    const server = await boot({
      clientEntry: join(dir, "client.tsx"),
      stylesheet: false,
      watchDirs: [join(dir, "pkg-*")],
    });
    expect(await seen(get(server, "/client.js"))).toEqual({
      status: 200,
      type: JAVASCRIPT,
      body: expect.stringContaining("ping"),
    });
    expect(await seen(get(server, "/client.js.map"))).toMatchObject({
      status: 200,
      body: expect.stringContaining('"sources"'),
    });
  });

  test("the production switch splits lazy chunks, sets NODE_ENV and drops the map", async () => {
    const dir = folder({
      "client.tsx": 'export const loadLazy = async () => (await import("./lazy.ts")).hello();\n',
      "lazy.ts": 'export const hello = () => "env=" + process.env.NODE_ENV;\n',
    });
    const server = await withEnv({ [PROD_BUNDLES_ENV]: "1" }, () =>
      boot({ clientEntry: join(dir, "client.tsx"), stylesheet: false }),
    );
    const client = await seen(get(server, "/client.js"));
    expect(client.status).toBe(200);
    // Only the dynamic import names the lazy chunk; a shared loader chunk is imported statically.
    const lazyChunk = client.body.match(/import\("(?:\.\/)?(chunk-[\w-]+\.js)"\)/)?.[1];
    expect(await seen(get(server, `/${lazyChunk}`))).toEqual({
      status: 200,
      type: JAVASCRIPT,
      body: expect.stringContaining("env=production"),
    });
    expect((await get(server, "/client.js.map")).status).toBe(404);
  });

  // In place of native file events: macOS FSEvents starts late and drops early writes.
  function fakeDirectoryWatch() {
    const queued: string[] = [];
    let wake = () => {};
    const watchDirectory: NonNullable<CreateKumikoServerOptions["_watchDirectory"]> = (
      _dir,
      { signal },
    ) => ({
      async *[Symbol.asyncIterator]() {
        while (!signal.aborted) {
          const filename = queued.shift();
          if (filename !== undefined) {
            yield { filename };
            continue;
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
        }
      },
    });
    const change = (filename: string) => {
      queued.push(filename);
      wake();
    };
    return { watchDirectory, change };
  }

  test("a change rebuilds and reloads; a failed build keeps the last good bundle", async () => {
    const { watchDirectory, change } = fakeDirectoryWatch();
    const failedBuild = Promise.withResolvers<void>();
    let builds = 0;
    const server = await boot({
      clientEntry: join(folder({ "client.tsx": "" }), "client.tsx"),
      stylesheet: false,
      _watchDirectory: watchDirectory,
      _buildBundle: async () => {
        builds += 1;
        if (builds === 2) {
          failedBuild.resolve();
          throw new Error("client bundle failed");
        }
        return { js: `// build-${builds}`, map: "" };
      },
    });
    const bundle = () => seen(get(server, "/client.js"));
    const reloads = await get(server, "/_reload");
    expect(reloads.status).toBe(200);

    change("web/broken.tsx");
    await failedBuild.promise;
    expect(await bundle()).toEqual({ status: 200, type: JAVASCRIPT, body: "// build-1" });

    change("web/fixed.tsx");
    const frames = await readSseFrames(reloads, { until: ({ event }) => event === "reload" });
    const reloaded = frames.filter(({ event }) => event === "reload");
    expect(reloaded.map(({ data }) => JSON.parse(data))).toEqual(["web/fixed.tsx"]);
    expect((await bundle()).body).toBe("// build-3");
  });
});

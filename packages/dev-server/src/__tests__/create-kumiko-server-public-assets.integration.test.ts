import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { defineFeature, type FeatureDefinition } from "@cosmicdrift/kumiko-framework/engine";
import { createKumikoServer, type KumikoServerHandle } from "../create-kumiko-server.ts";
import { probeFeature } from "./create-kumiko-server-probe.ts";

let handle: KumikoServerHandle | undefined;
let appRoot: { dir: string; cwdBefore: string } | undefined;

afterEach(async () => {
  if (handle) {
    await handle.stop();
    handle = undefined;
  }
  if (appRoot) {
    process.chdir(appRoot.cwdBefore);
    rmSync(appRoot.dir, { recursive: true, force: true });
    appRoot = undefined;
  }
});

// Creates a fixture App-Root with these files and makes it the cwd for the server boot.
function useAppRoot(prefix: string, files: Record<string, string> = {}): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  appRoot = { dir, cwdBefore: process.cwd() };
  for (const [relativePath, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, relativePath)), { recursive: true });
    writeFileSync(join(dir, relativePath), content);
  }
  process.chdir(dir);
  return dir;
}

async function boot(feature: FeatureDefinition = probeFeature) {
  const server = await createKumikoServer({
    features: [feature],
    port: 0,
    installSignalHandlers: false,
  });
  handle = server;
  return (path: string, init?: RequestInit) =>
    server.fetch(new Request(`http://localhost${path}`, init));
}

// A dotted GET path (e.g. /marketing/hero.png) used to fall through the SPA
// catch-all's "no dot" filter straight to the API stack and 404 — works in
// prod (buildStaticFallback's disk lookup under staticDir) but not dev,
// which had no public/-serving at all. publicDir is process.cwd()-relative
// (same App-Root convention as resolveStylesheet's src/styles.css lookup),
// so these tests chdir into a fixture directory for the boot.
const probeRobotsRouteFeature = defineFeature("dev-server-probe-robots-route", (r) => {
  r.httpRoute({
    method: "GET",
    path: "/robots.txt",
    anonymous: true,
    handler: async (c) => c.text("ROUTE-ROBOTS", 200),
  });
});

describe("createKumikoServer — public/ static files", () => {
  test("GET on an existing file under public/ → 200, correct content-type + content", async () => {
    useAppRoot("kumiko-public-", { "public/marketing/hero.png": "PNGDATA" });
    const get = await boot();

    const res = await get("/marketing/hero.png");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(await res.text()).toBe("PNGDATA");
  });

  test("a .webp file under public/ is served as image/webp", async () => {
    useAppRoot("kumiko-public-", { "public/photo.webp": "WEBPDATA" });
    const get = await boot();

    const res = await get("/photo.webp");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
  });

  test("traversal attempts never serve a file from outside public/", async () => {
    // The secret is a SIBLING of public/: a traversal that escapes containment would read it.
    const dir = useAppRoot("kumiko-public-traversal-", { "secret.txt": "TOP-SECRET" });
    mkdirSync(join(dir, "public"));
    const get = await boot();

    // URL parsing already collapses a literal ".." segment, so this pins the composed behavior
    // rather than the guard itself.
    const literal = await get("/../secret.txt");
    expect(literal.status).not.toBe(200);

    // The actual vector: an encoded slash survives URL parsing, and without the explicit decode in
    // resolvePublicFilePath this would resolve straight to the secret.
    const encoded = await get("/%2e%2e%2fsecret.txt");
    expect(encoded.status).not.toBe(200);

    // A decoded NUL byte must be a router miss, not a readFile throw -> 500.
    const nul = await get("/foo%00.png");
    expect(nul.status).toBe(404);

    // Nor does the content leak as an error body.
    expect(await literal.clone().text()).not.toContain("TOP-SECRET");
    expect(await encoded.clone().text()).not.toContain("TOP-SECRET");
  });

  test("a symlink under public/ pointing outside it is never served", async () => {
    const dir = useAppRoot("kumiko-public-symlink-", { "secret.txt": "TOP-SECRET" });
    mkdirSync(join(dir, "public"));
    // Lexically inside public/, so only the realpath guard in servePublicFile catches the escape.
    symlinkSync(join(dir, "secret.txt"), join(dir, "public", "leak.txt"));
    const get = await boot();

    const res = await get("/leak.txt");

    expect(res.status).not.toBe(200);
    expect(await res.text()).not.toContain("TOP-SECRET");
  });

  test("a public/ that is itself a symlink still serves its files", async () => {
    const dir = useAppRoot("kumiko-public-linkdir-", {
      "shared-assets/logo.png": "PNGDATA",
      "secret.txt": "TOP-SECRET",
    });
    symlinkSync(join(dir, "shared-assets"), join(dir, "public"));
    const get = await boot();

    const res = await get("/logo.png");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("PNGDATA");
    expect((await get("/%2e%2e%2fsecret.txt")).status).not.toBe(200);
    expect((await get("/..%5Csecret.txt")).status).not.toBe(200);
  });

  test("an r.httpRoute owning a dotted path wins over the file in public/", async () => {
    useAppRoot("kumiko-public-route-", { "public/robots.txt": "FILE-ROBOTS" });
    const get = await boot(probeRobotsRouteFeature);

    const res = await get("/robots.txt");

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ROUTE-ROBOTS");
  });

  test("HEAD on a file under public/ → 200 with the file's content-type", async () => {
    useAppRoot("kumiko-public-head-", { "public/marketing/hero.png": "PNGDATA" });
    const get = await boot();

    const res = await get("/marketing/hero.png", { method: "HEAD" });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
  });

  test("a dot-less path still hits the SPA catch-all, not the public/-file lookup", async () => {
    const dir = useAppRoot("kumiko-public-spa-");
    mkdirSync(join(dir, "public"));
    const get = await boot();

    const res = await get("/some/client-route");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    expect(await res.text()).toMatch(/<div id="root">/);
  });
});

describe("createKumikoServer — renderer/web fonts under /assets/kumiko/fonts", () => {
  const FONTS_SOURCE_DIR = join(import.meta.dir, "../../../renderer/src/web/fonts");

  test("GET on a shipped font → 200, font/woff2, the file's bytes", async () => {
    useAppRoot("kumiko-fonts-");
    const get = await boot();

    const res = await get("/assets/kumiko/fonts/ibm-plex-sans-latin-400.woff2");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("font/woff2");
    const expected = readFileSync(join(FONTS_SOURCE_DIR, "ibm-plex-sans-latin-400.woff2"));
    expect(Buffer.from(await res.arrayBuffer()).equals(expected)).toBe(true);
  });

  test("unknown names and traversal attempts → 404, never file content", async () => {
    useAppRoot("kumiko-fonts-");
    const get = await boot();

    for (const path of [
      "/assets/kumiko/fonts/nope.woff2",
      "/assets/kumiko/fonts/OFL.txt",
      "/assets/kumiko/fonts/../styles.css",
      "/assets/kumiko/fonts/..%2fstyles.css",
      "/assets/kumiko/fonts/%2e%2e%2f%2e%2e%2fpackage.json",
      "/assets/kumiko/fonts/ibm-plex-sans-latin-400.woff2/x",
    ]) {
      expect((await get(path)).status, path).toBe(404);
    }
  });
});

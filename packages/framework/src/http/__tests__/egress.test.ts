import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildPinnedRequest,
  egress,
  untilAborted,
  withManualRedirect,
  withOriginalUrl,
} from "../egress.ts";
import { HostResolutionError } from "../policy.ts";

type Handler = (req: Request) => Response;

const serve = (fetch: Handler, tls?: { cert: Buffer; key: Buffer }) =>
  Bun.serve({ hostname: "127.0.0.1", port: 0, tls, fetch });
const redirect = (status: 302 | 307, location: string) =>
  new Response(null, { status, headers: { location } });
const loopbackOnly = () => egress({ kind: "internal", allowHosts: ["127.0.0.1"] });

// Generated per run: a committed key pair (even self-signed) would trip secret scanners.
function selfSignedCert(commonName: string, subjectAltName: string) {
  const dir = mkdtempSync(join(tmpdir(), "kumiko-egress-tls-test-"));
  const certPath = join(dir, "cert.pem");
  const keyPath = join(dir, "key.pem");
  execFileSync("openssl", [
    ...["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1"],
    ...["-keyout", keyPath, "-out", certPath, "-subj", `/CN=${commonName}`],
    ...["-addext", `subjectAltName=${subjectAltName}`],
  ]);
  return { dir, cert: readFileSync(certPath), key: readFileSync(keyPath) };
}

const echoCounts = new Map<string, number>();

function echoHeaders(req: Request): Response {
  const path = new URL(req.url).pathname;
  echoCounts.set(path, (echoCounts.get(path) ?? 0) + 1);
  return Response.json({
    authorization: req.headers.get("authorization"),
    apiKey: req.headers.get("x-api-key"),
    contentType: req.headers.get("content-type"),
  });
}

let server: ReturnType<typeof Bun.serve>;
let port: number;
const requestCounts = new Map<string, number>();
const requestsTo = (path: string) => requestCounts.get(path) ?? 0;

// "localhost" is the same physical server, but a different hostname string.
const redirectTargets: Record<string, [host: string, path: string]> = {
  "/allowed-redirect": ["127.0.0.1", "/final"],
  "/blocked-redirect": ["localhost", "/final"],
  "/cross-host-redirect": ["localhost", "/final"],
  "/redirect-loop": ["127.0.0.1", "/redirect-loop"],
};
const bodies: Record<string, string> = { "/ok": "hello", "/final": "final" };

beforeAll(() => {
  server = serve((req) => {
    const { pathname } = new URL(req.url);
    requestCounts.set(pathname, requestsTo(pathname) + 1);
    const target = redirectTargets[pathname];
    if (target) return redirect(302, `http://${target[0]}:${port}${target[1]}`);
    const body = bodies[pathname];
    return body ? new Response(body) : new Response("not found", { status: 404 });
  });
  if (typeof server.port !== "number") {
    throw new Error("test server did not report a bound port");
  }
  port = server.port;
});

afterAll(() => {
  server.stop(true);
});

describe("egress internal", () => {
  test("fetches an allowlisted host directly", async () => {
    const res = await loopbackOnly()(`http://127.0.0.1:${port}/ok`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("hello");
  });

  test("rejects a host not in the allowlist without making any request", async () => {
    const before = requestsTo("/ok");
    await expect(loopbackOnly()(`http://localhost:${port}/ok`)).rejects.toThrow();
    expect(requestsTo("/ok")).toBe(before);
  });

  test("follows a redirect to a host that stays inside the allowlist", async () => {
    const res = await loopbackOnly()(`http://127.0.0.1:${port}/allowed-redirect`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("final");
    expect(requestsTo("/allowed-redirect")).toBeGreaterThan(0);
    expect(requestsTo("/final")).toBeGreaterThan(0);
  });

  test.each<[string, RequestInit | undefined]>([
    ["without init", undefined],
    ["even if the caller passes redirect: 'follow'", { redirect: "follow" }],
  ])("does not follow a redirect out of the allowlist, %s", async (_case, init) => {
    const before = requestsTo("/final");
    const url = `http://127.0.0.1:${port}/blocked-redirect`;
    await expect(loopbackOnly()(url, init)).rejects.toThrow();
    expect(requestsTo("/final")).toBe(before);
  });

  // init.headers are replayed on every hop and must not leak across hosts.
  test("rejects a redirect to a different host even when both hosts are allowlisted", async () => {
    const before = requestsTo("/final");
    const fetchIt = egress({ kind: "internal", allowHosts: ["127.0.0.1", "localhost"] });
    await expect(fetchIt(`http://127.0.0.1:${port}/cross-host-redirect`)).rejects.toThrow(
      /crosses host/,
    );
    expect(requestsTo("/final")).toBe(before);
  });

  test("throws once the redirect hop cap is exceeded", async () => {
    await expect(loopbackOnly()(`http://127.0.0.1:${port}/redirect-loop`)).rejects.toThrow(
      /redirects/,
    );
  });
});

describe("egress internal: headers across origin-changing redirects", () => {
  let echoServer: ReturnType<typeof Bun.serve>;
  let hopServer: ReturnType<typeof Bun.serve>;
  let hopUrl: string;

  beforeAll(() => {
    echoServer = serve(echoHeaders);
    hopServer = serve((req) => {
      const { pathname } = new URL(req.url);
      if (pathname === "/to-echo") {
        return redirect(307, `http://127.0.0.1:${echoServer.port}/echo`);
      }
      return pathname === "/same-origin" ? redirect(307, "/echo") : echoHeaders(req);
    });
    hopUrl = `http://127.0.0.1:${hopServer.port}`;
  });

  afterAll(() => {
    echoServer.stop(true);
    hopServer.stop(true);
  });

  const credentials = {
    method: "POST",
    body: "{}",
    headers: {
      authorization: "Bearer secret",
      "x-api-key": "key-1",
      "content-type": "application/json",
    },
  };

  test.each<[string, string, string | null, string | null]>([
    ["drops credential headers when the redirect changes the port", "/to-echo", null, null],
    ["keeps headers on a same-origin redirect", "/same-origin", "Bearer secret", "key-1"],
  ])("%s", async (_case, path, authorization, apiKey) => {
    const res = await loopbackOnly()(hopUrl + path, credentials);
    expect(await res.json()).toEqual({ authorization, apiKey, contentType: "application/json" });
  });

  test("stays stripped after returning to the original origin", async () => {
    let originUrl = "";
    const detour = serve(() => redirect(307, `${originUrl}/echo`));
    const origin = serve((req) =>
      new URL(req.url).pathname === "/start"
        ? redirect(307, `http://127.0.0.1:${detour.port}/detour`)
        : echoHeaders(req),
    );
    originUrl = `http://127.0.0.1:${origin.port}`;
    try {
      const res = await loopbackOnly()(`${originUrl}/start`, credentials);
      expect(await res.json()).toMatchObject({ authorization: null, apiKey: null });
    } finally {
      origin.stop(true);
      detour.stop(true);
    }
  });

  test("allowOrigins rejects a redirect to another port before any request goes out", async () => {
    const before = echoCounts.get("/echo") ?? 0;
    const fetchIt = egress({ kind: "internal", allowOrigins: [hopUrl] });
    await expect(fetchIt(`${hopUrl}/to-echo`, credentials)).rejects.toThrow(
      /^egress\(internal\): redirect target not in allowlist/,
    );
    expect(echoCounts.get("/echo") ?? 0).toBe(before);
  });

  test("allowOrigins follows a redirect within the same origin", async () => {
    const fetchIt = egress({ kind: "internal", allowOrigins: [hopUrl] });
    const res = await fetchIt(`${hopUrl}/same-origin`, credentials);
    expect(await res.json()).toMatchObject({ authorization: "Bearer secret" });
  });
});

describe("egress internal: https to http downgrade redirect", () => {
  let plainServer: ReturnType<typeof Bun.serve>;
  let tlsRedirector: ReturnType<typeof Bun.serve>;
  let tls: ReturnType<typeof selfSignedCert>;

  beforeAll(() => {
    tls = selfSignedCert("127.0.0.1", "IP:127.0.0.1");
    plainServer = serve(echoHeaders);
    tlsRedirector = serve(() => redirect(307, `http://127.0.0.1:${plainServer.port}/echo`), tls);
  });

  afterAll(() => {
    plainServer.stop(true);
    tlsRedirector.stop(true);
    rmSync(tls.dir, { recursive: true, force: true });
  });

  test("drops authorization when the redirect downgrades https to http", async () => {
    const init: RequestInit & { tls: { ca: Buffer } } = {
      headers: { authorization: "Bearer secret", "content-type": "text/plain" },
      tls: { ca: tls.cert },
    };
    const res = await loopbackOnly()(`https://127.0.0.1:${tlsRedirector.port}/start`, init);
    expect(await res.json()).toEqual({
      authorization: null,
      apiKey: null,
      contentType: "text/plain",
    });
  });
});

describe.each(["external", "tenant-supplied"] as const)("egress %s", (kind) => {
  const fetchIt = egress({ kind });

  test("denies a loopback target without connecting to it", async () => {
    const before = requestsTo("/ok");
    await expect(fetchIt(`http://127.0.0.1:${port}/ok`)).rejects.toThrow();
    expect(requestsTo("/ok")).toBe(before);
  });

  test("an already aborted signal rejects with its reason, not a lookup error", async () => {
    const reason = new Error("caller deadline");
    const signal = AbortSignal.abort(reason);
    await expect(fetchIt("http://never-resolved.invalid/", { signal })).rejects.toBe(reason);
  });

  test("rejects a non-http(s) scheme", async () => {
    await expect(fetchIt("file:///etc/passwd")).rejects.toThrow();
  });

  // No auto-follow here: the caller calls egress() again with the Location, so each hop is checked.
  test("following a redirect Location by calling egress() again re-validates the host", async () => {
    await expect(fetchIt("http://169.254.169.254/latest/meta-data/")).rejects.toThrow();
  });
});

describe("untilAborted", () => {
  const lateFailure = () => {
    let reject: (error: Error) => void = () => {};
    const promise = new Promise<never>((_, rejectPromise) => {
      reject = rejectPromise;
    });
    return { promise, fail: () => reject(new Error("late lookup failure")) };
  };

  test.each<[string, number, AbortSignal | undefined]>([
    ["without a signal", 7, undefined],
    ["for a signal that never aborts", 42, new AbortController().signal],
  ])("returns the value %s", async (_case, value, signal) => {
    await expect(untilAborted(Promise.resolve(value), signal)).resolves.toBe(value);
  });

  test("rejects with the reason when the signal aborts a pending promise", async () => {
    const controller = new AbortController();
    const reason = new Error("caller deadline");
    const result = untilAborted(new Promise<never>(() => {}), controller.signal);
    controller.abort(reason);
    await expect(result).rejects.toBe(reason);
  });

  test("passes a rejection that happens before the abort through unchanged", async () => {
    const failure = new HostResolutionError("lookup failed");
    await expect(
      untilAborted(Promise.reject(failure), new AbortController().signal),
    ).rejects.toBeInstanceOf(HostResolutionError);
  });

  test("a rejection after the abort raises no unhandled rejection", async () => {
    const controller = new AbortController();
    const reason = new Error("caller deadline");
    const late = lateFailure();
    const result = untilAborted(late.promise, controller.signal);
    controller.abort(reason);
    await expect(result).rejects.toBe(reason);
    late.fail();
    await Promise.resolve();
  });

  test("an already aborted signal rejects with its reason and swallows a later rejection", async () => {
    const signal = AbortSignal.abort(new Error("caller deadline"));
    const late = lateFailure();
    await expect(untilAborted(late.promise, signal)).rejects.toBe(signal.reason);
    late.fail();
    await Promise.resolve();
  });
});

const pin = (url: string, init?: RequestInit) =>
  buildPinnedRequest(new URL(url), { address: "203.0.113.5", family: 4 }, init);

// Pins to loopback and redirects the request to the local fixture server's port.
function pinLoopback(url: string, serverPort: number | undefined) {
  const pinned = buildPinnedRequest(new URL(url), { address: "127.0.0.1", family: 4 }, undefined);
  pinned.url.port = String(serverPort);
  return pinned;
}

describe("withOriginalUrl", () => {
  test("overwrites Response.url to the original request URL, not the pinned IP", async () => {
    const echo = serve(() => new Response("ok"));
    try {
      const originalUrl = new URL("http://vhost.example/some/path");
      const pinned = pinLoopback(originalUrl.href, echo.port);

      const res = await fetch(pinned.url, pinned.init);

      expect(res.url).not.toBe(originalUrl.toString()); // fetch itself reports the pinned IP
      expect(withOriginalUrl(res, originalUrl).url).toBe(originalUrl.toString());
    } finally {
      echo.stop(true);
    }
  });

  // Resolved against the pinned-IP res.url, the next egress() call would pin/SNI-check the IP.
  test("a relative redirect Location resolves against the original host, not the pinned IP", async () => {
    const redirector = serve(() => redirect(302, "/next"));
    try {
      const originalUrl = new URL("http://vhost.example/start");
      const pinned = pinLoopback(originalUrl.href, redirector.port);

      const res = withOriginalUrl(
        await fetch(pinned.url, withManualRedirect(pinned.init)),
        originalUrl,
      );
      const location = res.headers.get("location");
      if (!location) throw new Error("test server did not send a Location header");
      const next = new URL(location, res.url);

      expect(next.hostname).toBe("vhost.example");
      expect(next.pathname).toBe("/next");
    } finally {
      redirector.stop(true);
    }
  });
});

describe("buildPinnedRequest", () => {
  const hostHeader = (pinned: ReturnType<typeof pin>) =>
    new Headers(pinned.init.headers).get("host");

  test("sends fetch an IP-literal URL, never the original hostname", () => {
    const pinned = pin("https://attacker-controlled.example/path?x=1");

    expect(pinned.url.hostname).toBe("203.0.113.5");
    expect(pinned.url.pathname).toBe("/path");
    expect(pinned.url.search).toBe("?x=1");
    // No hostname is left for fetch to resolve a second time.
    expect(pinned.url.href).not.toContain("attacker-controlled.example");
  });

  test("preserves the original hostname in the Host header", () => {
    expect(hostHeader(pin("https://attacker-controlled.example/"))).toBe(
      "attacker-controlled.example",
    );
  });

  test("preserves the original hostname in tls.servername for https", () => {
    const pinned = pin("https://attacker-controlled.example/");

    expect(pinned.init.tls).toEqual({ servername: "attacker-controlled.example" });
  });

  test("omits tls for http (nothing to pin SNI for)", () => {
    expect(pin("http://attacker-controlled.example/").init.tls).toBeUndefined();
  });

  test("pins an IPv6 address using bracket notation", () => {
    const pinned = buildPinnedRequest(
      new URL("https://example.com/"),
      { address: "2606:4700:10::6814:179a", family: 6 },
      undefined,
    );

    expect(pinned.url.hostname).toBe("[2606:4700:10::6814:179a]");
  });

  test("overrides a caller-supplied Host header rather than merging it", () => {
    const pinned = pin("https://real-host.example/", { headers: { Host: "spoofed.example" } });

    expect(hostHeader(pinned)).toBe("real-host.example");
  });

  test("preserves a non-default port in both the pinned URL and the Host header", () => {
    const pinned = pin("https://attacker-controlled.example:9443/");

    expect(pinned.url.port).toBe("9443");
    expect(hostHeader(pinned)).toBe("attacker-controlled.example:9443");
  });
});

describe("egress external / tenant-supplied: connects to the pinned address for real", () => {
  test("the Host header set by buildPinnedRequest reaches the origin unmodified", async () => {
    const echo = serve((req) => new Response(req.headers.get("host") ?? "MISSING"));
    try {
      const pinned = pinLoopback("http://vhost.example/", echo.port);
      const res = await fetch(pinned.url, pinned.init);
      expect(await res.text()).toBe("vhost.example");
    } finally {
      echo.stop(true);
    }
  });
});

describe("egress external / tenant-supplied: TLS/SNI stay intact when connecting by pinned IP", () => {
  const CERT_HOSTNAME = "kumiko-egress-test.local";
  let tlsServer: ReturnType<typeof Bun.serve>;
  let tls: ReturnType<typeof selfSignedCert>;

  beforeAll(() => {
    tls = selfSignedCert(CERT_HOSTNAME, `DNS:${CERT_HOSTNAME}`);
    tlsServer = serve(() => new Response("ok"), tls);
  });

  afterAll(() => {
    tlsServer.stop(true);
    rmSync(tls.dir, { recursive: true, force: true });
  });

  // buildPinnedRequest sets tls.servername itself; `ca` is added only to trust this fixture.
  function trustFixtureCa(init: RequestInit & { tls?: { servername: string } }): RequestInit {
    return { ...init, tls: { ...init.tls, ca: tls.cert } } as RequestInit;
  }

  test("validates the certificate against the pinned servername and succeeds when it matches", async () => {
    const pinned = pinLoopback(`https://${CERT_HOSTNAME}/`, tlsServer.port);

    const res = await fetch(pinned.url, trustFixtureCa(pinned.init));
    expect(res.status).toBe(200);
  });

  test("fails closed when the pinned servername does not match the certificate", async () => {
    const url = "https://attacker-does-not-own-this-cert.example/";
    const pinned = pinLoopback(url, tlsServer.port);

    // An unreachable server must not pass here, so the TLS mismatch error itself is matched.
    await expect(fetch(pinned.url, trustFixtureCa(pinned.init))).rejects.toThrow(
      /ALTNAME|certificate/i,
    );
  });
});

describe("withManualRedirect", () => {
  test("always forces redirect: 'manual', even if the caller's init requests 'follow'", () => {
    expect(withManualRedirect({ redirect: "follow", headers: { "x-test": "1" } })).toEqual({
      redirect: "manual",
      headers: { "x-test": "1" },
    });
  });

  test("sets redirect: 'manual' when no init is given", () => {
    expect(withManualRedirect(undefined)).toEqual({ redirect: "manual" });
  });

  // The return type erases `tls`: rebuilding the object field by field would silently drop pinning.
  test("preserves tls.servername from buildPinnedRequest through the spread", () => {
    const pinned = pin("https://attacker-controlled.example/");

    expect(withManualRedirect(pinned.init)).toMatchObject({
      redirect: "manual",
      tls: { servername: "attacker-controlled.example" },
    });
  });
});

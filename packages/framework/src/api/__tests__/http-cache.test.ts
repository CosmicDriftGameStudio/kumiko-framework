import { describe, expect, test } from "bun:test";
import {
  type CachePolicy,
  cacheControlHeader,
  cachedResponse,
  computeRevisionEtag,
  computeStrongEtag,
  computeWeakEtag,
  etagMatches,
  parseIfNoneMatch,
} from "../http-cache.ts";

describe("etags", () => {
  test("the weak tag is mtime-size", () => {
    expect(computeWeakEtag(1_700_000_000_000, 4096)).toBe('W/"1700000000000-4096"');
  });

  test("strong and revision tags depend on their input and on nothing else", () => {
    const rest = ["about", "de", "3", "2026-01-01T00:00:00.000Z"];
    const revision = (tenant: string) => computeRevisionEtag([tenant].concat(rest));

    expect(computeStrongEtag("hello")).toBe(computeStrongEtag("hello"));
    expect(computeStrongEtag("hello")).not.toBe(computeStrongEtag("world"));
    expect(revision("tenant-a")).toBe(revision("tenant-a"));
    expect(revision("tenant-a")).not.toBe(revision("tenant-b"));
  });
});

describe("cacheControlHeader", () => {
  test.each<[CachePolicy, string | undefined]>([
    [{ kind: "immutable" }, "public, max-age=31536000, immutable"],
    [{ kind: "revalidate" }, "public, max-age=0, must-revalidate"],
    [{ kind: "revalidate", maxAgeSeconds: 60 }, "public, max-age=60, must-revalidate"],
    [{ kind: "no-cache" }, "no-cache"],
    [{ kind: "none" }, undefined],
  ])("%j", (policy, header) => {
    expect(cacheControlHeader(policy)).toBe(header);
  });
});

describe("parseIfNoneMatch", () => {
  test.each<[string, string | null, string[]]>([
    ["no header", null, []],
    ["an empty header", "", []],
    ["a single tag", '"abc"', ['"abc"']],
    ["several tags", ' "a" , W/"b" ', ['"a"', 'W/"b"']],
    ["the wildcard", "*", ["*"]],
  ])("%s", (_case, header, tags) => {
    expect(parseIfNoneMatch(header)).toEqual(tags);
  });
});

describe("etagMatches", () => {
  test.each<[string, string | null, string, boolean]>([
    ["no header", null, '"deadbeef"', false],
    ["the same tag", '"deadbeef"', '"deadbeef"', true],
    ["a weak header against a strong tag", 'W/"deadbeef"', '"deadbeef"', true],
    ["a strong header against a weak tag", '"deadbeef"', 'W/"deadbeef"', true],
    ["the wildcard", "*", '"deadbeef"', true],
    ["another tag", '"other"', '"deadbeef"', false],
  ])("%s", (_case, header, etag, matches) => {
    expect(etagMatches(header, etag)).toBe(matches);
  });
});

describe("cachedResponse", () => {
  const etag = computeStrongEtag("body");
  const lastModified = new Date("2026-06-01T12:00:00.000Z");
  const since = { "if-modified-since": lastModified.toUTCString() };
  const stale = { "if-none-match": '"stale"', ...since };

  test.each<[string, RequestInit, Date | undefined, number, string]>([
    ["a plain GET", {}, undefined, 200, "hello"],
    ["If-None-Match matches", { headers: { "if-none-match": etag } }, undefined, 304, ""],
    ["HEAD has no body", { method: "HEAD" }, undefined, 200, ""],
    ["If-Modified-Since matches", { headers: since }, lastModified, 304, ""],
    [
      "a stale If-None-Match overrules If-Modified-Since (RFC 7232 §3.3)",
      { headers: stale },
      lastModified,
      200,
      "hello",
    ],
  ])("%s", async (_case, request, modified, status, body) => {
    const res = cachedResponse(new Request("https://example.test/", request), {
      body: "hello",
      etag,
      cache: { kind: "revalidate" },
      headers: { "content-type": "text/plain" },
      lastModified: modified,
    });

    expect(res.status).toBe(status);
    expect(await res.text()).toBe(body);
    expect(res.headers.get("etag")).toBe(etag);
    expect(res.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
    expect(res.headers.get("content-type")).toBe("text/plain");
  });
});

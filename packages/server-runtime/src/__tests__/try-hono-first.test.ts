// tryHonoFirst is shared by dev (createKumikoServer) and prod (runProdApp), so both decide alike
// when the SPA shell may answer: only on a router miss, a 404 carrying NO_ROUTE_MATCH_HEADER_NAME.
// Every other status is the matched route's own answer and must reach the client.
import { describe, expect, test } from "bun:test";
import { NO_ROUTE_MATCH_HEADER_NAME } from "@cosmicdrift/kumiko-framework/api";
import { stripNoRouteMatchHeader, tryHonoFirst } from "../try-hono-first.ts";
import { noRouteMatchedResponse } from "./captured-io.ts";

const request = () => new Request("http://test/foo");

describe("tryHonoFirst", () => {
  test.each([200, 401, 403, 404, 422, 500])(
    "a route that answers %d is matched and its response is passed on",
    async (status) => {
      const app = { fetch: () => new Response(null, { status }) };
      const res = await tryHonoFirst(app, request());
      expect(res.matched).toBe(true);
      expect(res.response.status).toBe(status);
    },
  );

  test("an async fetch works like a sync one", async () => {
    const res = await tryHonoFirst({ fetch: async () => new Response("a") }, request());
    expect(res.matched).toBe(true);
  });

  test("a router miss is not matched; its 404 comes back without the internal header", async () => {
    // The caller can still use the 404 when the SPA fallback has nothing either.
    const res = await tryHonoFirst({ fetch: () => noRouteMatchedResponse() }, request());
    expect(res.matched).toBe(false);
    expect(res.response.status).toBe(404);
    expect(res.response.headers.has(NO_ROUTE_MATCH_HEADER_NAME)).toBe(false);
  });
});

describe("stripNoRouteMatchHeader", () => {
  test.each([
    ["removes the header when present", noRouteMatchedResponse(), 404],
    ["leaves a response without the header alone", new Response("ok"), 200],
  ])("%s", (_name, response, status) => {
    const stripped = stripNoRouteMatchHeader(response);
    expect(stripped.status).toBe(status);
    expect(stripped.headers.has(NO_ROUTE_MATCH_HEADER_NAME)).toBe(false);
  });
});

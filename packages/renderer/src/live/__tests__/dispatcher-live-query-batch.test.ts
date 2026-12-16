import { describe, expect, test } from "bun:test";
import { QUERY_BATCH_MAX_SIZE } from "@cosmicdrift/kumiko-types/query-batch";
import { createLiveDispatcher, type FetchLike } from "../dispatcher-live.ts";

type Call = { readonly url: string; readonly body: unknown };

type Reply = { readonly status?: number; readonly body?: unknown; readonly text?: string };

function fakeFetch(reply: (call: Call) => Reply): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    const call = { url, body: JSON.parse(String(init?.body)) };
    calls.push(call);
    const { status = 200, body, text } = reply(call);
    return {
      status,
      headers: new Headers(),
      json: async () => {
        if (text !== undefined) throw new Error("not json");
        return body;
      },
    } as unknown as Response;
  };
  return { fetch, calls };
}

function queriesOf(call: Call): readonly { type: string; payload: unknown }[] {
  return (call.body as { queries: { type: string; payload: unknown }[] }).queries;
}

function dispatcherOver(fetch: FetchLike) {
  const dispatcher = createLiveDispatcher({ fetch, readCsrf: () => undefined });
  const { queryBatch } = dispatcher;
  if (queryBatch === undefined) throw new Error("live dispatcher must batch");
  return { dispatcher, queryBatch: queryBatch.bind(dispatcher) };
}

const FORBIDDEN = {
  code: "forbidden",
  i18nKey: "errors.forbidden",
  message: "no",
  httpStatus: 403,
};

describe("createLiveDispatcher queryBatch", () => {
  test("posts the queries to /api/query-batch and maps every slot like /api/query", async () => {
    const { fetch, calls } = fakeFetch(() => ({
      body: { results: [{ data: { total: 4 } }, { error: FORBIDDEN }, { data: null }] },
    }));
    const { queryBatch } = dispatcherOver(fetch);

    const results = await queryBatch([
      { type: "a:query:x:list", payload: { page: 1 } },
      { type: "a:query:y:list", payload: {} },
      { type: "a:query:z:list", payload: {} },
    ]);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/query-batch");
    expect(calls[0]?.body).toEqual({
      queries: [
        { type: "a:query:x:list", payload: { page: 1 } },
        { type: "a:query:y:list", payload: {} },
        { type: "a:query:z:list", payload: {} },
      ],
    });
    expect(results[0]).toEqual({ isSuccess: true, data: { total: 4 } });
    expect(results[1]).toMatchObject({
      isSuccess: false,
      error: { code: "forbidden", httpStatus: 403 },
    });
    expect(results[2]).toEqual({ isSuccess: true, data: null });
  });

  test("a failed slot keeps the status it carries, without one it counts as a server failure, not as the 200 of the batch response", async () => {
    const { httpStatus: _status, ...withoutStatus } = FORBIDDEN;
    const { fetch } = fakeFetch(() => ({
      body: {
        results: [{ error: withoutStatus, httpStatus: 403 }, { error: withoutStatus }],
      },
    }));
    const { queryBatch } = dispatcherOver(fetch);

    const results = await queryBatch([
      { type: "a:query:x:list", payload: {} },
      { type: "a:query:y:list", payload: {} },
    ]);

    expect(results[0]).toMatchObject({ isSuccess: false, error: { httpStatus: 403 } });
    expect(results[1]).toMatchObject({ isSuccess: false, error: { httpStatus: 500 } });
  });

  test("more than the maximum splits into several requests and keeps the order", async () => {
    const { fetch, calls } = fakeFetch((call) => ({
      body: { results: queriesOf(call).map((query) => ({ data: query.payload })) },
    }));
    const { queryBatch } = dispatcherOver(fetch);
    const total = QUERY_BATCH_MAX_SIZE * 2 + 1;

    const results = await queryBatch(
      Array.from({ length: total }, (_, index) => ({ type: "a:query:x:list", payload: index })),
    );

    expect(calls.map((call) => queriesOf(call).length)).toEqual([
      QUERY_BATCH_MAX_SIZE,
      QUERY_BATCH_MAX_SIZE,
      1,
    ]);
    expect(results.map((result) => (result.isSuccess ? result.data : null))).toEqual(
      Array.from({ length: total }, (_, index) => index),
    );
  });

  test("a server without the route answers 404: queries go out one by one, and the dispatcher remembers", async () => {
    const { fetch, calls } = fakeFetch((call) =>
      call.url === "/api/query-batch"
        ? { status: 404, text: "404 Not Found" }
        : { body: { data: { echo: (call.body as { type: string }).type } } },
    );
    const { queryBatch } = dispatcherOver(fetch);
    const queries = [
      { type: "a:query:x:list", payload: {} },
      { type: "a:query:y:list", payload: {} },
    ];

    const first = await queryBatch(queries);
    expect(first).toEqual([
      { isSuccess: true, data: { echo: "a:query:x:list" } },
      { isSuccess: true, data: { echo: "a:query:y:list" } },
    ]);
    expect(calls.map((call) => call.url)).toEqual(["/api/query-batch", "/api/query", "/api/query"]);

    await queryBatch(queries);
    expect(calls.map((call) => call.url).slice(3)).toEqual(["/api/query", "/api/query"]);
  });

  test("a whole-request failure lands in every slot", async () => {
    const { fetch } = fakeFetch(() => ({
      status: 401,
      body: {
        error: { code: "unauthenticated", i18nKey: "errors.unauthenticated", message: "login" },
      },
    }));
    const { queryBatch } = dispatcherOver(fetch);

    const results = await queryBatch([
      { type: "a:query:x:list", payload: {} },
      { type: "a:query:y:list", payload: {} },
    ]);

    expect(results).toHaveLength(2);
    for (const result of results) {
      expect(result).toMatchObject({
        isSuccess: false,
        error: { code: "unauthenticated", httpStatus: 401 },
      });
    }
  });

  test("a network failure lands in every slot", async () => {
    const fetch: FetchLike = async () => {
      throw new Error("offline");
    };
    const { queryBatch } = dispatcherOver(fetch);

    const results = await queryBatch([
      { type: "a:query:x:list", payload: {} },
      { type: "a:query:y:list", payload: {} },
    ]);

    expect(results.map((result) => !result.isSuccess && result.error.code)).toEqual([
      "network_error",
      "network_error",
    ]);
  });
});

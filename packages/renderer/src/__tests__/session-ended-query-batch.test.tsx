import { describe, expect, test } from "bun:test";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { useListTotal } from "../app/use-list-total.ts";
import { DispatcherProvider } from "../context/dispatcher-context.tsx";
import { createLiveDispatcher, type FetchLike } from "../live/dispatcher-live.ts";
import { createSessionEndedSignal, withSessionEndedDetection } from "../session/session-ended.tsx";

const QUERIES = ["a:query:x:list", "a:query:y:list", "a:query:z:list"];

const SESSION_ENDED = {
  code: "session_invalid",
  i18nKey: "errors.session_invalid",
  message: "gone",
  httpStatus: 401,
};

function fakeFetch(results: readonly unknown[]): { fetch: FetchLike; urls: string[] } {
  const urls: string[] = [];
  const fetch: FetchLike = async (url) => {
    urls.push(url);
    return {
      status: 200,
      headers: new Headers(),
      json: async () => ({ results }),
    } as unknown as Response;
  };
  return { fetch, urls };
}

function mountTotals(results: readonly unknown[]) {
  const { fetch, urls } = fakeFetch(results);
  const signal = createSessionEndedSignal();
  let notifications = 0;
  signal.subscribe(() => {
    notifications++;
  });
  const dispatcher = withSessionEndedDetection(
    createLiveDispatcher({ fetch, readCsrf: () => undefined }),
    signal,
  );
  const hook = renderHook(() => QUERIES.map((query) => useListTotal(query, {})), {
    wrapper: ({ children }: { readonly children: ReactNode }) => (
      <DispatcherProvider dispatcher={dispatcher}>{children}</DispatcherProvider>
    ),
  });
  return { hook, urls, notifications: () => notifications };
}

describe("withSessionEndedDetection over the live dispatcher", () => {
  test("hooks mounting together still share one request to the batch route", async () => {
    const { hook, urls } = mountTotals([
      { data: { total: 1 } },
      { data: { total: 2 } },
      { data: { total: 3 } },
    ]);

    await waitFor(() => expect(hook.result.current).toStrictEqual([1, 2, 3]));
    expect(urls).toEqual(["/api/query-batch"]);
  });

  test("a slot that ends the session fires the signal once", async () => {
    const { hook, urls, notifications } = mountTotals([
      { data: { total: 1 } },
      { error: SESSION_ENDED, httpStatus: 401 },
      { data: { total: 3 } },
    ]);

    await waitFor(() => expect(notifications()).toBe(1));
    expect(hook.result.current).toStrictEqual([1, undefined, 3]);
    expect(urls).toEqual(["/api/query-batch"]);
  });
});

import { afterEach, describe, expect, mock, test } from "bun:test";
import { setActiveTenantId } from "../active-tenant.ts";
import { createLiveDispatcher } from "../dispatcher-live.ts";

function recordingFetch(): {
  readonly fetch: typeof fetch;
  readonly headersOfCall: (index: number) => Record<string, string>;
} {
  const calls: RequestInit[] = [];
  const fetchMock = mock(async (_url: string, init: RequestInit) => {
    calls.push(init);
    const isStream = (init.headers as Record<string, string>)["Accept"] === "text/event-stream";
    return {
      ok: true,
      status: 200,
      headers: new Headers(isStream ? { "content-type": "text/event-stream" } : {}),
      body: isStream ? new Response("event: done\ndata: {}\n\n").body : null,
      async json() {
        return { isSuccess: true, data: {} };
      },
    } as unknown as Response;
  });
  return {
    fetch: fetchMock as unknown as typeof globalThis.fetch,
    headersOfCall: (index) => (calls[index]?.headers ?? {}) as Record<string, string>,
  };
}

describe("the dispatcher names the administration of its page", () => {
  afterEach(() => setActiveTenantId(null));

  test("write, query and stream carry X-Tenant while a session knows its administration", async () => {
    setActiveTenantId("t-home");
    const { fetch, headersOfCall } = recordingFetch();
    const dispatcher = createLiveDispatcher({ fetch, readCsrf: () => "csrf" });

    await dispatcher.write("app:write:x:create", {});
    await dispatcher.query("app:query:x:list", {});
    for await (const _chunk of dispatcher.stream("app:stream:x:tail", {})) {
      // drained
    }

    expect(headersOfCall(0)["X-Tenant"]).toBe("t-home");
    expect(headersOfCall(1)["X-Tenant"]).toBe("t-home");
    expect(headersOfCall(2)["X-Tenant"]).toBe("t-home");
  });

  test("without a session or its cookie the request stays anonymous and names none", async () => {
    let csrf: string | undefined = "csrf";
    const { fetch, headersOfCall } = recordingFetch();
    const dispatcher = createLiveDispatcher({ fetch, readCsrf: () => csrf });

    await dispatcher.query("app:query:x:list", {});
    setActiveTenantId("t-home");
    await dispatcher.query("app:query:x:list", {});
    // Expired, or signed out in another tab: this page still believes in its session.
    csrf = undefined;
    await dispatcher.query("app:query:x:list", {});

    expect("X-Tenant" in headersOfCall(0)).toBe(false);
    expect(headersOfCall(1)["X-Tenant"]).toBe("t-home");
    expect("X-Tenant" in headersOfCall(2)).toBe(false);
  });
});

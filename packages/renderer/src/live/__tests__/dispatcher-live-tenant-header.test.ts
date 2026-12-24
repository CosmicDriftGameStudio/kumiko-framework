import { afterEach, describe, expect, mock, test } from "bun:test";
import { setActiveTenant } from "../active-tenant.ts";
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
  afterEach(() => setActiveTenant(null));

  test("write, query and stream carry X-Tenant while a session knows its administration", async () => {
    setActiveTenant("t-home");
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

  test("a refused old tab says which administration it belongs to, never an id", async () => {
    const refusal = {
      isSuccess: false,
      error: {
        code: "tenant_mismatch",
        httpStatus: 400,
        i18nKey: "auth.errors.tenantMismatch",
        message: "tenant mismatch",
      },
    };
    const fetch = mock(async () => new Response(JSON.stringify(refusal), { status: 400 }));
    const dispatcher = createLiveDispatcher({
      fetch: fetch as unknown as typeof globalThis.fetch,
      readCsrf: () => "csrf",
    });
    const textOfRefusal = async () => {
      const result = await dispatcher.write("app:write:x:create", {});
      return result.isSuccess ? undefined : [result.error.i18nKey, result.error.i18nParams];
    };

    setActiveTenant("t-home", "Home Ltd");
    expect(await textOfRefusal()).toStrictEqual([
      "auth.errors.tenantMismatchNamed",
      { current: "Home Ltd" },
    ]);
    setActiveTenant("t-home");
    expect(await textOfRefusal()).toStrictEqual(["auth.errors.tenantMismatch", undefined]);
  });

  test("without a session or its cookie the request stays anonymous and names none", async () => {
    let csrf: string | undefined = "csrf";
    const { fetch, headersOfCall } = recordingFetch();
    const dispatcher = createLiveDispatcher({ fetch, readCsrf: () => csrf });

    await dispatcher.query("app:query:x:list", {});
    setActiveTenant("t-home");
    await dispatcher.query("app:query:x:list", {});
    // Expired, or signed out in another tab: this page still believes in its session.
    csrf = undefined;
    await dispatcher.query("app:query:x:list", {});

    expect("X-Tenant" in headersOfCall(0)).toBe(false);
    expect(headersOfCall(1)["X-Tenant"]).toBe("t-home");
    expect("X-Tenant" in headersOfCall(2)).toBe(false);
  });
});

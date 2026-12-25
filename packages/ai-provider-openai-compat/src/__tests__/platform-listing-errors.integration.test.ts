// A failed platform listing is shown as one fixed reason on the connection list, never as a raw
// message or the key; a later good refresh clears it. Only a SystemAdmin may refresh a platform row.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { adminOf, PLATFORM_ENDPOINT, setupEuZdrStack } from "./eu-zdr-stack.ts";
import { type FetchMock, installFetchMock } from "./mock-fetch.ts";

const LIST_CONNECTIONS = "ai-foundation:query:list-connections";
const REFRESH = "ai-foundation:write:refresh-models";
const PLATFORM = "platform:openai-compat";
const PLATFORM_KEY = "sk-platform-key";

type Row = { id: string; status: string; errorReason: string | null; canRefresh: boolean };

let stack: TestStack;
let fetchMock: FetchMock | null = null;
useLoopbackEndpointOptIn();

beforeAll(async () => {
  stack = await setupEuZdrStack({});
});

afterAll(async () => {
  await stack.cleanup();
});

afterEach(() => {
  fetchMock?.restore();
  fetchMock = null;
});

async function platformRowAs(user: Parameters<typeof stack.http.queryOk>[2]) {
  const response = await stack.http.queryOk<{ rows: Row[] }>(LIST_CONNECTIONS, {}, user);
  return { row: response.rows.find((candidate) => candidate.id === PLATFORM), response };
}

describe("platform listing errors", () => {
  test("a rejected key shows as keyRejected, without the key anywhere in the response", async () => {
    fetchMock = installFetchMock(() => new Response("denied", { status: 401 }));
    await stack.http.writeOk(REFRESH, { connectionId: PLATFORM }, TestUsers.systemAdmin);
    expect(fetchMock.captured[0]?.url).toBe(`${PLATFORM_ENDPOINT}/models`);

    const { row, response } = await platformRowAs(TestUsers.systemAdmin);
    expect(row?.status).toBe("error");
    expect(row?.errorReason).toBe("keyRejected");
    expect(JSON.stringify(response)).not.toContain(PLATFORM_KEY);
  });

  test("an unreachable provider shows as unreachable", async () => {
    fetchMock = installFetchMock(() => {
      throw new TypeError("fetch failed");
    });
    await stack.http.writeOk(REFRESH, { connectionId: PLATFORM }, TestUsers.systemAdmin);
    expect((await platformRowAs(TestUsers.systemAdmin)).row?.errorReason).toBe("unreachable");
  });

  test("a server error shows as listingFailed", async () => {
    fetchMock = installFetchMock(() => new Response("boom", { status: 500 }));
    await stack.http.writeOk(REFRESH, { connectionId: PLATFORM }, TestUsers.systemAdmin);
    expect((await platformRowAs(TestUsers.systemAdmin)).row?.errorReason).toBe("listingFailed");
  });

  test("the error is visible to a tenant admin, who cannot refresh it", async () => {
    fetchMock = installFetchMock(() => new Response("boom", { status: 500 }));
    await stack.http.writeOk(REFRESH, { connectionId: PLATFORM }, TestUsers.systemAdmin);
    const { row } = await platformRowAs(adminOf(5));
    expect(row?.status).toBe("error");
    expect(row?.errorReason).toBe("listingFailed");
    expect(row?.canRefresh).toBe(false);
    const denied = await stack.http.writeErr(REFRESH, { connectionId: PLATFORM }, adminOf(5));
    expect(denied.httpStatus).toBe(403);
  });

  test("a good refresh clears the reason", async () => {
    fetchMock = installFetchMock(() => new Response("boom", { status: 500 }));
    await stack.http.writeOk(REFRESH, { connectionId: PLATFORM }, TestUsers.systemAdmin);
    expect((await platformRowAs(TestUsers.systemAdmin)).row?.errorReason).toBe("listingFailed");
    fetchMock.restore();
    fetchMock = installFetchMock(() => Response.json({ data: [{ id: "some-model" }] }));
    await stack.http.writeOk(REFRESH, { connectionId: PLATFORM }, TestUsers.systemAdmin);
    const { row } = await platformRowAs(TestUsers.systemAdmin);
    expect(row?.status).toBe("connected");
    expect(row?.errorReason).toBeNull();
    expect(row?.canRefresh).toBe(true);
  });
});

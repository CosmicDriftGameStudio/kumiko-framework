// A connection marked "EU only + ZDR required", end to end with the real adapter and a mocked
// global fetch: what reaches the network, what is refused before it, and what the policy query says.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { AiFoundationReasons } from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  adminOf,
  CHAT,
  CREATE,
  DATA_POLICY,
  DETAIL,
  EU_ENDPOINT,
  EU_ORIGIN,
  MODEL,
  OTHER_ENDPOINT,
  reasonOf,
  setupEuZdrStack,
  UPDATE,
  userOf,
} from "./eu-zdr-stack.ts";
import { type FetchMock, installFetchMock, okCompletion } from "./mock-fetch.ts";

let stack: TestStack;
let fetchMock: FetchMock | null = null;
useLoopbackEndpointOptIn();

beforeAll(async () => {
  stack = await setupEuZdrStack({ euZdrEndpoints: [EU_ORIGIN] });
});

afterAll(async () => {
  await stack.cleanup();
});

afterEach(() => {
  fetchMock?.restore();
  fetchMock = null;
});

async function createConnection(n: number, fields: Record<string, unknown>): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    CREATE,
    { name: "Own", kind: "openai-compatible", ...fields },
    adminOf(n),
  );
  return created.id;
}

async function chatBody(n: number, connectionId: string): Promise<unknown> {
  fetchMock = installFetchMock(() => okCompletion());
  await stack.http.writeOk(CHAT, { model: MODEL, providerId: connectionId }, userOf(n));
  expect(fetchMock.captured).toHaveLength(1);
  return fetchMock.captured[0]?.body;
}

describe("a connection marked EU only + ZDR", () => {
  test("every chat request carries zdr and data_collection deny over the stored routing", async () => {
    const id = await createConnection(1, {
      endpoint: EU_ENDPOINT,
      requireEuZdr: true,
      providerRouting: { data_collection: "allow", allow_fallbacks: false, order: ["mistral"] },
    });
    const body = await chatBody(1, id);
    expect(body).toMatchObject({
      provider: { zdr: true, data_collection: "deny", allow_fallbacks: false, order: ["mistral"] },
    });
    expect(fetchMock?.captured[0]?.url).toBe(`${EU_ENDPOINT}/chat/completions`);
  });

  test("cannot be created on an endpoint outside the allow-list", async () => {
    fetchMock = installFetchMock(() => okCompletion());
    const err = await stack.http.writeErr(
      CREATE,
      {
        name: "Elsewhere",
        kind: "openai-compatible",
        endpoint: OTHER_ENDPOINT,
        requireEuZdr: true,
      },
      adminOf(2),
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.euZdrEndpointNotAllowed);
    expect(fetchMock.captured).toHaveLength(0);
  });

  test("cannot be set on an existing connection outside the allow-list", async () => {
    const id = await createConnection(3, { endpoint: OTHER_ENDPOINT });
    const current = await stack.http.queryOk<{ version: number }>(DETAIL, { id }, adminOf(3));
    const err = await stack.http.writeErr(
      UPDATE,
      { id, version: current.version, changes: { requireEuZdr: true } },
      adminOf(3),
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.euZdrEndpointNotAllowed);
  });

  test("cannot move off the allow-list while marked", async () => {
    const id = await createConnection(4, { endpoint: EU_ENDPOINT, requireEuZdr: true });
    const current = await stack.http.queryOk<{ version: number }>(DETAIL, { id }, adminOf(4));
    const err = await stack.http.writeErr(
      UPDATE,
      { id, version: current.version, changes: { endpoint: OTHER_ENDPOINT } },
      adminOf(4),
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.euZdrEndpointNotAllowed);
  });

  test("reports its policy to a feature gate", async () => {
    const id = await createConnection(5, { endpoint: EU_ENDPOINT, requireEuZdr: true });
    const policy = await stack.http.queryOk(DATA_POLICY, { connectionId: id }, userOf(5));
    expect(policy).toEqual({
      connectionId: id,
      origin: "tenant",
      euZdrRequired: true,
      providerRouting: { zdr: true, data_collection: "deny" },
    });
  });
});

describe("a connection without the mark", () => {
  test("sends no provider object to a server that is not OpenRouter", async () => {
    const id = await createConnection(6, {
      endpoint: OTHER_ENDPOINT,
      providerRouting: { zdr: true, data_collection: "deny" },
    });
    const body = await chatBody(6, id);
    expect(body).not.toHaveProperty("provider");
  });

  test("refuses a malformed routing", async () => {
    const err = await stack.http.writeErr(
      CREATE,
      {
        name: "Bad",
        kind: "openai-compatible",
        endpoint: OTHER_ENDPOINT,
        providerRouting: { zdr: "yes" },
      },
      adminOf(7),
    );
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.providerRoutingInvalid);
  });

  test("the platform connection reports no EU/ZDR policy", async () => {
    const policy = await stack.http.queryOk(
      DATA_POLICY,
      { connectionId: "platform:openai-compat" },
      userOf(8),
    );
    expect(policy).toEqual({
      connectionId: "platform:openai-compat",
      origin: "platform",
      euZdrRequired: false,
    });
  });
});

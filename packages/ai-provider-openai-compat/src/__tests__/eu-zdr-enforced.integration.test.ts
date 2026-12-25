// `enforceEuZdr: true` binds every connection of the installation, BYOK and platform alike,
// whatever the connection itself says.

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { AiFoundationReasons } from "@cosmicdrift/kumiko-ai-foundation";
import { useLoopbackEndpointOptIn } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { ConfigHandlers } from "@cosmicdrift/kumiko-bundled-features/config";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import {
  adminOf,
  CHAT,
  CREATE,
  DATA_POLICY,
  EU_ENDPOINT,
  EU_ORIGIN,
  MODEL,
  OTHER_ENDPOINT,
  reasonOf,
  setupEuZdrStack,
  userOf,
} from "./eu-zdr-stack.ts";
import { type FetchMock, installFetchMock, okCompletion } from "./mock-fetch.ts";

let stack: TestStack;
const systemSet = (key: string, value: string) =>
  stack.http.writeOk(ConfigHandlers.set, { key, value, scope: "system" }, TestUsers.systemAdmin);
let fetchMock: FetchMock | null = null;
useLoopbackEndpointOptIn();

beforeAll(async () => {
  stack = await setupEuZdrStack({ euZdrEndpoints: [EU_ORIGIN], enforceEuZdr: true });
});

afterAll(async () => {
  await stack.cleanup();
});

afterEach(() => {
  fetchMock?.restore();
  fetchMock = null;
});

describe("enforceEuZdr", () => {
  test("an unmarked tenant connection on the allow-list still sends zdr and data_collection deny", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "BYOK", kind: "openai-compatible", endpoint: EU_ENDPOINT, apiKey: "sk-tenant" },
      adminOf(1),
    );
    fetchMock = installFetchMock(() => okCompletion());
    await stack.http.writeOk(CHAT, { model: MODEL, providerId: created.id }, userOf(1));
    expect(fetchMock.captured).toHaveLength(1);
    expect(fetchMock.captured[0]?.body).toMatchObject({
      provider: { zdr: true, data_collection: "deny" },
    });
  });

  test.each([
    [
      "an openai-compatible connection elsewhere",
      { kind: "openai-compatible", endpoint: OTHER_ENDPOINT },
    ],
    ["an Anthropic connection", { kind: "anthropic", apiKey: "sk-ant" }],
    ["an OpenAI connection", { kind: "openai", apiKey: "sk-openai" }],
  ])("refuses to create %s", async (_label, fields) => {
    fetchMock = installFetchMock(() => okCompletion());
    const err = await stack.http.writeErr(CREATE, { name: "Out", ...fields }, adminOf(2));
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.euZdrEndpointNotAllowed);
    expect(fetchMock.captured).toHaveLength(0);
  });

  test("the platform connection outside the allow-list fails closed without a request", async () => {
    fetchMock = installFetchMock(() => okCompletion());
    // A platform connection named by the call is ignored; the operator's standard model is what runs.
    await systemSet("ai-foundation:config:text-connection", "platform:openai-compat");
    await systemSet("ai-foundation:config:text-model", MODEL);
    const err = await stack.http.writeErr(
      CHAT,
      { model: MODEL, providerId: "platform:openai-compat" },
      userOf(3),
    );
    await systemSet("ai-foundation:config:text-connection", "");
    await systemSet("ai-foundation:config:text-model", "");
    expect(err.httpStatus).toBe(422);
    expect(reasonOf(err.details)).toBe(AiFoundationReasons.euZdrEndpointNotAllowed);
    expect(fetchMock.captured).toHaveLength(0);
  });

  test("the policy query reports the platform connection as bound", async () => {
    const policy = await stack.http.queryOk(
      DATA_POLICY,
      { connectionId: "platform:openai-compat" },
      userOf(4),
    );
    expect(policy).toEqual({
      connectionId: "platform:openai-compat",
      origin: "platform",
      euZdrRequired: true,
      providerRouting: { zdr: true, data_collection: "deny" },
    });
  });
});

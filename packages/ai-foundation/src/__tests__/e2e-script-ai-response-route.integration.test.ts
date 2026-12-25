import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { ChatRequest } from "../providers/types.ts";
import {
  buildE2eScriptAiResponseRoute,
  E2E_SCRIPT_AI_RESPONSE_PATH,
  getMockProvider,
  MockProviderHttpError,
} from "../testing.ts";

const userA = createTestUser({ id: 931, tenantId: testTenantId(931), roles: ["TenantAdmin"] });
const userB = createTestUser({ id: 932, tenantId: testTenantId(932), roles: ["TenantAdmin"] });

const MINIMAL_CHAT_REQUEST: ChatRequest = {
  cacheable: [],
  messages: [{ role: "user", content: "hi" }],
};

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [],
    extraRoutes: [buildE2eScriptAiResponseRoute()],
  });
});

afterEach(() => {
  getMockProvider(userA.tenantId).reset();
  getMockProvider(userB.tenantId).reset();
});

afterAll(async () => {
  await stack.cleanup();
});

async function post(user: typeof userA | null, body: unknown): Promise<Response> {
  const token = user === null ? undefined : await stack.jwt.sign(user);
  return stack.app.request(E2E_SCRIPT_AI_RESPONSE_PATH, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify(body),
  });
}

describe("e2e script-ai-response route", () => {
  test("scripts the next answer of the caller's tenant", async () => {
    const res = await post(userA, {
      text: "hallo",
      toolCalls: [{ name: "x:write:y", input: { a: 1 } }],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const answer = await getMockProvider(userA.tenantId).chat(MINIMAL_CHAT_REQUEST);
    expect(answer.text).toBe("hallo");
    expect(answer.toolCalls[0]?.id).toBe("toolu_e2e_1");
    expect(answer.stopReason).toBe("tool_use");
  });

  test("another tenant keeps its own queue", async () => {
    await post(userA, { text: "hallo" });

    const other = await getMockProvider(userB.tenantId).chat(MINIMAL_CHAT_REQUEST);
    expect(other.text).not.toBe("hallo");
  });

  test("rejects a malformed body", async () => {
    const res = await post(userA, { toolCalls: "x" });
    expect(res.status).toBe(400);

    const answer = await getMockProvider(userA.tenantId).chat(MINIMAL_CHAT_REQUEST);
    expect(answer.text).not.toBe("hallo");
  });

  test("a conditioned answer waits for the matching request", async () => {
    const res = await post(userA, { text: "x", when: { requestIncludes: "marker-1" } });
    expect(res.status).toBe(200);

    const provider = getMockProvider(userA.tenantId);
    expect((await provider.chat(MINIMAL_CHAT_REQUEST)).text).not.toBe("x");
    const matching = await provider.chat({
      cacheable: [],
      messages: [{ role: "user", content: "please handle marker-1" }],
    });
    expect(matching.text).toBe("x");
  });

  test("failWithHttpStatus makes the matching call fail", async () => {
    const res = await post(userA, { failWithHttpStatus: 503 });
    expect(res.status).toBe(200);

    await expect(getMockProvider(userA.tenantId).chat(MINIMAL_CHAT_REQUEST)).rejects.toBeInstanceOf(
      MockProviderHttpError,
    );
  });

  test("holdAnswers holds until released", async () => {
    await post(userA, { holdAnswers: true });
    let settled = false;
    const pending = getMockProvider(userA.tenantId)
      .chat(MINIMAL_CHAT_REQUEST)
      .then(() => {
        settled = true;
      });

    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).toBe(false);

    await post(userA, { holdAnswers: false });
    await pending;
    expect(settled).toBe(true);
  });

  test("a body mixing answer and failure fields is rejected", async () => {
    const res = await post(userA, { text: "x", failWithHttpStatus: 503 });
    expect(res.status).toBe(400);
  });

  test("needs a session", async () => {
    const res = await post(null, { text: "hallo" });
    expect(res.status).toBe(401);
  });
});

// A token session never leaves its tenant: ai-calls answers 403 when it names another tenant through
// tenantIdOverride and reads its own tenant without the override. Real HTTP calls through setupTestStack.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createCapCounterFeature } from "@cosmicdrift/kumiko-bundled-features/cap-counter";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createSecretsFeature } from "@cosmicdrift/kumiko-bundled-features/secrets";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import type { TokenVerifier } from "@cosmicdrift/kumiko-framework/api";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { FrameworkReasons } from "@cosmicdrift/kumiko-framework/errors";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  drainEventConsumers,
  setupTestStack,
  type TestStack,
} from "@cosmicdrift/kumiko-testing/stack";
import { createAiFoundationFeature } from "../feature.ts";
import type { AiCallsQueryResult } from "../providers/query-ai-calls.ts";

const AI_CALLS_QN = "ai-foundation:query:ai-calls";
const TOKEN = "test-token-placeholder";
const OTHER_TENANT = testTenantId(2);

const tokenUser: SessionUser = {
  ...createTestUser({ id: 1, tenantId: testTenantId(1), roles: ["TenantAdmin", "SystemAdmin"] }),
  pat: { tokenId: "00000000-0000-4000-8000-0000000000b1", scopes: [], allowedQns: [AI_CALLS_QN] },
};
const verifyToken: TokenVerifier = async (raw) => (raw === TOKEN ? tokenUser : null);

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createSecretsFeature(),
      createCapCounterFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAiFoundationFeature(),
    ],
    authConfig: { membershipQuery: "tenant:query:memberships", tokenVerifier: verifyToken },
  });
  for (const [tenantId, inputTokens] of [
    [tokenUser.tenantId, 10],
    [OTHER_TENANT, 99],
  ] as const) {
    await append(stack.db, {
      aggregateId: generateId(),
      aggregateType: "ai-call",
      tenantId,
      expectedVersion: 0,
      type: "ai-foundation:ai-call-recorded",
      payload: {
        providerId: "mock",
        handlerName: "test-ai-calls:write:call",
        runId: generateId(),
        promptVersion: "v1",
        stopReason: "end_turn",
        requestedModel: "claude-haiku-4-5",
        usage: { inputTokens, outputTokens: 5 },
      },
      metadata: { userId: tokenUser.id },
    });
  }
  await drainEventConsumers(stack, ["ai-foundation:projection:ai-calls"]);
});

afterAll(async () => {
  await stack.cleanup();
});

async function askAsToken(payload: Record<string, unknown>): Promise<Response> {
  return stack.app.request("/api/query", {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ type: AI_CALLS_QN, payload }),
  });
}

describe("ai-calls for a token session", () => {
  const from = new Date(Date.now() - 5 * 60_000).toISOString();

  test("naming another tenant through tenantIdOverride is refused with 403", async () => {
    const res = await askAsToken({ from, tenantIdOverride: OTHER_TENANT });
    expect(res.status).toBe(403);
    const body = (await res.json()) as {
      error: { details?: { reason?: string } };
    };
    expect(body.error.details?.reason).toBe(FrameworkReasons.tokenSessionTenantBound);
  });

  test("without the override the token reads the calls of its own tenant", async () => {
    const res = await askAsToken({ from });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: AiCallsQueryResult };
    expect(body.data.rows).toHaveLength(1);
    expect(body.data.aggregate.inputTokens).toBe(10);
  });
});

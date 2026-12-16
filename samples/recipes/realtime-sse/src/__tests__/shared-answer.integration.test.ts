// A public number over a projection: visitors get the finished answer on the stream and never ask.

import { afterAll, beforeAll, expect, test } from "bun:test";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { chatActivityFeature, chatFeature } from "../feature";

const POSTED_COUNT = "chat-activity:query:posted-count";

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [chatFeature, chatActivityFeature],
    anonymousAccess: { defaultTenantId: TestUsers.admin.tenantId as TenantId },
  });
});

afterAll(() => stack.cleanup());

test("a visitor receives the new number once the projection has it", async () => {
  const response = await stack.app.request(`/api/sse?answers=${POSTED_COUNT}`);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("SSE response has no body");
  const decoder = new TextDecoder();
  let received = "";
  const readUntil = async (text: string): Promise<void> => {
    while (!received.includes(text)) {
      const { value, done } = await reader.read();
      if (done) throw new Error("SSE stream ended");
      received += decoder.decode(value, { stream: true });
    }
  };
  await readUntil("event: ping");

  await stack.http.writeOk(
    "chat:write:message:create",
    { channel: "general", text: "not for visitors" },
    TestUsers.admin,
  );
  await stack.eventDispatcher?.runOnce();
  await readUntil(`event: answer:${POSTED_COUNT}`);
  await readUntil(JSON.stringify({ query: POSTED_COUNT, data: { posted: 1 } }));
  await reader.cancel();

  expect(received).not.toContain("not for visitors");
});

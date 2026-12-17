import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { tenantChannel } from "@cosmicdrift/kumiko-framework/engine";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { SessionHandlers, SessionQueries, USER_SESSION_SOURCE } from "../constants.ts";
import {
  type SessionsTestStack,
  setupSessionsTestStack,
  SESSIONS_TEST_TENANT as TENANT,
} from "./sessions-test-stack.ts";
import type { makeSessionHelpers } from "./test-helpers.ts";

let stack: TestStack;
let h: ReturnType<typeof makeSessionHelpers>;
let resetBetweenTests: SessionsTestStack["resetBetweenTests"];
let sourceFrames: string[] = [];

beforeAll(async () => {
  ({ stack, h, resetBetweenTests } = await setupSessionsTestStack());
  stack.sseBroker.addClient(
    tenantChannel(TENANT),
    (event) => {
      if (event.type === "source.changed") sourceFrames.push(String(event.data["aggregateType"]));
    },
    () => {},
  );
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(async () => {
  await resetBetweenTests();
  sourceFrames = [];
});

describe("sessions live source", () => {
  test("the admin list and detail declare the session store table; the own-sessions list does not", () => {
    expect(stack.registry.getQueryHandler(SessionQueries.list)?.liveSources).toEqual([
      USER_SESSION_SOURCE,
    ]);
    expect(stack.registry.getQueryHandler(SessionQueries.detail)?.liveSources).toEqual([
      USER_SESSION_SOURCE,
    ]);
    expect(stack.registry.getQueryHandler(SessionQueries.mine)?.liveSources).toBeUndefined();
  });

  test("revoking a session sends one source frame, a refused revoke sends none", async () => {
    await h.seedUser("live-revoke@example.com", "pw-long-enough");
    const a = await h.login("live-revoke@example.com", "pw-long-enough");
    const b = await h.login("live-revoke@example.com", "pw-long-enough");
    sourceFrames = [];

    await stack.http.raw(
      "POST",
      "/api/write",
      { type: SessionHandlers.revoke, payload: { id: b.sid } },
      { Authorization: `Bearer ${a.token}` },
    );
    expect(sourceFrames).toEqual([USER_SESSION_SOURCE]);

    await stack.http.raw(
      "POST",
      "/api/write",
      { type: SessionHandlers.revoke, payload: { id: b.sid } },
      { Authorization: `Bearer ${a.token}` },
    );
    expect(sourceFrames).toEqual([USER_SESSION_SOURCE]);
  });

  test("revoke-all-others sends one source frame", async () => {
    await h.seedUser("live-others@example.com", "pw-long-enough");
    const a = await h.login("live-others@example.com", "pw-long-enough");
    await h.login("live-others@example.com", "pw-long-enough");
    sourceFrames = [];

    await stack.http.raw(
      "POST",
      "/api/write",
      { type: SessionHandlers.revokeAllOthers, payload: {} },
      { Authorization: `Bearer ${a.token}` },
    );
    expect(sourceFrames).toEqual([USER_SESSION_SOURCE]);
  });
});

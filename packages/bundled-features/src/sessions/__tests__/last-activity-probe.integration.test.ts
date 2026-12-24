import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createFilesFeature,
  createInMemoryFileProvider,
  filesStorageTrackingFeature,
} from "@cosmicdrift/kumiko-framework/files";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  buildMultipartBody,
  createManualClock,
  emptyStackBeforeEachTest,
  patchFileInstanceofForBunTest,
  setupTestStackForSuite,
  subjectKeysForEachTest,
  withEnv,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  type TestStackOptions,
} from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { createAuthFoundationFeature } from "../../auth-foundation/index.ts";
import { currentCalendarMonthStartIso } from "../../cap-counter/index.ts";
import { logAttempt } from "../../delivery/attempt-log.ts";
import { createDeliveryFeature } from "../../delivery/feature.ts";
import { createSessionsFeature } from "../feature.ts";
import { LAST_ACTIVITY_PROBE_SECRET_ENV } from "../handlers/last-activity-probe.route.ts";
import { USAGE_PROBE_QUERY, usageProbeAnswerSchema } from "../index.ts";
import { userSessionTable } from "../schema/user-session.ts";
import { createSessionCallbacks } from "../session-callbacks.ts";
import { configContext, type SessionRow } from "./test-helpers.ts";

const ACTIVITY_PATH = "/sessions/last-activity";
const USAGE_PATH = "/sessions/usage";
const SECRET = "p".repeat(40);
const OPTION_SECRET = "o".repeat(40);

const probeApp = (
  secret: string | undefined,
  features: TestStackOptions["features"] = [],
): TestStackOptions => ({
  features: [
    ...identityFeatures(),
    createAuthFoundationFeature(),
    createSessionsFeature(secret === undefined ? {} : { lastActivityProbeSecret: secret }),
    ...features,
  ],
  extraContext: configContext(),
});

const probe = (stack: TestStack, path: string, authorization?: string) =>
  stack.http.raw("GET", path, undefined, authorization ? { authorization } : {});

async function answerOf(stack: TestStack, path: string) {
  const response = await probe(stack, path, `Bearer ${SECRET}`);
  expect(response.status).toBe(200);
  return response.json();
}
const usageOf = async (stack: TestStack) =>
  usageProbeAnswerSchema.parse(await answerOf(stack, USAGE_PATH));

describe("probes of an app with only sessions", () => {
  const FIRST = Temporal.Instant.from("2030-03-01T08:00:00Z");
  const SECOND = Temporal.Instant.from("2030-03-02T09:30:00Z");
  const clock = createManualClock(FIRST);
  const stack = setupTestStackForSuite(() => probeApp(SECRET));
  emptyStackBeforeEachTest(stack);

  const signInAt = (instant: Temporal.Instant, tenantId = TestUsers.admin.tenantId) => {
    clock.set(instant);
    const meta = { ip: "127.0.0.1", userAgent: "test" };
    const { sessionCreator } = createSessionCallbacks({ db: stack.db, clock });
    return sessionCreator({ ...TestUsers.admin, tenantId }, meta);
  };

  test.each([
    [ACTIVITY_PATH, "sessions:query:last-activity-probe", "lastActivityAt"],
    [USAGE_PATH, USAGE_PROBE_QUERY, "dbBytes"],
  ])("%s answers only the right secret, and never through /api/query", async (path, type, key) => {
    for (const authorization of [undefined, "Bearer wrong", `Bearer ${SECRET}x`]) {
      expect((await probe(stack, path, authorization)).status).toBe(401);
    }
    const payload = { bearerToken: SECRET };
    expect((await stack.http.raw("POST", "/api/query", { type, payload })).status).toBe(401);
    const signedIn = await stack.http.query(type, payload, TestUsers.admin);
    expect(signedIn.status).toBe(403);
    expect(await signedIn.text()).not.toContain(key);
    expect(await answerOf(stack, path)).toHaveProperty(key);
  });

  test("activity is the newest lastSeenAt of all tenants, or null without sessions", async () => {
    expect(await answerOf(stack, ACTIVITY_PATH)).toEqual({ lastActivityAt: null });
    await signInAt(FIRST, testTenantId(1));
    await signInAt(SECOND, testTenantId(2));
    await signInAt(FIRST.add({ hours: 1 }), testTenantId(1));
    expect(await answerOf(stack, ACTIVITY_PATH)).toEqual({ lastActivityAt: SECOND.toString() });
  });

  test("an injected clock stamps new sessions", async () => {
    await signInAt(SECOND);
    const [row] = await selectMany<SessionRow>(stack.db, userSessionTable);
    expect(row?.createdAt.toString()).toBe(SECOND.toString());
    expect(row?.expiresAt.epochMilliseconds).toBeGreaterThan(SECOND.epochMilliseconds);
  });

  test("usage answers null for features that are not mounted", async () => {
    const usage = await usageOf(stack);
    expect(usage).toMatchObject({ fileBytes: null, mailsSentThisMonth: null });
    expect(usage.dbBytes).toBeGreaterThan(0);
  });
});

describe("usage with file tracking and delivery mounted", () => {
  beforeAll(() => patchFileInstanceofForBunTest());
  subjectKeysForEachTest();
  const stack = setupTestStackForSuite(() => ({
    ...probeApp(SECRET, [
      createFilesFeature(),
      filesStorageTrackingFeature,
      createDeliveryFeature(),
    ]),
    files: { storageProvider: createInMemoryFileProvider() },
    // Attempts carry the real time: from the start of the month the clock never passes them into the next.
    now: Temporal.Instant.from(currentCalendarMonthStartIso()),
  }));
  emptyStackBeforeEachTest(stack);

  function advanceClock(step: { minutes?: number; seconds?: number; hours?: number }): void {
    if (!stack.clock) throw new Error("test stack has no manual clock");
    stack.clock.advance(step);
  }
  // The mail count cached by the test before has expired then.
  beforeEach(() => advanceClock({ minutes: 5 }));

  async function upload(name: string, size: number): Promise<void> {
    const png = Buffer.alloc(size);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const formData = new FormData();
    formData.append("file", new File([png], name, { type: "image/png" }));
    const { body, contentType } = await buildMultipartBody(formData);
    const token = await stack.jwt.sign(TestUsers.admin);
    const headers = { Authorization: `Bearer ${token}`, "Content-Type": contentType };
    const response = await stack.app.request("/api/files", { method: "POST", headers, body });
    expect(response.status).toBe(201);
  }

  const attempt = (status: "sent" | "failed", channel = "email") =>
    logAttempt(stack.db, stack.registry, {
      tenantId: TestUsers.admin.tenantId,
      notificationType: "usage-probe:test",
      channel,
      recipientId: null,
      recipientAddress: "someone@example.com",
      status,
      error: status === "failed" ? "send_failed" : null,
      priority: "normal",
    });
  const mailsSent = async () => (await usageOf(stack)).mailsSentThisMonth;

  test("sums the tracked uploads and counts only sent email", async () => {
    await upload("a.png", 20);
    await upload("b.png", 100);
    await stack.eventDispatcher?.runOnce();
    await attempt("sent");
    await attempt("sent");
    await attempt("failed");
    await attempt("sent", "push");
    expect(await usageOf(stack)).toMatchObject({ fileBytes: 120, mailsSentThisMonth: 2 });
  });

  test("the mail count is cached for 60 seconds, then counted again", async () => {
    await attempt("sent");
    expect(await mailsSent()).toBe(1);
    await attempt("sent");
    advanceClock({ seconds: 59 });
    expect(await mailsSent()).toBe(1);
    advanceClock({ seconds: 2 });
    expect(await mailsSent()).toBe(2);
  });

  // Last, because attempts carry the real time and the clock stays 40 days ahead.
  test("attempts of the previous calendar month do not count", async () => {
    await attempt("sent");
    expect(await mailsSent()).toBe(1);
    advanceClock({ hours: 24 * 40 });
    expect(await mailsSent()).toBe(0);
  });
});

describe("the probe secret", () => {
  test.each<[from: string, env: string | undefined, option: string | undefined, by: object]>([
    // Without a secret there is no route at all.
    ["nowhere", undefined, undefined, { [SECRET]: 404, wrong: 404 }],
    ["the environment", SECRET, undefined, { [SECRET]: 200, wrong: 401 }],
    [
      "the option before the environment",
      SECRET,
      OPTION_SECRET,
      { [OPTION_SECRET]: 200, [SECRET]: 401 },
    ],
  ])("comes from %s", async (_from, env, option, statusBySecret) => {
    const stack = await withEnv({ [LAST_ACTIVITY_PROBE_SECRET_ENV]: env }, () =>
      setupTestStack(probeApp(option)),
    );
    try {
      for (const [secret, status] of Object.entries(statusBySecret)) {
        for (const path of [ACTIVITY_PATH, USAGE_PATH]) {
          expect((await probe(stack, path, `Bearer ${secret}`)).status).toBe(status);
        }
      }
    } finally {
      await stack.cleanup();
    }
  });

  test("a too short one in the environment breaks the boot without leaking the value", async () => {
    const tooShort = "short-secret-value";
    let message = "";
    await withEnv({ [LAST_ACTIVITY_PROBE_SECRET_ENV]: tooShort }, () => {
      try {
        createSessionsFeature();
      } catch (error) {
        message = String(error);
      }
    });
    expect(message).toContain(LAST_ACTIVITY_PROBE_SECRET_ENV);
    expect(message).not.toContain(tooShort);
  });
});

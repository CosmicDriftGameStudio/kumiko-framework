import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { resetPiiSubjectKmsForTests } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { waitlistEntryTable } from "../entity.ts";
import { WAITLIST_PURGED_EVENT_QN, WaitlistHandlers } from "../web/constants.ts";
import {
  createWaitlistTestStack,
  resetWaitlistTestState,
  SYSTEM_ADMIN,
} from "./waitlist-test-stack.ts";

class UnreachableKms extends InMemoryKmsAdapter {
  override async eraseKey(): Promise<void> {
    throw new Error("kms unavailable");
  }
}

async function submitEntry(stack: TestStack, email: string): Promise<void> {
  const res = await stack.http.raw(
    "POST",
    "/api/write",
    {
      type: WaitlistHandlers.submit,
      payload: { name: "Ada Lovelace", email, locale: "en", message: "private note" },
    },
    { "x-forwarded-for": "198.51.100.9" },
  );
  expect(res.status).toBe(200);
}

async function purgeAudits(stack: TestStack): Promise<number> {
  const rows = await selectMany(stack.db, eventsTable, { type: WAITLIST_PURGED_EVENT_QN });
  return rows.length;
}

describe("waitlist purge while no key can be destroyed", () => {
  let stack: TestStack;

  beforeAll(async () => {
    stack = await createWaitlistTestStack({ rateLimit: { disabled: true, reason: "test" } });
  });
  afterAll(async () => {
    await stack.cleanup();
  });
  beforeEach(async () => {
    await resetWaitlistTestState(stack);
    configurePiiSubjectKms(new UnreachableKms());
  });
  afterAll(() => {
    resetPiiSubjectKmsForTests();
  });

  test("removes the entries with one audit event, the keys fall later in the forgotten-keys consumer", async () => {
    for (const email of ["a@example.com", "b@example.com", "c@example.com"]) {
      await submitEntry(stack, email);
    }
    const auditsBefore = await purgeAudits(stack);

    const purged = await stack.http.writeOk<{ purged: number }>(
      WaitlistHandlers.purge,
      { confirmCount: 3 },
      SYSTEM_ADMIN,
    );
    expect(purged.purged).toBe(3);
    expect(await selectMany(stack.db, waitlistEntryTable, {})).toHaveLength(0);
    expect(await purgeAudits(stack)).toBe(auditsBefore + 1);
  });
});

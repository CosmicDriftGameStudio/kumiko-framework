import { describe, expect, test } from "bun:test";
import { configurePiiSubjectKms, InMemoryKmsAdapter } from "@cosmicdrift/kumiko-framework/crypto";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import {
  outcomeOf,
  resetPiiSubjectKmsForTests,
  storedEvents,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { Account } from "../../__tests__/account-stage.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { runRetentionCleanup } from "../../data-retention/index.ts";
import { updateUserViaEventStore } from "../../user/testing.ts";
import {
  dataRightsSuite,
  encryptedAccounts,
  inDays,
} from "../../user-data-rights/__tests__/data-rights-stage.ts";
import { runUserExport } from "../../user-data-rights/run-user-export.ts";
import { DEFAULT_WAITLIST_KEEP_FOR, waitlistEntryEntity } from "../entity.ts";
import { createWaitlistFeature } from "../feature.ts";
import { WAITLIST_PURGED_EVENT_QN, WaitlistHandlers, WaitlistQueries } from "../web/constants.ts";
import {
  NO_IP_LIMIT,
  operator,
  PUBLIC_ACCESS,
  waitlistStage,
  waitlistSteps,
} from "./waitlist-stage.ts";

const { export: exportAll, purge, invite, reject } = WaitlistHandlers;
const KEEP_FOR_DAYS = 30;

const suite = dataRightsSuite({
  ...PUBLIC_ACCESS,
  delivery: true,
  features: [
    createAuthEmailPasswordFeature(),
    createWaitlistFeature({
      rateLimit: NO_IP_LIMIT,
      retention: { keepFor: `${KEEP_FOR_DAYS}d` },
    }),
  ],
});
const { stack, dueMember, runForget } = suite;
const { submit, submitted, entries, outcome } = waitlistSteps(stack, suite.sent);

const exported = () =>
  stack.http.writeOk<{ count: number; entries: readonly object[] }>(exportAll, {}, operator);

describe("access to the entries", () => {
  test("the operator lists them, a tenant admin or a visitor does not", async () => {
    await submitted("list@example.com");
    const { list } = WaitlistQueries;
    const { rows } = await stack.http.queryOk<{ rows: object[] }>(list, {}, operator);
    expect(rows).toMatchObject([{ email: "list@example.com" }]);

    const denied = await stack.http.query(list, {}, userOfNewTenant());
    expect(await outcomeOf(denied)).toBe("403 access_denied");
    const anonymous = await stack.http.raw("POST", "/api/query", { type: list, payload: {} });
    expect(await outcomeOf(anonymous)).toBe("401 unauthenticated");
  });

  test.each([
    [invite, (id: string) => ({ id })],
    [reject, (id: string) => ({ id })],
    [exportAll, () => ({})],
    [purge, () => ({ confirmCount: 1 })],
  ])("%s is refused for a tenant admin and a visitor", async (type, payloadFor) => {
    const payload = payloadFor(await submitted("nope@example.com"));
    expect(await outcome(type, payload, userOfNewTenant())).toBe("403 access_denied");
    const anonymous = await stack.http.raw("POST", "/api/write", { type, payload });
    expect(await outcomeOf(anonymous)).toBe("401 unauthenticated");
    expect(await entries()).toMatchObject([{ status: "pending" }]);
  });
});

describe("export and purge", () => {
  test("export hands over every entry with its personal data", async () => {
    await submitted("first@example.com", { message: "hello" });
    await submitted("second@example.com", { message: "hi" });

    const { count, entries: handedOver } = await exported();
    expect(count).toBe(2);
    expect(handedOver).toMatchObject([
      { email: "first@example.com", name: "Ada Lovelace", message: "hello" },
      { email: "second@example.com", name: "Ada Lovelace", message: "hi" },
    ]);
  });

  test("purge refuses a stale confirmCount, and erases every entry when it matches", async () => {
    await submitted("gone1@example.com");
    await submitted("gone2@example.com");
    const stale = await outcome(purge, { confirmCount: 1 });
    expect(stale).toBe("422 waitlist_confirm_count_mismatch");
    expect(await entries()).toHaveLength(2);

    const purged = await stack.http.writeOk(purge, { confirmCount: 2 }, operator);
    expect(purged).toMatchObject({ purged: 2 });
    expect(await entries()).toEqual([]);
    expect((await exported()).count).toBe(0);
  });

  test("purge also works while no key can be destroyed, the keys fall later", async () => {
    class UnreachableKms extends InMemoryKmsAdapter {
      override async eraseKey(): Promise<void> {
        throw new Error("kms unavailable");
      }
    }
    configurePiiSubjectKms(new UnreachableKms());
    try {
      for (const name of ["a", "b", "c"]) await submit(`${name}@example.com`);
      expect(await outcome(purge, { confirmCount: 3 })).toBe("200");
      expect(await entries()).toEqual([]);
      const audits = await storedEvents(stack.db, { type: WAITLIST_PURGED_EVENT_QN });
      expect(audits).toMatchObject([{ payload: { count: 3 } }]);
    } finally {
      resetPiiSubjectKmsForTests();
    }
  });

  describe("with exportPurge: false", () => {
    const without = waitlistStage({ exportPurge: false });

    test.each([
      [exportAll, {}],
      [purge, { confirmCount: 0 }],
    ])("%s does not exist", async (type, payload) => {
      expect(await without.outcome(type, payload)).toBe("404 handler_not_found");
      const anonymous = await without.stack.http.raw("POST", "/api/write", { type, payload });
      expect(await outcomeOf(anonymous)).toBe("404 handler_not_found");
    });
  });
});

describe("the data rights of a user with the address of an entry", () => {
  async function exportedEntries({ id: userId }: Account) {
    const now = Temporal.Now.instant();
    const bundle = await runUserExport({ db: stack.db, registry: stack.registry, userId, now });
    const parts = bundle.tenants.flatMap((section) => section.entities);
    return parts.filter(({ entity }) => entity === "waitlistEntry").flatMap(({ rows }) => rows);
  }

  async function expectForgotten({ id }: Account): Promise<void> {
    expect(await runForget()).toMatchObject({ errors: [], processedUserIds: [id] });
  }

  test("an unverified address exports nothing and keeps the entry when forgotten", async () => {
    const email = "unverified@example.com";
    await submitted(email, { message: "mine" });
    const squatter = await dueMember({ email });
    await updateUserViaEventStore(stack.db, squatter.id, { emailVerified: false });

    expect(await exportedEntries(squatter)).toEqual([]);
    await expectForgotten(squatter);
    expect(await entries()).toMatchObject([{ email, name: "Ada Lovelace" }]);
  });

  test("a verified address exports the entry; forgetting erases only that", async () => {
    const email = "gdpr@example.com";
    await submitted(email, { message: "hello" });
    await submitted("other@example.com");
    const user = await dueMember({ email });

    expect(await exportedEntries(user)).toMatchObject([{ email, message: "hello" }]);
    await expectForgotten(user);
    expect(await entries()).toMatchObject([{ email: "other@example.com" }]);
  });

  describe("with subject keys", () => {
    encryptedAccounts();

    test("the entry is stored encrypted, exported readable and erased", async () => {
      const email = "gdpr-kms@example.com";
      expect(await outcomeOf(await submit(email, { message: "secret note" }))).toBe("200");
      const stored = await entries();
      expect(stored).toHaveLength(1);
      expect(JSON.stringify(stored)).not.toMatch(/secret note|Ada Lovelace|gdpr-kms/);
      const user = await dueMember({ email });

      expect(await exportedEntries(user)).toMatchObject([{ email, message: "secret note" }]);
      await expectForgotten(user);
      expect(await entries()).toEqual([]);
    });
  });
});

describe("retention", () => {
  const sweepAfter = (days: number) =>
    runRetentionCleanup({
      db: stack.db,
      registry: stack.registry,
      tenantId: SYSTEM_TENANT_ID,
      preloadedTenantPreset: null,
      now: inDays(days),
    });

  test("deletes entries of any status once keepFor is over, not before", async () => {
    await submitted("pending@example.com");
    const id = await submitted("rejected@example.com");
    expect(await outcome(reject, { id })).toBe("200");

    await sweepAfter(KEEP_FOR_DAYS - 1);
    expect(await entries()).toHaveLength(2);
    expect(await sweepAfter(KEEP_FOR_DAYS + 1)).toMatchObject({ hardDeleted: 2 });
    expect(await entries()).toEqual([]);
  });

  test("defaults to 12 months from creation", () => {
    expect(waitlistEntryEntity.retention).toEqual({
      keepFor: DEFAULT_WAITLIST_KEEP_FOR,
      strategy: "hardDelete",
      reference: "createdAt",
    });
  });
});

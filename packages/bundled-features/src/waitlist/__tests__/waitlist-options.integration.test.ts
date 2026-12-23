import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { deleteMany, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { type SessionUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { rebuildProjection } from "@cosmicdrift/kumiko-framework/pipeline";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { seedRow, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { type TestStack, unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { TenantHandlers } from "../../tenant/web/constants.ts";
import { waitlistEntryTable } from "../entity.ts";
import { importWaitlistEntry, waitlistImportId } from "../import.ts";
import {
  migrateLegacyWaitlist,
  offlotLegacyTable,
  publicstatusLegacyTable,
} from "../legacy-migrate.ts";
import { platformActor, waitlistExecutor } from "../lib.ts";
import type { WaitlistOptions } from "../options.ts";
import { WAITLIST_FIELD_LIMITS, WAITLIST_STATUS, WaitlistHandlers } from "../web/constants.ts";
import {
  acceptInviteAsNewUser,
  createWaitlistTestStack,
  mailsTo,
  resetWaitlistTestState,
  SYSTEM_ADMIN,
  signUpOpenly,
} from "./waitlist-test-stack.ts";

const TENANT_ADMIN: SessionUser = {
  id: crypto.randomUUID(),
  tenantId: crypto.randomUUID(),
  roles: ["TenantAdmin"],
};

function submitOn(target: TestStack, email: string) {
  return target.http.raw(
    "POST",
    "/api/write",
    {
      type: WaitlistHandlers.submit,
      payload: { name: "Ada Lovelace", email, locale: "en", message: "hello" },
    },
    { "x-forwarded-for": "198.51.100.9" },
  );
}

async function rowsOf(target: TestStack) {
  return selectMany(target.db, waitlistEntryTable, {});
}

// For tests that need their own options; the stack is cleaned up even when an assertion fails.
async function withStack(
  options: WaitlistOptions,
  run: (target: TestStack) => Promise<void>,
): Promise<void> {
  const target = await createWaitlistTestStack(options);
  try {
    await run(target);
  } finally {
    await target.cleanup();
  }
}

const statusOf = async (target: TestStack, email: string) =>
  (await rowsOf(target)).find((row) => row["email"] === email)?.["status"];

async function expectProvisioned(target: TestStack, email: string): Promise<void> {
  await waitFor(async () => {
    await target.eventDispatcher?.runOnce();
    expect(await statusOf(target, email)).toBe(WAITLIST_STATUS.Provisioned);
  });
}

async function submitAndInvite(target: TestStack, email: string): Promise<string> {
  await submitOn(target, email);
  const entry = (await rowsOf(target)).find((row) => row["email"] === email);
  const invited = await target.http.writeOk<{ tenantId: string }>(
    WaitlistHandlers.invite,
    { id: String(entry?.["id"]) },
    SYSTEM_ADMIN,
  );
  return invited.tenantId;
}

async function inviteAndAccept(target: TestStack, email: string): Promise<string> {
  const tenantId = await submitAndInvite(target, email);
  await acceptInviteAsNewUser(target, email);
  return tenantId;
}

const unlimited = { disabled: true, reason: "test" } as const;

describe("waitlist rateLimit option", () => {
  test.each<[string, WaitlistOptions, number[]]>([
    [
      "the default limits one IP to five submits per window",
      { emailRateLimits: [] },
      [200, 200, 200, 200, 200, 429],
    ],
    [
      "{ disabled: true } leaves repeated submits from one IP unlimited",
      {
        emailRateLimits: [],
        rateLimit: { disabled: true, reason: "a CDN throttles the route upstream" },
      },
      [200, 200, 200, 200, 200, 200, 200, 200],
    ],
    [
      "a custom limit replaces the default",
      { emailRateLimits: [], rateLimit: { per: "ip+handler", limit: 2, windowSeconds: 600 } },
      [200, 200, 429],
    ],
  ])("%s", async (_case, options, expected) => {
    await withStack(options, async (target) => {
      const statuses: number[] = [];
      for (let attempt = 0; attempt < expected.length; attempt += 1) {
        statuses.push((await submitOn(target, `l${attempt}@example.com`)).status);
      }
      expect(statuses).toEqual(expected);
    });
  });
});

describe("waitlist export and purge", () => {
  let stack: TestStack;

  beforeAll(async () => {
    stack = await createWaitlistTestStack({ rateLimit: unlimited });
  });
  afterAll(async () => {
    await stack.cleanup();
  });
  beforeEach(async () => {
    await resetWaitlistTestState(stack);
  });

  test("export hands over every entry with its personal data and needs SystemAdmin", async () => {
    await submitOn(stack, "first@example.com");
    await submitOn(stack, "second@example.com");

    const exported = await stack.http.writeOk<{
      count: number;
      entries: readonly { email: string; name: string; message: string }[];
    }>(WaitlistHandlers.export, {}, SYSTEM_ADMIN);
    expect(exported.count).toBe(2);
    expect(exported.entries.map((entry) => entry.email).sort()).toEqual([
      "first@example.com",
      "second@example.com",
    ]);
    expect(exported.entries[0]?.name).toBe("Ada Lovelace");
    expect(exported.entries[0]?.message).toBe("hello");

    const denied = await stack.http.writeErr(WaitlistHandlers.export, {}, TENANT_ADMIN);
    expect(denied.httpStatus).toBe(403);
    const anonymous = await stack.http.raw("POST", "/api/write", {
      type: WaitlistHandlers.export,
      payload: {},
    });
    expect([401, 403]).toContain(anonymous.status);
  });

  test("purge refuses a stale confirmCount and keeps the entries", async () => {
    await submitOn(stack, "keep@example.com");
    const failure = await stack.http.writeErr(
      WaitlistHandlers.purge,
      { confirmCount: 5 },
      SYSTEM_ADMIN,
    );
    expect(failure.httpStatus).toBe(422);
    expect(await rowsOf(stack)).toHaveLength(1);
  });

  test("purge erases every entry when the count matches and refuses non-admins", async () => {
    await submitOn(stack, "gone1@example.com");
    await submitOn(stack, "gone2@example.com");

    const denied = await stack.http.writeErr(
      WaitlistHandlers.purge,
      { confirmCount: 2 },
      TENANT_ADMIN,
    );
    expect(denied.httpStatus).toBe(403);
    expect(await rowsOf(stack)).toHaveLength(2);

    const purged = await stack.http.writeOk<{ purged: number }>(
      WaitlistHandlers.purge,
      { confirmCount: 2 },
      SYSTEM_ADMIN,
    );
    expect(purged.purged).toBe(2);
    expect(await rowsOf(stack)).toHaveLength(0);
    const after = await stack.http.writeOk<{ count: number }>(
      WaitlistHandlers.export,
      {},
      SYSTEM_ADMIN,
    );
    expect(after.count).toBe(0);
  });

  test("exportPurge: false leaves both handlers out", async () => {
    await withStack({ exportPurge: false }, async (without) => {
      const res = await without.http.raw(
        "POST",
        "/api/write",
        { type: WaitlistHandlers.export, payload: {} },
        { "x-test-user": "ignored" },
      );
      expect(res.status).not.toBe(200);
      const failure = await without.http.writeErr(WaitlistHandlers.export, {}, SYSTEM_ADMIN);
      expect(failure.httpStatus).toBe(404);
    });
  });
});

describe("waitlist linkOnSignup option", () => {
  const linking: WaitlistOptions = { linkOnSignup: true, rateLimit: unlimited };

  test("accepting the invite as first tenant admin marks the entry provisioned", async () => {
    await withStack(linking, async (target) => {
      const tenantId = await inviteAndAccept(target, "linked@example.com");
      await expectProvisioned(target, "linked@example.com");
      const [entry] = await rowsOf(target);
      expect(entry?.["status"]).toBe(WAITLIST_STATUS.Provisioned);
      expect(entry?.["linkedTenantId"]).toBe(tenantId);
      expect(entry?.["provisionedAt"]).toBeDefined();
    });
  });

  test("open signup with an invited email marks the entry provisioned with the new tenant", async () => {
    await withStack(linking, async (target) => {
      const invitedTenantId = await submitAndInvite(target, "open-signup@example.com");
      await signUpOpenly(target, "open-signup@example.com");
      await expectProvisioned(target, "open-signup@example.com");
      const [entry] = await rowsOf(target);
      expect(typeof entry?.["linkedTenantId"]).toBe("string");
      expect(entry?.["linkedTenantId"]).not.toBe(invitedTenantId);
    });
  });

  test("shared-tenant mode links the first member only; a later TenantAdmin joining stays invited", async () => {
    const sharedTenantId = testTenantId(77);
    const options: WaitlistOptions = {
      ...linking,
      invite: { mode: "shared-tenant", tenantId: sharedTenantId, role: "TenantAdmin" },
    };
    await withStack(options, async (shared) => {
      await shared.http.writeOk(
        TenantHandlers.create,
        { id: sharedTenantId, key: "shared-waitlist", name: "Shared" },
        SYSTEM_ADMIN,
      );

      await inviteAndAccept(shared, "first-member@example.com");
      await expectProvisioned(shared, "first-member@example.com");

      await inviteAndAccept(shared, "later-admin@example.com");
      await shared.eventDispatcher?.runOnce();
      expect(await statusOf(shared, "later-admin@example.com")).toBe(WAITLIST_STATUS.Invited);
      expect(await statusOf(shared, "first-member@example.com")).toBe(WAITLIST_STATUS.Provisioned);
    });
  });

  test("without the option the entry stays invited", async () => {
    await withStack({ rateLimit: unlimited }, async (plain) => {
      await inviteAndAccept(plain, "unlinked@example.com");
      const [entry] = await rowsOf(plain);
      expect(entry?.["status"]).toBe(WAITLIST_STATUS.Invited);
      expect(entry?.["provisionedAt"] ?? null).toBeNull();
    });
  });
});

describe("waitlist adminLocale option", () => {
  test("the admin notice follows adminLocale, not the entrant's form or request locale", async () => {
    const options: WaitlistOptions = {
      notifyRecipient: () => "admin-locale-ops@example.com",
      adminLocale: "de",
      rateLimit: unlimited,
    };
    await withStack(options, async (localized) => {
      const res = await localized.http.raw(
        "POST",
        "/api/write",
        {
          type: WaitlistHandlers.submit,
          payload: { name: "Ada Lovelace", email: "ada-es@example.com", locale: "es" },
        },
        { "x-forwarded-for": "198.51.100.10", "accept-language": "es-ES" },
      );
      expect(res.status).toBe(200);
      expect(mailsTo("admin-locale-ops@example.com").map((mail) => mail.subject)).toEqual([
        "Neuer Wartelisten-Eintrag: Ada Lovelace",
      ]);
    });
  });
});

describe("legacy waitlist migration", () => {
  let stack: TestStack;
  const OFFLOT_TABLE = "legacy_offlot_waitlist";
  const PUBLICSTATUS_TABLE = "legacy_publicstatus_waitlist";
  const offlotTable = offlotLegacyTable(OFFLOT_TABLE);
  const publicstatusTable = publicstatusLegacyTable(PUBLICSTATUS_TABLE);
  // Fresh ids per test: the event store outlives the table reset and a derived entry id would collide.
  let offlotId = "";
  let publicstatusId = "";

  beforeAll(async () => {
    stack = await createWaitlistTestStack({});
    await unsafePushTables(stack.db, { offlotTable, publicstatusTable });
  });
  afterAll(async () => {
    await stack.cleanup();
  });
  beforeEach(async () => {
    await resetWaitlistTestState(stack);
    offlotId = crypto.randomUUID();
    publicstatusId = crypto.randomUUID();
    await deleteMany(stack.db, offlotTable, {});
    await deleteMany(stack.db, publicstatusTable, {});
    await seedRow(stack.db, offlotTable, {
      id: offlotId,
      name: "Dealer Dan",
      email: "Dan@Dealer.example",
      dealership: "Dan Motors",
      city: "Valencia",
      stock: "11-30",
      country: "ES",
      locale: "es",
      status: "invited",
      submittedAt: Temporal.Instant.from("2026-08-01T10:00:00Z"),
      invitedAt: Temporal.Instant.from("2026-08-02T10:00:00Z"),
      invitedBy: "admin-1",
      notes: "call back",
    });
    await seedRow(stack.db, publicstatusTable, {
      id: publicstatusId,
      email: "lead@apex.example",
      createdAt: Temporal.Instant.from("2026-07-01T08:00:00Z"),
    });
  });

  const offlotOptions = {
    from: "offlot",
    dryRun: false,
    sourceTable: OFFLOT_TABLE,
    defaultLocale: "en",
  } as const;
  const publicstatusOptions = {
    from: "publicstatus",
    dryRun: false,
    sourceTable: PUBLICSTATUS_TABLE,
    defaultLocale: "de",
  } as const;

  const systemDb = () =>
    createTenantDb({
      db: stack.db,
      tenantId: SYSTEM_TENANT_ID,
      mode: "system",
      reason: "test reads system-tenant waitlist rows",
    });

  // The offlot entry as it exists when an earlier import went through the event store.
  async function createLegacyStream(): Promise<void> {
    const legacyStream = await waitlistExecutor.create(
      {
        id: offlotId,
        name: "Dealer Dan",
        email: "dan@dealer.example",
        locale: "es",
        status: WAITLIST_STATUS.Invited,
        submittedAt: Temporal.Instant.from("2026-08-01T10:00:00Z"),
      },
      platformActor(),
      systemDb(),
    );
    expect(legacyStream.isSuccess).toBe(true);
  }

  const rebuildEntries = () =>
    rebuildProjection("waitlist:projection:waitlist-entry-entity", {
      db: stack.db,
      registry: stack.registry,
    });

  const importEntry = () =>
    ({
      sourceKey: `x:${crypto.randomUUID()}`,
      name: "N",
      email: "n@example.com",
      locale: "en",
      status: WAITLIST_STATUS.Pending,
      submittedAt: Temporal.Instant.from("2026-01-01T00:00:00Z"),
    }) as const;

  test("dry run reports what would be created and writes nothing", async () => {
    const report = await migrateLegacyWaitlist(stack.db, { ...offlotOptions, dryRun: true });
    expect(report).toEqual({ read: 1, created: 1, skipped: 0, unreadable: 0, archivedStreams: 0 });
    expect(await rowsOf(stack)).toHaveLength(0);
  });

  test("dry run counts the legacy stream it would archive and archives nothing", async () => {
    await createLegacyStream();

    const dry = await migrateLegacyWaitlist(stack.db, { ...offlotOptions, dryRun: true });
    expect(dry).toEqual({ read: 1, created: 1, skipped: 0, unreadable: 0, archivedStreams: 1 });

    const real = await migrateLegacyWaitlist(stack.db, offlotOptions);
    expect(real).toEqual({ read: 1, created: 1, skipped: 0, unreadable: 0, archivedStreams: 1 });
  });

  test("offlot rows land in the FW entity; the second run writes nothing", async () => {
    const first = await migrateLegacyWaitlist(stack.db, offlotOptions);
    expect(first).toEqual({ read: 1, created: 1, skipped: 0, unreadable: 0, archivedStreams: 0 });

    const [entry] = await rowsOf(stack);
    expect(entry?.["name"]).toBe("Dealer Dan");
    expect(entry?.["email"]).toBe("dan@dealer.example");
    expect(entry?.["company"]).toBe("Dan Motors");
    expect(entry?.["locale"]).toBe("es");
    expect(entry?.["status"]).toBe(WAITLIST_STATUS.Invited);
    expect(entry?.["invitedBy"]).toBe("admin-1");
    expect(String(entry?.["message"])).toBe(
      "City: Valencia\nStock: 11-30\nCountry: ES\nNotes: call back",
    );
    expect(String(entry?.["submittedAt"])).toContain("2026-08-01T10:00:00");

    const second = await migrateLegacyWaitlist(stack.db, offlotOptions);
    expect(second).toEqual({ read: 1, created: 0, skipped: 1, unreadable: 0, archivedStreams: 0 });
    expect(await rowsOf(stack)).toHaveLength(1);
  });

  test("publicstatus rows become pending entries with the default locale; re-run is a no-op", async () => {
    const first = await migrateLegacyWaitlist(stack.db, publicstatusOptions);
    expect(first).toEqual({ read: 1, created: 1, skipped: 0, unreadable: 0, archivedStreams: 0 });
    const [entry] = await rowsOf(stack);
    expect(entry?.["email"]).toBe("lead@apex.example");
    expect(entry?.["name"]).toBe("lead");
    expect(entry?.["locale"]).toBe("de");
    expect(entry?.["status"]).toBe(WAITLIST_STATUS.Pending);

    const second = await migrateLegacyWaitlist(stack.db, publicstatusOptions);
    expect(second).toEqual({ read: 1, created: 0, skipped: 1, unreadable: 0, archivedStreams: 0 });
    expect(await rowsOf(stack)).toHaveLength(1);
  });

  test("a row without a readable status is counted unreadable and not imported", async () => {
    await seedRow(stack.db, offlotTable, {
      id: crypto.randomUUID(),
      name: "Odd",
      email: "odd@example.com",
      locale: "en",
      status: "archived",
      submittedAt: Temporal.Instant.from("2026-08-03T10:00:00Z"),
    });
    const report = await migrateLegacyWaitlist(stack.db, offlotOptions);
    expect(report).toEqual({ read: 2, created: 1, skipped: 0, unreadable: 1, archivedStreams: 0 });
  });

  test("a row with a value above the live field limit is counted unreadable and not imported", async () => {
    await seedRow(stack.db, offlotTable, {
      id: crypto.randomUUID(),
      name: "Verbose",
      email: "verbose@example.com",
      locale: "en",
      status: WAITLIST_STATUS.Pending,
      notes: "n".repeat(WAITLIST_FIELD_LIMITS.message + 1),
      submittedAt: Temporal.Instant.from("2026-08-04T10:00:00Z"),
    });
    const report = await migrateLegacyWaitlist(stack.db, offlotOptions);
    expect(report).toEqual({ read: 2, created: 1, skipped: 0, unreadable: 1, archivedStreams: 0 });
    expect((await rowsOf(stack)).map((row) => row["name"])).not.toContain("Verbose");
  });

  test("a rebuild after the migration does not replay the legacy event stream next to the new entry", async () => {
    await createLegacyStream();

    const report = await migrateLegacyWaitlist(stack.db, offlotOptions);
    expect(report).toEqual({ read: 1, created: 1, skipped: 0, unreadable: 0, archivedStreams: 1 });

    await rebuildEntries();
    const ids = (await rowsOf(stack)).map((row) => row["id"]);
    // Earlier tests' streams outlive the table reset and replay too, so assert on this entry only.
    expect(ids).toContain(waitlistImportId(`offlot:${offlotId}`));
    expect(ids).not.toContain(offlotId);

    const second = await migrateLegacyWaitlist(stack.db, offlotOptions);
    expect(second).toEqual({ read: 1, created: 0, skipped: 1, unreadable: 0, archivedStreams: 0 });
  });

  test("migrating from the entity table itself skips entries a previous run imported", async () => {
    await createLegacyStream();
    await migrateLegacyWaitlist(stack.db, offlotOptions);
    const importedId = waitlistImportId(`offlot:${offlotId}`);

    const fromEntityTable = await migrateLegacyWaitlist(stack.db, {
      ...offlotOptions,
      sourceTable: waitlistEntryTable.tableName,
    });
    expect(fromEntityTable.created).toBe(0);
    expect(fromEntityTable.archivedStreams).toBe(0);

    await rebuildEntries();
    expect((await rowsOf(stack)).map((row) => row["id"])).toContain(importedId);
  });

  test("importWaitlistEntry keeps the same source key on one id", async () => {
    const db = systemDb();
    const entry = importEntry();
    expect(await importWaitlistEntry(db, entry)).toBe("created");
    expect(await importWaitlistEntry(db, entry)).toBe("skipped");
  });

  test("importWaitlistEntry refuses an entry above a submit field limit", async () => {
    const entry = { ...importEntry(), message: "m".repeat(WAITLIST_FIELD_LIMITS.message + 1) };
    await expect(importWaitlistEntry(systemDb(), entry)).rejects.toThrow(
      "exceeds a field length limit",
    );
    expect(await rowsOf(stack)).toEqual([]);
  });
});

// The collected mail end to end with the real stack: items wait in the store table, the hourly job
// re-checks each one and sends ONE mail per person through the normal core path.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import {
  createTenantDataDestroyDb,
  createTenantDb,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  type JobContext,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTzContext } from "@cosmicdrift/kumiko-framework/time/tz-context";
import {
  createTestEnvelopeCipher,
  deleteRows,
  resetBlindIndexKeyForTests,
  seedRow,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { createInMemoryTransport } from "../../channel-email/types.ts";
import { InAppHandlers } from "../../channel-in-app/constants.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { configValuesTable } from "../../config/table.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { seedUser } from "../../user/seeding.ts";
import {
  deliveryCollectedItemDeleteHook,
  deliveryCollectedItemExportHook,
} from "../../user-data-rights-defaults/hooks/delivery-collected-item.userdata-hook.ts";
import { hashUnsubscribeAddress } from "../address-opt-out.ts";
import { queueCollectedItem } from "../collected-items.ts";
import {
  collectedMailJob,
  collectedMailTemplate,
  lastCollectionTime,
  nextCollectionTime,
} from "../collected-mail.ts";
import {
  COLLECTED_MAIL_NOTIFICATION,
  DEFAULT_COLLECTED_MAIL_HOURS,
  DELIVERY_KILL_SWITCH_EXTENSION_KEY,
  DeliveryHandlers,
  DeliveryJobs,
} from "../constants.ts";
import { deliverySendJob } from "../jobs.ts";
import { supportsCollected } from "../notification-catalog.ts";
import type { NotificationLinkFor } from "../notification-link.ts";
import { catalogCategories } from "../notification-settings-view.ts";
import { notificationPolicyTenantDestroyHook } from "../policy-tenant-destroy.ts";
import {
  deliveryAbsencesTable,
  deliveryAttemptsTable,
  deliveryCollectedItemsTable,
  notificationAddressBlocksTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import type { DeliveryService } from "../types.ts";
import {
  type CollectedMailStack,
  collectedMailJobContext,
  setupCollectedMailStack,
} from "./collected-mail-harness.ts";
import {
  DEADLINE,
  FIRE,
  LOGIN,
  MAIL_ONLY,
  NO_TITLE,
  OWN_TEMPLATES,
  PROMO,
  probe,
  REPORT,
} from "./collected-probe-feature.ts";
import type { DispatchedJob } from "./delivery-job-context.ts";

const tenantId: TenantId = testTenantId(931);
const otherTenantId: TenantId = testTenantId(932);
const cipher = createTestEnvelopeCipher();
const transport = createInMemoryTransport();
const queued: DispatchedJob[] = [];
let settingsUrlForMails: string | undefined = "https://app.test/settings/notifications";

// 06:00 in Berlin (summer time); the first collection time after it is 09:00 = 07:00Z.
const QUEUED_AT = new Date("2026-06-10T04:00:00Z");
const AFTER_NINE = new Date("2026-06-10T07:30:00Z");
const NEXT_COLLECTION = new Date("2026-06-10T13:30:00Z");

let stack: TestStack;
let service: DeliveryService;
let configFor: CollectedMailStack["configFor"];
let counter = 0;
let mailJobsRun = 0;
let emailChannelStopped = false;

beforeAll(async () => {
  ({ stack, service, configFor } = await setupCollectedMailStack({
    probe,
    transport,
    queued,
    delivery: {
      isChannelKilled: async (_tenant, channel) => emailChannelStopped && channel === "email",
      addressCipher: cipher,
      unsubscribeLinks: {
        secret: "collected-mail-test-secret-32-chars",
        baseUrl: "https://app.test",
        // A getter: the footer test switches the address off and on again.
        get settingsUrl() {
          return settingsUrlForMails;
        },
      },
    },
  }));
  await seedTenant(stack.db, { id: tenantId, key: "acme-collected", name: "Acme" });
  await seedTenant(stack.db, { id: otherTenantId, key: "beta-collected", name: "Beta" });
});

afterAll(async () => {
  resetBlindIndexKeyForTests();
  await stack.cleanup();
});

afterEach(() => {
  setSystemTime();
  emailChannelStopped = false;
  settingsUrlForMails = "https://app.test/settings/notifications";
});

const jobContext = (tenant: TenantId = tenantId): JobContext =>
  collectedMailJobContext(
    { stack, service, configFor },
    {
      tenantId: tenant,
      cipher,
      extensions: {
        [DELIVERY_KILL_SWITCH_EXTENSION_KEY]: async (_tenant: TenantId, channel: string) =>
          emailChannelStopped && channel === "email",
      },
    },
  );

async function member(
  mode: "collected" | "immediate" | "when-unread" | undefined = "collected",
  inTenant: TenantId = tenantId,
): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `collected-${counter}@example.com`,
    displayName: `Collected ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId: inTenant, roles: ["Member"] });
  if (mode !== undefined) {
    for (const notificationType of [DEADLINE, REPORT, OWN_TEMPLATES, NO_TITLE]) {
      await stack.http.writeOk(
        "delivery:write:set-preference",
        { notificationType, channel: "email", mode },
        createTestUser({ id, tenantId: inTenant }),
      );
    }
  }
  return id;
}

// No own choice stored: `member(undefined)` would fall back to the "collected" default parameter.
async function withRoles(roles: string[]): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `collected-${counter}@example.com`,
    displayName: `Person ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles });
  return id;
}

type Item = {
  readonly type?: string;
  readonly title?: string;
  readonly body?: string;
  readonly url?: string;
  readonly target?: { readonly screenId: string; readonly entityId?: string };
  readonly priority?: "critical" | "normal" | "low";
  readonly inTenant?: TenantId;
  readonly untitled?: boolean;
  readonly queuedAt?: Date;
};

// notify() plus the queued email job, like the worker would run it right away.
async function queueItem(userId: string, item: Item = {}): Promise<void> {
  const inTenant = item.inTenant ?? tenantId;
  setSystemTime(item.queuedAt ?? QUEUED_AT);
  queued.length = 0;
  await service.notify(
    item.type ?? DEADLINE,
    {
      to: userId,
      ...(item.priority !== undefined && { priority: item.priority }),
      data: {
        ...(item.untitled !== true && { title: item.title ?? "Approve the budget" }),
        body: item.body ?? "By Friday",
        ...(item.url !== undefined && { url: item.url }),
        ...(item.target !== undefined && { target: item.target }),
      },
    },
    createSystemUser(inTenant),
    inTenant,
  );
  for (const job of queued.filter(
    (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
  )) {
    await deliverySendJob(job.payload, jobContext(inTenant));
  }
}

async function runCollection(
  at: Date = AFTER_NINE,
  inTenant: TenantId = tenantId,
  linkFor?: NotificationLinkFor,
): Promise<void> {
  setSystemTime(at);
  queued.length = 0;
  await collectedMailJob(jobContext(inTenant), DEFAULT_COLLECTED_MAIL_HOURS, linkFor);
  for (const job of queued.filter((entry) => entry.name === DeliveryJobs.send)) {
    await deliverySendJob(job.payload, jobContext(inTenant));
    mailJobsRun += 1;
  }
}

const mailsTo = (userId: string) => transport.sent.filter((m) => m.to === `${userId}@mail.test`);
const waiting = (userId: string) =>
  selectMany(stack.db, deliveryCollectedItemsTable, { recipientId: userId });
const attemptsOf = (userId: string, notificationType: string) =>
  selectMany<{
    id: string;
    status: string;
    error: string | null;
    channel: string;
    collectedIntoAttemptId: string | null;
  }>(
    stack.db,
    deliveryAttemptsTable,
    { recipientId: userId, notificationType, channel: "email" },
    { orderBy: { col: "createdAt", direction: "asc" } },
  );

describe("the collection time", () => {
  test("is the last of the hours that has passed, in the tenant's zone", () => {
    const berlin = (iso: string) => Temporal.Instant.from(iso).toZonedDateTimeISO("Europe/Berlin");
    expect(lastCollectionTime(berlin("2026-06-10T07:30:00Z"), [9, 15]).toString()).toBe(
      "2026-06-10T07:00:00Z",
    );
    expect(lastCollectionTime(berlin("2026-06-10T14:00:00Z"), [9, 15]).toString()).toBe(
      "2026-06-10T13:00:00Z",
    );
    // before the first hour of the day the one of yesterday counts
    expect(lastCollectionTime(berlin("2026-06-10T04:00:00Z"), [9, 15]).toString()).toBe(
      "2026-06-09T13:00:00Z",
    );
  });

  test("the next one is the first of the hours after now, in the tenant's zone", () => {
    const berlin = (iso: string) => Temporal.Instant.from(iso).toZonedDateTimeISO("Europe/Berlin");
    expect(nextCollectionTime(berlin("2026-06-10T07:30:00Z"), [9, 15]).toString()).toBe(
      "2026-06-10T13:00:00Z",
    );
    expect(nextCollectionTime(berlin("2026-06-10T14:00:00Z"), [9, 15]).toString()).toBe(
      "2026-06-11T07:00:00Z",
    );
  });

  test("the mail template is not collectable and carries no technical word in any text", () => {
    const template = collectedMailTemplate();
    const texts = JSON.stringify(template);
    for (const word of ["Digest", "Batch", "Bündelung", "Intervall"]) {
      expect(texts).not.toContain(word);
    }
  });
});

describe("collecting instead of sending", () => {
  test("an item waits, the person gets nothing yet, and the log says why", async () => {
    const userId = await member();
    await queueItem(userId);
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await waiting(userId)).toHaveLength(1);
    const [attempt] = await attemptsOf(userId, DEADLINE);
    expect(attempt?.status).toBe("queued");
    expect(attempt?.error).toBe("collected");
  });

  test("one mail per person with count and tenant in the subject, items by importance and kind", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Low one", priority: "low", type: REPORT });
    await queueItem(userId, { title: "Budget", url: "https://app.test/budget/1" });
    await queueItem(userId, { title: "Quarter report", type: REPORT, body: "Ready to read" });
    transport.sent.length = 0;
    await runCollection();

    const mails = mailsTo(userId);
    expect(mails).toHaveLength(1);
    const mail = mails[0];
    expect(mail?.subject).toBe("3 new notifications in Acme");
    const html = mail?.html ?? "";
    // normal before low, grouped under the category headings
    expect(html.indexOf("Budget")).toBeLessThan(html.indexOf("Low one"));
    expect(html.indexOf("Quarter report")).toBeLessThan(html.indexOf("Low one"));
    expect(html).toContain("Deadlines");
    expect(html).toContain("Reports");
    expect(html).toContain("Ready to read");
    expect(html).toContain('href="https://app.test/budget/1"');
    // only one item has a target: no link for the others
    expect(html.match(/>Open</g)).toHaveLength(1);
    expect(html).toContain("settings/notifications");
    for (const word of ["Digest", "Batch", "Bündelung", "Intervall"]) {
      expect(html).not.toContain(word);
      expect(mail?.subject).not.toContain(word);
    }
    expect(await waiting(userId)).toHaveLength(0);
  });

  test("a single item says 1 new notification, and the tenant name is the right one", async () => {
    const userId = await member(undefined);
    await seedTenantMembership(stack.db, {
      userId,
      tenantId: otherTenantId,
      roles: ["Member"],
    });
    for (const inTenant of [tenantId, otherTenantId]) {
      await stack.http.writeOk(
        "delivery:write:set-preference",
        { notificationType: DEADLINE, channel: "email", mode: "collected" },
        createTestUser({ id: userId, tenantId: inTenant }),
      );
    }
    await queueItem(userId, { inTenant: otherTenantId });
    transport.sent.length = 0;
    await runCollection(AFTER_NINE, otherTenantId);
    expect(mailsTo(userId).map((m) => m.subject)).toEqual(["1 new notification in Beta"]);
  });

  test("the log keeps each row and links it to the collected mail with its status", async () => {
    const userId = await member();
    await queueItem(userId, { title: "One" });
    await queueItem(userId, { title: "Two" });
    await runCollection();
    const rows = await attemptsOf(userId, DEADLINE);
    const mailAttempt = (await attemptsOf(userId, COLLECTED_MAIL_NOTIFICATION)).at(-1);
    expect(mailAttempt).toBeDefined();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.status).toBe("skipped");
      expect(row.error).toBe("collected_into");
      expect(row.collectedIntoAttemptId).toBe(mailAttempt?.id ?? null);
    }
    const log = await stack.http.queryOk<{ rows: readonly Record<string, unknown>[] }>(
      "delivery:query:log",
      {},
      createTestUser({ id: 9001, roles: ["TenantAdmin"], tenantId }),
    );
    const linked = log.rows.filter((row) => row["collectedIntoAttemptId"] === mailAttempt?.id);
    expect(linked.length).toBeGreaterThanOrEqual(2);
    expect(linked[0]?.["collectedInto"]).toMatchObject({ id: mailAttempt?.id });
  });
});

describe("what is not collected", () => {
  test("critical priority goes out at once and alone", async () => {
    const userId = await member();
    await queueItem(userId, { priority: "critical", title: "Server on fire" });
    expect(await waiting(userId)).toHaveLength(0);
    expect(mailsTo(userId).filter((m) => m.subject.includes("Server on fire"))).toHaveLength(1);
  });

  for (const [label, type] of [
    ["a security notification", LOGIN],
    ["an alarm", FIRE],
  ] as const) {
    test(`${label} is never collected and cannot be set to collected`, async () => {
      const userId = await member();
      const refused = await stack.http.write(
        "delivery:write:set-preference",
        { notificationType: type, channel: "email", mode: "collected" },
        createTestUser({ id: userId, tenantId }),
      );
      expect(refused.ok).toBe(false);
      transport.sent.length = 0;
      await queueItem(userId, { type, title: `Urgent ${label}` });
      expect(await waiting(userId)).toHaveLength(0);
      expect(mailsTo(userId).filter((m) => m.subject.includes(`Urgent ${label}`))).toHaveLength(1);
    });
  }

  test("a person on immediate gets the mail at once and nothing waits", async () => {
    const userId = await member("immediate");
    transport.sent.length = 0;
    await queueItem(userId, { title: "Plain old" });
    expect(await waiting(userId)).toHaveLength(0);
    expect(mailsTo(userId)).toHaveLength(1);
  });

  test("a team default of collected cannot be set for a security category", async () => {
    const refused = await stack.http.write(
      "delivery:write:set-policy",
      { category: "logins", channel: "email", mode: "collected", locked: false },
      createTestUser({ id: 9002, roles: ["TenantAdmin"], tenantId }),
    );
    expect(refused.ok).toBe(false);
  });

  test("a default for a role collects only the people with that role", async () => {
    await deleteRows(
      stack.db,
      notificationPoliciesTable,
      {},
      { projectionOnly: "test starts without earlier team defaults" },
    );
    const intern = await withRoles(["Member", "Praktikum"]);
    const clerk = await withRoles(["Member"]);
    const set = await stack.http.write(
      "delivery:write:set-policy",
      {
        category: "deadlines",
        channel: "email",
        mode: "collected",
        locked: false,
        role: "Praktikum",
      },
      createTestUser({ id: 9007, roles: ["TenantAdmin"], tenantId }),
    );
    expect(set.ok).toBe(true);
    transport.sent.length = 0;
    await queueItem(intern, { title: "For the intern" });
    await queueItem(clerk, { title: "For the clerk" });
    expect(await waiting(intern)).toHaveLength(1);
    expect(mailsTo(intern)).toHaveLength(0);
    expect(await waiting(clerk)).toHaveLength(0);
    expect(mailsTo(clerk)).toHaveLength(1);
    // Flush the waiting item so later tests count only their own mails.
    await runCollection();
    expect(mailsTo(intern)).toHaveLength(1);
  });
});

describe("the re-check before the mail", () => {
  async function onlyFirstSurvives(
    spoil: (userId: string) => Promise<void>,
    reason: string,
  ): Promise<void> {
    const userId = await member();
    await queueItem(userId, { title: "Spoiled" });
    await spoil(userId);
    transport.sent.length = 0;
    const before = mailJobsRun;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(0);
    expect(mailJobsRun).toBe(before);
    expect(await waiting(userId)).toHaveLength(0);
    const [row] = await attemptsOf(userId, DEADLINE);
    expect(`${row?.status}:${row?.error}`).toBe(`skipped:${reason}`);
  }

  test("read in the app: not in the mail, and no empty mail", async () => {
    await onlyFirstSurvives(async (userId) => {
      const [message] = await selectMany<{ id: number }>(stack.db, inAppMessagesTable, { userId });
      await stack.http.writeOk(
        InAppHandlers.markRead,
        { id: message?.id },
        createTestUser({ id: userId, tenantId }),
      );
    }, "already_read");
  });

  test("no longer a member: not in the mail", async () => {
    await onlyFirstSurvives(async (userId) => {
      await deleteRows(
        stack.db,
        tenantMembershipsTable,
        { userId, tenantId },
        { projectionOnly: "test removes the membership between queueing and collecting" },
      );
    }, "not_a_member");
  });

  test("switched to never: not in the mail", async () => {
    await onlyFirstSurvives(async (userId) => {
      await stack.http.writeOk(
        "delivery:write:set-preference",
        { notificationType: DEADLINE, channel: "email", mode: "never" },
        createTestUser({ id: userId, tenantId }),
      );
    }, "preference_disabled");
  });

  test("two types of one person are each judged by their own setting", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Kept line" });
    await queueItem(userId, { title: "Dropped line", type: REPORT });
    await stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType: REPORT, channel: "email", mode: "never" },
      createTestUser({ id: userId, tenantId }),
    );
    transport.sent.length = 0;

    await runCollection();

    const mails = JSON.stringify(mailsTo(userId));
    expect(mailsTo(userId)).toHaveLength(1);
    expect(mails).toContain("Kept line");
    expect(mails).not.toContain("Dropped line");
    const [dropped] = await attemptsOf(userId, REPORT);
    expect(`${dropped?.status}:${dropped?.error}`).toBe("skipped:preference_disabled");
  });

  test("expired while waiting: not in the mail", async () => {
    const userId = await member();
    await queueItem(userId);
    transport.sent.length = 0;
    // 24h lifetime: the run is two days later
    await runCollection(new Date("2026-06-12T07:30:00Z"));
    expect(mailsTo(userId)).toHaveLength(0);
    const [row] = await attemptsOf(userId, DEADLINE);
    expect(`${row?.status}:${row?.error}`).toBe("skipped:expired");
  });

  test("withdrawn while waiting: not in the mail", async () => {
    const userId = await member();
    setSystemTime(QUEUED_AT);
    await service.notify(
      DEADLINE,
      { to: userId, subjectKey: "case-1", data: { title: "Case", body: "Open" } },
      createSystemUser(tenantId),
      tenantId,
    );
    for (const job of queued.filter((entry) => entry.name === DeliveryJobs.send)) {
      if (job.payload["channelName"] === "email") {
        await deliverySendJob(job.payload, jobContext());
      }
    }
    await stack.http.writeOk(
      "collected-probe:write:resolve",
      { subjectKey: "case-1" },
      createTestUser({ id: 9003, roles: ["User"], tenantId }),
    );
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await waiting(userId)).toHaveLength(0);
  });

  test("switched back to immediate: the waiting item still goes out with the next collected mail", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Waiting one" });
    await stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType: DEADLINE, channel: "email", mode: "immediate" },
      createTestUser({ id: userId, tenantId }),
    );
    transport.sent.length = 0;
    await queueItem(userId, { title: "New one" });
    expect(mailsTo(userId).map((m) => m.subject)).toEqual(["New one"]);
    await runCollection();
    const collected = mailsTo(userId).filter((m) => m.subject.includes("new notification"));
    expect(collected).toHaveLength(1);
    expect(collected[0]?.html).toContain("Waiting one");
  });
});

describe("no empty and no double mail", () => {
  test("nothing waiting: no mail", async () => {
    transport.sent.length = 0;
    const before = mailJobsRun;
    await runCollection();
    expect(mailJobsRun).toBe(before);
  });

  test("items that arrived after the collection time wait for the next one", async () => {
    const userId = await member();
    setSystemTime(new Date("2026-06-10T08:00:00Z"));
    await queueItem(userId);
    // queueItem moves the clock to QUEUED_AT, so place the item later by hand
    await updateRows(
      stack.db,
      deliveryCollectedItemsTable,
      { queuedAt: Temporal.Instant.from("2026-06-10T08:00:00Z") },
      { recipientId: userId },
      { projectionOnly: "test places the waiting item after the collection time" },
    );
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await waiting(userId)).toHaveLength(1);
    await runCollection(new Date("2026-06-10T14:00:00Z"));
    expect(mailsTo(userId)).toHaveLength(1);
  });

  test("running the job again after it finished sends nothing more", async () => {
    const userId = await member();
    await queueItem(userId);
    transport.sent.length = 0;
    await runCollection();
    await runCollection(new Date("2026-06-10T07:45:00Z"));
    expect(mailsTo(userId)).toHaveLength(1);
  });

  test("a crash after the mail was queued but before the items were removed repeats nothing", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Crash one" });
    const [item] = await waiting(userId);
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(1);
    // the item is back, as if the removal after the mail had never happened
    if (item === undefined) throw new Error("no waiting item");
    await queueCollectedItem(stack.db, {
      tenantId,
      recipientId: userId,
      deliveryAttemptId: String(item["deliveryAttemptId"]),
      notificationType: DEADLINE,
      priority: "normal",
      notifyCallId: undefined,
      subjectKey: undefined,
      queuedAtEpochMs: QUEUED_AT.getTime(),
      sealedContent: String(item["content"]),
    });
    await runCollection(new Date("2026-06-10T07:45:00Z"));
    expect(mailsTo(userId)).toHaveLength(1);
    expect(await waiting(userId)).toHaveLength(0);
  });
});

describe("deletion", () => {
  test("removing the waiting items of a person leaves no mail for them", async () => {
    const userId = await member();
    await queueItem(userId);
    await deleteRows(
      stack.db,
      deliveryCollectedItemsTable,
      { recipientId: userId },
      { projectionOnly: "test removes the waiting item like the person deletion does" },
    );
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(0);
  });

  test("tenant destruction removes the waiting items of that tenant and keeps those of another", async () => {
    const mine = await member();
    const theirs = await member("collected", otherTenantId);
    await queueItem(mine);
    await queueItem(theirs, { inTenant: otherTenantId });
    const result = await notificationPolicyTenantDestroyHook({
      db: createTenantDataDestroyDb({
        db: stack.db,
        tenantId,
        grants: {
          unsafeRaw: { reason: "test: destroy hook of the waiting items", grants: ["unsafeRaw"] },
        },
      }),
      registry: stack.registry,
      tenantId,
    });
    expect(result.done).toBe(true);
    expect(await waiting(mine)).toHaveLength(0);
    expect(await waiting(theirs)).toHaveLength(1);
  });
});

describe("a mail that is turned down", () => {
  test("for good (blocked address): the items end with that reason and nothing waits on", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Blocked one" });
    await seedRow(
      stack.db,
      notificationAddressBlocksTable,
      {
        id: crypto.randomUUID(),
        tenantId,
        addressHash: hashUnsubscribeAddress(`${userId}@mail.test`),
        reason: "undeliverable",
        active: true,
      },
      { projectionOnly: "test blocks the address like a bounce would" },
    );
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await waiting(userId)).toHaveLength(0);
    const [row] = await attemptsOf(userId, DEADLINE);
    expect(`${row?.status}:${row?.error}`).toBe("skipped:address_blocked");
  });

  test("for now (channel paused): the items keep waiting and go out once it runs again", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Paused one" });
    transport.sent.length = 0;
    emailChannelStopped = true;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await waiting(userId)).toHaveLength(1);
    // Nothing was built for the stopped channel, so no attempt of the collected mail exists either.
    expect(await attemptsOf(userId, COLLECTED_MAIL_NOTIFICATION)).toHaveLength(0);
    const [waitingRow] = await attemptsOf(userId, DEADLINE);
    expect(`${waitingRow?.status}:${waitingRow?.error}`).toBe("queued:collected");

    emailChannelStopped = false;
    await runCollection(new Date("2026-06-10T07:45:00Z"));
    expect(mailsTo(userId)).toHaveLength(1);
    expect(await waiting(userId)).toHaveLength(0);
    const [sentRow] = await attemptsOf(userId, DEADLINE);
    expect(`${sentRow?.status}:${sentRow?.error}`).toBe("skipped:collected_into");
  });
});

describe("the link of a line", () => {
  const target = { screenId: "app:screen:cases", entityId: "7" };
  const linkFor: NotificationLinkFor = (found, args) =>
    args.tenantId === tenantId ? `https://app.test/cases/${found.entityId}` : undefined;

  test("comes from the app's option when the notification only names a target", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Case seven", target });
    transport.sent.length = 0;
    await runCollection(AFTER_NINE, tenantId, linkFor);
    expect(mailsTo(userId)[0]?.html.replaceAll("&#x3D;", "=")).toContain(
      `href="https://app.test/cases/7?notificationTenant=${tenantId}"`,
    );
  });

  test("a url of the notification wins over the option", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Own url", target, url: "https://app.test/own" });
    transport.sent.length = 0;
    await runCollection(AFTER_NINE, tenantId, linkFor);
    const html = mailsTo(userId)[0]?.html ?? "";
    expect(html).toContain('href="https://app.test/own"');
    expect(html).not.toContain("/cases/7");
  });

  test("an option that throws costs the line its link, not the mail", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Case eight", target });
    transport.sent.length = 0;
    await runCollection(AFTER_NINE, tenantId, () => {
      throw new Error("mapping broke");
    });
    const mails = mailsTo(userId);
    expect(mails).toHaveLength(1);
    expect(mails[0]?.html).toContain("Case eight");
    expect(mails[0]?.html).not.toContain("/cases/");
  });
});

describe("what the settings screens learn about the collected mail", () => {
  type CollectedMailView = {
    readonly hours: readonly number[];
    readonly nextAtByTenant?: Readonly<Record<string, string>>;
    readonly timeZoneByTenant?: Readonly<Record<string, string>>;
    readonly nextAt?: string;
    readonly timeZone?: string;
  };
  async function setTenantZone(inTenant: TenantId, zone: string): Promise<void> {
    await seedRow(
      stack.db,
      configValuesTable,
      {
        id: crypto.randomUUID(),
        tenantId: inTenant,
        key: "tenant:config:timezone",
        value: JSON.stringify(zone),
        userId: null,
      },
      { projectionOnly: "test gives the tenant its own time zone" },
    );
  }
  const clearTenantZone = (inTenant: TenantId) =>
    deleteRows(
      stack.db,
      configValuesTable,
      { tenantId: inTenant, key: "tenant:config:timezone" },
      { projectionOnly: "test removes the time zone it gave the tenant" },
    );
  // The real write also drops the cached zone of the running stack.
  const admin = createTestUser({ id: 9006, roles: ["Admin"], tenantId });
  beforeAll(async () => {
    await stack.http.writeOk(
      "config:write:set",
      { key: "tenant:config:timezone", value: "Europe/Berlin" },
      admin,
    );
  });
  const inZone = (iso: string, zone: string) => Temporal.Instant.from(iso).toZonedDateTimeISO(zone);

  test("the person's settings carry the hours, the next time and the zone of each own tenant", async () => {
    const userId = await member(undefined);
    await seedTenantMembership(stack.db, { userId, tenantId: otherTenantId, roles: ["Member"] });
    await setTenantZone(otherTenantId, "Asia/Tokyo");
    try {
      setSystemTime(AFTER_NINE);
      const result = await stack.http.queryOk<{ collectedMail: CollectedMailView }>(
        "delivery:query:notification-settings",
        {},
        createTestUser({ id: userId, tenantId }),
      );
      const view = result.collectedMail;
      expect(view.hours).toEqual([9, 15]);
      expect(view.timeZoneByTenant).toEqual({
        [tenantId]: "Europe/Berlin",
        [otherTenantId]: "Asia/Tokyo",
      });
      const berlinNext = inZone(view.nextAtByTenant?.[tenantId] ?? "", "Europe/Berlin");
      expect([berlinNext.hour, berlinNext.minute]).toEqual([15, 0]);
      const tokyoNext = inZone(view.nextAtByTenant?.[otherTenantId] ?? "", "Asia/Tokyo");
      expect([9, 15]).toContain(tokyoNext.hour);
      expect(tokyoNext.minute).toBe(0);
    } finally {
      await clearTenantZone(otherTenantId);
    }
  });

  test("the team settings carry the hours, the next time and the zone of the tenant", async () => {
    setSystemTime(AFTER_NINE);
    const result = await stack.http.queryOk<{ collectedMail: CollectedMailView }>(
      "delivery:query:team-notification-settings",
      {},
      createTestUser({ id: 9004, roles: ["TenantAdmin"], tenantId }),
    );
    const view = result.collectedMail;
    expect(view.hours).toEqual([9, 15]);
    expect(view.timeZone).toBe("Europe/Berlin");
    const next = inZone(view.nextAt ?? "", "Europe/Berlin");
    expect([next.hour, next.minute]).toEqual([15, 0]);
  });
});

describe("the log shows how the collected mail itself fared", () => {
  test("collectedInto carries the sender's feedback", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Feedback one" });
    await runCollection();
    const mailAttempt = (await attemptsOf(userId, COLLECTED_MAIL_NOTIFICATION)).at(-1);
    expect(mailAttempt).toBeDefined();
    const collectedIntoOf = async () => {
      const log = await stack.http.queryOk<{ rows: readonly Record<string, unknown>[] }>(
        "delivery:query:log",
        {},
        createTestUser({ id: 9005, roles: ["TenantAdmin"], tenantId }),
      );
      return log.rows.find((row) => row["collectedIntoAttemptId"] === mailAttempt?.id)?.[
        "collectedInto"
      ];
    };
    expect(await collectedIntoOf()).toMatchObject({ confirmed: null });
    await updateRows(
      stack.db,
      deliveryAttemptsTable,
      { confirmed: true },
      { id: mailAttempt?.id },
      { projectionOnly: "test records the sender's delivery confirmation" },
    );
    expect(await collectedIntoOf()).toMatchObject({ confirmed: true });
  });
});

describe("forgetting a person", () => {
  const hookContext = (userId: string) => ({
    db: createTenantDb({ db: stack.db, tenantId, mode: "tenant" }),
    registry: stack.registry,
    tenantId,
    userId,
  });

  test("their waiting items go, nobody else's, and the next run sends nothing to them", async () => {
    const gone = await member();
    const stays = await member();
    await queueItem(gone, { title: "Forgotten" });
    await queueItem(stays, { title: "Kept" });
    expect((await deliveryCollectedItemExportHook(hookContext(gone)))?.rows).toHaveLength(1);
    await deliveryCollectedItemDeleteHook(hookContext(gone), "delete");
    await deliveryCollectedItemDeleteHook(hookContext(gone), "delete");
    const ended = await attemptsOf(gone, DEADLINE);
    expect(ended.map((a) => [a.status, a.error])).toEqual([["skipped", "recipient_deleted"]]);
    expect(await waiting(gone)).toHaveLength(0);
    expect(await waiting(stays)).toHaveLength(1);
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(gone)).toHaveLength(0);
    expect(mailsTo(stays)).toHaveLength(1);
  });
});

const operator = createTestUser({ roles: ["SystemAdmin"], tenantId: SYSTEM_TENANT_ID });

describe("an operator hold stops the collected items too", () => {
  const holdOn = (body: Record<string, unknown>) =>
    stack.http.writeOk<{ id: string }>(
      DeliveryHandlers.holdDelivery,
      { reason: "Provider incident", heldTenantId: tenantId, ...body },
      operator,
    );
  const release = (id: string, mode: "send" | "discard") =>
    stack.http.writeOk(DeliveryHandlers.releaseHold, { id, mode }, operator);

  test.each([
    ["the notification type", { notificationType: DEADLINE }],
    ["the channel", { channel: "email" }],
  ])(
    "a hold on %s keeps the item waiting, and release with send puts it in the next mail",
    async (_name, scope) => {
      const userId = await member();
      await queueItem(userId, { title: "Held one" });
      transport.sent.length = 0;
      const { id } = await holdOn(scope);
      await runCollection();
      expect(mailsTo(userId)).toHaveLength(0);
      expect(await waiting(userId)).toHaveLength(1);
      expect(await attemptsOf(userId, COLLECTED_MAIL_NOTIFICATION)).toHaveLength(0);

      await release(id, "send");
      await runCollection(new Date("2026-06-10T07:45:00Z"));
      expect(mailsTo(userId)).toHaveLength(1);
      expect(mailsTo(userId)[0]?.html).toContain("Held one");
      expect(await waiting(userId)).toHaveLength(0);
    },
  );

  test("release with discard ends the item as held and sends nothing", async () => {
    // Another tenant: a discard hold stays in the records and would also swallow items that
    // other tests queued before its release time.
    const userId = await member("collected", otherTenantId);
    await queueItem(userId, { title: "Discarded one", inTenant: otherTenantId });
    transport.sent.length = 0;
    setSystemTime(new Date("2026-06-10T04:05:00Z"));
    const { id } = await holdOn({ heldTenantId: otherTenantId, channel: "email" });
    await release(id, "discard");
    await runCollection(new Date("2026-06-10T07:45:00Z"), otherTenantId);
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await waiting(userId)).toHaveLength(0);
    const [row] = await attemptsOf(userId, DEADLINE);
    expect(`${row?.status}:${row?.error}`).toBe("skipped:held");
  });
});

describe("one broken item does not block the person", () => {
  test("the broken one fails in the log, the good one arrives", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Broken one" });
    await updateRows(
      stack.db,
      deliveryCollectedItemsTable,
      { content: "not-a-sealed-value" },
      { recipientId: userId },
      { projectionOnly: "test spoils the sealed content of the first waiting item" },
    );
    await queueItem(userId, { title: "Good one" });
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(1);
    expect(mailsTo(userId)[0]?.html).toContain("Good one");
    expect(await waiting(userId)).toHaveLength(0);
    const rows = await attemptsOf(userId, DEADLINE);
    expect(rows.map((row) => `${row.status}:${row.error}`).sort()).toEqual([
      "failed:send_failed",
      "skipped:collected_into",
    ]);
  });
});

describe("a run that stopped halfway", () => {
  test("the second run closes the leftover against the mail that exists, without a second mail", async () => {
    const userId = await member();
    await queueItem(userId, { title: "First" });
    await queueItem(userId, { title: "Second" });
    const rows = await waiting(userId);
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(1);

    // the second item survives an abort that came after the mail was queued
    const second = rows.find((row) => String(row["content"]) !== "");
    const [mail] = await attemptsOf(userId, COLLECTED_MAIL_NOTIFICATION);
    const [keyed] = await selectMany<{ idempotencyKey: string }>(stack.db, deliveryAttemptsTable, {
      id: mail?.id,
    });
    if (second === undefined) throw new Error("no waiting item");
    await queueCollectedItem(stack.db, {
      tenantId,
      recipientId: userId,
      deliveryAttemptId: String(second["deliveryAttemptId"]),
      notificationType: DEADLINE,
      priority: "normal",
      notifyCallId: undefined,
      subjectKey: undefined,
      queuedAtEpochMs: QUEUED_AT.getTime(),
      sealedContent: String(second["content"]),
    });
    await updateRows(
      stack.db,
      deliveryCollectedItemsTable,
      { mailKey: keyed?.idempotencyKey },
      { recipientId: userId },
      { projectionOnly: "test restores the leftover row with the key of the mail that exists" },
    );
    await runCollection(new Date("2026-06-10T07:45:00Z"));
    expect(mailsTo(userId)).toHaveLength(1);
    expect(await waiting(userId)).toHaveLength(0);
  });

  describe("a key without a mail behind it", () => {
    const tieToOrphanKey = (userId: string) =>
      updateRows(
        stack.db,
        deliveryCollectedItemsTable,
        { mailKey: "collected-mail:orphan-key" },
        { recipientId: userId },
        { projectionOnly: "test leaves a key that no mail was ever queued under" },
      );

    test("read in the app meanwhile: checked again, not in the mail", async () => {
      const userId = await member();
      await queueItem(userId, { title: "Read meanwhile" });
      await tieToOrphanKey(userId);
      const [message] = await selectMany<{ id: number }>(stack.db, inAppMessagesTable, { userId });
      await stack.http.writeOk(
        InAppHandlers.markRead,
        { id: message?.id },
        createTestUser({ id: userId, tenantId }),
      );
      transport.sent.length = 0;
      await runCollection();
      expect(mailsTo(userId)).toHaveLength(0);
      expect(await waiting(userId)).toHaveLength(0);
      const [row] = await attemptsOf(userId, DEADLINE);
      expect(`${row?.status}:${row?.error}`).toBe("skipped:already_read");
    });

    test("no longer a member meanwhile: checked again, not in the mail", async () => {
      const userId = await member();
      await queueItem(userId, { title: "Left meanwhile" });
      await tieToOrphanKey(userId);
      await deleteRows(
        stack.db,
        tenantMembershipsTable,
        { userId, tenantId },
        { projectionOnly: "test removes the membership while the key had no mail" },
      );
      transport.sent.length = 0;
      await runCollection();
      expect(mailsTo(userId)).toHaveLength(0);
      const [row] = await attemptsOf(userId, DEADLINE);
      expect(`${row?.status}:${row?.error}`).toBe("skipped:not_a_member");
    });

    test("still wanted: goes out under a new key in the same run", async () => {
      const userId = await member();
      await queueItem(userId, { title: "Still wanted one" });
      await tieToOrphanKey(userId);
      transport.sent.length = 0;
      await runCollection();
      expect(mailsTo(userId)).toHaveLength(1);
      expect(await waiting(userId)).toHaveLength(0);
    });
  });

  test("an item the mail could not take yet loses its key and is judged again by the next run", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Paused again" });
    emailChannelStopped = true;
    await runCollection();
    const [row] = await waiting(userId);
    expect(row?.["mailKey"] ?? null).toBeNull();

    emailChannelStopped = false;
    setSystemTime(new Date("2026-06-10T07:40:00Z"));
    const { id } = await stack.http.writeOk<{ id: string }>(
      DeliveryHandlers.holdDelivery,
      { reason: "Provider incident", heldTenantId: tenantId, notificationType: DEADLINE },
      operator,
    );
    try {
      transport.sent.length = 0;
      await runCollection(new Date("2026-06-10T07:45:00Z"));
      expect(mailsTo(userId)).toHaveLength(0);
      expect(await waiting(userId)).toHaveLength(1);
    } finally {
      await stack.http.writeOk(DeliveryHandlers.releaseHold, { id, mode: "send" }, operator);
    }
  });
});

describe("between queueing and sending the collected mail", () => {
  async function collectOnly(): Promise<void> {
    setSystemTime(AFTER_NINE);
    queued.length = 0;
    await collectedMailJob(jobContext(), DEFAULT_COLLECTED_MAIL_HOURS);
  }
  async function sendQueued(): Promise<void> {
    for (const job of queued.filter((entry) => entry.name === DeliveryJobs.send)) {
      await deliverySendJob(job.payload, jobContext());
    }
  }
  const mailAttemptOf = async (userId: string) => {
    const [mail] = await attemptsOf(userId, COLLECTED_MAIL_NOTIFICATION);
    return `${mail?.status}:${mail?.error}`;
  };

  test("a hold meeting the queued mail ends it as held, and a release does not bring it back", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Caught by hold" });
    transport.sent.length = 0;
    await collectOnly();
    expect(await waiting(userId)).toHaveLength(1);
    const { id } = await stack.http.writeOk<{ id: string }>(
      DeliveryHandlers.holdDelivery,
      { reason: "Provider incident", heldTenantId: tenantId, channel: "email" },
      operator,
    );
    await sendQueued();
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await mailAttemptOf(userId)).toBe("skipped:held");

    await stack.http.writeOk(DeliveryHandlers.releaseHold, { id, mode: "send" }, operator);
    await runCollection(new Date("2026-06-10T07:45:00Z"));
    expect(mailsTo(userId)).toHaveLength(0);
    const [row] = await attemptsOf(userId, DEADLINE);
    expect(row?.status).toBe("skipped");
    expect(row?.collectedIntoAttemptId).not.toBeNull();
    expect(await waiting(userId)).toHaveLength(0);
  });

  test("a mail that finally failed leaves the notices for the next collected mail", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Survives the outage" });
    transport.sent.length = 0;
    await collectOnly();
    transport.failNext = { message: "smtp down" };
    for (const job of queued.filter((entry) => entry.name === DeliveryJobs.send)) {
      await expect(
        deliverySendJob(job.payload, { ...jobContext(), finalAttempt: true }),
      ).rejects.toThrow();
    }
    expect(await mailAttemptOf(userId)).toBe("failed:send_failed");
    expect(await waiting(userId)).toHaveLength(1);

    await runCollection(NEXT_COLLECTION);
    expect(mailsTo(userId)).toHaveLength(1);
    expect(mailsTo(userId)[0]?.html).toContain("Survives the outage");
    expect(await waiting(userId)).toHaveLength(0);
  });

  test("a mail whose job got lost is failed after a day and sent again", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Lost job" });
    transport.sent.length = 0;
    await collectOnly();
    await updateRows(
      stack.db,
      deliveryAttemptsTable,
      { createdAt: Temporal.Instant.from("2026-06-09T04:00:00Z") },
      { recipientId: userId, notificationType: COLLECTED_MAIL_NOTIFICATION },
      { projectionOnly: "test ages the queued mail whose job never ran" },
    );

    await runCollection(NEXT_COLLECTION);
    expect(mailsTo(userId)).toHaveLength(1);
    expect(await mailAttemptOf(userId)).toBe("failed:channel_error");
    expect(await waiting(userId)).toHaveLength(0);
  });

  test("a person who left meanwhile gets nothing", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Left before sending" });
    transport.sent.length = 0;
    await collectOnly();
    await deleteRows(
      stack.db,
      tenantMembershipsTable,
      { userId, tenantId },
      { projectionOnly: "test removes the membership between queueing and sending the mail" },
    );
    await sendQueued();
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await mailAttemptOf(userId)).toBe("skipped:not_a_member");
  });
});

describe("an old switch-off of all mail", () => {
  test("does not stop the collected mail", async () => {
    const userId = await member();
    await seedRow(
      stack.db,
      notificationPreferencesTable,
      {
        id: crypto.randomUUID(),
        tenantId,
        userId,
        notificationType: "*",
        channel: "email",
        enabled: false,
      },
      { projectionOnly: "test gives the person the old all-mail-off switch" },
    );
    await queueItem(userId, { title: "Still wanted" });
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(1);
  });
});

describe("a notification without a title of its own", () => {
  test("shows a readable name, never the technical type", async () => {
    const userId = await member();
    await queueItem(userId, { untitled: true, body: "Details here" });
    transport.sent.length = 0;
    await runCollection();
    const html = mailsTo(userId)[0]?.html ?? "";
    expect(html).toContain("Deadlines");
    expect(html).toContain("Details here");
    expect(html).not.toContain(DEADLINE);
  });
});

describe("the mail layout", () => {
  test("title in bold, arrival small, link below", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Styled", url: "https://app.test/x" });
    transport.sent.length = 0;
    await runCollection();
    const html = mailsTo(userId)[0]?.html ?? "";
    expect(html).toMatch(/<strong>\s*Styled\s*<\/strong>/);
    expect(html.indexOf("Styled")).toBeLessThan(html.indexOf("Open"));
  });
});

describe("an address that unsubscribed while the item waited", () => {
  test("the item ends as unsubscribed and no mail goes out", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Unwanted now" });
    await seedRow(
      stack.db,
      notificationAddressOptOutsTable,
      {
        id: crypto.randomUUID(),
        tenantId,
        addressHash: hashUnsubscribeAddress(`${userId}@mail.test`),
        notificationType: DEADLINE,
        channel: "email",
      },
      { projectionOnly: "test unsubscribes the address like the mail link would" },
    );
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await waiting(userId)).toHaveLength(0);
    const [row] = await attemptsOf(userId, DEADLINE);
    expect(`${row?.status}:${row?.error}`).toBe("skipped:unsubscribed");
  });
});

describe("the address in the log", () => {
  test("stays while the item waits", async () => {
    const userId = await member();
    await queueItem(userId);
    const [row] = await selectMany<{ recipientAddress: string | null }>(
      stack.db,
      deliveryAttemptsTable,
      { recipientId: userId, notificationType: DEADLINE, channel: "email" },
    );
    expect(row?.recipientAddress).not.toBeNull();
  });
});

describe("what can be collected", () => {
  const entryOf = (type: string) => {
    const entry = stack.registry.getAllNotifications().get(type)?.catalog;
    if (entry === undefined) throw new Error(`no catalog entry for ${type}`);
    return entry;
  };
  const collectedChannelsOf = (category: string) =>
    catalogCategories(stack.registry).find((info) => info.category === category)?.collectedChannels;

  test("marketing and mail-only kinds are not offered, normal notices are", () => {
    expect(collectedChannelsOf("deadlines")).toEqual(["email"]);
    expect(collectedChannelsOf("promos")).toEqual([]);
    expect(collectedChannelsOf("mailonly")).toEqual([]);
  });

  test("a choice for them is refused", async () => {
    const userId = await member(undefined);
    for (const notificationType of [PROMO, MAIL_ONLY]) {
      const refused = await stack.http.write(
        "delivery:write:set-preference",
        { notificationType, channel: "email", mode: "collected" },
        createTestUser({ id: userId, tenantId }),
      );
      expect(refused.ok).toBe(false);
    }
  });

  test("a notification of the category that never goes by mail does not block the choice", async () => {
    const userId = await withRoles(["Member"]);
    for (const mode of ["when-unread", "collected"] as const) {
      await stack.http.writeOk(
        "delivery:write:set-preference",
        { notificationType: "category:deadlines", channel: "email", mode },
        createTestUser({ id: userId, tenantId }),
      );
    }
    await queueItem(userId);
    expect(await waiting(userId)).toHaveLength(1);
  });

  test("the lifetime must span the largest gap between collection times plus two hours", () => {
    const daily = entryOf(DEADLINE); // 24 h
    expect(supportsCollected(daily, "email", [9, 15])).toBe(true);
    expect(supportsCollected(daily, "email", [9])).toBe(false);
    expect(supportsCollected({ ...daily, timeToLiveMinutes: 26 * 60 }, "email", [9])).toBe(true);
    expect(supportsCollected({ ...daily, timeToLiveMinutes: 19 * 60 }, "email", [9, 15])).toBe(
      false,
    );
  });
});

describe("a zone with a half-hour offset", () => {
  test("the mail goes out at 9:00 local time", async () => {
    const userId = await member();
    // 08:30 in Kolkata; the first collection time after it is 09:00 = 03:30Z
    await queueItem(userId, { title: "Kolkata", queuedAt: new Date("2026-06-10T03:00:00Z") });
    transport.sent.length = 0;
    setSystemTime(new Date("2026-06-10T03:30:00Z"));
    queued.length = 0;
    const base = jobContext();
    await collectedMailJob(
      {
        ...base,
        tz: createTzContext({
          tenant: "Asia/Kolkata",
          clock: { now: () => Temporal.Instant.fromEpochMilliseconds(Date.now()) },
        }),
      },
      DEFAULT_COLLECTED_MAIL_HOURS,
    );
    for (const job of queued.filter((entry) => entry.name === DeliveryJobs.send)) {
      await deliverySendJob(job.payload, jobContext());
    }
    expect(mailsTo(userId)).toHaveLength(1);
  });
});

describe("the sender of the collected mail", () => {
  test("carries the name and reply address the Verwaltung saved", async () => {
    const lead = createTestUser({ id: 9008, roles: ["TenantAdmin"], tenantId });
    await stack.http.writeOk(
      "config:write:set",
      { key: "delivery:config:sender-name", value: "Hausverwaltung Berger", scope: "tenant" },
      lead,
    );
    await stack.http.writeOk(
      "config:write:set",
      { key: "delivery:config:reply-to", value: "post@berger.example", scope: "tenant" },
      lead,
    );
    const userId = await member();
    await queueItem(userId);
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(userId)[0]).toMatchObject({
      fromName: "Hausverwaltung Berger",
      replyTo: "post@berger.example",
    });
  });
});

describe("the footer of the collected mail", () => {
  const reason = "arrive together at fixed times of the day";

  test("carries the reason and the settings link when the app names its settings address", async () => {
    const userId = await member();
    await queueItem(userId);
    transport.sent.length = 0;
    await runCollection();
    const html = mailsTo(userId)[0]?.html ?? "";
    expect(html).toContain(reason);
    expect(html).toContain("Change notification settings");
    expect(html).toContain('href="https://app.test/settings/notifications"');
  });

  test("carries only the reason without that address", async () => {
    const userId = await member();
    await queueItem(userId);
    settingsUrlForMails = undefined;
    await queueItem(userId, { title: "Second" });
    transport.sent.length = 0;
    await runCollection();
    const html = mailsTo(userId)[0]?.html ?? "";
    expect(html).toContain(reason);
    expect(html).not.toContain("Change notification settings");
  });
});

describe("a type with its own email template", () => {
  async function mailOf(type: string, title: string, body?: string): Promise<string> {
    const userId = await member();
    const target = { screenId: "contracts:screen:detail", entityId: "7" };
    await queueItem(userId, { type, title, ...(body !== undefined && { body }), target });
    transport.sent.length = 0;
    await runCollection(AFTER_NINE, tenantId, (t) => `https://app.test/${t.screenId}`);
    const html = mailsTo(userId)[0]?.html ?? "";
    expect(html.replaceAll("&#x3D;", "=")).toContain(
      `href="https://app.test/contracts:screen:detail?notificationTenant=${tenantId}"`,
    );
    expect(html).not.toContain("undefined");
    expect(html).not.toContain("Shown in the list");
    return html;
  }

  test("a line says what the mail template says, never the wording of the in-app list", async () => {
    const html = await mailOf(OWN_TEMPLATES, "Contract 7");
    expect(html).toContain("Something new, please sign in");
    expect(html).not.toContain("4,200 EUR");
  });

  test("without a title from the template the name of the kind stands, and no text", async () => {
    const html = await mailOf(NO_TITLE, "Contract 8", "Secret 99 EUR");
    expect(html).toContain("Deadlines");
    expect(html).not.toContain("Secret 99 EUR");
  });
});

describe("a substitution while the copy waits", () => {
  const leader = () => createTestUser({ id: 9100, tenantId, roles: ["TenantAdmin"] });

  async function substituteOf(): Promise<{ readonly anna: string; readonly ben: string }> {
    const anna = await member();
    const ben = await member();
    setSystemTime(QUEUED_AT);
    await stack.http.writeOk(
      DeliveryHandlers.createAbsence,
      { userId: anna, substituteUserId: ben, startsOn: "2026-06-10", endsOn: "2026-06-30" },
      leader(),
    );
    return { anna, ben };
  }

  test("ending it drops the copy that already waits, not the original", async () => {
    const { anna, ben } = await substituteOf();
    await queueItem(anna, { title: "Approve the budget" });
    expect(await waiting(ben)).toHaveLength(1);

    setSystemTime(new Date(QUEUED_AT.getTime() + 60 * 60_000));
    const [absence] = await selectMany<{ id: string }>(stack.db, deliveryAbsencesTable, {
      tenantId,
      userId: anna,
    });
    await stack.http.writeOk(DeliveryHandlers.endAbsence, { id: absence?.id }, leader());
    transport.sent.length = 0;
    await runCollection();

    expect(mailsTo(ben)).toHaveLength(0);
    expect(await waiting(ben)).toHaveLength(0);
    const [row] = await attemptsOf(ben, DEADLINE);
    expect(`${row?.status}:${row?.error}`).toBe("skipped:withdrawn");
    expect(mailsTo(anna)).toHaveLength(1);
  });

  test("a mail template without a title still tells the substitute who the copy is for", async () => {
    const { anna, ben } = await substituteOf();
    await queueItem(anna, { type: NO_TITLE });
    transport.sent.length = 0;
    await runCollection();

    const html = mailsTo(ben)[0]?.html ?? "";
    expect(html).toContain("Substitute for Collected");
    expect(html).toContain(": Deadlines");
  });
});

describe("an address change while the item waited", () => {
  test("the new address, unsubscribed for the type, keeps the item out of the mail", async () => {
    const userId = await member();
    await queueItem(userId, { title: "Old address" });
    // The mail goes to `${userId}@mail.test` (sealed), the account itself holds another address:
    // the person's current one, which is the one that is unsubscribed here.
    const current = `collected-${counter}@example.com`;
    await seedRow(
      stack.db,
      notificationAddressOptOutsTable,
      {
        id: crypto.randomUUID(),
        tenantId,
        addressHash: hashUnsubscribeAddress(current),
        notificationType: DEADLINE,
        channel: "email",
      },
      { projectionOnly: "test unsubscribes the address the person has now" },
    );
    transport.sent.length = 0;
    await runCollection();
    expect(mailsTo(userId)).toHaveLength(0);
    expect(await waiting(userId)).toHaveLength(0);
    const [row] = await attemptsOf(userId, DEADLINE);
    expect(`${row?.status}:${row?.error}`).toBe("skipped:unsubscribed");
  });
});

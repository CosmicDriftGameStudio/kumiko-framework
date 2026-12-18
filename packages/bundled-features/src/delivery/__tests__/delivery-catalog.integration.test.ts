// A notification with a catalog entry is enforced when it is sent and again right before the
// queued job sends: kind decides what overrides an opt-out, channels not in the entry are skipped,
// "off" needs a setting, and time, membership, deletion and preferences are checked a second time.

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";
import { createSystemDbView, insertOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type JobContext,
  type NotifyJobDispatcher,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import {
  createTestEnvelopeCipher,
  deleteRows,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { inAppChannel } from "../../channel-in-app/in-app-channel.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity, tenantTable } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { USER_STATUS, userEntity, userTable } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryJobs } from "../constants.ts";
import { WHEN_UNREAD_WAIT_MS } from "../effective-delivery-mode.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob } from "../jobs.ts";
import {
  deliveryAttemptsTable,
  notificationAddressOptOutsTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { ChannelResult, DeliveryService } from "../types.ts";
import { upsertPreference } from "../upsert-preference.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const tenantId: TenantId = testTenantId(731);
const cipher = createTestEnvelopeCipher();
const CHANNELS = ["inApp", "email", "push", "sms"] as const;

// Every probe channel is queued: a notify records an attempt and dispatches a delivery.send job,
// which the test runs itself, so "sent" is observable without a transport.
const sentTo: string[] = [];
const probeChannels = defineFeature("probe-channels", (r) => {
  r.requires({ features: ["delivery"] });
  for (const name of CHANNELS) {
    r.applyExtension({
      name: DELIVERY_CHANNEL_EXTENSION,
      entity: name,
      mode: "queued",
      resolve: async (userId: string) => `${userId}@${name}.test`,
      render: async () => ({ html: "<p>x</p>", subject: "x" }),
      send: async (address: string): Promise<ChannelResult> => {
        sentTo.push(address);
        return { status: "sent" };
      },
      ...(name === "inApp" && { wasRead: inAppChannel.wasRead }),
    });
  }
});

const NOTICE = "cat:notify:notice-a";
const SECURITY = "cat:notify:security-a";
const ALARM = "cat:notify:alarm-a";
const MARKETING = "cat:notify:marketing-a";
const PLAIN = "cat:notify:plain-a";
const catalogFeature = defineFeature("cat", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "notice-a",
    catalog: {
      kind: "notice",
      category: "updates",
      channels: { inApp: "on", email: "on", push: "off" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({
    name: "security-a",
    catalog: {
      kind: "security",
      category: "account",
      channels: { email: "on", inApp: "on" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({
    name: "alarm-a",
    catalog: {
      kind: "alarm",
      category: "alerts",
      channels: { email: "on" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({
    name: "marketing-a",
    requiresOptIn: true,
    catalog: {
      kind: "marketing",
      category: "promos",
      channels: { push: "off" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({ name: "plain-a" });
});

type Dispatched = { name: string; payload: Record<string, unknown> };
const dispatched: Dispatched[] = [];
const runner: NotifyJobDispatcher = {
  async dispatch(name, payload) {
    dispatched.push({ name, payload });
    return "stub-job-id";
  },
};

let stack: TestStack;
let service: DeliveryService;
const killed = new Set<string>();
let counter = 0;

const silentLog: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => silentLog,
};

function jobContext(
  deferral?: { readonly delays: number[] },
  jobTenantId: TenantId = tenantId,
): JobContext {
  return {
    canDefer: deferral !== undefined,
    defer: (delayMs: number) => {
      deferral?.delays.push(delayMs);
      return { kind: "job-deferral", delayMs } as const;
    },
    db: stack.db,
    registry: stack.registry,
    services: { extensions: {}, configEncryption: cipher },
    lifecycle: {},
    obs: { log: silentLog },
    systemDb: createSystemDbView(
      createTenantDb({
        db: stack.db,
        tenantId: jobTenantId,
        mode: "system",
        reason: "test: job context mirrors the systemScope() grant",
        grants: { unsafeRaw: { reason: "test: job context", grants: ["unsafeRaw"] } },
      }),
    ),
  } as unknown as JobContext; // @cast-boundary test-seam — fields the delivery jobs read
}

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      probeChannels,
      catalogFeature,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        jobRunner: runner as never, // @cast-boundary test-seam — the service only calls dispatch()
        addressCipher: cipher,
        isChannelKilled: async (_tenant, channel) => killed.has(channel),
      });
      service = scopedForTest(ctx.deliveryService);
      return ctx;
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafeCreateEntityTable(stack.db, tenantEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationAddressOptOutsTable,
    inAppMessagesTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  dispatched.length = 0;
  sentTo.length = 0;
  killed.clear();
});

afterEach(() => setSystemTime());

async function newMember(): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `catalog-${counter}@example.com`,
    displayName: `Catalog ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Tenant" });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  return id;
}

const system = () => createSystemUser(tenantId);

function notifyUser(type: string, userId: string, priority?: "critical") {
  return service.notify(
    type,
    { to: userId, ...(priority && { priority }), data: { title: "T", body: "B" } },
    system(),
    tenantId,
  );
}

type AttemptRow = {
  readonly channel: string;
  readonly recipientId: string | null;
  readonly status: string;
  readonly error: string | null;
  readonly recipientAddress: string | null;
};

async function attempts(type: string, userId?: string): Promise<readonly AttemptRow[]> {
  const rows = await selectMany<AttemptRow>(stack.db, deliveryAttemptsTable, {
    notificationType: type,
  });
  return rows.filter((row) => userId === undefined || row.recipientId === userId);
}

// One word per channel: "queued", or "skipped:<reason>".
async function outcome(type: string, userId: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const row of await attempts(type, userId)) {
    result[row.channel] = row.error ? `${row.status}:${row.error}` : row.status;
  }
  return result;
}

const setPreference = (
  userId: string,
  notificationType: string,
  channel: string,
  enabled: boolean,
) =>
  stack.http.write(
    "delivery:write:set-preference",
    { notificationType, channel, enabled },
    createTestUser({ id: userId, tenantId }),
  );

const setPreferenceMode = (
  userId: string,
  notificationType: string,
  channel: string,
  mode: "immediate" | "when-unread" | "never",
) =>
  stack.http.write(
    "delivery:write:set-preference",
    { notificationType, channel, mode },
    createTestUser({ id: userId, tenantId }),
  );

// No write offers this any more; rows like it exist from before the catalog.
async function storeOldOptOut(userId: string, notificationType: string, channel: string) {
  const actor = createSystemUser(tenantId);
  const stored = await upsertPreference(createTenantDb({ db: stack.db, tenantId }), actor, {
    tenantId,
    userId,
    notificationType,
    channel,
    enabled: false,
  });
  expect(stored.isSuccess).toBe(true);
}

async function runSendJobs(jobTenantId: TenantId = tenantId): Promise<void> {
  for (const job of dispatched.filter((entry) => entry.name === DeliveryJobs.send)) {
    await deliverySendJob(job.payload, jobContext(undefined, jobTenantId));
  }
}

describe("kind and priority", () => {
  test("critical does not override an opt-out of a notice", async () => {
    const userId = await newMember();
    await setPreference(userId, NOTICE, "email", false);
    await notifyUser(NOTICE, userId, "critical");
    expect(await outcome(NOTICE, userId)).toMatchObject({ email: "skipped:preference_disabled" });
  });

  test("security overrides the same opt-out, with or without critical", async () => {
    const userId = await newMember();
    await storeOldOptOut(userId, SECURITY, "email");
    await notifyUser(SECURITY, userId);
    await notifyUser(SECURITY, userId, "critical");
    const rows = await attempts(SECURITY, userId);
    expect(rows.filter((row) => row.channel === "email").map((row) => row.status)).toEqual([
      "queued",
      "queued",
    ]);
  });

  test("an alarm is not overridden by critical either", async () => {
    const userId = await newMember();
    await setPreference(userId, ALARM, "email", false);
    await notifyUser(ALARM, userId, "critical");
    expect(await outcome(ALARM, userId)).toEqual({ email: "skipped:preference_disabled" });
  });

  test("a notification without a catalog keeps the old critical override", async () => {
    const userId = await newMember();
    await setPreference(userId, PLAIN, "email", false);
    await notifyUser(PLAIN, userId, "critical");
    expect(await outcome(PLAIN, userId)).toMatchObject({ email: "queued" });
  });
});

describe("channels and defaults", () => {
  test("a channel that is not in the entry is no target, an off default needs a setting", async () => {
    const userId = await newMember();
    await notifyUser(NOTICE, userId);
    expect(await outcome(NOTICE, userId)).toEqual({
      inApp: "queued",
      email: "queued",
      push: "skipped:preference_disabled",
    });
  });

  test("a channel outside the entry that the caller names is logged as not allowed", async () => {
    const userId = await newMember();
    await service.notify(
      NOTICE,
      { to: userId, channels: ["sms"], data: { title: "T", body: "B" } },
      system(),
      tenantId,
    );
    expect(await outcome(NOTICE, userId)).toEqual({ sms: "skipped:channel_not_allowed" });
    expect(dispatched).toHaveLength(0);
  });

  test("a setting beats the off default", async () => {
    const userId = await newMember();
    await setPreference(userId, NOTICE, "push", true);
    await notifyUser(NOTICE, userId);
    expect((await outcome(NOTICE, userId))["push"]).toBe("queued");
  });

  test("a route address on a channel outside the entry is skipped without an address", async () => {
    await service.notify(
      NOTICE,
      { route: { sms: "+10000000" }, data: { title: "T", body: "B" } },
      system(),
      tenantId,
    );
    const rows = (await attempts(NOTICE)).filter((row) => row.recipientId === null);
    expect(rows.map((row) => `${row.channel}:${row.status}:${row.error}`)).toContain(
      "sms:skipped:channel_not_allowed",
    );
    expect(rows.every((row) => row.recipientAddress === null || row.channel !== "sms")).toBe(true);
    expect(dispatched).toHaveLength(0);
  });

  test("marketing needs consent for the exact name or category, not a wildcard", async () => {
    const wildcard = await newMember();
    await setPreference(wildcard, "*", "push", true);
    await notifyUser(MARKETING, wildcard);
    expect(await outcome(MARKETING, wildcard)).toEqual({ push: "skipped:preference_disabled" });

    const byName = await newMember();
    await setPreference(byName, MARKETING, "push", true);
    await notifyUser(MARKETING, byName);
    expect(await outcome(MARKETING, byName)).toEqual({ push: "queued" });

    const byCategory = await newMember();
    await setPreference(byCategory, "category:promos", "push", true);
    await notifyUser(MARKETING, byCategory);
    expect(await outcome(MARKETING, byCategory)).toEqual({ push: "queued" });
  });
});

describe("category settings", () => {
  test("a category switches a channel off and the exact name switches it back on", async () => {
    const userId = await newMember();
    await setPreference(userId, "category:updates", "email", false);
    await notifyUser(NOTICE, userId);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:preference_disabled");

    await setPreference(userId, NOTICE, "email", true);
    await notifyUser(NOTICE, userId);
    const emailRows = (await attempts(NOTICE, userId)).filter((row) => row.channel === "email");
    expect(emailRows.map((row) => row.status).sort()).toEqual(["queued", "skipped"]);
  });

  test("setPreference refuses unknown and security categories", async () => {
    const userId = await newMember();
    const unknown = await setPreference(userId, "category:nope", "email", false);
    expect(unknown.ok).toBe(false);
    const security = await setPreference(userId, "category:account", "email", false);
    expect(security.ok).toBe(false);
    const securityName = await setPreference(userId, SECURITY, "email", false);
    expect(securityName.ok).toBe(false);
  });

  test("in-app of a notice cannot be switched off and an old opt-out is ignored", async () => {
    const userId = await newMember();
    expect((await setPreference(userId, NOTICE, "inApp", false)).ok).toBe(false);
    expect((await setPreference(userId, "category:updates", "inApp", false)).ok).toBe(false);
    // The same row stored before the catalog existed:
    await storeOldOptOut(userId, NOTICE, "inApp");
    await notifyUser(NOTICE, userId);
    expect((await outcome(NOTICE, userId))["inApp"]).toBe("queued");
  });
});

describe("kill switch", () => {
  test("a killed channel stops a route send of a catalog notification", async () => {
    killed.add("email");
    await service.notify(
      ALARM,
      { route: { email: "ops@example.com" }, data: { title: "T", body: "B" } },
      system(),
      tenantId,
    );
    const rows = (await attempts(ALARM)).filter((row) => row.recipientId === null);
    expect(rows.map((row) => `${row.status}:${row.error}`)).toEqual(["skipped:channel_disabled"]);
    expect(dispatched).toHaveLength(0);
  });

  test("a killed channel also stops a route send without a catalog", async () => {
    killed.add("email");
    await service.notify(
      PLAIN,
      { route: { email: "ops@example.com" }, data: { title: "T", body: "B" } },
      system(),
      tenantId,
    );
    const rows = (await attempts(PLAIN)).filter((row) => row.recipientId === null);
    expect(rows.map((row) => `${row.status}:${row.error}`)).toEqual(["skipped:channel_disabled"]);
  });
});

describe("re-check in the send job", () => {
  async function queueNotice(userId: string): Promise<void> {
    await notifyUser(NOTICE, userId);
    expect(dispatched.filter((entry) => entry.name === DeliveryJobs.send).length).toBeGreaterThan(
      0,
    );
  }

  test("the queued payload carries queuedAt and recipientIsUser", async () => {
    const userId = await newMember();
    await queueNotice(userId);
    for (const job of dispatched) {
      expect(typeof job.payload["queuedAt"]).toBe("number");
      expect(job.payload["recipientIsUser"]).toBe(true);
    }
  });

  test("a fresh message is sent", async () => {
    const userId = await newMember();
    await queueNotice(userId);
    await runSendJobs();
    expect(sentTo.sort()).toEqual([`${userId}@email.test`, `${userId}@inApp.test`]);
  });

  test("an expired message is not sent and ends as skipped/expired without retry", async () => {
    const userId = await newMember();
    await queueNotice(userId);
    setSystemTime(new Date(Date.now() + 61 * 60_000));
    await runSendJobs();
    expect(sentTo).toEqual([]);
    expect(await outcome(NOTICE, userId)).toMatchObject({
      email: "skipped:expired",
      inApp: "skipped:expired",
    });
  });

  test("a person removed from the tenant between queueing and sending gets nothing", async () => {
    const userId = await newMember();
    await queueNotice(userId);
    await deleteRows(
      stack.db,
      tenantMembershipsTable,
      { userId, tenantId },
      {
        projectionOnly: "test removes the membership row between queueing and sending",
      },
    );
    await runSendJobs();
    expect(sentTo).toEqual([]);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:not_a_member");
  });

  test("a tenant that is disabled between queueing and sending sends nothing", async () => {
    await seedTenant(stack.db, { id: tenantId, key: "catalog", name: "Catalog" });
    const userId = await newMember();
    await queueNotice(userId);
    const setEnabled = (isEnabled: boolean) =>
      updateRows(
        stack.db,
        tenantTable,
        { isEnabled },
        { id: tenantId },
        {
          projectionOnly: "test disables the tenant between queueing and sending",
        },
      );
    await setEnabled(false);
    try {
      await runSendJobs();
    } finally {
      await setEnabled(true);
    }
    expect(sentTo).toEqual([]);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:not_a_member");
  });

  test("security is still sent after the person left the tenant", async () => {
    const userId = await newMember();
    await notifyUser(SECURITY, userId);
    await deleteRows(
      stack.db,
      tenantMembershipsTable,
      { userId, tenantId },
      {
        projectionOnly: "test removes the membership row between queueing and sending",
      },
    );
    await runSendJobs();
    expect(sentTo.sort()).toEqual([`${userId}@email.test`, `${userId}@inApp.test`]);
  });

  test("a person who opted out between queueing and sending gets nothing", async () => {
    const userId = await newMember();
    await queueNotice(userId);
    await setPreference(userId, NOTICE, "email", false);
    await runSendJobs();
    expect(sentTo).toEqual([`${userId}@inApp.test`]);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:preference_disabled");
  });

  for (const [label, type] of [
    ["security", SECURITY],
    ["notice", NOTICE],
  ] as const) {
    test(`a person deleted between queueing and sending gets nothing (${label}), without an address in the event`, async () => {
      const userId = await newMember();
      await notifyUser(type, userId);
      await updateRows(
        stack.db,
        userTable,
        { status: USER_STATUS.Deleted },
        { id: userId },
        {
          projectionOnly: "test marks the user deleted between queueing and sending",
        },
      );
      await runSendJobs();
      expect(sentTo).toEqual([]);
      // push is off by default for the notice and was never queued
      const rows = (await attempts(type, userId)).filter((row) => row.channel !== "push");
      expect(rows.map((row) => row.channel).sort()).toEqual(["email", "inApp"]);
      for (const row of rows) {
        expect(row.status).toBe("skipped");
        expect(row.error).toBe("recipient_deleted");
        expect(row.recipientAddress).toBeNull();
      }
    });
  }

  test("a person in the grace period before deletion still counts as present", async () => {
    const userId = await newMember();
    await queueNotice(userId);
    await updateRows(
      stack.db,
      userTable,
      { status: USER_STATUS.DeletionRequested },
      { id: userId },
      {
        projectionOnly: "test puts the user into the deletion grace period",
      },
    );
    await runSendJobs();
    expect(sentTo).toHaveLength(2);
  });

  test("a payload from before the re-check runs unchanged", async () => {
    const userId = await newMember();
    await queueNotice(userId);
    const old = dispatched
      .filter((entry) => entry.name === DeliveryJobs.send)
      .map(({ payload: { queuedAt: _q, recipientIsUser: _r, ...rest } }) => rest);
    setSystemTime(new Date(Date.now() + 10 * 24 * 60 * 60_000));
    await deleteRows(
      stack.db,
      tenantMembershipsTable,
      { userId, tenantId },
      {
        projectionOnly: "test removes the membership row of an old payload's recipient",
      },
    );
    for (const payload of old) await deliverySendJob(payload, jobContext());
    expect(sentTo).toHaveLength(2);
  });
});

describe("wildcard rows and category consent", () => {
  test("a switched-off (name, *) row beats an enabled (category, email) row", async () => {
    const userId = await newMember();
    await setPreference(userId, "category:updates", "email", true);
    await setPreference(userId, NOTICE, "*", false);
    await notifyUser(NOTICE, userId);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:preference_disabled");
    await runSendJobs();
    expect(sentTo.filter((address) => address.endsWith("@email.test"))).toEqual([]);
  });

  test("an exact (name, email) row still beats a switched-off (name, *) row", async () => {
    const userId = await newMember();
    await setPreference(userId, NOTICE, "*", false);
    await setPreference(userId, NOTICE, "email", true);
    await notifyUser(NOTICE, userId);
    expect((await outcome(NOTICE, userId))["email"]).toBe("queued");
  });

  test("marketing consent on the category is void while a wildcard of the name is off", async () => {
    const userId = await newMember();
    await setPreference(userId, "category:promos", "push", true);
    await setPreference(userId, MARKETING, "*", false);
    await notifyUser(MARKETING, userId);
    expect(await outcome(MARKETING, userId)).toEqual({ push: "skipped:preference_disabled" });
  });
});

describe("only when unread", () => {
  async function queueWhenUnread(): Promise<{ userId: string; emailJob: Dispatched }> {
    const userId = await newMember();
    expect((await setPreferenceMode(userId, NOTICE, "email", "when-unread")).ok).toBe(true);
    await notifyUser(NOTICE, userId);
    const emailJob = dispatched.find(
      (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
    );
    if (emailJob === undefined) throw new Error("no email job was queued");
    return { userId, emailJob };
  }

  async function markReadInApp(userId: string, notifyCallId: unknown): Promise<void> {
    await insertOne(stack.db, inAppMessagesTable, {
      tenantId,
      userId,
      notificationType: NOTICE,
      title: "T",
      body: "B",
      isRead: true,
      notifyCallId: String(notifyCallId),
    });
  }

  test("the job waits the full time before it looks at the read state", async () => {
    const { emailJob } = await queueWhenUnread();
    const delays: number[] = [];
    const result = await deliverySendJob(emailJob.payload, jobContext({ delays }));
    expect(result).toMatchObject({ kind: "job-deferral" });
    expect(delays).toHaveLength(1);
    expect(delays[0]).toBeGreaterThan(WHEN_UNREAD_WAIT_MS - 60_000);
    expect(delays[0]).toBeLessThanOrEqual(WHEN_UNREAD_WAIT_MS);
    expect(sentTo).toEqual([]);
  });

  test("after the wait an unread message is sent by mail", async () => {
    const { userId, emailJob } = await queueWhenUnread();
    setSystemTime(new Date(Date.now() + WHEN_UNREAD_WAIT_MS + 1000));
    const delays: number[] = [];
    await deliverySendJob(emailJob.payload, jobContext({ delays }));
    expect(delays).toEqual([]);
    expect(sentTo).toEqual([`${userId}@email.test`]);
  });

  test("after the wait a message that was read in the app is not sent", async () => {
    const { userId, emailJob } = await queueWhenUnread();
    await markReadInApp(userId, emailJob.payload["notifyCallId"]);
    setSystemTime(new Date(Date.now() + WHEN_UNREAD_WAIT_MS + 1000));
    await deliverySendJob(emailJob.payload, jobContext({ delays: [] }));
    expect(sentTo).toEqual([]);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:already_read");
  });

  test("reading another notification does not stop the mail", async () => {
    const { userId, emailJob } = await queueWhenUnread();
    await markReadInApp(userId, "some-other-call");
    setSystemTime(new Date(Date.now() + WHEN_UNREAD_WAIT_MS + 1000));
    await deliverySendJob(emailJob.payload, jobContext({ delays: [] }));
    expect(sentTo).toEqual([`${userId}@email.test`]);
  });

  test("a job that cannot wait decides right away instead of failing", async () => {
    const { userId, emailJob } = await queueWhenUnread();
    await markReadInApp(userId, emailJob.payload["notifyCallId"]);
    await deliverySendJob(emailJob.payload, jobContext());
    expect(sentTo).toEqual([]);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:already_read");
  });

  test("when the message is expired by then it ends as expired, not as unread", async () => {
    const { userId, emailJob } = await queueWhenUnread();
    setSystemTime(new Date(Date.now() + 61 * 60_000));
    await deliverySendJob(emailJob.payload, jobContext({ delays: [] }));
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:expired");
  });

  test("a person who switches back to immediate while the job waits gets the mail at once", async () => {
    const { userId, emailJob } = await queueWhenUnread();
    await setPreferenceMode(userId, NOTICE, "email", "immediate");
    const delays: number[] = [];
    await deliverySendJob(emailJob.payload, jobContext({ delays }));
    expect(delays).toEqual([]);
    expect(sentTo).toEqual([`${userId}@email.test`]);
  });

  test("when-unread is refused where it cannot work", async () => {
    const userId = await newMember();
    expect((await setPreferenceMode(userId, NOTICE, "push", "when-unread")).ok).toBe(false);
    expect((await setPreferenceMode(userId, ALARM, "email", "when-unread")).ok).toBe(false);
    expect(
      (
        await stack.http.write(
          "delivery:write:set-preference",
          { notificationType: NOTICE, channel: "email", enabled: true, mode: "never" },
          createTestUser({ id: userId, tenantId }),
        )
      ).ok,
    ).toBe(false);
  });

  test("old setPreference calls keep their behaviour", async () => {
    const userId = await newMember();
    await setPreference(userId, NOTICE, "email", false);
    await notifyUser(NOTICE, userId);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:preference_disabled");
  });
});

describe("delivery catalog :: platform recipients in the system tenant", () => {
  // A SystemAdmin belongs to the platform by role; a membership row elsewhere does not matter.
  async function newOperator(tag: string, memberOf: TenantId): Promise<string> {
    const { id } = await seedUser(stack.db, {
      email: `operator-${tag}@example.com`,
      displayName: `Operator ${tag}`,
      passwordHash: "x",
      emailVerified: true,
      roles: ["SystemAdmin"],
    });
    await seedTenant(stack.db, { id: memberOf, key: `t-${memberOf}`, name: "Tenant" });
    await seedTenantMembership(stack.db, { userId: id, tenantId: memberOf, roles: ["Member"] });
    return id;
  }

  const notifyIn = (tenant: TenantId, userId: string) =>
    service.notify(
      NOTICE,
      { to: userId, data: { title: "T", body: "B" } },
      createSystemUser(tenant),
      tenant,
    );

  const setStatus = (userId: string, status: string) =>
    updateRows(
      stack.db,
      userTable,
      { status },
      { id: userId },
      { projectionOnly: "test changes the account state between queueing and sending" },
    );

  test("an active SystemAdmin without a membership in the system tenant is sent the mail", async () => {
    const home = testTenantId(9731);
    await seedTenant(stack.db, { id: home, key: "ops-home", name: "Ops Home" });
    const userId = await newOperator("active", home);
    await notifyIn(SYSTEM_TENANT_ID, userId);
    await runSendJobs(SYSTEM_TENANT_ID);
    expect(sentTo).toContain(`${userId}@email.test`);
    expect((await outcome(NOTICE, userId))["email"]).toBe("sent");
  });

  test("an ordinary person without a membership in the system tenant is still skipped there", async () => {
    const userId = await newMember();
    await notifyIn(SYSTEM_TENANT_ID, userId);
    await runSendJobs(SYSTEM_TENANT_ID);
    expect(sentTo).toEqual([]);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:not_a_member");
  });

  test("a restricted SystemAdmin gets nothing in the system tenant", async () => {
    const home = testTenantId(9732);
    await seedTenant(stack.db, { id: home, key: "ops-restricted", name: "Ops Restricted" });
    const userId = await newOperator("restricted", home);
    await notifyIn(SYSTEM_TENANT_ID, userId);
    await setStatus(userId, USER_STATUS.Restricted);
    await runSendJobs(SYSTEM_TENANT_ID);
    expect(sentTo).toEqual([]);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:not_a_member");
  });

  test("a deleted SystemAdmin gets nothing in the system tenant", async () => {
    const home = testTenantId(9733);
    await seedTenant(stack.db, { id: home, key: "ops-deleted", name: "Ops Deleted" });
    const userId = await newOperator("deleted", home);
    await notifyIn(SYSTEM_TENANT_ID, userId);
    await setStatus(userId, USER_STATUS.Deleted);
    await runSendJobs(SYSTEM_TENANT_ID);
    expect(sentTo).toEqual([]);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:recipient_deleted");
  });

  test("a SystemAdmin who is no member of an ordinary tenant is still skipped there", async () => {
    const home = testTenantId(9734);
    const other = testTenantId(9735);
    await seedTenant(stack.db, { id: home, key: "ops-other-home", name: "Ops Other Home" });
    await seedTenant(stack.db, { id: other, key: "ops-other", name: "Ops Other" });
    const userId = await newOperator("elsewhere", home);
    await notifyIn(other, userId);
    await runSendJobs(other);
    expect(sentTo).toEqual([]);
    expect((await outcome(NOTICE, userId))["email"]).toBe("skipped:not_a_member");
  });
});

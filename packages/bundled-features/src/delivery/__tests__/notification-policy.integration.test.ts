// The team default for email: who may set it, which messages it can cover, how it combines with a
// person's own choice (a locked default is a floor, never a ceiling), and what the send job does with it.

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
import {
  createSystemDbView,
  createTenantDataDestroyDb,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createSystemUser,
  defineFeature,
  type JobContext,
  type NotifyJobDispatcher,
  type TenantDataHookCtx,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryJobs } from "../constants.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob } from "../jobs.ts";
import { notificationPolicyTenantDestroyHook } from "../policy-tenant-destroy.ts";
import {
  deliveryAttemptsTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { ChannelResult, DeliveryService } from "../types.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const tenantId: TenantId = testTenantId(741);
const otherTenantId: TenantId = testTenantId(742);
const cipher = createTestEnvelopeCipher();
const CHANNELS = ["inApp", "email", "push"] as const;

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
    });
  }
});

const NOTICE = "cat:notify:notice-a";
const SECURITY = "cat:notify:security-a";
const ALARM = "cat:notify:alarm-a";
const catalogFeature = defineFeature("cat", (r) => {
  r.requires({ features: ["delivery"] });
  r.notification({
    name: "notice-a",
    catalog: {
      kind: "notice",
      category: "updates",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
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
    name: "inapp-only-a",
    catalog: {
      kind: "alarm",
      category: "appalerts",
      channels: { inApp: "on" },
      timeToLiveMinutes: 60,
    },
  });
  r.notification({
    name: "marketing-a",
    requiresOptIn: true,
    unsubscribe: true,
    catalog: {
      kind: "marketing",
      category: "promos",
      channels: { email: "off" },
      timeToLiveMinutes: 60,
    },
  });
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
let counter = 0;

const silentLog: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => silentLog,
};

function jobContext(delays: number[]): JobContext {
  return {
    canDefer: true,
    defer: (delayMs: number) => {
      delays.push(delayMs);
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
        tenantId,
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
      });
      service = scopedForTest(ctx.deliveryService);
      return ctx;
    },
  });
  await unsafeCreateEntityTable(stack.db, userEntity);
  await unsafePushTables(stack.db, {
    configValuesTable,
    tenantMembershipsTable,
    notificationPreferencesTable,
    notificationPoliciesTable,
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
});

afterEach(() => setSystemTime());

async function newMember(): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `policy-${counter}@example.com`,
    displayName: `Policy ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Tenant" });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  return id;
}

const owner = createTestUser({ id: 7001, tenantId, roles: ["TenantAdmin"] });

type Mode = "immediate" | "when-unread" | "never";

const setPolicy = (
  category: string,
  mode: Mode | null,
  locked = false,
  channel = "email",
  caller = owner,
) => stack.http.write("delivery:write:set-policy", { category, channel, mode, locked }, caller);

const setOwnMode = (userId: string, notificationType: string, mode: Mode, channel = "email") =>
  stack.http.write(
    "delivery:write:set-preference",
    { notificationType, channel, mode },
    createTestUser({ id: userId, tenantId }),
  );

async function notifyUser(type: string, userId: string): Promise<void> {
  dispatched.length = 0;
  await service.notify(
    type,
    { to: userId, data: { title: "T", body: "B" } },
    createSystemUser(tenantId),
    tenantId,
  );
}

type AttemptRow = {
  readonly channel: string;
  readonly status: string;
  readonly error: string | null;
};

async function emailOutcome(type: string, userId: string): Promise<string | undefined> {
  const rows = await selectMany<AttemptRow & { recipientId: string | null }>(
    stack.db,
    deliveryAttemptsTable,
    { notificationType: type },
  );
  const row = rows.filter((r) => r.recipientId === userId && r.channel === "email").at(-1);
  if (row === undefined) return undefined;
  return row.error ? `${row.status}:${row.error}` : row.status;
}

// What the email send job does right after queueing: "waits" while it is parked for the unread
// check, otherwise the mail goes out (or is skipped) at once.
async function emailJobNow(): Promise<"waits" | "ran"> {
  const job = dispatched.find(
    (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
  );
  if (job === undefined) throw new Error("no email job was queued");
  const delays: number[] = [];
  await deliverySendJob(job.payload, jobContext(delays));
  return delays.length > 0 ? "waits" : "ran";
}

describe("who may set a team default", () => {
  test("a member is refused, an admin may", async () => {
    const member = createTestUser({ id: await newMember(), tenantId, roles: ["Member"] });
    expect((await setPolicy("updates", "when-unread", true, "email", member)).ok).toBe(false);
    expect((await setPolicy("updates", "when-unread", true)).ok).toBe(true);
  });

  test("the row names the person who set it", async () => {
    await setPolicy("updates", "immediate");
    const rows = await selectMany<{
      category: string;
      channel: string;
      mode: string;
      locked: boolean;
      setByUserId: string | null;
    }>(stack.db, notificationPoliciesTable, { tenantId, category: "updates", channel: "email" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      mode: "immediate",
      locked: false,
      setByUserId: String(owner.id),
    });
  });

  test("setting it again changes the one row instead of adding another", async () => {
    await setPolicy("updates", "immediate");
    await setPolicy("updates", "when-unread", true);
    const rows = await selectMany<{ mode: string; locked: boolean }>(
      stack.db,
      notificationPoliciesTable,
      {
        tenantId,
        category: "updates",
        channel: "email",
      },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ mode: "when-unread", locked: true });
  });
});

describe("what a team default may cover", () => {
  test.each([
    ["security", "account", "email"],
    ["marketing", "promos", "email"],
    ["an unknown category", "nope", "email"],
    ["a channel other than email", "updates", "push"],
    ["a category that only exists in the app", "appalerts", "email"],
  ])("%s is refused", async (_label, category, channel) => {
    expect((await setPolicy(category, "immediate", true, channel)).ok).toBe(false);
  });

  test("when-unread is refused for a category without an in-app message", async () => {
    expect((await setPolicy("alerts", "when-unread")).ok).toBe(false);
    expect((await setPolicy("alerts", "immediate", true)).ok).toBe(true);
    await setPolicy("alerts", null);
  });
});

describe("a team default in the send gate", () => {
  beforeEach(async () => {
    await setPolicy("updates", null);
  });

  test("a locked when-unread default reaches everyone without an own choice", async () => {
    await setPolicy("updates", "when-unread", true);
    const userId = await newMember();
    await notifyUser(NOTICE, userId);
    expect(await emailOutcome(NOTICE, userId)).toBe("queued");
    expect(await emailJobNow()).toBe("waits");
  });

  test("a person who chose immediate keeps it under a locked when-unread default", async () => {
    const userId = await newMember();
    expect((await setOwnMode(userId, NOTICE, "immediate")).ok).toBe(true);
    await setPolicy("updates", "when-unread", true);
    await notifyUser(NOTICE, userId);
    expect(await emailJobNow()).toBe("ran");
    expect(sentTo).toEqual([`${userId}@email.test`]);
  });

  test("a stored lower choice does not go below the lock, and applies again when the default is dropped", async () => {
    const userId = await newMember();
    expect((await setOwnMode(userId, NOTICE, "never")).ok).toBe(true);

    await setPolicy("updates", "when-unread", true);
    await notifyUser(NOTICE, userId);
    expect(await emailOutcome(NOTICE, userId)).toBe("queued");
    expect(await emailJobNow()).toBe("waits");

    await setPolicy("updates", null);
    await notifyUser(NOTICE, userId);
    expect(await emailOutcome(NOTICE, userId)).toBe("skipped:preference_disabled");
  });

  test("an unlocked default only replaces the catalog, the own choice wins", async () => {
    await setPolicy("updates", "when-unread", false);
    const quiet = await newMember();
    await setOwnMode(quiet, NOTICE, "never");
    await notifyUser(NOTICE, quiet);
    expect(await emailOutcome(NOTICE, quiet)).toBe("skipped:preference_disabled");

    const untouched = await newMember();
    await notifyUser(NOTICE, untouched);
    expect(await emailJobNow()).toBe("waits");
  });

  test("a default of never keeps the mail off for people without an own choice", async () => {
    await setPolicy("updates", "never", false);
    const userId = await newMember();
    await notifyUser(NOTICE, userId);
    expect(await emailOutcome(NOTICE, userId)).toBe("skipped:preference_disabled");
    await setOwnMode(userId, NOTICE, "immediate");
    await notifyUser(NOTICE, userId);
    expect(await emailOutcome(NOTICE, userId)).toBe("queued");
  });

  test("a wildcard row cannot undercut a locked default", async () => {
    await setPolicy("updates", "when-unread", true);
    const userId = await newMember();
    // Stored before the lock as far as the gate can tell: the handler would refuse it now.
    await stack.http.writeOk(
      "delivery:write:unsubscribe-user",
      { userId, notificationType: NOTICE, channel: "email" },
      createTestUser({ id: 9, tenantId, roles: ["SystemAdmin"] }),
    );
    await notifyUser(NOTICE, userId);
    expect(await emailJobNow()).toBe("waits");
  });

  test("security and alarm ignore a default that does not belong to them", async () => {
    await setPolicy("updates", "never", true);
    const userId = await newMember();
    await notifyUser(SECURITY, userId);
    expect(await emailOutcome(SECURITY, userId)).toBe("queued");
    await notifyUser(ALARM, userId);
    expect(await emailOutcome(ALARM, userId)).toBe("queued");
  });

  test("a default of another tenant does not apply", async () => {
    const stranger = createTestUser({ id: 7002, tenantId: otherTenantId, roles: ["TenantAdmin"] });
    await setPolicy("updates", "never", true, "email", stranger);
    const userId = await newMember();
    await notifyUser(NOTICE, userId);
    expect(await emailOutcome(NOTICE, userId)).toBe("queued");
  });
});

describe("own choice below and above a locked default", () => {
  beforeEach(async () => {
    await setPolicy("updates", "when-unread", true);
  });
  afterEach(async () => {
    await setPolicy("updates", null);
  });

  test("below the lock is refused with the person who set it named", async () => {
    const userId = await newMember();
    const refused = await setOwnMode(userId, NOTICE, "never");
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(await refused.json())).toContain(String(owner.id));
    expect((await setOwnMode(userId, "category:updates", "never")).ok).toBe(false);
    expect(
      (
        await stack.http.write(
          "delivery:write:set-preference",
          { notificationType: NOTICE, channel: "email", enabled: false },
          createTestUser({ id: userId, tenantId }),
        )
      ).ok,
    ).toBe(false);
  });

  test("at the lock and above it is accepted", async () => {
    const userId = await newMember();
    expect((await setOwnMode(userId, NOTICE, "when-unread")).ok).toBe(true);
    expect((await setOwnMode(userId, NOTICE, "immediate")).ok).toBe(true);
  });

  test("a lock on one category does not stop settings for another", async () => {
    const userId = await newMember();
    expect((await setOwnMode(userId, ALARM, "never")).ok).toBe(true);
  });
});

describe("tenant deletion", () => {
  test("removes the team defaults of that tenant and keeps those of another", async () => {
    await setPolicy("updates", "when-unread", true);
    const stranger = createTestUser({ id: 7003, tenantId: otherTenantId, roles: ["TenantAdmin"] });
    await setPolicy("updates", "immediate", false, "email", stranger);

    const ctx: TenantDataHookCtx = {
      db: createTenantDataDestroyDb({
        db: stack.db,
        tenantId,
        grants: {
          unsafeRaw: { reason: "test: destroy hook of the team defaults", grants: ["unsafeRaw"] },
        },
      }),
      registry: stack.registry,
      tenantId,
    };
    const result = await notificationPolicyTenantDestroyHook(ctx);
    expect(result.done).toBe(true);
    expect(await selectMany(stack.db, notificationPoliciesTable, { tenantId })).toHaveLength(0);
    expect(
      await selectMany(stack.db, notificationPoliciesTable, { tenantId: otherTenantId }),
    ).toHaveLength(1);
  });
});

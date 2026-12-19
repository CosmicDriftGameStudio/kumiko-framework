// "Mail only if unread" end to end with the real in-app channel: the app message is stored by
// notify(), the person reads it over HTTP, and the queued mail job then sends nothing; unread,
// the same job sends the mail.

import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { createSystemDbView, selectMany } from "@cosmicdrift/kumiko-framework/db";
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
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { InAppHandlers } from "../../channel-in-app/constants.ts";
import { createChannelInAppFeature } from "../../channel-in-app/feature.ts";
import { inAppMessagesTable } from "../../channel-in-app/tables.ts";
import { createConfigFeature } from "../../config/feature.ts";
import { configValuesTable } from "../../config/table.ts";
import { createTenantFeature } from "../../tenant/feature.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { seedTenant, seedTenantMembership } from "../../tenant/seeding.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { seedUser } from "../../user/seeding.ts";
import { DELIVERY_CHANNEL_EXTENSION, DeliveryJobs } from "../constants.ts";
import { WHEN_UNREAD_WAIT_MS } from "../effective-delivery-mode.ts";
import { createDeliveryFeature } from "../feature.ts";
import { deliverySendJob } from "../jobs.ts";
import {
  deliveryAttemptsTable,
  notificationAddressOptOutsTable,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../tables.ts";
import { createDeliveryTestContext } from "../testing.ts";
import type { ChannelResult, DeliveryService } from "../types.ts";
import { scopedForTest } from "./scoped-delivery-service.ts";

const tenantId: TenantId = testTenantId(771);
const cipher = createTestEnvelopeCipher();
const NOTICE = "unread-mail:notify:deadline";
const MAIL_ONLY_NOTICE = "unread-mail:notify:overview";
const SETTINGS_URL = "https://app.test/settings/notifications";

const mailsSent: string[] = [];
const footerNotesSent: unknown[] = [];
const mailProbe = defineFeature("unread-mail-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.applyExtension({
    name: DELIVERY_CHANNEL_EXTENSION,
    entity: "email",
    mode: "queued",
    resolve: async (userId: string) => `${userId}@mail.test`,
    render: async () => ({ html: "<p>x</p>", subject: "x" }),
    send: async (address: string, message): Promise<ChannelResult> => {
      mailsSent.push(address);
      footerNotesSent.push(message.data?.["mailFooterNote"]);
      return { status: "sent" };
    },
  });
});

const catalogFeature = defineFeature("unread-mail", (r) => {
  r.requires({ features: ["delivery"] });
  r.translations({
    keys: {
      "delivery.category.deadlines.label": { en: "Deadlines" },
      "delivery.category.deadlines.hint": { en: "Deadlines and approvals." },
      "delivery.category.overview.label": { en: "Daily overview" },
      "delivery.category.overview.hint": { en: "Every morning." },
    },
  });
  r.notification({
    name: "deadline",
    catalog: {
      kind: "notice",
      category: "deadlines",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
    },
  });
  r.notification({
    name: "overview-operator",
    catalog: {
      kind: "notice",
      category: "overview",
      channels: { inApp: "on", email: "on" },
      timeToLiveMinutes: 24 * 60,
      audience: "operator",
    },
  });
  r.notification({
    name: "overview",
    catalog: {
      kind: "notice",
      category: "overview",
      channels: { email: "off" },
      timeToLiveMinutes: 24 * 60,
    },
  });
});

const queuedJobs: { name: string; payload: Record<string, unknown> }[] = [];
const runner: NotifyJobDispatcher = {
  async dispatch(name, payload) {
    queuedJobs.push({ name, payload });
    return "stub-job-id";
  },
};

const silentLog: Logger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  child: () => silentLog,
};

let stack: TestStack;
let service: DeliveryService;
let counter = 0;

function jobContext(delays: number[], jobTenantId: TenantId = tenantId): JobContext {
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
      createChannelInAppFeature(),
      mailProbe,
      catalogFeature,
    ],
    extraContext: (deps) => {
      const ctx = createDeliveryTestContext(deps, {
        jobRunner: runner as never, // @cast-boundary test-seam — the service only calls dispatch()
        addressCipher: cipher,
        unsubscribeLinks: {
          secret: "unread-mail-test-secret-32-chars-min",
          baseUrl: "https://app.test",
          settingsUrl: SETTINGS_URL,
        },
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
    notificationPoliciesTable,
    notificationAddressOptOutsTable,
    inAppMessagesTable,
  });
});

afterAll(async () => {
  await stack.cleanup();
});

afterEach(() => setSystemTime());

async function memberWhoWantsMailOnlyIfUnread(): Promise<string> {
  counter += 1;
  const { id } = await seedUser(stack.db, {
    email: `unread-${counter}@example.com`,
    displayName: `Unread ${counter}`,
    passwordHash: "x",
    emailVerified: true,
  });
  await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Tenant" });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
  await stack.http.writeOk(
    "delivery:write:set-preference",
    { notificationType: NOTICE, channel: "email", mode: "when-unread" },
    createTestUser({ id, tenantId }),
  );
  return id;
}

async function notifyAndQueueMail(
  userId: string,
  inTenant: TenantId = tenantId,
  notificationType = NOTICE,
): Promise<Record<string, unknown>> {
  queuedJobs.length = 0;
  mailsSent.length = 0;
  await service.notify(
    notificationType,
    { to: userId, data: { title: "Deadline", body: "Approve by Friday" } },
    createSystemUser(inTenant),
    inTenant,
  );
  const job = queuedJobs.find(
    (entry) => entry.name === DeliveryJobs.send && entry.payload["channelName"] === "email",
  );
  if (job === undefined) throw new Error("no email job was queued");
  return job.payload;
}

async function runMailJobAfterTheWait(
  payload: Record<string, unknown>,
  inTenant: TenantId = tenantId,
): Promise<void> {
  setSystemTime(new Date(Date.now() + WHEN_UNREAD_WAIT_MS + 60_000));
  await deliverySendJob(payload, jobContext([], inTenant));
}

async function mailAttemptOf(userId: string): Promise<string | undefined> {
  const rows = await selectMany<{ status: string; error: string | null; recipientId: string }>(
    stack.db,
    deliveryAttemptsTable,
    { notificationType: NOTICE },
  );
  const row = rows.filter((r) => r.recipientId === userId).at(-1);
  return row === undefined ? undefined : `${row.status}${row.error ? `:${row.error}` : ""}`;
}

describe("mail only if unread, with the real in-app channel", () => {
  test("the app message is stored, the person reads it over HTTP, and no mail goes out", async () => {
    const userId = await memberWhoWantsMailOnlyIfUnread();
    const payload = await notifyAndQueueMail(userId);

    const stored = await selectMany<{ id: number; isRead: boolean }>(stack.db, inAppMessagesTable, {
      userId,
    });
    expect(stored).toHaveLength(1);
    expect(stored[0]?.isRead).toBe(false);
    await stack.http.writeOk(
      InAppHandlers.markRead,
      { id: stored[0]?.id },
      createTestUser({ id: userId, tenantId }),
    );

    await runMailJobAfterTheWait(payload);

    expect(mailsSent).toEqual([]);
    expect(await mailAttemptOf(userId)).toBe("skipped:already_read");
  });

  test("without reading it, the same job sends the mail", async () => {
    const userId = await memberWhoWantsMailOnlyIfUnread();
    const payload = await notifyAndQueueMail(userId);

    await runMailJobAfterTheWait(payload);

    expect(mailsSent).toEqual([`${userId}@mail.test`]);
    expect(await mailAttemptOf(userId)).toBe("sent");
  });

  test("the mail says why it comes and links the settings, also without an unsubscribe link", async () => {
    const userId = await memberWhoWantsMailOnlyIfUnread();
    const payload = await notifyAndQueueMail(userId);
    footerNotesSent.length = 0;

    await runMailJobAfterTheWait(payload);

    expect(footerNotesSent).toEqual([
      {
        reason:
          'You get this email because you did not open the notice in the app for 15 minutes. It belongs to "Deadlines".',
        settings: { label: "Change notification settings", url: SETTINGS_URL },
      },
    ]);
  });
});

describe("the footer of a fixed default names who to ask", () => {
  const GHOST_ADMIN = "00000000-0000-4000-8000-00000000dead";

  async function member(options: { readonly ownMode?: "immediate" }): Promise<string> {
    counter += 1;
    const { id } = await seedUser(stack.db, {
      email: `fixed-${counter}@example.com`,
      displayName: `Fixed ${counter}`,
      passwordHash: "x",
      emailVerified: true,
    });
    await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Tenant" });
    await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["Member"] });
    if (options.ownMode !== undefined) {
      await stack.http.writeOk(
        "delivery:write:set-preference",
        { notificationType: NOTICE, channel: "email", mode: options.ownMode },
        createTestUser({ id, tenantId }),
      );
    }
    return id;
  }

  async function fixDefault(adminId: string, mode: "immediate" | "when-unread"): Promise<void> {
    await stack.http.writeOk(
      "delivery:write:set-policy",
      { category: "deadlines", channel: "email", mode, locked: true },
      createTestUser({ id: adminId, tenantId, roles: ["TenantAdmin"] }),
    );
  }

  async function reasonOfNextMail(userId: string): Promise<unknown> {
    const payload = await notifyAndQueueMail(userId);
    footerNotesSent.length = 0;
    await runMailJobAfterTheWait(payload);
    const note = footerNotesSent[0];
    return typeof note === "object" && note !== null && "reason" in note ? note.reason : undefined;
  }

  async function thomas(): Promise<string> {
    counter += 1;
    const { id } = await seedUser(stack.db, {
      email: `admin-${counter}@example.com`,
      displayName: "Thomas Berger",
      passwordHash: "x",
      emailVerified: true,
    });
    await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Tenant" });
    await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["TenantAdmin"] });
    return id;
  }

  test("fixed to right away: names neither the person nor the workspace and says to ask someone with admin rights", async () => {
    await fixDefault(await thomas(), "immediate");
    const reason = String(await reasonOfNextMail(await member({})));
    expect(reason).toBe(
      'You get this email because your workspace set that "Deadlines" arrives by email. Ask someone with admin rights if you do not want this.',
    );
    expect(reason).not.toContain("Thomas");
  });

  test("fixed to only if unread: says the notice stayed unopened, without a name", async () => {
    await fixDefault(await thomas(), "when-unread");
    const reason = String(await reasonOfNextMail(await member({})));
    expect(reason).toBe(
      'You get this email because you did not open the notice in the app for 15 minutes. Your workspace set that "Deadlines" then arrives by email. Ask someone with admin rights if you do not want this.',
    );
    expect(reason).not.toContain("Thomas");
  });

  test("setter gone: the same words as for a setter still there", async () => {
    await fixDefault(GHOST_ADMIN, "when-unread");
    const reason = String(await reasonOfNextMail(await member({})));
    expect(reason).toContain("Ask someone with admin rights if you do not want this.");
    expect(reason).not.toContain("Thomas");
  });

  test("a person who chose right away themselves gets their own reason, not the fixed default", async () => {
    await fixDefault(await thomas(), "when-unread");
    const userId = await member({ ownMode: "immediate" });
    const reason = String(await reasonOfNextMail(userId));
    expect(reason).toBe('You get this email because you set "Deadlines" to arrive right away.');
  });

  test("a mail that has no place in the app is switched on or off, so nothing says right away", async () => {
    const userId = await member({});
    await stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType: MAIL_ONLY_NOTICE, channel: "email", mode: "immediate" },
      createTestUser({ id: userId, tenantId }),
    );
    const payload = await notifyAndQueueMail(userId, tenantId, MAIL_ONLY_NOTICE);
    footerNotesSent.length = 0;
    await runMailJobAfterTheWait(payload);
    expect(footerNotesSent).toEqual([
      expect.objectContaining({
        reason: 'You get this email because "Daily overview" is set to arrive by email.',
      }),
    ]);
  });
});

describe("the footer of a fixed default in the system tenant", () => {
  test("a SystemAdmin without a membership there gets the same sentence, without the workspace name", async () => {
    await seedTenant(stack.db, { id: SYSTEM_TENANT_ID, key: "platform", name: "Platform Ops" });
    counter += 1;
    const { id: setterId } = await seedUser(stack.db, {
      email: `platform-setter-${counter}@example.com`,
      displayName: "Petra Platform",
      passwordHash: "x",
      emailVerified: true,
    });
    await stack.http.writeOk(
      "delivery:write:set-policy",
      { category: "deadlines", channel: "email", mode: "immediate", locked: true },
      createTestUser({ id: setterId, tenantId: SYSTEM_TENANT_ID, roles: ["SystemAdmin"] }),
    );
    const { id: operatorId } = await seedUser(stack.db, {
      email: `platform-operator-${counter}@example.com`,
      displayName: "Operator",
      passwordHash: "x",
      emailVerified: true,
      roles: ["SystemAdmin"],
    });
    await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId}`, name: "Tenant" });
    await seedTenantMembership(stack.db, { userId: operatorId, tenantId, roles: ["Member"] });

    const payload = await notifyAndQueueMail(operatorId, SYSTEM_TENANT_ID);
    footerNotesSent.length = 0;
    await runMailJobAfterTheWait(payload, SYSTEM_TENANT_ID);

    const note = footerNotesSent[0];
    const reason = typeof note === "object" && note !== null && "reason" in note ? note.reason : "";
    expect(String(reason)).toContain("your workspace set that");
    expect(String(reason)).not.toContain("Platform Ops");
    expect(String(reason)).not.toContain("Petra");
  });
});

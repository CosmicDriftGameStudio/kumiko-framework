// Export and forget of the rows the bundled features keep about a person, except deliveries, the
// account and its files (own files next to this one), and without the features that own them.

import { describe, expect, test } from "bun:test";
import type { UserDataDeleteHook, UserDataExportHook } from "@cosmicdrift/kumiko-framework/engine";
import { SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import {
  seedRow,
  seedRowViaEventStore,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import { createChannelInAppFeature, inAppMessagesTable } from "../../channel-in-app/index.ts";
import { configValuesTable } from "../../config/index.ts";
import {
  createDeliveryFeature,
  notificationPoliciesTable,
  notificationPreferencesTable,
} from "../../delivery/index.ts";
import { createJobsFeature, jobRunsTable } from "../../jobs/index.ts";
import {
  apiTokenTable,
  createPersonalAccessTokensFeature,
  PatQueries,
} from "../../personal-access-tokens/index.ts";
import { userSessionTable } from "../../sessions/index.ts";
import { tenantInvitationsTable } from "../../tenant/index.ts";
import { createUserFeature } from "../../user/index.ts";
import { exportDownloadTokensTable } from "../../user-data-rights/index.ts";
import { createUserDataRightsDefaultsFeature } from "../feature.ts";
import {
  exportDownloadTokenDeleteHook,
  exportDownloadTokenExportHook,
} from "../hooks/export-download-token.userdata-hook.ts";
import * as hooks from "../index.ts";
import {
  anyInstant,
  hookContextOn,
  hooksSuite,
  newPerson,
  type Person,
  peopleAround,
  type StoredRow,
} from "./hooks-stage.ts";

const { stack, hookContext, rows, storedAccount } = hooksSuite(() => [
  createPersonalAccessTokensFeature({
    scopes: { tokens: { label: "Tokens", read: [PatQueries.mine] } },
  }),
  createDeliveryFeature(),
  createChannelInAppFeature(),
  createJobsFeature(),
]);
const NOW = Temporal.Now.instant();
const TOMORROW = NOW.add({ hours: 24 });

type EntityCase = {
  readonly entity: string;
  readonly table: Parameters<typeof rows>[0];
  /** The column with the person's id. */
  readonly owner: string;
  readonly exportHook: UserDataExportHook;
  readonly deleteHook: UserDataDeleteHook;
  readonly store: (person: Person) => Promise<unknown>;
  /** Everything the person gets to see of the stored row. */
  readonly exported: StoredRow;
};

const entityCases: readonly EntityCase[] = [
  {
    entity: "user-session",
    table: userSessionTable,
    owner: "userId",
    exportHook: hooks.userSessionExportHook,
    deleteHook: hooks.userSessionDeleteHook,
    store: ({ id: userId, tenantId }) =>
      seedRow(stack.db, userSessionTable, {
        userId,
        tenantId,
        id: crypto.randomUUID(),
        createdAt: NOW,
        expiresAt: TOMORROW,
        ip: "203.0.113.7",
        userAgent: "TestAgent/1.0",
      }),
    // Without the id: it is the session id of the token.
    exported: {
      createdAt: anyInstant,
      expiresAt: anyInstant,
      revokedAt: null,
      ip: "203.0.113.7",
      userAgent: "TestAgent/1.0",
    },
  },
  {
    entity: "api-token",
    table: apiTokenTable,
    owner: "userId",
    exportHook: hooks.apiTokenExportHook,
    deleteHook: hooks.apiTokenDeleteHook,
    store: ({ id: userId, tenantId }) =>
      seedRow(stack.db, apiTokenTable, {
        userId,
        tenantId,
        name: "My MacBook",
        prefix: "kum_ab12",
        scopes: '["read"]',
        tokenHash: `hash-${crypto.randomUUID()}`,
        createdAt: NOW,
      }),
    exported: {
      name: "My MacBook",
      prefix: "kum_ab12",
      scopes: '["read"]',
      createdAt: anyInstant,
      expiresAt: null,
      revokedAt: null,
    },
  },
  {
    entity: "in-app-message",
    table: inAppMessagesTable,
    owner: "userId",
    exportHook: hooks.inAppMessageExportHook,
    deleteHook: hooks.inAppMessageDeleteHook,
    store: ({ id: userId, tenantId }) =>
      seedRow(stack.db, inAppMessagesTable, {
        userId,
        tenantId,
        notificationType: "test:notify",
        title: "Export ready",
        body: "It is here",
      }),
    exported: {
      notificationType: "test:notify",
      title: "Export ready",
      body: "It is here",
      isRead: false,
      createdAt: anyInstant,
    },
  },
  {
    entity: "notification-preference",
    table: notificationPreferencesTable,
    owner: "userId",
    exportHook: hooks.notificationPreferenceExportHook,
    deleteHook: hooks.notificationPreferenceDeleteHook,
    store: ({ id: userId, tenantId }) =>
      seedRowViaEventStore(stack.db, notificationPreferencesTable, {
        userId,
        tenantId,
        notificationType: "test:notify",
        channel: "email",
        enabled: false,
        onlyUnread: true,
      }),
    exported: {
      notificationType: "test:notify",
      channel: "email",
      enabled: false,
      onlyUnread: true,
      collected: false,
      followsDefault: false,
    },
  },
  {
    entity: "config-value",
    table: configValuesTable,
    owner: "userId",
    exportHook: hooks.configValueExportHook,
    deleteHook: hooks.configValueDeleteHook,
    store: ({ id: userId, tenantId }) =>
      seedRowViaEventStore(stack.db, configValuesTable, {
        userId,
        tenantId,
        key: "ui.theme",
        value: '"dark"',
      }),
    exported: { key: "ui.theme", value: '"dark"' },
  },
  {
    entity: "export-download-token",
    table: exportDownloadTokensTable,
    owner: "ownerUserId",
    exportHook: exportDownloadTokenExportHook,
    deleteHook: exportDownloadTokenDeleteHook,
    store: ({ id: ownerUserId, tenantId }) =>
      seedRowViaEventStore(stack.db, exportDownloadTokensTable, {
        ownerUserId,
        tenantId,
        jobId: `job-${crypto.randomUUID()}`,
        tokenHash: `hash-${crypto.randomUUID()}`,
        issuedAt: NOW,
        expiresAt: TOMORROW,
      }),
    exported: {
      issuedAt: expect.anything(),
      expiresAt: expect.anything(),
      lastUsedAt: null,
      useCount: null,
      lastUsedFromIp: null,
      lastUsedUserAgent: null,
    },
  },
];

test.each(entityCases)(
  "$entity: only the person's own row of this tenant is exported and forgotten",
  async ({ entity, table, owner, exportHook, deleteHook, store, exported }) => {
    const { person, colleague, elsewhere } = peopleAround();
    for (const someone of [person, colleague, elsewhere]) await store(someone);
    expect(await exportHook(hookContext(person))).toEqual({ entity, rows: [exported] });

    await deleteHook(hookContext(person), "delete");

    expect(await exportHook(hookContext(person))).toBeNull();
    const { tenantId } = elsewhere;
    expect(await rows(table, { [owner]: person.id })).toMatchObject([{ tenantId }]);
    expect(await rows(table, { [owner]: colleague.id })).toHaveLength(1);
  },
);

test("a config value of the whole tenant is neither exported nor forgotten", async () => {
  const { id: userId, tenantId } = newPerson();
  const value = { tenantId, value: '"dark"' };
  await seedRowViaEventStore(stack.db, configValuesTable, { ...value, key: "ui.theme", userId });
  await seedRowViaEventStore(stack.db, configValuesTable, { ...value, key: "brand", userId: null });
  const context = hookContext({ id: userId, tenantId });

  expect((await hooks.configValueExportHook(context))?.rows).toMatchObject([{ key: "ui.theme" }]);
  await hooks.configValueDeleteHook(context, "delete");
  expect(await rows(configValuesTable, { tenantId })).toMatchObject([{ key: "brand" }]);
});

test("a team default stays when the person who set it is forgotten, without their id", async () => {
  const { person, colleague } = peopleAround();
  const policy = { channel: "email", mode: "when-unread", locked: true };
  const store = (category: string, { id: setByUserId, tenantId }: Person) =>
    seedRowViaEventStore(stack.db, notificationPoliciesTable, {
      ...policy,
      category,
      setByUserId,
      tenantId,
    });
  await store("own", person);
  await store("other", colleague);
  const exported = () => hooks.notificationPolicyExportHook(hookContext(person));
  expect(await exported()).toEqual({
    entity: "notification-policy",
    rows: [{ ...policy, category: "own" }],
  });

  await hooks.notificationPolicyDeleteHook(hookContext(person), "delete");

  expect(await exported()).toBeNull();
  const { tenantId } = person;
  expect(await rows(notificationPoliciesTable, { tenantId, category: "own" })).toMatchObject([
    { ...policy, setByUserId: null },
  ]);
  expect(await rows(notificationPoliciesTable, { tenantId, category: "other" })).toMatchObject([
    { setByUserId: colleague.id },
  ]);
});

test("job runs are exported by who triggered them, though the system tenant has them", async () => {
  const { person, colleague } = peopleAround();
  const run = { tenantId: SYSTEM_TENANT_ID, jobName: "app:job:export", status: "completed" };
  for (const triggeredById of [person.id, colleague.id, null]) {
    await seedRow(stack.db, jobRunsTable, {
      ...run,
      id: crypto.randomUUID(),
      bullJobId: crypto.randomUUID(),
      payload: `{"scope":"${triggeredById}"}`,
      startedAt: NOW,
      triggeredById,
    });
  }

  expect(await hooks.jobRunExportHook(hookContext(person))).toMatchObject({
    entity: "job-run",
    rows: [{ jobName: "app:job:export", payload: `{"scope":"${person.id}"}` }],
  });
  expect((await hooks.jobRunExportHook(hookContext(colleague)))?.rows).toHaveLength(1);
  expect(await hooks.jobRunExportHook(hookContext(newPerson()))).toBeNull();
});

describe("invitations", () => {
  async function invited(email: string, tenantId: string, invitedBy = "admin-1") {
    const id = crypto.randomUUID();
    const expiresAt = NOW.add({ hours: 7 * 24 });
    const invitation = { id, tenantId, email, role: "Member", status: "pending" };
    await seedRowViaEventStore(stack.db, tenantInvitationsTable, {
      ...invitation,
      invitedBy,
      expiresAt,
    });
    return () => rows(tenantInvitationsTable, { id });
  }

  test("are exported by the address of the account", async () => {
    const person = newPerson();
    const email = await storedAccount(person);
    await invited(email, person.tenantId);
    await invited("someone-else@example.com", person.tenantId);
    expect(await hooks.tenantInvitationExportHook(hookContext(person))).toEqual({
      entity: "tenant-invitation",
      rows: [{ email, role: "Member", status: "pending", expiresAt: anyInstant }],
    });
  });

  test("of the invited person are forgotten", async () => {
    const person = newPerson();
    const invitation = await invited(await storedAccount(person), person.tenantId);
    await hooks.tenantInvitationDeleteHook(hookContext(person), "delete");
    expect(await invitation()).toEqual([]);
  });

  // One address for all would collide in the unique index.
  test("get an address of their own when anonymized", async () => {
    const person = newPerson();
    const invitation = await invited(await storedAccount(person), person.tenantId);
    const [before] = await invitation();
    await hooks.tenantInvitationDeleteHook(hookContext(person), "anonymize");
    const email = `forgotten-${before?.["id"]}@anonymized.invalid`;
    expect(await invitation()).toMatchObject([{ email }]);
  });

  test("are found by the address from before the account was anonymized", async () => {
    const person = newPerson();
    const invitation = await invited("vanished@example.com", person.tenantId);
    const userEmailBeforeDelete = "Vanished@Example.com";
    const context = { ...hookContext(person), userEmailBeforeDelete };
    await hooks.tenantInvitationDeleteHook(context, "delete");
    expect(await invitation()).toEqual([]);
  });

  test("stay with the invited when the inviter is forgotten, who is no longer named", async () => {
    const inviter = newPerson();
    const email = "someone-else@example.com";
    const invitation = await invited(email, inviter.tenantId, inviter.id);
    await hooks.tenantInvitationDeleteHook(hookContext(inviter), "delete");
    expect(await invitation()).toMatchObject([{ email, invitedBy: "anonymized" }]);
  });
});

describe("without the feature that owns the rows", () => {
  // Its tables do not exist here, and the export runner catches nothing a hook throws. Sessions are
  // missing below because the data rights themselves need them.
  const minimal = setupTestStackForSuite(() => ({
    features: [
      createUserFeature(),
      createFilesFeature(),
      ...userDataRightsFeatures(),
      createUserDataRightsDefaultsFeature(),
    ],
  }));

  test.each([
    ["api-token", hooks.apiTokenExportHook, hooks.apiTokenDeleteHook],
    ["in-app-message", hooks.inAppMessageExportHook, hooks.inAppMessageDeleteHook],
    ["tenant-invitation", hooks.tenantInvitationExportHook, hooks.tenantInvitationDeleteHook],
    [
      "notification-preference",
      hooks.notificationPreferenceExportHook,
      hooks.notificationPreferenceDeleteHook,
    ],
    ["notification-policy", hooks.notificationPolicyExportHook, hooks.notificationPolicyDeleteHook],
    ["config-value", hooks.configValueExportHook, hooks.configValueDeleteHook],
    ["delivery-attempt", hooks.deliveryAttemptExportHook, hooks.deliveryAttemptDeleteHook],
    ["job-run", hooks.jobRunExportHook, hooks.jobRunDeleteHook],
  ])("%s exports nothing and forgets nothing", async (_entity, exportHook, deleteHook) => {
    const context = hookContextOn(minimal, newPerson());
    expect(await exportHook(context)).toBeNull();
    await expect(deleteHook(context, "delete")).resolves.toBeUndefined();
  });
});

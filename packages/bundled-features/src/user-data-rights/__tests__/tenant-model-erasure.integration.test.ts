// Rows of a tenant that name no user may only go with the user if the tenant is that user's alone.
import { describe, expect, test } from "bun:test";
import {
  buildEntityTable,
  createEventStoreExecutor,
  entityEventName,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createSystemUser,
  createTextField,
  defineFeature,
  EXT_USER_DATA,
  SYSTEM_USER_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { append } from "@cosmicdrift/kumiko-framework/event-store";
import { createTenantDb } from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { seedRowViaEventStore, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { buildEnvConfigOverrides } from "../../config/app-overrides.ts";
import { createConfigResolver } from "../../config/index.ts";
import { collectErasureFailure, throwIfErasureFailed } from "../../shared/index.ts";
import { tenantMembershipEntity, tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { resolveAppTenantModel } from "../lib/resolve-tenant-model.ts";
import { TENANT_MODEL_CONFIG_KEY } from "../web/constants.ts";
import { dataRightsSuite, newTenantId } from "./data-rights-stage.ts";

const loanEntity = createEntity({
  name: "loan",
  table: "read_tenant_model_loans",
  fields: {
    name: createTextField({ required: true, personal: false, reason: "technical_reference" }),
  },
});
const loanTable = buildEntityTable(loanEntity);
const loans = createEventStoreExecutor(loanTable, loanEntity, { entityName: "loan" });
const memberships = createEventStoreExecutor(tenantMembershipsTable, tenantMembershipEntity, {
  entityName: "tenant-membership",
});

const loanFeature = defineFeature("tenant-model-loans", (r) => {
  r.entity(loanEntity);
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: "loan",
    export: async () => null,
    delete: async ({ db, tenantId, tenantModel }) => {
      if (tenantModel !== "single-user") return;
      const failures: string[] = [];
      for (const { id } of await db.selectMany<{ id: string }>(loanTable, { tenantId })) {
        const outcome = await loans.forget({ id }, createSystemUser(tenantId), db);
        collectErasureFailure(outcome, "loan", id, failures);
      }
      throwIfErasureFailed(failures);
    },
  });
});

const suite = dataRightsSuite({ features: [loanFeature] });
const { stack, dueMember, statusOf, runForget, runForgetJob } = suite;
const SINGLE_USER = new Map([[TENANT_MODEL_CONFIG_KEY, "single-user"]]);
const CREATED = entityEventName("tenant-membership", "created");

const rowsOf = (tenantId: TenantId) =>
  createTenantDb({
    db: stack.db,
    tenantId,
    mode: "system",
    reason: "test inspects rows of the erased tenant from outside its scope",
  });
async function dueMemberWithLoan() {
  const alice = await dueMember({ tenants: [] });
  const { tenantId } = alice;
  await loans.create({ name: "loan" }, createSystemUser(tenantId), rowsOf(tenantId));
  return { alice, tenantId };
}
const loansLeft = async (tenantId: TenantId) =>
  (await selectMany(stack.db, loanTable, { tenantId })).length;

describe("the tenant model of the app", () => {
  test.each([
    ["the app's own setting", () => SINGLE_USER, "single-user"],
    ["the default", () => new Map<string, string>(), "multi-user"],
    [
      "the environment",
      () => buildEnvConfigOverrides(stack.registry, { TENANT_MODEL: "single-user" }),
      "single-user",
    ],
  ] as const)("comes from %s", async (_case, appOverrides, expected) => {
    const model = await resolveAppTenantModel({
      registry: stack.registry,
      configResolver: createConfigResolver({ appOverrides: appOverrides() }),
      db: stack.db,
      userId: SYSTEM_USER_ID,
    });
    expect(model).toBe(expected);
  });
});

const join = (tenantId: TenantId, userId: string) =>
  seedTenantMembership(stack.db, { userId, tenantId, roles: ["Member"] });
/** Its event names no tenant, so the history does not count it: the live count has to do alone. */
const joinWithoutHistory = (tenantId: TenantId, userId: string) =>
  seedRowViaEventStore(stack.db, tenantMembershipsTable, { userId, tenantId, roles: ["Member"] });
async function leave(tenantId: TenantId, id: string) {
  const left = await memberships.delete({ id }, createSystemUser(tenantId), rowsOf(tenantId));
  if (!left.isSuccess) throw new Error(`member not removed: ${left.error.code}`);
}
const recordJoin = (streamTenant: TenantId, payload: Record<string, unknown>) =>
  append(stack.db, {
    tenantId: streamTenant,
    aggregateId: crypto.randomUUID(),
    aggregateType: "tenant-membership",
    expectedVersion: 0,
    type: CREATED,
    payload,
    metadata: { userId: "system" },
  });

type Join = (tenantId: TenantId, userId: string) => Promise<unknown>;
const alone: Join = joinWithoutHistory;
const withColleague: Join = async (tenantId, userId) => {
  await joinWithoutHistory(tenantId, userId);
  await joinWithoutHistory(tenantId, crypto.randomUUID());
};
const colleagueLeft: Join = async (tenantId, userId) => {
  await join(tenantId, userId);
  await leave(tenantId, (await join(tenantId, crypto.randomUUID())).id);
};
// Adding a member from another tenant can store the event under the admin's tenant.
const colleagueOfAdminLeft: Join = async (tenantId, userId) => {
  await join(tenantId, userId);
  await recordJoin(newTenantId(), { tenantId, userId: crypto.randomUUID() });
};
const rejoined: Join = async (tenantId, userId) => {
  await leave(tenantId, (await join(tenantId, userId)).id);
  await join(tenantId, userId);
};
// Such an event may name a second member.
const withUnreadableEvent: Join = async (tenantId, userId) => {
  await join(tenantId, userId);
  await recordJoin(tenantId, { tenantId });
};

// `live` and `joined` prove the premise: with one live member only the history can tell.
test.each([
  ["single-user", "alone", alone, { live: 1, joined: 0, loans: 0 }],
  ["single-user", "with a colleague", withColleague, { live: 2, joined: 0, loans: 1 }],
  ["multi-user", "alone", alone, { live: 1, joined: 0, loans: 1 }],
  ["single-user", "colleague left", colleagueLeft, { live: 1, joined: 2, loans: 1 }],
  ["single-user", "left, other stream", colleagueOfAdminLeft, { live: 1, joined: 2, loans: 1 }],
  ["single-user", "left and rejoined", rejoined, { live: 1, joined: 2, loans: 0 }],
  ["single-user", "unreadable event", withUnreadableEvent, { live: 1, joined: 2, loans: 1 }],
] as const)("%s, %s", async (tenantModel, _case, joinTenant, expected) => {
  const { alice, tenantId } = await dueMemberWithLoan();
  await joinTenant(tenantId, alice.id);
  const live = (await selectMany(stack.db, tenantMembershipsTable, { tenantId })).length;
  const events = await storedEvents(stack.db, { type: CREATED });
  const joined = events.filter(({ payload }) => payload["tenantId"] === tenantId).length;

  const { errors, processedUserIds } = await runForget({ tenantModel });
  expect({ errors, processedUserIds }).toEqual({ errors: [], processedUserIds: [alice.id] });
  expect({ live, joined, loans: await loansLeft(tenantId) }).toEqual(expected);
});

test("the registered job asks the app's setting itself", async () => {
  const { alice, tenantId } = await dueMemberWithLoan();
  await alone(tenantId, alice.id);
  expect(await loansLeft(tenantId)).toBe(1);
  await runForgetJob(createConfigResolver({ appOverrides: SINGLE_USER }));
  expect(await loansLeft(tenantId)).toBe(0);
  expect(await statusOf(alice)).toBe("deleted");
});

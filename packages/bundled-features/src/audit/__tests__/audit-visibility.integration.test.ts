import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createEntity,
  createTextField,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  APP_INSTANCE_STREAM_TYPE,
  APP_STARTED_EVENT_TYPE,
  append,
  eventsTable,
} from "@cosmicdrift/kumiko-framework/event-store";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import {
  colleagueOf,
  emptyStackBeforeEachTest,
  outcomeOf,
  rolesOf,
  setupTestStackForSuite,
  subjectKeysForEachTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { SYSTEM_TENANT_ID, SYSTEM_USER_ID } from "@cosmicdrift/kumiko-types/identifiers";
import { identityFeatures } from "../../__tests__/feature-bundles.ts";
import { REDACTED_PII_PLACEHOLDER } from "../../shared/index.ts";
import { createAuditFeature } from "../feature.ts";
import { AUDIT_FEATURE, AUDIT_LOG_SCREEN_ID, AuditQueries, AuditScopes } from "../web/constants.ts";
import { auditSuite } from "./audit-stage.ts";

const text = () => createTextField({ personal: false, reason: "technical_reference" });
// Whose rows are visible is decided by a query's roles, or by the row they hang off.
const payrollFeature = defineFeature("payroll", (r) => {
  const write = { access: { roles: ["TenantAdmin"] } };
  const payslip = createEntity({ name: "payslip", fields: { amount: text() } });
  r.crud(payslip, { write, read: { access: { roles: ["HR"] } } });
  const remark = createEntity({
    name: "remark",
    fields: { amount: text(), hostType: text(), hostId: text() },
    parentRef: { entityTypeField: "hostType", entityIdField: "hostId", allowedTypes: ["payslip"] },
  });
  r.crud(remark, { write, read: { access: { roles: ["HR", "TenantAdmin"] } } });
});

const { stack, as } = auditSuite({ features: [payrollFeature] });

type EventDetails = {
  tenantId: string;
  aggregateId: string;
  type: string;
  payload: Record<string, unknown> | null;
} | null;

async function eventIdOf(aggregateId: string): Promise<string> {
  const [event] = await selectMany<{ id: bigint }>(stack.db, eventsTable, { aggregateId });
  if (!event) throw new Error(`no event of ${aggregateId}`);
  return String(event.id);
}

async function appendToSystemTenant(aggregateType: string): Promise<string> {
  const aggregateId = generateId();
  await append(stack.db, {
    aggregateId,
    aggregateType,
    tenantId: SYSTEM_TENANT_ID,
    expectedVersion: 0,
    type: APP_STARTED_EVENT_TYPE,
    payload: { version: "1.0.0", instanceId: "test", startedAt: "2026-01-01T00:00:00Z" },
    metadata: { userId: SYSTEM_USER_ID },
  });
  return aggregateId;
}

describe("who may read the audit log", () => {
  const notSystemAdmin = "403 tenant_override_requires_system_admin";
  const system = { scope: AuditScopes.system };
  test.each([
    [AuditQueries.list, "TenantAdmin", {}, "200"],
    [AuditQueries.list, "Admin", {}, "200"],
    [AuditQueries.list, "SystemAdmin", {}, "200"],
    [AuditQueries.list, "User", {}, "403 access_denied"],
    [AuditQueries.export, "User", {}, "403 access_denied"],
    [AuditQueries.accessLog, "User", {}, "403 access_denied"],
    [AuditQueries.list, "TenantAdmin", system, notSystemAdmin],
    [AuditQueries.details, "TenantAdmin", system, notSystemAdmin],
    [AuditQueries.listAllTenants, "TenantAdmin", {}, "403 access_denied"],
    [AuditQueries.listAllTenants, "Admin", {}, "403 access_denied"],
    [AuditQueries.detailsAllTenants, "Admin", {}, "403 access_denied"],
  ])("%s as %s %o: %s", async (query, role, payload, expected) => {
    const isDetails = query === AuditQueries.details || query === AuditQueries.detailsAllTenants;
    const id = isDetails && (await eventIdOf(await appendToSystemTenant(APP_INSTANCE_STREAM_TYPE)));
    const reader = as(userOfNewTenant([role]));
    expect(await reader.outcome(query, { ...payload, ...(id && { id }) })).toBe(expected);
  });

  test("the list handler and its screen ask for the same roles", () => {
    const roles = [...access.admin];
    expect(rolesOf(stack.registry.getQueryHandler(AuditQueries.list)?.access)).toEqual(roles);
    const screen = createAuditFeature().screens[AUDIT_LOG_SCREEN_ID];
    expect(screen).toMatchObject({ access: { roles } });
  });
});

describe("the payload follows the read rules of the entity", () => {
  function hrAndTenantAdmin() {
    const hr = as(userOfNewTenant(["TenantAdmin", "HR"]));
    return { hr, tenantAdmin: as(colleagueOf(hr.user)) };
  }

  test("an entity the reader may not see leaves no payload in list and details", async () => {
    const { hr, tenantAdmin } = hrAndTenantAdmin();
    const { id: aggregateId } = await hr.write("dossier:create", { name: "Confidential" });

    const withheld = { type: "dossier.created", payload: null };
    expect((await tenantAdmin.list({ aggregateId })).rows).toMatchObject([withheld]);
    const id = await eventIdOf(aggregateId);
    const details = await tenantAdmin.read<EventDetails>(AuditQueries.details, { id });
    expect(details).toMatchObject(withheld);

    const visible = { type: "dossier.created", payload: { name: "Confidential" } };
    expect((await hr.list({ aggregateId })).rows).toMatchObject([visible]);
  });

  const createIn = async (entity: string, fields: object, { user }: ReturnType<typeof as>) =>
    (await stack.http.writeOk<{ id: string }>(`payroll:write:${entity}:create`, fields, user)).id;

  test("a payload no query would show the reader is withheld", async () => {
    const { hr, tenantAdmin } = hrAndTenantAdmin();
    const aggregateId = await createIn("payslip", { amount: "5000" }, hr);

    expect((await tenantAdmin.list({ aggregateId })).rows).toMatchObject([{ payload: null }]);
    expect((await hr.list({ aggregateId })).rows).toMatchObject([{ payload: { amount: "5000" } }]);
  });

  // A stored event cannot be checked against the host row of today.
  test("the payload of a row that is readable through another row is withheld", async () => {
    const { hr } = hrAndTenantAdmin();
    const hostId = await createIn("payslip", { amount: "5000" }, hr);
    const remark = { amount: "too low", hostType: "payslip", hostId };
    const aggregateId = await createIn("remark", remark, hr);

    expect((await hr.list({ aggregateId })).rows).toMatchObject([
      { type: "remark.created", payload: null },
    ]);
  });

  // Which fields such a payload repeats is not known, so nothing can be stripped from it.
  test("an app's own event shows its payload only for an entity without restricted fields", async () => {
    const { user, list } = as();
    const payloadOfEventOn = async (aggregateType: string) => {
      const aggregateId = generateId();
      await append(stack.db, {
        aggregateId,
        aggregateType,
        tenantId: user.tenantId,
        expectedVersion: 0,
        type: "office:event:raise-agreed",
        payload: { agreed: "100000" },
        metadata: { userId: user.id },
      });
      return (await list({ aggregateId })).rows.map(({ payload }) => payload);
    };
    expect(await payloadOfEventOn("memo")).toEqual([null]);
    expect(await payloadOfEventOn("widget")).toEqual([{ agreed: "100000" }]);
  });

  test("restricted fields and sub-fields are missing in snapshot, changes and previous", async () => {
    const { hr, tenantAdmin } = hrAndTenantAdmin();
    const restricted = {
      salary: "100000",
      bonus: { amount: "5000" },
      reviews: [{ note: "good" }],
    };
    const memo = { name: "Memo", pin: "1234", ...restricted };
    const { id } = await hr.write("memo:create", memo);
    await hr.write("memo:update", { id, version: 1, changes: { salary: "120000" } });
    await hr.write("memo:review", { id, salary: "130000" });

    const payloadsFor = async (reader: typeof hr) =>
      (await reader.list({ aggregateId: id })).rows.map(({ type, payload }) => [type, payload]);
    expect(await payloadsFor(tenantAdmin)).toEqual([
      ["memo.reviewed", { changes: {}, previous: {} }],
      ["memo.updated", { changes: {}, previous: {} }],
      ["memo.created", { name: "Memo" }],
    ]);
    expect(await payloadsFor(hr)).toEqual([
      ["memo.reviewed", { changes: { salary: "130000" }, previous: { salary: "120000" } }],
      ["memo.updated", { changes: { salary: "120000" }, previous: { salary: "100000" } }],
      ["memo.created", { name: "Memo", ...restricted }],
    ]);
  });
});

describe("under an active subject KMS", () => {
  subjectKeysForEachTest();

  test("list and details show a placeholder, neither ciphertext nor plaintext", async () => {
    const admin = as();
    const secret = "very-secret-note";
    await admin.write("member:create", { ownerRef: "owner-1", note: secret });

    const { rows } = await admin.list();
    const id = rows[0]?.id;
    const details = await admin.read<EventDetails>(AuditQueries.details, { id });

    const redacted = {
      type: "member.created",
      payload: { ownerRef: "owner-1", note: REDACTED_PII_PLACEHOLDER },
    };
    expect(rows).toMatchObject([redacted]);
    expect(details).toMatchObject(redacted);
    const answered = JSON.stringify([rows, details]);
    expect(answered).not.toContain("kumiko-pii:");
    expect(answered).not.toContain(secret);
  });
});

describe("events of the system tenant and of all tenants", () => {
  emptyStackBeforeEachTest(stack);
  const systemAdmin = as(userOfNewTenant(["SystemAdmin"]));
  const system = { scope: AuditScopes.system };

  /** One widget in each of two tenants plus two streams of the system tenant. */
  async function seedStreams() {
    const [one, two] = [as(userOfNewTenant(["Admin"])), as(userOfNewTenant(["Admin"]))];
    return {
      one,
      two,
      widgetOne: await one.createWidget(),
      widgetTwo: await two.createWidget(),
      appInstance: await appendToSystemTenant(APP_INSTANCE_STREAM_TYPE),
      otherSystemStream: await appendToSystemTenant("session-revocation"),
    };
  }

  test("scope system lists and reads the app instance, no other system stream", async () => {
    const { appInstance, otherSystemStream } = await seedStreams();

    const { rows } = await systemAdmin.list(system);
    expect(rows.map((r) => [r.type, r.aggregateId])).toEqual([
      [APP_STARTED_EVENT_TYPE, appInstance],
    ]);
    const asked = await systemAdmin.list({ ...system, aggregateType: "session-revocation" });
    expect(asked.rows.map((r) => r.aggregateId)).not.toContain(otherSystemStream);

    const detailsOf = async (aggregateId: string) =>
      systemAdmin.read<EventDetails>(AuditQueries.details, {
        ...system,
        id: await eventIdOf(aggregateId),
      });
    expect(await detailsOf(appInstance)).toMatchObject({
      type: APP_STARTED_EVENT_TYPE,
      aggregateId: appInstance,
    });
    expect(await detailsOf(otherSystemStream)).toBeNull();
  });

  test.each(["SystemAdmin", "Admin"])(
    "%s without a scope sees the own tenant only",
    async (role) => {
      const reader = as(userOfNewTenant([role]));
      const { appInstance } = await seedStreams();
      const own = await reader.createWidget();

      expect((await reader.list()).rows.map((r) => r.aggregateId)).toEqual([own]);
      const id = await eventIdOf(appInstance);
      expect(await reader.read<EventDetails>(AuditQueries.details, { id })).toBeNull();
    },
  );

  test("all-tenants lists every tenant but never the system tenant", async () => {
    const { one, two, widgetOne, widgetTwo } = await seedStreams();
    const listed = async (...tenantIds: readonly string[]) => {
      const filters = [{ field: "tenantId", op: "in", value: tenantIds }];
      const { rows } = await systemAdmin.listAllTenants(tenantIds.length > 0 ? { filters } : {});
      return rows.map((r) => [r.aggregateId, r.tenantId]);
    };
    const rowOfTwo = [widgetTwo, two.user.tenantId];

    expect(await listed()).toEqual([rowOfTwo, [widgetOne, one.user.tenantId]]);
    expect(await listed(two.user.tenantId)).toEqual([rowOfTwo]);
    expect(await listed(SYSTEM_TENANT_ID)).toEqual([]);
  });

  test("all-tenants details read other tenants but not the system tenant", async () => {
    const { two, widgetTwo, appInstance } = await seedStreams();
    const detailsOf = async (aggregateId: string) =>
      systemAdmin.read<EventDetails>(AuditQueries.detailsAllTenants, {
        id: await eventIdOf(aggregateId),
      });

    expect(await detailsOf(widgetTwo)).toMatchObject({
      tenantId: two.user.tenantId,
      aggregateId: widgetTwo,
    });
    expect(await detailsOf(appInstance)).toBeNull();
  });

  const beyondBigint = "9".repeat(19);
  const filterOn = (field: string, value: readonly string[]) => ({
    filters: [{ field, op: "in", value }],
  });
  const tooManyTenants = Array.from({ length: 101 }, () => SYSTEM_TENANT_ID);
  test.each([
    ["a person filter", "listAllTenants", filterOn("createdBy", [SYSTEM_USER_ID]), "200"],
    ["another field", "listAllTenants", filterOn("eventType", ["created"]), "400 validation_error"],
    ["101 tenants", "listAllTenants", filterOn("tenantId", tooManyTenants), "400 validation_error"],
    ["a too large cursor", "listAllTenants", { cursor: beyondBigint }, "400 validation_error"],
    ["a too large id", "detailsAllTenants", { id: beyondBigint }, "400 validation_error"],
  ] as const)("all-tenants with %s", async (_case, query, payload, expected) => {
    expect(await systemAdmin.outcome(AuditQueries[query], payload)).toBe(expected);
  });
});

describe("a tier without the feature", () => {
  const withTier = userOfNewTenant(["Admin"]);
  const withoutTier = userOfNewTenant(["Admin"]);
  const alwaysOn = ["config", "user", "tenant"];
  const tiers = setupTestStackForSuite(() => ({
    features: [...identityFeatures(), createAuditFeature({ toggleable: { default: false } })],
    effectiveFeatures: (tenantId) =>
      new Set(tenantId === withTier.tenantId ? [...alwaysOn, AUDIT_FEATURE] : alwaysOn),
  }));

  test("has its audit queries refused by the server, other tenants do not", async () => {
    const outcome = async (user: SessionUser) =>
      outcomeOf(await tiers.http.query(AuditQueries.tokenAccess, {}, user));
    expect(await outcome(withoutTier)).toMatch(/^4\d\d feature_disabled$/);
    expect(await outcome(withTier)).toBe("200");
  });

  test("has no audit screens and menu entries in its schema, other tenants do", async () => {
    type Schema = { features: { featureName: string; screens: unknown[]; navs?: unknown[] }[] };
    const auditSchemaOf = async (user: SessionUser) => {
      const res = await tiers.app.request("/api/schema", {
        headers: { Authorization: `Bearer ${await tiers.jwt.sign(user)}` },
      });
      expect(res.status).toBe(200);
      const { features }: Schema = await res.json();
      return features.find((f) => f.featureName === AUDIT_FEATURE);
    };
    const without = await auditSchemaOf(withoutTier);
    expect([without?.screens ?? [], without?.navs ?? []]).toEqual([[], []]);
    const granted = await auditSchemaOf(withTier);
    expect(granted?.screens.length).toBeGreaterThan(0);
    expect(granted?.navs?.length).toBeGreaterThan(0);
  });
});
